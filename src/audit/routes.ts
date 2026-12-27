import { and, desc, eq, lt } from "drizzle-orm";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { auditLog } from "../db/schema.ts";
import { errorBody } from "../errors.ts";
import type { Services } from "../services.ts";
import { requireRole } from "../teams/access.ts";
import { check } from "./log.ts";

const params = z.object({ teamId: z.uuid() });

export const auditRoutes =
  ({ db }: Services): FastifyPluginAsyncZod =>
  async (app) => {
    app.get(
      "/teams/:teamId/log",
      {
        schema: {
          tags: ["Log"],
          summary: "What happened in the team, newest first",
          params,
          querystring: z.object({
            /** The position of the last line of the page before. */
            before: z.coerce.number().int().positive().optional(),
          }),
          response: {
            200: z.array(
              z.object({
                position: z.int(),
                at: z.date(),
                actor: z.string(),
                action: z.string(),
                details: z.record(z.string(), z.unknown()),
              }),
            ),
            "4xx": errorBody,
          },
        },
      },
      async (request) => {
        const { teamId } = request.params;
        const { before } = request.query;
        await requireRole(db, request, teamId, "admin");

        return db
          .select()
          .from(auditLog)
          .where(
            and(
              eq(auditLog.teamId, teamId),
              before ? lt(auditLog.position, before) : undefined,
            ),
          )
          .orderBy(desc(auditLog.position))
          .limit(50);
      },
    );

    app.get(
      "/teams/:teamId/log/check",
      {
        schema: {
          tags: ["Log"],
          summary: "Has anybody changed the log?",
          params,
          response: {
            200: z.object({
              intact: z.boolean(),
              lines: z.int(),
              brokenAt: z.int().nullable(),
            }),
            "4xx": errorBody,
          },
        },
      },
      async (request) => {
        const { teamId } = request.params;
        await requireRole(db, request, teamId, "admin");

        return check(db, teamId);
      },
    );
  };
