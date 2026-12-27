/** Small stand-ins for parts of Node that are loaded, but hardly used. */
import { EventEmitter } from "events";

const channel = () => ({
  hasSubscribers: false,
  publish() {},
  subscribe() {},
  unsubscribe() {},
  runStores: (_: unknown, run: () => unknown) => run(),
});

// node:diagnostics_channel
export const tracingChannel = () => ({
  hasSubscribers: false,
  start: channel(),
  end: channel(),
  asyncStart: channel(),
  asyncEnd: channel(),
  error: channel(),
});
export { channel };

// node:async_hooks
export class AsyncResource {
  runInAsyncScope<T>(
    run: (...args: unknown[]) => T,
    self: unknown,
    ...args: unknown[]
  ) {
    return run.apply(self, args);
  }
  emitDestroy() {
    return this;
  }
}
export class AsyncLocalStorage<T> {
  private store: T | undefined;
  getStore() {
    return this.store;
  }
  run<R>(store: T, run: () => R) {
    this.store = store;
    return run();
  }
}

// node:perf_hooks, node:os, node:url
export const performance = globalThis.performance;
export const hostname = () => "browser";
export const platform = () => "browser";
export const release = () => "";
export const arch = () => "wasm";
export const homedir = () => "/";
export const networkInterfaces = () => ({});
export const URL = globalThis.URL;
export const fileURLToPath = (url: string) => url;

// node:dns, node:net
export const lookup = (
  _: string,
  options: unknown,
  done: (e: null, a: []) => void,
) => (done ?? (options as typeof done))(null, []);
export const isIPv4 = (text: string) => /^\d+\.\d+\.\d+\.\d+$/.test(text);
export const isIPv6 = (text: string) => text.includes(":");
export const isIP = (text: string) => (isIPv4(text) ? 4 : isIPv6(text) ? 6 : 0);
export class BlockList {
  addSubnet() {}
  check() {
    return false;
  }
}
export class Socket extends EventEmitter {}

// node:util
export const inherits = (
  child: { prototype: object },
  parent: { prototype: object },
) => Object.setPrototypeOf(child.prototype, parent.prototype);
export const format = (text: unknown, ...rest: unknown[]) =>
  [String(text).replace(/%[sdjo]/g, () => String(rest.shift())), ...rest].join(
    " ",
  );
export const inspect = Object.assign((value: unknown) => String(value), {
  custom: Symbol.for("nodejs.util.inspect.custom"),
});
export const debuglog = () => () => {};
export const deprecate = <T>(run: T) => run;
export const promisify =
  (run: (...args: unknown[]) => void) =>
  (...args: unknown[]) =>
    new Promise((resolve, reject) =>
      run(...args, (error: unknown, value: unknown) =>
        error ? reject(error as Error) : resolve(value),
      ),
    );
export const types = {
  isDate: (value: unknown) => value instanceof Date,
  isPromise: (value: unknown) => value instanceof Promise,
};

// node:fs, node:path, node:child_process
export const readFileSync = () => "{}";
export const existsSync = () => false;
export const join = (...parts: string[]) => parts.join("/");
export const resolve = join;
export const dirname = (path: string) => path.replace(/\/[^/]*$/, "");
export const exec = () => {};

export default {
  arch,
  AsyncLocalStorage,
  AsyncResource,
  BlockList,
  channel,
  debuglog,
  deprecate,
  dirname,
  exec,
  existsSync,
  fileURLToPath,
  format,
  homedir,
  hostname,
  inherits,
  inspect,
  isIP,
  isIPv4,
  isIPv6,
  join,
  lookup,
  networkInterfaces,
  performance,
  platform,
  promisify,
  readFileSync,
  release,
  resolve,
  Socket,
  tracingChannel,
  types,
  URL,
};
