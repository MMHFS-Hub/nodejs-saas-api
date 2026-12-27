import { drizzle } from "drizzle-orm/node-postgres";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Pool } from "pg";
import * as schema from "./schema.ts";

/** Fits a PostgreSQL server, and also the one in memory that the tests use. */
export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** The database, or an open transaction. */
export type Queryable = Pick<
  Database,
  "select" | "insert" | "update" | "delete" | "query"
>;

export function connect(url: string) {
  const pool = new Pool({ connectionString: url });

  return { db: drizzle(pool, { schema }), close: () => pool.end() };
}
