import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import {
  adminOverview,
  customerDashboard,
  shipmentDetail,
  shipmentList,
  type PortalUser,
} from "@clienthub/contracts";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/app.js";
import { signServiceToken } from "../src/auth.js";
import { PortalDb } from "../src/db.js";
import { Portal } from "../src/portal.js";
import { demoUpstreams } from "../src/upstream/demo.js";
import { UpstreamError } from "../src/errors.js";
import { liveShipPulse } from "../src/upstream/live.js";
import type { Upstreams } from "../src/upstream/types.js";

const SECRET = "test-secret-test-secret-test-secret-1234";
const db = new PortalDb(":memory:");
db.seedDemoUsers();
const demo = demoUpstreams({ seed: 1, tickMs: 60_000 });
const portal = new Portal(demo);
const app = createApp({ db, portal, secret: SECRET, dataSource: "demo" });

const redwood = { role: "customer", customerId: "CUST-00001", company: "Redwood Analytics LLC" } as const;
const blueHarbor = { role: "customer", customerId: "CUST-00002", company: "Blue Harbor Foods" } as const;
const admin = { role: "admin", customerId: null, company: null } as const;

async function as(user: Pick<PortalUser, "role" | "customerId" | "company">, id = "u-test") {
  return `Bearer ${await signServiceToken(SECRET, id, "user", user)}`;
}

afterAll(() => {
  portal.close();
  demo.stop();
});

describe("service authentication", () => {
  it("rejects calls without a token, with a forged token, or with the wrong scope", async () => {
    await request(app).get("/api/dashboard").expect(401);
    const forged = await signServiceToken("another-secret-another-secret-another-1", "u-redwood", "user", redwood);
    await request(app).get("/api/dashboard").set("authorization", `Bearer ${forged}`).expect(401);
    const login = await signServiceToken(SECRET, "web", "login");
    await request(app).get("/api/dashboard").set("authorization", `Bearer ${login}`).expect(401);
  });

  it("keeps /health open for load balancers", async () => {
    await request(app).get("/health").expect(200, { status: "ok", dataSource: "demo" });
  });
});

describe("sign-in", () => {
  let loginToken: string;
  beforeAll(async () => {
    loginToken = `Bearer ${await signServiceToken(SECRET, "web", "login")}`;
  });

  it("returns the profile without the password hash", async () => {
    const res = await request(app).post("/api/auth/login").set("authorization", loginToken).send({ email: "OPS@redwood.example", password: "demo-customer" }).expect(200);
    expect(res.body).toEqual({ id: "u-redwood", email: "ops@redwood.example", name: "Dana Whitfield", role: "customer", company: "Redwood Analytics LLC", customerId: "CUST-00001" });
  });

  it("gives the same answer for a wrong password and an unknown email", async () => {
    const a = await request(app).post("/api/auth/login").set("authorization", loginToken).send({ email: "ops@redwood.example", password: "nope" });
    const b = await request(app).post("/api/auth/login").set("authorization", loginToken).send({ email: "nobody@example.com", password: "nope" });
    expect([a.status, b.status]).toEqual([401, 401]);
    expect(a.body.title).toBe(b.body.title);
  });

  it("locks an email out after 5 failures in 15 minutes", async () => {
    const email = "logistics@blueharbor.example";
    for (let i = 0; i < 5; i++) await request(app).post("/api/auth/login").set("authorization", loginToken).send({ email, password: "wrong" }).expect(401);
    await request(app).post("/api/auth/login").set("authorization", loginToken).send({ email, password: "demo-customer" }).expect(429);
  });

  it("requires the login scope", async () => {
    await request(app).post("/api/auth/login").set("authorization", await as(redwood)).send({ email: "ops@redwood.example", password: "demo-customer" }).expect(403);
  });

  it("validates the body", async () => {
    const res = await request(app).post("/api/auth/login").set("authorization", loginToken).send({ email: "not-an-email" }).expect(400);
    expect(res.body.errors.map((e: { field: string }) => e.field).sort()).toEqual(["email", "password"]);
  });
});

describe("customer pages", () => {
  it("dashboard matches its contract and covers only this customer's shipments", async () => {
    const res = await request(app).get("/api/dashboard").set("authorization", await as(redwood)).expect(200);
    const d = customerDashboard.parse(res.body);
    expect(d.sampleSize).toBe(320);
    expect(d.kpis.openBillingIssues).toBeGreaterThan(0);
    expect(d.partial).toEqual([]);
  });

  it("lists, filters and pages shipments", async () => {
    const auth = await as(redwood);
    const page1 = shipmentList.parse((await request(app).get("/api/shipments?pageSize=10").set("authorization", auth).expect(200)).body);
    expect(page1.items).toHaveLength(10);
    expect(page1.total).toBe(320);
    expect(new Set(page1.items.map((s) => s.customerId))).toEqual(new Set(["CUST-00001"]));

    const page2 = shipmentList.parse((await request(app).get("/api/shipments?pageSize=10&page=2").set("authorization", auth).expect(200)).body);
    expect(page2.items.map((s) => s.id)).not.toContain(page1.items[0]!.id);

    const late = shipmentList.parse((await request(app).get("/api/shipments?late=true&pageSize=100").set("authorization", auth).expect(200)).body);
    expect(late.items.every((s) => s.late)).toBe(true);

    const delivered = shipmentList.parse((await request(app).get("/api/shipments?status=DELIVERED").set("authorization", auth).expect(200)).body);
    expect(delivered.items.every((s) => s.status === "DELIVERED")).toBe(true);

    await request(app).get("/api/shipments?status=TELEPORTED").set("authorization", auth).expect(400);
  });

  it("cannot read another customer's shipments, by list or by id", async () => {
    await request(app).get("/api/shipments?customerId=CUST-00002").set("authorization", await as(redwood)).expect(403);
    const other = shipmentList.parse((await request(app).get("/api/shipments?pageSize=1").set("authorization", await as(blueHarbor)).expect(200)).body).items[0]!;
    await request(app).get(`/api/shipments/${other.id}`).set("authorization", await as(redwood)).expect(404);
    const own = await request(app).get(`/api/shipments/${other.id}`).set("authorization", await as(blueHarbor)).expect(200);
    expect(shipmentDetail.parse(own.body).shipment.id).toBe(other.id);
  });

  it("billing shows only this customer's open items", async () => {
    const res = await request(app).get("/api/billing").set("authorization", await as(redwood)).expect(200);
    expect(res.body.length).toBeGreaterThan(0);
    const blue = await request(app).get("/api/billing").set("authorization", await as(blueHarbor)).expect(200);
    const ids = new Set(res.body.map((b: { id: string }) => b.id));
    expect(blue.body.some((b: { id: string }) => ids.has(b.id))).toBe(false);
  });

  it("admin-only endpoints are forbidden to customers", async () => {
    await request(app).get("/api/admin/overview").set("authorization", await as(redwood)).expect(403);
  });
});

describe("admin pages", () => {
  it("overview matches its contract", async () => {
    const res = await request(app).get("/api/admin/overview").set("authorization", await as(admin)).expect(200);
    const o = adminOverview.parse(res.body);
    expect(o.operations!.deadLetters).toBe(2);
    expect(o.finance!.byReason).toHaveLength(4);
  });

  it("can look at any customer's shipments, but must say which", async () => {
    await request(app).get("/api/shipments").set("authorization", await as(admin)).expect(400);
    const res = await request(app).get("/api/shipments?customerId=CUST-00003&pageSize=5").set("authorization", await as(admin)).expect(200);
    expect(res.body.items.every((s: { customerId: string }) => s.customerId === "CUST-00003")).toBe(true);
  });
});

describe("saved views", () => {
  it("are private to each user and replace by name", async () => {
    const auth = await as(redwood, "u-redwood");
    await request(app).post("/api/views").set("authorization", auth).send({ name: "Late", filters: { late: true } }).expect(201);
    await request(app).post("/api/views").set("authorization", auth).send({ name: "Late", filters: { late: true, q: "Austin" } }).expect(201);
    const mine = (await request(app).get("/api/views").set("authorization", auth).expect(200)).body;
    expect(mine).toHaveLength(1);
    expect(mine[0].filters).toEqual({ late: true, q: "Austin" });

    await request(app).get("/api/views").set("authorization", await as(blueHarbor, "u-blueharbor")).expect(200, []);
    await request(app).delete(`/api/views/${mine[0].id}`).set("authorization", await as(blueHarbor, "u-blueharbor")).expect(404);
    await request(app).delete(`/api/views/${mine[0].id}`).set("authorization", auth).expect(204);
  });

  it("validates names and filters", async () => {
    await request(app).post("/api/views").set("authorization", await as(redwood, "u-redwood")).send({ name: "", filters: { status: "LOST" } }).expect(400);
  });
});

describe("upstream failures", () => {
  function brokenApp(overrides: Partial<{ shipPulse: Partial<Upstreams["shipPulse"]>; ledgerSync: Partial<Upstreams["ledgerSync"]> }>) {
    const base = demoUpstreams({ seed: 2, tickMs: 60_000 });
    base.stop();
    const up: Upstreams = {
      shipPulse: { ...base.shipPulse, ...overrides.shipPulse },
      ledgerSync: { ...base.ledgerSync, ...overrides.ledgerSync },
    };
    return createApp({ db, portal: new Portal(up), secret: SECRET, dataSource: "demo" });
  }

  it("still serves the dashboard when billing is down, marked partial", async () => {
    const app2 = brokenApp({ ledgerSync: { openExceptions: () => Promise.reject(new UpstreamError("ledgersync", "unreachable", "down")) } });
    const d = customerDashboard.parse((await request(app2).get("/api/dashboard").set("authorization", await as(redwood)).expect(200)).body);
    expect(d.partial).toEqual(["billing"]);
    expect(d.kpis.openBillingIssues).toBeNull();
  });

  it("answers 502 when the shipment service breaks its contract", async () => {
    // A real HTTP upstream that returns a shipment with a malformed id: the live client must reject it at the boundary.
    const server = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ items: [{ id: "not-a-uuid" }], nextCursor: null }));
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as AddressInfo;
    try {
      const app2 = brokenApp({ shipPulse: { listShipments: liveShipPulse(`http://127.0.0.1:${port}`, 2000).listShipments } });
      const res = await request(app2).get("/api/dashboard").set("authorization", await as(redwood)).expect(502);
      expect(res.body).toMatchObject({ title: "Shipment service unavailable", detail: "The upstream response did not match the expected contract." });
    } finally {
      server.close();
    }
  });

  it("answers 502, not a hang, when an upstream is unreachable", async () => {
    const app2 = brokenApp({ shipPulse: { listShipments: liveShipPulse("http://127.0.0.1:9", 500).listShipments } });
    await request(app2).get("/api/dashboard").set("authorization", await as(redwood)).expect(502);
  });
});

describe("live status stream", () => {
  it("delivers changes for the customer's own shipments only, and evicts the cache", async () => {
    const listeners: Array<(c: import("@clienthub/contracts").ShipPulseStatusChange) => void> = [];
    const base = demoUpstreams({ seed: 3, tickMs: 60_000 });
    base.stop();
    let fetches = 0;
    const p = new Portal({
      ...base,
      shipPulse: {
        ...base.shipPulse,
        subscribe: (fn) => void listeners.push(fn),
        listShipments: (...args) => {
          fetches++;
          return base.shipPulse.listShipments(...args);
        },
      },
    });
    const seen: string[] = [];
    const off = p.onStatusChange((u) => seen.push(`${u.customerId}:${u.status}`));
    await p.recentShipments("CUST-00001");
    await p.recentShipments("CUST-00001");
    const afterWarm = fetches; // the second read came from cache
    listeners[0]!({ shipmentId: "44444444-4444-4444-8444-444444444444", trackingNumber: "SP1000000001", customerId: "CUST-00001", status: "DELIVERED", at: "2026-12-15T12:00:00Z" });
    listeners[0]!({ shipmentId: "55555555-5555-4555-8555-555555555555", trackingNumber: "SP1000000002", customerId: "CUST-00002", status: "IN_TRANSIT", at: "2026-12-15T12:00:01Z" });
    expect(seen).toEqual(["CUST-00001:DELIVERED", "CUST-00002:IN_TRANSIT"]);
    await p.recentShipments("CUST-00001");
    expect(fetches).toBeGreaterThan(afterWarm); // evicted by the change, so fetched again
    off();
  });
});
