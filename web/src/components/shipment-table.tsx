import Link from "next/link";
import type { ShipmentRow } from "@clienthub/contracts";
import { formatDate, formatDateTime } from "@/lib/format";
import { LateFlag, StatusBadge } from "./ui";

export function ShipmentTable({ rows, compact = false, showCustomer = false }: { rows: ShipmentRow[]; compact?: boolean; showCustomer?: boolean }) {
  return (
    <div className="table-wrap" role="region" aria-label="Shipments" tabIndex={0}>
      <table className="stack-sm">
        <thead>
          <tr>
            <th scope="col">Tracking number</th>
            {showCustomer && <th scope="col">Customer</th>}
            <th scope="col">Route</th>
            <th scope="col">Status</th>
            <th scope="col">Promised by</th>
            {!compact && <th scope="col">Last update</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.id}>
              <td className="c-key">
                <Link className="row-link num" href={`/shipments/${s.id}`}>{s.trackingNumber}</Link>
                {s.reference && <span className="sub">{s.reference}</span>}
              </td>
              {showCustomer && <td data-label="Customer">{s.customerId}</td>}
              <td>
                {s.route}
                <span className="sub">{s.carrier} · {s.serviceLevel}</span>
              </td>
              <td className="c-aside"><StatusBadge status={s.status} label={s.statusLabel} /></td>
              <td className="num" data-label="Promised by">
                {formatDate(s.promisedBy)}
                {s.late && <span className="sub"><LateFlag /></span>}
              </td>
              {!compact && <td className="muted" data-label="Last update">{s.lastEventAt ? formatDateTime(s.lastEventAt) : "No scans yet"}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
