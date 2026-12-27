import { and, eq } from "drizzle-orm";
import type { FastifyRequest } from "fastify";
import { requireUser, type SignedInUser } from "../auth/sessions.ts";
import type { Queryable } from "../db/client.ts";
import { memberships, type roleEnum, teams } from "../db/schema.ts";
import { AppError } from "../errors.ts";

export type Role = (typeof roleEnum.enumValues)[number];

const RANK: Record<Role, number> = { viewer: 0, admin: 1, owner: 2 };

/** Stops the request when the person is not in the team, or has no say. */
export async function requireRole(
  db: Queryable,
  request: FastifyRequest,
  teamId: string,
  lowest: Role,
): Promise<{ user: SignedInUser; role: Role }> {
  const user = await requireUser(db, request);
  const role = await roleIn(db, teamId, user.id);

  // An outsider gets the same answer as for a team that does not exist.
  if (!role) {
    throw new AppError(404, "team_not_found", "This team does not exist.");
  }

  if (RANK[role] < RANK[lowest]) {
    throw new AppError(
      403,
      "not_allowed",
      `Your role is ${role}. This needs the role ${lowest}.`,
    );
  }

  return { user, role };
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
