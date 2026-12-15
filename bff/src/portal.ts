import type { AdminOverview, BillingItem, CustomerDashboard, ShipmentDetail, ShipmentList, ShipPulseShipment, StatusUpdate } from "@clienthub/contracts";
import { STATUS_LABELS } from "@clienthub/contracts";
import type { Principal } from "./auth.js";
import { HttpError } from "./errors.js";
import { buildAdminOverview, buildCustomerDashboard, filterRows, toBillingItems, toShipmentRow, toTimeline, type ShipmentFilters } from "./transform.js";
import type { Upstreams } from "./upstream/types.js";

/** How many of a customer's most recent shipments the dashboard and table cover. */
export const WINDOW = 1000;
const PAGE = 200;
const TTL_MS = 30_000;

type Listener = (update: StatusUpdate & { customerId: string }) => void;

/**
 * Aggregation over the upstreams: what each portal page needs in one call, scoped to the signed-in tenant.
 * Recent shipments are cached per customer for 30 s and evicted as soon as ShipPulse reports a status
 * change for that customer, so the cache never shows a status older than the live feed.
 */
export class Portal {
  readonly #up: Upstreams;
  readonly #now: () => Date;
  readonly #cache = new Map<string, { at: number; value: Promise<ShipPulseShipment[]> }>();
  readonly #listeners = new Set<Listener>();
  readonly #abort = new AbortController();

  constructor(upstreams: Upstreams, now: () => Date = () => new Date()) {
    this.#up = upstreams;
    this.#now = now;
    upstreams.shipPulse.subscribe((change) => {
      this.#cache.delete(change.customerId);
      const update = { shipmentId: change.shipmentId, trackingNumber: change.trackingNumber, status: change.status, statusLabel: STATUS_LABELS[change.status], at: change.at, customerId: change.customerId };
      for (const l of this.#listeners) l(update);
    }, this.#abort.signal);
  }

  close() {
    this.#abort.abort();
  }

  onStatusChange(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** The customer's most recent shipments (newest first), fetched page by page, cached, de-duplicated in flight. */
  recentShipments(customerId: string): Promise<ShipPulseShipment[]> {
    const hit = this.#cache.get(customerId);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
    const value = (async () => {
      const out: ShipPulseShipment[] = [];
      let cursor: string | undefined;
      do {
        const page = await this.#up.shipPulse.listShipments(customerId, { limit: PAGE, ...(cursor ? { cursor } : {}) });
        out.push(...page.items);
        cursor = page.nextCursor ?? undefined;
      } while (cursor && out.length < WINDOW);
      return out.slice(0, WINDOW);
    })();
    this.#cache.set(customerId, { at: Date.now(), value });
    value.catch(() => this.#cache.delete(customerId));
    return value;
  }

  async dashboard(p: Principal): Promise<CustomerDashboard> {
    const customerId = tenantOf(p);
    const [shipments, billing] = await Promise.allSettled([this.recentShipments(customerId), this.billing(p)]);
    if (shipments.status === "rejected") throw shipments.reason;
    const partial = billing.status === "rejected" ? ["billing"] : [];
    return buildCustomerDashboard(shipments.value, billing.status === "fulfilled" ? billing.value.length : null, this.#now(), partial);
  }

  async shipments(p: Principal, filters: ShipmentFilters & { customerId?: string; page: number; pageSize: number }): Promise<ShipmentList> {
    const customerId = p.role === "admin" ? filters.customerId : tenantOf(p);
    if (!customerId) throw new HttpError(400, "customerId is required for admins");
    if (p.role === "customer" && filters.customerId && filters.customerId !== customerId) throw new HttpError(403, "Not your account");
    const today = this.#now().toISOString().slice(0, 10);
    const rows = filterRows((await this.recentShipments(customerId)).map((s) => toShipmentRow(s, today)), filters);
    const start = (filters.page - 1) * filters.pageSize;
    return { items: rows.slice(start, start + filters.pageSize), total: rows.length, page: filters.page, pageSize: filters.pageSize, window: WINDOW };
  }

  async shipment(p: Principal, id: string): Promise<ShipmentDetail> {
    const [shipment, events] = await Promise.all([this.#up.shipPulse.getShipment(id), this.#up.shipPulse.events(id)]);
    // Another tenant's shipment is reported as missing, not forbidden: existence is not disclosed.
    if (p.role === "customer" && shipment.customerId !== p.customerId) throw new HttpError(404, "Not found");
    return { shipment: toShipmentRow(shipment, this.#now().toISOString().slice(0, 10)), timeline: toTimeline(events) };
  }

  async billing(p: Principal): Promise<BillingItem[]> {
    if (p.role !== "customer" || !p.company) throw new HttpError(403, "Billing is shown to customer accounts");
    return toBillingItems(await this.#up.ledgerSync.openExceptions(2000), p.company, this.#now());
  }

  async adminOverview(): Promise<AdminOverview> {
    const [queues, late, ledger, exceptions] = await Promise.allSettled([
      this.#up.shipPulse.queues(),
      this.#up.shipPulse.late(25),
      this.#up.ledgerSync.dashboard(),
      this.#up.ledgerSync.openExceptions(5000),
    ]);
    const partial = [
      ...(queues.status === "rejected" || late.status === "rejected" ? ["operations"] : []),
      ...(ledger.status === "rejected" || exceptions.status === "rejected" ? ["finance"] : []),
    ];
    return buildAdminOverview(
      {
        ...(queues.status === "fulfilled" ? { queues: queues.value } : {}),
        ...(late.status === "fulfilled" ? { late: late.value } : {}),
        ...(ledger.status === "fulfilled" ? { ledger: ledger.value } : {}),
        ...(exceptions.status === "fulfilled" ? { exceptions: exceptions.value } : {}),
      },
      this.#now(),
      partial,
    );
  }
}

function tenantOf(p: Principal): string {
  if (p.role !== "customer" || !p.customerId) throw new HttpError(403, "This page is for customer accounts");
  return p.customerId;
}
