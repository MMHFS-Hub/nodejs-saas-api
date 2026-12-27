import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import Stripe from "stripe";
import { buildApp } from "../src/app.ts";
import type { Config } from "../src/config.ts";
import * as schema from "../src/db/schema.ts";
import type { Email, Services } from "../src/services.ts";

export const config: Config = {
  DATABASE_URL: "postgres://not-used-in-tests",
  APP_URL: "https://app.example.com",
  PORT: 4000,
  TRUST_PROXY: false,
  SIGNING_KEY: "a key that only the tests know",
  STRIPE_SECRET_KEY: "sk_test_example",
  STRIPE_WEBHOOK_SECRET: "whsec_example",
  STRIPE_PRICE_STARTER: "price_starter",
  STRIPE_PRICE_TEAM: "price_team",
  STRIPE_PRICE_BUSINESS: "price_business",
};

export type TestApp = Awaited<ReturnType<typeof startApp>>;

/**
 * The real app on a real PostgreSQL engine that lives in memory.
 * Only the outside world is replaced: Stripe's servers and the email service.
 */
export async function startApp() {
  const db = drizzle(new PGlite(), { schema });
  await migrate(db, { migrationsFolder: "migrations" });

  const emails: Email[] = [];
  const stripeCalls: { path: string; body: Record<string, string> }[] = [];
  const posts: {
    url: string;
    body: string;
    headers: Record<string, string>;
  }[] = [];
  /** The answers of the other program. Ends with 200. */
  const postAnswers: (number | "no answer")[] = [];

  const stripeServer = async (url: unknown, init?: RequestInit) => {
    const { pathname } = new URL(String(url));
    const body = new URLSearchParams(String(init?.body));
    stripeCalls.push({ path: pathname, body: Object.fromEntries(body) });

    return Response.json({ id: "1", url: `https://stripe.example${pathname}` });
  };

  const stripe = new Stripe(config.STRIPE_SECRET_KEY, {
    httpClient: Stripe.createFetchHttpClient(stripeServer as typeof fetch),
  });

  const services: Services = {
    config,
    db,
    stripe,
    sendEmail: async (email) => {
      emails.push(email);
    },
    post: async (url, body, headers) => {
      posts.push({ url, body, headers });
      const answer = postAnswers.shift() ?? 200;
      if (answer === "no answer") throw new Error("No answer in time.");
      return answer;
    },
  };
  const app = await buildApp(services);

  return { app, db, services, emails, stripeCalls, posts, postAnswers };
}

let visitors = 0;

/** A browser: it keeps its cookie, and has its own network address. */
export function openBrowser({ app }: TestApp) {
  visitors += 1;
  const remoteAddress = `10.0.${visitors >> 8}.${visitors & 255}`;
  let session = "";

  return async (
    method: "GET" | "POST" | "PATCH" | "DELETE",
    url: string,
    payload?: object,
    headers: Record<string, string> = {},
  ) => {
    const response = await app.inject({
      method,
      url,
      remoteAddress,
      cookies: { session },
      headers,
      ...(payload && { payload }),
    });

    const cookie = response.cookies.find(({ name }) => name === "session");
    if (cookie) session = cookie.value;

    return {
      status: response.statusCode,
      headers: response.headers,
      // The tests check the content, so the exact type does not help here.
      body: response.body ? response.json() : undefined,
    };
  };
}

export const PASSWORD = "correct horse battery";

let people = 0;

/** A new person with an account and a team of their own. */
export async function signUp(test: TestApp, name: string) {
  people += 1;
  const send = openBrowser(test);
  const email = `${name.toLowerCase()}.${people}@example.com`;

  const signup = await send("POST", "/auth/signup", {
    name,
    email,
    password: PASSWORD,
    teamName: `${name}'s team`,
  });
  const me = await send("GET", "/me");

  return {
    send,
    email,
    id: signup.body.id as string,
    teamId: me.body.teams[0].id as string,
  };
}

type Person = Awaited<ReturnType<typeof signUp>>;

/** Invites a person and lets them accept with the link from the email. */
export async function join(
  test: TestApp,
  owner: Person,
  guest: Person,
  role: "admin" | "viewer",
) {
  await owner.send("POST", `/teams/${owner.teamId}/invitations`, {
    email: guest.email,
    role,
  });
  await guest.send("POST", "/invitations/accept", { token: lastToken(test) });
}

/** The token in the newest email. */
export function lastToken({ emails }: TestApp): string {
  return emails.at(-1)?.text.split("token=")[1] ?? "";
}

type SubscriptionEvent = {
  teamId: string;
  /** Unique within the team. */
  id?: string;
  type?: "created" | "updated" | "deleted";
  price?: string;
  status?: string;
  /** Seconds after the first event. */
  time?: number;
};

/** Sends an event the way Stripe does: as text, with a signature. */
export function sendStripeEvent(
  { app }: TestApp,
  {
    teamId,
    id = "event",
    type = "updated",
    price = "price_team",
    status = "active",
    time = 0,
  }: SubscriptionEvent,
  secret = config.STRIPE_WEBHOOK_SECRET,
) {
  const payload = JSON.stringify({
    id: `${id}_${teamId}`,
    object: "event",
    type: `customer.subscription.${type}`,
    created: 1_800_000_000 + time,
    data: {
      object: {
        id: "sub_1",
        object: "subscription",
        customer: `customer_of_${teamId}`,
        status,
        metadata: { teamId },
        items: { data: [{ price: { id: price } }] },
      },
    },
  });

  return app.inject({
    method: "POST",
    url: "/stripe/webhook",
    payload,
    headers: {
      "content-type": "application/json",
      "stripe-signature": Stripe.webhooks.generateTestHeaderString({
        payload,
        secret,
      }),
    },
  });
}
