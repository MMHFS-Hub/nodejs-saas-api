import { createHash, createHmac, randomBytes } from "node:crypto";

/** A secret that can't be guessed: 256 random bits. */
export const createToken = () => randomBytes(32).toString("base64url");

export const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

/** What goes into the database instead of the token itself. */
export const hashToken = sha256;

export const sign = (key: string, text: string) =>
  createHmac("sha256", key).update(text).digest("hex");

export const daysFromNow = (days: number) =>
  new Date(Date.now() + days * 24 * 60 * 60 * 1000);
