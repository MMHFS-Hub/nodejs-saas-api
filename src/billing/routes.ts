import { eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { planEnum, teams } from "../db/schema.ts";
import { AppError, errorBody } from "../errors.ts";
import type { Services } from "../services.ts";
import { requireRole } from "../teams/access.ts";
import { priceOf } from "./plans.ts";

const params = z.object({ teamId: z.uuid() });
const link = { 200: z.object({ url: z.url() }), "4xx": errorBody };

export const billingRoutes =
  ({ db, config, stripe }: Services): FastifyPluginAsyncZod =>
  async (app) => {
    const billingPage = `${config.APP_URL}/billing`;

    async function findTeam(teamId: string) {
      const [team] = await db.select().from(teams).where(eq(teams.id, teamId));
      return team!;
    }

    app.post(
      "/teams/:teamId/checkout",
      {
        schema: {
          tags: ["Billing"],
          summary: "Get a Stripe page to pay for a plan",
          params,
          body: z.object({ plan: z.enum(planEnum.enumValues) }),
          response: link,
        },
      },
      async (request) => {
        const { teamId } = request.params;
        const { user } = await requireRole(db, request, teamId, "owner");
        const team = await findTeam(teamId);

        if (team.plan) {
          throw new AppError(
            409,
            "already_paying",
            "This team has a plan. Open the billing portal to change it.",
          );
        }

        const session = await stripe.checkout.sessions.create({
          mode: "subscription",
          line_items: [
            { price: priceOf(request.body.plan, config), quantity: 1 },
          ],
          // Comes back in the webhook, and says which team has paid.
          subscription_data: { metadata: { teamId } },
          ...(team.stripeCustomerId
            ? { customer: team.stripeCustomerId }
            : { customer_email: user.email }),
          success_url: `${billingPage}?checkout=done`,
          cancel_url: billingPage,
        });

        return { url: session.url! };
      },
    );

    app.post(
      "/teams/:teamId/portal",
      {
        schema: {
          tags: ["Billing"],
          summary: "Get a Stripe page to change the plan, card or invoices",
          params,
          response: link,
        },
      },
      async (request) => {
        const { teamId } = request.params;
        await requireRole(db, request, teamId, "owner");
        const team = await findTeam(teamId);

        if (!team.stripeCustomerId) {
          throw new AppError(
            409,
            "no_customer",
            "This team has not paid for a plan yet.",
          );
        }

        const session = await stripe.billingPortal.sessions.create({
          customer: team.stripeCustomerId,
          return_url: billingPage,
        });

        return { url: session.url };
      },
    );
  };
