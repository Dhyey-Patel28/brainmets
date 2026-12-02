"""Pinned nnU-Net 2.4.1 strict trainer, invoked as an isolated process on JupyterHub."""
import json
import os
import shutil
import signal
import sys
from pathlib import Path
import time

import numpy as np
import torch
from nnunetv2.training.nnUNetTrainer.nnUNetTrainer import nnUNetTrainer
from nnunetv2.training.dataloading.utils import get_case_identifiers

from core import DATASET_NAME, PLANS_NAME, MILESTONES, checked_split, sha256, atomic_json, resource_report
from schedule import EpochPolynomial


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
        temp = filename + '.tmp'
        super().save_checkpoint(temp)
        os.replace(temp, filename)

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
            if not destination.exists():
                temp = destination.with_suffix('.pth.tmp')
                shutil.copyfile(source, temp)
                os.replace(temp, destination)
            raise StopAtBoundary(f'Completed prespecified milestone {completed}')
        if getattr(self, '_stop_requested', False):
            # Persist the next-epoch cursor, optimizer, scaler, LR schedule and logger.
            self.current_epoch -= 1
            self.save_checkpoint(os.path.join(self.output_folder, 'checkpoint_latest.pth'))
            self.current_epoch += 1
            raise StopAtBoundary(f'Stopped safely after epoch {completed}')


def build_trainer():
    base = Path(os.environ['nnUNet_preprocessed']) / DATASET_NAME
    plans = json.loads((base / (PLANS_NAME + '.json')).read_text(encoding='utf8'))
    dataset_json = json.loads((base / 'dataset.json').read_text(encoding='utf8'))
    trainer = BrainMetsTrainer(plans, '3d_fullres', 0, dataset_json, device=torch.device('cuda'))
    trainer.save_every = 25
    if trainer.num_epochs != 1000: raise ValueError('Expected upstream 1000-epoch schedule')
    trainer.do_split()  # fail closed before creating dataloaders or optimizer
    return trainer


def close_loaders(trainer):
    for name in ('dataloader_train', 'dataloader_val'):
        obj = getattr(trainer, name, None)
        if hasattr(obj, '_finish'): obj._finish()


def train():
    trainer = build_trainer()
    latest = Path(trainer.output_folder) / 'checkpoint_latest.pth'
    if latest.exists():
        # Our own private checkpoint only; 2.4.1 predates torch 2.6's changed default.
        state = torch.load(str(latest), map_location='cpu', weights_only=False)
        trainer.load_checkpoint(state)
        print('Resuming at epoch', trainer.current_epoch, flush=True)
    def stop(_signum, _frame): trainer._stop_requested = True
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    try:
        trainer.run_training()
    except StopAtBoundary as exc:
        print(str(exc), flush=True)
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
    if len(sys.argv) != 2 or sys.argv[1] not in ('train', 'benchmark'):
        raise SystemExit('Usage: train_worker.py train|benchmark')
    {'train': train, 'benchmark': benchmark}[sys.argv[1]]()
