/**
 * Schemas for what the BFF returns to the portal. These are the portal's own shapes: flatter than the
 * upstream ones, with presentation-ready fields (late flags, labels, totals) computed once on the server.
 */
import { z } from "zod";
import { exceptionReason, shipmentStatus } from "./upstream.js";

export const role = z.enum(["customer", "admin"]);
export type Role = z.infer<typeof role>;

export const portalUser = z.object({
  id: z.string(),
  email: z.email(),
  name: z.string(),
  role,
  company: z.string().nullable(),
  /** ShipPulse customer id; null for admins. */
  customerId: z.string().nullable(),
});
export type PortalUser = z.infer<typeof portalUser>;

export const loginRequest = z.object({
  email: z.email().max(200),
  password: z.string().min(1).max(200),
});

export const shipmentRow = z.object({
  id: z.uuid(),
  trackingNumber: z.string(),
  customerId: z.string(),
  reference: z.string().nullable(),
  route: z.string(),
  origin: z.string(),
  destination: z.string(),
  carrier: z.string(),
  serviceLevel: z.string(),
  status: shipmentStatus,
  statusLabel: z.string(),
  promisedBy: z.string(),
  late: z.boolean(),
  lastEventAt: z.string().nullable(),
  createdAt: z.string(),
});
export type ShipmentRow = z.infer<typeof shipmentRow>;

export const shipmentList = z.object({
  items: z.array(shipmentRow),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
  /** How many of the customer's most recent shipments the list covers. */
  window: z.number().int(),
});
export type ShipmentList = z.infer<typeof shipmentList>;

export const timelineEntry = z.object({
  id: z.string(),
  type: z.string(),
  label: z.string(),
  location: z.string().nullable(),
  at: z.string(),
  note: z.string().nullable(),
});

export const shipmentDetail = z.object({
  shipment: shipmentRow,
  timeline: z.array(timelineEntry),
});
export type ShipmentDetail = z.infer<typeof shipmentDetail>;

export const billingItem = z.object({
  id: z.uuid(),
  reference: z.string(),
  date: z.string(),
  amount: z.number(),
  currency: z.string(),
  issue: exceptionReason,
  issueLabel: z.string(),
  explanation: z.string(),
  ageDays: z.number(),
});
export type BillingItem = z.infer<typeof billingItem>;

export const customerDashboard = z.object({
  generatedAt: z.string(),
  sampleSize: z.number().int(),
  kpis: z.object({
    active: z.number().int(),
    late: z.number().int(),
    deliveredLast30Days: z.number().int(),
    onTimeRate: z.number().min(0).max(1).nullable(),
    /** Null when the billing service is unavailable (see `partial`). */
    openBillingIssues: z.number().int().nullable(),
  }),
  byStatus: z.array(z.object({ status: shipmentStatus, label: z.string(), count: z.number().int() })),
  deliveriesByWeek: z.array(z.object({ weekStart: z.string(), delivered: z.number().int(), late: z.number().int() })),
  attention: z.array(shipmentRow),
  partial: z.array(z.string()),
});
export type CustomerDashboard = z.infer<typeof customerDashboard>;

export const adminOverview = z.object({
  generatedAt: z.string(),
  operations: z
    .object({
      queueBacklog: z.number().int(),
      inFlight: z.number().int(),
      deadLetters: z.number().int(),
      late: z.array(shipmentRow),
    })
    .nullable(),
  finance: z
    .object({
      matchRate: z.number().nullable(),
      openExceptions: z.number().int(),
      /** One total per currency, most common first. Amounts in different currencies are never added. */
      openAmounts: z.array(z.object({ currency: z.string(), amount: z.number(), count: z.number().int() })),
      resolvedLast7Days: z.number().int(),
      byReason: z.array(z.object({ reason: exceptionReason, label: z.string(), count: z.number().int() })),
      aging: z.array(z.object({ label: z.string(), count: z.number().int(), amount: z.number() })),
      matchRateTrend: z.array(z.object({ at: z.string(), matchRate: z.number() })),
    })
    .nullable(),
  partial: z.array(z.string()),
});
export type AdminOverview = z.infer<typeof adminOverview>;

export const savedViewFilters = z.object({
  status: shipmentStatus.optional(),
  q: z.string().max(100).optional(),
  late: z.boolean().optional(),
});
export const savedView = z.object({
  id: z.number().int(),
  name: z.string().min(1).max(60),
  filters: savedViewFilters,
  createdAt: z.string(),
});
export type SavedView = z.infer<typeof savedView>;
export const createSavedView = savedView.pick({ name: true, filters: true });

/** Pushed to the browser over SSE when one of the customer's shipments changes status. */
export const statusUpdate = z.object({
  shipmentId: z.uuid(),
  trackingNumber: z.string(),
  status: shipmentStatus,
  statusLabel: z.string(),
  at: z.string(),
});
export type StatusUpdate = z.infer<typeof statusUpdate>;
