/** The part of node:crypto that the server uses, with audited code in its place. */
import { hmac } from "@noble/hashes/hmac.js";
import { scryptAsync } from "@noble/hashes/scrypt.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { Buffer } from "buffer";

const bytes = (data: string | Uint8Array) =>
  typeof data === "string" ? new TextEncoder().encode(data) : data;

const digester = (hash: {
  update: (data: Uint8Array) => unknown;
  digest: () => Uint8Array;
}) => {
  const self = {
    update(data: string | Uint8Array) {
      hash.update(bytes(data));
      return self;
    },
    digest(encoding?: BufferEncoding) {
      const result = Buffer.from(hash.digest());
      return encoding ? result.toString(encoding) : result;
    },
  };
  return self;
};

export const createHash = () => digester(sha256.create());
export const createHmac = (_: string, key: string | Uint8Array) =>
  digester(hmac.create(sha256, bytes(key)));

export const randomBytes = (size: number) =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(size)));
export const randomUUID = () => crypto.randomUUID();

export function timingSafeEqual(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) throw new RangeError("Not the same length");
  let different = 0;
  for (let i = 0; i < a.length; i++) different |= a[i]! ^ b[i]!;
  return different === 0;
}

export function scrypt(
  password: string,
  salt: Uint8Array,
  length: number,
  { N, r, p }: { N: number; r: number; p: number },
  done: (error: Error | null, key?: Buffer) => void,
) {
  scryptAsync(bytes(password), salt, { N, r, p, dkLen: length }).then(
    (key) => done(null, Buffer.from(key)),
    (error: Error) => done(error),
  );
}

export default {
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
};
