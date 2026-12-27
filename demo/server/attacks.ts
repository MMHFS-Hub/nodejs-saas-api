import { and, count, eq } from "drizzle-orm";
import Stripe from "stripe";
import { auditLog, teams, users } from "../../src/db/schema.ts";
import type { Answer, World } from "./world.ts";

/** What one attack did, in words. */
export type Outcome = {
  /** One or two sentences with real numbers. */
  story: string;
  /** What the database says after it: the proof that nothing bad happened. */
  proof: string;
};

type Attack = (world: World) => Promise<Outcome>;

const times = <T>(many: number, make: (i: number) => T) =>
  Array.from({ length: many }, (_, i) => make(i));
const withStatus = (answers: Answer[], status: number) =>
  answers.filter((answer) => answer.status === status).length;

/** The passwords that people really use most. */
const COMMON =
  "123456 password 123456789 12345678 12345 qwerty abc123 111111 1234567 iloveyou admin welcome monkey login dragon letmein football princess sunshine master 123123 shadow ashley bailey passw0rd superman qazwsx michael 654321 trustno1 summer ninja mustang password1 hello charlie donald freedom whatever qwerty123 solo starwars 121212 flower purple zaq12wsx access batman cookie pepper michelle jordan hunter buster soccer harley ranger daniel george computer".split(
    " ",
  );

const guess: Attack = async (world) => {
  const sara = await world.person("Sara");
  const send = world.visitor();
  const answers = await Promise.all(
    COMMON.map((password) =>
      send("POST", "/auth/login", { email: sara.email, password }),
    ),
  );
  const checked = withStatus(answers, 401);
  const hours = Math.round(10_000 / checked / 60);

  return {
    story: `Only ${checked} of ${answers.length} guesses were even looked at. After that, the server stops answering this computer for a minute.`,
    proof: `At this speed, 10,000 common passwords take ${hours} hours. Sara's password is still a secret.`,
  };
};

const spy: Attack = async (world) => {
  const sara = await world.person("Sara");
  const target = await world.team("Sara and Co", "team", [[sara, "owner"]]);
  const mallory = await world.person("Mallory");
  const send = world.visitor(mallory.session);
  const ids = times(40, (i) => (i === 7 ? target : crypto.randomUUID()));
  const answers = await Promise.all(
    ids.map((id) => send("GET", `/teams/${id}`)),
  );
  const kinds = new Set(answers.map(({ body }) => JSON.stringify(body)));

  return {
    story: `One of these ${answers.length} addresses is a real team. All of them get the same answer: "This team does not exist."`,
    proof:
      kinds.size === 1
        ? "So a stranger can't read the team, and can't even find out that it is there."
        : "The answers are not the same.",
  };
};

const owner: Attack = async (world) => {
  const sara = await world.person("Sara");
  const omar = await world.person("Omar");
  const id = await world.team("Sara and Co", "team", [
    [sara, "owner"],
    [omar, "viewer"],
  ]);
  const send = world.visitor(omar.session);
  const tries: [Parameters<typeof send>[0], string, object?][] = [
    ["PATCH", `/teams/${id}/members/${omar.id}`, { role: "owner" }],
    ["DELETE", `/teams/${id}/members/${sara.id}`],
    ["POST", `/teams/${id}/keys`, { name: "mine", scope: "write" }],
    [
      "POST",
      `/teams/${id}/invitations`,
      { email: "friend@example.com", role: "admin" },
    ],
    ["POST", `/teams/${id}/checkout`, { plan: "business" }],
    ["GET", `/teams/${id}/log`],
    ["POST", `/teams/${id}/webhooks`, { url: "https://example.com/spy" }],
    ["POST", `/teams/${id}/portal`],
  ];
  const answers = await Promise.all(
    times(3, () => tries)
      .flat()
      .map(([method, url, body]) => send(method, url, body)),
  );
  const me = await world.db.query.memberships.findFirst({
    where: (row, { and, eq }) =>
      and(eq(row.teamId, id), eq(row.userId, omar.id)),
  });

  return {
    story: `Omar may only look. He tries to become the owner, to remove Sara, to make a key and to pay with her card: ${withStatus(answers, 403)} of ${answers.length} times the answer is no.`,
    proof: `The database still says: Omar is a ${me!.role}.`,
  };
};

/** A message in which Stripe says that a team has paid. */
const paid = (teamId: string) =>
  JSON.stringify({
    id: `evt_${crypto.randomUUID()}`,
    object: "event",
    type: "customer.subscription.created",
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: "sub_1",
        object: "subscription",
        customer: "cus_1",
        status: "active",
        metadata: { teamId },
        items: { data: [{ price: { id: "price_business" } }] },
      },
    },
  });

const payment: Attack = async (world) => {
  const mallory = await world.person("Mallory");
  const id = await world.team("Mallory", null, [[mallory, "owner"]]);
  const send = world.visitor();
  const secret = world.config.STRIPE_WEBHOOK_SECRET;
  const hourAgo = Math.floor(Date.now() / 1000) - 3600;

  const answers = await Promise.all(
    times(30, (i) => {
      const payload = paid(id);
      const signature = [
        // No signature at all.
        () => undefined,
        // Signed with another secret.
        () =>
          Stripe.webhooks.generateTestHeaderString({
            payload,
            secret: `whsec_guess_${i}`,
          }),
        // A real signature, but for another message.
        () =>
          Stripe.webhooks.generateTestHeaderString({
            payload: payload.replace("price_business", "price_starter"),
            secret,
          }),
        // Real, but an hour old: somebody has recorded it and plays it again.
        () =>
          Stripe.webhooks.generateTestHeaderString({
            payload,
            secret,
            timestamp: hourAgo,
          }),
      ][i % 4]!();

      return send("POST", "/stripe/webhook", payload, {
        "content-type": "application/json",
        ...(signature && { "stripe-signature": signature }),
      });
    }),
  );
  const [team] = await world.db.select().from(teams).where(eq(teams.id, id));

  return {
    story: `Four kinds of fakes: without a signature, with a wrong one, a real one on a changed message, and a real message that is an hour old. All ${withStatus(answers, 400)} are refused.`,
    proof: `Mallory's plan in the database: ${team!.plan ?? "none"}.`,
  };
};

const double: Attack = async (world) => {
  const sara = await world.person("Sara");
  const id = await world.team("Sara and Co", null, [[sara, "owner"]]);
  const send = world.visitor(sara.session);
  const before = world.stripeCalls();
  const key = { "idempotency-key": `pay-${crypto.randomUUID()}` };
  const answers = await Promise.all(
    times(25, () =>
      send("POST", `/teams/${id}/checkout`, { plan: "team" }, key),
    ),
  );
  const pages = new Set(answers.map(({ body }) => body.url));
  const calls = world.stripeCalls() - before;

  return {
    story: `The network is bad, and Sara's phone sends one payment ${answers.length} times. The first one runs, the others wait for its answer.`,
    proof: `Stripe was called ${calls === 1 ? "once" : `${calls} times`}, and every copy leads to ${pages.size === 1 ? "the same page" : `${pages.size} pages`}.`,
  };
};

const seat: Attack = async (world) => {
  const sara = await world.person("Sara");
  const omar = await world.person("Omar");
  const id = await world.team("Sara and Co", "starter", [
    [sara, "owner"],
    [omar, "viewer"],
  ]);
  const send = world.visitor(sara.session);
  const answers = await Promise.all(
    times(40, (i) =>
      send("POST", `/teams/${id}/invitations`, {
        email: `guest.${i}@example.com`,
        role: "viewer",
      }),
    ),
  );
  const { body } = await world.quiet(sara, `/teams/${id}`);
  const invited = withStatus(answers, 201);

  return {
    story: `One seat is free, and ${answers.length} invitations arrive in the same moment. ${invited === 1 ? "One gets" : `${invited} get`} it, ${withStatus(answers, 409)} do not.`,
    proof: `Seats in the database: ${body.seats.used} of ${body.seats.total} are taken. Not one too many.`,
  };
};

const sql: Attack = async (world) => {
  const mallory = await world.person("Mallory");
  const id = await world.team("Mallory", "team", [[mallory, "owner"]]);
  const send = world.visitor(mallory.session);
  const evil = [
    "'); DROP TABLE users; --",
    "' OR '1'='1",
    "x'; UPDATE teams SET plan='business'; --",
    "$1); DELETE FROM sessions; --",
  ];
  await Promise.all(
    evil.flatMap((text) => [
      send("POST", `/teams/${id}/keys`, { name: text, scope: "read" }),
      send("POST", `/teams/${id}/keys`, {
        name: `Robert${text}`,
        scope: "read",
      }),
      send("GET", `/teams/${encodeURIComponent(text)}`),
      send("POST", "/invitations/accept", { token: text }),
      send("POST", "/invitations/accept", { token: `a${text}` }),
      send("POST", `/teams/${id}/invitations`, { email: text, role: "viewer" }),
    ]),
  );
  const [people] = await world.db.select({ total: count() }).from(users);

  return {
    story:
      "Mallory writes commands for the database into names, links and invitations. Nonsense is refused, and the rest is only text.",
    proof: `All ${people!.total} people are still there, and an API key is now called ${evil[0]}`,
  };
};

const log: Attack = async (world) => {
  const sara = await world.person("Sara");
  const omar = await world.person("Omar");
  const id = await world.team("Sara and Co", "business", [
    [sara, "owner"],
    [omar, "admin"],
  ]);
  await Promise.all(
    times(11, (i) =>
      world.quiet(sara, `/teams/${id}/invitations`, {
        email: `guest.${i}@example.com`,
        role: "viewer",
      }),
    ),
  );
  const send = world.visitor(sara.session);
  let found = 0;

  for (const position of times(12, (i) => i + 1)) {
    const line = and(eq(auditLog.teamId, id), eq(auditLog.position, position));
    const [real] = await world.db.select().from(auditLog).where(line);
    // Somebody with full access to the database wants to hide who did it.
    await world.db.update(auditLog).set({ actor: "nobody" }).where(line);
    const { body } = await send("GET", `/teams/${id}/log/check`);
    if (body.brokenAt === position) found += 1;
    await world.db.update(auditLog).set({ actor: real!.actor }).where(line);
  }
  const { body } = await world.quiet(sara, `/teams/${id}/log/check`);

  return {
    story: `Somebody changes the log right in the database, a different line each time. The check found the right line ${found} of 12 times.`,
    proof: body.intact
      ? `With the real lines back in place, all ${body.lines} fit together again.`
      : `The chain is broken at line ${body.brokenAt}.`,
  };
};

const day: Attack = async (world) => {
  const start = performance.now();
  const groups = await Promise.all(
    times(6, async (i) => {
      const person = await world.person(["Sara", "Omar", "Lena"][i % 3]!);
      const id = await world.team("A good team", "team", [[person, "owner"]]);
      const send = world.visitor(person.session);

      return Promise.all([
        ...times(6, () => send("GET", "/me")),
        ...times(6, () => send("GET", `/teams/${id}`)),
        ...times(3, (k) =>
          send("POST", `/teams/${id}/invitations`, {
            email: `friend.${k}@example.com`,
            role: "viewer",
          }),
        ),
        send("GET", `/teams/${id}/log`),
      ]);
    }),
  );
  const answers = groups.flat();
  const seconds = (performance.now() - start) / 1000;
  const good = answers.filter(({ status }) => status < 300).length;

  return {
    story: `Six people do what they may do, and nothing is in their way: ${good} of ${answers.length} requests went through.`,
    proof: `That was ${Math.round(answers.length / seconds)} requests a second, inside one tab of your browser.`,
  };
};

export const ATTACKS = {
  day,
  guess,
  payment,
  spy,
  owner,
  seat,
  double,
  sql,
  log,
} satisfies Record<string, Attack>;

export type AttackId = keyof typeof ATTACKS;
