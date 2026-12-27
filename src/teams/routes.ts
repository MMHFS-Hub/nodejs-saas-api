import { and, count, eq, gt, ne } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { record } from "../audit/log.ts";
import { email } from "../auth/routes.ts";
import { requireUser } from "../auth/sessions.ts";
import { createToken, daysFromNow, hashToken } from "../auth/tokens.ts";
import { seatsOf } from "../billing/plans.ts";
import type { Queryable } from "../db/client.ts";
import {
  invitations,
  memberships,
  planEnum,
  roleEnum,
  teams,
  users,
} from "../db/schema.ts";
import { AppError, errorBody } from "../errors.ts";
import type { Services } from "../services.ts";
import { announce } from "../webhooks/messages.ts";
import { lockTeam, requireRole, roleIn } from "./access.ts";

const INVITATION_DAYS = 7;

const role = z.enum(roleEnum.enumValues);
const teamParams = z.object({ teamId: z.uuid() });
const memberParams = teamParams.extend({ userId: z.uuid() });

export const teamRoutes =
  ({ db, config, sendEmail }: Services): FastifyPluginAsyncZod =>
  async (app) => {
    app.get(
      "/teams/:teamId",
      {
        schema: {
          tags: ["Team"],
          summary: "The team, its plan and its people",
          params: teamParams,
          response: {
            200: z.object({
              id: z.uuid(),
              name: z.string(),
              plan: z.enum(planEnum.enumValues).nullable(),
              seats: z.object({ used: z.int(), total: z.int() }),
              members: z.array(
                z.object({
                  id: z.uuid(),
                  name: z.string(),
                  email: z.string(),
                  role,
                }),
              ),
            }),
            "4xx": errorBody,
          },
        },
      },
      async (request) => {
        const { teamId } = request.params;
        await requireRole(db, request, teamId, "viewer");

        const [team] = await db
          .select()
          .from(teams)
          .where(eq(teams.id, teamId));

        const members = await db
          .select({
            id: users.id,
            name: users.name,
            email: users.email,
            role: memberships.role,
          })
          .from(memberships)
          .innerJoin(users, eq(users.id, memberships.userId))
          .where(eq(memberships.teamId, teamId))
          .orderBy(memberships.createdAt);

        const seats = {
          used: await usedSeats(db, teamId),
          total: seatsOf(team!.plan),
        };

        return { ...team!, seats, members };
      },
    );

    app.post(
      "/teams/:teamId/invitations",
      {
        schema: {
          tags: ["Team"],
          summary: "Invite someone by email",
          params: teamParams,
          body: z.object({ email, role: role.exclude(["owner"]) }),
          response: {
            201: z.object({ email: z.string(), role, expiresAt: z.date() }),
            "4xx": errorBody,
          },
        },
      },
      async (request, reply) => {
        const { teamId } = request.params;
        const invited = request.body;
        const caller = await requireRole(db, request, teamId, "admin");

        const token = createToken();
        const expiresAt = daysFromNow(INVITATION_DAYS);

        const team = await db.transaction(async (tx) => {
          const locked = await lockTeam(tx, teamId);

          const [member] = await tx
            .select({ id: users.id })
            .from(memberships)
            .innerJoin(users, eq(users.id, memberships.userId))
            .where(
              and(
                eq(memberships.teamId, teamId),
                eq(users.email, invited.email),
              ),
            );

          if (member) {
            throw new AppError(
              409,
              "already_member",
              "This person is already in the team.",
            );
          }

          // A second invitation replaces the first and takes no extra seat.
          const others = await usedSeats(tx, teamId, invited.email);

          if (others >= seatsOf(locked.plan)) {
            throw new AppError(
              409,
              "no_seat_left",
              `All ${seatsOf(locked.plan)} seats are taken. Choose a bigger plan to invite more people.`,
            );
          }

          const details = {
            role: invited.role,
            tokenHash: hashToken(token),
            expiresAt,
          };

          await tx
            .insert(invitations)
            .values({ teamId, email: invited.email, ...details })
            .onConflictDoUpdate({
              target: [invitations.teamId, invitations.email],
              set: details,
            });
          await record(tx, teamId, {
            actor: caller.actor,
            action: "member.invited",
            details: { email: invited.email, role: invited.role },
          });

          return locked;
        });

        await sendEmail({
          to: invited.email,
          subject: `${caller.name} invites you to ${team.name}`,
          text: `Open this link to join: ${config.APP_URL}/invitation?token=${token}`,
        });

        return reply.status(201).send({ ...invited, expiresAt });
      },
    );

    app.post(
      "/invitations/accept",
      {
        schema: {
          tags: ["Team"],
          summary: "Join a team with the token from the email",
          body: z.object({ token: z.string().max(100) }),
          response: {
            200: z.object({ teamId: z.uuid(), role }),
            "4xx": errorBody,
          },
        },
      },
      async (request) => {
        const user = await requireUser(db, request);
        const isThisOne = and(
          eq(invitations.tokenHash, hashToken(request.body.token)),
          gt(invitations.expiresAt, new Date()),
        );

        return db.transaction(async (tx) => {
          const [invitation] = await tx
            .delete(invitations)
            .where(isThisOne)
            .returning();

          if (!invitation) {
            throw new AppError(
              404,
              "invitation_not_found",
              "This invitation does not exist or is too old.",
            );
          }

          // An error undoes the transaction, so the invitation stays.
          if (invitation.email !== user.email) {
            throw new AppError(
              403,
              "wrong_account",
              "This invitation is for another email address.",
            );
          }

          const membership = {
            teamId: invitation.teamId,
            userId: user.id,
            role: invitation.role,
          };
          await lockTeam(tx, membership.teamId);
          await tx.insert(memberships).values(membership).onConflictDoNothing();

          const details = { email: user.email, role: membership.role };
          await record(tx, membership.teamId, {
            actor: user.email,
            action: "member.joined",
            details,
          });
          await announce(tx, membership.teamId, "member.joined", details);

          return membership;
        });
      },
    );

    app.patch(
      "/teams/:teamId/members/:userId",
      {
        schema: {
          tags: ["Team"],
          summary: "Change the role of a member",
          params: memberParams,
          body: z.object({ role }),
          response: { 200: z.object({ role }), "4xx": errorBody },
        },
      },
      async (request) => {
        const { teamId, userId } = request.params;
        const { actor } = await requireRole(db, request, teamId, "owner");

        await db.transaction(async (tx) => {
          await lockTeam(tx, teamId);

          if (request.body.role !== "owner") {
            await requireOtherOwner(tx, teamId, userId);
          }

          const changed = await tx
            .update(memberships)
            .set({ role: request.body.role })
            .where(isMember(teamId, userId))
            .returning();

          if (changed.length === 0) throw memberNotFound();

          await record(tx, teamId, {
            actor,
            action: "role.changed",
            details: { userId, role: request.body.role },
          });
        });

        return { role: request.body.role };
      },
    );

    app.delete(
      "/teams/:teamId/members/:userId",
      {
        schema: {
          tags: ["Team"],
          summary: "Remove a member, or leave the team yourself",
          params: memberParams,
          response: { 204: z.null(), "4xx": errorBody },
        },
      },
      async (request, reply) => {
        const { teamId, userId } = request.params;
        const me = await requireRole(db, request, teamId, "viewer");

        await db.transaction(async (tx) => {
          await lockTeam(tx, teamId);

          const target = await roleIn(tx, teamId, userId);
          if (!target) throw memberNotFound();

          const isAllowed =
            me.userId === userId ||
            me.role === "owner" ||
            (me.role === "admin" && target === "viewer");

          if (!isAllowed) {
            throw new AppError(
              403,
              "not_allowed",
              `Your role is ${me.role}. You can't remove someone with the role ${target}.`,
            );
          }

          await requireOtherOwner(tx, teamId, userId);
          await tx.delete(memberships).where(isMember(teamId, userId));
          await record(tx, teamId, {
            actor: me.actor,
            action: "member.removed",
            details: { userId },
          });
          await announce(tx, teamId, "member.removed", { userId });
        });

        return reply.status(204).send(null);
      },
    );
  };

/** People in the team, and people with an open invitation. */
async function usedSeats(
  db: Queryable,
  teamId: string,
  exceptEmail = "",
): Promise<number> {
  const [members] = await db
    .select({ total: count() })
    .from(memberships)
    .where(eq(memberships.teamId, teamId));

  const [invited] = await db
    .select({ total: count() })
    .from(invitations)
    .where(
      and(
        eq(invitations.teamId, teamId),
        ne(invitations.email, exceptEmail),
        gt(invitations.expiresAt, new Date()),
      ),
    );

  return members!.total + invited!.total;
}

/** A team without an owner could never be managed again. */
async function requireOtherOwner(
  db: Queryable,
  teamId: string,
  userId: string,
) {
  const owners = await db
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.teamId, teamId), eq(memberships.role, "owner")));

  if (owners.length === 1 && owners[0]!.userId === userId) {
    throw new AppError(
      409,
      "last_owner",
      "Make someone else an owner first. A team always needs one.",
    );
  }
}

const isMember = (teamId: string, userId: string) =>
  and(eq(memberships.teamId, teamId), eq(memberships.userId, userId));

const memberNotFound = () =>
  new AppError(404, "member_not_found", "This person is not in the team.");
