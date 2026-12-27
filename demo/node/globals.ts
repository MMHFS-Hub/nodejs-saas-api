/** The few global things of Node that the server expects. Loaded before it. */
import { Buffer } from "buffer";

// The stand-in for Buffer does not know the form of base64 that fits into links.
const toText = Buffer.prototype.toString;
Buffer.prototype.toString = function (
  encoding?: string,
  start?: number,
  end?: number,
) {
  if (encoding !== "base64url") {
    return toText.call(this, encoding as BufferEncoding, start, end);
  }
  return toText
    .call(this, "base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
};

const began = performance.now();
const now = () => performance.now() - began;

const process = {
  env: {},
  argv: [],
  execArgv: [],
  pid: 1,
  platform: "browser",
  version: "v22.18.0",
  // Empty, because the database looks here to find out if it runs in Node.
  versions: {},
  cwd: () => "/",
  on: () => process,
  once: () => process,
  off: () => process,
  emit: () => false,
  emitWarning: () => {},
  uptime: () => now() / 1000,
  nextTick: (run: (...args: unknown[]) => void, ...args: unknown[]) =>
    queueMicrotask(() => run(...args)),
  hrtime: Object.assign(
    () => [Math.floor(now() / 1000), Math.floor((now() % 1000) * 1e6)],
    { bigint: () => BigInt(Math.floor(now() * 1e6)) },
  ),
};

Object.assign(globalThis, {
  global: globalThis,
  Buffer,
  process,
  setImmediate: (run: (...args: unknown[]) => void, ...args: unknown[]) =>
    setTimeout(run, 0, ...args),
  clearImmediate: clearTimeout,
});
