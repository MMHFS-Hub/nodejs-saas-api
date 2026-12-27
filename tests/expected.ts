import type { AttackId } from "../demo/server/attacks.ts";

type End = {
  /** How often the server gives which answer. */
  answers: Record<number, number>;
  /** What the page says at the end. */
  proof: RegExp;
};

/** How every attack has to end: in Node, and in a real browser. */
export const EXPECTED: Record<AttackId, End> = {
  day: { answers: { 200: 78, 201: 18 }, proof: /requests a second/ },
  guess: { answers: { 401: 10, 429: 50 }, proof: /17 hours/ },
  payment: { answers: { 400: 30 }, proof: /none/ },
  spy: { answers: { 404: 40 }, proof: /can't even find out/ },
  owner: { answers: { 403: 24 }, proof: /Omar is a viewer/ },
  seat: { answers: { 201: 1, 409: 39 }, proof: /3 of 3/ },
  double: { answers: { 200: 25 }, proof: /called once.*the same page/ },
  sql: { answers: { 201: 8, 400: 8, 404: 8 }, proof: /still there/ },
  log: { answers: { 200: 12 }, proof: /all 12 fit/ },
};
