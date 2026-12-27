import { and, asc, desc, eq, gt } from "drizzle-orm";
import { sha256 } from "../auth/tokens.ts";
import type { Queryable } from "../db/client.ts";
import { auditLog } from "../db/schema.ts";

type Entry = typeof auditLog.$inferSelect;
export type Event = {
  /** Who did it: an email address, "key: deploy" or "Stripe". */
  actor: string;
  /** What happened, such as "member.invited". */
  action: string;
  details?: Record<string, unknown>;
};

/** The hash that comes before the first line. */
const START = "start";

/**
 * Writes a line. Call it in the transaction that makes the change, after
 * lockTeam: then neither can exist without the other, and no two lines get the
 * same position.
 */
export async function record(tx: Queryable, teamId: string, event: Event) {
  const [last] = await tx
    .select({ position: auditLog.position, hash: auditLog.hash })
    .from(auditLog)
    .where(eq(auditLog.teamId, teamId))
    .orderBy(desc(auditLog.position))
    .limit(1);

  const line = {
    teamId,
    position: (last?.position ?? 0) + 1,
    at: new Date(),
    details: {},
    ...event,
  };

  await tx
    .insert(auditLog)
    .values({ ...line, hash: hashOf(line, last?.hash ?? START) });
}

/** The hash covers the content of a line and the hash of the line before it. */
function hashOf(line: Omit<Entry, "hash">, before: string) {
  const { teamId, position, at, actor, action, details } = line;

  return sha256(
    JSON.stringify([
      before,
      teamId,
      position,
      at.toISOString(),
      actor,
      action,
      details,
    ]),
  );
}

const PAGE = 1000;

/** Works out every hash again. Finds the first line that does not fit. */
export async function check(db: Queryable, teamId: string) {
  let before = START;
  let position = 0;

  for (;;) {
    const lines = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.teamId, teamId), gt(auditLog.position, position)))
      .orderBy(asc(auditLog.position))
      .limit(PAGE);

    for (const line of lines) {
      position += 1;
      // A line that is gone leaves a hole. A line that is changed has the wrong hash.
      if (line.position !== position || line.hash !== hashOf(line, before)) {
        return { intact: false, lines: position - 1, brokenAt: position };
      }
      before = line.hash;
    }

    if (lines.length < PAGE) {
      return { intact: true, lines: position, brokenAt: null };
    }
  }
}
