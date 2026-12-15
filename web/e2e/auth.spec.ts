import { expect, test } from "@playwright/test";
import { ADMIN, CUSTOMER, expectAccessible, signIn } from "./helpers";

test("login page is accessible", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await expectAccessible(page);
});

test("wrong password shows an error and keeps the email", async ({ page }) => {
  await signIn(page, { email: CUSTOMER.email, password: "not-it" });
  await expect(page.locator("#login-error")).toHaveText("That email and password don't match an account.");
  await expect(page.locator("#login-error")).toHaveRole("alert");
  await expect(page.getByLabel("Email")).toHaveValue(CUSTOMER.email);
});

test("a signed-out deep link returns there after sign-in", async ({ page }) => {
  await page.goto("/shipments?late=true");
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByLabel("Email").fill(CUSTOMER.email);
  await page.getByLabel("Password").fill(CUSTOMER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/shipments\?late=true$/);
  await expect(page.getByRole("checkbox", { name: "Late only" })).toBeChecked();
});

test("customers cannot open admin pages", async ({ page }) => {
  await signIn(page, CUSTOMER);
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.goto("/admin");
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("link", { name: "Operations" })).toHaveCount(0);
});

test("admins land on operations and cannot open customer billing", async ({ page }) => {
  await signIn(page, ADMIN);
  await expect(page).toHaveURL(/\/admin$/);
  await expect(page.getByRole("heading", { name: "Operations", level: 1 })).toBeVisible();
  await page.goto("/billing");
  await expect(page).toHaveURL(/\/admin$/);
});

test("sign out ends the session", async ({ page }) => {
  await signIn(page, CUSTOMER);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login/);
});
