import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeAll, beforeEach, expect, it } from "vitest";
import { TEXTS } from "../demo/page/texts.ts";
import { ATTACKS, type AttackId } from "../demo/server/attacks.ts";
import {
  createWorld,
  type Seen,
  type Statement,
  type World,
} from "../demo/server/world.ts";
import * as schema from "../src/db/schema.ts";
import { EXPECTED } from "./expected.ts";

/** The page says that every attack fails. This is where that is checked. */
let world: World;
let seen: Seen[] = [];

beforeAll(async () => {
  const statements: Statement[] = [];
  const db = drizzle(new PGlite(), {
    schema,
    logger: {
      logQuery: (text, values) => void statements.push({ text, values }),
    },
  });
  await migrate(db, { migrationsFolder: "migrations" });
  world = await createWorld(db, statements);
});

beforeEach(() => {
  seen = [];
  world.listen((one) => seen.push(one));
});

const counts = () => {
  const result: Record<number, number> = {};
  for (const { status } of seen) result[status] = (result[status] ?? 0) + 1;
  return result;
};

it.each(Object.entries(EXPECTED))("the attack %s fails", async (id, end) => {
  const outcome = await ATTACKS[id as AttackId](world);

  expect(counts()).toEqual(end.answers);
  expect(outcome.proof).toMatch(end.proof);
});

it.each(TEXTS.filter(({ sql }) => sql))(
  "the page can show what the database hears during $id",
  async ({ id, sql }) => {
    world.statements.length = 0;
    await ATTACKS[id](world);

    expect(world.statements.some(({ text }) => text.includes(sql))).toBe(true);
  },
);

it("finds every line of the log that was changed", async () => {
  const { story } = await ATTACKS.log(world);

  expect(story).toMatch(/12 of 12 times/);
});
