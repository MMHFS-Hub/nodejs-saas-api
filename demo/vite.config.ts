import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { defineConfig } from "vite";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const stand = (file: string, ...names: string[]) =>
  names.flatMap((name) => [
    { find: new RegExp(`^node:${name}$`), replacement: here(`./node/${file}`) },
    { find: new RegExp(`^${name}$`), replacement: here(`./node/${file}`) },
  ]);

/** The database is 16 MB. It travels packed, and the page unpacks it itself. */
function packDatabase() {
  mkdirSync(here("./database"), { recursive: true });
  for (const file of ["pglite.wasm", "pglite.data"]) {
    const whole = here(`../node_modules/@electric-sql/pglite/dist/${file}`);
    const packed = here(`./database/${file}.gz`);
    const isNew =
      existsSync(packed) && statSync(packed).mtimeMs > statSync(whole).mtimeMs;
    if (!isNew)
      writeFileSync(packed, gzipSync(readFileSync(whole), { level: 9 }));
  }
}
packDatabase();

/**
 * Builds the page for GitHub Pages. The server in it is the real one from src/:
 * only the parts of Node that a browser does not have are replaced.
 */
export default defineConfig({
  root: here("."),
  base: "./",
  resolve: {
    alias: [
      ...stand("crypto.ts", "crypto"),
      ...stand("http.ts", "http", "https", "http2"),
      ...stand("assert.cjs", "assert"),
      ...stand(
        "other.ts",
        "async_hooks",
        "child_process",
        "diagnostics_channel",
        "dns",
        "fs",
        "net",
        "os",
        "path",
        "perf_hooks",
        "url",
        "util",
      ),
      { find: /^(node:)?events$/, replacement: "events/events.js" },
      { find: /^(node:)?buffer$/, replacement: "buffer/index.js" },
      { find: /^(node:)?stream$/, replacement: "readable-stream" },
      {
        find: /^stripe$/,
        replacement: here("../node_modules/stripe/esm/stripe.esm.node.js"),
      },
      {
        find: "@scalar/fastify-api-reference",
        replacement: here("./node/no-docs.ts"),
      },
      { find: "@fastify/swagger", replacement: here("./node/no-docs.ts") },
    ],
  },
  worker: { format: "es" },
  optimizeDeps: { exclude: ["@electric-sql/pglite"] },
  build: { outDir: here("./dist"), emptyOutDir: true, target: "es2023" },
});
