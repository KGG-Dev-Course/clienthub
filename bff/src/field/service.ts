import {
  ALLOWED_EVENTS,
  CLOSED_STATUSES,
  type FieldDocument,
  type FieldEventRequest,
  type FieldEventResult,
  type FieldTask,
  type FieldUser,
  type IntakeTicket,
  type ShipPulseShipment,
  type TaskKind,
} from "@clienthub/contracts";
import { HttpError } from "../errors.js";
import type { Upstreams } from "../upstream/types.js";
import type { Notifier } from "./push.js";
import type { Assignment, FieldStore } from "./store.js";

const MAX_FUTURE_MS = 5 * 60_000; // phone clocks drift; more than this is a bad clock or a bad request
const MAX_AGE_MS = 7 * 86_400_000; // a scan queued offline for a week is not trustworthy any more

/** Where a task stands, from the shipment's status. Anything past the task's step counts as done. */
export function taskState(kind: TaskKind, status: ShipPulseShipment["status"], recorded: FieldTask["recorded"] = null): FieldTask["state"] {
  if (status === "CANCELLED") return "cancelled";
  if (kind === "delivery" && status === "DELIVERY_FAILED" && recorded?.type === "DELIVERY_ATTEMPT_FAILED") return "attempted";
  if (kind === "pickup") return status === "CREATED" ? "open" : "done";
  return CLOSED_STATUSES.includes(status) ? "done" : "open";
}

export function toFieldTask(a: Assignment, s: ShipPulseShipment, customerName: string, recorded: FieldTask["recorded"] = null): FieldTask {
  return {
    id: a.id,
    kind: a.kind,
    sequence: a.sequence,
    shipmentId: s.id,
    trackingNumber: s.trackingNumber,
    reference: s.reference,
    customerName,
    place: a.kind === "pickup" ? s.origin : s.destination,
    otherEnd: a.kind === "pickup" ? s.destination : s.origin,
    serviceLevel: s.serviceLevel,
    weightKg: s.weightKg,
    promisedBy: s.promisedBy,
    shipmentStatus: s.status,
    state: taskState(a.kind, s.status, recorded),
    recorded,
    assignedAt: a.assignedAt,
  };
}

export function toFieldDocument(clientId: string, taskId: string | null, t: IntakeTicket): FieldDocument {
  return {
    clientId,
    taskId,
    ticketId: t.ticket_id,
    status: t.status,
    requestType: t.extraction.request_type,
    summary: t.extraction.summary,
    amount: t.extraction.amount,
    currency: t.extraction.currency,
    vendor: t.extraction.vendor,
    team: t.routing.team,
    issues: t.issues.map((i) => i.message),
    submittedAt: t.created_at,
  };
}

export class FieldService {
  /** Concurrent retries of one request share one upstream call, so a photo never makes two tickets. */
  readonly #inFlight = new Map<string, Promise<unknown>>();

  constructor(
    private readonly store: FieldStore,
    private readonly up: Upstreams,
    private readonly opts: {
      customerName: (customerId: string) => string;
      notifier: Notifier;
      now?: () => Date;
      /** Demo mode: stop the simulated carrier from moving shipments a driver now owns. */
      onAssigned?: (shipmentIds: string[]) => void;
    },
  ) {}

  #now() {
    return this.opts.now?.() ?? new Date();
  }

  async tasks(user: FieldUser): Promise<FieldTask[]> {
    const assignments = this.store.assignments(user.id);
    const shipments = await Promise.all(assignments.map((a) => this.up.shipPulse.getShipment(a.shipmentId)));
    const recorded = this.store.lastEvents(user.id);
    return assignments.map((a, i) =>
      toFieldTask(a, shipments[i]!, this.opts.customerName(shipments[i]!.customerId), (recorded.get(a.id) as FieldTask["recorded"]) ?? null),
    );
  }

  #ownedAssignment(user: FieldUser, taskId: string): Assignment {
    const a = this.store.assignment(taskId);
    // Someone else's task and a task that does not exist look the same from the outside.
    if (!a || a.userId !== user.id) throw new HttpError(404, "This stop is not on your route", undefined, "not_your_task");
    return a;
  }

  recordEvent(user: FieldUser, taskId: string, req: FieldEventRequest): Promise<{ result: FieldEventResult; replayed: boolean }> {
    return this.#once(user, req.clientId, async () => {
      const prior = this.store.replay<FieldEventResult>(user.id, req.clientId);
      if (prior) return { result: prior.response, replayed: true };

      const a = this.#ownedAssignment(user, taskId);
      if (!ALLOWED_EVENTS[a.kind].includes(req.type)) {
        throw new HttpError(422, `A ${a.kind} can't be marked ${req.type}`, undefined, "wrong_event_for_task");
      }
      const at = Date.parse(req.occurredAt);
      const now = this.#now().getTime();
      if (at > now + MAX_FUTURE_MS) throw new HttpError(422, "The time on this update is in the future. Check the phone's clock.", undefined, "clock_skew");
      if (at < now - MAX_AGE_MS) throw new HttpError(422, "This update is more than 7 days old", undefined, "too_old");

      const shipment = await this.up.shipPulse.getShipment(a.shipmentId);
      if (shipment.status === "CANCELLED") {
        throw new HttpError(409, "This shipment was cancelled. Nothing to do here.", undefined, "shipment_cancelled");
      }
      await this.up.shipPulse.postEvents([
        {
          // ShipPulse ignores a repeated eventId, so even a replay that slips past this BFF is harmless.
          eventId: `fieldgo-${req.clientId}`,
          trackingNumber: shipment.trackingNumber,
          type: req.type,
          location: a.kind === "pickup" ? shipment.origin : shipment.destination,
          occurredAt: new Date(at).toISOString(),
          ...(req.note ? { note: req.note.slice(0, 200) } : {}),
        },
      ]);
      const result: FieldEventResult = { clientId: req.clientId, taskId: a.id, type: req.type, acceptedAt: this.#now().toISOString() };
      this.store.remember(user.id, req.clientId, "event", a.id, result);
      return { result, replayed: false };
    });
  }

  submitDocument(
    user: FieldUser,
    input: { clientId: string; taskId: string | null; note?: string; photo: { data: Uint8Array; filename: string; contentType: string } },
  ): Promise<{ document: FieldDocument; replayed: boolean }> {
    return this.#once(user, input.clientId, async () => {
      const prior = this.store.replay<FieldDocument>(user.id, input.clientId);
      if (prior) return { document: prior.response, replayed: true };
      if (input.taskId) this.#ownedAssignment(user, input.taskId);

      const ticket = await this.up.intakeFlow.submitPhoto({ ...input.photo, sender: user.email, ...(input.note ? { note: input.note } : {}) });
      const document = toFieldDocument(input.clientId, input.taskId, ticket);
      this.store.remember(user.id, input.clientId, "document", input.taskId, document);
      return { document, replayed: false };
    });
  }

  /** The driver's recent documents with their current status. If IntakeFlow is down, the last known one. */
  async documents(user: FieldUser): Promise<FieldDocument[]> {
    const stored = this.store.documents<FieldDocument>(user.id, 30);
    const fresh = await Promise.allSettled(stored.map((d) => this.up.intakeFlow.ticket(d.ticketId)));
    return stored.map((d, i) => {
      const r = fresh[i]!;
      return r.status === "fulfilled" ? toFieldDocument(d.clientId, d.taskId, r.value) : d;
    });
  }

  /**
   * Adds stops to a driver's route: deliveries already out for delivery (or a failed attempt to retry) and
   * pickups that are booked but not collected, from the given customers. Sends a push notification.
   */
  async dispatch(userId: string, customerIds: string[], counts = { deliveries: 6, pickups: 3 }) {
    const user = this.store.find(userId);
    if (!user) throw new HttpError(404, "No such field user");
    const taken = new Set(this.store.assignments(userId).map((a) => `${a.shipmentId}:${a.kind}`));
    // Skip shipments already on this route while collecting, so a route that holds the first page still gets new stops.
    const take = async (statuses: Array<ShipPulseShipment["status"]>, kind: TaskKind, n: number) => {
      const found: ShipPulseShipment[] = [];
      for (const customerId of customerIds) {
        for (const status of statuses) {
          if (found.length >= n) return found;
          const page = await this.up.shipPulse.listShipments(customerId, { status, limit: 50 });
          found.push(...page.items.filter((s) => !taken.has(`${s.id}:${kind}`)).slice(0, n - found.length));
        }
      }
      return found;
    };
    const deliveries = await take(["OUT_FOR_DELIVERY", "DELIVERY_FAILED"], "delivery", counts.deliveries);
    const pickups = await take(["CREATED"], "pickup", counts.pickups);
    const created = this.store.assign(userId, [
      ...pickups.map((s) => ({ shipmentId: s.id, kind: "pickup" as const })),
      ...deliveries.map((s) => ({ shipmentId: s.id, kind: "delivery" as const })),
    ]);
    if (created.length) {
      this.opts.onAssigned?.(created.map((a) => a.shipmentId));
      await this.#notify(userId, created.length);
    }
    return created;
  }

  async #notify(userId: string, count: number) {
    const tokens = this.store.pushTokens(userId);
    try {
      const { invalidTokens } = await this.opts.notifier.send(tokens, {
        title: count === 1 ? "New stop on your route" : `${count} new stops on your route`,
        body: "Open FieldGo to see them.",
        data: { type: "route_updated" },
      });
      invalidTokens.forEach((t) => this.store.dropPushToken(t));
    } catch (e) {
      console.warn(JSON.stringify({ level: "warn", msg: "push failed", error: (e as Error).message }));
    }
  }

  async #once<T>(user: FieldUser, clientId: string, work: () => Promise<T>): Promise<T> {
    const key = `${user.id}:${clientId}`;
    const running = this.#inFlight.get(key);
    if (running) return running as Promise<T>;
    const p = work().finally(() => this.#inFlight.delete(key));
    this.#inFlight.set(key, p);
    return p;
  }
}
