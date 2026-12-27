import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.url(),
  APP_URL: z.url().default("http://localhost:3000"),
  PORT: z.coerce.number().int().positive().default(4000),
  TRUST_PROXY: z.stringbool().default(false),
  /** Signs the messages to other programs. Any long random text. */
  SIGNING_KEY: z.string().min(16),
  STRIPE_SECRET_KEY: z.string().min(1),
  STRIPE_WEBHOOK_SECRET: z.string().min(1),
  STRIPE_PRICE_STARTER: z.string().min(1),
  STRIPE_PRICE_TEAM: z.string().min(1),
  STRIPE_PRICE_BUSINESS: z.string().min(1),
});

export type Config = z.infer<typeof schema>;

/** Stops the start with a readable list when something is missing or wrong. */
export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = schema.safeParse(env);
  if (result.success) return result.data;

  const problems = result.error.issues.map(
    ({ path, message }) => `  ${path.join(".")}: ${message}`,
  );

  throw new Error(`Check these settings in .env:\n${problems.join("\n")}`);
}
