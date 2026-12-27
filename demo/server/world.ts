import Stripe from "stripe";
import { buildApp } from "../../src/app.ts";
import { record } from "../../src/audit/log.ts";
import { hashPassword } from "../../src/auth/passwords.ts";
import { createToken, daysFromNow, hashToken } from "../../src/auth/tokens.ts";
import type { Plan } from "../../src/billing/plans.ts";
import type { Config } from "../../src/config.ts";
import type { Database } from "../../src/db/client.ts";
import { memberships, sessions, teams, users } from "../../src/db/schema.ts";
import type { Role } from "../../src/teams/access.ts";

/** What the page learns about a request. It never hears more than this. */
export type Seen = {
  method: string;
  url: string;
  status: number;
  /** The word for the error, such as "no_seat_left". */
  code: string | null;
  /** This answer was given before. */
  replayed: boolean;
  ms: number;
};

export type Answer = Seen & {
  // Every route has another content, and the demo only shows it.
  body: any;
};

export type Person = { id: string; email: string; session: string };
export type Statement = { text: string; values: unknown[] };

const config: Config = {
  DATABASE_URL: "postgres://in-this-browser",
  APP_URL: "https://app.example.com",
  PORT: 4000,
  TRUST_PROXY: false,
  SIGNING_KEY: "a key that only this page knows",
  STRIPE_SECRET_KEY: "sk_test_example",
  STRIPE_WEBHOOK_SECRET: "whsec_example",
  STRIPE_PRICE_STARTER: "price_starter",
  STRIPE_PRICE_TEAM: "price_team",
  STRIPE_PRICE_BUSINESS: "price_business",
};

export type World = Awaited<ReturnType<typeof createWorld>>;

/**
 * The real server with a few people in it. Only the outside is made up: Stripe,
 * emails and the network addresses of the visitors.
 */
export async function createWorld(db: Database, statements: Statement[]) {
  let stripeCalls = 0;
  const stripe = new Stripe(config.STRIPE_SECRET_KEY, {
    httpClient: Stripe.createFetchHttpClient((async () => {
      stripeCalls += 1;
      return Response.json({
        id: "1",
        url: `https://checkout.stripe.com/pay/${stripeCalls}`,
      });
    }) as unknown as typeof fetch),
  });
  const app = await buildApp({
    config,
    db,
    stripe,
    sendEmail: async () => {},
    post: async () => 200,
  });

  const password = "correct horse battery";
  // Everybody here has the same password, so it is only worked out once.
  const passwordHash = await hashPassword(password);
  let report: (seen: Seen) => void = () => {};
  let visitors = 0;

  /** Another computer on the internet. */
  function visitor(session = "", silent = false) {
    visitors += 1;
    const remoteAddress = `203.0.${visitors >> 8}.${visitors & 255}`;

    return async (
      method: "GET" | "POST" | "PATCH" | "DELETE",
      url: string,
      payload?: object | string,
      headers: Record<string, string> = {},
    ): Promise<Answer> => {
      const start = performance.now();
      const response = await app.inject({
        method,
        url,
        remoteAddress,
        cookies: { session },
        headers,
        ...(payload !== undefined && { payload }),
      });
      const body = response.body ? response.json() : null;
      const seen: Seen = {
        method,
        url,
        status: response.statusCode,
        code: body?.error?.code ?? null,
        replayed: Boolean(response.headers["idempotency-replayed"]),
        ms: performance.now() - start,
      };
      if (!silent) report(seen);

      return { ...seen, body };
    };
  }

  /** A request that the page does not hear about. */
  const quiet = ({ session }: Person, url: string, body?: object) =>
    visitor(session, true)(body ? "POST" : "GET", url, body);

  let people = 0;

  async function person(name: string): Promise<Person> {
    people += 1;
    const email = `${name.toLowerCase()}.${people}@example.com`;
    const [user] = await db
      .insert(users)
      .values({ name, email, passwordHash })
      .returning();
    const session = createToken();
    await db.insert(sessions).values({
      tokenHash: hashToken(session),
      userId: user!.id,
      expiresAt: daysFromNow(1),
    });

    return { id: user!.id, email, session };
  }

  async function team(
    name: string,
    plan: Plan | null,
    members: [Person, Role][],
  ) {
    const [created] = await db.insert(teams).values({ name, plan }).returning();
    const { id } = created!;
    await db.insert(memberships).values(
      members.map(([member, role], i) => ({
        teamId: id,
        userId: member.id,
        role,
        createdAt: new Date(Date.now() + i),
      })),
    );
    await record(db, id, {
      actor: members[0]![0].email,
      action: "team.created",
      details: { name },
    });

    return id;
  }

  return {
    config,
    db,
    password,
    statements,
    person,
    team,
    visitor,
    quiet,
    stripeCalls: () => stripeCalls,
    /** Tells the page about every request, until the next call. */
    listen(listener: (seen: Seen) => void) {
      report = listener;
    },
  };
}
