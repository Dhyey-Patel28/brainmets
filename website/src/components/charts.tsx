import { MODEL_COLORS, type ModelId } from '../lib/research';

export interface BarRow {
  label: string;
  value: number;
  color: string;
  ci?: [number, number];
  /** text drawn at the end of the bar (e.g. "84/108") */
  tag?: string;
  sub?: string;
  /** hatch to signal non-independent (validation-only) numbers */
  hatched?: boolean;
}

/** Horizontal bars on a fixed 0..max axis (never truncated), with optional interval whiskers. */
export function BarRows({ rows, max = 1, ariaLabel, valueFmt = (v: number) => v.toFixed(3), ticks = [0, 0.25, 0.5, 0.75, 1] }: {
  rows: BarRow[]; max?: number; ariaLabel: string; valueFmt?: (v: number) => string; ticks?: number[];
}) {
  const rowH = 40, left = 170, right = 118, width = 720, top = 8, h = rows.length * rowH + 34;
  const plot = width - left - right;
  const x = (v: number) => left + (Math.max(0, Math.min(max, v)) / max) * plot;
  const patternId = `hatch-${ariaLabel.replace(/\W/g, '')}`;
  return (
    <svg viewBox={`0 0 ${width} ${h}`} role="img" aria-label={ariaLabel} className="chart">
      <defs>
        <pattern id={patternId} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="6" height="6" fill="var(--bg-2)" /><rect width="3" height="6" fill="var(--hatch)" />
        </pattern>
      </defs>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={x(t)} x2={x(t)} y1={top} y2={h - 26} className="grid" />
          <text x={x(t)} y={h - 10} textAnchor="middle" className="tick">{t}</text>
        </g>
      ))}
      {rows.map((r, i) => {
        const y = top + i * rowH;
        return (
          <g key={r.label}>
            <text x={left - 10} y={y + 17} textAnchor="end" className="rowlabel">{r.label}</text>
            {r.sub && <text x={left - 10} y={y + 31} textAnchor="end" className="rowsub">{r.sub}</text>}
            <rect x={left} y={y + 6} width={x(r.value) - left} height={22} rx={3} fill={r.hatched ? `url(#${patternId})` : r.color} stroke={r.color} strokeWidth={r.hatched ? 1.5 : 0} />
            {r.ci && (
              <g className="ci">
                <line x1={x(r.ci[0])} x2={x(r.ci[1])} y1={y + 17} y2={y + 17} />
                <line x1={x(r.ci[0])} x2={x(r.ci[0])} y1={y + 11} y2={y + 23} />
                <line x1={x(r.ci[1])} x2={x(r.ci[1])} y1={y + 11} y2={y + 23} />
              </g>
            )}
            <text x={Math.max(x(r.value), r.ci ? x(r.ci[1]) : 0) + 8} y={y + 22} className="val">{r.tag ?? valueFmt(r.value)}</text>
          </g>
        );
      })}
    </svg>
  );
}

/** Grouped columns: categories on x, one column per series. */
export function GroupedColumns({ groups, series, ariaLabel }: {
  groups: { label: string; sub?: string; values: Record<string, number> }[];
  series: { id: string; name: string; color: string }[];
  ariaLabel: string;
}) {
  const width = 720, height = 300, left = 44, bottom = 58, top = 12;
  const plotW = width - left - 10, plotH = height - bottom - top;
  const gw = plotW / groups.length, bw = Math.min(34, (gw - 24) / series.length);
  const y = (v: number) => top + plotH * (1 - v);
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel} className="chart">
      {[0, 0.25, 0.5, 0.75, 1].map((t) => (
        <g key={t}><line x1={left} x2={width - 10} y1={y(t)} y2={y(t)} className="grid" /><text x={left - 6} y={y(t) + 4} textAnchor="end" className="tick">{t}</text></g>
      ))}
      {groups.map((g, gi) => {
        const cx = left + gi * gw + gw / 2;
        return (
          <g key={g.label}>
            {series.map((s, si) => {
              const v = g.values[s.id];
              const bx = cx - (series.length * bw) / 2 + si * bw;
              return (
                <g key={s.id}>
                  <rect x={bx + 1} y={y(v)} width={bw - 2} height={Math.max(0.5, plotH * v)} fill={s.color} rx={2} />
                  <text x={bx + bw / 2} y={y(v) - 4} textAnchor="middle" className="val-sm">{v.toFixed(2)}</text>
                </g>
              );
            })}
            <text x={cx} y={height - 34} textAnchor="middle" className="rowlabel">{g.label}</text>
            {g.sub && <text x={cx} y={height - 18} textAnchor="middle" className="rowsub">{g.sub}</text>}
          </g>
        );
      })}
    </svg>
  );
}

/** Strip plot: one row per model, one dot per patient. */
export function PatientStrip({ rows, ariaLabel }: { rows: { model: ModelId; label: string; values: number[] }[]; ariaLabel: string }) {
  const width = 720, left = 150, right = 20, rowH = 44, top = 8, h = rows.length * rowH + 34;
  const x = (v: number) => left + v * (width - left - right);
  return (
    <svg viewBox={`0 0 ${width} ${h}`} role="img" aria-label={ariaLabel} className="chart">
      {[0, 0.25, 0.5, 0.75, 1].map((t) => (
        <g key={t}><line x1={x(t)} x2={x(t)} y1={top} y2={h - 26} className="grid" /><text x={x(t)} y={h - 10} textAnchor="middle" className="tick">{t}</text></g>
      ))}
      {rows.map((r, i) => {
        const cy = top + i * rowH + rowH / 2;
        const sorted = [...r.values].sort((a, b) => a - b);
        // deterministic vertical jitter by rank to reduce overplotting
        return (
          <g key={r.model}>
            <text x={left - 10} y={cy + 4} textAnchor="end" className="rowlabel">{r.label}</text>
            <line x1={left} x2={width - right} y1={cy} y2={cy} className="grid" />
            {sorted.map((v, k) => (
              <circle key={k} cx={x(v)} cy={cy + ((k % 3) - 1) * 7} r={4.2} fill={MODEL_COLORS[r.model]} fillOpacity={0.85} stroke="var(--bg)" strokeWidth={0.8}>
                <title>{`Dice ${v.toFixed(3)}`}</title>
              </circle>
            ))}
          </g>
        );
      })}
    </svg>
  );
}
