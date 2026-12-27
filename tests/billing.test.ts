import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  join,
  sendStripeEvent,
  signUp,
  startApp,
  type TestApp,
} from "./helpers.ts";

let test: TestApp;
let owner: Awaited<ReturnType<typeof signUp>>;
let teamId: string;

beforeAll(async () => {
  test = await startApp();
});

beforeEach(async () => {
  test.stripeCalls.length = 0;
  owner = await signUp(test, "Olivia");
  teamId = owner.teamId;
});

const plan = async () =>
  (await owner.send("GET", `/teams/${teamId}`)).body.plan;

describe("paying for a plan", () => {
  it("sends the owner to Stripe with the right price and team", async () => {
    const { body } = await owner.send("POST", `/teams/${teamId}/checkout`, {
      plan: "team",
    });

    expect(body.url).toBe("https://stripe.example/v1/checkout/sessions");
    expect(test.stripeCalls[0]?.body).toMatchObject({
      mode: "subscription",
      "line_items[0][price]": "price_team",
      "subscription_data[metadata][teamId]": teamId,
      customer_email: owner.email,
    });
  });

  it("is only for the owner", async () => {
    const admin = await signUp(test, "Adam");
    await join(test, owner, admin, "admin");
    const { status } = await admin.send("POST", `/teams/${teamId}/checkout`, {
      plan: "team",
    });

    expect(status).toBe(403);
    expect(test.stripeCalls).toHaveLength(0);
  });

  it("can't start a second subscription for the same team", async () => {
    await sendStripeEvent(test, { teamId });
    const { body } = await owner.send("POST", `/teams/${teamId}/checkout`, {
      plan: "business",
    });

    expect(body.error.code).toBe("already_paying");
  });

  it("opens the portal once there is a customer", async () => {
    const before = await owner.send("POST", `/teams/${teamId}/portal`);
    expect(before.body.error.code).toBe("no_customer");

    await sendStripeEvent(test, { teamId });
    const after = await owner.send("POST", `/teams/${teamId}/portal`);

    expect(after.status).toBe(200);
    expect(test.stripeCalls.at(-1)?.body["customer"]).toBe(
      `customer_of_${teamId}`,
    );
  });
});

describe("events from Stripe", () => {
  it("give the team its plan", async () => {
    const answer = await sendStripeEvent(test, { teamId });

    expect(answer.statusCode).toBe(200);
    expect(await plan()).toBe("team");
  });

  it("are refused with a wrong signature", async () => {
    const event = { teamId, price: "price_business" };
    const answer = await sendStripeEvent(test, event, "whsec_someone_else");

    expect(answer.statusCode).toBe(400);
    expect(await plan()).toBeNull();
  });

  it("count once, also when Stripe sends them twice", async () => {
    await sendStripeEvent(test, { teamId, id: "first" });
    await sendStripeEvent(test, { teamId, id: "second", status: "canceled" });
    await sendStripeEvent(test, { teamId, id: "first" });

    expect(await plan()).toBeNull();
  });

  it("change nothing when they arrive too late", async () => {
    await sendStripeEvent(test, {
      teamId,
      id: "new",
      price: "price_business",
      time: 60,
    });
    await sendStripeEvent(test, {
      teamId,
      id: "old",
      price: "price_starter",
      time: 0,
    });

    expect(await plan()).toBe("business");
  });

  it.each([
    ["active", "team"],
    ["trialing", "team"],
    ["past_due", "team"],
    ["unpaid", null],
    ["canceled", null],
  ])(
    "a subscription that is %s gives the plan %s",
    async (status, expected) => {
      await sendStripeEvent(test, { teamId, status });

      expect(await plan()).toBe(expected);
    },
  );

  it("ask Stripe to try again when a price has no plan here", async () => {
    const price = "price_forgotten";
    const answer = await sendStripeEvent(test, { teamId, price });

    // The event is not marked as done, so it works after the price is added.
    expect(answer.statusCode).toBe(500);
    await sendStripeEvent(test, { teamId });
    expect(await plan()).toBe("team");
  });
});
