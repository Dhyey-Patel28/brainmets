"""3D identities carried through 2D samples for an auxiliary positive-region loss."""
import numpy as np
from scipy import ndimage as ndi
import torch


def build_region_ids(whole):
    """26-connected original-grid IDs and each ID's number of positive axial slices."""
    mask = np.asarray(whole, dtype=bool)
    if mask.ndim != 3:
        raise ValueError('Expected a three-dimensional mask')
    ids, n = ndi.label(mask, structure=np.ones((3, 3, 3), dtype=np.uint8))
    if n >= 2**24:
        raise ValueError('Region IDs must be exactly representable as float32')
    support = np.zeros(n + 1, dtype=np.int32)
    for z in range(mask.shape[2]):
        present = np.unique(ids[:, :, z])
        support[present[present != 0]] += 1
    return ids.astype(np.int32), support


def component_positive_loss(logits, region_ids, slice_support):
    """Visible-region positive Dice, weighted by reciprocal original slice support.

    The denominator is restricted to each visible positive region. It therefore
    does not independently penalize false positives: the unchanged global BCE
    and Dice terms remain responsible for background. IDs are subject-local.
    This is a 2D auxiliary adaptation, not the published 3D CC-DiceCE or BiCC.
    """
    if logits.ndim != 4 or logits.shape[1] != 1 or region_ids.shape != logits.shape:
        raise ValueError('Expected aligned [batch,1,height,width] logits and IDs')
    probs = torch.sigmoid(logits.float())
    labels = region_ids.round().to(torch.int64)
    if torch.any(labels < 0) or torch.any(labels >= len(slice_support)):
        raise ValueError('Invalid subject-local region ID')
    losses, weights = [], []
    for b in range(labels.shape[0]):
        for rid in torch.unique(labels[b]):
            idx = int(rid.item())
            if idx == 0:
                continue
            if int(slice_support[idx]) <= 0:
                raise ValueError('Missing region slice support')
            region = labels[b, 0] == idx
            p = probs[b, 0][region]
            losses.append(1 - (2 * p.sum() + 1) / (p.sum() + p.numel() + 1))
            weights.append(1.0 / int(slice_support[idx]))
    if not losses:
        return logits.float().sum() * 0.0
    # Divide by batch size, NOT by sum(weights): the latter cancels the
    # correction whenever a batch contains only one region. Repeated sampling
    # and overlapping crops can still create unequal total exposure.
    w = torch.as_tensor(weights, device=logits.device, dtype=torch.float32)
    return (torch.stack(losses) * w).sum() / labels.shape[0]


def augment_with_ids(reference, x, y, ids):
    """Apply Notebook 20's exact random transform to masks and integer IDs together."""
    joined = torch.cat([y, ids.float()], dim=1)
    xa, joined = reference.augment(x, joined)
    transformed = joined[:, 3:4].round().to(torch.int64)
    ya = joined[:, :3]
    if not torch.equal(transformed > 0, ya[:, 0:1] > 0.5):
        raise RuntimeError('Transformed component IDs disagree with whole-tumor target')
    return xa, ya, transformed
