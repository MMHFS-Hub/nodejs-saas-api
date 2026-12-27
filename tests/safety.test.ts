import { eq, sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { apiKeys, auditLog, deliveries, webhooks } from "../src/db/schema.ts";
import {
  deliverNext,
  secretOf,
  signatureOf,
} from "../src/webhooks/messages.ts";
import { isInside, postOutside } from "../src/webhooks/post.ts";
import {
  config,
  join,
  openBrowser,
  sendStripeEvent,
  signUp,
  startApp,
  type TestApp,
} from "./helpers.ts";

let test: TestApp;
let owner: Awaited<ReturnType<typeof signUp>>;
let team: string;

beforeAll(async () => {
  test = await startApp();
});

beforeEach(async () => {
  test.stripeCalls.length = 0;
  test.posts.length = 0;
  test.postAnswers.length = 0;
  owner = await signUp(test, "Olivia");
  team = `/teams/${owner.teamId}`;
});

describe("a request that is sent twice", () => {
  const once = { "idempotency-key": "order-4711" };

  it("runs once, also when all copies come at the same moment", async () => {
    const answers = await Promise.all(
      Array.from({ length: 20 }, () =>
        owner.send("POST", `${team}/checkout`, { plan: "team" }, once),
      ),
    );

    expect(test.stripeCalls).toHaveLength(1);
    expect(new Set(answers.map(({ body }) => body.url)).size).toBe(1);
    expect(answers.every(({ status }) => status === 200)).toBe(true);
    expect(
      answers.filter(({ headers }) => headers["idempotency-replayed"]),
    ).toHaveLength(19);
  });

  it("gets the same refusal again", async () => {
    const send = () =>
      owner.send("POST", `${team}/invitations`, { email: "x" }, once);

    expect((await send()).status).toBe(400);
    expect((await send()).status).toBe(400);
  });

  it("can't bring another content under the same key", async () => {
    await owner.send("POST", `${team}/checkout`, { plan: "team" }, once);
    const { status, body } = await owner.send(
      "POST",
      `${team}/checkout`,
      { plan: "business" },
      once,
    );

    expect(status).toBe(422);
    expect(body.error.code).toBe("key_used_before");
  });

  it("does not get the answer that belongs to somebody else", async () => {
    await owner.send("POST", `${team}/checkout`, { plan: "team" }, once);
    const stranger = await signUp(test, "Sam");
    const { status } = await stranger.send(
      "POST",
      `${team}/checkout`,
      { plan: "team" },
      once,
    );

    expect(status).toBe(404);
  });

  it("counts twice without the header, because nobody asked", async () => {
    await owner.send("POST", `${team}/checkout`, { plan: "team" });
    await owner.send("POST", `${team}/checkout`, { plan: "team" });

    expect(test.stripeCalls).toHaveLength(2);
  });
});

describe("an API key", () => {
  const create = async (scope: "read" | "write") => {
    const { body } = await owner.send("POST", `${team}/keys`, {
      name: "deploy",
      scope,
    });
    const program = openBrowser(test);
    const headers = { authorization: `Bearer ${body.key}` };

    return {
      id: body.id as string,
      key: body.key as string,
      send: (method: "GET" | "POST" | "PATCH", url: string, payload?: object) =>
        program(method, url, payload, headers),
    };
  };

  it("reads the team, but changes nothing", async () => {
    const program = await create("read");

    expect((await program.send("GET", team)).status).toBe(200);
    const invitation = { email: "new@example.com", role: "viewer" };
    expect(
      (await program.send("POST", `${team}/invitations`, invitation)).status,
    ).toBe(403);
  });

  it("can invite people when it may write", async () => {
    const program = await create("write");
    const { status } = await program.send("POST", `${team}/invitations`, {
      email: "new@example.com",
      role: "viewer",
    });

    expect(status).toBe(201);
    expect(test.emails.at(-1)?.subject).toMatch(/^deploy invites you/);
  });

  it("never pays, never changes roles and never makes other keys", async () => {
    const program = await create("write");

    expect(
      (await program.send("POST", `${team}/checkout`, { plan: "team" })).status,
    ).toBe(403);
    expect(
      (
        await program.send("PATCH", `${team}/members/${owner.id}`, {
          role: "viewer",
        })
      ).status,
    ).toBe(403);
    const { body } = await program.send("POST", `${team}/keys`, {
      name: "copy",
      scope: "write",
    });
    expect(body.error.code).toBe("not_with_a_key");
  });

  it("does not open another team", async () => {
    const program = await create("write");
    const other = await signUp(test, "Sam");
    const { status } = await program.send("GET", `/teams/${other.teamId}`);

    expect(status).toBe(404);
  });

  it("stops working when it is removed", async () => {
    const program = await create("read");
    await owner.send("DELETE", `${team}/keys/${program.id}`);
    const { status, body } = await program.send("GET", team);

    expect(status).toBe(401);
    expect(body.error.code).toBe("wrong_key");
  });

  it("is saved as a hash, and shown only once", async () => {
    const { key } = await create("read");
    const [saved] = await test.db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.teamId, owner.teamId));
    const { body } = await owner.send("GET", `${team}/keys`);

    expect(JSON.stringify(saved)).not.toContain(key);
    expect(JSON.stringify(body)).not.toContain(key);
    expect(body[0].ending).toBe(key.slice(-4));
  });
});

describe("the log", () => {
  const check = async () => (await owner.send("GET", `${team}/log/check`)).body;
  const line = (position: number) =>
    sql`team_id = ${owner.teamId} and position = ${position}`;

  beforeEach(async () => {
    const guest = await signUp(test, "Greta");
    await join(test, owner, guest, "viewer");
    await owner.send("PATCH", `${team}/members/${guest.id}`, { role: "admin" });
  });

  it("says who did what", async () => {
    const { body } = await owner.send("GET", `${team}/log`);

    expect(body.map(({ action }: { action: string }) => action)).toEqual([
      "role.changed",
      "member.joined",
      "member.invited",
      "team.created",
    ]);
    expect(body[0].actor).toBe(owner.email);
    expect(await check()).toEqual({ intact: true, lines: 4, brokenAt: null });
  });

  it("shows which line somebody changed in the database", async () => {
    await test.db.update(auditLog).set({ actor: "nobody" }).where(line(2));

    expect(await check()).toMatchObject({ intact: false, brokenAt: 2 });
  });

  it("notices a line that is gone", async () => {
    await test.db.delete(auditLog).where(line(3));

    expect(await check()).toMatchObject({ intact: false, brokenAt: 3 });
  });

  it("has no line for a change that was refused", async () => {
    await owner.send("PATCH", `${team}/members/${owner.id}`, {
      role: "viewer",
    });

    expect((await check()).lines).toBe(4);
  });

  it("is not for viewers", async () => {
    const viewer = await signUp(test, "Vera");
    const { status } = await viewer.send("GET", `${team}/log`);

    expect(status).toBe(404);
  });
});

describe("a webhook", () => {
  const url = "https://example.com/hooks";
  const listen = async () =>
    (await owner.send("POST", `${team}/webhooks`, { url })).body as {
      id: string;
      secret: string;
    };
  const messages = async (id: string) =>
    (await owner.send("GET", `${team}/webhooks/${id}/deliveries`)).body;
  /** As if the pause after a failed try were over. */
  const later = () =>
    test.db
      .update(deliveries)
      .set({ nextAttemptAt: new Date(0) })
      .where(sql`next_attempt_at is not null`);

  it("hears about a change, with a signature that it can check", async () => {
    const { secret } = await listen();
    await sendStripeEvent(test, { teamId: owner.teamId });
    await deliverNext(test.services);

    const [post] = test.posts;
    expect(JSON.parse(post!.body)).toMatchObject({
      event: "plan.changed",
      data: { from: null, to: "team" },
    });
    const signature = post!.headers["webhook-signature"]!;
    const time = Number(signature.match(/t=(\d+)/)?.[1]) * 1000;
    expect(signature).toBe(signatureOf(secret, post!.body, time));
  });

  it("gets the message again until it answers", async () => {
    const { id } = await listen();
    test.postAnswers.push("no answer", 500, 200);
    await sendStripeEvent(test, { teamId: owner.teamId });

    await deliverNext(test.services);
    expect(await deliverNext(test.services)).toBe(false);
    await later();
    await deliverNext(test.services);
    await later();
    await deliverNext(test.services);
    await later();
    expect(await deliverNext(test.services)).toBe(false);

    expect(test.posts).toHaveLength(3);
    const [message] = await messages(id);
    expect(message).toMatchObject({ attempts: 3, lastStatus: 200 });
    expect(message.deliveredAt).not.toBeNull();
  });

  it("is given up after seven tries", async () => {
    const { id } = await listen();
    await sendStripeEvent(test, { teamId: owner.teamId });
    for (let i = 0; i < 9; i++) {
      test.postAnswers.push(503);
      await deliverNext(test.services);
      await later();
    }

    const [message] = await messages(id);
    expect(message).toMatchObject({ attempts: 7, nextAttemptAt: null });
  });

  it("hears nothing about a change that did not happen", async () => {
    const { id } = await listen();
    await sendStripeEvent(test, {
      teamId: owner.teamId,
      price: "price_forgotten",
    });

    expect(await messages(id)).toEqual([]);
  });

  it("has a secret that is not in the database", async () => {
    const { id, secret } = await listen();
    const [saved] = await test.db
      .select()
      .from(webhooks)
      .where(eq(webhooks.id, id));

    expect(secret).toBe(secretOf(config.SIGNING_KEY, id));
    expect(JSON.stringify(saved)).not.toContain(secret);
  });

  it.each(["http://example.com", "https://localhost", "https://10.0.0.1/x"])(
    "can't point to %s",
    async (wrong) => {
      const { status } = await owner.send("POST", `${team}/webhooks`, {
        url: wrong,
      });
      expect(status).toBe(400);
    },
  );
});

describe("messages to the outside", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "169.254.169.254",
    "192.168.0.9",
    "::1",
    "fd00::1",
    "::ffff:10.0.0.1",
  ])("never go to %s, which is inside", (address) => {
    expect(isInside(address)).toBe(true);
  });

  it("may go to the internet", () => {
    expect(isInside("93.184.216.34")).toBe(false);
    expect(isInside("2606:2800:220:1:248:1893:25c8:1946")).toBe(false);
  });

  it("are stopped when a name leads inside", async () => {
    await expect(postOutside("https://localhost/", "{}", {})).rejects.toThrow(
      /not on the internet/,
    );
  });
});
