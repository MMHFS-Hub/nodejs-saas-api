import { migrate } from "drizzle-orm/node-postgres/migrator";
import { connect } from "./client.ts";

const url = process.env["DATABASE_URL"];
if (!url) throw new Error("Set DATABASE_URL in .env first.");

const { db, close } = connect(url);

await migrate(db, { migrationsFolder: "migrations" });
await close();

console.log("The database is up to date.");
