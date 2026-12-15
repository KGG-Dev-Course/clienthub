"use client";

import { useEffect, useId, useRef, useState } from "react";

/**
 * Small SVG charts. Marks follow one spec: bars at most 24px thick with a 4px rounded data end and a
 * square baseline, 2px lines, 8px end markers with a surface ring, hairline grid, text in ink colors
 * (never the series color). Every chart has a hover/focus tooltip and a table view.
 */

const fmt = new Intl.NumberFormat("en-US");

/**
 * Charts draw at the container's real pixel width (not a scaled viewBox), so text stays 13px on a phone
 * and the bars keep their specified thickness. The server render uses a default width until measured.
 */
function useWidth(initial = 560) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const w = Math.round(entry!.contentRect.width);
      if (w > 0) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** A bar with only its data end rounded. Horizontal bars grow right; columns grow up. */
function roundedBar(x: number, y: number, w: number, h: number, r: number, dir: "right" | "up") {
  if (w <= 0 || h <= 0) return "";
  if (dir === "right") {
    const rr = Math.min(r, w, h / 2);
    return `M${x},${y}h${w - rr}a${rr},${rr} 0 0 1 ${rr},${rr}v${h - 2 * rr}a${rr},${rr} 0 0 1 ${-rr},${rr}h${-(w - rr)}z`;
  }
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y + h}v${-(h - rr)}a${rr},${rr} 0 0 1 ${rr},${-rr}h${w - 2 * rr}a${rr},${rr} 0 0 1 ${rr},${rr}v${h - rr}z`;
}

type Tip = { x: number; y: number; title: string; rows: Array<{ key: string; value: string; color?: string }> } | null;

function Tooltip({ tip }: { tip: Tip }) {
  if (!tip) return null;
  return (
    <div className="tooltip" style={{ left: `${tip.x}%`, top: `${tip.y}%` }} aria-hidden="true">
      <strong>{tip.title}</strong>
      {tip.rows.map((r) => (
        <div className="row" key={r.key}>
          <span className="key">
            {r.color && <i style={{ background: r.color }} />}
            {r.key}
          </span>
          <span className="num">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

function niceMax(v: number) {
  if (v <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(v));
  const n = v / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}

// ---------------------------------------------------------------- horizontal bars

export function BarList({ data, label, unit = "" }: { data: Array<{ label: string; value: number }>; label: string; unit?: string }) {
  const [tip, setTip] = useState<Tip>(null);
  const [ref, W] = useWidth();
  const labelW = Math.min(170, Math.round(W * 0.4)), valueW = 52, row = 32, bar = 16;
  const H = data.length * row;
  const max = Math.max(1, ...data.map((d) => d.value));
  const plotW = W - labelW - valueW;
  return (
    <div className="chart" ref={ref}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`${label}: ${data.map((d) => `${d.label} ${fmt.format(d.value)}${unit}`).join(", ")}`}>
        <line className="baseline" x1={labelW} x2={labelW} y1={0} y2={H} />
        {data.map((d, i) => {
          const y = i * row;
          const w = (d.value / max) * plotW;
          const show = () => setTip({ x: ((labelW + w / 2) / W) * 100, y: (y / H) * 100, title: d.label, rows: [{ key: label, value: `${fmt.format(d.value)}${unit}` }] });
          return (
            <g key={d.label}>
              <text x={labelW - 10} y={y + row / 2} dominantBaseline="middle" textAnchor="end">{d.label}</text>
              <path d={roundedBar(labelW, y + (row - bar) / 2, w, bar, 4, "right")} fill="var(--series-1)" />
              <text className="value" x={labelW + w + 6} y={y + row / 2} dominantBaseline="middle">{fmt.format(d.value)}{unit}</text>
              <rect role="img" className="hit" x={0} y={y} width={W} height={row} tabIndex={0} onMouseEnter={show} onFocus={show} onMouseLeave={() => setTip(null)} onBlur={() => setTip(null)} aria-label={`${d.label}: ${fmt.format(d.value)}${unit}`} />
            </g>
          );
        })}
      </svg>
      <Tooltip tip={tip} />
      <TableView headers={["", label]} rows={data.map((d) => [d.label, `${fmt.format(d.value)}${unit}`])} />
    </div>
  );
}

// ---------------------------------------------------------------- stacked columns

export function StackedColumns({
  data,
  series,
  label,
}: {
  data: Array<{ label: string; values: number[] }>;
  series: Array<{ name: string; color: string }>;
  label: string;
}) {
  const [tip, setTip] = useState<Tip>(null);
  const [ref, W] = useWidth();
  const H = 230, left = 36, bottom = 26, top = 8;
  const narrow = W < 420;
  const plotH = H - bottom - top;
  const total = (v: number[]) => v.reduce((a, b) => a + b, 0);
  const max = niceMax(Math.max(1, ...data.map((d) => total(d.values))));
  const ticks = [0, max / 2, max].filter((t, i, a) => Number.isInteger(t) && a.indexOf(t) === i);
  const slot = (W - left) / data.length;
  const colW = Math.min(24, slot * 0.6);
  const y = (v: number) => top + plotH - (v / max) * plotH;

  return (
    <div className="chart" ref={ref}>
      <div className="legend">
        {series.map((s) => (
          <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>
        ))}
      </div>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`${label}. ${data.map((d) => `${d.label}: ${series.map((s, i) => `${d.values[i]} ${s.name.toLowerCase()}`).join(", ")}`).join("; ")}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line className={t === 0 ? "baseline" : "grid-line"} x1={left} x2={W} y1={y(t)} y2={y(t)} />
            <text className="num" x={left - 8} y={y(t)} dominantBaseline="middle" textAnchor="end">{fmt.format(t)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const cx = left + slot * i + slot / 2;
          let acc = 0;
          const lastNonZero = d.values.reduce((last, v, k) => (v > 0 ? k : last), -1);
          const show = () =>
            setTip({
              x: (cx / W) * 100,
              y: (y(total(d.values)) / H) * 100,
              title: d.label,
              rows: series.map((s, k) => ({ key: s.name, value: fmt.format(d.values[k] ?? 0), color: s.color })),
            });
          return (
            <g key={d.label}>
              {d.values.map((v, k) => {
                if (v <= 0) return null;
                const y0 = y(acc);
                acc += v;
                const y1 = y(acc);
                // 2px surface gap between stacked segments; only the top segment gets the rounded end.
                const gap = k > 0 ? 2 : 0;
                const h = Math.max(0, y0 - y1 - gap);
                return k === lastNonZero ? (
                  <path key={k} d={roundedBar(cx - colW / 2, y1, colW, h, 4, "up")} fill={series[k]!.color} />
                ) : (
                  <rect key={k} x={cx - colW / 2} y={y1} width={colW} height={h} fill={series[k]!.color} />
                );
              })}
              {(!narrow || i % 2 === (data.length - 1) % 2) && <text x={cx} y={H - 6} textAnchor="middle">{d.label}</text>}
              <rect role="img" className="hit" x={cx - slot / 2} y={top} width={slot} height={plotH} tabIndex={0} onMouseEnter={show} onFocus={show} onMouseLeave={() => setTip(null)} onBlur={() => setTip(null)} aria-label={`${d.label}: ${series.map((s, k) => `${s.name} ${d.values[k]}`).join(", ")}`} />
            </g>
          );
        })}
      </svg>
      <Tooltip tip={tip} />
      <TableView headers={["", ...series.map((s) => s.name)]} rows={data.map((d) => [d.label, ...d.values.map((v) => fmt.format(v))])} />
    </div>
  );
}

// ---------------------------------------------------------------- line

const FORMATS = {
  percent: (v: number) => `${(v * 100).toFixed(1)}%`,
  count: (v: number) => fmt.format(v),
};

/** `format` is a name, not a function: server components cannot pass functions to client components. */
export function TrendLine({ data, label, format: formatName }: { data: Array<{ label: string; value: number }>; label: string; format: keyof typeof FORMATS }) {
  const format = FORMATS[formatName];
  const [hover, setHover] = useState<number | null>(null);
  const clip = useId();
  const [ref, W] = useWidth();
  const H = 210, left = 48, right = 60, top = 12, bottom = 26;
  if (data.length === 0) return <p className="muted">No data yet.</p>;
  const values = data.map((d) => d.value);
  const lo = Math.floor(Math.min(...values) * 100 - 1) / 100;
  const hi = Math.ceil(Math.max(...values) * 100 + 1) / 100;
  const x = (i: number) => left + (data.length === 1 ? 0 : (i / (data.length - 1)) * (W - left - right));
  const y = (v: number) => top + (1 - (v - lo) / (hi - lo || 1)) * (H - top - bottom);
  const path = data.map((d, i) => `${i ? "L" : "M"}${x(i)},${y(d.value)}`).join("");
  const last = data.length - 1;
  const ticks = [lo, (lo + hi) / 2, hi];
  const pick = (clientX: number, rect: DOMRect) => {
    const px = ((clientX - rect.left) / rect.width) * W;
    let best = 0;
    data.forEach((_, i) => {
      if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
    });
    setHover(best);
  };
  const h = hover !== null ? data[hover] : null;

  return (
    <div className="chart" ref={ref}>
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${label}, from ${format(values[0]!)} to ${format(values[last]!)}`}
        tabIndex={0}
        onMouseMove={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())}
        onMouseLeave={() => setHover(null)}
        onFocus={() => setHover(last)}
        onBlur={() => setHover(null)}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") setHover((v) => Math.max(0, (v ?? last) - 1));
          if (e.key === "ArrowRight") setHover((v) => Math.min(last, (v ?? last) + 1));
        }}
      >
        <clipPath id={clip}><rect x={0} y={0} width={W} height={H} /></clipPath>
        {ticks.map((t, i) => (
          <g key={i}>
            <line className={i === 0 ? "baseline" : "grid-line"} x1={left} x2={W - right} y1={y(t)} y2={y(t)} />
            <text className="num" x={left - 8} y={y(t)} dominantBaseline="middle" textAnchor="end">{format(t)}</text>
          </g>
        ))}
        <text x={x(0)} y={H - 6} textAnchor="start">{data[0]!.label}</text>
        <text x={x(last)} y={H - 6} textAnchor="end">{data[last]!.label}</text>
        {h && <line x1={x(hover!)} x2={x(hover!)} y1={top} y2={H - bottom} stroke="var(--axis)" strokeWidth={1} />}
        <path d={path} fill="none" stroke="var(--series-1)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" clipPath={`url(#${clip})`} />
        <circle cx={x(last)} cy={y(values[last]!)} r={4} fill="var(--series-1)" stroke="var(--surface)" strokeWidth={2} />
        <text className="value" x={x(last) + 10} y={y(values[last]!)} dominantBaseline="middle">{format(values[last]!)}</text>
        {h && <circle cx={x(hover!)} cy={y(h.value)} r={5} fill="var(--series-1)" stroke="var(--surface)" strokeWidth={2} />}
      </svg>
      {h && (
        <Tooltip tip={{ x: (x(hover!) / W) * 100, y: (y(h.value) / H) * 100, title: h.label, rows: [{ key: label, value: format(h.value) }] }} />
      )}
      <TableView headers={["", label]} rows={data.map((d) => [d.label, format(d.value)])} />
    </div>
  );
}

function TableView({ headers, rows }: { headers: string[]; rows: string[][] }) {
  return (
    <details className="table-view">
      <summary>Show as table</summary>
      <table>
        <thead>
          <tr>{headers.map((h, i) => <th key={i} className={i ? "right" : undefined} scope="col">{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>{r.map((c, j) => (j === 0 ? <th key={j} scope="row">{c}</th> : <td key={j} className="right num">{c}</td>))}</tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
