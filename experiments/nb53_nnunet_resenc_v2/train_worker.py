"""Pinned nnU-Net 2.4.1 strict trainer, invoked as an isolated process on JupyterHub."""
import json
import os
import shutil
import signal
import sys
from pathlib import Path
import time
import threading

import numpy as np
import torch
from nnunetv2.training.nnUNetTrainer.nnUNetTrainer import nnUNetTrainer
from nnunetv2.training.dataloading.utils import get_case_identifiers

from core import DATASET_NAME, PLANS_NAME, MILESTONES, checked_split, sha256, atomic_json, resource_report
from schedule import EpochPolynomial
from checkpoint_io import publish, publish_milestone, recover, sync_directory
from deadline import expired, remaining_seconds


class StopAtBoundary(Exception):
    pass


class BrainMetsTrainer(nnUNetTrainer):
    # Inherit __init__ unchanged: nnU-Net introspects its exact signature.
    def configure_optimizers(self):
        # nnU-Net 2.4.1 passes the removed `verbose` argument to LRScheduler.
        # Keep its exact SGD and epoch-polynomial formula without that API call.
        optimizer = torch.optim.SGD(self.network.parameters(), self.initial_lr, weight_decay=self.weight_decay,
                                    momentum=0.99, nesterov=True)
        return optimizer, EpochPolynomial(optimizer, self.initial_lr, self.num_epochs)

    def do_split(self):
        if self.fold != 0: raise ValueError('Only the original fold 0 is allowed')
        path = Path(self.preprocessed_dataset_folder_base) / 'splits_final.json'
        roles = json.loads(Path(os.environ['NB53_EXPECTED_ROLES']).read_text(encoding='utf8'))
        locked = json.loads(Path(os.environ['NB53_SPLIT_LOCK']).read_text(encoding='utf8'))
        if sha256(path) != locked['fold_file_sha256']:
            raise ValueError('The explicit split is missing or was modified')
        split = json.loads(path.read_text(encoding='utf8'))
        available = get_case_identifiers(self.preprocessed_dataset_folder)
        return checked_split(split, roles['train'], roles['val'], available)

    def save_checkpoint(self, filename):
        # Pseudo-Dice best checkpoints are not prespecified milestone selections.
        if Path(filename).name == 'checkpoint_best.pth': return
        epoch = self.current_epoch + 1
        scratch = Path(os.environ['NB53_CHECKPOINT_SCRATCH'])
        publish(lambda local: super(BrainMetsTrainer, self).save_checkpoint(local), filename, scratch, epoch)

    def on_epoch_end(self):
        super().on_epoch_end()
        completed = self.current_epoch
        if completed == self.num_epochs:
            # Upstream omits latest on the final epoch. Save a resumable state
            # with the exact epoch accounting expected by its checkpoint method.
            self.current_epoch -= 1
            self.save_checkpoint(os.path.join(self.output_folder, 'checkpoint_latest.pth'))
            self.current_epoch += 1
        if completed in MILESTONES:
            source = Path(self.output_folder) / 'checkpoint_latest.pth'
            destination = Path(self.output_folder) / f'checkpoint_epoch_{completed:04}.pth'
            publish_milestone(source, destination, Path(os.environ['NB53_CHECKPOINT_SCRATCH']), completed)
            raise StopAtBoundary(f'Completed prespecified milestone {completed}')
        if getattr(self, '_stop_requested', False):
            # super() has already saved this completed epoch; do not write twice.
            raise StopAtBoundary(f'Stopped safely after epoch {completed}')


def build_trainer():
    base = Path(os.environ['nnUNet_preprocessed']) / DATASET_NAME
    plans = json.loads((base / (PLANS_NAME + '.json')).read_text(encoding='utf8'))
    dataset_json = json.loads((base / 'dataset.json').read_text(encoding='utf8'))
    trainer = BrainMetsTrainer(plans, '3d_fullres', 0, dataset_json, device=torch.device('cuda'))
    trainer.save_every = 1
    if trainer.num_epochs != 1000: raise ValueError('Expected upstream 1000-epoch schedule')
    trainer.do_split()  # fail closed before creating dataloaders or optimizer
    return trainer


def close_loaders(trainer):
    for name in ('dataloader_train', 'dataloader_val'):
        obj = getattr(trainer, name, None)
        if hasattr(obj, '_finish'): obj._finish()


def install_stop_handlers(trainer):
    def stop(_signum, _frame):
        print('Stop requested; checkpointing after the current epoch.', flush=True)
        trainer._stop_requested = True
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)


def load_or_start(trainer, create_marker=True):
    latest = Path(trainer.output_folder) / 'checkpoint_latest.pth'
    marker = latest.parent / 'training_started.marker'
    state = recover(latest, marker)
    if state is not None:
        trainer.load_checkpoint(state)
        print('Resuming at epoch', trainer.current_epoch, flush=True)
    elif create_marker:
        start_marker(marker)
    return state


def start_marker(marker):
    if not marker.exists():
        marker.parent.mkdir(parents=True, exist_ok=True)
        with marker.open('x', encoding='utf8') as f:
            f.write('Training has started. Never restart this run from zero.\n')
            f.flush(); os.fsync(f.fileno())
        sync_directory(marker.parent)


def train():
    if expired():
        print('Graceful deadline already reached; no training started.', flush=True)
        return
    trainer = build_trainer()
    state = load_or_start(trainer, create_marker=False)
    if expired():
        print('Graceful deadline reached while loading; no training started.', flush=True)
        return
    if state is None:
        start_marker(Path(trainer.output_folder) / 'training_started.marker')
    install_stop_handlers(trainer)
    seconds = remaining_seconds()
    timer = None
    if seconds is not None:
        timer = threading.Timer(max(0, seconds), lambda: os.kill(os.getpid(), signal.SIGTERM))
        timer.daemon = True; timer.start()
        print(f'Graceful deadline is in {max(0, seconds)/60:.1f} minutes; the current epoch will finish.', flush=True)
    try:
        trainer.run_training()
    except StopAtBoundary as exc:
        print(str(exc), flush=True)
    finally:
        if timer is not None: timer.cancel()
        close_loaders(trainer)


def _same_state(a, b):
    if torch.is_tensor(a) and torch.is_tensor(b): return torch.equal(a.detach().cpu(), b.detach().cpu())
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(_same_state(a[k], b[k]) for k in a)
    if isinstance(a, (tuple, list)) and isinstance(b, (tuple, list)):
        return len(a) == len(b) and all(_same_state(x, y) for x, y in zip(a, b))
    return a == b


def smoke(expected_start):
    """Two real GPU optimizer steps in each of two isolated, signal-stopped epochs."""
    trainer = build_trainer()
    state = load_or_start(trainer)
    if trainer.current_epoch != expected_start:
        raise RuntimeError(f'Smoke resume expected epoch {expected_start}, got {trainer.current_epoch}')
    if state is not None:
        if not _same_state(state['optimizer_state'], trainer.optimizer.state_dict()):
            raise RuntimeError('Smoke optimizer restoration mismatch')
        if not _same_state(state['grad_scaler_state'], trainer.grad_scaler.state_dict()):
            raise RuntimeError('Smoke gradient scaler restoration mismatch')
        if not _same_state(state['network_weights'], trainer.network.state_dict()):
            raise RuntimeError('Smoke model restoration mismatch')
        print('Smoke verified restored model, optimizer and gradient scaler.', flush=True)
    install_stop_handlers(trainer)
    try:
        trainer.on_train_start()
        trainer.on_epoch_start(); trainer.on_train_epoch_start()
        train_outputs = [trainer.train_step(next(trainer.dataloader_train)) for _ in range(2)]
        trainer.on_train_epoch_end(train_outputs)
        with torch.no_grad():
            trainer.on_validation_epoch_start()
            val_outputs = [trainer.validation_step(next(trainer.dataloader_val))]
            trainer.on_validation_epoch_end(val_outputs)
        os.kill(os.getpid(), signal.SIGTERM)
        try:
            trainer.on_epoch_end()
        except StopAtBoundary:
            pass
        else:
            raise RuntimeError('SIGTERM smoke did not stop at the epoch boundary')
        if trainer.current_epoch != expected_start + 1:
            raise RuntimeError('Smoke epoch accounting mismatch')
    finally:
        close_loaders(trainer)


def benchmark():
    """A few actual optimizer steps on a disposable randomly initialized trainer."""
    trainer = build_trainer()
    try:
        trainer.on_train_start()
        trainer.on_train_epoch_start()
        torch.cuda.reset_peak_memory_stats()
        import psutil
        process = psutil.Process()
        def cpu_seconds():
            total = 0.0
            for proc in [process] + process.children(recursive=True):
                try:
                    times = proc.cpu_times(); total += times.user + times.system
                except psutil.Error: pass
            return total
        wall0, cpu0 = time.monotonic(), cpu_seconds()
        for _ in range(6): trainer.train_step(next(trainer.dataloader_train))
        torch.cuda.synchronize()
        elapsed, cpu = time.monotonic() - wall0, cpu_seconds() - cpu0
        result = {'steps': 6, 'seconds': elapsed, 'seconds_per_step': elapsed / 6,
                  'estimated_training_only_epoch_seconds': elapsed / 6 * trainer.num_iterations_per_epoch,
                  'estimated_training_only_remaining_hours_from_epoch_zero': elapsed / 6 * trainer.num_iterations_per_epoch * 1000 / 3600,
                  'observed_process_tree_cpu_cores_average': cpu / elapsed,
                  'peak_gpu_allocated_gib': torch.cuda.max_memory_allocated() / 2**30,
                  'peak_gpu_reserved_gib': torch.cuda.max_memory_reserved() / 2**30,
                  'note': 'Includes warmup; excludes full patch validation, staging, checkpointing and native inference. CPU includes surviving workers sampled at start/end.'}
        result['resources_after_benchmark'] = resource_report(os.environ['nnUNet_preprocessed'], os.environ['nnUNet_results'])
        print(json.dumps(result, indent=2), flush=True)
        if os.environ.get('NB53_BENCHMARK_FILE'):
            atomic_json(os.environ['NB53_BENCHMARK_FILE'], result)
    finally:
        close_loaders(trainer)


if __name__ == '__main__':
    if len(sys.argv) != 2 or sys.argv[1] not in ('train', 'benchmark', 'smoke-first', 'smoke-resume'):
        raise SystemExit('Usage: train_worker.py train|benchmark|smoke-first|smoke-resume')
    {'train': train, 'benchmark': benchmark, 'smoke-first': lambda: smoke(0),
     'smoke-resume': lambda: smoke(1)}[sys.argv[1]]()
