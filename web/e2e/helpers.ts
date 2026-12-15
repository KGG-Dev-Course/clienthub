import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

export const CUSTOMER = { email: "ops@redwood.example", password: "demo-customer" };
export const ADMIN = { email: "admin@clienthub.example", password: "demo-admin" };

export async function signIn(page: Page, who: { email: string; password: string }, path = "/login") {
  await page.goto(path);
  await page.getByLabel("Email").fill(who.email);
  await page.getByLabel("Password").fill(who.password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** WCAG 2.2 A and AA rules from axe-core; any violation fails the test with its details. */
export async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const summary = results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`);
  expect(summary, "accessibility violations").toEqual([]);
}
