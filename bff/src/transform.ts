import {
  BILLING_ISSUE_LABELS,
  CLOSED_STATUSES,
  EVENT_LABELS,
  EXCEPTION_REASON_LABELS,
  STATUS_LABELS,
  shipmentStatus,
  type AdminOverview,
  type BillingItem,
  type CustomerDashboard,
  type LedgerDashboard,
  type LedgerException,
  type ShipPulseEvent,
  type ShipPulseShipment,
  type ShipmentRow,
} from "@clienthub/contracts";
import type { QueueCounts } from "./upstream/types.js";

/** Pure functions from upstream shapes to portal shapes. No I/O, so every rule here is unit-tested. */

export function isLate(s: Pick<ShipPulseShipment, "status" | "promisedBy">, today: string): boolean {
  return !CLOSED_STATUSES.includes(s.status) && s.promisedBy < today;
}

export function toShipmentRow(s: ShipPulseShipment, today: string): ShipmentRow {
  return {
    id: s.id,
    trackingNumber: s.trackingNumber,
    customerId: s.customerId,
    reference: s.reference,
    route: `${s.origin} → ${s.destination}`,
    origin: s.origin,
    destination: s.destination,
    carrier: s.carrier,
    serviceLevel: s.serviceLevel.charAt(0) + s.serviceLevel.slice(1).toLowerCase(),
    status: s.status,
    statusLabel: STATUS_LABELS[s.status],
    promisedBy: s.promisedBy,
    late: isLate(s, today),
    lastEventAt: s.lastEventAt,
    createdAt: s.createdAt,
  };
}

export function toTimeline(events: ShipPulseEvent[]) {
  return [...events]
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
    .map((e) => ({ id: e.eventId, type: e.type, label: EVENT_LABELS[e.type] ?? titleCase(e.type), location: e.location, at: e.occurredAt, note: e.note }));
}

export type ShipmentFilters = { status?: ShipmentRow["status"]; q?: string; late?: boolean };

export function filterRows(rows: ShipmentRow[], f: ShipmentFilters): ShipmentRow[] {
  const q = f.q?.trim().toLowerCase();
  return rows.filter(
    (r) =>
      (!f.status || r.status === f.status) &&
      (!f.late || r.late) &&
      (!q || [r.trackingNumber, r.reference ?? "", r.origin, r.destination, r.carrier].some((v) => v.toLowerCase().includes(q))),
  );
}

/**
 * Dashboard over the customer's most recent shipments (ShipPulse returns them newest first).
 * On-time rate: of shipments delivered in the last 30 days, how many arrived by their promised date
 * (for a delivered shipment, lastEventAt is the delivery scan).
 */
export function buildCustomerDashboard(
  shipments: ShipPulseShipment[],
  openBillingIssues: number | null,
  now: Date,
  partial: string[],
): CustomerDashboard {
  const today = now.toISOString().slice(0, 10);
  const since30 = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const rows = shipments.map((s) => toShipmentRow(s, today));

  const recentDeliveries = shipments.filter((s) => s.status === "DELIVERED" && (s.lastEventAt ?? "") >= since30);
  const onTime = recentDeliveries.filter((s) => (s.lastEventAt ?? "").slice(0, 10) <= s.promisedBy).length;

  const counts = new Map(shipmentStatus.options.map((st) => [st, 0]));
  for (const s of shipments) counts.set(s.status, (counts.get(s.status) ?? 0) + 1);

  // Last 8 ISO weeks (Monday start), oldest first, delivered on time vs late.
  const weeks: CustomerDashboard["deliveriesByWeek"] = [];
  const thisMonday = mondayOf(now);
  for (let i = 7; i >= 0; i--) {
    weeks.push({ weekStart: new Date(thisMonday.getTime() - i * 7 * 86_400_000).toISOString().slice(0, 10), delivered: 0, late: 0 });
  }
  for (const s of shipments) {
    if (s.status !== "DELIVERED") continue;
    const at = s.lastEventAt;
    if (!at) continue;
    const week = mondayOf(new Date(at)).toISOString().slice(0, 10);
    const bucket = weeks.find((w) => w.weekStart === week);
    if (!bucket) continue;
    if (at.slice(0, 10) > s.promisedBy) bucket.late++;
    else bucket.delivered++;
  }

  const attention = rows
    .filter((r) => r.late || r.status === "DELIVERY_FAILED")
    .sort((a, b) => a.promisedBy.localeCompare(b.promisedBy))
    .slice(0, 8);

  return {
    generatedAt: now.toISOString(),
    sampleSize: shipments.length,
    kpis: {
      active: rows.filter((r) => !CLOSED_STATUSES.includes(r.status)).length,
      late: rows.filter((r) => r.late).length,
      deliveredLast30Days: recentDeliveries.length,
      onTimeRate: recentDeliveries.length ? onTime / recentDeliveries.length : null,
      openBillingIssues,
    },
    byStatus: shipmentStatus.options
      .map((status) => ({ status, label: STATUS_LABELS[status], count: counts.get(status) ?? 0 }))
      .filter((b) => b.count > 0),
    deliveriesByWeek: weeks,
    attention,
    partial,
  };
}

/**
 * LedgerSync exceptions that involve this customer, in customer language. "Open for" counts from the
 * invoice or payment date, which is what the customer recognises; LedgerSync's own ageDays counts from
 * when a reconciliation run first flagged the item, which resets whenever the run is repeated.
 */
export function toBillingItems(exceptions: LedgerException[], company: string, now: Date = new Date()): BillingItem[] {
  const mine = (e: LedgerException) => e.ledger?.counterparty === company || e.bank?.counterparty === company;
  return exceptions
    .filter(mine)
    .map((e) => {
      const ref = e.ledger?.reference ?? e.bank?.reference ?? "—";
      return {
        id: e.id,
        reference: ref,
        date: e.date,
        amount: e.ledger?.amount ?? e.amount,
        currency: e.currency,
        issue: e.reason,
        issueLabel: BILLING_ISSUE_LABELS[e.reason],
        explanation: explain(e),
        ageDays: daysSince(e.date, now),
      };
    })
    .sort((a, b) => b.ageDays - a.ageDays || Math.abs(b.amount) - Math.abs(a.amount));
}

function explain(e: LedgerException): string {
  const money = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: e.currency }).format(n);
  switch (e.reason) {
    case "MissingInBank":
      return `We have not yet received payment for ${e.ledger?.reference ?? "this invoice"}.`;
    case "MissingInLedger":
      return `We received ${money(e.bank?.amount ?? e.amount)} but could not match it to an invoice. Please send the remittance details.`;
    case "AmountMismatch": {
      const diff = (e.ledger?.amount ?? 0) - (e.bank?.amount ?? 0);
      return `The payment received was ${money(Math.abs(diff))} ${diff > 0 ? "less" : "more"} than the invoice.`;
    }
    case "PossibleDuplicate":
      return "This payment looks like a duplicate of an earlier one. We are checking before refunding.";
  }
}

/** Whole days from an ISO date (yyyy-mm-dd) to today, in UTC. */
export function daysSince(date: string, now: Date): number {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.max(0, Math.round((today - Date.parse(`${date.slice(0, 10)}T00:00:00Z`)) / 86_400_000));
}

const AGE_BUCKETS = [
  ["Under 1 week", 0, 7],
  ["1–4 weeks", 8, 30],
  ["1–2 months", 31, 60],
  ["Over 2 months", 61, Infinity],
] as const;

/**
 * The admin overview: queue health and late shipments from ShipPulse, and payment exceptions from
 * LedgerSync. Aging and amounts are computed here from the open exceptions themselves, aged from the
 * invoice or payment date and totalled per currency, so they agree with what customers see on Billing.
 */
export function buildAdminOverview(
  input: {
    queues?: { events: QueueCounts; deadLetter: QueueCounts };
    late?: ShipPulseShipment[];
    ledger?: LedgerDashboard;
    exceptions?: LedgerException[];
  },
  now: Date,
  partial: string[],
): AdminOverview {
  const exceptions = input.exceptions ?? [];
  const amounts = new Map<string, { amount: number; count: number }>();
  for (const e of exceptions) {
    const t = amounts.get(e.currency) ?? { amount: 0, count: 0 };
    amounts.set(e.currency, { amount: t.amount + Math.abs(e.amount), count: t.count + 1 });
  }
  const today = now.toISOString().slice(0, 10);
  return {
    generatedAt: now.toISOString(),
    operations:
      input.queues && input.late
        ? {
            queueBacklog: input.queues.events.visible + input.queues.events.delayed,
            inFlight: input.queues.events.inFlight,
            deadLetters: input.queues.deadLetter.visible,
            late: input.late.map((s) => toShipmentRow(s, today)),
          }
        : null,
    finance: input.ledger && input.exceptions
      ? {
          matchRate: input.ledger.latestRun?.matchRate ?? null,
          openExceptions: input.ledger.openExceptions,
          openAmounts: [...amounts.entries()]
            .map(([currency, t]) => ({ currency, ...t }))
            .sort((a, b) => b.count - a.count || a.currency.localeCompare(b.currency)),
          resolvedLast7Days: input.ledger.resolvedLast7Days,
          byReason: (Object.keys(EXCEPTION_REASON_LABELS) as Array<keyof typeof EXCEPTION_REASON_LABELS>).map((reason) => ({
            reason,
            label: EXCEPTION_REASON_LABELS[reason],
            count: input.ledger!.openByReason[reason] ?? 0,
          })),
          aging: AGE_BUCKETS.map(([label, lo, hi]) => {
            const inBucket = exceptions.filter((e) => {
              const d = daysSince(e.date, now);
              return d >= lo && d <= hi;
            });
            return { label, count: inBucket.length, amount: inBucket.reduce((s, e) => s + Math.abs(e.amount), 0) };
          }),
          matchRateTrend: input.ledger.matchRateTrend,
        }
      : null,
    partial,
  };
}

function mondayOf(d: Date): Date {
  const day = d.getUTCDay();
  const diff = (day + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diff));
}

function titleCase(s: string) {
  return s.toLowerCase().replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}
