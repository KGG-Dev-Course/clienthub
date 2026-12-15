/**
 * Schemas for the upstream services the BFF aggregates. Every upstream response is parsed with these
 * before use, so a changed or broken upstream fails loudly at the boundary (502 with the field that broke)
 * instead of rendering `undefined` in the portal.
 */
import { z } from "zod";

const isoInstant = z.iso.datetime({ offset: true });
const isoDate = z.iso.date();

// ------------------------------------------------------------------ ShipPulse

export const shipmentStatus = z.enum([
  "CREATED",
  "PICKED_UP",
  "IN_TRANSIT",
  "OUT_FOR_DELIVERY",
  "DELIVERY_FAILED",
  "DELIVERED",
  "RETURNED",
  "CANCELLED",
]);
export type ShipmentStatus = z.infer<typeof shipmentStatus>;

export const CLOSED_STATUSES: readonly ShipmentStatus[] = ["DELIVERED", "RETURNED", "CANCELLED"];

export const shipPulseShipment = z.object({
  id: z.uuid(),
  trackingNumber: z.string().regex(/^SP\d{10}$/),
  customerId: z.string(),
  reference: z.string().nullable(),
  origin: z.string(),
  destination: z.string(),
  carrier: z.string(),
  serviceLevel: z.enum(["STANDARD", "EXPRESS", "OVERNIGHT"]),
  weightKg: z.number().positive(),
  status: shipmentStatus,
  promisedBy: isoDate,
  lastEventAt: isoInstant.nullable(),
  createdAt: isoInstant,
  updatedAt: isoInstant,
});
export type ShipPulseShipment = z.infer<typeof shipPulseShipment>;

export const shipPulsePage = z.object({
  items: z.array(shipPulseShipment),
  nextCursor: z.string().nullable(),
});

export const shipPulseEvent = z.object({
  eventId: z.string(),
  type: z.string(),
  location: z.string().nullable(),
  occurredAt: isoInstant,
  receivedAt: isoInstant,
  note: z.string().nullable(),
});
export type ShipPulseEvent = z.infer<typeof shipPulseEvent>;

const queueCounts = z.object({ visible: z.number(), inFlight: z.number(), delayed: z.number() });
export const shipPulseQueues = z.object({ events: queueCounts, deadLetter: queueCounts });

export const shipPulseStatusChange = z.object({
  shipmentId: z.uuid(),
  trackingNumber: z.string(),
  customerId: z.string(),
  status: shipmentStatus,
  at: isoInstant,
});
export type ShipPulseStatusChange = z.infer<typeof shipPulseStatusChange>;

// ------------------------------------------------------------------ LedgerSync

export const exceptionReason = z.enum(["MissingInBank", "MissingInLedger", "AmountMismatch", "PossibleDuplicate"]);
export type ExceptionReason = z.infer<typeof exceptionReason>;

const ledgerTransaction = z.object({
  id: z.uuid(),
  source: z.enum(["Ledger", "Bank"]),
  date: isoDate,
  reference: z.string(),
  amount: z.number(),
  currency: z.string().length(3),
  counterparty: z.string(),
  description: z.string(),
});

export const ledgerException = z.object({
  id: z.uuid(),
  reason: exceptionReason,
  status: z.enum(["Open", "Approved", "Rejected"]),
  amount: z.number(),
  currency: z.string().length(3),
  date: isoDate,
  summary: z.string(),
  createdAt: isoInstant,
  ageDays: z.number().int().nonnegative(),
  ledger: ledgerTransaction.nullable(),
  bank: ledgerTransaction.nullable(),
});
export type LedgerException = z.infer<typeof ledgerException>;

export const ledgerExceptionPage = z.object({
  items: z.array(ledgerException),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});

export const ledgerDashboard = z.object({
  latestRun: z
    .object({
      id: z.uuid(),
      startedAt: isoInstant,
      ledgerCount: z.number().int(),
      bankCount: z.number().int(),
      matchedPairs: z.number().int(),
      exceptionCount: z.number().int(),
      matchRate: z.number().min(0).max(1),
    })
    .nullable(),
  openExceptions: z.number().int(),
  openExceptionAmount: z.number(),
  openByReason: z.partialRecord(exceptionReason, z.number().int()),
  aging: z.array(z.object({ label: z.string(), count: z.number().int(), amount: z.number() })),
  matchRateTrend: z.array(z.object({ at: isoInstant, matchRate: z.number() })),
  resolvedLast7Days: z.number().int(),
});
export type LedgerDashboard = z.infer<typeof ledgerDashboard>;

// ---- IntakeFlow (only the ticket fields the portal reads) -------------------------------------------
export const intakeTicket = z.object({
  ticket_id: z.string(),
  status: z.enum(["routed", "needs_review", "rejected"]),
  channel: z.string(),
  extraction: z.object({
    request_type: z.string(),
    summary: z.string(),
    amount: z.number().nullable(),
    currency: z.string().nullable(),
    vendor: z.string().nullable(),
  }),
  issues: z.array(z.object({ code: z.string(), message: z.string(), blocking: z.boolean() })),
  routing: z.object({ team: z.string() }),
  created_at: z.string(),
});
export type IntakeTicket = z.infer<typeof intakeTicket>;
