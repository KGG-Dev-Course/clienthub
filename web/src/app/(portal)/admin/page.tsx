import type { Metadata } from "next";
import { adminOverview } from "@clienthub/contracts";
import { BarList, TrendLine } from "@/components/charts";
import { ShipmentTable } from "@/components/shipment-table";
import { PartialNotice, StatTile } from "@/components/ui";
import { bff } from "@/lib/bff";
import { formatCompactMoney, formatCount, formatPercent, formatShortDate } from "@/lib/format";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Operations" };

export default async function AdminPage() {
  const user = await requireSession("admin");
  const o = await bff(user, "/admin/overview", adminOverview);
  const ops = o.operations;
  const fin = o.finance;
  // Several runs on one day would all read "Dec 15" (often the same minute too): number them instead.
  const runDays = new Set(fin?.matchRateTrend.map((t) => t.at.slice(0, 10)));
  const runLabel = (at: string, i: number) => (runDays.size === 1 ? `Run ${i + 1}` : formatShortDate(at));

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Operations</h1>
          <p className="muted">Shipment pipeline (ShipPulse) and payment reconciliation (LedgerSync)</p>
        </div>
      </div>
      <PartialNotice parts={o.partial} />

      <section className="grid grid-tiles" aria-label="Key figures">
        <StatTile label="Match rate, latest run" value={fin?.matchRate == null ? "—" : formatPercent(fin.matchRate)} note={fin ? `${formatCount(fin.resolvedLast7Days)} exceptions resolved this week` : "Finance data unavailable"} />
        <StatTile label="Open payment exceptions" value={fin ? formatCount(fin.openExceptions) : "—"} note={fin ? `${fin.openAmounts.map((a) => formatCompactMoney(a.amount, a.currency)).join(" + ") || "Nothing"} involved` : undefined} />
        <StatTile label="Late shipments" value={ops ? formatCount(ops.late.length) + (ops.late.length === 25 ? "+" : "") : "—"} note="Open and past the promised date" />
        <StatTile label="Event queue" value={ops ? formatCount(ops.queueBacklog) : "—"} note={ops ? `${formatCount(ops.inFlight)} in flight · ${formatCount(ops.deadLetters)} in dead-letter queue` : "Shipment data unavailable"} />
      </section>

      {fin && (
        <section className="grid grid-2">
          <div className="card">
            <div className="card-head">
              <h2>Match rate by run</h2>
              <span className="muted">{fin.matchRateTrend.length} runs</span>
            </div>
            <TrendLine label="Match rate" format="percent" data={fin.matchRateTrend.map((t, i) => ({ label: runLabel(t.at, i), value: t.matchRate }))} />
          </div>
          <div className="card">
            <div className="card-head">
              <h2>Open exceptions by reason</h2>
              <span className="muted">{formatCount(fin.openExceptions)} open</span>
            </div>
            <BarList label="Open exceptions" data={fin.byReason.map((r) => ({ label: r.label, value: r.count }))} />
            <h2 style={{ margin: "18px 0 10px" }}>Open since invoice or payment date</h2>
            <BarList label="Open exceptions" data={fin.aging.map((a) => ({ label: a.label, value: a.count }))} />
          </div>
        </section>
      )}

      {ops && (
        <section className="card" aria-labelledby="late">
          <div className="card-head">
            <h2 id="late">Late shipments, all customers</h2>
            <span className="muted">Oldest promise first</span>
          </div>
          {ops.late.length === 0 ? <p className="empty">No late shipments.</p> : <ShipmentTable rows={ops.late} compact showCustomer />}
        </section>
      )}
    </>
  );
}
