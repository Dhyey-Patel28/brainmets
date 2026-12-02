"""Loss variants from the original experiment notebooks."""

import torch
import torch.nn.functional as F


def bce_dice_loss(logits, targets):
    bce = F.binary_cross_entropy_with_logits(logits, targets)
    p = torch.sigmoid(logits).flatten(start_dim=1)
    y = targets.flatten(start_dim=1)
    dice = (2 * (p * y).sum(dim=1) + 1) / (p.sum(dim=1) + y.sum(dim=1) + 1)
    return bce + (1 - dice).mean()


def weighted_bce_dice(logits, targets, pos_weight):
    bce = F.binary_cross_entropy_with_logits(
        logits, targets, pos_weight=torch.tensor(pos_weight, device=logits.device)
    )
    p = torch.sigmoid(logits).flatten(start_dim=1)
    y = targets.flatten(start_dim=1)
    dice = (2 * (p * y).sum(dim=1) + 1) / (p.sum(dim=1) + y.sum(dim=1) + 1)
    return bce + (1 - dice).mean()


def resnet18_finetune_loss(logits, targets, pos_weight, loss_name):
    bce = F.binary_cross_entropy_with_logits(
        logits, targets, pos_weight=torch.tensor(pos_weight, device=logits.device)
    )
    p = torch.sigmoid(logits).flatten(start_dim=1)
    y = targets.flatten(start_dim=1)
    if loss_name == 'bce_dice':
        dice = (2 * (p * y).sum(dim=1) + 1) / (p.sum(dim=1) + y.sum(dim=1) + 1)
        return bce + (1 - dice).mean()
    tp = (p * y).sum(dim=1)
    fp = (p * (1 - y)).sum(dim=1)
    fn = ((1 - p) * y).sum(dim=1)
    tversky = (tp + 1) / (tp + 0.3 * fp + 0.7 * fn + 1)
    return 0.5 * bce + (1 - tversky).pow(1.33).mean()


def multimodal_tuning_loss(logits, targets, pos_weight, loss_name):
    bce = F.binary_cross_entropy_with_logits(
        logits, targets, pos_weight=torch.as_tensor(pos_weight, device=logits.device)
    )
    p = torch.sigmoid(logits).flatten(start_dim=1)
    y = targets.flatten(start_dim=1)
    if loss_name == 'bce_dice':
        dice = (2 * (p * y).sum(dim=1) + 1) / (p.sum(dim=1) + y.sum(dim=1) + 1)
        return bce + (1 - dice).mean()
    if loss_name == 'bce_focal_tversky':
        tp = (p * y).sum(dim=1)
        fp = (p * (1 - y)).sum(dim=1)
        fn = ((1 - p) * y).sum(dim=1)
        tversky = (tp + 1) / (tp + 0.30 * fp + 0.70 * fn + 1)
        focal = (1 - tversky).clamp(min=0).pow(1.33)
        return bce + focal.mean()
    raise ValueError(f'Unsupported loss: {loss_name}')


def monai_3d_loss(logits, target, pos_weight):
    bce = F.binary_cross_entropy_with_logits(
        logits.float(), target.float(), pos_weight=torch.as_tensor(pos_weight, device=logits.device)
    )
    prob = torch.sigmoid(logits.float())
    dims = (1, 2, 3, 4)
    inter = (prob * target).sum(dim=dims)
    den = prob.sum(dim=dims) + target.sum(dim=dims)
    soft_dice = (2 * inter + 1) / (den + 1)
    return bce + (1 - soft_dice).mean()
