"""Orchestration for the isolated ResEnc M experiment."""
import importlib.metadata as metadata
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from contextlib import contextmanager

from core import DATASET_NAME, MILESTONES, atomic_json, load_assignments, resource_report, sha256
from preparation import configure_paths, environment, prepare, plan, preprocess
from checkpoint_io import recover, verify, publish_milestone
from deadline import expired

HERE = Path(__file__).resolve().parent
_LOCK_FD = None


def assert_distinct_scratch(ctx):
    """Refuse a remote or same-filesystem checkpoint scratch location."""
    scratch = ctx['scratch'] / 'checkpoint_v2'
    scratch.mkdir(parents=True, exist_ok=True)
    if os.stat(scratch).st_dev == os.stat(ctx['persistent']).st_dev:
        raise RuntimeError('Checkpoint scratch and persistent output share a filesystem; local scratch required')
    mounts = Path('/proc/self/mountinfo')
    if not mounts.is_file(): raise RuntimeError('Cannot verify that checkpoint scratch is local')
    choices = []
    for line in mounts.read_text(encoding='utf8').splitlines():
        left, separator, right = line.partition(' - ')
        if not separator: continue
        fields = left.split(); after = right.split()
        if len(fields) < 5 or not after: continue
        mount = Path(fields[4].replace('\\040', ' ').replace('\\011', '\t'))
        if scratch == mount or mount in scratch.parents: choices.append((len(str(mount)), after[0]))
    if not choices: raise RuntimeError('Cannot identify checkpoint scratch filesystem')
    filesystem = max(choices)[1].lower()
    if filesystem.startswith(('nfs', 'cifs', 'smb', 'fuse.sshfs')):
        raise RuntimeError('Checkpoint scratch is on a network filesystem: ' + filesystem)
    print('Checkpoint scratch filesystem:', filesystem, flush=True)


@contextmanager
def exclusive_run(ctx):
    """Hold the same lock in child workers, including if the notebook dies."""
    global _LOCK_FD
    import fcntl
    path = ctx['persistent'] / '.nb53-v2.lock'
    with path.open('a+') as f:
        try: fcntl.flock(f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc: raise RuntimeError('Another NB53 v2 worker owns this run') from exc
        _LOCK_FD = f.fileno()
        try:
            for directory, prefixes in ((ctx['scratch'] / 'checkpoint_v2', ('.nb53-local-', '.nb53-milestone-')),
                                        (checkpoint_root(ctx), ('.nb53-stage-',))):
                if directory.is_dir():
                    for entry in directory.iterdir():
                        if entry.name.startswith(prefixes) and entry.name.endswith('.tmp') and entry.is_file() and not entry.is_symlink():
                            entry.unlink()
            for directory, prefixes in ((ctx['persistent'], ('nb53-storage-', 'nb53-gpu-smoke-')),
                                        (ctx['scratch'], ('nb53-gpu-smoke-',)),
                                        (ctx['scratch'] / 'checkpoint_v2', ('nb53-storage-',))):
                if directory.is_dir():
                    for entry in directory.iterdir():
                        if (entry.name.startswith(prefixes) and entry.is_dir() and not entry.is_symlink()
                                and entry.resolve().parent == directory.resolve()):
                            shutil.rmtree(entry)
            yield
        finally:
            _LOCK_FD = None
            fcntl.flock(f.fileno(), fcntl.LOCK_UN)


def checkpoint_root(ctx):
    return (ctx['persistent'] / 'results' / DATASET_NAME /
            'BrainMetsTrainer__nnUNetResEncUNetMPlans__3d_fullres' / 'fold_0')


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
    options = {'pass_fds': (_LOCK_FD,)} if _LOCK_FD is not None and os.name != 'nt' else {}
    subprocess.run([str(x) for x in cmd], env=env, cwd=HERE, check=True, **options)


def integration_test(scratch, persistent):
    env = environment(Path(scratch), Path(persistent))
    env['NB53_RUN_INTEGRATION'] = '1'
    run_checked([sys.executable, '-m', 'pytest', '-q', str(HERE / 'test_nnunet_integration.py')], env)


def initialize(project, dataset, prepared, scratch, persistent):
    if expired(): raise RuntimeError('Graceful deadline reached; preparation was not started')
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
    integration_marker = persistent / 'integration_passed.json'
    integration_signature = {'config_sha256': sha256(path)}
    if integration_marker.is_file() and json.loads(integration_marker.read_text(encoding='utf8')) == integration_signature:
        print('Reusing passing synthetic integration result for the identical code and environment.', flush=True)
    else:
        integration_test(scratch, persistent)
        atomic_json(integration_marker, integration_signature)
    if expired(): raise RuntimeError('Graceful deadline reached after integration tests')
    ctx = prepare(project, dataset, prepared, scratch, persistent)
    plan(ctx)
    preprocess(ctx, sample_only=True)
    preprocess(ctx)
    return ctx


def checkpoint_environment(ctx, nb52_run_dir=None):
    env = environment(ctx['scratch'], ctx['persistent'])
    env['NB53_EXPECTED_ROLES'] = str(ctx['persistent'] / 'expected_roles.json')
    env['NB53_SPLIT_LOCK'] = str(ctx['persistent'] / 'split_verification.json')
    env['NB53_EXISTING_PREPARED'] = str(ctx['existing'])
    env['NB53_CHECKPOINT_SCRATCH'] = str(ctx['scratch'] / 'checkpoint_v2')
    if nb52_run_dir: env['NB53_NB52_RUN_DIR'] = str(nb52_run_dir)
    return env


def expected_gate(ctx):
    return {'config_sha256': sha256(ctx['persistent'] / 'experiment_config.json'),
            'plan_lock_sha256': sha256(ctx['persistent'] / 'frozen_plan/lock.json'),
            'split_sha256': sha256(ctx['persistent'] / 'split_verification.json'),
            'scratch': str(ctx['scratch']), 'persistent': str(ctx['persistent'])}


def run_required_checks(ctx):
    """Real NFS-sized transfer and two isolated GPU stop/resume processes."""
    from server_checks import storage_800mib
    with exclusive_run(ctx):
        # A previous success must not survive a failed re-test.
        gate = ctx['persistent'] / 'required_checks_passed.json'
        gate.unlink(missing_ok=True)
        if expired(): raise RuntimeError('Graceful deadline reached; required tests were not started')
        assert_distinct_scratch(ctx)
        env = checkpoint_environment(ctx)
        run_checked([sys.executable, '-m', 'pytest', '-q', str(HERE / 'test_checkpoint_io.py'), str(HERE / 'test_core.py')], env)
        size = storage_800mib(ctx['scratch'] / 'checkpoint_v2', ctx['persistent'])
        if expired(): raise RuntimeError('Graceful deadline reached after storage test; GPU tests remain pending')
        with tempfile.TemporaryDirectory(prefix='nb53-gpu-smoke-', dir=ctx['persistent']) as output, \
             tempfile.TemporaryDirectory(prefix='nb53-gpu-smoke-', dir=ctx['scratch']) as local:
            smoke_env = {**env, 'nnUNet_results': output, 'NB53_CHECKPOINT_SCRATCH': local}
            run_checked([sys.executable, HERE / 'train_worker.py', 'smoke-first'], smoke_env)
            if expired(): raise RuntimeError('Graceful deadline reached during GPU smoke; rerun mandatory tests')
            run_checked([sys.executable, HERE / 'train_worker.py', 'smoke-resume'], smoke_env)
            root = (Path(output) / DATASET_NAME /
                    'BrainMetsTrainer__nnUNetResEncUNetMPlans__3d_fullres' / 'fold_0')
            verify(root / 'checkpoint_latest.pth', 2)
            verify(root / 'checkpoint_previous.pth', 1)
        if expired(): raise RuntimeError('Graceful deadline reached; rerun mandatory tests in the next session')
        atomic_json(ctx['persistent'] / 'required_checks_passed.json',
                    {**expected_gate(ctx), 'storage_checkpoint_bytes': size, 'gpu_smoke_epochs': [1, 2]})
        print('Mandatory storage and real-GPU stop/resume checks passed.', flush=True)


def execute(ctx, stop_after=15, nb52_run_dir=None):
    with exclusive_run(ctx):
        return _execute(ctx, stop_after, nb52_run_dir)


def _execute(ctx, stop_after=15, nb52_run_dir=None):
    assert_distinct_scratch(ctx)
    if stop_after not in MILESTONES: raise ValueError('stop_after must be a prespecified milestone')
    gate = ctx['persistent'] / 'required_checks_passed.json'
    if not gate.is_file(): raise RuntimeError('Mandatory storage and GPU stop/resume tests have not passed')
    result = json.loads(gate.read_text(encoding='utf8'))
    if any(result.get(k) != v for k, v in expected_gate(ctx).items()) or result.get('gpu_smoke_epochs') != [1, 2]:
        raise RuntimeError('Mandatory test receipt does not match this code, plan, split or storage')
    env = checkpoint_environment(ctx, nb52_run_dir)
    if expired():
        print('Graceful deadline reached; extended training will not start.', flush=True); return
    benchmark_flag = ctx['persistent'] / 'benchmark_complete.json'
    if not benchmark_flag.exists():
        # Separate output root prevents benchmark weights from becoming the experiment's initialization.
        benv = {**env, 'nnUNet_results': str(ctx['persistent'] / 'benchmark'),
                'NB53_BENCHMARK_FILE': str(ctx['persistent'] / 'benchmark_results.json')}
        run_checked([sys.executable, HERE / 'train_worker.py', 'benchmark'], benv)
        atomic_json(benchmark_flag, {'status': 'completed; detailed measured output is in notebook log'})
    root = checkpoint_root(ctx)
    latest = root / 'checkpoint_latest.pth'
    while True:
        if expired():
            print('Graceful deadline reached; remaining validation/training will resume next session.', flush=True); return
        state = recover(latest, root / 'training_started.marker')
        completed = int(state['current_epoch']) if state is not None else 0
        for epoch in MILESTONES:
            checkpoint = root / f'checkpoint_epoch_{epoch:04}.pth'
            metrics = root / f'validation_epoch_{epoch:04}' / 'brainmets_metrics.json'
            if epoch == completed and not checkpoint.exists():
                publish_milestone(latest, checkpoint, ctx['scratch'] / 'checkpoint_v2', epoch)
            if epoch < completed and not checkpoint.is_file():
                raise RuntimeError(f'Prespecified milestone {epoch} checkpoint is missing; refusing to skip it')
            if checkpoint.is_file():
                if epoch > completed:
                    raise RuntimeError(f'Milestone {epoch} is newer than the recovered latest epoch {completed}; inspect before continuing')
                if not metrics.is_file():
                    if expired():
                        print('Graceful deadline reached before validation; resume next session.', flush=True); return
                    verify(checkpoint, epoch)
                    run_checked([sys.executable, HERE / 'evaluate_worker.py', str(epoch)], env)
        if completed >= stop_after:
            print(f'Stopped at completed epoch {completed}.', flush=True); return
        run_checked([sys.executable, HERE / 'train_worker.py', 'train'], env)
        if expired() and not latest.is_file():
            print('Deadline reached before the first training epoch started.', flush=True); return
        if not latest.is_file(): raise RuntimeError('Training exited without a resumable checkpoint')
        state = recover(latest, root / 'training_started.marker')
        if state is None: raise RuntimeError('Resumable checkpoint missing after training')
        after = int(state['current_epoch'])
        if after <= completed: raise RuntimeError('Training exited without completing another epoch')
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
