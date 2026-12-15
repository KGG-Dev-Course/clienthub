import { defineConfig, devices } from "@playwright/test";

const SECRET = process.env.BFF_JWT_SECRET ?? "e2e-shared-secret-e2e-shared-secret-0000";

/**
 * Runs against the production build: the BFF in demo mode (fast simulated scans so the live feed shows
 * within seconds) and `next start`. Locally it uses the installed Edge; CI uses Playwright's Chromium.
 */
export default defineConfig({
  testDir: "e2e",
  timeout: 30_000,
  expect: { timeout: 8_000 },
  fullyParallel: true,
  // Every test signs in (scrypt on the BFF, a server action on Next). More than two at once on a busy
  // laptop pushes sign-in past the 8 s expect timeout, which is a test-harness failure, not a product one.
  workers: 2,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: "http://localhost:3100",
    trace: "retain-on-failure",
    ...(process.env.CI || process.platform !== "win32" ? {} : { channel: "msedge" }),
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 900 } } },
    { name: "mobile", use: { ...devices["Pixel 7"] }, grep: /@mobile/ },
  ],
  webServer: [
    {
      command: "node dist/server.js",
      cwd: "../bff",
      url: "http://localhost:4000/health",
      reuseExistingServer: !process.env.CI,
      env: { PORT: "4000", DATA_SOURCE: "demo", DEMO_TICK_MS: "1500", BFF_JWT_SECRET: SECRET, MOBILE_JWT_SECRET: "e2e-mobile-secret-e2e-mobile-secret-0000", DB_PATH: ":memory:" },
    },
    {
      command: "npx next start --port 3100",
      url: "http://localhost:3100/login",
      reuseExistingServer: !process.env.CI,
      env: { AUTH_SECRET: "e2e-auth-secret-e2e-auth-secret", AUTH_TRUST_HOST: "true", BFF_URL: "http://localhost:4000", BFF_JWT_SECRET: SECRET },
    },
  ],
});
