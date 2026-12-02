"""Verified, atomic checkpoint publication and explicit fallback recovery.

Only load checkpoints created by this private experiment: PyTorch pickle loading
can execute code. Temporary files use unique names and are removed on failure.
"""
import hashlib
import errno
import os
from pathlib import Path
import shutil
import tempfile
import time
import zipfile

import torch

REQUIRED = {'network_weights', 'optimizer_state', 'grad_scaler_state', 'logging',
            'current_epoch', 'init_args', 'trainer_name', 'inference_allowed_mirroring_axes'}


def log(message, started=None):
    elapsed = '' if started is None else f' ({time.monotonic() - started:.1f}s elapsed)'
    print('[checkpoint] ' + message + elapsed, flush=True)


def digest(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(8 * 1024 * 1024), b''): h.update(block)
    return h.hexdigest()


def sync_directory(path):
    if os.name == 'nt': return
    fd = os.open(str(path), os.O_RDONLY | getattr(os, 'O_DIRECTORY', 0))
    try: os.fsync(fd)
    finally: os.close(fd)


def _atomic_replace(source, target):
    os.replace(source, target)


def _copy_synced(source, target):
    with open(source, 'rb') as src, open(target, 'wb') as dst:
        shutil.copyfileobj(src, dst, length=8 * 1024 * 1024)
        dst.flush()
        os.fsync(dst.fileno())


def _unique(directory, prefix):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(prefix=prefix, suffix='.tmp', dir=str(directory))
    os.close(fd)
    return Path(name)


def verify(path, expected_epoch=None, require_scaler=True):
    """Check every ZIP member and deserialize the complete training state."""
    path = Path(path)
    try:
        with zipfile.ZipFile(path) as archive:
            bad = archive.testzip()
            if bad is not None: raise ValueError('ZIP CRC mismatch at ' + bad)
        state = torch.load(str(path), map_location='cpu', weights_only=False)
        if not isinstance(state, dict) or not REQUIRED.issubset(state):
            raise ValueError('Missing required nnU-Net training state')
        epoch = state['current_epoch']
        if isinstance(epoch, bool) or not isinstance(epoch, int) or not 1 <= epoch <= 1000:
            raise ValueError('Invalid completed epoch')
        if expected_epoch is not None and epoch != expected_epoch:
            raise ValueError(f'Expected epoch {expected_epoch}, got {epoch}')
        if not isinstance(state['network_weights'], dict) or not state['network_weights']:
            raise ValueError('Missing network weights')
        opt = state['optimizer_state']
        if not isinstance(opt, dict) or not {'state', 'param_groups'}.issubset(opt) or not opt['param_groups']:
            raise ValueError('Missing optimizer state or parameter groups')
        if require_scaler and (not isinstance(state['grad_scaler_state'], dict) or not state['grad_scaler_state']):
            raise ValueError('Missing CUDA gradient scaler state')
        if not isinstance(state['logging'], dict) or not isinstance(state['init_args'], dict):
            raise ValueError('Invalid logger or trainer initialization state')
        return state
    except Exception as exc:
        raise ValueError(f'Checkpoint failed verification: {path.name}: {exc}') from exc


def _stage_verified(source, destination, expected_hash):
    temp = _unique(destination.parent, '.nb53-stage-')
    try:
        _copy_synced(source, temp)
        if digest(temp) != expected_hash: raise ValueError('Persistent staging SHA-256 mismatch')
        return temp
    except BaseException:
        temp.unlink(missing_ok=True)
        raise


def _stage_previous(source, destination, expected_hash):
    """Stage the old latest without replacing the existing previous yet."""
    temp = _unique(destination.parent, '.nb53-stage-')
    try:
        temp.unlink()
        try:
            os.link(source, temp)
            sync_directory(destination.parent)
        except OSError as exc:
            if exc.errno not in (errno.EXDEV, errno.EPERM, errno.EACCES, errno.ENOSYS,
                                 getattr(errno, 'EOPNOTSUPP', 95), getattr(errno, 'ENOTSUP', 95)):
                raise
            _copy_synced(source, temp)
        if digest(temp) != expected_hash: raise ValueError('Previous staging SHA-256 mismatch')
        return temp
    except BaseException:
        temp.unlink(missing_ok=True)
        raise


def publish(writer, latest, scratch, epoch):
    """Save locally, verify, stage on persistent storage and atomically publish."""
    latest, scratch = Path(latest), Path(scratch)
    previous = latest.with_name('checkpoint_previous.pth')
    started = time.monotonic()
    local = _unique(scratch, '.nb53-local-')
    staged = backup_stage = None
    try:
        log(f'epoch {epoch}: serializing to local scratch', started)
        writer(str(local))
        with local.open('r+b') as f:
            f.flush(); os.fsync(f.fileno())
        log(f'epoch {epoch}: verifying ZIP and deserializing local checkpoint', started)
        verify(local, epoch)
        new_hash = digest(local)
        if latest.exists():
            old_state = verify(latest)
            if old_state['current_epoch'] + 1 != epoch:
                raise ValueError('New checkpoint is not the next epoch after the verified latest')
            del old_state
        elif epoch != 1:
            raise ValueError('First checkpoint of a new run must be epoch 1')
        log(f'epoch {epoch}: copying and hashing persistent staging file', started)
        staged = _stage_verified(local, latest, new_hash)
        if latest.exists():
            log('verifying current checkpoint before preserving it as previous', started)
            old_hash = digest(latest)
            backup_stage = _stage_previous(latest, previous, old_hash)
        log(f'epoch {epoch}: atomically publishing verified latest checkpoint', started)
        _atomic_replace(staged, latest); staged = None
        sync_directory(latest.parent)
        # The previously retained backup remains untouched until new latest is published.
        if backup_stage is not None:
            _atomic_replace(backup_stage, previous); backup_stage = None
            sync_directory(latest.parent)
        log(f'epoch {epoch}: published {latest.stat().st_size / 2**20:.1f} MiB', started)
    finally:
        for path in (local, staged, backup_stage):
            if path is not None: path.unlink(missing_ok=True)


def recover(latest, started_marker):
    """Return verified state; explicitly restore previous if latest is corrupt."""
    latest = Path(latest); previous = latest.with_name('checkpoint_previous.pth')
    if not latest.exists() and not previous.exists():
        remnants = list(latest.parent.glob('checkpoint*.pth*')) if latest.parent.exists() else []
        if Path(started_marker).exists() or remnants:
            raise RuntimeError('Training was started but no verified checkpoint exists; refusing to restart from zero')
        return None
    try:
        if not latest.exists(): raise FileNotFoundError('latest missing')
        return verify(latest)
    except (ValueError, OSError) as exc:
        log(f'Latest checkpoint is unavailable or corrupt ({exc}); checking previous checkpoint')
    if not previous.exists(): raise RuntimeError('Latest checkpoint invalid and no previous checkpoint exists')
    try:
        previous_state = verify(previous)
        previous_hash = digest(previous)
        stage = _stage_verified(previous, latest, previous_hash)
        try:
            _atomic_replace(stage, latest)
            sync_directory(latest.parent)
        finally: stage.unlink(missing_ok=True)
        log(f'RECOVERED previous verified checkpoint at epoch {previous_state["current_epoch"]}; later work will be repeated')
        return previous_state
    except Exception as exc:
        raise RuntimeError('Previous checkpoint recovery failed; refusing to restart from zero') from exc


def publish_milestone(latest, milestone, scratch, epoch):
    """Publish a verified immutable milestone via local scratch and NFS staging."""
    latest, milestone = Path(latest), Path(milestone)
    started = time.monotonic()
    verify(latest, epoch)
    source_hash = digest(latest)
    if milestone.exists():
        verify(milestone, epoch)
        if digest(milestone) != source_hash: raise ValueError('Existing milestone differs from latest')
        return
    local = _unique(scratch, '.nb53-milestone-'); stage = None
    try:
        log(f'epoch {epoch}: staging milestone through local scratch', started)
        _copy_synced(latest, local)
        if digest(local) != source_hash: raise ValueError('Local milestone copy hash mismatch')
        verify(local, epoch)
        stage = _stage_verified(local, milestone, source_hash)
        _atomic_replace(stage, milestone); stage = None
        sync_directory(milestone.parent)
        log(f'epoch {epoch}: milestone published', started)
    finally:
        local.unlink(missing_ok=True)
        if stage is not None: stage.unlink(missing_ok=True)
