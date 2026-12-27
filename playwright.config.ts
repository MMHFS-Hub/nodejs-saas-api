import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests/browser",
  timeout: 120_000,
  reporter: "list",
  use: {
    baseURL: "http://localhost:4173",
    // The marbles are in their glasses at once.
    contextOptions: { reducedMotion: "reduce" },
    launchOptions: { executablePath: process.env["CHROME_PATH"] },
    channel: process.env["CHROME_PATH"] ? undefined : "chrome",
  },
  expect: { timeout: 60_000 },
  webServer: {
    command:
      "npm run demo:build && npx vite preview -c demo/vite.config.ts --port 4173",
    url: "http://localhost:4173",
    timeout: 120_000,
  },
});
