import type { ExceptionReason, ShipmentStatus } from "./upstream.js";

export const STATUS_LABELS: Record<ShipmentStatus, string> = {
  CREATED: "Booked",
  PICKED_UP: "Picked up",
  IN_TRANSIT: "In transit",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERY_FAILED: "Delivery attempt failed",
  DELIVERED: "Delivered",
  RETURNED: "Returned to sender",
  CANCELLED: "Cancelled",
};

export const EVENT_LABELS: Record<string, string> = {
  PICKED_UP: "Picked up",
  ARRIVED_AT_HUB: "Arrived at hub",
  DEPARTED_HUB: "Departed hub",
  CUSTOMS_CLEARED: "Cleared customs",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERY_ATTEMPT_FAILED: "Delivery attempt failed",
  DELIVERED: "Delivered",
  RETURNED_TO_SENDER: "Returned to sender",
};

/** Customer-facing wording: the customer sees their invoice or payment, not the reconciliation jargon. */
export const BILLING_ISSUE_LABELS: Record<ExceptionReason, string> = {
  MissingInBank: "Payment not received",
  MissingInLedger: "Payment not matched to an invoice",
  AmountMismatch: "Amount differs from invoice",
  PossibleDuplicate: "Possible duplicate payment",
};

/** Finance-team wording for the admin view. */
export const EXCEPTION_REASON_LABELS: Record<ExceptionReason, string> = {
  MissingInBank: "Missing in bank",
  MissingInLedger: "Missing in ledger",
  AmountMismatch: "Amount mismatch",
  PossibleDuplicate: "Possible duplicate",
};
