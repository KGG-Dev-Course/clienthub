import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { shipmentDetail } from "@clienthub/contracts";
import { LateFlag, StatusBadge } from "@/components/ui";
import { bff, BffError } from "@/lib/bff";
import { formatDate, formatDateTime } from "@/lib/format";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Shipment" };

export default async function ShipmentPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireSession();
  const { id } = await params;
  const detail = await bff(user, `/shipments/${encodeURIComponent(id)}`, shipmentDetail).catch((e) => {
    if (e instanceof BffError && e.status === 404) notFound();
    throw e;
  });
  const s = detail.shipment;

  return (
    <>
      <div className="page-head">
        <div>
          <p><Link href="/shipments">← Shipments</Link></p>
          <h1 className="num">{s.trackingNumber}</h1>
          <p className="muted">{s.route}</p>
        </div>
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          {s.late && <LateFlag />}
          <StatusBadge status={s.status} label={s.statusLabel} />
        </div>
      </div>
      <div className="grid grid-2">
        <section className="card" aria-labelledby="details">
          <h2 id="details" className="card-head">Details</h2>
          <dl className="facts">
            <dt>Reference</dt><dd>{s.reference ?? "—"}</dd>
            <dt>Carrier</dt><dd>{s.carrier}</dd>
            <dt>Service</dt><dd>{s.serviceLevel}</dd>
            <dt>Promised by</dt><dd>{formatDate(s.promisedBy)}</dd>
            <dt>Booked</dt><dd>{formatDateTime(s.createdAt)}</dd>
            {user.role === "admin" && (<><dt>Customer</dt><dd>{s.customerId}</dd></>)}
          </dl>
        </section>
        <section className="card" aria-labelledby="timeline">
          <h2 id="timeline" className="card-head">Tracking history</h2>
          {detail.timeline.length === 0 ? (
            <p className="muted">No scans yet. The carrier has not picked this shipment up.</p>
          ) : (
            <ol className="timeline">
              {detail.timeline.map((e) => (
                <li key={e.id}>
                  <span className="dot" aria-hidden="true" />
                  <div>
                    <strong>{e.label}</strong>
                    <span className="sub muted" style={{ display: "block" }}>
                      {formatDateTime(e.at)}
                      {e.location ? ` · ${e.location}` : ""}
                    </span>
                    {e.note && <span className="sub">{e.note}</span>}
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </>
  );
}
