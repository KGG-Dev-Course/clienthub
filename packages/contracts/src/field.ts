import { z } from "zod";
import { shipmentStatus } from "./upstream.js";

/**
 * The FieldGo mobile API (/mobile/v1). Field staff (drivers, couriers) sign in on the phone and get a
 * bearer token from the BFF itself; they never use the web portal.
 */

export const fieldUser = z.object({
  id: z.string(),
  email: z.email(),
  name: z.string(),
  depot: z.string(),
});
export type FieldUser = z.infer<typeof fieldUser>;

export const mobileLoginRequest = z.object({
  email: z.email().max(320),
  password: z.string().min(1).max(200),
});

export const mobileSession = z.object({
  accessToken: z.string(),
  expiresAt: z.string(),
  user: fieldUser,
});
export type MobileSession = z.infer<typeof mobileSession>;

export const taskKind = z.enum(["pickup", "delivery"]);
export type TaskKind = z.infer<typeof taskKind>;

/** What a driver can record. Each maps to a ShipPulse carrier event of the same name. */
export const fieldEventType = z.enum(["PICKED_UP", "DELIVERED", "DELIVERY_ATTEMPT_FAILED"]);
export type FieldEventType = z.infer<typeof fieldEventType>;

export const ALLOWED_EVENTS: Record<TaskKind, readonly FieldEventType[]> = {
  pickup: ["PICKED_UP"],
  delivery: ["DELIVERED", "DELIVERY_ATTEMPT_FAILED"],
};

export const fieldTask = z.object({
  id: z.string(),
  kind: taskKind,
  sequence: z.number().int(),
  shipmentId: z.uuid(),
  trackingNumber: z.string(),
  reference: z.string().nullable(),
  customerName: z.string(),
  /** Where the driver goes: the origin for a pickup, the destination for a delivery. */
  place: z.string(),
  otherEnd: z.string(),
  serviceLevel: z.string(),
  weightKg: z.number(),
  promisedBy: z.string(),
  shipmentStatus,
  /**
   * open: still to do. done: the shipment has moved past this task. attempted: this driver recorded a
   * failed delivery attempt and the shipment is waiting for the next one. cancelled: nothing to do.
   */
  state: z.enum(["open", "done", "attempted", "cancelled"]),
  /** The last update this driver sent for the stop, as the BFF accepted it. */
  recorded: z.object({ type: fieldEventType, acceptedAt: z.string() }).nullable(),
  assignedAt: z.string(),
});
export type FieldTask = z.infer<typeof fieldTask>;

export const fieldTaskList = z.object({
  tasks: z.array(fieldTask),
  serverTime: z.string(),
});
export type FieldTaskList = z.infer<typeof fieldTaskList>;

/**
 * A status the driver recorded, possibly hours ago while offline. clientId is generated on the phone and
 * makes the call idempotent: replays return the first answer, and it becomes the ShipPulse eventId.
 */
export const fieldEventRequest = z.object({
  clientId: z.uuid(),
  type: fieldEventType,
  occurredAt: z.iso.datetime({ offset: true }),
  note: z.string().max(200).optional(),
});
export type FieldEventRequest = z.infer<typeof fieldEventRequest>;

export const fieldEventResult = z.object({
  clientId: z.uuid(),
  taskId: z.string(),
  type: fieldEventType,
  acceptedAt: z.string(),
});
export type FieldEventResult = z.infer<typeof fieldEventResult>;

/** A photographed document after IntakeFlow has read and routed it. */
export const fieldDocument = z.object({
  clientId: z.uuid(),
  taskId: z.string().nullable(),
  ticketId: z.string(),
  status: z.enum(["routed", "needs_review", "rejected"]),
  requestType: z.string(),
  summary: z.string(),
  amount: z.number().nullable(),
  currency: z.string().nullable(),
  vendor: z.string().nullable(),
  team: z.string().nullable(),
  issues: z.array(z.string()),
  submittedAt: z.string(),
});
export type FieldDocument = z.infer<typeof fieldDocument>;

export const pushTokenRequest = z.object({
  token: z.string().min(10).max(200),
  platform: z.enum(["android", "ios"]),
});

/** Error codes the app acts on (the body is RFC 9457 problem details with a `code`). */
export const FIELD_ERROR_CODES = ["shipment_cancelled", "wrong_event_for_task", "not_your_task", "unreadable_photo"] as const;
