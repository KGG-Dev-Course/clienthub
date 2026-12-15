// Lighthouse for the signed-in portal, plus desktop and mobile screenshots.
//
// Signs in once with Playwright in a persistent browser profile (so Lighthouse, attached to the same
// browser, sees the session cookie), then audits each page with the desktop and mobile presets.
// Writes docs/lighthouse/*.html, docs/lighthouse/summary.md and docs/screenshots/*.png.
//
//   BASE_URL=http://localhost:3100 node scripts/lighthouse.mjs      (production build: `npm run build && npm start`)
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import lighthouse from "lighthouse";
import desktopConfig from "lighthouse/core/config/desktop-config.js";
import { chromium } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const OUT = resolve(import.meta.dirname, "../../docs");
const PORT = 9333;
const CHANNEL = process.env.BROWSER_CHANNEL ?? (process.platform === "win32" ? "msedge" : undefined);

const PAGES = [
  { name: "login", path: "/login", as: null },
  { name: "dashboard", path: "/dashboard", as: "customer" },
  { name: "shipments", path: "/shipments", as: "customer" },
  { name: "billing", path: "/billing", as: "customer" },
  { name: "admin", path: "/admin", as: "admin" },
];
const USERS = {
  customer: { email: "ops@redwood.example", password: "demo-customer" },
  admin: { email: "admin@clienthub.example", password: "demo-admin" },
};

async function withBrowser(user, fn) {
  const profile = await mkdtemp(join(tmpdir(), "clienthub-lh-"));
  const context = await chromium.launchPersistentContext(profile, {
    ...(CHANNEL ? { channel: CHANNEL } : {}),
    headless: true,
    args: [`--remote-debugging-port=${PORT}`],
    viewport: { width: 1366, height: 900 },
  });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    if (user) {
      await page.goto(`${BASE}/login`);
      await page.getByLabel("Email").fill(USERS[user].email);
      await page.getByLabel("Password").fill(USERS[user].password);
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.waitForURL((u) => !u.pathname.startsWith("/login"));
      await page.waitForLoadState("networkidle");
    }
    return await fn(context, page);
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
}

async function audit(url, formFactor) {
  const flags = { port: PORT, output: "html", logLevel: "error", onlyCategories: ["performance", "accessibility", "best-practices", "seo"] };
  const result = await lighthouse(url, flags, formFactor === "desktop" ? desktopConfig : undefined);
  const lhr = result.lhr;
  const scores = Object.fromEntries(Object.entries(lhr.categories).map(([k, c]) => [k, Math.round((c.score ?? 0) * 100)]));
  const metrics = {
    lcp: lhr.audits["largest-contentful-paint"]?.displayValue,
    tbt: lhr.audits["total-blocking-time"]?.displayValue,
    cls: lhr.audits["cumulative-layout-shift"]?.displayValue,
  };
  return { scores, metrics, html: result.report };
}

await mkdir(join(OUT, "lighthouse"), { recursive: true });
await mkdir(join(OUT, "screenshots"), { recursive: true });
const rows = [];

for (const user of [null, "customer", "admin"]) {
  const pages = PAGES.filter((p) => p.as === user);
  await withBrowser(user, async (context, page) => {
    for (const p of pages) {
      for (const formFactor of ["desktop", "mobile"]) {
        const r = await audit(`${BASE}${p.path}`, formFactor);
        await writeFile(join(OUT, "lighthouse", `${p.name}-${formFactor}.html`), r.html);
        rows.push({ page: p.path, formFactor, ...r.scores, ...r.metrics });
        console.log(p.path, formFactor, r.scores, r.metrics);
      }
      // Screenshots: desktop and a phone-sized viewport.
      await page.setViewportSize({ width: 1366, height: 900 });
      await page.goto(`${BASE}${p.path}`);
      await page.waitForLoadState("networkidle");
      await page.screenshot({ path: join(OUT, "screenshots", `${p.name}-desktop.png`), fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${BASE}${p.path}`);
      await page.waitForLoadState("networkidle");
      await page.screenshot({ path: join(OUT, "screenshots", `${p.name}-mobile.png`), fullPage: true });
    }
  });
}

const header = "| Page | Device | Performance | Accessibility | Best practices | SEO | LCP | TBT | CLS |\n|---|---|---:|---:|---:|---:|---:|---:|---:|\n";
const body = rows
  .map((r) => `| \`${r.page}\` | ${r.formFactor} | ${r.performance} | ${r.accessibility} | ${r["best-practices"]} | ${r.seo} | ${r.lcp} | ${r.tbt} | ${r.cls} |`)
  .join("\n");
await writeFile(
  join(OUT, "lighthouse", "summary.md"),
  `# Lighthouse\n\nProduction build (\`next build && next start\`) on localhost, signed in, Lighthouse ${(await import("lighthouse/package.json", { with: { type: "json" } })).default.version}. ` +
    `Mobile uses Lighthouse's default throttling (slow 4G, 4x CPU slowdown); desktop uses its desktop preset. Full reports are the HTML files beside this one.\n\n${header}${body}\n`,
);
console.log(`\nWrote ${join(OUT, "lighthouse", "summary.md")}`);
