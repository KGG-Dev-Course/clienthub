import { randomUUID } from "node:crypto";
import {
  CLOSED_STATUSES,
  type ExceptionReason,
  type IntakeTicket,
  type LedgerDashboard,
  type LedgerException,
  type ShipPulseEvent,
  type ShipPulseShipment,
  type ShipPulseStatusChange,
  type ShipmentStatus,
} from "@clienthub/contracts";
import { UpstreamError } from "../errors.js";
import type { CarrierEventIn, IntakeFlowApi, LedgerSyncApi, ShipPulseApi, Upstreams } from "./types.js";

/**
 * Built-in data shaped exactly like ShipPulse and LedgerSync responses (the same Zod contracts parse it in
 * tests), so the portal runs, demos and deploys without either service. Deterministic per seed. A timer
 * advances in-flight shipments so the live status feed has something to show.
 */
export function demoUpstreams(
  opts: { seed?: number; now?: () => Date; tickMs?: number } = {},
): Upstreams & { stop(): void; reserve(shipmentIds: string[]): void } {
  const now = opts.now ?? (() => new Date());
  const rnd = mulberry32(opts.seed ?? 7);
  const customers: Array<[string, string]> = [
    ["CUST-00001", "Redwood Analytics LLC"],
    ["CUST-00002", "Blue Harbor Foods"],
    ["CUST-00003", "Swift Logistics"],
    ["CUST-00004", "Northwind Traders"],
  ];
  const shipments: ShipPulseShipment[] = [];
  const events = new Map<string, ShipPulseEvent[]>();
  for (const [customerId] of customers) {
    for (let i = 0; i < 320; i++) {
      const { shipment, timeline } = makeShipment(customerId, rnd, now());
      shipments.push(shipment);
      events.set(shipment.id, timeline);
    }
  }
  shipments.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  const exceptions = makeExceptions(customers.map(([, name]) => name), rnd, now());

  const listeners = new Set<(c: ShipPulseStatusChange) => void>();
  // Shipments assigned to field staff: only the driver moves these, never the simulated carrier.
  const reserved = new Set<string>();
  const seenEventIds = new Set<string>();
  // Customers take turns, so each one sees a change every few ticks rather than whenever chance allows.
  const customerIds = [...new Set(shipments.map((s) => s.customerId))];
  let turn = 0;
  const timer = setInterval(() => {
    const customerId = customerIds[turn++ % customerIds.length];
    const open = shipments.filter((s) => s.customerId === customerId && NEXT[s.status] !== undefined && !reserved.has(s.id));
    const s = open[Math.floor(rnd() * open.length)];
    if (!s) return;
    const next = NEXT[s.status];
    if (!next) return;
    const at = now().toISOString();
    s.status = next.status;
    s.lastEventAt = at;
    s.updatedAt = at;
    events.get(s.id)?.unshift({ eventId: `demo-${randomUUID()}`, type: next.event, location: next.event === "DELIVERED" ? s.destination : next.event === "PICKED_UP" ? s.origin : "Memphis Hub, TN", occurredAt: at, receivedAt: at, note: null });
    for (const l of listeners) l({ shipmentId: s.id, trackingNumber: s.trackingNumber, customerId: s.customerId, status: s.status, at });
  }, opts.tickMs ?? 7000);
  timer.unref();

  const shipPulse: ShipPulseApi = {
    async listShipments(customerId, { status, cursor, limit }) {
      const all = shipments.filter((s) => s.customerId === customerId && (!status || s.status === status));
      const start = cursor ? Number(Buffer.from(cursor, "base64url").toString()) : 0;
      const items = all.slice(start, start + limit);
      const nextCursor = start + limit < all.length ? Buffer.from(String(start + limit)).toString("base64url") : null;
      return { items: structuredClone(items), nextCursor };
    },
    async getShipment(id) {
      const s = shipments.find((x) => x.id === id);
      if (!s) throw new UpstreamError("shippulse", "status", "not found", 404);
      return structuredClone(s);
    },
    async events(id) {
      return structuredClone(events.get(id) ?? []);
    },
    async late(limit) {
      const today = now().toISOString().slice(0, 10);
      return structuredClone(
        shipments
          .filter((s) => !CLOSED_STATUSES.includes(s.status) && s.promisedBy < today)
          .sort((a, b) => a.promisedBy.localeCompare(b.promisedBy))
          .slice(0, limit),
      );
    },
    async queues() {
      return { events: { visible: Math.floor(rnd() * 6), inFlight: Math.floor(rnd() * 4), delayed: 0 }, deadLetter: { visible: 2, inFlight: 0, delayed: 0 } };
    },
    async postEvents(batch: CarrierEventIn[]) {
      // Same rules as the ShipPulse worker: duplicates ignored, older events never move a shipment back,
      // cancelled shipments never change.
      for (const e of batch) {
        if (seenEventIds.has(e.eventId)) continue;
        seenEventIds.add(e.eventId);
        const s = shipments.find((x) => x.trackingNumber === e.trackingNumber);
        if (!s) continue;
        events.get(s.id)?.unshift({ eventId: e.eventId, type: e.type, location: e.location, occurredAt: e.occurredAt, receivedAt: now().toISOString(), note: e.note ?? null });
        if (s.status === "CANCELLED" || (s.lastEventAt && s.lastEventAt >= e.occurredAt)) continue;
        s.status = FIELD_RESULT[e.type];
        s.lastEventAt = e.occurredAt;
        s.updatedAt = now().toISOString();
        for (const l of listeners) l({ shipmentId: s.id, trackingNumber: s.trackingNumber, customerId: s.customerId, status: s.status, at: e.occurredAt });
      }
    },
    subscribe(onChange, signal) {
      listeners.add(onChange);
      signal.addEventListener("abort", () => listeners.delete(onChange), { once: true });
    },
  };

  const ledgerSync: LedgerSyncApi = {
    async openExceptions(max) {
      return structuredClone(exceptions.slice(0, max));
    },
    async dashboard(): Promise<LedgerDashboard> {
      const byReason: Partial<Record<ExceptionReason, number>> = {};
      for (const e of exceptions) byReason[e.reason] = (byReason[e.reason] ?? 0) + 1;
      const t = now().getTime();
      const trend = [0.884, 0.891, 0.902, 0.897, 0.909, 0.915, 0.912, 0.921].map((m, i) => ({
        at: new Date(t - (7 - i) * 86_400_000).toISOString(),
        matchRate: m,
      }));
      const bucket = (lo: number, hi: number) => exceptions.filter((e) => e.ageDays >= lo && e.ageDays <= hi);
      const aging = ([["0-2 days", 0, 2], ["3-7 days", 3, 7], ["8-30 days", 8, 30], ["Over 30 days", 31, 10_000]] as const).map(([label, lo, hi]) => {
        const b = bucket(lo, hi);
        return { label, count: b.length, amount: round2(b.reduce((sum, e) => sum + Math.abs(e.amount), 0)) };
      });
      return {
        latestRun: { id: "8b0e7a8e-36a3-4c55-a9a9-0d4f0d3c2a11", startedAt: new Date(t - 3_600_000).toISOString(), ledgerCount: 2400, bankCount: 2361, matchedPairs: 2211, exceptionCount: exceptions.length, matchRate: 0.921 },
        openExceptions: exceptions.length,
        openExceptionAmount: round2(exceptions.reduce((s, e) => s + Math.abs(e.amount), 0)),
        openByReason: byReason,
        aging,
        matchRateTrend: trend,
        resolvedLast7Days: 37,
      };
    },
  };

  const tickets = new Map<string, IntakeTicket>();
  const intakeFlow: IntakeFlowApi = {
    // Demo mode has no OCR. Be plain about it rather than inventing fields from a photo nobody read.
    async submitPhoto({ data, filename }) {
      const ticket: IntakeTicket = {
        ticket_id: `INT-DEMO-${randomUUID().slice(0, 8).toUpperCase()}`,
        status: "needs_review",
        channel: "photo",
        extraction: { request_type: "other", summary: `Photo ${filename} (${Math.round(data.byteLength / 1024)} KB) received. Demo mode does not read photos; a reviewer will.`, amount: null, currency: null, vendor: null },
        issues: [{ code: "demo_mode", message: "Running without IntakeFlow: the photo was stored, not read.", blocking: true }],
        routing: { team: "Operations" },
        created_at: now().toISOString(),
      };
      tickets.set(ticket.ticket_id, ticket);
      return structuredClone(ticket);
    },
    async ticket(id) {
      const t = tickets.get(id);
      if (!t) throw new UpstreamError("intakeflow", "status", "not found", 404);
      return structuredClone(t);
    },
  };

  return {
    shipPulse,
    ledgerSync,
    intakeFlow,
    stop: () => clearInterval(timer),
    reserve: (ids) => ids.forEach((id) => reserved.add(id)),
  };
}

const FIELD_RESULT: Record<CarrierEventIn["type"], ShipmentStatus> = {
  PICKED_UP: "PICKED_UP",
  DELIVERED: "DELIVERED",
  DELIVERY_ATTEMPT_FAILED: "DELIVERY_FAILED",
};

const NEXT: Partial<Record<ShipmentStatus, { status: ShipmentStatus; event: string }>> = {
  CREATED: { status: "PICKED_UP", event: "PICKED_UP" },
  PICKED_UP: { status: "IN_TRANSIT", event: "ARRIVED_AT_HUB" },
  IN_TRANSIT: { status: "OUT_FOR_DELIVERY", event: "OUT_FOR_DELIVERY" },
  OUT_FOR_DELIVERY: { status: "DELIVERED", event: "DELIVERED" },
  DELIVERY_FAILED: { status: "OUT_FOR_DELIVERY", event: "OUT_FOR_DELIVERY" },
};

const CITIES = ["Columbus, OH", "Austin, TX", "Denver, CO", "Atlanta, GA", "Seattle, WA", "Chicago, IL", "Phoenix, AZ", "Newark, NJ", "Portland, OR", "Nashville, TN"];
const CARRIERS = ["UPS", "FedEx", "DHL", "USPS"];
const SERVICE = ["STANDARD", "STANDARD", "EXPRESS", "OVERNIGHT"] as const;
const STEPS: Array<[string, ShipmentStatus]> = [
  ["PICKED_UP", "PICKED_UP"],
  ["ARRIVED_AT_HUB", "IN_TRANSIT"],
  ["DEPARTED_HUB", "IN_TRANSIT"],
  ["OUT_FOR_DELIVERY", "OUT_FOR_DELIVERY"],
  ["DELIVERED", "DELIVERED"],
];

function makeShipment(customerId: string, rnd: () => number, now: Date) {
  const ageDays = rnd() * 120;
  const created = new Date(now.getTime() - ageDays * 86_400_000);
  const transitDays = 2 + Math.floor(rnd() * 4);
  const promised = new Date(created.getTime() + transitDays * 86_400_000);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
  const origin = pick(CITIES);
  let destination = pick(CITIES);
  if (destination === origin) destination = CITIES[(CITIES.indexOf(origin) + 3) % CITIES.length]!;

  // How far along it is. Anything older than three weeks is finished; between one and three weeks a
  // few are stuck in the network (late by days, not months); the last week is still moving.
  const r = rnd();
  let steps: number;
  let status: ShipmentStatus;
  if (r < 0.02) [steps, status] = [0, "CANCELLED"];
  else if (ageDays > 21) [steps, status] = r < 0.04 ? [5, "RETURNED"] : [5, "DELIVERED"];
  else if (ageDays > 8 && r < 0.86) [steps, status] = [5, "DELIVERED"];
  else if (ageDays > 8) [steps, status] = [3, r < 0.95 ? "IN_TRANSIT" : "DELIVERY_FAILED"];
  else {
    steps = Math.min(5, Math.floor(ageDays / 1.4));
    status = steps === 0 ? "CREATED" : STEPS[steps - 1]![1];
  }
  const hoursPerStep = (transitDays * 24) / 5;
  const deliveredLate = status === "DELIVERED" && rnd() < 0.08;
  const timeline: ShipPulseEvent[] = [];
  for (let k = 1; k <= steps; k++) {
    const at = new Date(created.getTime() + k * hoursPerStep * 3_600_000 + (deliveredLate && k === 5 ? 30 * 3_600_000 : 0));
    if (at > now) break;
    const [type] = STEPS[k - 1]!;
    timeline.unshift({
      eventId: `demo-${customerId}-${timeline.length}-${Math.floor(rnd() * 1e9)}`,
      type: status === "DELIVERY_FAILED" && k === 3 ? "DELIVERY_ATTEMPT_FAILED" : status === "RETURNED" && k === 5 ? "RETURNED_TO_SENDER" : type,
      location: k === 1 ? origin : k >= 4 ? destination : "Memphis Hub, TN",
      occurredAt: at.toISOString(),
      receivedAt: new Date(at.getTime() + 40_000).toISOString(),
      note: null,
    });
  }
  const digits = String(100_000_000 + Math.floor(rnd() * 899_999_999));
  const shipment: ShipPulseShipment = {
    id: uuidFrom(rnd),
    trackingNumber: `SP${digits}${luhn(digits)}`,
    customerId,
    reference: `PO-${40000 + Math.floor(rnd() * 9999)}`,
    origin,
    destination,
    carrier: pick(CARRIERS),
    serviceLevel: pick(SERVICE),
    weightKg: round2(0.5 + rnd() * 40),
    status,
    promisedBy: promised.toISOString().slice(0, 10),
    lastEventAt: timeline[0]?.occurredAt ?? null,
    createdAt: created.toISOString(),
    updatedAt: (timeline[0]?.occurredAt ?? created.toISOString()),
  };
  return { shipment, timeline };
}

function makeExceptions(counterparties: string[], rnd: () => number, now: Date): LedgerException[] {
  const reasons: ExceptionReason[] = ["MissingInBank", "MissingInLedger", "AmountMismatch", "PossibleDuplicate"];
  const out: LedgerException[] = [];
  for (let i = 0; i < 140; i++) {
    const counterparty = counterparties[i % counterparties.length]!;
    const reason = reasons[Math.floor(rnd() * reasons.length)]!;
    const amount = round2(500 + rnd() * 24_000);
    const ageDays = Math.floor(rnd() * rnd() * 45);
    const date = new Date(now.getTime() - (ageDays + 3) * 86_400_000).toISOString().slice(0, 10);
    const reference = `INV-${10000 + i}`;
    const tx = (source: "Ledger" | "Bank", amt: number) => ({ id: uuidFrom(rnd), source, date, reference, amount: amt, currency: "USD", counterparty, description: `Customer payment ${reference}` });
    const ledger = reason === "MissingInLedger" ? null : tx("Ledger", amount);
    const bank = reason === "MissingInBank" ? null : tx("Bank", reason === "AmountMismatch" ? round2(amount - 25 - rnd() * 400) : amount);
    out.push({
      id: uuidFrom(rnd),
      reason,
      status: "Open",
      amount,
      currency: "USD",
      date,
      summary: `${reference} ${amount.toFixed(2)} USD on ${date}`,
      createdAt: new Date(now.getTime() - ageDays * 86_400_000).toISOString(),
      ageDays,
      ledger,
      bank,
    });
  }
  return out;
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function uuidFrom(rnd: () => number): string {
  const hex = Array.from({ length: 32 }, () => Math.floor(rnd() * 16).toString(16));
  hex[12] = "4";
  hex[16] = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  const h = hex.join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Same check digit as ShipPulse tracking numbers. */
function luhn(payload: string): number {
  let sum = 0;
  let double = true;
  for (let i = payload.length - 1; i >= 0; i--) {
    let d = Number(payload[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return (10 - (sum % 10)) % 10;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
