import { and, eq, gt } from "drizzle-orm";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Queryable } from "../db/client.ts";
import { sessions, users } from "../db/schema.ts";
import { AppError } from "../errors.ts";
import type { Services } from "../services.ts";
import { createToken, daysFromNow, hashToken } from "./tokens.ts";

const COOKIE = "session";
const SESSION_DAYS = 30;

export type SignedInUser = { id: string; email: string; name: string };

export async function startSession(
  { db, config }: Services,
  reply: FastifyReply,
  userId: string,
) {
  const token = createToken();
  const expiresAt = daysFromNow(SESSION_DAYS);

  await db
    .insert(sessions)
    .values({ tokenHash: hashToken(token), userId, expiresAt });

  reply.setCookie(COOKIE, token, {
    ...cookieOptions(config.APP_URL),
    expires: expiresAt,
  });
}

export async function endSession(
  { db, config }: Services,
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const token = request.cookies[COOKIE];

  if (token) {
    await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
  }

  reply.clearCookie(COOKIE, cookieOptions(config.APP_URL));
}

export const sessionOf = (request: FastifyRequest) => request.cookies[COOKIE];

/** The person who sends this request. Stops the request without a session. */
export async function requireUser(
  db: Queryable,
  request: FastifyRequest,
): Promise<SignedInUser> {
  const token = request.cookies[COOKIE];

  const [user] = token
    ? await db
        .select({ id: users.id, email: users.email, name: users.name })
        .from(sessions)
        .innerJoin(users, eq(users.id, sessions.userId))
        .where(
          and(
            eq(sessions.tokenHash, hashToken(token)),
            gt(sessions.expiresAt, new Date()),
          ),
        )
    : [];

  if (!user) throw new AppError(401, "not_signed_in", "Please sign in first.");

  return user;
}

function cookieOptions(appUrl: string) {
  return {
    path: "/",
    // Scripts in the browser can't read it, and other sites can't send it.
    httpOnly: true,
    sameSite: "lax",
    secure: appUrl.startsWith("https:"),
  } as const;
}
