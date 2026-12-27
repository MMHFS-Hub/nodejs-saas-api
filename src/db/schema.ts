import { sql } from "drizzle-orm";
import {
  index,
  integer,
  json,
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

export const scopeEnum = pgEnum("scope", ["read", "write"]);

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

/** Keys for programs. Like a session, only the hash is saved. */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: id(),
    teamId: teamId(),
    name: text("name").notNull(),
    scope: scopeEnum("scope").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    /** The last letters, so people can tell their keys apart. */
    ending: text("ending").notNull(),
    lastUsedAt: time("last_used_at"),
    createdAt: createdAt(),
  },
  (table) => [index().on(table.teamId)],
);

/** Answers that are kept, so that a request which is sent twice counts once. */
export const answers = pgTable("answers", {
  /** A hash of who asks, for what, and with which key. */
  id: text("id").primaryKey(),
  /** The same key with another content is a mistake of the caller. */
  bodyHash: text("body_hash").notNull(),
  /** Null while the first request is still running. */
  status: integer("status"),
  body: text("body"),
  createdAt: createdAt(),
});

/**
 * What happened in a team. Every line holds the hash of the line before it, so
 * nobody can change or remove one without breaking all that follow.
 */
export const auditLog = pgTable(
  "audit_log",
  {
    teamId: teamId(),
    position: integer("position").notNull(),
    at: time("at").notNull(),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    details: json("details").$type<Record<string, unknown>>().notNull(),
    hash: text("hash").notNull(),
  },
  (table) => [primaryKey({ columns: [table.teamId, table.position] })],
);

/** Addresses of other programs that want to know when something happens. */
export const webhooks = pgTable(
  "webhooks",
  {
    id: id(),
    teamId: teamId(),
    url: text("url").notNull(),
    createdAt: createdAt(),
  },
  (table) => [index().on(table.teamId)],
);

/** Messages for these programs. One is written in the same step as the change. */
export const deliveries = pgTable(
  "deliveries",
  {
    id: id(),
    webhookId: uuid("webhook_id")
      .notNull()
      .references(() => webhooks.id, { onDelete: "cascade" }),
    event: text("event").notNull(),
    payload: text("payload").notNull(),
    attempts: integer("attempts").notNull().default(0),
    /** Null when it arrived, or when there is no hope any more. */
    nextAttemptAt: time("next_attempt_at").defaultNow(),
    deliveredAt: time("delivered_at"),
    lastStatus: integer("last_status"),
    createdAt: createdAt(),
  },
  (table) => [index().on(table.nextAttemptAt)],
);
