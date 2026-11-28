"""Small training operations shared by the 2D notebook loops."""

import torch


def train_batch(model, optimizer, loss_fn, xb, yb, device, cast_float=False):
    """One original 2D training step, including paired random horizontal flip."""
    xb = xb.to(device, non_blocking=True)
    yb = yb.to(device, non_blocking=True)
    if cast_float:
        xb = xb.float()
        yb = yb.float()
    if torch.rand(()) < 0.5:
        xb = torch.flip(xb, dims=[-1])
        yb = torch.flip(yb, dims=[-1])
    optimizer.zero_grad(set_to_none=True)
    loss = loss_fn(model(xb), yb)
    loss.backward()
    optimizer.step()
    return float(loss.item()), len(xb)


def is_better_checkpoint(dice, loss, best_dice, best_loss):
    return dice > best_dice + 1e-9 or (abs(dice - best_dice) <= 1e-9 and loss < best_loss)
