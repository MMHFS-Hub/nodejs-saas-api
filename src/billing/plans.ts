import type { Config } from "../config.ts";
import type { planEnum } from "../db/schema.ts";

export type Plan = (typeof planEnum.enumValues)[number];

const FREE_SEATS = 2;
const SEATS: Record<Plan, number> = { starter: 3, team: 10, business: 50 };

/** How many people a team can have. */
export const seatsOf = (plan: Plan | null) => (plan ? SEATS[plan] : FREE_SEATS);

export const priceOf = (plan: Plan, config: Config) => prices(config)[plan];

export function planOf(priceId: string, config: Config): Plan | undefined {
  const entries = Object.entries(prices(config)) as [Plan, string][];

  return entries.find(([, id]) => id === priceId)?.[0];
}

const prices = (config: Config): Record<Plan, string> => ({
  starter: config.STRIPE_PRICE_STARTER,
  team: config.STRIPE_PRICE_TEAM,
  business: config.STRIPE_PRICE_BUSINESS,
});
