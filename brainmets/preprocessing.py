"""MRI intensity preprocessing and axial training slice selection."""

import numpy as np


def normalize_mri(volume):
    """Clip at the 0.5th and 99.5th percentiles of finite nonzero voxels, then z-score."""
    image = np.asarray(volume, dtype=np.float32)
    foreground = np.isfinite(image) & (image != 0)
    if not foreground.any():
        return np.zeros_like(image, dtype=np.float32)

    lower, upper = np.percentile(image[foreground], (0.5, 99.5))
    if upper <= lower:
        return np.zeros_like(image, dtype=np.float32)

    finite_image = np.nan_to_num(image, nan=0, posinf=float(upper), neginf=float(lower))
    clipped = np.clip(finite_image, lower, upper)
    values = clipped[foreground]
    normalized = (clipped - values.mean()) / max(float(values.std()), 1e-6)
    normalized[~foreground] = 0
    return normalized.astype(np.float32)


# Historical callers use the sequence-specific name.
normalize_flair = normalize_mri


def sample_axial_slices(mask, seed, positive_limit, negative_limit):
    """Sample positive slices first and return both groups in anatomical order."""
    area = mask.sum(axis=(0, 1))
    rng = np.random.default_rng(seed)
    selected = []
    for candidates, limit in (
        (np.flatnonzero(area > 0), positive_limit),
        (np.flatnonzero(area == 0), negative_limit),
    ):
        if len(candidates):
            count = min(len(candidates), limit)
            selected.extend(rng.choice(candidates, size=count, replace=False))
    return sorted(int(index) for index in selected)
