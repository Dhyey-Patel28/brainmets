import csv
import importlib
import nibabel as nib
import numpy as np
import pytest
from brainmets.data import load_aligned, load_split, read_pair
from brainmets.preprocessing import normalize_flair

def test_imports():
    for name in ('brainmets', 'brainmets.data', 'brainmets.preprocessing', 'dataset_setup', 'check_project'):
        importlib.import_module(name)

def test_pair_and_alignment(tmp_path):
    image = np.arange(24, dtype=np.float32).reshape(2, 3, 4)
    mask = np.zeros_like(image, dtype=np.int16)
    mask[1, 1, 1] = 2
    a, b = tmp_path / 'image.nii.gz', tmp_path / 'mask.nii.gz'
    nib.save(nib.Nifti1Image(image, np.eye(4)), a)
    nib.save(nib.Nifti1Image(mask, np.eye(4)), b)
    x, labels, binary = read_pair(tmp_path, {'flair_path': a.name, 'mask_path': b.name})
    np.testing.assert_array_equal(x, image)
    assert labels[1, 1, 1] == 2 and binary.sum() == 1
    affine = np.eye(4)
    affine[0, 3] = 5
    nib.save(nib.Nifti1Image(mask, affine), b)
    with pytest.raises(ValueError, match='coordinate mismatch'):
        load_aligned([a, b])
    nib.save(nib.Nifti1Image(np.zeros((2, 3, 5), dtype=np.int16), np.eye(4)), b)
    with pytest.raises(ValueError, match='shape mismatch'):
        load_aligned([a, b])

def test_split_is_read_only_and_validated(tmp_path):
    path = tmp_path / 'splits.csv'
    with pytest.raises(FileNotFoundError, match='original patient split'):
        load_split(path)
    assert not path.exists()
    with path.open('w', newline='', encoding='utf8') as f:
        csv.writer(f).writerows([['patient_id', 'split'], ['synthetic-1', 'train'], ['synthetic-2', 'val']])
    original = path.read_bytes()
    assert len(load_split(path, ['synthetic-1', 'synthetic-2'], {'train': 1, 'val': 1})) == 2
    with pytest.raises(ValueError, match='counts'):
        load_split(path, expected_counts={'train': 2})
    with pytest.raises(ValueError, match='do not match'):
        load_split(path, ['synthetic-1'])
    assert path.read_bytes() == original
    path.write_text('patient_id,split\na,train\na,test\n', encoding='utf8')
    with pytest.raises(ValueError, match='duplicate'):
        load_split(path)

def test_split_generation_is_disabled():
    from dataset_setup import write_splits
    with pytest.raises(RuntimeError, match='disabled'):
        write_splits([])

def test_normalization():
    x = np.array([0, 1, 2, 3, np.nan], dtype=np.float32)
    result = normalize_flair(x)
    assert result.dtype == np.float32 and np.isfinite(result).all()
    assert result[0] == result[-1] == 0
    assert abs(result[1:4].mean()) < 1e-6
    np.testing.assert_array_equal(normalize_flair(np.zeros((2, 2, 2))), np.zeros((2, 2, 2)))
