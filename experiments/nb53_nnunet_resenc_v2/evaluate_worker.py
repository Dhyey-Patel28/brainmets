"""Run pinned native-grid inference at one prespecified validation milestone."""
import json
import os
import sys
import time
from pathlib import Path

import nibabel as nib
import numpy as np
import torch
import nnunetv2.training.nnUNetTrainer.nnUNetTrainer as upstream

from core import MILESTONES, atomic_json, native_metrics, paired_differences
from train_worker import build_trainer


def evaluate(epoch):
    if epoch not in MILESTONES: raise ValueError('Only prespecified milestones can be evaluated')
    trainer = build_trainer()
    root = Path(trainer.output_folder)
    checkpoint = root / f'checkpoint_epoch_{epoch:04}.pth'
    result_dir = root / f'validation_epoch_{epoch:04}'
    if (result_dir / 'brainmets_metrics.json').is_file():
        print('Milestone evaluation already complete:', epoch)
        return
    roles = json.loads(Path(os.environ['NB53_EXPECTED_ROLES']).read_text(encoding='utf8'))
    started = time.monotonic()
    if result_dir.exists():
        if not all((result_dir / f'{cid}.nii.gz').is_file() for cid in roles['val']):
            raise RuntimeError('Incomplete saved milestone predictions require inspection')
    else:
        state = torch.load(str(checkpoint), map_location='cpu', weights_only=False)
        if state['current_epoch'] != epoch: raise ValueError('Milestone checkpoint epoch mismatch')
        trainer.load_checkpoint(state)
        # The pinned implementation otherwise uses its global default export pool.
        upstream.default_num_processes = 1
        trainer.perform_actual_validation(save_probabilities=False)
        work = root / 'validation'
        work.rename(result_dir)
    gt = Path(os.environ['NB53_EXISTING_PREPARED']) / 'labelsTr'
    rows = []
    for cid in roles['val']:
        pred = nib.as_closest_canonical(nib.load(str(result_dir / f'{cid}.nii.gz')))
        truth = nib.as_closest_canonical(nib.load(str(gt / f'{cid}.nii.gz')))
        if pred.shape != truth.shape or not np.allclose(pred.affine, truth.affine, atol=1e-3, rtol=1e-4):
            raise ValueError('Predicted native-grid geometry differs from validation annotation')
        p, t = np.asarray(pred.dataobj), np.asarray(truth.dataobj)
        if not np.isin(p, [0, 1]).all() or not np.isin(t, [0, 1]).all():
            raise ValueError('Predicted or reference label is not binary')
        rows.append({'patient_id': cid, **native_metrics(p, t)})
    summary = {'mean_dice': float(np.mean([r['dice'] for r in rows])),
               'median_dice': float(np.median([r['dice'] for r in rows])),
               'mean_iou': float(np.mean([r['iou'] for r in rows])),
               'zero_dice': sum(r['dice'] == 0 for r in rows),
               'regions_covered': sum(r['regions_covered'] for r in rows),
               'regions': sum(r['regions'] for r in rows),
               'small_covered': sum(r['small_covered'] for r in rows),
               'small_regions': sum(r['small_regions'] for r in rows),
               'fp_voxels': sum(r['fp_voxels'] for r in rows),
               'fp_components': sum(r['fp_components'] for r in rows),
               'seconds': time.monotonic() - started,
               'reference_only': {'nb52_parent_mean_dice': 0.606391, 'nb52_control_mean_dice': 0.598963,
                                  'nb52_component_mean_dice': 0.596915,
                                  'historical_best_refinement_approximate_mean_dice': 0.6443},
               'note': 'Exploratory validation, not an independent test result; nnU-Net argmax prediction.'}
    summary['region_coverage'] = summary['regions_covered'] / summary['regions'] if summary['regions'] else None
    summary['small_coverage'] = summary['small_covered'] / summary['small_regions'] if summary['small_regions'] else None
    summary['fp_components_per_patient'] = summary['fp_components'] / len(rows)
    comparisons = {}
    baseline_path = os.environ.get('NB53_NB52_RUN_DIR')
    if baseline_path:
        baseline = Path(baseline_path)
        paths = {'parent': baseline / 'parent_validation.json',
                 'control': baseline / 'control/validation_epoch_06.json',
                 'component': baseline / 'component/validation_epoch_06.json'}
        for label, path in paths.items():
            comparisons[label] = paired_differences(json.loads(path.read_text(encoding='utf8'))['patients'], rows)
    atomic_json(result_dir / 'brainmets_metrics.json', {'epoch': epoch, 'summary': summary, 'patients': rows,
                                                        'paired_comparisons': comparisons})
    print(json.dumps(summary, indent=2), flush=True)


if __name__ == '__main__':
    evaluate(int(sys.argv[1]))
