"""Mandatory on-server storage and real-GPU resume tests; no held-out data."""
import os
from pathlib import Path
import tempfile
import torch

from checkpoint_io import publish, verify


def storage_800mib(scratch, persistent):
    """Write and read ~800 MiB through the exact scratch-to-persistent path."""
    scratch, persistent = Path(scratch), Path(persistent)
    scratch.mkdir(parents=True, exist_ok=True); persistent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='nb53-storage-', dir=persistent) as pdir, \
         tempfile.TemporaryDirectory(prefix='nb53-storage-', dir=scratch) as sdir:
        print('Starting mandatory ~800 MiB synthetic checkpoint test on actual persistent storage.', flush=True)
        payload = torch.zeros(200 * 1024 * 1024, dtype=torch.float32)
        state = {'network_weights': {'synthetic': payload},
                 'optimizer_state': {'state': {}, 'param_groups': [{'lr': 0.01}]},
                 'grad_scaler_state': {'scale': 65536.0}, 'logging': {}, 'current_epoch': 1,
                 'init_args': {}, 'trainer_name': 'Synthetic', 'inference_allowed_mirroring_axes': None}
        latest = Path(pdir) / 'checkpoint_latest.pth'
        publish(lambda path: torch.save(state, path), latest, sdir, 1)
        size = latest.stat().st_size
        if not 775 * 2**20 <= size <= 825 * 2**20: raise RuntimeError('Storage test did not use the intended checkpoint size')
        restored = verify(latest, 1)
        if restored['network_weights']['synthetic'].numel() != payload.numel():
            raise RuntimeError('Storage test restored a different tensor')
        print(f'Persistent storage test passed: {size / 2**20:.2f} MiB.', flush=True)
        return size
