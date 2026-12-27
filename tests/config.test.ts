import { expect, it } from "vitest";
import { readConfig } from "../src/config.ts";
import { config } from "./helpers.ts";

const env = { ...config, PORT: "8080", TRUST_PROXY: "true" };

it("reads numbers and switches from text", () => {
  expect(readConfig(env)).toMatchObject({ PORT: 8080, TRUST_PROXY: true });
});

it("lists everything that is missing at once", () => {
  const start = () =>
    readConfig({ ...env, DATABASE_URL: "", STRIPE_SECRET_KEY: "" });

  expect(start).toThrow(/DATABASE_URL: [^]+STRIPE_SECRET_KEY: /);
});
