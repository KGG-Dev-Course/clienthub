import { expect, test } from "@playwright/test";
import { ADMIN, CUSTOMER, expectAccessible, signIn } from "./helpers";

test.describe("customer", () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, CUSTOMER);
    await expect(page).toHaveURL(/\/dashboard$/);
  });

  test("dashboard shows figures, charts and items needing attention, accessibly", async ({ page }) => {
    await expect(page.getByRole("heading", { name: /Good to see you, Dana/ })).toBeVisible();
    const figures = page.getByRole("region", { name: "Key figures" });
    await expect(figures.getByText("On-time delivery, last 30 days")).toBeVisible();
    await expect(figures.getByText(/^\d+(\.\d)?%$/)).toBeVisible();
    await expect(page.getByRole("group", { name: /Deliveries per week/ })).toBeVisible();
    await expect(page.getByRole("group", { name: /Shipments:/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Needs attention" })).toBeVisible();
    await expectAccessible(page);
  });

  test("chart values are reachable by keyboard and as a table", async ({ page }) => {
    const chart = page.getByRole("group", { name: /Shipments:/ });
    await chart.getByRole("img", { name: /^Delivered: / }).focus();
    await expect(page.locator(".tooltip")).toContainText("Delivered");
    await page.getByText("Show as table").nth(1).click();
    await expect(page.getByRole("rowheader", { name: "Delivered" })).toBeVisible();
  });

  test("filters the shipment list on the server and saves the view", async ({ page }) => {
    await page.getByRole("link", { name: "Shipments", exact: true }).click();
    await page.getByLabel("Status").selectOption("DELIVERED");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page).toHaveURL(/status=DELIVERED/);
    const statuses = await page.locator("tbody .badge").allTextContents();
    expect(statuses.length).toBeGreaterThan(0);
    expect(new Set(statuses)).toEqual(new Set(["Delivered"]));
    await expectAccessible(page);

    const name = `Delivered ${Date.now() % 100000}`;
    await page.getByLabel("Name for this view").fill(name);
    await page.getByRole("button", { name: "Save view" }).click();
    await page.goto("/shipments");
    await page.getByRole("link", { name }).click();
    await expect(page).toHaveURL(/status=DELIVERED/);
    await page.getByRole("button", { name: `Delete saved view ${name}` }).click();
    await expect(page.getByRole("link", { name })).toHaveCount(0);
  });

  test("search finds a shipment by tracking number and opens its timeline", async ({ page }) => {
    await page.goto("/shipments?status=IN_TRANSIT");
    const first = page.locator("tbody .row-link").first();
    const tracking = (await first.textContent())!.trim();
    await page.goto("/shipments");
    await page.getByLabel("Search").fill(tracking);
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.locator("tbody tr")).toHaveCount(1);
    await page.getByRole("link", { name: tracking }).click();
    await expect(page.getByRole("heading", { name: tracking, level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Tracking history" })).toBeVisible();
    await expect(page.locator(".timeline li").first()).toBeVisible();
    await expectAccessible(page);
  });

  test("another customer's shipment is not found", async ({ page }) => {
    await page.goto("/shipments/00000000-0000-4000-8000-000000000000");
    await expect(page.getByRole("heading", { name: "Not found" })).toBeVisible();
  });

  test("billing lists only open items with plain-language explanations", async ({ page }) => {
    await page.getByRole("link", { name: "Billing", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Billing", level: 1 })).toBeVisible();
    await expect(page.locator("tbody tr").first()).toBeVisible();
    await expect(page.locator("tbody")).toContainText(/Payment not received|Amount differs from invoice|Possible duplicate payment|Payment not matched/);
    await expectAccessible(page);
  });

  test("live status changes arrive without reloading", async ({ page }) => {
    await expect(page.locator(".live-dot")).toHaveText("Live");
    await expect(page.locator(".toast").first()).toContainText(/SP\d{10} is now/, { timeout: 20_000 });
  });
});

test("admin overview shows both systems, accessibly", async ({ page }) => {
  await signIn(page, ADMIN);
  await expect(page.getByText("Match rate, latest run")).toBeVisible();
  await expect(page.getByRole("img", { name: /Match rate, from/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Late shipments, all customers" })).toBeVisible();
  await expectAccessible(page);
});

test("admin can browse any customer's shipments", async ({ page }) => {
  await signIn(page, ADMIN);
  await expect(page).toHaveURL(/\/admin$/);
  await page.goto("/shipments?customerId=CUST-00003");
  await expect(page.getByText(/shipments for CUST-00003/)).toBeVisible();
  await expect(page.locator("tbody tr").first()).toBeVisible();
});

test.describe("mobile @mobile", () => {
  test("dashboard fits a phone screen and the nav is reachable", async ({ page }) => {
    await signIn(page, CUSTOMER);
    await expect(page).toHaveURL(/\/dashboard$/);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.getByRole("link", { name: "Billing", exact: true }).click();
    await expect(page).toHaveURL(/\/billing$/);
    await expectAccessible(page);
  });
});
