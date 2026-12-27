import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { invitations } from "../src/db/schema.ts";
import {
  join,
  lastToken,
  sendStripeEvent,
  signUp,
  startApp,
  type TestApp,
} from "./helpers.ts";

let test: TestApp;
let owner: Awaited<ReturnType<typeof signUp>>;

beforeAll(async () => {
  test = await startApp();
});

beforeEach(async () => {
  owner = await signUp(test, "Olivia");
});

const invite = (email: string, role = "viewer", send = owner.send) =>
  send("POST", `/teams/${owner.teamId}/invitations`, { email, role });

const members = async () => {
  const { body } = await owner.send("GET", `/teams/${owner.teamId}`);
  return body.members.map(
    ({ name, role }: { name: string; role: string }) => `${name}: ${role}`,
  );
};

/** Pays for a plan, so the team has more than the 2 free seats. */
const payForTeamPlan = () => sendStripeEvent(test, { teamId: owner.teamId });

describe("who can see a team", () => {
  it("only its members", async () => {
    const outsider = await signUp(test, "Oscar");
    const answer = await outsider.send("GET", `/teams/${owner.teamId}`);
    const unknown = await outsider.send(
      "GET",
      "/teams/00000000-0000-4000-8000-000000000000",
    );

    expect(answer.status).toBe(404);
    expect(answer.body).toEqual(unknown.body);
  });
});

describe("invitations", () => {
  it("bring a person into the team with the chosen role", async () => {
    const guest = await signUp(test, "Adam");
    expect((await invite(guest.email, "admin")).status).toBe(201);
    expect(test.emails.at(-1)).toMatchObject({
      to: guest.email,
      subject: "Olivia invites you to Olivia's team",
    });

    const accepted = await guest.send("POST", "/invitations/accept", {
      token: lastToken(test),
    });

    expect(accepted.body).toEqual({ teamId: owner.teamId, role: "admin" });
    expect(await members()).toEqual(["Olivia: owner", "Adam: admin"]);
  });

  it("work once", async () => {
    const guest = await signUp(test, "Adam");
    await join(test, owner, guest, "viewer");
    const again = await guest.send("POST", "/invitations/accept", {
      token: lastToken(test),
    });

    expect(again.status).toBe(404);
  });

  it("work only for the invited email address", async () => {
    const guest = await signUp(test, "Adam");
    const other = await signUp(test, "Eve");
    await invite(guest.email);
    const token = lastToken(test);

    const wrong = await other.send("POST", "/invitations/accept", { token });
    expect(wrong.body.error.code).toBe("wrong_account");

    // The mistake of someone else does not use up the invitation.
    const right = await guest.send("POST", "/invitations/accept", { token });
    expect(right.status).toBe(200);
  });

  it("stop working after 7 days", async () => {
    const guest = await signUp(test, "Adam");
    await invite(guest.email);
    await test.db
      .update(invitations)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(invitations.email, guest.email));

    const late = await guest.send("POST", "/invitations/accept", {
      token: lastToken(test),
    });
    expect(late.body.error.code).toBe("invitation_not_found");
  });

  it("can be sent by an admin, but not by a viewer", async () => {
    await payForTeamPlan();
    const admin = await signUp(test, "Adam");
    const viewer = await signUp(test, "Vera");
    await join(test, owner, admin, "admin");
    await join(test, owner, viewer, "viewer");

    expect((await invite("a@example.com", "viewer", admin.send)).status).toBe(
      201,
    );
    expect((await invite("b@example.com", "viewer", viewer.send)).status).toBe(
      403,
    );
  });

  it("can't make someone an owner", async () => {
    expect((await invite("a@example.com", "owner")).status).toBe(400);
  });

  it("stop when all seats of the plan are taken", async () => {
    expect((await invite("a@example.com")).status).toBe(201);
    expect((await invite("a@example.com", "admin")).status).toBe(201);
    expect((await invite("b@example.com")).body.error).toMatchObject({
      code: "no_seat_left",
      message: expect.stringContaining("All 2 seats are taken"),
    });

    await payForTeamPlan();
    expect((await invite("b@example.com")).status).toBe(201);
  });

  it("are refused for someone who is already in the team", async () => {
    expect((await invite(owner.email)).body.error.code).toBe("already_member");
  });
});

describe("roles", () => {
  const change = (userId: string, role: string, send = owner.send) =>
    send("PATCH", `/teams/${owner.teamId}/members/${userId}`, { role });

  it("are changed by an owner, not by an admin", async () => {
    const admin = await signUp(test, "Adam");
    await join(test, owner, admin, "admin");

    expect((await change(admin.id, "owner", admin.send)).status).toBe(403);
    expect((await change(admin.id, "viewer")).status).toBe(200);
    expect(await members()).toEqual(["Olivia: owner", "Adam: viewer"]);
  });

  it("always leave one owner", async () => {
    expect((await change(owner.id, "viewer")).body.error.code).toBe(
      "last_owner",
    );

    const second = await signUp(test, "Adam");
    await join(test, owner, second, "admin");
    await change(second.id, "owner");

    expect((await change(owner.id, "viewer")).status).toBe(200);
  });
});

describe("leaving and removing", () => {
  const remove = (userId: string, send = owner.send) =>
    send("DELETE", `/teams/${owner.teamId}/members/${userId}`);

  it("lets a viewer leave, but not remove others", async () => {
    const viewer = await signUp(test, "Vera");
    await join(test, owner, viewer, "viewer");

    expect((await remove(owner.id, viewer.send)).status).toBe(403);
    expect((await remove(viewer.id, viewer.send)).status).toBe(204);
    expect(await members()).toEqual(["Olivia: owner"]);
  });

  it("lets an admin remove viewers, but no owner", async () => {
    await payForTeamPlan();
    const admin = await signUp(test, "Adam");
    const viewer = await signUp(test, "Vera");
    await join(test, owner, admin, "admin");
    await join(test, owner, viewer, "viewer");

    expect((await remove(owner.id, admin.send)).status).toBe(403);
    expect((await remove(viewer.id, admin.send)).status).toBe(204);
  });

  it("does not let the last owner leave", async () => {
    expect((await remove(owner.id)).body.error.code).toBe("last_owner");
  });
});
