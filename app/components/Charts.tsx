// Small dependency-free SVG charts with hover tooltips.
// Colors: validated reference palette, categorical slots 1-3 (blue, orange, aqua) — these three pass
// colour-blind checks against each other in every combination. One y-axis per chart, always.

import { useMemo, useRef, useState } from "react";

export const SERIES_COLORS = ["#257de0", "#f47230", "#00b894"];
const TEXT = "#191919";
const TEXT_2 = "#666666";
const GRID = "#e6e6e6";

function niceTicks(min: number, max: number, count = 5): number[] {
  if (min === max) max = min + 1;
  const span = max - min;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ?? 10 * mag;
  const start = Math.floor(min / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + step * 0.001; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

export function compact(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 ? "−" : "";
  if (a >= 10_000_000) return `${sign}${(a / 10_000_000).toFixed(1)} Cr`;
  if (a >= 100_000) return `${sign}${(a / 100_000).toFixed(1)} L`;
  if (a >= 1_000) return `${sign}${(a / 1_000).toFixed(a >= 10_000 ? 0 : 1)}k`;
  return `${sign}${Math.round(a)}`;
}

function Legend({ series }: { series: { name: string }[] }) {
  if (series.length < 2) return null;
  return (
    <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 12, color: TEXT_2, marginBottom: 6 }}>
      {series.map((s, i) => (
        <span key={s.name} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 12, height: 3, borderRadius: 2, background: SERIES_COLORS[i] }} />
          {s.name}
        </span>
      ))}
    </div>
  );
}

const tooltipStyle = (left: string, center: boolean): React.CSSProperties => ({
  position: "absolute",
  top: 8,
  left,
  transform: center ? "translateX(-50%)" : undefined,
  pointerEvents: "none",
  background: "#ffffff",
  border: `1px solid ${GRID}`,
  borderRadius: 8,
  boxShadow: "0 2px 8px rgba(0,0,0,0.12)",
  padding: "6px 10px",
  fontSize: 12,
  color: TEXT,
  whiteSpace: "nowrap",
  zIndex: 2,
});

/** Lines over time; all series share one axis (same unit). */
export function LineChart({
  labels,
  series,
  format = compact,
  height = 240,
}: {
  labels: string[];
  series: { name: string; values: number[] }[];
  format?: (n: number) => string;
  height?: number;
}) {
  const W = 720;
  const H = height;
  const pad = { l: 52, r: 12, t: 10, b: 26 };
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);

  const { ticks, y, x } = useMemo(() => {
    const all = series.flatMap((s) => s.values);
    const ticks = niceTicks(Math.min(0, ...all), Math.max(0, ...all));
    const lo = ticks[0];
    const hi = ticks[ticks.length - 1];
    const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - (v - lo) / (hi - lo || 1));
    const x = (i: number) => pad.l + (labels.length <= 1 ? 0 : (i * (W - pad.l - pad.r)) / (labels.length - 1));
    return { ticks, y, x };
  }, [series, labels.length, H]);

  if (!labels.length) return <p style={{ color: TEXT_2 }}>No data for this period.</p>;
  const every = Math.ceil(labels.length / 8);

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const i = Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (labels.length - 1));
    setHover(Math.max(0, Math.min(labels.length - 1, i)));
  };

  return (
    <div style={{ position: "relative" }}>
      <Legend series={series} />
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={series.map((s) => s.name).join(" and ")} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? "#bdbdbd" : GRID} strokeWidth={1} />
            <text x={pad.l - 6} y={y(t) + 4} fontSize={11} textAnchor="end" fill={TEXT_2}>
              {format(t)}
            </text>
          </g>
        ))}
        {labels.map((l, i) =>
          i % every === 0 ? (
            <text key={l} x={x(i)} y={H - 6} fontSize={11} textAnchor="middle" fill={TEXT_2}>
              {l.slice(5)}
            </text>
          ) : null,
        )}
        {series.map((s, si) => (
          <polyline
            key={s.name}
            fill="none"
            stroke={SERIES_COLORS[si]}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(" ")}
          />
        ))}
        {hover !== null ? (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} stroke="#9e9e9e" strokeWidth={1} />
            {series.map((s, si) => (
              <circle key={s.name} cx={x(hover)} cy={y(s.values[hover])} r={4} fill={SERIES_COLORS[si]} stroke="#ffffff" strokeWidth={2} />
            ))}
          </g>
        ) : null}
      </svg>
      {hover !== null ? (
        <div style={tooltipStyle(`${Math.min(Math.max((x(hover) / W) * 100, 14), 86)}%`, true)}>
          <div style={{ fontWeight: 600, marginBottom: 2 }}>{labels[hover]}</div>
          {series.map((s, si) => (
            <div key={s.name} style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ width: 8, height: 8, borderRadius: 4, background: SERIES_COLORS[si] }} />
              {s.name}: <strong>{format(s.values[hover])}</strong>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Horizontal stacked bars (one row per category, segments = series). */
export function StackedBars({
  rows,
  seriesNames,
}: {
  rows: { label: string; values: number[] }[];
  seriesNames: string[];
}) {
  const [hover, setHover] = useState<number | null>(null);
  if (!rows.length) return <p style={{ color: TEXT_2 }}>No data for this period.</p>;
  const max = Math.max(1, ...rows.map((r) => r.values.reduce((a, b) => a + b, 0)));
  return (
    <div>
      <Legend series={seriesNames.map((name) => ({ name }))} />
      <div style={{ display: "grid", gap: 10 }}>
        {rows.map((r, ri) => {
          const total = r.values.reduce((a, b) => a + b, 0);
          return (
            <div
              key={r.label}
              style={{ display: "grid", gridTemplateColumns: "140px 1fr 56px", alignItems: "center", gap: 8, position: "relative" }}
              onMouseEnter={() => setHover(ri)}
              onMouseLeave={() => setHover(null)}
            >
              <span style={{ fontSize: 12, color: TEXT, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.label}</span>
              <div style={{ display: "flex", gap: 2, height: 16, width: `${(total / max) * 100}%`, minWidth: total ? 4 : 0 }}>
                {r.values.map((v, i) =>
                  v > 0 ? (
                    <div
                      key={i}
                      title={`${seriesNames[i]}: ${v}`}
                      style={{ flex: v, background: SERIES_COLORS[i], borderRadius: i === r.values.length - 1 || r.values.slice(i + 1).every((x) => x === 0) ? "0 4px 4px 0" : 0 }}
                    />
                  ) : null,
                )}
              </div>
              <span style={{ fontSize: 12, color: TEXT_2, textAlign: "right" }}>{total}</span>
              {hover === ri ? (
                <div style={{ ...tooltipStyle("150px", false), top: 20 }}>
                  <div style={{ fontWeight: 600, marginBottom: 2 }}>{r.label}</div>
                  {r.values.map((v, i) => (
                    <div key={i} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span style={{ width: 8, height: 8, borderRadius: 4, background: SERIES_COLORS[i] }} />
                      {seriesNames[i]}: <strong>{v}</strong> ({total ? Math.round((v / total) * 100) : 0}%)
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
