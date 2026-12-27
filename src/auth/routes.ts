import { eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { memberships, planEnum, roleEnum, teams, users } from "../db/schema.ts";
import { AppError, errorBody } from "../errors.ts";
import type { Services } from "../services.ts";
import { record } from "../audit/log.ts";
import { hashPassword, isPassword } from "./passwords.ts";
import { endSession, requireUser, startSession } from "./sessions.ts";

export const email = z.string().trim().toLowerCase().pipe(z.email());
export const name = z.string().trim().min(1).max(100);

const user = z.object({ id: z.uuid(), email: z.string(), name: z.string() });

/** Ten tries a minute are enough for a person, and too few for a robot. */
const slowDown = { rateLimit: { max: 10, timeWindow: "1 minute" } };

/** Checked when the email is unknown, so both answers take the same time. */
const unknownUserHash = hashPassword("nobody has this password");

export const authRoutes =
  (services: Services): FastifyPluginAsyncZod =>
  async (app) => {
    const { db } = services;

    app.post(
      "/auth/signup",
      {
        config: slowDown,
        schema: {
          tags: ["Account"],
          summary: "Create an account and its first team",
          body: z.object({
            name,
            email,
            password: z.string().min(10).max(200),
            teamName: name,
          }),
          response: { 201: user, "4xx": errorBody },
        },
      },
      async (request, reply) => {
        const { password, teamName, ...details } = request.body;
        const passwordHash = await hashPassword(password);

        const created = await db.transaction(async (tx) => {
          const [newUser] = await tx
            .insert(users)
            .values({ ...details, passwordHash })
            .onConflictDoNothing({ target: users.email })
            .returning();

          if (!newUser) {
            throw new AppError(
              409,
              "email_taken",
              "There is already an account with this email address.",
            );
          }

          const [team] = await tx
            .insert(teams)
            .values({ name: teamName })
            .returning();

          await tx
            .insert(memberships)
            .values({ teamId: team!.id, userId: newUser.id, role: "owner" });
          await record(tx, team!.id, {
            actor: newUser.email,
            action: "team.created",
            details: { name: teamName },
          });

          return newUser;
        });

        await startSession(services, reply, created.id);

        return reply.status(201).send(created);
      },
    );

    app.post(
      "/auth/login",
      {
        config: slowDown,
        schema: {
          tags: ["Account"],
          summary: "Sign in",
          body: z.object({ email, password: z.string().max(200) }),
          response: { 200: user, "4xx": errorBody },
        },
      },
      async (request, reply) => {
        const found = await db.query.users.findFirst({
          where: eq(users.email, request.body.email),
        });
        const isRight = await isPassword(
          request.body.password,
          found?.passwordHash ?? (await unknownUserHash),
        );

        // The same answer for both, so nobody can find out who has an account.
        if (!found || !isRight) {
          throw new AppError(
            401,
            "wrong_login",
            "The email address or the password is not right.",
          );
        }

        await startSession(services, reply, found.id);

        return found;
      },
    );

    app.post(
      "/auth/logout",
      {
        schema: {
          tags: ["Account"],
          summary: "Sign out",
          response: { 204: z.null() },
        },
      },
      async (request, reply) => {
        await endSession(services, request, reply);

        return reply.status(204).send(null);
      },
    );

    app.get(
      "/me",
      {
        schema: {
          tags: ["Account"],
          summary: "Who is signed in, and in which teams",
          response: {
            200: user.extend({
              teams: z.array(
                z.object({
                  id: z.uuid(),
                  name: z.string(),
                  plan: z.enum(planEnum.enumValues).nullable(),
                  role: z.enum(roleEnum.enumValues),
                }),
              ),
            }),
            "4xx": errorBody,
          },
        },
      },
      async (request) => {
        const me = await requireUser(db, request);

        const myTeams = await db
          .select({
            id: teams.id,
            name: teams.name,
            plan: teams.plan,
            role: memberships.role,
          })
          .from(memberships)
          .innerJoin(teams, eq(teams.id, memberships.teamId))
          .where(eq(memberships.userId, me.id))
          .orderBy(teams.createdAt);

        return { ...me, teams: myTeams };
      },
    );
  };
