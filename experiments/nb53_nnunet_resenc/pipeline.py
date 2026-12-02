"""Orchestration for the isolated ResEnc M experiment."""
import importlib.metadata as metadata
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

from core import DATASET_NAME, MILESTONES, atomic_json, load_assignments, resource_report, sha256
from preparation import configure_paths, environment, prepare, plan, preprocess

HERE = Path(__file__).resolve().parent


def inspect_environment(project, dataset, prepared, scratch, persistent):
    import torch
    import torchvision
    if metadata.version('nnunetv2') != '2.4.1': raise RuntimeError('Install nnunetv2==2.4.1 in the dedicated environment')
    if not torch.cuda.is_available(): raise RuntimeError('CUDA GPU unavailable')
    free, total = torch.cuda.mem_get_info()
    if free < 11 * 2**30: raise RuntimeError('At least 11 GiB free GPU memory required; release other kernels and retry')
    scratch, persistent = configure_paths(scratch, persistent)
    for p in (Path(project), Path(dataset), Path(prepared)):
        if not p.is_dir(): raise FileNotFoundError(p)
    load_assignments(project)
    resources = resource_report(scratch, persistent)
    limit = resources.get('cgroup_memory_limit_bytes')
    if limit is None: raise RuntimeError('Container memory limit cannot be measured; inspect cgroup configuration')
    if limit < 12 * 2**30: raise RuntimeError('Container memory limit is below 12 GiB')
    if resources.get('cgroup_memory_current_bytes') is not None and limit - resources['cgroup_memory_current_bytes'] < 6 * 2**30:
        raise RuntimeError('Less than 6 GiB cgroup memory headroom; close other workloads before proceeding')
    if resources['persistent_free_bytes'] < 10 * 2**30: raise RuntimeError('Need at least 10 GiB persistent free space')
    report = {'python': sys.version, 'nnunetv2': metadata.version('nnunetv2'),
              'torch': torch.__version__, 'torchvision': torchvision.__version__, 'cuda': torch.version.cuda,
              'gpu': torch.cuda.get_device_name(0), 'gpu_free_gib': free / 2**30,
              'gpu_total_gib': total / 2**30, 'resources': resources}
    report['dependencies'] = {d.metadata['Name']: d.version for d in metadata.distributions()}
    print(json.dumps(report, indent=2), flush=True)
    return report


def run_checked(cmd, env):
    print('Running:', ' '.join(map(str, cmd)), flush=True)
    subprocess.run([str(x) for x in cmd], env=env, cwd=HERE, check=True)


def integration_test(scratch, persistent):
    env = environment(Path(scratch), Path(persistent))
    env['NB53_RUN_INTEGRATION'] = '1'
    run_checked([sys.executable, '-m', 'pytest', '-q', str(HERE / 'test_nnunet_integration.py')], env)


def initialize(project, dataset, prepared, scratch, persistent):
    report = inspect_environment(project, dataset, prepared, scratch, persistent)
    scratch, persistent = configure_paths(scratch, persistent)
    scratch.mkdir(parents=True, exist_ok=True); (scratch / 'temporary').mkdir(exist_ok=True)
    persistent.mkdir(parents=True, exist_ok=True)
    protected = {'environment': {k: report[k] for k in ('python', 'nnunetv2', 'torch', 'torchvision', 'cuda', 'gpu', 'dependencies')},
                 'code_sha256': {p.name: sha256(p) for p in HERE.glob('*.py')}, 'epochs': 1000,
                 'milestones': list(MILESTONES), 'dataset': DATASET_NAME}
    path = persistent / 'experiment_config.json'
    if path.exists() and json.loads(path.read_text(encoding='utf8')) != protected:
        raise RuntimeError('Existing run configuration differs; use the original software/code or a new run directory')
    if not path.exists(): atomic_json(path, protected)
    if not (persistent / 'environment_freeze.txt').exists():
        with (persistent / 'environment_freeze.txt').open('w', encoding='utf8') as f:
            subprocess.run([sys.executable, '-m', 'pip', 'freeze', '--all'], stdout=f, check=True)
    integration_test(scratch, persistent)
    ctx = prepare(project, dataset, prepared, scratch, persistent)
    plan(ctx)
    preprocess(ctx, sample_only=True)
    preprocess(ctx)
    return ctx


def execute(ctx, stop_after=1000, nb52_run_dir=None):
    import torch
    if stop_after not in MILESTONES: raise ValueError('stop_after must be a prespecified milestone')
    env = environment(ctx['scratch'], ctx['persistent'])
    env['NB53_EXPECTED_ROLES'] = str(ctx['persistent'] / 'expected_roles.json')
    env['NB53_SPLIT_LOCK'] = str(ctx['persistent'] / 'split_verification.json')
    env['NB53_EXISTING_PREPARED'] = str(ctx['existing'])
    if nb52_run_dir: env['NB53_NB52_RUN_DIR'] = str(nb52_run_dir)
    benchmark_flag = ctx['persistent'] / 'benchmark_complete.json'
    if not benchmark_flag.exists():
        # Separate output root prevents benchmark weights from becoming the experiment's initialization.
        benv = {**env, 'nnUNet_results': str(ctx['persistent'] / 'benchmark'),
                'NB53_BENCHMARK_FILE': str(ctx['persistent'] / 'benchmark_results.json')}
        run_checked([sys.executable, HERE / 'train_worker.py', 'benchmark'], benv)
        atomic_json(benchmark_flag, {'status': 'completed; detailed measured output is in notebook log'})
    root = (ctx['persistent'] / 'results' / DATASET_NAME /
            'BrainMetsTrainer__nnUNetResEncUNetMPlans__3d_fullres' / 'fold_0')
    latest = root / 'checkpoint_latest.pth'
    while True:
        completed = 0
        if latest.is_file():
            completed = int(torch.load(str(latest), map_location='cpu', weights_only=False)['current_epoch'])
        for epoch in MILESTONES:
            checkpoint = root / f'checkpoint_epoch_{epoch:04}.pth'
            metrics = root / f'validation_epoch_{epoch:04}' / 'brainmets_metrics.json'
            if epoch == completed and not checkpoint.exists():
                temp = checkpoint.with_suffix('.pth.tmp')
                shutil.copyfile(latest, temp)
                os.replace(temp, checkpoint)
            if epoch < completed and not checkpoint.is_file():
                raise RuntimeError(f'Prespecified milestone {epoch} checkpoint is missing; refusing to skip it')
            if checkpoint.is_file() and not metrics.is_file():
                run_checked([sys.executable, HERE / 'evaluate_worker.py', str(epoch)], env)
        if completed >= stop_after:
            print(f'Stopped at completed epoch {completed}.', flush=True); return
        run_checked([sys.executable, HERE / 'train_worker.py', 'train'], env)
        if not latest.is_file(): raise RuntimeError('Training exited without a resumable checkpoint')
        after = int(torch.load(str(latest), map_location='cpu', weights_only=False)['current_epoch'])
        if after <= completed: raise RuntimeError('Training exited without completing another epoch')
        state = torch.load(str(latest), map_location='cpu', weights_only=False)
        logging = state.get('logging', {})
        starts, ends = logging.get('epoch_start_timestamps', []), logging.get('epoch_end_timestamps', [])
        durations = [b - a for a, b in zip(starts, ends) if a is not None and b is not None]
        if durations:
            average = sum(durations[-5:]) / len(durations[-5:])
            runtime = {'epoch': after, 'recent_epoch_seconds': durations[-5:], 'recent_mean_seconds': average,
                       'estimated_remaining_hours': (1000 - after) * average / 3600,
                       'note': 'Epoch mean includes internal patch validation but excludes milestone native-volume evaluation and possible restarts.'}
            atomic_json(ctx['persistent'] / 'runtime_estimate.json', runtime)
            print('Runtime estimate:', json.dumps(runtime), flush=True)
        if after not in MILESTONES:
            print('Training stopped at a signal-requested boundary; rerun to resume.', flush=True); return
