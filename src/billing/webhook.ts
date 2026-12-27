import { and, eq, isNull, lte, or } from "drizzle-orm";
import type { FastifyPluginAsync } from "fastify";
import type Stripe from "stripe";
import { record } from "../audit/log.ts";
import type { Config } from "../config.ts";
import type { Database } from "../db/client.ts";
import { stripeEvents, teams } from "../db/schema.ts";
import { AppError } from "../errors.ts";
import type { Services } from "../services.ts";
import { announce } from "../webhooks/messages.ts";
import { planOf } from "./plans.ts";

/** The customer keeps the plan while Stripe tries a failed payment again. */
const PAYING = new Set<Stripe.Subscription.Status>([
  "active",
  "trialing",
  "past_due",
]);

export const stripeWebhook =
  ({ db, config, stripe }: Services): FastifyPluginAsync =>
  async (app) => {
    // Stripe signs the exact bytes, so this route must not parse the JSON.
    app.removeAllContentTypeParsers();
    app.addContentTypeParser(
      "application/json",
      { parseAs: "buffer" },
      (_request, body, done) => done(null, body),
    );

    app.post(
      "/stripe/webhook",
      { schema: { hide: true }, config: { rateLimit: false } },
      async (request) => {
        const event = readEvent(
          stripe,
          request.body as Buffer,
          String(request.headers["stripe-signature"]),
          config.STRIPE_WEBHOOK_SECRET,
        );

        await handleEvent(db, config, event);

        return { received: true };
      },
    );
  };

function readEvent(
  stripe: Stripe,
  body: Buffer,
  signature: string,
  secret: string,
): Stripe.Event {
  try {
    return stripe.webhooks.constructEvent(body, signature, secret);
  } catch {
    throw notFromStripe();
  }
}

const notFromStripe = () =>
  new AppError(
    400,
    "wrong_signature",
    "This request does not come from Stripe.",
  );

async function handleEvent(db: Database, config: Config, event: Stripe.Event) {
  await db.transaction(async (tx) => {
    const isNew = await tx
      .insert(stripeEvents)
      .values({ id: event.id, type: event.type })
      .onConflictDoNothing()
      .returning();

    if (isNew.length === 0) return;

    switch (event.type) {
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        const { metadata, customer, status, items } = event.data.object;
        const price = items.data[0]?.price.id ?? "";
        const plan = planOf(price, config);
        const happenedAt = new Date(event.created * 1000);

        if (!metadata["teamId"]) return;

        // Better an error that Stripe shows than a customer who pays for
        // nothing. The transaction is undone, and Stripe sends the event again.
        if (PAYING.has(status) && !plan) {
          throw new Error(`No plan has the Stripe price "${price}".`);
        }

        const teamId = metadata["teamId"];
        const newPlan = PAYING.has(status) ? plan! : null;
        const [before] = await tx
          .select({ plan: teams.plan })
          .from(teams)
          .where(eq(teams.id, teamId))
          .for("update");

        const [changed] = await tx
          .update(teams)
          .set({
            plan: newPlan,
            stripeCustomerId:
              typeof customer === "string" ? customer : customer.id,
            billingUpdatedAt: happenedAt,
          })
          .where(
            and(
              eq(teams.id, teamId),
              // Events can arrive in the wrong order. An old one changes nothing.
              or(
                isNull(teams.billingUpdatedAt),
                lte(teams.billingUpdatedAt, happenedAt),
              ),
            ),
          )
          .returning();

        if (changed && before?.plan !== newPlan) {
          const details = { from: before?.plan ?? null, to: newPlan };
          await record(tx, teamId, {
            actor: "Stripe",
            action: "plan.changed",
            details,
          });
          await announce(tx, teamId, "plan.changed", details);
        }
      }
    }
  });
}
