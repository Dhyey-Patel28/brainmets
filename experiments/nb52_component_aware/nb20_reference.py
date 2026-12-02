"""Experiment 52: definitions copied from the saved Notebook 20 source.

Globals used by those functions are supplied by the experiment runner.
"""
import math
import numpy as np
import nibabel as nib
from scipy import ndimage as ndi
import torch
import torch.nn as nn
import torch.nn.functional as F

SEED = 42
IMAGE_SIZE = 240
NATIVE_CROP = 160
MODALITIES = ('t2f', 't1c', 't2w')
FULL_CORE = 4
FULL_EDEMA = 4
FULL_BACKGROUND = 4
ZOOM_CORE = 4
ZOOM_EDEMA = 2
ZOOM_HARD_NEG = 2
SAMPLES_PER_CASE = 20
INFER_BATCH_SIZE = 4
AUX_BLEND = 0.25
AMP = True

def normalize_mri(volume):
    v = np.asarray(volume, dtype=np.float32)
    inside = np.isfinite(v) & (v != 0)
    if not inside.any():
        return np.zeros_like(v, dtype=np.float32)
    lo, hi = np.percentile(v[inside], (0.5, 99.5))
    if hi <= lo:
        return np.zeros_like(v, dtype=np.float32)
    clipped = np.clip(np.nan_to_num(v, nan=0, posinf=float(hi), neginf=float(lo)), lo, hi)
    standardized = (clipped - clipped[inside].mean()) / max(float(clipped[inside].std()), 1e-6)
    standardized[~inside] = 0
    return standardized.astype(np.float32)

def paths_for(cid):
    r = case_by_id[cid]
    flair = ROOT / r['flair_path']
    if flair.name.endswith('-t2f.nii.gz'):
        repl = lambda key: flair.with_name(flair.name.replace('-t2f.nii.gz', f'-{key}.nii.gz'))
    elif flair.name.endswith('-t2f.nii'):
        repl = lambda key: flair.with_name(flair.name.replace('-t2f.nii', f'-{key}.nii'))
    else:
        raise ValueError(f'Unexpected FLAIR filename: {flair}')
    return {k: repl(k) for k in MODALITIES}, ROOT / r['mask_path']


def load_case(cid):
    images, mask_path = paths_for(cid)
    ref = nib.as_closest_canonical(nib.load(str(images['t2f'])))
    seg = nib.as_closest_canonical(nib.load(str(mask_path)))
    assert seg.shape == ref.shape, (cid, 'mask geometry', seg.shape, ref.shape)
    assert np.allclose(seg.affine, ref.affine, atol=1e-3, rtol=1e-4)
    label_float = np.asarray(seg.dataobj, dtype=np.float32)
    assert np.isfinite(label_float).all()
    assert np.allclose(label_float, np.rint(label_float), atol=1e-3)
    labels = np.rint(label_float).astype(np.uint8)
    unique = np.unique(labels)
    assert np.isin(unique, [0, 1, 2, 3]).all(), (cid, 'Unexpected original label IDs', unique)
    norm = {}
    for code, p in images.items():
        assert p.is_file(), (cid, p)
        im = nib.as_closest_canonical(nib.load(str(p)))
        assert im.shape == ref.shape and np.allclose(im.affine, ref.affine, atol=1e-3, rtol=1e-4), (
            cid,
            code,
            'misaligned',
        )
        norm[code] = normalize_mri(np.asarray(im.dataobj, dtype=np.float32))
    truth = np.stack([labels != 0, np.isin(labels, [1, 3]), labels == 2], axis=0).astype(np.uint8)
    assert np.array_equal(truth[0], (truth[1] | truth[2]))
    return norm, labels, truth


class DecodeBlock(nn.Module):
    def __init__(self, in_channels, skip_channels, out_channels):
        super().__init__()
        self.conv = nn.Sequential(
            nn.Conv2d(in_channels + skip_channels, out_channels, 3, padding=1, bias=False),
            nn.BatchNorm2d(out_channels),
            nn.ReLU(inplace=True),
            nn.Conv2d(out_channels, out_channels, 3, padding=1, bias=False),
            nn.BatchNorm2d(out_channels),
            nn.ReLU(inplace=True),
        )

    def forward(self, x, skip=None, size=None):
        target = skip.shape[-2:] if skip is not None else size
        x = F.interpolate(x, size=target, mode='bilinear', align_corners=False)
        return self.conv(torch.cat([x, skip], dim=1) if skip is not None else x)


class ResNet50UNetMultiTask(nn.Module):
    def __init__(self):
        super().__init__()
        self.encoder = resnet50(
            weights=None
        )  # weights strictly loaded from trusted original checkpoint
        self.dec3 = DecodeBlock(2048, 1024, 256)
        self.dec2 = DecodeBlock(256, 512, 128)
        self.dec1 = DecodeBlock(128, 256, 96)
        self.dec0 = DecodeBlock(96, 64, 64)
        self.dec_final = DecodeBlock(64, 0, 32)
        self.out = nn.Conv2d(32, 1, 1)  # OLD whole-mask head (same name / same weights)
        self.core_head = nn.Conv2d(32, 1, 1)
        self.edema_head = nn.Conv2d(32, 1, 1)
        self.register_buffer(
            'imnet_mean', torch.tensor([0.485, 0.456, 0.406]).view(1, 3, 1, 1), persistent=False
        )
        self.register_buffer(
            'imnet_std', torch.tensor([0.229, 0.224, 0.225]).view(1, 3, 1, 1), persistent=False
        )

    def train(self, mode=True):
        super().train(mode)
        self.encoder.eval()  # original procedure: frozen encoder BatchNorm running stats
        return self

    def forward(self, x):
        x = (torch.clamp(x, -3, 3) + 3) / 6
        rgb = (x - self.imnet_mean) / self.imnet_std
        e = self.encoder
        s0 = e.relu(e.bn1(e.conv1(rgb)))
        s1 = e.layer1(e.maxpool(s0))
        s2 = e.layer2(s1)
        s3 = e.layer3(s2)
        b = e.layer4(s3)
        y = self.dec3(b, s3)
        y = self.dec2(y, s2)
        y = self.dec1(y, s1)
        y = self.dec0(y, s0)
        y = self.dec_final(y, size=rgb.shape[-2:])
        return torch.cat([self.out(y), self.core_head(y), self.edema_head(y)], dim=1)


def choose_z(truth_channel, rng, has_foreground):
    areas = truth_channel.sum(axis=(0, 1))
    choices = np.flatnonzero(areas > 0) if has_foreground else np.flatnonzero(areas == 0)
    if not len(choices):
        choices = np.arange(len(areas))
    if has_foreground:
        weights = 1 / np.sqrt(np.maximum(areas[choices].astype(float), 1.0))
        weights /= weights.sum()
    else:
        weights = None
    return int(rng.choice(choices, p=weights))


def make_component_sampler(mask):
    # Compute connected regions ONCE per training patient and target category.
    lab, n = ndi.label(mask, structure=ndi.generate_binary_structure(3, 2))
    if n == 0:
        return None
    coords = np.argwhere(mask)
    component_ids = lab[tuple(coords.T)]
    sizes = np.bincount(component_ids, minlength=n + 1)[1:].astype(float)
    weights = 1 / np.sqrt(np.maximum(sizes, 1))
    weights /= weights.sum()
    return (coords, component_ids, weights)


def sample_component_center(sampler, rng):
    coords, component_ids, weights = sampler
    k = int(rng.choice(np.arange(1, len(weights) + 1), p=weights))
    eligible = np.flatnonzero(component_ids == k)
    return tuple(map(int, coords[int(rng.choice(eligible))]))


def get_crop_2d(x, y, center, size=NATIVE_CROP):
    # x [3, X, Y], y [3,X,Y]; center native (X,Y). No crop during validation inference.
    assert x.ndim == y.ndim == 3
    W, H = x.shape[-2:]
    cx, cy = map(int, center)
    left = cx - size // 2
    top = cy - size // 2
    right = left + size
    bottom = top + size
    px1 = max(0, -left)
    py1 = max(0, -top)
    px2 = max(0, right - W)
    py2 = max(0, bottom - H)
    if px1 or px2 or py1 or py2:
        x = np.pad(x, ((0, 0), (px1, px2), (py1, py2)))
        y = np.pad(y, ((0, 0), (px1, px2), (py1, py2)))
    left += px1
    top += py1
    return (x[:, left : left + size, top : top + size], y[:, left : left + size, top : top + size])


def to_network_size(x, y):
    xt = torch.from_numpy(np.ascontiguousarray(x)).float().unsqueeze(0)
    yt = torch.from_numpy(np.ascontiguousarray(y)).float().unsqueeze(0)
    xt = F.interpolate(xt, size=(IMAGE_SIZE, IMAGE_SIZE), mode='bilinear', align_corners=False)[0]
    yt = F.interpolate(yt, size=(IMAGE_SIZE, IMAGE_SIZE), mode='nearest')[0]
    return xt, yt


def sample_patient(cid, epoch):
    normalized, labels, target = load_case(cid)
    rng = np.random.default_rng(SEED + 1009 * epoch + int(cid.split('-')[2]))
    image = np.stack([normalized[k] for k in MODALITIES], axis=0)  # [3,X,Y,Z]
    core = target[1]
    edema = target[2]
    whole = target[0]
    core_sampler = make_component_sampler(core)
    edema_sampler = make_component_sampler(edema)
    assert whole.any(), (cid, 'No annotated foreground')
    xs = []
    ys = []

    def push_full(z):
        X, Y = to_network_size(image[:, :, :, z], target[:, :, :, z])
        xs.append(X)
        ys.append(Y)

    for _ in range(FULL_CORE):
        push_full(choose_z(core if core_sampler is not None else whole, rng, True))
    for _ in range(FULL_EDEMA):
        push_full(choose_z(edema if edema_sampler is not None else whole, rng, True))
    for _ in range(FULL_BACKGROUND):
        push_full(choose_z(whole, rng, False))

    def push_crop(cx, cy, z):
        X, Y = get_crop_2d(image[:, :, :, z], target[:, :, :, z], (cx, cy))
        X, Y = to_network_size(X, Y)
        xs.append(X)
        ys.append(Y)

    # Positive samples: each center comes only from the training annotation.
    for sampler, count in [(core_sampler, ZOOM_CORE), (edema_sampler, ZOOM_EDEMA)]:
        for _ in range(count):
            if sampler is None:
                coords = np.argwhere(whole > 0)
                center = tuple(map(int, coords[int(rng.integers(len(coords)))]))
            else:
                center = sample_component_center(sampler, rng)
            push_crop(*center)
    # Hard negative centers: unusually bright T1c regions lacking tumor at center.
    t1c = normalized['t1c']
    inside = t1c != 0
    if inside.any():
        high = np.percentile(t1c[inside], 97)
        candidate = np.argwhere((t1c >= high) & inside & (whole == 0))
    else:
        candidate = np.empty((0, 3), dtype=int)
    for _ in range(ZOOM_HARD_NEG):
        if len(candidate):
            center = tuple(map(int, candidate[int(rng.integers(len(candidate)))]))
        else:
            z = choose_z(whole, rng, False)
            center = (int(rng.integers(image.shape[1])), int(rng.integers(image.shape[2])), z)
        push_crop(*center)
    xx = torch.stack(xs)
    yy = torch.stack(ys)
    assert xx.shape == (SAMPLES_PER_CASE, 3, IMAGE_SIZE, IMAGE_SIZE)
    assert yy.shape == (SAMPLES_PER_CASE, 3, IMAGE_SIZE, IMAGE_SIZE)
    assert torch.all((yy == 0) | (yy == 1))
    assert torch.equal(yy[:, 0], torch.maximum(yy[:, 1], yy[:, 2]))
    return xx, yy


@torch.no_grad()
def augment(x, y):
    b = x.shape[0]
    a = (torch.rand(b, device=x.device) - 0.5) * math.radians(20)
    sc = 0.94 + 0.12 * torch.rand(b, device=x.device)
    flip = torch.where(torch.rand(b, device=x.device) < 0.5, -1.0, 1.0)
    co = torch.cos(a) * sc
    si = torch.sin(a) * sc
    theta = torch.zeros((b, 2, 3), device=x.device)
    theta[:, 0, 0] = co * flip
    theta[:, 0, 1] = -si
    theta[:, 1, 0] = si * flip
    theta[:, 1, 1] = co
    theta[:, :, 2] = (torch.rand(b, 2, device=x.device) - 0.5) * 0.07
    grid = F.affine_grid(theta, x.size(), align_corners=False)
    x = F.grid_sample(x, grid, mode='bilinear', padding_mode='zeros', align_corners=False)
    y = F.grid_sample(y, grid, mode='nearest', padding_mode='zeros', align_corners=False)
    scale = 0.96 + 0.08 * torch.rand(b, 3, 1, 1, device=x.device)
    offset = (torch.rand(b, 3, 1, 1, device=x.device) - 0.5) * 0.08
    x = x * scale + offset
    if torch.rand(()) < 0.7:
        x = x + 0.025 * torch.randn_like(x)
    return x, y


def bce_dice(logits, target, pos_weight=3.0, alpha=0.5, beta=0.5):
    target = target.float()
    weight = torch.as_tensor([pos_weight], device=logits.device, dtype=logits.dtype)
    bce = F.binary_cross_entropy_with_logits(logits, target, pos_weight=weight)
    prob = torch.sigmoid(logits)
    dims = (0, 2, 3)
    tp = (prob * target).sum(dims)
    fp = (prob * (1 - target)).sum(dims)
    fn = ((1 - prob) * target).sum(dims)
    tv = (tp + 1.0) / (tp + alpha * fp + beta * fn + 1.0)
    return bce + (1 - tv).mean()


def multitask_loss(logits, y):
    whole = bce_dice(logits[:, 0:1], y[:, 0:1], 3.0)
    core = bce_dice(logits[:, 1:2], y[:, 1:2], 6.0, alpha=0.35, beta=0.65)
    edema = bce_dice(logits[:, 2:3], y[:, 2:3], 3.0)
    return whole + 0.75 * core + 0.35 * edema


def fused_whole_probs(logits, blend=AUX_BLEND):
    p = torch.sigmoid(logits.float())
    union_aux = 1 - (1 - p[:, 1:2]) * (1 - p[:, 2:3])
    return ((1 - blend) * p[:, 0:1] + blend * union_aux).clamp(0, 1)


def mask_metrics(pred, truth):
    p = np.asarray(pred, dtype=bool)
    t = np.asarray(truth, dtype=bool)
    tp = int((p & t).sum())
    pv = int(p.sum())
    tv = int(t.sum())
    un = pv + tv - tp
    return {
        'dice': 1.0 if pv + tv == 0 else 2 * tp / (pv + tv),
        'iou': 1.0 if un == 0 else tp / un,
        'pred_voxels': pv,
        'truth_voxels': tv,
        'fp': pv - tp,
        'fn': tv - tp,
    }


@torch.inference_mode()
def predict_native(net, normalized, batch_size=INFER_BATCH_SIZE, blend=AUX_BLEND):
    W, H, Z = normalized['t2f'].shape
    output = []
    core_output = []
    edema_output = []
    net.eval()
    for a in range(0, Z, batch_size):
        b = min(a + batch_size, Z)
        channels = [normalized[k][:, :, a:b] for k in MODALITIES]
        x = np.moveaxis(np.stack(channels, axis=0), 3, 0)
        x = torch.from_numpy(np.ascontiguousarray(x)).float()
        x = F.interpolate(
            x, size=(IMAGE_SIZE, IMAGE_SIZE), mode='bilinear', align_corners=False
        ).to(DEVICE)
        with torch.autocast(device_type='cuda', enabled=AMP):
            logits = net(x)
        probs = fused_whole_probs(logits, blend)
        per_head = torch.sigmoid(logits.float()[:, 1:3])
        if (W, H) != (IMAGE_SIZE, IMAGE_SIZE):
            probs = F.interpolate(probs, size=(W, H), mode='bilinear', align_corners=False)
            per_head = F.interpolate(per_head, size=(W, H), mode='bilinear', align_corners=False)
        output.append(probs[:, 0].cpu().numpy())
        core_output.append(per_head[:, 0].cpu().numpy())
        edema_output.append(per_head[:, 1].cpu().numpy())
        del x, logits, probs, per_head
    fmt = lambda arr: np.moveaxis(np.concatenate(arr, axis=0), 0, 2).astype(np.float32)
    outputs = fmt(output), fmt(core_output), fmt(edema_output)
    assert all(a.shape == (W, H, Z) for a in outputs)
    return outputs
