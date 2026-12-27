import { and, eq, isNull, lt } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { sessionOf } from "../auth/sessions.ts";
import { sha256 } from "../auth/tokens.ts";
import type { Database } from "../db/client.ts";
import { answers } from "../db/schema.ts";
import { AppError } from "../errors.ts";
import { keyIn } from "../teams/access.ts";

/** A second copy of a request waits this long for the answer to the first. */
const PATIENCE = 10_000;
const LOOK_AGAIN = 40;
/** After this, the first request can only have died with its server. */
const TOO_LONG = 60_000;

/**
 * Networks fail, and people click twice. With the header "Idempotency-Key", a
 * request can be sent as often as needed: it runs once, and every copy gets
 * the same answer.
 */
export function runOnce(app: FastifyInstance, db: Database) {
  const running = new WeakMap<FastifyRequest, string>();

  app.addHook("preHandler", async (request, reply) => {
    const key = request.headers["idempotency-key"];
    if (request.method !== "POST" || key === undefined) return;

    if (typeof key !== "string" || key.length < 8 || key.length > 200) {
      throw new AppError(
        400,
        "wrong_idempotency_key",
        "An Idempotency-Key needs 8 to 200 letters.",
      );
    }

    const caller = keyIn(request) ?? sessionOf(request) ?? "";
    const id = sha256([caller, request.url, key].join("\n"));
    const bodyHash = sha256(JSON.stringify(request.body ?? null));
    const end = Date.now() + PATIENCE;

    for (;;) {
      const [mine] = await db
        .insert(answers)
        .values({ id, bodyHash })
        .onConflictDoNothing()
        .returning();

      // The first one runs. Its answer is saved in onSend.
      if (mine) {
        running.set(request, id);
        return;
      }

      const [first] = await db.select().from(answers).where(eq(answers.id, id));

      if (first && first.bodyHash !== bodyHash) {
        throw new AppError(
          422,
          "key_used_before",
          "This Idempotency-Key belongs to another request.",
        );
      }

      if (first?.status) {
        return reply
          .status(first.status)
          .header("idempotency-replayed", "true")
          .type("application/json")
          .send(first.body);
      }

      if (Date.now() > end) {
        throw new AppError(
          409,
          "still_running",
          "The first copy of this request is still running.",
        );
      }

      const tooLongAgo = new Date(Date.now() - TOO_LONG);
      await db
        .delete(answers)
        .where(
          and(
            eq(answers.id, id),
            isNull(answers.status),
            lt(answers.createdAt, tooLongAgo),
          ),
        );
      await new Promise((done) => setTimeout(done, LOOK_AGAIN));
    }
  });

  app.addHook("onSend", async (request, reply, payload) => {
    const id = running.get(request);
    if (!id) return payload;
    running.delete(request);

    // An answer that may be different next time is not worth keeping.
    if (reply.statusCode >= 500) {
      await db.delete(answers).where(eq(answers.id, id));
    } else {
      await db
        .update(answers)
        .set({ status: reply.statusCode, body: String(payload ?? "") })
        .where(eq(answers.id, id));
    }

    return payload;
  });
}
