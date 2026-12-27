import { and, asc, eq, isNotNull, lte } from "drizzle-orm";
import { sign } from "../auth/tokens.ts";
import type { Queryable } from "../db/client.ts";
import { deliveries, webhooks } from "../db/schema.ts";
import type { Services } from "../services.ts";

/** Seconds to wait after each try that failed. After the last one it gives up. */
const PAUSES = [2, 10, 60, 600, 3600, 6 * 3600];

/** What other programs can hear about. */
export type EventName = "member.joined" | "member.removed" | "plan.changed";

/**
 * Writes a message for every address of the team. Call it in the transaction
 * that makes the change: then no message gets lost, and none is sent for a
 * change that did not happen.
 */
export async function announce(
  tx: Queryable,
  teamId: string,
  event: EventName,
  data: Record<string, unknown>,
) {
  const listeners = await tx
    .select({ id: webhooks.id })
    .from(webhooks)
    .where(eq(webhooks.teamId, teamId));
  if (listeners.length === 0) return;

  const payload = JSON.stringify({ event, teamId, at: new Date(), data });

  await tx
    .insert(deliveries)
    .values(listeners.map(({ id }) => ({ webhookId: id, event, payload })));
}

/**
 * The secret with which an address can check its messages. It is not in the
 * database: it is worked out from a key that only the server knows.
 */
export const secretOf = (signingKey: string, webhookId: string) =>
  `whsec_${sign(signingKey, webhookId)}`;

/** The same form that Stripe uses: "t=1790000000,v1=5257a8..." */
export function signatureOf(secret: string, payload: string, at = Date.now()) {
  const time = Math.floor(at / 1000);

  return `t=${time},v1=${sign(secret, `${time}.${payload}`)}`;
}

/** Sends the next message that is due. Says whether there was one. */
export async function deliverNext({ db, config, post }: Services) {
  // The message is held, so that a second server takes another one.
  return db.transaction(async (tx) => {
    const [next] = await tx
      .select({
        id: deliveries.id,
        event: deliveries.event,
        payload: deliveries.payload,
        attempts: deliveries.attempts,
        webhookId: webhooks.id,
        url: webhooks.url,
      })
      .from(deliveries)
      .innerJoin(webhooks, eq(webhooks.id, deliveries.webhookId))
      .where(
        and(
          isNotNull(deliveries.nextAttemptAt),
          lte(deliveries.nextAttemptAt, new Date()),
        ),
      )
      .orderBy(asc(deliveries.nextAttemptAt))
      .limit(1)
      .for("update", { of: deliveries, skipLocked: true });

    if (!next) return false;

    const secret = secretOf(config.SIGNING_KEY, next.webhookId);
    const status = await post(next.url, next.payload, {
      "content-type": "application/json",
      "webhook-id": next.id,
      "webhook-signature": signatureOf(secret, next.payload),
    }).catch(() => null);

    const arrived = status !== null && status >= 200 && status < 300;
    const pause = PAUSES[next.attempts];

    await tx
      .update(deliveries)
      .set({
        attempts: next.attempts + 1,
        lastStatus: status,
        deliveredAt: arrived ? new Date() : null,
        nextAttemptAt:
          arrived || !pause ? null : new Date(Date.now() + pause * 1000),
      })
      .where(eq(deliveries.id, next.id));

    return true;
  });
}

/** Sends everything that is due, and looks again every second. */
export function startDelivering(
  services: Services,
  onError: (e: unknown) => void,
) {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  const run = async () => {
    try {
      while (!stopped && (await deliverNext(services)));
    } catch (error) {
      onError(error);
    }
    if (!stopped) timer = setTimeout(run, 1000);
  };
  void run();

  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
