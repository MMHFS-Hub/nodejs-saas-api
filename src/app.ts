import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import docs from "@scalar/fastify-api-reference";
import { sql } from "drizzle-orm";
import Fastify, {
  type FastifyRequest,
  type FastifyServerOptions,
} from "fastify";
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from "fastify-type-provider-zod";
import { z } from "zod";
import { auditRoutes } from "./audit/routes.ts";
import { authRoutes } from "./auth/routes.ts";
import { hashToken } from "./auth/tokens.ts";
import { billingRoutes } from "./billing/routes.ts";
import { stripeWebhook } from "./billing/webhook.ts";
import { AppError, handleError } from "./errors.ts";
import { keyRoutes } from "./keys/routes.ts";
import { runOnce } from "./safety/once.ts";
import type { Services } from "./services.ts";
import { keyIn } from "./teams/access.ts";
import { teamRoutes } from "./teams/routes.ts";
import { webhookRoutes } from "./webhooks/routes.ts";

const limits = {
  max: 100,
  timeWindow: "1 minute",
  /** A program with a key has its own limit, wherever it runs. */
  keyGenerator: (request: FastifyRequest) => {
    const key = keyIn(request);
    return key ? hashToken(key) : request.ip;
  },
};

export async function buildApp(
  services: Services,
  options: FastifyServerOptions = {},
) {
  const { config, db } = services;
  const appOrigin = new URL(config.APP_URL).origin;

  const app = Fastify({
    trustProxy: config.TRUST_PROXY,
    ...options,
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.setErrorHandler(handleError);
  app.setNotFoundHandler(() => {
    throw new AppError(404, "not_found", "This address does not exist.");
  });

  await app.register(cookie);
  await app.register(swagger, {
    openapi: {
      info: {
        title: "Darban",
        version: "2.0.0",
        description:
          "The backend of a subscription app: accounts, teams with roles, Stripe billing, API keys, webhooks and a log that shows every later change. Sign up or sign in first: the session cookie then goes along with every request.",
      },
      tags: [
        "Account",
        "Team",
        "Billing",
        "Keys",
        "Webhooks",
        "Log",
        "Server",
      ].map((name) => ({ name })),
    },
    transform: jsonSchemaTransform,
  });
  await app.register(docs, {
    routePrefix: "/docs",
    configuration: {
      title: "Darban",
      defaultOpenAllTags: true,
      showDeveloperTools: "never",
      hideClientButton: true,
      agent: { disabled: true },
      telemetry: false,
    },
  });

  await app.register(async (api) => {
    await api.register(helmet);
    await api.register(cors, { origin: appOrigin, credentials: true });
    await api.register(rateLimit, limits);
    runOnce(api, db);
    api.addHook("onRequest", async (request) => {
      refuseOtherSites(request, appOrigin);
    });

    api.withTypeProvider<ZodTypeProvider>().get(
      "/health",
      {
        schema: {
          tags: ["Server"],
          summary: "Is the server up, and does the database answer?",
          response: { 200: z.object({ status: z.literal("ok") }) },
        },
      },
      async () => {
        await db.execute(sql`select 1`);
        return { status: "ok" as const };
      },
    );

    await api.register(authRoutes(services));
    await api.register(teamRoutes(services));
    await api.register(billingRoutes(services));
    await api.register(keyRoutes(services));
    await api.register(webhookRoutes(services));
    await api.register(auditRoutes(services));
    await api.register(stripeWebhook(services));
  });

  return app;
}

/**
 * A browser always says which site a change comes from. Another site must not
 * use the session of someone who is signed in here.
 */
function refuseOtherSites(request: FastifyRequest, appOrigin: string) {
  const { origin } = request.headers;
  const ownOrigin = `${request.protocol}://${request.host}`;

  if (request.method === "GET" || !origin) return;
  if (origin === appOrigin || origin === ownOrigin) return;

  throw new AppError(403, "wrong_site", "This site may not use the API.");
}
