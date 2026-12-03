import { Link } from 'react-router-dom';
import { ArchitectureDiagram, ARCHITECTURE_TEXT, FusionSimulator, ModalityStrip, ProgressionLadder, SmallToScale, SplitDiagram, TaskExplorer } from '../components/AboutVisuals';
import { SITE } from '../content/site';
import { ACKNOWLEDGMENTS, AI_ASSISTANCE, githubUrl, PROJECT, PROJECT_DESCRIPTION, TEAM } from '../content/team';
import { ExternalIcon, GitHubIcon } from '../components/Icons';
import { ScrollRegion } from '../components/ScrollRegion';
import { LABEL_COLORS } from '../lib/colors';
import { LABEL_TEXT } from '../lib/models';
import { officialRow, research } from '../lib/research';

const REFS: { cite: string; href: string }[] = [
  { cite: 'Ramakrishnan D. et al. A large open access dataset of brain metastasis 3D segmentations on MRI with clinical and imaging information. Scientific Data 11, 254 (2024).', href: 'https://doi.org/10.1038/s41597-024-03021-9' },
  { cite: 'Ramakrishnan D., Jekel L., Chadha S., … Aboian M. (2023). A Large Open Access Dataset of Brain Metastasis 3D Segmentations on MRI with Clinical and Imaging Feature Information (Version 1) [Dataset]. The Cancer Imaging Archive (PRETREAT-METSTOBRAIN-MASKS).', href: 'https://doi.org/10.7937/6be1-r748' },
  { cite: 'Buchner J. A. et al. Identifying core MRI sequences for reliable automatic brain metastasis segmentation. Radiotherapy and Oncology 188, 109901 (2023).', href: 'https://pubmed.ncbi.nlm.nih.gov/37678623/' },
  { cite: 'Ronneberger O., Fischer P., Brox T. U-Net: Convolutional networks for biomedical image segmentation. MICCAI 2015.', href: 'https://arxiv.org/abs/1505.04597' },
  { cite: 'He K., Zhang X., Ren S., Sun J. Deep residual learning for image recognition. CVPR 2016.', href: 'https://arxiv.org/abs/1512.03385' },
  { cite: 'Ottesen J. A. et al. 2.5D and 3D segmentation of brain metastases with deep learning on multinational MRI data. Frontiers in Neuroinformatics (2022). Met-Seg.', href: 'https://doi.org/10.3389/fninf.2022.1056068' },
  { cite: 'Pflüger I. et al. Automated detection and quantification of brain metastases on clinical MRI data using artificial neural networks. Neuro-Oncology Advances (2022). HD-BM.', href: 'https://doi.org/10.1093/noajnl/vdac138' },
  { cite: 'Isensee F. et al. nnU-Net: a self-configuring method for deep learning-based biomedical image segmentation. Nature Methods (2021).', href: 'https://doi.org/10.1038/s41592-020-01008-z' },
  { cite: 'Zhang Y. et al. mmFormer (authors’ implementation) and Shi J.-J. et al. M2FTrans (authors’ implementation), used in a cross-dataset transfer pilot.', href: 'https://github.com/YaoZhang93/mmFormer' },
  { cite: 'NiiVue, the WebGL viewer used on this site.', href: 'https://github.com/niivue/niivue' },
  { cite: 'NiiVue copyright and BSD 2-Clause licence.', href: 'licenses/niivue-BSD.txt' },
  ...(import.meta.env.PROD ? [{ cite: 'Bundled JavaScript libraries and software licence notices.', href: 'licenses/bundled-software.txt' }] : []),
  { cite: 'Fraunces and Inter typefaces, SIL Open Font License 1.1, bundled with this site (licence text in /licenses/fonts-OFL.txt).', href: 'licenses/fonts-OFL.txt' },
];

const SETTINGS: [string, string][] = [
  ['Data', '200 patients, each with T1, T1 after contrast, T2 and FLAIR scans and expert labels 1 (non-enhancing / necrotic core), 2 (edema) and 3 (enhancing tumor). Public collection from The Cancer Imaging Archive.'],
  ['Preprocessing', 'Each volume is clipped at the 0.5th and 99.5th percentiles of its non-zero voxels and standardised (z-score).'],
  ['Model input', 'Axial slices, one at a time. The baselines read the FLAIR slice resized to 160 × 160 pixels; the multitask model reads FLAIR, T1c and T2 as three channels at 240 × 240.'],
  ['Starting point', 'An ImageNet-pretrained ResNet50 encoder, first adapted to the three MRI sequences with a whole-tumor output. The final stage starts from that model.'],
  ['Final training stage', 'Ten epochs with AdamW. Learning rates 3e-6 (last encoder stage), 4e-5 (decoder) and 1e-4 (the two new outputs); weight decay 1e-4. Each epoch draws 20 slices per patient: full slices and zoomed crops centred on annotated core or edema, background slices, and bright T1c areas without annotated tumor as hard negatives.'],
  ['Loss', 'Binary cross-entropy plus an overlap loss for each output, weighted 1 (whole tumor), 0.75 (tumor core) and 0.35 (edema).'],
  ['Selection', `Epoch ${research.lock.epoch}, blend ${research.lock.auxBlend} and threshold ${research.lock.threshold} were chosen on the validation patients (Dice ${research.lock.validationDiceBeforeTest.toFixed(3)}) before the test patients were opened. Nothing was tuned on the test set.`],
];

export function About() {
  const p = officialRow('proposed'), s = officialRow('scratch');
  const { split } = research;
  const boot = research.provenance.bootstrap;
  const hasProject = Object.values(PROJECT).some(Boolean);

  return (
    <article className="paper wide about">
      <header className="hero">
        <h1>Teaching a network to outline brain metastases on MRI, and finding where it still fails.</h1>
        <p className="lede">A graduate computer-vision project on multimodal MRI segmentation, built around real scans you can explore.</p>
        <div className="glance">
          <div><h2>The problem</h2><p>Brain metastases are tumors that spread to the brain from cancer elsewhere. A scan can hold one large lesion or many tiny ones, and each has to be outlined.</p></div>
          <div><h2>Our approach</h2><p>A U-Net with a ResNet50 encoder pretrained on photographs. It reads three MRI sequences at once and also predicts tumor core and edema.</p></div>
          <div><h2>What we found</h2><p>A mean Dice of {p.meanDice.toFixed(3)} on 30 held-out patients, against {s.meanDice.toFixed(3)} for a plain U-Net. It finds {p.smallCovered} of {p.smallRegions} small regions: better, not reliable.</p>
            <p className="links"><Link className="text-link" to="/results">See the results <span aria-hidden="true">→</span></Link><Link className="text-link" to="/">Explore the scans <span aria-hidden="true">→</span></Link></p></div>
        </div>
      </header>

      <section className="spread">
        <div className="margin">
          <h2>What does segmentation predict?</h2>
          <p>Classification answers “is there a metastasis?”, detection answers “where?”, and segmentation outlines every lesion voxel by voxel.</p>
          <ul className="label-key">
            {([1, 2, 3] as const).map((l) => <li key={l}><i style={{ background: LABEL_COLORS[l].hex }} aria-hidden="true" /><b>Label {l}</b> {LABEL_TEXT[l]}</li>)}
          </ul>
          <p className="caption">The <b>whole tumor</b> target is labels 1, 2 and 3 together, so it includes edema. The <b>tumor core</b> target is labels 1 and 3. Models are always scored against the target they predict.</p>
        </div>
        <div className="figure"><TaskExplorer /></div>
      </section>

      <section>
        <div className="section-head">
          <h2>Four MRI sequences, one patient.</h2>
          <p className="lede">Each sequence highlights different tissue. The model has to learn which combinations point to a lesion.</p>
        </div>
        <ModalityStrip />
      </section>

      <section>
        <div className="section-head">
          <h2>From a basic U-Net to a multimodal, multitask model.</h2>
          <p className="lede">We added one idea at a time: pretrained features, fine-tuning, then more inputs and more outputs.</p>
        </div>
        <ProgressionLadder />
      </section>

      <section>
        <div className="section-head">
          <h2>How the multitask ResNet50 makes a prediction.</h2>
        </div>
        <ScrollRegion className="arch-scroll" label="Diagram of the multitask ResNet50 architecture"><ArchitectureDiagram /></ScrollRegion>
        <ol className="arch-steps">{ARCHITECTURE_TEXT.map((t) => <li key={t}>{t}</li>)}</ol>
        <p className="caption">During training all three outputs are supervised. At prediction time the two auxiliary outputs are not discarded: they are fused with the main output as shown. The diagram shows the data path only; it does not show activations or confidence.</p>
        <div className="spread sim-spread">
          <div className="margin">
            <h3>Try the fusion rule</h3>
            <p>Move the three outputs for one pixel and watch how the final label is decided. The two auxiliary outputs can tip a pixel that the main output alone leaves just below the threshold.</p>
          </div>
          <div className="figure"><FusionSimulator /></div>
        </div>
      </section>

      <section>
        <div className="section-head">
          <h2>One split, made once, by patient.</h2>
        </div>
        <SplitDiagram train={split.train} validation={split.validation} test={split.test} />
        <ol className="steps">
          <li><b>Train</b> on the {split.train} training patients.</li>
          <li><b>Choose</b> the epoch, blend and threshold on the {split.validation} validation patients.</li>
          <li><b>Lock</b> the model and settings.</li>
          <li><b>Test</b> once on the {split.test} held-out patients: Dice and IoU per patient, plus how many annotated regions are detected.</li>
        </ol>
        <p className="caption">The test patients were held out from every modelling decision but come from the same public collection, so the results describe one dataset. Intervals are patient-level bootstraps ({boot.resamples.toLocaleString('en-US')} resamples, seed {boot.seed}).</p>
      </section>

      <section>
        <div className="section-head">
          <h2>Why small regions remain difficult.</h2>
        </div>
        <div className="split-two">
          <SmallToScale />
          <ul className="reasons">
            <li><b>Few voxels.</b> A region under 100 voxels is about 6 mm across or less, so a slice shows only a handful of its voxels.</li>
            <li><b>Weak evidence.</b> A tiny lesion shares its voxels with the tissue around it, and its signal can be faint on any one sequence.</li>
            <li><b>Resolution.</b> The baselines shrink each slice to 160 × 160 pixels before reading it; the multitask model reads 240 × 240.</li>
            <li><b>Dice hides them.</b> Large tumors dominate the overlap score, so a good Dice can coexist with missed small regions. That is why we also count detected regions.</li>
          </ul>
        </div>
      </section>

      <section className="spread limits">
        <div className="margin">
          <h2>Limitations</h2>
          <p>What these results can and cannot say.</p>
        </div>
        <div className="figure">
          <ul>
            <li>One public dataset and a test group of 30 patients. The uncertainty is wide, and the results say nothing about other scanners, hospitals or tumor types.</li>
            <li>The validation patients were reused many times to choose settings, so scores on them, including the ensembles and refinements, are optimistic and are not test results.</li>
            <li>Connected regions of the annotation stand in for individual lesions. Detection means overlapping at least 5% of a region, not a clinical definition of a found lesion.</li>
            <li>The external models were run with published weights and adapted inputs on a few training-partition patients. They are not a fair comparison.</li>
            <li>This is a research demonstration. It is not a medical device and makes no claim of clinical usefulness.</li>
          </ul>
        </div>
      </section>

      <section className="more spread">
        <div className="margin">
          <h2>Details</h2>
          <p>Methods, metric definitions and references.</p>
        </div>
        <div className="figure">
        <details>
          <summary>Methods in detail</summary>
          <div className="body"><dl className="settings">{SETTINGS.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></div>
        </details>
        <details>
          <summary>Metric definitions</summary>
          <div className="body"><dl className="settings">
            <div><dt>Dice</dt><dd>2 × (overlap of prediction and expert) ÷ (size of prediction + size of expert). 0 means no overlap, 1 means identical.</dd></div>
            <div><dt>IoU</dt><dd>Overlap ÷ union of the two masks. IoU is always at or below Dice for the same masks.</dd></div>
            <div><dt>Mean patient Dice</dt><dd>Dice is computed on each patient’s whole 3D scan and then averaged over patients; it is not pooled over voxels.</dd></div>
            <div><dt>Region detected</dt><dd>Regions are 26-connected sets of annotated voxels; “small” means fewer than 100 voxels. A region is detected when the prediction covers at least 5% of it.</dd></div>
            <div><dt>Error map</dt><dd>Correct overlap (true positive), extra prediction (false positive) and missed annotation (false negative).</dd></div>
          </dl></div>
        </details>
        <details>
          <summary>Data source, licence and changes</summary>
          <div className="body">
            <p>The scans, expert annotations and the 200-patient collection come from <b>PRETREAT-METSTOBRAIN-MASKS</b> on The Cancer Imaging Archive, released under the <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer noopener">Creative Commons Attribution 4.0 licence (CC BY 4.0)</a>. Data citation: Ramakrishnan D., Jekel L., Chadha S., … Aboian M. (2023), <i>A Large Open Access Dataset of Brain Metastasis 3D Segmentations on MRI with Clinical and Imaging Feature Information (Version 1)</i>, The Cancer Imaging Archive, <a href="https://doi.org/10.7937/6be1-r748" target="_blank" rel="noreferrer noopener">doi:10.7937/6be1-r748</a>. Original publication: Ramakrishnan D. et al., <i>Scientific Data</i> 11, 254 (2024), <a href="https://doi.org/10.1038/s41597-024-03021-9" target="_blank" rel="noreferrer noopener">doi:10.1038/s41597-024-03021-9</a>.</p>
            <p>Changes made here: eight patients were selected and renamed DEMO-01 to DEMO-08; the files were re-exported without resampling, with the header text replaced and the MRI stored as 16-bit integers instead of 32-bit floats (identical values, checked voxel by voxel); prediction masks from the models on the Results page were added. The data are shown for research and teaching and are not for clinical use. <a href={`${import.meta.env.BASE_URL}licenses/demo-data-notice.txt`} target="_blank" rel="noreferrer noopener">Full notice</a>.</p>
          </div>
        </details>
        <details>
          <summary>References</summary>
          <div className="body"><ol className="refs">{REFS.map((r) => <li key={r.href}>{r.cite} <a href={r.href.startsWith('http') ? r.href : `${import.meta.env.BASE_URL}${r.href}`} target={r.href.startsWith('http') ? '_blank' : undefined} rel="noreferrer noopener">Link</a></li>)}</ol>
          <p className="caption">Links open the publishers’ pages; nothing from this site, including the scans, is sent to them.</p></div>
        </details>
        </div>
      </section>

      <section className="team spread">
        <div className="margin"><h2>Team</h2></div>
        <div className="figure">
        <ul className="people">
          {TEAM.map((t) => (
            <li key={t.github}>
              <b>{t.name}</b>
              <span className="role">{t.role}</span>
              <a className="gh" href={githubUrl(t)} target="_blank" rel="noopener noreferrer" aria-label={`${t.name} on GitHub, ${t.github} (opens in a new tab)`}>
                <GitHubIcon />
                <span>{t.github}</span>
                <ExternalIcon />
              </a>
            </li>
          ))}
        </ul>
        <p className="project-line">{hasProject ? `${[PROJECT.course, PROJECT.institution, PROJECT.term].filter(Boolean).join(' · ')}${PROJECT.instructor ? ` · Instructor: ${PROJECT.instructor}` : ''}. ` : ''}{PROJECT_DESCRIPTION}</p>
        <p className="project-line">Source code and notices: <a href={SITE.repository} target="_blank" rel="noreferrer noopener">github.com/Dhyey-Patel28/brainmets</a>. Live site: <a href={`${SITE.url}/`}>brainmets.vercel.app</a>.</p>
        {ACKNOWLEDGMENTS.length > 0 && <ul className="thanks">{ACKNOWLEDGMENTS.map((a) => <li key={a}>{a}</li>)}</ul>}
        <p className="caption">{AI_ASSISTANCE} Upstream authors retain attribution for the external models and weights.</p>
        </div>
      </section>
    </article>
  );
}
