import type { Metadata } from "next";
import Link from "next/link";
import { customerDashboard } from "@clienthub/contracts";
import { StackedColumns, BarList } from "@/components/charts";
import { ShipmentTable } from "@/components/shipment-table";
import { PartialNotice, StatTile } from "@/components/ui";
import { bff } from "@/lib/bff";
import { formatCount, formatPercent, formatShortDate } from "@/lib/format";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Overview" };

export default async function DashboardPage() {
  const user = await requireSession("customer");
  const d = await bff(user, "/dashboard", customerDashboard);

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Good to see you, {user.name?.split(" ")[0]}</h1>
          <p className="muted">{user.company} · your {formatCount(d.sampleSize)} most recent shipments</p>
        </div>
        <Link className="btn btn-ghost" href="/shipments">All shipments</Link>
      </div>
      <PartialNotice parts={d.partial} />

      <section className="grid grid-tiles" aria-label="Key figures">
        <StatTile label="On-time delivery, last 30 days" value={d.kpis.onTimeRate === null ? "—" : formatPercent(d.kpis.onTimeRate)} note={`${formatCount(d.kpis.deliveredLast30Days)} delivered`} />
        <StatTile label="In progress" value={formatCount(d.kpis.active)} note={<Link href="/shipments?status=IN_TRANSIT">In transit</Link>} />
        <StatTile label="Running late" value={formatCount(d.kpis.late)} note={<Link href="/shipments?late=true">See late shipments</Link>} />
        <StatTile
          label="Open billing items"
          value={d.kpis.openBillingIssues === null ? "—" : formatCount(d.kpis.openBillingIssues)}
          note={d.kpis.openBillingIssues === null ? "Billing is unavailable" : <Link href="/billing">Review billing</Link>}
        />
      </section>

      <section className="grid grid-2">
        <div className="card">
          <div className="card-head">
            <h2>Deliveries per week</h2>
            <span className="muted">Last 8 weeks</span>
          </div>
          <StackedColumns
            label="Deliveries per week"
            series={[
              { name: "On time", color: "var(--series-1)" },
              { name: "Late", color: "var(--series-2)" },
            ]}
            data={d.deliveriesByWeek.map((w) => ({ label: formatShortDate(w.weekStart), values: [w.delivered, w.late] }))}
          />
        </div>
        <div className="card">
          <div className="card-head">
            <h2>Shipments by status</h2>
            <span className="muted">{formatCount(d.sampleSize)} shipments</span>
          </div>
          <BarList label="Shipments" data={d.byStatus.map((b) => ({ label: b.label, value: b.count }))} />
        </div>
      </section>

      <section className="card" aria-labelledby="attention">
        <div className="card-head">
          <h2 id="attention">Needs attention</h2>
          <Link href="/shipments?late=true">View all late</Link>
        </div>
        {d.attention.length === 0 ? <p className="empty">Nothing late or failed. 🎉</p> : <ShipmentTable rows={d.attention} compact />}
      </section>
    </>
  );
}
