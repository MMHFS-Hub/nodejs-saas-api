/// <reference types="vite/client" />
import "../node/globals.ts";
import { PGlite } from "@electric-sql/pglite";
import dataUrl from "../database/pglite.data.gz?url";
import wasmUrl from "../database/pglite.wasm.gz?url";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "../../src/db/schema.ts";
import { ATTACKS, type AttackId, type Outcome } from "./attacks.ts";
import { createWorld, type Seen, type Statement } from "./world.ts";

/** What the page and this worker say to each other. */
export type ToPage =
  | { is: "ready"; ms: number }
  | { is: "failed"; message: string }
  | { is: "seen"; run: number; seen: Seen }
  | {
      is: "done";
      run: number;
      outcome: Outcome;
      ms: number;
      statements: number;
      sql: Statement | null;
    };
export type ToWorker = {
  run: number;
  attack: AttackId;
  /** The statement that the page wants to show contains this text. */
  sql: string;
};

const tell = (message: ToPage) => self.postMessage(message);

const migrations = import.meta.glob<string>("../../migrations/*.sql", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** Loads a packed file. Some hosts unpack .gz files on the way, others don't. */
async function unpack(url: string, type: string) {
  const file = await fetch(url);
  if (!file.ok) throw new Error(`${url} answers ${file.status}`);
  const blob = await file.blob();
  const start = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  const isPacked = start[0] === 0x1f && start[1] === 0x8b;
  const stream = isPacked
    ? blob.stream().pipeThrough(new DecompressionStream("gzip"))
    : blob.stream();
  return new Response(stream, { headers: { "content-type": type } });
}

async function start() {
  const began = performance.now();
  const [wasmModule, fsBundle] = await Promise.all([
    unpack(wasmUrl, "application/wasm").then((file) =>
      WebAssembly.compileStreaming(file),
    ),
    unpack(dataUrl, "application/octet-stream").then((file) => file.blob()),
  ]);
  const postgres = await PGlite.create({ wasmModule, fsBundle });
  for (const file of Object.keys(migrations).sort()) {
    await postgres.exec(migrations[file]!);
  }

  const statements: Statement[] = [];
  const db = drizzle(postgres, {
    schema,
    logger: {
      logQuery: (text, values) => void statements.push({ text, values }),
    },
  });
  const world = await createWorld(db, statements);
  tell({ is: "ready", ms: performance.now() - began });

  return world;
}

const world = start().catch((error: unknown) => {
  tell({ is: "failed", message: String(error) });
  throw error;
});

let line: Promise<unknown> = Promise.resolve();

self.onmessage = ({ data }: MessageEvent<ToWorker>) => {
  // One attack after the other, so that the numbers belong to one of them.
  line = line.then(async () => {
    const { run, attack, sql } = data;
    const here = await world;
    here.listen((seen) => tell({ is: "seen", run, seen }));
    here.statements.length = 0;
    const began = performance.now();
    const outcome = await ATTACKS[attack](here);

    tell({
      is: "done",
      run,
      outcome,
      ms: performance.now() - began,
      statements: here.statements.length,
      sql: here.statements.find(({ text }) => text.includes(sql)) ?? null,
    });
  });
};
