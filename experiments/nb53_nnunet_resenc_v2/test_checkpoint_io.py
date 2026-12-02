"""CPU fault-injection checks for checkpoint publication and recovery."""
import os
from pathlib import Path
import pytest
import torch

import checkpoint_io as io


def state(epoch):
    model = torch.nn.Linear(3, 2)
    optimizer = torch.optim.SGD(model.parameters(), lr=.1, momentum=.9)
    model(torch.ones(1, 3)).sum().backward(); optimizer.step()
    scaler = torch.amp.GradScaler('cpu')
    return {'network_weights': model.state_dict(), 'optimizer_state': optimizer.state_dict(),
            'grad_scaler_state': scaler.state_dict(), 'current_epoch': epoch,
            'logging': {'train_losses': [1.] * epoch}, 'init_args': {'fold': 0},
            'trainer_name': 'BrainMetsTrainer', 'inference_allowed_mirroring_axes': (0, 1, 2)}


def write(state):
    return lambda path: torch.save(state, path)


def test_save_restore_model_optimizer_and_scaler(tmp_path):
    latest = tmp_path / 'persistent' / 'checkpoint_latest.pth'
    original = state(1)
    io.publish(write(original), latest, tmp_path / 'scratch', 1)
    loaded = io.verify(latest, 1)
    model = torch.nn.Linear(3, 2); model.load_state_dict(loaded['network_weights'])
    opt = torch.optim.SGD(model.parameters(), lr=.1, momentum=.9); opt.load_state_dict(loaded['optimizer_state'])
    scaler = torch.amp.GradScaler('cpu'); scaler.load_state_dict(loaded['grad_scaler_state'])
    assert torch.equal(model.weight, original['network_weights']['weight'])
    assert len(opt.state) == 2 and scaler.state_dict() == original['grad_scaler_state']
    with pytest.raises(ValueError): io.verify(latest, 2)


def test_corruption_and_missing_state_are_rejected(tmp_path):
    f = tmp_path / 'broken.pth'
    torch.save(state(1), f)
    with f.open('r+b') as h: h.seek(60); h.write(b'corrupt')
    with pytest.raises(ValueError): io.verify(f)
    torch.save({'current_epoch': 1}, f)
    with pytest.raises(ValueError): io.verify(f)


def test_interrupted_copy_keeps_previous_checkpoint(tmp_path, monkeypatch):
    latest = tmp_path / 'persistent' / 'checkpoint_latest.pth'
    io.publish(write(state(1)), latest, tmp_path / 'scratch', 1)
    before = io.digest(latest)
    def interrupted(source, target):
        Path(target).write_bytes(b'partial')
        raise OSError('synthetic interrupted copy')
    monkeypatch.setattr(io, '_copy_synced', interrupted)
    with pytest.raises(OSError): io.publish(write(state(2)), latest, tmp_path / 'scratch', 2)
    assert io.digest(latest) == before and io.verify(latest)['current_epoch'] == 1


def test_failed_atomic_publication_preserves_latest(tmp_path, monkeypatch):
    latest = tmp_path / 'persistent' / 'checkpoint_latest.pth'
    io.publish(write(state(1)), latest, tmp_path / 'scratch', 1)
    io.publish(write(state(2)), latest, tmp_path / 'scratch', 2)
    before = io.digest(latest); actual = io._atomic_replace
    previous = latest.with_name('checkpoint_previous.pth')
    previous_before = io.digest(previous)
    def fail_latest(src, dst):
        if Path(dst) == latest: raise OSError('synthetic rename failure')
        actual(src, dst)
    monkeypatch.setattr(io, '_atomic_replace', fail_latest)
    with pytest.raises(OSError): io.publish(write(state(3)), latest, tmp_path / 'scratch', 3)
    assert io.digest(latest) == before and io.verify(latest)['current_epoch'] == 2
    assert io.digest(previous) == previous_before and io.verify(previous)['current_epoch'] == 1


def test_previous_uses_verified_copy_if_hardlinks_unavailable(tmp_path, monkeypatch):
    import errno
    latest = tmp_path / 'persistent' / 'checkpoint_latest.pth'
    io.publish(write(state(1)), latest, tmp_path / 'scratch', 1)
    def no_links(*args): raise OSError(errno.EOPNOTSUPP, 'links not supported')
    monkeypatch.setattr(io.os, 'link', no_links)
    io.publish(write(state(2)), latest, tmp_path / 'scratch', 2)
    assert io.verify(latest)['current_epoch'] == 2
    assert io.verify(latest.with_name('checkpoint_previous.pth'))['current_epoch'] == 1


def test_recover_previous_and_never_restart_after_failure(tmp_path):
    latest = tmp_path / 'persistent' / 'checkpoint_latest.pth'; marker = latest.parent / 'training_started.marker'
    io.publish(write(state(1)), latest, tmp_path / 'scratch', 1); marker.touch()
    io.publish(write(state(2)), latest, tmp_path / 'scratch', 2)
    latest.write_bytes(b'broken')
    assert io.recover(latest, marker)['current_epoch'] == 1
    assert io.verify(latest)['current_epoch'] == 1
    latest.unlink(); latest.with_name('checkpoint_previous.pth').unlink()
    with pytest.raises(RuntimeError): io.recover(latest, marker)


def test_both_corrupted_fail_closed(tmp_path):
    latest = tmp_path / 'persistent' / 'checkpoint_latest.pth'; marker = latest.parent / 'training_started.marker'
    io.publish(write(state(1)), latest, tmp_path / 'scratch', 1); marker.touch()
    io.publish(write(state(2)), latest, tmp_path / 'scratch', 2)
    latest.write_bytes(b'bad latest')
    latest.with_name('checkpoint_previous.pth').write_bytes(b'bad previous')
    with pytest.raises(RuntimeError, match='recovery failed'): io.recover(latest, marker)


def test_milestone_integrity_is_checked_and_immutable(tmp_path):
    latest = tmp_path / 'persistent' / 'checkpoint_latest.pth'
    milestone = latest.with_name('checkpoint_epoch_0025.pth')
    latest.parent.mkdir()
    torch.save(state(25), latest)
    io.publish_milestone(latest, milestone, tmp_path / 'scratch', 25)
    assert io.digest(latest) == io.digest(milestone)
    milestone.write_bytes(b'damaged')
    with pytest.raises(ValueError): io.publish_milestone(latest, milestone, tmp_path / 'scratch', 25)


def test_epoch_progression_cannot_skip_or_rewind(tmp_path):
    latest = tmp_path / 'persistent' / 'checkpoint_latest.pth'
    with pytest.raises(ValueError, match='First checkpoint'):
        io.publish(write(state(2)), latest, tmp_path / 'scratch', 2)
    io.publish(write(state(1)), latest, tmp_path / 'scratch', 1)
    with pytest.raises(ValueError, match='next epoch'):
        io.publish(write(state(3)), latest, tmp_path / 'scratch', 3)
    assert io.verify(latest)['current_epoch'] == 1


def test_training_gate_fails_closed_without_server_tests(tmp_path, monkeypatch):
    import pipeline
    monkeypatch.setattr(pipeline, 'assert_distinct_scratch', lambda ctx: None)
    with pytest.raises(RuntimeError, match='Mandatory storage'):
        pipeline._execute({'persistent': tmp_path, 'scratch': tmp_path / 'scratch'})
