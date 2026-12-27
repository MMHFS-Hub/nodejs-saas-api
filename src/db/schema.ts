import { sql } from "drizzle-orm";
import {
  index,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

export const roleEnum = pgEnum("role", ["owner", "admin", "viewer"]);
export const planEnum = pgEnum("plan", ["starter", "team", "business"]);

const time = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => time("created_at").notNull().defaultNow();
const id = () =>
  uuid("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`);

export const users = pgTable("users", {
  id: id(),
  /** Always in small letters, so one person can't have two accounts. */
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  createdAt: createdAt(),
});

export const sessions = pgTable(
  "sessions",
  {
    /** Only the hash. Who reads the database still can't use a session. */
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: time("expires_at").notNull(),
  },
  (table) => [index().on(table.userId)],
);

export const teams = pgTable("teams", {
  id: id(),
  name: text("name").notNull(),
  /** Null means that nobody pays for this team. */
  plan: planEnum("plan"),
  stripeCustomerId: text("stripe_customer_id").unique(),
  /** The time of the newest Stripe event that changed the plan. */
  billingUpdatedAt: time("billing_updated_at"),
  createdAt: createdAt(),
});

const teamId = () =>
  uuid("team_id")
    .notNull()
    .references(() => teams.id, { onDelete: "cascade" });

export const memberships = pgTable(
  "memberships",
  {
    teamId: teamId(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: roleEnum("role").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.teamId, table.userId] }),
    index().on(table.userId),
  ],
);

export const invitations = pgTable(
  "invitations",
  {
    id: id(),
    teamId: teamId(),
    email: text("email").notNull(),
    role: roleEnum("role").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: time("expires_at").notNull(),
  },
  (table) => [unique().on(table.teamId, table.email)],
);

/** The Stripe events that are done. Stripe can send the same event twice. */
export const stripeEvents = pgTable("stripe_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  receivedAt: time("received_at").notNull().defaultNow(),
});
