# ClientHub: a customer portal for shipments and billing

ClientHub is the website a logistics company gives its customers. A customer signs in and sees where their shipments are, which ones are running late, and which invoices or payments need their attention. Status changes appear on screen as they happen. The company's operations team signs in to the same site and sees every customer, the shipment pipeline and payment reconciliation together.

The portal pulls its data from two separate back-office systems: **ShipPulse** (shipments and carrier events) and **LedgerSync** (payment reconciliation). The portal itself stores only sign-ins and saved views.

Built with **Next.js 16 (App Router, React 19, server-side rendering), TypeScript, Auth.js, Node.js + Express 5, Zod and SQLite**. It is tested with **Vitest, Playwright and axe**, and audited with **Lighthouse**.

| Desktop | Phone |
|---|---|
| ![Customer dashboard on desktop](docs/screenshots/dashboard-desktop.png) | ![Customer dashboard on a phone](docs/screenshots/dashboard-mobile.png) |

## Try it

```bash
npm install
cp bff/.env.example bff/.env          # then set BFF_JWT_SECRET to 32+ random characters
cp web/.env.example web/.env.local    # same BFF_JWT_SECRET; AUTH_SECRET from `npx auth secret`
npm run build
npm start -w bff & npm start -w web   # http://localhost:3100
```

Requires Node 22.13 or later. The demo data is fictional: four companies with 320 generated shipments each, plus billing exceptions. A shipment changes status every few seconds, so the live updates have something to show.

| Account | Password | Sees |
|---|---|---|
| `ops@redwood.example` | `demo-customer` | Redwood Analytics LLC only |
| `logistics@blueharbor.example` | `demo-customer` | Blue Harbor Foods only |
| `admin@clienthub.example` | `demo-admin` | Operations view across all customers |

To run against the real services instead, set `DATA_SOURCE=live` in `bff/.env` and point `SHIPPULSE_URL` and `LEDGERSYNC_URL` at them (see [Live mode](#live-mode-against-shippulse-and-ledgersync)).

## What it does

| | |
|---|---|
| **Sign-in and roles** | Auth.js with a credentials provider and JWT sessions. Customers and admins land on different home pages, and each role is kept out of the other's pages, both in the proxy and again on the server for every page. Five failed attempts in 15 minutes lock an email for a while. Sign-out ends the session at once: the proxy only reads the session cookie and never re-issues it, so a request already in flight cannot bring a signed-out session back. |
| **Customer dashboard** | On-time delivery rate, shipments in progress, late shipments, and open billing items. A weekly on-time vs. late chart, shipments by status, and a "needs attention" list. Every chart can be read by keyboard and opened as a table. |
| **Shipments** | Filter by status, lateness or search text. Filtering runs on the server, the URL is shareable, and the result is paginated. Filters can be saved as named views. The detail page shows the carrier-event timeline. |
| **Billing** | LedgerSync's reconciliation exceptions for this customer only, rewritten in customer language ("We have not yet received payment for INV-10414"). Amounts are totalled per currency and never added across currencies. "Open for" counts from the invoice or payment date. |
| **Live updates** | ShipPulse's status-change stream is relayed to the browser over Server-Sent Events, filtered to the signed-in customer. A toast appears and the page refreshes its server-rendered data in place. |
| **Operations view** | Match rate by reconciliation run, open exceptions by reason and age, the SQS backlog and dead-letter count, and late shipments across all customers. If one back-office system is down, its section says so and the rest of the page still loads. |
| **Tenant isolation** | The customer id comes from the signed session, never from the URL. Asking for another customer's list returns 403, and another customer's shipment returns 404. Both are covered by API tests and end-to-end tests. |

## How it fits together

```
Browser ──► Next.js (web)            ──► Express BFF (bff)              ──► ShipPulse  (REST + SSE)
            server components,           trusts nothing from the browser:   LedgerSync (REST)
            Auth.js session,             verifies a 60 s HS256 token
            server actions               from web on every call,
                                         validates upstream data with Zod,
                                         transforms to portal shapes,
                                         caches per customer for 30 s
```

- **`packages/contracts`**: Zod schemas shared by both apps. It defines what ShipPulse and LedgerSync return, what the portal API returns, and the customer-facing labels.
- **`bff`**: an Express backend-for-frontend. `upstream/` holds the live HTTP clients and a demo generator with the same interface. `transform.ts` contains pure functions that turn upstream records into portal views; it is where most of the unit tests point. `portal.ts` handles caching, tenant scoping and partial failure. `app.ts` defines the routes and RFC 9457 errors.
- **`web`**: the Next.js App Router site. Pages are server components that call the BFF with the user's identity. Charts are small client components that render plain SVG.
- **Upstream failures are explicit.** A slow, unreachable or malformed upstream response becomes a 502 problem response that names the source. A dashboard whose billing source failed renders without billing and lists it as unavailable.

## Quality

**Lighthouse** was run on the production build, signed in, on every page, with both desktop and mobile presets. Mobile uses Lighthouse's throttling (slow 4G, 4× CPU slowdown). The full reports are in [`docs/lighthouse/`](docs/lighthouse/).

| Page | Device | Performance | Accessibility | Best practices | SEO | LCP | CLS |
|---|---|---:|---:|---:|---:|---:|---:|
| Sign in | desktop / mobile | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 0.2 s / 0.8 s | 0 / 0 |
| Dashboard | desktop / mobile | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 0.2 s / 0.7 s | 0.009 / 0.003 |
| Shipments | desktop / mobile | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 0.2 s / 0.7 s | 0 / 0.001 |
| Billing | desktop / mobile | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 0.2 s / 0.7 s | 0 / 0.001 |
| Operations | desktop / mobile | 100 / 100 | 100 / 100 | 100 / 100 | 100 / 100 | 0.2 s / 0.7 s | 0.01 / 0.059 |

**Tests**

```bash
npm test        # 48 BFF tests (Vitest + Supertest), 14 of them for the mobile API
npm run e2e     # 17 Playwright tests, desktop and Pixel 7
```

- **BFF:** the mobile API for FieldGo (see below), the transformations, per-customer billing matching, currency handling, role and tenant checks, the login rate limit, saved views, and cache eviction on a status change. A real HTTP upstream that returns a malformed payload, and one that is unreachable, must each produce a 502 that names the source.
- **End to end:** sign-in, deep links that survive sign-in, role redirects, sign-out ending the session, server-side filtering and saved views, search and timeline, cross-tenant 404, billing, live updates arriving without a reload, the admin view, and the phone layout. Every page is also checked with axe against WCAG 2.2 AA rules.

CI runs the build, typecheck, both test suites and Playwright on Chromium ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)).

## Live mode against ShipPulse and LedgerSync

With `DATA_SOURCE=live`, the BFF calls the real services. This was checked against a local ShipPulse holding 1 million shipments and a local LedgerSync with three reconciliation runs. Redwood Analytics LLC exists in both, as shipping customer `CUST-00001` and as a LedgerSync counterparty.

| Customer dashboard, live data | Billing, live LedgerSync exceptions |
|---|---|
| ![Live dashboard](docs/screenshots/live-dashboard-desktop.png) | ![Live billing](docs/screenshots/live-billing-desktop.png) |

![Operations view, live data from both systems](docs/screenshots/live-admin-desktop.png)

Real data exposed three problems that the demo data had hidden. All three are fixed, and the first two have unit tests:

- LedgerSync holds items in USD, EUR and GBP. Totals are now kept per currency instead of added together.
- LedgerSync's own "age" counts from when a reconciliation run flagged an item, so every item read "0 days" after a fresh run. ClientHub now counts from the invoice or payment date.
- Several runs on the same day all showed the same date on the match-rate chart. They are now numbered.

## Mobile API for FieldGo

The same BFF serves [FieldGo](../fieldgo), the drivers' phone app, under `/mobile/v1`. Drivers sign in with their own accounts (`field_staff`), and the app gets its own 12-hour token, signed with `MOBILE_JWT_SECRET` for the `fieldgo` audience. Web tokens and mobile tokens are not interchangeable.

| Endpoint | Purpose |
|---|---|
| `POST /session` | Sign in. Shares the website's lockout (five failures in 15 minutes). |
| `GET /tasks` | Today's stops for this driver, with each one's current ShipPulse status and the driver's last recorded update. |
| `POST /tasks/:id/events` | Picked up, delivered or not delivered. Each carries a `clientId` made on the phone. The first answer is stored and replayed for retries (`Idempotent-Replayed: true`), and ShipPulse gets `fieldgo-<clientId>` as the event id, so retries are applied once. |
| `POST /documents`, `GET /documents` | A document photo (up to 8 MB, JPEG/PNG/WebP), sent to IntakeFlow's `/intake/photo` for OCR and extraction, and the driver's documents with IntakeFlow's latest status. |
| `PUT /push-token` | Registers the phone for Expo push notifications. |
| `POST /api/admin/dispatch` | Admins only: assigns stops to a driver and notifies their phones. |

Every refusal is an RFC 9457 problem response with a machine-readable `code`, so the app can tell the driver what happened. For example:

- `not_your_task`: the stop isn't on this driver's route.
- `wrong_event_for_task`: the event doesn't fit the stop, such as "delivered" for a pickup.
- `shipment_cancelled`: the shipment was cancelled.
- `clock_skew` and `too_old`: the update's time is more than 5 minutes in the future, or more than 7 days old.
- `unreadable_photo`: IntakeFlow could not read the photo.

In demo mode, `DEMO_INTAKEFLOW=live` keeps the generated shipments but sends photos to a running IntakeFlow for real OCR.

## Deploying

The site is built to deploy as two pieces: `web` on Vercel, and the BFF on any Node host next to the back-office services. Only `/mobile/v1` should be reachable from the internet (for the drivers' phones), through a gateway or path rule; the rest of the BFF should stay private to `web`. Set the same `BFF_JWT_SECRET` on both, `AUTH_SECRET` and `BFF_URL` on `web`, and `DATA_SOURCE=live`, the upstream URLs (including `INTAKEFLOW_URL`), `MOBILE_JWT_SECRET` and `PUSH=expo` on the BFF.

**Not yet deployed:** there is no public Vercel link yet. Everything above was measured locally on a production build.
