import { and, desc, eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { record } from "../audit/log.ts";
import { name } from "../auth/routes.ts";
import { createToken, hashToken } from "../auth/tokens.ts";
import { apiKeys, scopeEnum } from "../db/schema.ts";
import { AppError, errorBody } from "../errors.ts";
import type { Services } from "../services.ts";
import { KEY_START, lockTeam, requireRole } from "../teams/access.ts";

const params = z.object({ teamId: z.uuid() });
const scope = z.enum(scopeEnum.enumValues);
const key = z.object({
  id: z.uuid(),
  name: z.string(),
  scope,
  ending: z.string(),
  lastUsedAt: z.date().nullable(),
  createdAt: z.date(),
});

export const keyRoutes =
  ({ db }: Services): FastifyPluginAsyncZod =>
  async (app) => {
    app.get(
      "/teams/:teamId/keys",
      {
        schema: {
          tags: ["Keys"],
          summary: "The API keys of the team, without their secret part",
          params,
          response: { 200: z.array(key), "4xx": errorBody },
        },
      },
      async (request) => {
        const { teamId } = request.params;
        await requireRole(db, request, teamId, "admin");

        return db
          .select()
          .from(apiKeys)
          .where(eq(apiKeys.teamId, teamId))
          .orderBy(desc(apiKeys.createdAt));
      },
    );

    app.post(
      "/teams/:teamId/keys",
      {
        schema: {
          tags: ["Keys"],
          summary: "Create a key for a program. It is shown only once",
          params,
          body: z.object({ name, scope }),
          response: { 201: key.extend({ key: z.string() }), "4xx": errorBody },
        },
      },
      async (request, reply) => {
        const { teamId } = request.params;
        const { actor, isKey } = await requireRole(
          db,
          request,
          teamId,
          "admin",
        );

        // A key that got out must not be able to make more of its kind.
        if (isKey) throw onlyPeople();

        const token = KEY_START + createToken();

        const created = await db.transaction(async (tx) => {
          await lockTeam(tx, teamId);
          const [row] = await tx
            .insert(apiKeys)
            .values({
              teamId,
              ...request.body,
              tokenHash: hashToken(token),
              ending: token.slice(-4),
            })
            .returning();

          await record(tx, teamId, {
            actor,
            action: "key.created",
            details: request.body,
          });

          return row!;
        });

        return reply.status(201).send({ ...created, key: token });
      },
    );

    app.delete(
      "/teams/:teamId/keys/:keyId",
      {
        schema: {
          tags: ["Keys"],
          summary: "Remove a key. It stops working at once",
          params: params.extend({ keyId: z.uuid() }),
          response: { 204: z.null(), "4xx": errorBody },
        },
      },
      async (request, reply) => {
        const { teamId, keyId } = request.params;
        const { actor, isKey } = await requireRole(
          db,
          request,
          teamId,
          "admin",
        );
        if (isKey) throw onlyPeople();

        await db.transaction(async (tx) => {
          await lockTeam(tx, teamId);
          const [removed] = await tx
            .delete(apiKeys)
            .where(and(eq(apiKeys.id, keyId), eq(apiKeys.teamId, teamId)))
            .returning();

          if (!removed) {
            throw new AppError(
              404,
              "key_not_found",
              "This key does not exist.",
            );
          }

          await record(tx, teamId, {
            actor,
            action: "key.removed",
            details: { name: removed.name },
          });
        });

        return reply.status(204).send(null);
      },
    );
  };

const onlyPeople = () =>
  new AppError(403, "not_with_a_key", "Only a person can manage API keys.");
