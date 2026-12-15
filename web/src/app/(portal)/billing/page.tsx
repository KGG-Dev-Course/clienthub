import type { Metadata } from "next";
import { billingItem } from "@clienthub/contracts";
import { z } from "zod";
import { StatTile } from "@/components/ui";
import { bff } from "@/lib/bff";
import { formatCompactMoney, formatCount, formatDate, formatMoney } from "@/lib/format";
import { requireSession } from "@/lib/session";

export const metadata: Metadata = { title: "Billing" };

export default async function BillingPage() {
  const user = await requireSession("customer");
  const items = await bff(user, "/billing", z.array(billingItem));
  // Never add amounts across currencies: total each one, lead with the most common.
  const byCurrency = new Map<string, { sum: number; count: number }>();
  for (const i of items) {
    const t = byCurrency.get(i.currency) ?? { sum: 0, count: 0 };
    byCurrency.set(i.currency, { sum: t.sum + Math.abs(i.amount), count: t.count + 1 });
  }
  const [main, ...others] = [...byCurrency.entries()].sort((a, b) => b[1].count - a[1].count);
  const overdue = items.filter((i) => i.ageDays > 14).length;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Billing</h1>
          <p className="muted">Invoices and payments for {user.company} that need a look. Everything else has been reconciled.</p>
        </div>
      </div>
      <section className="grid grid-tiles" aria-label="Billing summary">
        <StatTile label="Open items" value={formatCount(items.length)} />
        <StatTile
          label="Amount involved"
          value={formatCompactMoney(main?.[1].sum ?? 0, main?.[0])}
          note={[formatMoney(main?.[1].sum ?? 0, main?.[0]), ...others.map(([c, t]) => `plus ${formatMoney(t.sum, c)}`)].join(" · ")}
        />
        <StatTile label="Open for more than 2 weeks" value={formatCount(overdue)} />
      </section>
      <section className="card" aria-label="Open billing items">
        {items.length === 0 ? (
          <p className="empty">Your account is fully reconciled. Nothing needs your attention.</p>
        ) : (
          <div className="table-wrap" role="region" aria-label="Open billing items" tabIndex={0}>
            <table className="stack-sm">
              <thead>
                <tr>
                  <th scope="col">Reference</th>
                  <th scope="col">Issue</th>
                  <th scope="col" className="right">Amount</th>
                  <th scope="col">Dated</th>
                  <th scope="col" className="right">Open for</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.id}>
                    <td className="num c-key"><strong>{i.reference}</strong></td>
                    <td>
                      {i.issueLabel}
                      <span className="sub">{i.explanation}</span>
                    </td>
                    <td className="right num c-aside">{formatMoney(i.amount, i.currency)}</td>
                    <td className="num" data-label="Dated">{formatDate(i.date)}</td>
                    <td className="right num" data-label="Open for">{i.ageDays === 1 ? "1 day" : `${i.ageDays} days`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
