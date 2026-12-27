import type Stripe from "stripe";
import type { Config } from "./config.ts";
import type { Database } from "./db/client.ts";

export type Email = { to: string; subject: string; text: string };

/** Everything the routes need from outside. The tests pass their own. */
export type Services = {
  config: Config;
  db: Database;
  stripe: Stripe;
  sendEmail: (email: Email) => Promise<void>;
};
