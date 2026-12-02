import { ANNOTATION_COLOR, ERROR_COLORS, LABEL_COLORS, PREDICTION_COLOR } from '../lib/colors';
import { LABEL_TEXT, MODEL_DISPLAY, SEQUENCE_CAUTION, SEQUENCE_INFO } from '../lib/models';

/** Short explanations for the information buttons on Explore. Each stays under a few lines and may carry a tiny diagram. */

export function SequenceHelp() {
  return (
    <>
      <dl className="help-list">
        {(['t1n', 't1c', 't2w', 't2f'] as const).map((k) => <div key={k}><dt>{SEQUENCE_INFO[k].name}</dt><dd>{SEQUENCE_INFO[k].text}</dd></div>)}
      </dl>
      <p className="help-note">{SEQUENCE_CAUTION}</p>
    </>
  );
}

export function ModelHelp() {
  return (
    <>
      <dl className="help-list">
        {(['scratch', 'frozen', 'finetuned', 'proposed'] as const).map((k) => <div key={k}><dt>{MODEL_DISPLAY[k].name}</dt><dd>{MODEL_DISPLAY[k].step}</dd></div>)}
      </dl>
      <p className="help-note">Each model's prediction is a mask of the same scan, scored against the expert outline it was built to match.</p>
    </>
  );
}

/** Two overlapping outlines: overlap and union, with the two formulas written plainly. */
export function ScoreHelp() {
  return (
    <>
      <svg viewBox="0 0 220 92" className="help-svg" role="img" aria-label="Two overlapping shapes, the expert outline and the model prediction. The overlap is shaded.">
        <defs><clipPath id="help-clip-a"><circle cx="86" cy="46" r="34" /></clipPath></defs>
        <circle cx="86" cy="46" r="34" fill={ANNOTATION_COLOR} fillOpacity="0.35" stroke={ANNOTATION_COLOR} strokeWidth="2" />
        <circle cx="134" cy="46" r="34" fill={PREDICTION_COLOR} fillOpacity="0.35" stroke={PREDICTION_COLOR} strokeWidth="2" />
        <circle cx="134" cy="46" r="34" fill="var(--ink-strong)" fillOpacity="0.28" clipPath="url(#help-clip-a)" />
        <text x="40" y="49" className="help-svg-t">expert</text>
        <text x="180" y="49" className="help-svg-t" textAnchor="middle">model</text>
        <text x="110" y="49" className="help-svg-t" textAnchor="middle" fill="#fff">overlap</text>
      </svg>
      <p><b>Dice</b> = 2 × overlap ÷ (expert + model)<br /><b>IoU</b> = overlap ÷ (expert and model together)</p>
      <p className="help-note">0 is no overlap, 1 is identical. Both are computed over every slice of the 3D scan, not just the slice on screen.</p>
    </>
  );
}

export function LabelHelp() {
  return (
    <>
      <ul className="help-swatches">
        {([1, 2, 3] as const).map((l) => <li key={l}><i style={{ background: LABEL_COLORS[l].hex }} aria-hidden="true" /><b>Label {l}</b> {LABEL_TEXT[l]}</li>)}
      </ul>
      <p><b>Whole tumor</b> = labels 1, 2 and 3, edema included, drawn in amber. <b>Tumor core</b> = labels 1 and 3. Switch on <i>Colour annotation labels</i> in Display to see the three classes.</p>
      <p className="help-note">Error map: <i className="dot" style={{ background: ERROR_COLORS[1].hex }} /> correct, <i className="dot" style={{ background: ERROR_COLORS[2].hex }} /> extra, <i className="dot" style={{ background: ERROR_COLORS[3].hex }} /> missed.</p>
    </>
  );
}

/** A 10 × 10 voxel grid: an annotated region of 20 voxels and a prediction covering 1 of them (5%). */
export function RegionHelp() {
  const region = new Set<string>();
  for (let y = 3; y <= 6; y++) for (let x = 3; x <= 7; x++) region.add(`${x},${y}`);
  return (
    <>
      <svg viewBox="0 0 150 100" className="help-svg" role="img" aria-label="A small annotated region of 20 voxels. The prediction covers 1 of them, which is 5 percent, so the region counts as detected.">
        {Array.from({ length: 10 * 10 }, (_, i) => {
          const x = i % 10, y = (i / 10) | 0;
          const inRegion = region.has(`${x},${y}`), hit = x === 4 && y === 4;
          return <rect key={i} x={5 + x * 9} y={5 + y * 9} width="8" height="8" fill={hit ? PREDICTION_COLOR : inRegion ? ANNOTATION_COLOR : 'var(--paper-well)'} fillOpacity={inRegion ? 0.85 : 1} />;
        })}
        <text x="106" y="40" className="help-svg-t">20 voxels</text>
        <text x="106" y="58" className="help-svg-t" fill="var(--teal)">1 covered = 5%</text>
        <text x="106" y="76" className="help-svg-t">detected</text>
      </svg>
      <p>A <b>region</b> is a connected set of annotated voxels (26-connected). It is <b>small</b> if it has fewer than 100 voxels, and <b>detected</b> if the prediction covers at least 5% of it.</p>
    </>
  );
}
