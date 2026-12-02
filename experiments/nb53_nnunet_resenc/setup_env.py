"""Create an isolated venv and install only resolver-approved non-CUDA packages."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import venv


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('environment', type=Path)
    parser.add_argument('--install', action='store_true', help='Execute the vetted package plan')
    args = parser.parse_args()
    path = args.environment.expanduser().resolve()
    if not path.exists(): venv.create(path, system_site_packages=True, with_pip=True)
    python = path / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    before = subprocess.check_output([str(python), '-c', 'import torch,torchvision; print(torch.__version__,torchvision.__version__,torch.version.cuda)'], text=True).strip()
    print('Inherited torch stack:', before)
    report = path / 'nb53_pip_dry_run.json'
    subprocess.run([str(python), '-m', 'pip', 'install', '--dry-run', '--report', str(report), 'nnunetv2==2.4.1', 'pytest', 'psutil'], check=True)
    proposed = json.loads(report.read_text(encoding='utf8'))['install']
    locked = []
    for item in proposed:
        meta = item['metadata']; name = meta['name']; normalized = name.lower().replace('_', '-')
        if normalized in ('torch', 'torchvision', 'torchaudio', 'triton') or normalized.startswith('nvidia-'):
            raise RuntimeError('Resolver proposes changing the CUDA/PyTorch stack; aborting: ' + name)
        locked.append(name + '==' + meta['version'])
    print('Proposed isolated venv packages:', locked)
    if not args.install:
        print('Dry run only. Review output, then rerun with --install.')
        return
    subprocess.run([str(python), '-m', 'pip', 'install', '--no-deps', *locked], check=True)
    after = subprocess.check_output([str(python), '-c', 'import torch,torchvision; print(torch.__version__,torchvision.__version__,torch.version.cuda)'], text=True).strip()
    if before != after: raise RuntimeError('Torch stack changed inside venv')
    subprocess.run([str(python), '-m', 'pip', 'check'], check=True)
    with (path / 'nb53_environment_freeze.txt').open('w', encoding='utf8') as f:
        subprocess.run([str(python), '-m', 'pip', 'freeze', '--all'], check=True, stdout=f)
    print('Install completed without replacing the inherited torch stack. Register an ipykernel if needed.')


if __name__ == '__main__': main()
