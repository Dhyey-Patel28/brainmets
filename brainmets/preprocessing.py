"""Existing baseline preprocessing, factored for synthetic checks."""
import numpy as np


def normalize_flair(volume):
    """Match the scratch U-Net notebook's nonzero-voxel normalization."""
    v = np.asarray(volume, dtype=np.float32)
    inside = np.isfinite(v) & (v != 0)
    if not inside.any():
        return np.zeros_like(v, dtype=np.float32)
    lo, hi = np.percentile(v[inside], (0.5, 99.5))
    if hi <= lo:
        return np.zeros_like(v, dtype=np.float32)
    clipped = np.clip(np.nan_to_num(v, nan=0, posinf=float(hi), neginf=float(lo)), lo, hi)
    standardized = (clipped - clipped[inside].mean()) / max(float(clipped[inside].std()), 1e-6)
    standardized[~inside] = 0
    return standardized.astype(np.float32)
