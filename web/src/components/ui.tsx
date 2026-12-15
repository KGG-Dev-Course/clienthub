import type { ShipmentStatus } from "@clienthub/contracts";
import { AlertIcon } from "./icons";

const TONE: Record<ShipmentStatus, "neutral" | "active" | "good" | "critical" | "warning"> = {
  CREATED: "neutral",
  PICKED_UP: "active",
  IN_TRANSIT: "active",
  OUT_FOR_DELIVERY: "active",
  DELIVERY_FAILED: "critical",
  DELIVERED: "good",
  RETURNED: "warning",
  CANCELLED: "neutral",
};

/** Status is always a word; the dot is a second cue, never the only one. */
export function StatusBadge({ status, label }: { status: ShipmentStatus; label: string }) {
  return (
    <span className="badge" data-tone={TONE[status]}>
      <span className="badge-dot" aria-hidden="true" />
      {label}
    </span>
  );
}

export function LateFlag() {
  return (
    <span className="late">
      <AlertIcon /> Late
    </span>
  );
}

export function StatTile({ label, value, note }: { label: string; value: React.ReactNode; note?: React.ReactNode }) {
  return (
    <div className="card tile">
      <span className="tile-label">{label}</span>
      <span className="tile-value">{value}</span>
      {note && <span className="tile-note">{note}</span>}
    </div>
  );
}

export function PartialNotice({ parts }: { parts: string[] }) {
  if (parts.length === 0) return null;
  return (
    <p className="notice" role="status">
      <AlertIcon /> Some information is temporarily unavailable ({parts.join(", ")}). The rest of the page is up to date.
    </p>
  );
}
