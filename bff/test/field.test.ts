import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { fieldDocument, fieldTaskList, mobileSession, type ShipPulseShipment } from "@clienthub/contracts";
import { createApp } from "../src/app.js";
import { signServiceToken } from "../src/auth.js";
import { PortalDb } from "../src/db.js";
import { ExpoPushNotifier, RecordingNotifier } from "../src/field/push.js";
import { FieldService } from "../src/field/service.js";
import { FieldStore } from "../src/field/store.js";
import { hashPassword } from "../src/passwords.js";
import { Portal } from "../src/portal.js";
import { demoUpstreams } from "../src/upstream/demo.js";
import { liveIntakeFlow } from "../src/upstream/live.js";
import type { CarrierEventIn, Upstreams } from "../src/upstream/types.js";

const SECRET = "test-secret-test-secret-test-secret-1234";
const MOBILE_SECRET = "mobile-secret-mobile-secret-mobile-1234";
const CUSTOMERS = ["CUST-00001", "CUST-00002", "CUST-00003", "CUST-00004"];

function harness(over: Partial<Upstreams> = {}) {
  const db = new PortalDb(":memory:");
  db.seedDemoUsers();
  const store = new FieldStore(db.connection);
  store.seedDemoStaff();
  db.connection
    .prepare("INSERT INTO field_staff (id, email, name, depot, password_hash) VALUES (?, ?, ?, ?, ?)")
    .run("f-other", "other@clienthub.example", "Other Driver", "Austin, TX depot", hashPassword("other-pass"));
  const demo = demoUpstreams({ seed: 5, tickMs: 60_000 });
  const posted: CarrierEventIn[] = [];
  const upstreams: Upstreams = {
    ...demo,
    shipPulse: { ...demo.shipPulse, postEvents: async (events) => { posted.push(...events); await demo.shipPulse.postEvents(events); } },
    ...over,
  };
  const notifier = new RecordingNotifier();
  const service = new FieldService(store, upstreams, { customerName: (id) => db.companyFor(id) ?? `Customer ${id}`, notifier, onAssigned: demo.reserve });
  const portal = new Portal(upstreams);
  const app = createApp({ db, portal, secret: SECRET, dataSource: "demo", field: { store, service, secret: MOBILE_SECRET, defaultCustomers: CUSTOMERS } });
  const close = () => { portal.close(); demo.stop(); };
  return { app, db, store, service, demo, posted, notifier, close };
}

async function signIn(app: ReturnType<typeof harness>["app"], email = "driver@clienthub.example", password = "demo-driver") {
  const res = await request(app).post("/mobile/v1/session").send({ email, password }).expect(201);
  return `Bearer ${mobileSession.parse(res.body).accessToken}`;
}

describe("FieldGo sign-in", () => {
  const h = harness();
  afterAll(h.close);

  it("issues a 12-hour bearer token and rejects wrong passwords with a stable code", async () => {
    const res = await request(h.app).post("/mobile/v1/session").send({ email: "driver@clienthub.example", password: "demo-driver" }).expect(201);
    const s = mobileSession.parse(res.body);
    expect(s.user).toEqual({ id: "f-marco", email: "driver@clienthub.example", name: "Marco Diaz", depot: "Columbus, OH depot" });
    expect(Date.parse(s.expiresAt) - Date.now()).toBeGreaterThan(11.9 * 3_600_000);

    const bad = await request(h.app).post("/mobile/v1/session").send({ email: "driver@clienthub.example", password: "nope" }).expect(401);
    expect(bad.body.code).toBe("bad_credentials");
  });

  it("keeps mobile and web credentials apart", async () => {
    const mobile = await signIn(h.app);
    await request(h.app).get("/api/dashboard").set("authorization", mobile).expect(401);
    const web = `Bearer ${await signServiceToken(SECRET, "u-admin", "user", { role: "admin", customerId: null, company: null })}`;
    const res = await request(h.app).get("/mobile/v1/tasks").set("authorization", web).expect(401);
    expect(res.body.code).toBe("signed_out");
    // Portal accounts cannot sign in to the app.
    await request(h.app).post("/mobile/v1/session").send({ email: "admin@clienthub.example", password: "demo-admin" }).expect(401);
  });
});

describe("dispatch", () => {
  const h = harness();
  afterAll(h.close);

  it("adds fresh stops on a second dispatch instead of re-finding the ones already on the route", async () => {
    // Three rounds: by the third, the route already holds twice a round of the first page.
    const one = { deliveries: 1, pickups: 1 };
    const rounds = [];
    for (let i = 0; i < 3; i++) rounds.push(await h.service.dispatch("f-marco", CUSTOMERS, one));
    expect(rounds.map((r) => r.length)).toEqual([2, 2, 2]);
    expect(new Set(rounds.flat().map((x) => x.shipmentId + ":" + x.kind)).size).toBe(6);
  });
});

describe("route and status updates", () => {
  const h = harness();
  let auth: string;
  beforeAll(async () => {
    await h.service.dispatch("f-marco", CUSTOMERS);
    auth = await signIn(h.app);
  });
  afterAll(h.close);

  const tasks = async (token = auth) => fieldTaskList.parse((await request(h.app).get("/mobile/v1/tasks").set("authorization", token).expect(200)).body).tasks;

  it("dispatches pickups and deliveries in route order, all open", async () => {
    const list = await tasks();
    expect(list.filter((t) => t.kind === "pickup")).toHaveLength(3);
    expect(list.filter((t) => t.kind === "delivery")).toHaveLength(6);
    expect(list.map((t) => t.sequence)).toEqual([...list.map((t) => t.sequence)].sort((a, b) => a - b));
    expect(list.every((t) => t.state === "open")).toBe(true);
    const delivery = list.find((t) => t.kind === "delivery")!;
    expect(["OUT_FOR_DELIVERY", "DELIVERY_FAILED"]).toContain(delivery.shipmentStatus);
    expect(list.find((t) => t.customerName === "Redwood Analytics LLC")).toBeDefined();
  });

  it("records a delivery once, however many times the phone resends it", async () => {
    const task = (await tasks()).find((t) => t.kind === "delivery" && t.state === "open")!;
    const body = { clientId: randomUUID(), type: "DELIVERED", occurredAt: new Date(Date.now() - 60_000).toISOString(), note: "Left with reception" };
    const first = await request(h.app).post(`/mobile/v1/tasks/${task.id}/events`).set("authorization", auth).send(body).expect(201);
    expect(first.body).toMatchObject({ clientId: body.clientId, taskId: task.id, type: "DELIVERED" });

    const again = await request(h.app).post(`/mobile/v1/tasks/${task.id}/events`).set("authorization", auth).send(body).expect(200);
    expect(again.headers["idempotent-replayed"]).toBe("true");
    expect(again.body).toEqual(first.body);

    const sent = h.posted.filter((e) => e.eventId === `fieldgo-${body.clientId}`);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ trackingNumber: task.trackingNumber, type: "DELIVERED", location: task.place, note: "Left with reception" });

    const after = (await tasks()).find((t) => t.id === task.id)!;
    expect(after).toMatchObject({ shipmentStatus: "DELIVERED", state: "done" });
  });

  it("refuses updates that do not fit the stop, the clock, or the driver", async () => {
    const list = await tasks();
    const pickup = list.find((t) => t.kind === "pickup")!;
    const send = (taskId: string, body: object, token = auth) => request(h.app).post(`/mobile/v1/tasks/${taskId}/events`).set("authorization", token).send(body);
    const base = { clientId: randomUUID(), occurredAt: new Date().toISOString() };

    expect((await send(pickup.id, { ...base, type: "DELIVERED" }).expect(422)).body.code).toBe("wrong_event_for_task");
    expect((await send(pickup.id, { clientId: randomUUID(), type: "PICKED_UP", occurredAt: new Date(Date.now() + 3_600_000).toISOString() }).expect(422)).body.code).toBe("clock_skew");
    expect((await send(pickup.id, { clientId: randomUUID(), type: "PICKED_UP", occurredAt: new Date(Date.now() - 8 * 86_400_000).toISOString() }).expect(422)).body.code).toBe("too_old");
    expect((await send("T-nope-P", { ...base, clientId: randomUUID(), type: "PICKED_UP" }).expect(404)).body.code).toBe("not_your_task");

    const other = await signIn(h.app, "other@clienthub.example", "other-pass");
    expect((await send(pickup.id, { clientId: randomUUID(), type: "PICKED_UP", occurredAt: new Date().toISOString() }, other).expect(404)).body.code).toBe("not_your_task");
    expect(await tasks(other)).toEqual([]);
    await send(pickup.id, { clientId: "not-a-uuid", type: "PICKED_UP", occurredAt: new Date().toISOString() }).expect(400);
  });

  it("an event that happened before a later one is accepted but does not move the shipment back", async () => {
    const task = (await tasks()).find((t) => t.kind === "delivery" && t.state === "open")!;
    const now = Date.now();
    await request(h.app).post(`/mobile/v1/tasks/${task.id}/events`).set("authorization", auth)
      .send({ clientId: randomUUID(), type: "DELIVERED", occurredAt: new Date(now - 60_000).toISOString() }).expect(201);
    // Synced later from a phone that was offline: the failed attempt came first.
    await request(h.app).post(`/mobile/v1/tasks/${task.id}/events`).set("authorization", auth)
      .send({ clientId: randomUUID(), type: "DELIVERY_ATTEMPT_FAILED", occurredAt: new Date(now - 30 * 60_000).toISOString() }).expect(201);
    expect((await tasks()).find((t) => t.id === task.id)!.shipmentStatus).toBe("DELIVERED");
  });

  it("a failed attempt leaves the delivery open for ShipPulse but marked attempted for the driver", async () => {
    const task = (await tasks()).find((t) => t.kind === "delivery" && t.state === "open")!;
    await request(h.app).post(`/mobile/v1/tasks/${task.id}/events`).set("authorization", auth)
      .send({ clientId: randomUUID(), type: "DELIVERY_ATTEMPT_FAILED", occurredAt: new Date().toISOString(), note: "No one home" }).expect(201);
    const after = (await tasks()).find((t) => t.id === task.id)!;
    expect(after).toMatchObject({ shipmentStatus: "DELIVERY_FAILED", state: "attempted", recorded: { type: "DELIVERY_ATTEMPT_FAILED" } });
  });

  it("the simulated carrier never moves a shipment that is on a driver's route", async () => {
    const demo = demoUpstreams({ seed: 9, tickMs: 200 });
    const all: ShipPulseShipment[] = [];
    for (const c of CUSTOMERS) all.push(...(await demo.shipPulse.listShipments(c, { limit: 400 })).items);
    const open = all.filter((s) => !["DELIVERED", "RETURNED", "CANCELLED"].includes(s.status));
    demo.reserve(open.map((s) => s.id));
    await new Promise((r) => setTimeout(r, 1200));
    for (const s of open.slice(0, 50)) expect((await demo.shipPulse.getShipment(s.id)).status).toBe(s.status);
    demo.stop();
  });
});

describe("cancelled shipments", () => {
  it("answers 409 shipment_cancelled and sends nothing to ShipPulse", async () => {
    const base = harness();
    const h = harness({
      shipPulse: {
        ...base.demo.shipPulse,
        getShipment: async (id) => ({ ...(await base.demo.shipPulse.getShipment(id)), status: "CANCELLED" }),
        postEvents: async () => { throw new Error("must not be called"); },
      },
    });
    // Same seed, so the cancelled view covers the shipments dispatched below.
    await h.service.dispatch("f-marco", CUSTOMERS);
    const auth = await signIn(h.app);
    const list = fieldTaskList.parse((await request(h.app).get("/mobile/v1/tasks").set("authorization", auth).expect(200)).body).tasks;
    expect(list.every((t) => t.state === "cancelled")).toBe(true);
    const res = await request(h.app).post(`/mobile/v1/tasks/${list[0]!.id}/events`).set("authorization", auth)
      .send({ clientId: randomUUID(), type: list[0]!.kind === "pickup" ? "PICKED_UP" : "DELIVERED", occurredAt: new Date().toISOString() })
      .expect(409);
    expect(res.body.code).toBe("shipment_cancelled");
    base.close();
    h.close();
  });
});

describe("document photos", () => {
  const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2048, 7)]);

  it("submits a photo once even when the phone retries while the first upload is still running", async () => {
    let calls = 0;
    const base = harness();
    const h = harness({
      intakeFlow: {
        ...base.demo.intakeFlow,
        submitPhoto: async (p) => { calls++; await new Promise((r) => setTimeout(r, 150)); return base.demo.intakeFlow.submitPhoto(p); },
      },
    });
    const auth = await signIn(h.app);
    const clientId = randomUUID();
    const upload = () => request(h.app).post("/mobile/v1/documents").set("authorization", auth).field("clientId", clientId).attach("photo", JPEG, { filename: "invoice.jpg", contentType: "image/jpeg" });
    const [a, b] = await Promise.all([upload(), upload()]);
    expect(calls).toBe(1);
    expect(fieldDocument.parse(a.body).ticketId).toBe(fieldDocument.parse(b.body).ticketId);

    const later = await upload().expect(200);
    expect(later.headers["idempotent-replayed"]).toBe("true");
    expect(calls).toBe(1);

    const docs = (await request(h.app).get("/mobile/v1/documents").set("authorization", auth).expect(200)).body;
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ clientId, status: "needs_review", requestType: "other" });
    base.close();
    h.close();
  });

  it("passes IntakeFlow's reasons through with codes, and rejects oversized or missing photos", async () => {
    // A real HTTP IntakeFlow stand-in: unreadable photo, then a working one, then down.
    let mode: "unreadable" | "ok" = "unreadable";
    const fake: Server = createServer((req, res) => {
      if (req.method === "POST" && req.url === "/intake/photo") {
        req.resume();
        req.on("end", () => {
          if (mode === "unreadable") {
            res.writeHead(422, { "content-type": "application/json" }).end(JSON.stringify({ detail: "No text found in the photo. Retake it closer." }));
          } else {
            res.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify({
              ticket_id: "INT-20261215-ABCDEF12", status: "routed", channel: "photo",
              extraction: { request_type: "invoice", summary: "Invoice NPS-20417 from Northwind Packaging", amount: 2462.5, currency: "USD", vendor: "Northwind Packaging Supply Co." },
              issues: [], routing: { team: "Finance / Accounts Payable" }, created_at: "2026-12-15T12:00:00Z",
            }));
          }
        });
        return;
      }
      res.writeHead(503).end();
    });
    await new Promise<void>((r) => fake.listen(0, r));
    const base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    const h = harness({ intakeFlow: liveIntakeFlow(base, 2000) });
    const auth = await signIn(h.app);
    const upload = (photo: Buffer, clientId = randomUUID()) =>
      request(h.app).post("/mobile/v1/documents").set("authorization", auth).field("clientId", clientId).attach("photo", photo, { filename: "p.jpg", contentType: "image/jpeg" });

    const unreadable = await upload(JPEG).expect(422);
    expect(unreadable.body).toMatchObject({ code: "unreadable_photo", title: "No text found in the photo. Retake it closer." });

    mode = "ok";
    const ok = fieldDocument.parse((await upload(JPEG).expect(201)).body);
    expect(ok).toMatchObject({ status: "routed", requestType: "invoice", amount: 2462.5, currency: "USD", team: "Finance / Accounts Payable" });

    // IntakeFlow down: the list still answers, with the last known status.
    fake.close();
    const docs = (await request(h.app).get("/mobile/v1/documents").set("authorization", auth).expect(200)).body;
    expect(docs).toMatchObject([{ ticketId: "INT-20261215-ABCDEF12", status: "routed" }]);

    expect((await upload(Buffer.alloc(9 * 1024 * 1024, 1)).expect(413)).body.code).toBe("photo_too_large");
    expect((await request(h.app).post("/mobile/v1/documents").set("authorization", auth).field("clientId", randomUUID()).expect(400)).body.code).toBe("photo_missing");
    h.close();
  });
});

describe("push notifications", () => {
  it("notifies the driver's registered phones when stops are dispatched", async () => {
    const h = harness();
    const auth = await signIn(h.app);
    await request(h.app).put("/mobile/v1/push-token").set("authorization", auth).send({ token: "ExponentPushToken[abc123def456]", platform: "android" }).expect(204);
    const admin = `Bearer ${await signServiceToken(SECRET, "u-admin", "user", { role: "admin", customerId: null, company: null })}`;
    const res = await request(h.app).post("/api/admin/dispatch").set("authorization", admin).send({ fieldUserId: "f-marco" }).expect(201);
    expect(res.body.assigned).toBe(9);
    expect(h.notifier.sent).toEqual([{ tokens: ["ExponentPushToken[abc123def456]"], message: expect.objectContaining({ title: "9 new stops on your route" }) }]);

    // Customers cannot dispatch.
    const customer = `Bearer ${await signServiceToken(SECRET, "u-redwood", "user", { role: "customer", customerId: "CUST-00001", company: "Redwood Analytics LLC" })}`;
    await request(h.app).post("/api/admin/dispatch").set("authorization", customer).send({ fieldUserId: "f-marco" }).expect(403);
    h.close();
  });

  it("drops tokens Expo reports as no longer registered", async () => {
    let sentBody: unknown;
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      sentBody = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ data: [{ status: "ok" }, { status: "error", details: { error: "DeviceNotRegistered" } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const result = await new ExpoPushNotifier(fakeFetch).send(["ExponentPushToken[a]", "ExponentPushToken[b]"], { title: "t", body: "b" });
    expect(result).toEqual({ sent: 1, invalidTokens: ["ExponentPushToken[b]"] });
    expect(sentBody).toEqual([
      expect.objectContaining({ to: "ExponentPushToken[a]", title: "t", channelId: "stops" }),
      expect.objectContaining({ to: "ExponentPushToken[b]" }),
    ]);
  });
});
