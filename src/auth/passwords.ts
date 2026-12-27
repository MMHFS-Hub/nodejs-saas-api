import {
  randomBytes,
  scrypt,
  timingSafeEqual,
  type ScryptOptions,
} from "node:crypto";

/** One of the settings that OWASP recommends for scrypt. Needs 32 MB. */
const SETTINGS = { N: 2 ** 15, r: 8, p: 3 };
const KEY_LENGTH = 32;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, SETTINGS);
  const { N, r, p } = SETTINGS;

  // The settings are saved too, so they can become stronger later.
  return [N, r, p, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function isPassword(
  password: string,
  hash: string,
): Promise<boolean> {
  const [N, r, p, salt, key] = hash.split("$");
  if (!salt || !key) return false;

  const settings = { N: Number(N), r: Number(r), p: Number(p) };
  const expected = Buffer.from(key, "base64");
  const actual = await derive(password, Buffer.from(salt, "base64"), settings);

  return timingSafeEqual(actual, expected);
}

function derive(
  password: string,
  salt: Buffer,
  settings: ScryptOptions,
): Promise<Buffer> {
  const options = { ...settings, maxmem: 64 * 1024 * 1024 };

  return new Promise((resolve, reject) => {
    scrypt(password.normalize(), salt, KEY_LENGTH, options, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}
