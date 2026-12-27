/**
 * Enough of node:http for a server that never opens a port: requests are handed
 * to it directly, and it writes its answers into this object.
 */
import { EventEmitter } from "events";

export const METHODS = [
  "DELETE",
  "GET",
  "HEAD",
  "OPTIONS",
  "PATCH",
  "POST",
  "PUT",
];

export const STATUS_CODES: Record<number, string> = {
  200: "OK",
  201: "Created",
  204: "No Content",
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  413: "Payload Too Large",
  415: "Unsupported Media Type",
  422: "Unprocessable Entity",
  429: "Too Many Requests",
  500: "Internal Server Error",
  503: "Service Unavailable",
};

type Value = string | number | string[];
type Response = EventEmitter & {
  statusCode: number;
  fields: Map<string, [string, Value]>;
  _header: string | null;
  _hasBody: boolean;
  finished: boolean;
  writableEnded: boolean;
  writableFinished: boolean;
  destroyed: boolean;
  socket: unknown;
  connection: unknown;
  writeHead: (status: number, ...rest: unknown[]) => Response;
  emit: EventEmitter["emit"];
};

/** An old kind of class, because the libraries call it without "new". */
export function ServerResponse(
  this: Response,
  request: { method?: string } = {},
) {
  EventEmitter.call(this);
  this.statusCode = 200;
  this.fields = new Map();
  this._header = null;
  this._hasBody = request.method !== "HEAD";
  this.finished = this.writableEnded = this.writableFinished = false;
  this.destroyed = false;
}

ServerResponse.prototype = Object.create(EventEmitter.prototype, {
  headersSent: {
    get(this: Response) {
      return this._header !== null;
    },
  },
});

Object.assign(ServerResponse.prototype, {
  constructor: ServerResponse,
  assignSocket(this: Response, socket: unknown) {
    this.socket = this.connection = socket;
  },
  detachSocket() {},
  setHeader(this: Response, name: string, value: Value) {
    this.fields.set(name.toLowerCase(), [name, value]);
    return this;
  },
  getHeader(this: Response, name: string) {
    return this.fields.get(name.toLowerCase())?.[1];
  },
  hasHeader(this: Response, name: string) {
    return this.fields.has(name.toLowerCase());
  },
  removeHeader(this: Response, name: string) {
    this.fields.delete(name.toLowerCase());
  },
  getHeaderNames(this: Response) {
    return [...this.fields.keys()];
  },
  getHeaders(this: Response) {
    return Object.fromEntries(
      [...this.fields].map(([key, [, value]]) => [key, value]),
    );
  },
  flushHeaders() {},
  writeHead(this: Response, status: number, ...rest: unknown[]) {
    this.statusCode = status;
    const headers = rest.find((one) => one && typeof one === "object");
    for (const [name, value] of Object.entries(headers ?? {})) {
      this.fields.set(name.toLowerCase(), [name, value as Value]);
    }
    if (status === 204 || status === 304) this._hasBody = false;
    this._header = `HTTP/1.1 ${status} ${STATUS_CODES[status] ?? ""}\r\n\r\n`;
    return this;
  },
  _implicitHeader(this: Response) {
    this.writeHead(this.statusCode);
  },
  write(this: Response) {
    if (!this._header) this.writeHead(this.statusCode);
    return true;
  },
  end(this: Response) {
    if (this.writableEnded) return this;
    if (!this._header) this.writeHead(this.statusCode);
    this.finished = this.writableEnded = true;
    queueMicrotask(() => {
      this.writableFinished = true;
      this.emit("prefinish");
      this.emit("finish");
    });
    return this;
  },
  destroy(this: Response) {
    if (this.destroyed) return this;
    this.destroyed = true;
    queueMicrotask(() => this.emit("close"));
    return this;
  },
  setTimeout(this: Response) {
    return this;
  },
  cork() {},
  uncork() {},
});

export class IncomingMessage extends EventEmitter {}

export class Agent {}

/** Fastify makes a server. Nobody ever connects to this one. */
export function createServer() {
  return Object.assign(new EventEmitter(), {
    listening: false,
    keepAliveTimeout: 0,
    requestTimeout: 0,
    headersTimeout: 0,
    listen: () => {},
    close: (done?: () => void) => done?.(),
    address: () => null,
    setTimeout: () => {},
    closeIdleConnections: () => {},
    closeAllConnections: () => {},
  });
}

export const request = () => {
  throw new Error("There is no network here.");
};
export const maxHeaderSize = 16_384;
export default {
  Agent,
  createServer,
  IncomingMessage,
  maxHeaderSize,
  METHODS,
  request,
  ServerResponse,
  STATUS_CODES,
};
