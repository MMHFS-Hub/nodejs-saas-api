import { expect, test } from "@playwright/test";
import { glassOf } from "../../demo/page/glasses.ts";
import { EXPECTED } from "../expected.ts";

/** Clicks the ordinary day and every attack in real Chrome and reads what a visitor reads. */
test("the ordinary day works and all eight attacks fail in the browser too", async ({
  page,
}) => {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(String(error)));
  await page.goto("/");

  for (const [id, { answers, proof }] of Object.entries(EXPECTED)) {
    await test.step(id, async () => {
      const glasses = new Array<number>(6).fill(0);
      for (const [status, many] of Object.entries(answers)) {
        glasses[glassOf(Number(status))]! += many;
      }

      await page.click(`[data-attack="${id}"]`);
      await expect(page.locator("#proof")).toHaveText(proof);
      await expect(page.locator("#labels b")).toHaveText(glasses.map(String));
    });
  }
  expect(problems).toEqual([]);
});
