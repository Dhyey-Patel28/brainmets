"""Existing resized-grid and native-grid notebook metrics."""

import numpy as np
from scipy.ndimage import label as connected_components


def binary_metrics(pred, reference):
    prediction = pred.bool()
    target = reference.bool()
    intersection = int((prediction & target).sum().item())
    predicted = int(prediction.sum().item())
    annotated = int(target.sum().item())
    total = predicted + annotated
    union = total - intersection
    return dict(
        dice=1.0 if total == 0 else 2 * intersection / total,
        iou=1.0 if union == 0 else intersection / union,
        pred_voxels=predicted,
        truth_voxels=annotated,
    )


def native_metrics(pred, truth):
    inter = int((pred & truth).sum())
    total = int(pred.sum()) + int(truth.sum())
    union = int((pred | truth).sum())
    return (1.0 if total == 0 else 2 * inter / total, 1.0 if union == 0 else inter / union)


def overlap_component_stats(pred, truth):
    # 26-connected 3D ground-truth components. A lesion is counted detected if
    # it overlaps at least one predicted voxel. This is a lenient metric.
    structure = np.ones((3, 3, 3), dtype=np.uint8)
    gt_cc, gt_n = connected_components(truth, structure=structure)
    pred_cc, pred_n = connected_components(pred, structure=structure)
    detected = sum(bool(np.any(pred[gt_cc == k])) for k in range(1, gt_n + 1))
    fp_components = sum(not np.any(truth[pred_cc == k]) for k in range(1, pred_n + 1))
    return int(gt_n), int(detected), int(fp_components)


overlap_components = overlap_component_stats
