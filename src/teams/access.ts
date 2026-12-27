import { and, eq, isNull, lt, or } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { requireUser } from "../auth/sessions.ts";
import { hashToken } from "../auth/tokens.ts";
import type { Queryable } from "../db/client.ts";
import { apiKeys, memberships, type roleEnum, teams } from "../db/schema.ts";
import { AppError } from "../errors.ts";

export type Role = (typeof roleEnum.enumValues)[number];

/** Who sends a request: a person, or a program with an API key. */
export type Caller = {
  role: Role;
  /** For the log and for emails. */
  actor: string;
  name: string;
  userId: string | null;
  isKey: boolean;
};

const RANK: Record<Role, number> = { viewer: 0, admin: 1, owner: 2 };

/** Every key starts like this, so that tools which look for leaked secrets find it. */
export const KEY_START = "darban_";

/** Stops the request when the caller is not in the team, or has no say. */
export async function requireRole(
  db: Queryable,
  request: FastifyRequest,
  teamId: string,
  lowest: Role,
): Promise<Caller> {
  const caller =
    (await callerWithKey(db, request, teamId)) ??
    (await callerWithSession(db, request, teamId));

  // An outsider gets the same answer as for a team that does not exist.
  if (!caller) {
    throw new AppError(404, "team_not_found", "This team does not exist.");
  }

  if (RANK[caller.role] < RANK[lowest]) {
    throw new AppError(
      403,
      "not_allowed",
      `Your role is ${caller.role}. This needs the role ${lowest}.`,
    );
  }

  return caller;
}

async function callerWithSession(
  db: Queryable,
  request: FastifyRequest,
  teamId: string,
): Promise<Caller | undefined> {
  const user = await requireUser(db, request);
  const role = await roleIn(db, teamId, user.id);

  return (
    role && {
      role,
      actor: user.email,
      name: user.name,
      userId: user.id,
      isKey: false,
    }
  );
}

/** A key can read, or do what an admin can do. It can never pay or change roles. */
async function callerWithKey(
  db: Queryable,
  request: FastifyRequest,
  teamId: string,
): Promise<Caller | undefined> {
  const token = keyIn(request);
  if (!token) return undefined;

  const [key] = await db
    .select()
    .from(apiKeys)
    .where(eq(apiKeys.tokenHash, hashToken(token)));

  if (!key) throw new AppError(401, "wrong_key", "This API key does not work.");
  if (key.teamId !== teamId) {
    throw new AppError(404, "team_not_found", "This team does not exist.");
  }

  // Once a minute is enough to see which keys are still in use.
  const aMinuteAgo = new Date(Date.now() - 60_000);
  await db
    .update(apiKeys)
    .set({ lastUsedAt: new Date() })
    .where(
      and(
        eq(apiKeys.id, key.id),
        or(isNull(apiKeys.lastUsedAt), lt(apiKeys.lastUsedAt, aMinuteAgo)),
      ),
    );

  return {
    role: key.scope === "write" ? "admin" : "viewer",
    actor: `key: ${key.name}`,
    name: key.name,
    userId: null,
    isKey: true,
  };
}

export function keyIn({ headers }: Pick<FastifyRequest, "headers">) {
  return headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
}

export async function roleIn(
  db: Queryable,
  teamId: string,
  userId: string,
): Promise<Role | undefined> {
  const [membership] = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.teamId, teamId), eq(memberships.userId, userId)));

  return membership?.role;
}

/**
 * Holds the team until the transaction ends. Without it, two requests at the
 * same moment could both take the last seat, or both remove the last owner.
 */
export async function lockTeam(tx: Queryable, teamId: string) {
  const [team] = await tx
    .select()
    .from(teams)
    .where(eq(teams.id, teamId))
    .for("update");

  if (!team) {
    throw new AppError(404, "team_not_found", "This team does not exist.");
  }

  return team;
}
