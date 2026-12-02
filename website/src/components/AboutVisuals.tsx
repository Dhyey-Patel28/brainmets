import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Segmented } from './Segmented';
import { renderModalityStrip, STRIP_ORDER, type StripResult } from '../lib/slices';
import { SEQUENCE_CAUTION } from '../lib/models';
import { useManifest } from '../lib/useManifest';
import { officialRow, type ModelId } from '../lib/research';

const SEQ_TITLE: Record<string, string> = { t1n: 'T1', t1c: 'T1 + contrast', t2w: 'T2', t2f: 'FLAIR' };
const SEQ_LINE: Record<string, string> = {
  t1n: 'Anatomy before the contrast agent.',
  t1c: 'After contrast: enhancing tissue and vessels brighten.',
  t2w: 'Water-sensitive: fluid and swelling are bright.',
  t2f: 'T2 with fluid suppressed: edema stands out.',
};

/* ---- four sequences of one real patient ------------------------------------------------------------------------ */
export function ModalityStrip() {
  const m = useManifest();
  const [res, setRes] = useState<StripResult | null>(null);
  const [err, setErr] = useState(false);
  const [outline, setOutline] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const ref = useRef<HTMLElement>(null);
  const entry = m.state === 'ready' ? (m.manifest.cases.find((c) => c.id === 'DEMO-02') ?? m.manifest.cases[0]) : undefined;
  useEffect(() => {
    const el = ref.current;
    if (!el || !entry) return;
    let cancelled = false;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { io.disconnect(); setErr(false); renderModalityStrip(entry).then((r) => { if (!cancelled) setRes(r); }).catch(() => { if (!cancelled) setErr(true); }); }
    }, { rootMargin: '400px' });
    io.observe(el);
    return () => { cancelled = true; io.disconnect(); };
  }, [entry, attempt]);
  const keys = STRIP_ORDER.filter((k) => !entry || entry.modalities.some((x) => x.key === k));
  return (
    <figure className="strip" ref={ref}>
      <div className="strip-grid">
        {keys.map((k) => {
          const p = res?.panels.find((x) => x.key === k);
          return (
            <div key={k} className="strip-item">
              <div className="example-img">
                {p ? <img src={outline ? p.outlined : p.plain} alt={`${SEQ_TITLE[k]} image of the same slice${outline ? ', with the expert outline in amber' : ''}`} />
                  : <div className="example-ph">{m.state !== 'ready' ? <span className="ph-note">Scan not included in this build</span> : err ? <button className="pill on" onClick={() => setAttempt((n) => n + 1)}>Could not load · try again</button> : <i />}</div>}
              </div>
              <figcaption><b>{SEQ_TITLE[k]}</b><span>{SEQ_LINE[k]}</span></figcaption>
            </div>
          );
        })}
      </div>
      <div className="strip-foot">
        <label className="check-light"><input type="checkbox" checked={outline} disabled={!res} onChange={(e) => setOutline(e.target.checked)} /> Show the expert outline on every sequence</label>
        <p className="caption">{SEQUENCE_CAUTION} The same slice of one real patient is shown in all four; the outline (amber) is the expert annotation of the whole tumor, which includes the surrounding edema.</p>
      </div>
    </figure>
  );
}

/* ---- classification vs detection vs segmentation (schematic) ------------------------------------------------- */
type Task = 'classification' | 'detection' | 'segmentation';
const TASKS: { id: Task; name: string; answer: string; detail: string }[] = [
  { id: 'classification', name: 'Classification', answer: 'Is there a metastasis?', detail: 'One answer for the whole scan. Useful for triage, but it says nothing about where a lesion is or how big.' },
  { id: 'detection', name: 'Detection', answer: 'Where are the lesions?', detail: 'A box around each lesion. It locates them, but a box does not follow the lesion’s shape or give its volume.' },
  { id: 'segmentation', name: 'Segmentation', answer: 'Which voxels belong to a lesion?', detail: 'A label for every voxel, so each lesion’s extent and volume can be read off. This is our task.' },
];
/** Switch between the three kinds of answer on the same schematic slice. Schematic only, not patient data. */
export function TaskExplorer() {
  const [task, setTask] = useState<Task>('segmentation');
  const blobs: [number, number, number][] = [[84, 70, 15], [150, 112, 8], [92, 128, 5]];
  const t = TASKS.find((x) => x.id === task)!;
  return (
    <div className="tasks">
      <svg viewBox="0 0 220 190" className="schematic" role="img" aria-label={`Schematic slice showing ${t.name.toLowerCase()}: ${t.answer}`}>
        <ellipse cx="110" cy="95" rx="78" ry="84" className="sch-brain" />
        <path d="M110 24 V166" className="sch-mid" />
        {task === 'classification' && <text x="110" y="104" textAnchor="middle" className="sch-yes">yes</text>}
        {task === 'detection' && blobs.map(([x, y, r]) => <g key={x}><circle cx={x} cy={y} r={r} className="sch-lesion faint" /><rect x={x - r - 6} y={y - r - 6} width={2 * r + 12} height={2 * r + 12} className="sch-box" /></g>)}
        {task === 'segmentation' && blobs.map(([x, y, r]) => <circle key={x} cx={x} cy={y} r={r} className="sch-lesion" />)}
      </svg>
      <div className="task-pick">
        <Segmented<Task> label="Kind of answer" value={task} onChange={setTask} className="tabs"
          options={TASKS.map((x) => ({ id: x.id, label: <><b>{x.name}</b><span>{x.answer}</span></> }))} />
        <p aria-live="polite">{t.detail}</p>
        <p className="caption">A schematic, not patient data.</p>
      </div>
    </div>
  );
}

/**
 * The probability fusion of the proposed model for ONE pixel, with sliders. The formula is the one used at prediction
 * time: fused = (1 - 0.25) x whole + 0.25 x [1 - (1 - core)(1 - edema)], thresholded at 0.5. The numbers are made up:
 * this is a calculator for the rule, not an output of the trained network.
 */
export const FUSION = { blend: 0.25, threshold: 0.5 } as const;
export const fuse = (whole: number, core: number, edema: number) => {
  const union = 1 - (1 - core) * (1 - edema);
  return { union, fused: (1 - FUSION.blend) * whole + FUSION.blend * union };
};
export function FusionSimulator() {
  const [whole, setWhole] = useState(0.46);
  const [core, setCore] = useState(0.62);
  const [edema, setEdema] = useState(0.35);
  const { union, fused } = fuse(whole, core, edema);
  const tumor = fused >= FUSION.threshold;
  const f = (x: number) => x.toFixed(2);
  const slider = (name: string, v: number, set: (n: number) => void, hint: string) => (
    <label className="sim-row"><span><b>{name}</b> <em>{hint}</em></span><input type="range" min={0} max={1} step={0.01} value={v} onChange={(e) => set(+e.target.value)} /><output>{f(v)}</output></label>
  );
  return (
    <div className="sim">
      {slider('Whole-tumor output', whole, setWhole, 'main')}
      {slider('Tumor-core output', core, setCore, 'auxiliary')}
      {slider('Edema output', edema, setEdema, 'auxiliary')}
      <div className="sim-calc" aria-live="polite">
        <p>Union of core and edema: 1 − (1 − {f(core)})(1 − {f(edema)}) = <b>{f(union)}</b></p>
        <p>Fused: 0.75 × {f(whole)} + 0.25 × {f(union)} = <b>{f(fused)}</b></p>
        <div className="meter" aria-hidden="true"><i style={{ width: `${fused * 100}%` }} className={tumor ? 'hit' : ''} /><u style={{ left: `${FUSION.threshold * 100}%` }} /></div>
        <p className="verdict">{f(fused)} is {tumor ? 'at or above' : 'below'} the 0.50 threshold, so this pixel is labelled <b>{tumor ? 'tumor' : 'background'}</b>.</p>
      </div>
      <p className="caption">Educational illustration with made-up probabilities for a single pixel. It is not an output of the trained model.</p>
    </div>
  );
}

/* ---- model progression --------------------------------------------------------------------------------------- */
const LADDER: { id: ModelId; title: string; change: string; encoder: string; inputs: string[]; outputs: string; hatch?: boolean }[] = [
  { id: 'scratch', title: 'A basic U-Net', change: 'A small U-Net with random starting weights. The baseline.', encoder: 'Encoder learned from scratch', inputs: ['FLAIR'], outputs: 'whole tumor', hatch: true },
  { id: 'frozen', title: 'A pretrained encoder', change: 'The encoder is a ResNet18 pretrained on everyday photographs and kept frozen.', encoder: 'ResNet18, frozen', inputs: ['FLAIR'], outputs: 'whole tumor' },
  { id: 'finetuned', title: 'Fine-tuning', change: 'The same ResNet18, with selected stages also trained on MRI.', encoder: 'ResNet18, partly fine-tuned', inputs: ['FLAIR'], outputs: 'whole tumor' },
  { id: 'proposed', title: 'Multimodal and multitask', change: 'A larger ResNet50 that reads three sequences and also predicts tumor core and edema.', encoder: 'ResNet50, fine-tuned', inputs: ['FLAIR', 'T1c', 'T2'], outputs: 'whole tumor + core + edema' },
];
export function ProgressionLadder() {
  const m = useManifest();
  const have = m.state === 'ready';
  return (
    <div>
      <ol className="ladder">
        {LADDER.map((s, i) => {
          const r = officialRow(s.id);
          return (
            <li key={s.id} className={s.id === 'proposed' ? 'strong' : ''}>
              <span className="step-no">{i + 1}</span>
              <h3>{s.title}</h3>
              <div className="flow" aria-label={`Inputs: ${s.inputs.join(', ')}. ${s.encoder}. Outputs: ${s.outputs}.`}>
                <span className="fl-in">{s.inputs.map((x) => <i key={x}>{x}</i>)}</span>
                <span className="fl-arrow" aria-hidden="true">↓</span>
                <span className={`fl-enc ${s.hatch ? 'hatch' : ''}`}>{s.encoder}</span>
                <span className="fl-arrow" aria-hidden="true">↓</span>
                <span className="fl-out">{s.outputs}</span>
              </div>
              <p>{s.change}</p>
              <p className="score-line">Test Dice <b>{r.meanDice.toFixed(3)}</b></p>
              {have ? <Link className="text-link" to={`/?case=DEMO-02&model=${s.id}&mri=t2f`}>See it on a real scan <span aria-hidden="true">→</span></Link> : <span className="muted small">Real scans: local viewer only</span>}
            </li>
          );
        })}
      </ol>
      <p className="caption">Each step changes several things at once (the encoder, how it was trained, the inputs and the outputs). The ladder describes the order of our experiments; it does not isolate which change caused the gain.</p>
    </div>
  );
}

/* ---- architecture of the proposed model ----------------------------------------------------------------------- */
const ENC: { name: string; ch: string; res: string; note?: string }[] = [
  { name: 'Stem', ch: '64', res: '½' },
  { name: 'Stage 1', ch: '256', res: '¼' },
  { name: 'Stage 2', ch: '512', res: '⅛' },
  { name: 'Stage 3', ch: '1024', res: '1/16' },
  { name: 'Stage 4', ch: '2048', res: '1/32', note: 'last stage: fine-tuned' },
];
const DEC: { ch: string; res: string }[] = [
  { ch: '256', res: '1/16' }, { ch: '128', res: '⅛' }, { ch: '96', res: '¼' }, { ch: '64', res: '½' }, { ch: '32', res: 'full' },
];
export const ARCHITECTURE_TEXT = [
  'Input: one axial slice of three sequences, FLAIR, T1c and T2, stacked as the three channels of an image (240 × 240 pixels).',
  'Encoder: a ResNet50 pretrained on ImageNet and adapted to MRI. In the last training stage only its final stage is updated.',
  'Decoder: five blocks that upsample step by step and take the matching encoder features through skip connections.',
  'Three one-by-one convolution outputs: whole tumor (main), tumor core and edema (auxiliary).',
  'Fusion: the whole-tumor probability is blended with the union of the core and edema probabilities, 0.75 and 0.25, and thresholded at 0.5.',
  'The slices are stacked back into a 3D whole-tumor mask.',
];
export function ArchitectureDiagram() {
  const W = 1250, bw = 122, bh = 46, L = (n: number) => 54 + n * 62;
  const ex = (i: number) => 214 + i * 62;           // encoder block x, level i+1
  const dx = (i: number) => 540 + i * 62;           // decoder block x: i=0 -> level 4 ... i=4 -> level 0
  const ey = (i: number) => L(i + 1);
  const dy = (i: number) => L(4 - i);
  return (
    <svg viewBox={`0 0 ${W} 486`} className="arch" role="img" aria-label={`Architecture of the proposed model. ${ARCHITECTURE_TEXT.join(' ')}`}>
      <defs>
        <marker id="ah" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 L8 4 L0 8 z" className="arch-head" /></marker>
      </defs>

      {/* input */}
      <text x="20" y="22" className="arch-cap">Input</text>
      {['FLAIR', 'T1c', 'T2'].map((t, i) => (
        <g key={t}><rect x={20 + i * 6} y={44 + i * 52} width="112" height="44" className="arch-tile" /><text x={76 + i * 6} y={71 + i * 52} textAnchor="middle" className="arch-tilelab">{t}</text></g>
      ))}
      <text x="20" y="224" className="arch-sub">one axial slice,</text>
      <text x="20" y="242" className="arch-sub">3 channels · 240 × 240</text>
      <path d="M146 139 H 212" className="arch-line" markerEnd="url(#ah)" fill="none" />

      {/* encoder */}
      <text x={ex(0)} y="22" className="arch-cap">ResNet50 encoder</text>
      <text x={ex(0)} y="40" className="arch-sub">pretrained on ImageNet, adapted to MRI</text>
      {ENC.map((b, i) => (
        <g key={b.name}>
          <rect x={ex(i)} y={ey(i)} width={bw} height={bh} className={`arch-box enc ${i === 4 ? 'tuned' : ''}`} />
          <text x={ex(i) + 10} y={ey(i) + 20} className="arch-lab">{b.name}</text>
          <text x={ex(i) + 10} y={ey(i) + 37} className="arch-sub">{b.ch} ch · {b.res}</text>
          {i < 4 && <path d={`M${ex(i) + 90} ${ey(i) + bh} V ${ey(i + 1) - 1}`} className="arch-line" fill="none" markerEnd="url(#ah)" />}
        </g>
      ))}
      <text x={ex(4) - 2} y={ey(4) + bh + 20} className="arch-note">last stage is fine-tuned</text>

      {/* decoder */}
      <text x={dx(0)} y="22" className="arch-cap">U-Net decoder</text>
      <text x={dx(0)} y="40" className="arch-sub">learned from MRI</text>
      {DEC.map((b, i) => (
        <g key={i}>
          <rect x={dx(i)} y={dy(i)} width={bw} height={bh} className="arch-box dec" />
          <text x={dx(i) + 10} y={dy(i) + 20} className="arch-lab">Decode {i + 1}</text>
          <text x={dx(i) + 10} y={dy(i) + 37} className="arch-sub">{b.ch} ch · {b.res}</text>
          {i < 4 && <path d={`M${dx(i) + 90} ${dy(i) - 1} V ${dy(i + 1) + bh + 1}`} className="arch-line" fill="none" markerEnd="url(#ah)" />}
        </g>
      ))}
      {/* bottleneck into decoder */}
      <path d={`M${ex(4) + 100} ${ey(4) - 1} V ${dy(0) + bh + 1}`} className="arch-line" fill="none" markerEnd="url(#ah)" />
      {/* skip connections (stage 3 -> decode 1, stage 2 -> decode 2, stage 1 -> decode 3, stem -> decode 4) */}
      {[3, 2, 1, 0].map((e, k) => (
        <path key={e} d={`M${ex(e) + bw} ${ey(e) + bh / 2} H ${dx(k)}`} className="arch-line skip" fill="none" markerEnd="url(#ah)" />
      ))}
      <text x={ex(2) + bw + 12} y={ey(2) + bh / 2 - 8} className="arch-note">skip connections</text>

      {/* heads */}
      <text x="966" y="22" className="arch-cap">Three 1 × 1 outputs</text>
      {[['Whole tumor', 'main output', 'main'], ['Tumor core', 'auxiliary', 'aux'], ['Edema', 'auxiliary', 'aux']].map(([n, s, c], i) => (
        <g key={n}>
          <rect x="966" y={44 + i * 58} width="250" height="46" className={`arch-box head ${c}`} />
          <text x="978" y={64 + i * 58} className="arch-lab">{n}</text>
          <text x="978" y={81 + i * 58} className="arch-sub">{s}</text>
          <path d={`M${dx(4) + bw} ${dy(4) + bh / 2} H ${946} V ${67 + i * 58} H 964`} className="arch-line" fill="none" markerEnd="url(#ah)" />
          <path d={`M1216 ${67 + i * 58} H 1230 V 289 H 1218`} className="arch-line" fill="none" markerEnd="url(#ah)" />
        </g>
      ))}

      {/* fusion */}
            <rect x="946" y="246" width="270" height="86" className="arch-box fuse" />
      <text x="958" y="268" className="arch-lab">Fusion</text>
      <text x="958" y="288" className="arch-sub">0.75 × whole</text>
      <text x="958" y="306" className="arch-sub">+ 0.25 × union of core and edema</text>
      <text x="958" y="324" className="arch-sub">union = 1 − (1 − core)(1 − edema)</text>
      <path d="M1063 332 V 356" className="arch-line" markerEnd="url(#ah)" fill="none" />
      <rect x="946" y="358" width="270" height="58" className="arch-box out" />
      <text x="958" y="380" className="arch-lab">Threshold at 0.5</text>
      <text x="958" y="399" className="arch-sub">whole-tumor mask, restacked in 3D</text>
      <g className="arch-legend" transform="translate(20, 466)">
        <path d="M0 0 H 34" className="arch-line" markerEnd="url(#ah)" /><text x="44" y="4" className="arch-sub">data flow</text>
        <path d="M150 0 H 184" className="arch-line skip" markerEnd="url(#ah)" /><text x="194" y="4" className="arch-sub">skip connection</text>
        <rect x="340" y="-7" width="14" height="14" className="arch-box dec" /><text x="362" y="4" className="arch-sub">learned from MRI</text>
        <rect x="500" y="-7" width="14" height="14" className="arch-box enc" /><text x="522" y="4" className="arch-sub">pretrained, then adapted</text>
      </g>
    </svg>
  );
}

/* ---- the patient-level partition ------------------------------------------------------------------------------ */
type SplitPart = 'train' | 'val' | 'test';

/** 200 patients, one square each, beside the three partitions. Hover or keyboard focus on a partition highlights its squares. */
export function SplitDiagram({ train, validation, test }: { train: number; validation: number; test: number }) {
  const [active, setActive] = useState<SplitPart | null>(null);
  const total = train + validation + test;
  const dots: SplitPart[] = [...Array<SplitPart>(train).fill('train'), ...Array<SplitPart>(validation).fill('val'), ...Array<SplitPart>(test).fill('test')];
  const pct = (n: number) => Math.round((100 * n) / total);
  const parts: { id: SplitPart; n: number; title: string; text: string }[] = [
    { id: 'train', n: train, title: 'Training', text: 'Fit the network weights.' },
    { id: 'val', n: validation, title: 'Validation', text: 'Select the epoch, blend and threshold.' },
    { id: 'test', n: test, title: 'Held-out test', text: 'Evaluate the frozen model.' },
  ];
  return (
    <figure className="split-fig" data-active={active ?? undefined}>
      <div className="split-layout">
        <div className="dots" role="img" aria-label={`${total} patients: ${train} for training, ${validation} for validation and ${test} for testing; every slice of a patient stays in the same group.`}>
          {dots.map((d, i) => <i key={i} className={d === active || active === null ? d : `${d} dim`} />)}
        </div>
        <ul className="split-legend">
          {parts.map((p) => (
            <li key={p.id} tabIndex={0} className={p.id === active ? 'on' : undefined}
              onMouseEnter={() => setActive(p.id)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(p.id)} onBlur={() => setActive(null)}>
              <i className={p.id} aria-hidden="true" />
              <div>
                <b>{p.title}</b>
                <em>{p.n} patients · {pct(p.n)}%</em>
                <span>{p.text}</span>
              </div>
            </li>
          ))}
        </ul>
      </div>
      <p className="caption">Each square is one patient. The split is made once, by patient, so all slices of a patient stay in the same group. The validation patients are reused for every choice, which makes their scores optimistic; the locked test patients are the only independent estimate.</p>
    </figure>
  );
}

/* ---- why small lesions are hard: drawn to scale --------------------------------------------------------------- */
export function SmallToScale() {
  const px = 1.15;                     // screen pixels per voxel in the left drawing
  const slice = 240 * px;
  const c = 3.5;                        // centre of a 7 x 7 voxel patch
  const cells: { x: number; y: number; on: boolean }[] = [];
  for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) cells.push({ x, y, on: Math.hypot(x + 0.5 - c, y + 0.5 - c) <= 2.88 });
  const onCount = cells.filter((q) => q.on).length;
  return (
    <figure className="scale-fig">
      <svg viewBox="0 0 640 296" role="img" aria-label={`A 100-voxel lesion, about 6 millimetres across, drawn to scale on a 240 by 240 voxel slice, and magnified: one slice through it covers about ${onCount} voxels.`}>
        <rect x="10" y="10" width={slice} height={slice} className="sch-slice" />
        <ellipse cx={10 + slice / 2} cy={10 + slice / 2} rx={slice * 0.34} ry={slice * 0.38} className="sch-brain" />
        <circle cx={10 + slice * 0.62} cy={10 + slice * 0.4} r={2.88 * px} className="sch-lesion" />
        <path d={`M${10 + slice * 0.62 + 6} ${10 + slice * 0.4 - 4} L 352 40`} className="sch-leader" />
        <g transform="translate(360, 20)">
          {cells.map((q) => <rect key={`${q.x}-${q.y}`} x={q.x * 38} y={q.y * 38} width="38" height="38" className={q.on ? 'cell on' : 'cell'} />)}
        </g>
      </svg>
      <figcaption>
        <span><b>Left:</b> one 240 × 240 voxel slice, drawn to scale. The amber dot is a 100-voxel lesion.</span>
        <span><b>Right:</b> the same lesion magnified: a roughly spherical lesion about 6 mm across covers only {onCount} voxels on its largest slice.</span>
      </figcaption>
    </figure>
  );
}
