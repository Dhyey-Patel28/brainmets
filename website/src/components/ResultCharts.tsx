import { displayOf } from '../lib/models';
import { MODEL_COLORS, type ModelId, type OfficialRow, type SizeGroup } from '../lib/research';

const f3 = (x: number) => x.toFixed(3);
const ORDER: ModelId[] = ['scratch', 'frozen', 'finetuned', 'proposed'];
const label = (id: ModelId) => displayOf(id).short;

/**
 * Dice, IoU and the 95% interval of the four official models on one axis.
 * Filled circle = mean Dice, line = its 95% bootstrap interval, open diamond = mean IoU. Rows can be inspected (hover,
 * click, or the model buttons next to the chart); the selected row is highlighted.
 */
export function IntervalChart({ rows, selected, onSelect }: { rows: OfficialRow[]; selected: ModelId; onSelect: (m: ModelId) => void }) {
  const w = 1000, left = 250, right = 150, rowH = 76, top = 26, h = rows.length * rowH + top + 34;
  const x = (v: number) => left + v * (w - left - right);
  const alt = `Mean patient Dice, its 95% bootstrap interval, and mean IoU on the 30 held-out test patients. ${rows.map((r) => `${label(r.model)}: Dice ${f3(r.meanDice)} (interval ${f3(r.dice95[0])} to ${f3(r.dice95[1])}), IoU ${f3(r.meanIou)}`).join('. ')}.`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="chart interval-chart" role="img" aria-label={alt}>
      {[0, 0.25, 0.5, 0.75, 1].map((t) => (
        <g key={t}><line x1={x(t)} x2={x(t)} y1={top - 8} y2={h - 30} className="grid" /><text x={x(t)} y={h - 8} textAnchor="middle" className="tick">{t}</text></g>
      ))}
      {rows.map((r, i) => {
        const cy = top + i * rowH + rowH / 2;
        const on = r.model === selected, strong = r.model === 'proposed';
        const c = MODEL_COLORS[r.model];
        const dia = (px: number, py: number, rr: number) => `${px},${py - rr} ${px + rr},${py} ${px},${py + rr} ${px - rr},${py}`;
        return (
          <g key={r.model} className={`irow ${on ? 'on' : ''}`} onMouseEnter={() => onSelect(r.model)} onClick={() => onSelect(r.model)}>
            <rect x="0" y={cy - rowH / 2 + 4} width={w} height={rowH - 8} rx="8" className="irow-band" />
            <text x={left - 22} y={cy + 6} textAnchor="end" className={`rowlabel ${strong || on ? 'strong' : ''}`}>{label(r.model)}</text>
            <line x1={x(r.dice95[0])} x2={x(r.dice95[1])} y1={cy} y2={cy} stroke={c} strokeWidth="5" strokeLinecap="round" opacity="0.55" />
            <line x1={x(r.dice95[0])} x2={x(r.dice95[0])} y1={cy - 9} y2={cy + 9} stroke={c} strokeWidth="2.5" />
            <line x1={x(r.dice95[1])} x2={x(r.dice95[1])} y1={cy - 9} y2={cy + 9} stroke={c} strokeWidth="2.5" />
            <polygon points={dia(x(r.meanIou), cy, 9)} className="iou-mark" stroke={c} />
            <circle cx={x(r.meanDice)} cy={cy} r="11" fill={c} stroke="var(--surface)" strokeWidth="3" />
            <text x={w - right + 28} y={cy - 2} className={`bignum ${strong ? 'strong' : ''}`}>{f3(r.meanDice)}</text>
            <text x={w - right + 28} y={cy + 20} className="midnum">IoU {f3(r.meanIou)}</text>
          </g>
        );
      })}
      <g className="svg-legend" transform={`translate(${left}, 8)`}>
        <circle cx="7" cy="2" r="6" fill="var(--text)" /><text x="20" y="6">Mean Dice</text>
        <line x1="118" x2="150" y1="2" y2="2" stroke="var(--text)" strokeWidth="5" strokeLinecap="round" opacity="0.5" /><text x="160" y="6">95% interval</text>
        <polygon points="300,-5 307,2 300,9 293,2" fill="var(--surface)" stroke="var(--text)" strokeWidth="2" /><text x="316" y="6">Mean IoU</text>
      </g>
    </svg>
  );
}

/** Aggregate detection counts for one criterion. Bars are counts per model; regions are not matched across models. */
export function CountBars({ title, rows, total, valueOf, note }: { title: string; rows: OfficialRow[]; total: number; valueOf: (r: OfficialRow) => number; note: string }) {
  const alt = `${title}: ${rows.map((r) => `${label(r.model)} ${valueOf(r)} of ${total}`).join(', ')}.`;
  return (
    <figure className="countbars" aria-label={alt}>
      <figcaption><b>{title}</b><span>{note}</span></figcaption>
      <ul>
        {rows.map((r) => {
          const v = valueOf(r);
          return (
            <li key={r.model} className={r.model === 'proposed' ? 'strong' : ''}>
              <span className="cb-name">{label(r.model)}</span>
              <span className="cb-track" aria-hidden="true"><i style={{ width: `${(v / total) * 100}%`, background: MODEL_COLORS[r.model] }} /></span>
              <span className="cb-val">{v}<small> of {total}</small></span>
            </li>
          );
        })}
      </ul>
    </figure>
  );
}

/** Mean Dice by total tumor burden: three groups, four models, value on every column. */
export function BurdenChart({ groups }: { groups: SizeGroup[] }) {
  const w = 1120, h = 470, left = 56, bottom = 78, top = 40;
  const plotW = w - left - 16, plotH = h - bottom - top;
  const gw = plotW / groups.length, bw = Math.min(64, (gw - 56) / ORDER.length);
  const y = (v: number) => top + plotH * (1 - v);
  const names = ['Smallest burden', 'Medium burden', 'Largest burden'];
  const alt = `Mean Dice by total tumor burden. ${groups.map((g, i) => `${names[i]}, ${g.label}, ${g.nPatients} patients: ${ORDER.map((m) => `${label(m)} ${f3(g.meanDice[m])}`).join(', ')}`).join('. ')}.`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="chart burden-chart" role="img" aria-label={alt}>
      {[0, 0.25, 0.5, 0.75, 1].map((t) => (
        <g key={t}><line x1={left} x2={w - 16} y1={y(t)} y2={y(t)} className="grid" /><text x={left - 10} y={y(t) + 5} textAnchor="end" className="tick">{t}</text></g>
      ))}
      <g className="svg-legend" transform={`translate(${left}, 6)`}>
        {ORDER.map((m, i) => (<g key={m} transform={`translate(${i * 210}, 0)`}><rect width="14" height="14" y="-2" fill={MODEL_COLORS[m]} /><text x="22" y="10">{label(m)}</text></g>))}
      </g>
      {groups.map((g, gi) => {
        const cx = left + gi * gw + gw / 2;
        return (
          <g key={g.id}>
            {ORDER.map((m, si) => {
              const v = g.meanDice[m];
              const bx = cx - (ORDER.length * bw) / 2 + si * bw;
              return (
                <g key={m}>
                  <rect x={bx + 3} y={y(v)} width={bw - 6} height={Math.max(1.5, plotH * v)} fill={MODEL_COLORS[m]} />
                  <text x={bx + bw / 2} y={y(v) - 8} textAnchor="middle" className={`colnum ${m === 'proposed' ? 'strong' : ''}`}>{v.toFixed(2)}</text>
                </g>
              );
            })}
            <text x={cx} y={h - 40} textAnchor="middle" className="rowlabel strong">{names[gi]}</text>
            <text x={cx} y={h - 20} textAnchor="middle" className="rowsub">{g.label.replace(' voxels', '')} voxels · {g.nPatients} patients</text>
          </g>
        );
      })}
    </svg>
  );
}
