"""Load project state dictionaries without modifying checkpoint files."""

from contextlib import nullcontext
import torch


def load_checkpoint(path, map_location='cpu'):
    """Load weights-only project checkpoints, allowing TorchVersion when supported."""
    safe_globals = getattr(torch.serialization, 'safe_globals', None)
    if safe_globals is not None:
        from torch.torch_version import TorchVersion

        context = safe_globals([TorchVersion])
    else:
        context = nullcontext()
    with context:
        return torch.load(path, map_location=map_location, weights_only=True)
