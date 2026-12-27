import { and, desc, eq } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { record } from "../audit/log.ts";
import { deliveries, webhooks } from "../db/schema.ts";
import { AppError, errorBody } from "../errors.ts";
import type { Services } from "../services.ts";
import { lockTeam, requireRole } from "../teams/access.ts";
import { secretOf } from "./messages.ts";

const params = z.object({ teamId: z.uuid() });
const oneParams = params.extend({ webhookId: z.uuid() });
const MOST = 5;

export const webhookRoutes =
  ({ db, config }: Services): FastifyPluginAsyncZod =>
  async (app) => {
    app.post(
      "/teams/:teamId/webhooks",
      {
        schema: {
          tags: ["Webhooks"],
          summary: "Tell another program when something happens",
          params,
          body: z.object({
            url: z.url({ protocol: /^https$/, hostname: z.regexes.domain }),
          }),
          response: {
            201: z.object({
              id: z.uuid(),
              url: z.string(),
              /** Shown here only. With it, the program can check its messages. */
              secret: z.string(),
            }),
            "4xx": errorBody,
          },
        },
      },
      async (request, reply) => {
        const { teamId } = request.params;
        const { url } = request.body;
        const { actor } = await requireRole(db, request, teamId, "admin");

        const created = await db.transaction(async (tx) => {
          await lockTeam(tx, teamId);
          const existing = await tx
            .select({ id: webhooks.id })
            .from(webhooks)
            .where(eq(webhooks.teamId, teamId));

          if (existing.length >= MOST) {
            throw new AppError(
              409,
              "too_many_webhooks",
              `A team can have ${MOST} webhooks.`,
            );
          }

          const [row] = await tx
            .insert(webhooks)
            .values({ teamId, url })
            .returning();
          await record(tx, teamId, {
            actor,
            action: "webhook.created",
            details: { url },
          });

          return row!;
        });

        return reply.status(201).send({
          ...created,
          secret: secretOf(config.SIGNING_KEY, created.id),
        });
      },
    );

    app.get(
      "/teams/:teamId/webhooks/:webhookId/deliveries",
      {
        schema: {
          tags: ["Webhooks"],
          summary: "The last messages, and whether they arrived",
          params: oneParams,
          response: {
            200: z.array(
              z.object({
                id: z.uuid(),
                event: z.string(),
                attempts: z.int(),
                lastStatus: z.int().nullable(),
                deliveredAt: z.date().nullable(),
                nextAttemptAt: z.date().nullable(),
              }),
            ),
            "4xx": errorBody,
          },
        },
      },
      async (request) => {
        const { teamId, webhookId } = request.params;
        await requireRole(db, request, teamId, "admin");

        const rows = await db
          .select()
          .from(deliveries)
          .innerJoin(webhooks, eq(webhooks.id, deliveries.webhookId))
          .where(and(eq(webhooks.id, webhookId), eq(webhooks.teamId, teamId)))
          .orderBy(desc(deliveries.createdAt))
          .limit(50);

        return rows.map(({ deliveries: one }) => one);
      },
    );

    app.delete(
      "/teams/:teamId/webhooks/:webhookId",
      {
        schema: {
          tags: ["Webhooks"],
          summary: "Stop sending messages to this address",
          params: oneParams,
          response: { 204: z.null(), "4xx": errorBody },
        },
      },
      async (request, reply) => {
        const { teamId, webhookId } = request.params;
        const { actor } = await requireRole(db, request, teamId, "admin");

        await db.transaction(async (tx) => {
          await lockTeam(tx, teamId);
          const [removed] = await tx
            .delete(webhooks)
            .where(and(eq(webhooks.id, webhookId), eq(webhooks.teamId, teamId)))
            .returning();

          if (!removed) {
            throw new AppError(
              404,
              "webhook_not_found",
              "This webhook does not exist.",
            );
          }

          await record(tx, teamId, {
            actor,
            action: "webhook.removed",
            details: { url: removed.url },
          });
        });

        return reply.status(204).send(null);
      },
    );
  };
