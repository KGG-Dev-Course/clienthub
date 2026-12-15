import { describe, expect, it } from "vitest";
import type { LedgerException, ShipPulseShipment } from "@clienthub/contracts";
import { buildAdminOverview, buildCustomerDashboard, filterRows, isLate, toBillingItems, toShipmentRow, toTimeline } from "../src/transform.js";

const NOW = new Date("2026-12-15T12:00:00Z");
const TODAY = "2026-12-15";

function shipment(over: Partial<ShipPulseShipment> = {}): ShipPulseShipment {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    trackingNumber: "SP1000000001",
    customerId: "CUST-00001",
    reference: "PO-1",
    origin: "Columbus, OH",
    destination: "Austin, TX",
    carrier: "UPS",
    serviceLevel: "EXPRESS",
    weightKg: 2.5,
    status: "IN_TRANSIT",
    promisedBy: "2026-12-20",
    lastEventAt: "2026-12-14T09:00:00Z",
    createdAt: "2026-12-12T09:00:00Z",
    updatedAt: "2026-12-14T09:00:00Z",
    ...over,
  };
}

describe("late shipments", () => {
  it("is late only while open and past the promised date", () => {
    expect(isLate({ status: "IN_TRANSIT", promisedBy: "2026-12-14" }, TODAY)).toBe(true);
    expect(isLate({ status: "IN_TRANSIT", promisedBy: "2026-12-15" }, TODAY)).toBe(false); // due today is not late yet
    expect(isLate({ status: "DELIVERED", promisedBy: "2026-12-01" }, TODAY)).toBe(false);
    expect(isLate({ status: "CANCELLED", promisedBy: "2026-12-01" }, TODAY)).toBe(false);
  });
});

describe("shipment rows", () => {
  it("adds labels, a route and the late flag", () => {
    const row = toShipmentRow(shipment({ status: "OUT_FOR_DELIVERY", promisedBy: "2026-12-10" }), TODAY);
    expect(row).toMatchObject({ statusLabel: "Out for delivery", route: "Columbus, OH → Austin, TX", serviceLevel: "Express", late: true });
  });

  it("filters by status, late and free text across tracking number, reference, places and carrier", () => {
    const rows = [
      toShipmentRow(shipment({ id: "a", trackingNumber: "SP1", reference: "PO-777", status: "DELIVERED" }), TODAY),
      toShipmentRow(shipment({ id: "b", trackingNumber: "SP2", destination: "Denver, CO", promisedBy: "2026-12-01" }), TODAY),
      toShipmentRow(shipment({ id: "c", trackingNumber: "SP3", carrier: "FedEx" }), TODAY),
    ];
    expect(filterRows(rows, { status: "DELIVERED" }).map((r) => r.id)).toEqual(["a"]);
    expect(filterRows(rows, { late: true }).map((r) => r.id)).toEqual(["b"]);
    expect(filterRows(rows, { q: "po-777" }).map((r) => r.id)).toEqual(["a"]);
    expect(filterRows(rows, { q: "denver" }).map((r) => r.id)).toEqual(["b"]);
    expect(filterRows(rows, { q: " fedex " }).map((r) => r.id)).toEqual(["c"]);
    expect(filterRows(rows, {})).toHaveLength(3);
  });
});

describe("timeline", () => {
  it("is newest first with readable labels, including unknown event types", () => {
    const t = toTimeline([
      { eventId: "1", type: "PICKED_UP", location: "Columbus, OH", occurredAt: "2026-12-12T10:00:00Z", receivedAt: "2026-12-12T10:00:40Z", note: null },
      { eventId: "2", type: "WEATHER_DELAY", location: null, occurredAt: "2026-12-13T10:00:00Z", receivedAt: "2026-12-13T10:00:40Z", note: "Snow" },
    ]);
    expect(t.map((e) => e.label)).toEqual(["Weather delay", "Picked up"]);
  });
});

describe("customer dashboard", () => {
  const shipments = [
    shipment({ id: "d1", status: "DELIVERED", promisedBy: "2026-12-10", lastEventAt: "2026-12-09T15:00:00Z" }), // on time
    shipment({ id: "d2", status: "DELIVERED", promisedBy: "2026-12-10", lastEventAt: "2026-12-11T15:00:00Z" }), // a day late
    shipment({ id: "d3", status: "DELIVERED", promisedBy: "2026-10-01", lastEventAt: "2026-09-30T15:00:00Z" }), // outside 30 days
    shipment({ id: "o1", status: "IN_TRANSIT", promisedBy: "2026-12-14" }), // late
    shipment({ id: "o2", status: "DELIVERY_FAILED", promisedBy: "2026-12-16" }), // needs attention, not late
    shipment({ id: "o3", status: "CREATED", promisedBy: "2026-12-30" }),
  ];
  const d = buildCustomerDashboard(shipments, 3, NOW, []);

  it("computes KPIs over the window", () => {
    expect(d.kpis).toEqual({ active: 3, late: 1, deliveredLast30Days: 2, onTimeRate: 0.5, openBillingIssues: 3 });
    expect(d.sampleSize).toBe(6);
  });

  it("counts statuses, leaving out empty ones", () => {
    expect(d.byStatus).toEqual([
      { status: "CREATED", label: "Booked", count: 1 },
      { status: "IN_TRANSIT", label: "In transit", count: 1 },
      { status: "DELIVERY_FAILED", label: "Delivery attempt failed", count: 1 },
      { status: "DELIVERED", label: "Delivered", count: 3 },
    ]);
  });

  it("buckets deliveries into the last 8 Monday-start weeks, on time vs late", () => {
    expect(d.deliveriesByWeek).toHaveLength(8);
    expect(d.deliveriesByWeek.at(-1)!.weekStart).toBe("2026-12-14");
    const week = d.deliveriesByWeek.find((w) => w.weekStart === "2026-12-07")!;
    expect(week).toEqual({ weekStart: "2026-12-07", delivered: 1, late: 1 });
  });

  it("lists late and failed shipments for attention, most overdue first", () => {
    expect(d.attention.map((r) => r.id)).toEqual(["o1", "o2"]);
  });

  it("has no on-time rate rather than a misleading 0% when nothing was delivered", () => {
    expect(buildCustomerDashboard([shipment()], null, NOW, ["billing"]).kpis.onTimeRate).toBeNull();
  });
});

describe("billing items", () => {
  const tx = (counterparty: string, amount: number, source: "Ledger" | "Bank") => ({
    id: "22222222-2222-4222-8222-222222222222", source, date: "2026-12-01", reference: "INV-1", amount, currency: "USD", counterparty, description: "",
  });
  const ex = (over: Partial<LedgerException>): LedgerException => ({
    id: "33333333-3333-4333-8333-333333333333", reason: "MissingInBank", status: "Open", amount: 1000, currency: "USD", date: "2026-12-01",
    summary: "", createdAt: "2026-12-02T00:00:00Z", ageDays: 3, ledger: tx("Redwood Analytics LLC", 1000, "Ledger"), bank: null, ...over,
  });

  it("keeps only this customer's items, matching on either side, in customer language", () => {
    const items = toBillingItems(
      [
        ex({}),
        ex({ reason: "MissingInLedger", ledger: null, bank: tx("Redwood Analytics LLC", 640, "Bank") }),
        ex({ ledger: tx("Someone Else Inc", 5, "Ledger") }),
      ],
      "Redwood Analytics LLC",
    );
    expect(items.map((i) => i.issueLabel)).toEqual(["Payment not received", "Payment not matched to an invoice"]);
    expect(items[1]!.explanation).toContain("$640.00");
  });

  it("explains an amount mismatch as short or over payment", () => {
    const [short] = toBillingItems([ex({ reason: "AmountMismatch", bank: tx("Redwood Analytics LLC", 975, "Bank") })], "Redwood Analytics LLC");
    expect(short!.explanation).toBe("The payment received was $25.00 less than the invoice.");
  });

  it("counts open days from the invoice date, not from when a reconciliation run flagged it", () => {
    const [item] = toBillingItems([ex({ date: "2026-11-20", ageDays: 0 })], "Redwood Analytics LLC", new Date("2026-12-15T18:30:00Z"));
    expect(item!.ageDays).toBe(25);
  });
});

describe("admin overview", () => {
  it("degrades per source: a missing section is null and named in partial", () => {
    const o = buildAdminOverview({ queues: { events: { visible: 4, inFlight: 2, delayed: 1 }, deadLetter: { visible: 3, inFlight: 0, delayed: 0 } }, late: [] }, NOW, ["finance"]);
    expect(o.operations).toMatchObject({ queueBacklog: 5, inFlight: 2, deadLetters: 3 });
    expect(o.finance).toBeNull();
    expect(o.partial).toEqual(["finance"]);
  });

  it("totals amounts per currency and ages exceptions from their invoice date", () => {
    const now = new Date("2026-12-15T09:00:00Z");
    const ex = (amount: number, currency: string, date: string): LedgerException => ({
      id: "33333333-3333-4333-8333-333333333333", reason: "MissingInBank", status: "Open", amount, currency, date,
      summary: "", createdAt: "2026-12-15T08:00:00Z", ageDays: 0, ledger: null, bank: null,
    });
    const ledger = { latestRun: null, openExceptions: 4, openExceptionAmount: 0, openByReason: { MissingInBank: 4 }, aging: [], matchRateTrend: [], resolvedLast7Days: 0 };
    const o = buildAdminOverview(
      { ledger, exceptions: [ex(100, "USD", "2026-12-14"), ex(-50, "USD", "2026-11-20"), ex(80, "GBP", "2026-09-01"), ex(10, "USD", "2026-10-30")] },
      now,
      ["operations"],
    );
    expect(o.finance!.openAmounts).toEqual([
      { currency: "USD", amount: 160, count: 3 },
      { currency: "GBP", amount: 80, count: 1 },
    ]);
    expect(o.finance!.aging.map((a) => a.count)).toEqual([1, 1, 1, 1]);
  });
});
