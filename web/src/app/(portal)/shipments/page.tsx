import type { Metadata } from "next";
import Link from "next/link";
import { savedView, shipmentList, shipmentStatus, STATUS_LABELS, type SavedView } from "@clienthub/contracts";
import { z } from "zod";
import { ShipmentTable } from "@/components/shipment-table";
import { bff } from "@/lib/bff";
import { formatCount } from "@/lib/format";
import { requireSession } from "@/lib/session";
import { deleteView, saveView } from "./actions";

export const metadata: Metadata = { title: "Shipments" };

const params = z.object({
  status: shipmentStatus.optional().catch(undefined),
  q: z.string().max(100).optional().catch(undefined),
  late: z.literal("true").optional().catch(undefined),
  page: z.coerce.number().int().min(1).catch(1),
  customerId: z.string().max(40).optional().catch(undefined),
});

function viewHref(filters: SavedView["filters"]) {
  const q = new URLSearchParams();
  if (filters.status) q.set("status", filters.status);
  if (filters.q) q.set("q", filters.q);
  if (filters.late) q.set("late", "true");
  return `/shipments${q.size ? `?${q}` : ""}`;
}

export default async function ShipmentsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireSession();
  const p = params.parse(await searchParams);
  const isAdmin = user.role === "admin";
  const customerId = isAdmin ? (p.customerId ?? "CUST-00001") : undefined;

  const query = new URLSearchParams({ page: String(p.page), pageSize: "25" });
  if (p.status) query.set("status", p.status);
  if (p.q) query.set("q", p.q);
  if (p.late) query.set("late", "true");
  if (customerId) query.set("customerId", customerId);

  const [list, views] = await Promise.all([
    bff(user, `/shipments?${query}`, shipmentList),
    bff(user, "/views", z.array(savedView)),
  ]);
  const pages = Math.max(1, Math.ceil(list.total / list.pageSize));
  const pageHref = (n: number) => {
    const q = new URLSearchParams(query);
    q.delete("pageSize");
    if (!isAdmin) q.delete("customerId");
    q.set("page", String(n));
    return `/shipments?${q}`;
  };
  const filtered = Boolean(p.status || p.q || p.late);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Shipments</h1>
          <p className="muted">
            {formatCount(list.total)} {filtered ? "matching" : ""} shipments{isAdmin ? ` for ${customerId}` : ""}, newest first
          </p>
        </div>
      </div>

      <section className="card" aria-label="Shipment list">
        <form className="filters" method="get" role="search">
          {isAdmin && (
            <div className="field">
              <label htmlFor="customerId">Customer ID</label>
              <input id="customerId" name="customerId" type="text" defaultValue={customerId} pattern="[A-Za-z0-9_-]+" />
            </div>
          )}
          <div className="field">
            <label htmlFor="q">Search</label>
            <input id="q" name="q" type="search" placeholder="Tracking number, PO, city or carrier" defaultValue={p.q} />
          </div>
          <div className="field">
            <label htmlFor="status">Status</label>
            <select id="status" name="status" defaultValue={p.status ?? ""}>
              <option value="">Any status</option>
              {shipmentStatus.options.map((s) => (
                <option key={s} value={s}>{STATUS_LABELS[s]}</option>
              ))}
            </select>
          </div>
          <label className="check">
            <input type="checkbox" name="late" value="true" defaultChecked={!!p.late} /> Late only
          </label>
          <button className="btn" type="submit">Apply</button>
        </form>

        <div className="views">
          <span className="muted">Saved views:</span>
          {views.length === 0 && <span className="muted">none yet</span>}
          {views.map((v) => (
            <span className="chip" key={v.id}>
              <Link href={viewHref(v.filters)}>{v.name}</Link>
              <form action={deleteView}>
                <input type="hidden" name="id" value={v.id} />
                <button type="submit" aria-label={`Delete saved view ${v.name}`}>×</button>
              </form>
            </span>
          ))}
          {filtered && (
            <form className="save-view" action={saveView}>
              {p.status && <input type="hidden" name="status" value={p.status} />}
              {p.q && <input type="hidden" name="q" value={p.q} />}
              {p.late && <input type="hidden" name="late" value="true" />}
              <label className="sr-only" htmlFor="view-name">Name for this view</label>
              <input id="view-name" name="name" type="text" placeholder="Name this view" required maxLength={60} />
              <button className="btn btn-ghost" type="submit">Save view</button>
            </form>
          )}
        </div>

        {list.items.length === 0 ? (
          <p className="empty">
            No shipments match these filters. <Link href="/shipments">Clear filters</Link>
          </p>
        ) : (
          <ShipmentTable rows={list.items} />
        )}

        <div className="pager">
          <span className="muted">
            Page {list.page} of {pages}
          </span>
          <nav aria-label="Pages">
            {list.page > 1 && <Link className="btn btn-ghost" href={pageHref(list.page - 1)} rel="prev">Previous</Link>}
            {list.page < pages && <Link className="btn btn-ghost" href={pageHref(list.page + 1)} rel="next">Next</Link>}
          </nav>
        </div>
      </section>
    </>
  );
}
