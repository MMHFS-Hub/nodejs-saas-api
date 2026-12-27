import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { sessions, users } from "../src/db/schema.ts";
import {
  config,
  openBrowser,
  PASSWORD,
  signUp,
  startApp,
  type TestApp,
} from "./helpers.ts";

let test: TestApp;

beforeAll(async () => {
  test = await startApp();
});

describe("signing up", () => {
  it("creates an account and a team, and signs the person in", async () => {
    const { send, email } = await signUp(test, "Sara");
    const me = await send("GET", "/me");

    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({
      email,
      teams: [{ name: "Sara's team", role: "owner", plan: null }],
    });
  });

  it("says which fields are wrong", async () => {
    const send = openBrowser(test);
    const answer = await send("POST", "/auth/signup", {
      name: "",
      email: "sara@",
      password: "short",
      teamName: "Team",
    });

    expect(answer.status).toBe(400);
    expect(answer.body.error.code).toBe("invalid_input");
    expect(Object.keys(answer.body.error.fields)).toEqual([
      "name",
      "email",
      "password",
    ]);
  });

  it("allows one account for an email address, in any spelling", async () => {
    const { email } = await signUp(test, "Omar");
    const answer = await openBrowser(test)("POST", "/auth/signup", {
      name: "Omar",
      email: ` ${email.toUpperCase()} `,
      password: PASSWORD,
      teamName: "Second team",
    });

    expect(answer.status).toBe(409);
    expect(answer.body.error.code).toBe("email_taken");
  });

  it("saves only a hash of the password, and never sends it", async () => {
    const answer = await openBrowser(test)("POST", "/auth/signup", {
      name: "Lina",
      email: "lina@example.com",
      password: PASSWORD,
      teamName: "Lina's team",
    });

    const saved = await test.db.query.users.findFirst({
      where: eq(users.id, answer.body.id),
    });

    expect(saved?.passwordHash).toMatch(/^32768\$8\$3\$/);
    expect(saved?.passwordHash).not.toContain(PASSWORD);
    expect(Object.keys(answer.body).sort()).toEqual(["email", "id", "name"]);
  });
});

describe("signing in", () => {
  it("works with the right password", async () => {
    const { email } = await signUp(test, "Ali");
    const send = openBrowser(test);
    const login = await send("POST", "/auth/login", {
      email,
      password: PASSWORD,
    });

    expect(login.status).toBe(200);
    expect((await send("GET", "/me")).body.email).toBe(email);
  });

  it("does not tell if an account exists", async () => {
    const { email } = await signUp(test, "Hana");
    const send = openBrowser(test);
    const wrongPassword = await send("POST", "/auth/login", {
      email,
      password: "wrong password",
    });
    const unknownEmail = await send("POST", "/auth/login", {
      email: "nobody@example.com",
      password: PASSWORD,
    });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.body).toEqual(wrongPassword.body);
  });

  it("stops someone who tries many passwords", async () => {
    const send = openBrowser(test);
    const statuses = [];

    for (let attempt = 1; attempt <= 11; attempt += 1) {
      const { status } = await send("POST", "/auth/login", {
        email: "sara@example.com",
        password: `guess ${attempt}`,
      });
      statuses.push(status);
    }

    expect(statuses).toEqual([...Array(10).fill(401), 429]);
  });
});

describe("the session", () => {
  it("is in a cookie that scripts and other sites can't use", async () => {
    const { body, headers } = await openBrowser(test)("POST", "/auth/signup", {
      name: "Mei",
      email: "mei@example.com",
      password: PASSWORD,
      teamName: "Mei's team",
    });
    const cookie = String(headers["set-cookie"]);

    expect(cookie).toMatch(/HttpOnly; Secure; SameSite=Lax/);

    // The database has only a hash of what is in the cookie.
    const token = /session=([^;]+)/.exec(cookie)?.[1];
    const [saved] = await test.db
      .select()
      .from(sessions)
      .where(eq(sessions.userId, body.id));

    expect(token).toHaveLength(43);
    expect(saved?.tokenHash).not.toContain(token);
  });

  it("ends when the person signs out", async () => {
    const { id, send } = await signUp(test, "Tom");
    await send("POST", "/auth/logout");

    expect((await send("GET", "/me")).status).toBe(401);
    expect(await test.db.$count(sessions, eq(sessions.userId, id))).toBe(0);
  });

  it("ends after 30 days", async () => {
    const { id, send } = await signUp(test, "Emma");
    await test.db
      .update(sessions)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(sessions.userId, id));

    expect((await send("GET", "/me")).status).toBe(401);
  });

  it("can't be used by another website", async () => {
    const { send } = await signUp(test, "Noah");
    const from = (origin: string) =>
      send("POST", "/auth/logout", undefined, { origin });

    expect((await from("https://evil.example")).status).toBe(403);
    expect((await from(config.APP_URL)).status).toBe(204);
  });
});

describe("the server", () => {
  it("answers on /health when the database works", async () => {
    const { body } = await openBrowser(test)("GET", "/health");

    expect(body).toEqual({ status: "ok" });
  });

  it("describes its routes for the docs page", async () => {
    const { body } = await openBrowser(test)("GET", "/docs/openapi.json");

    expect(Object.keys(body.paths)).toEqual(
      expect.arrayContaining(["/auth/signup", "/teams/{teamId}/checkout"]),
    );
  });

  it("has the same error shape for an unknown address", async () => {
    const { status, body } = await openBrowser(test)("GET", "/nothing");

    expect(status).toBe(404);
    expect(body.error.code).toBe("not_found");
  });
});
