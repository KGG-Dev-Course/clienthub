import type {
  IntakeTicket,
  LedgerDashboard,
  LedgerException,
  ShipPulseEvent,
  ShipPulseShipment,
  ShipPulseStatusChange,
  ShipmentStatus,
} from "@clienthub/contracts";

export interface ShipPulseApi {
  /** One keyset page of a customer's shipments, newest first. */
  listShipments(customerId: string, opts: { status?: ShipmentStatus; cursor?: string; limit: number }): Promise<{ items: ShipPulseShipment[]; nextCursor: string | null }>;
  getShipment(id: string): Promise<ShipPulseShipment>;
  events(id: string): Promise<ShipPulseEvent[]>;
  late(limit: number): Promise<ShipPulseShipment[]>;
  queues(): Promise<{ events: QueueCounts; deadLetter: QueueCounts }>;
  /** Queue carrier events (async on the ShipPulse side: it answers 202 and a worker applies them). */
  postEvents(events: CarrierEventIn[]): Promise<void>;
  /** Status changes for every customer until the signal aborts. Reconnects on its own. */
  subscribe(onChange: (change: ShipPulseStatusChange) => void, signal: AbortSignal): void;
}

export interface LedgerSyncApi {
  openExceptions(max: number): Promise<LedgerException[]>;
  dashboard(): Promise<LedgerDashboard>;
}

export type CarrierEventIn = {
  eventId: string;
  trackingNumber: string;
  type: "PICKED_UP" | "DELIVERED" | "DELIVERY_ATTEMPT_FAILED";
  location: string;
  occurredAt: string;
  note?: string;
};

export interface IntakeFlowApi {
  /** OCR + extraction + routing of a document photo. 415 / 422 come back as HttpError with a code. */
  submitPhoto(photo: { data: Uint8Array; filename: string; contentType: string; sender: string; note?: string }): Promise<IntakeTicket>;
  ticket(id: string): Promise<IntakeTicket>;
}

export type QueueCounts = { visible: number; inFlight: number; delayed: number };

export type Upstreams = { shipPulse: ShipPulseApi; ledgerSync: LedgerSyncApi; intakeFlow: IntakeFlowApi };
