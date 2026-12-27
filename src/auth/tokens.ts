import { createHash, randomBytes } from "node:crypto";

/** A secret that can't be guessed: 256 random bits. */
export const createToken = () => randomBytes(32).toString("base64url");

/** What goes into the database instead of the token itself. */
export const hashToken = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export const daysFromNow = (days: number) =>
  new Date(Date.now() + days * 24 * 60 * 60 * 1000);
