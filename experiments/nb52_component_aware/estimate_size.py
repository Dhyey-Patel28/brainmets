"""Approximate tensor bytes using a shape-only torchvision ResNet-50 surrogate.

This does not validate checkpoint compatibility or measure serialization.
"""
import torch
import torch.nn as nn
import nb20_reference as ref


class Bottleneck(nn.Module):
    def __init__(self, in_ch, planes, down):
        super().__init__()
        out = planes * 4
        self.conv1 = nn.Conv2d(in_ch, planes, 1, bias=False)
        self.bn1 = nn.BatchNorm2d(planes)
        self.conv2 = nn.Conv2d(planes, planes, 3, padding=1, bias=False)
        self.bn2 = nn.BatchNorm2d(planes)
        self.conv3 = nn.Conv2d(planes, out, 1, bias=False)
        self.bn3 = nn.BatchNorm2d(out)
        self.downsample = nn.Sequential(nn.Conv2d(in_ch, out, 1, bias=False), nn.BatchNorm2d(out)) if down else None


class Encoder(nn.Module):
    def __init__(self):
        super().__init__()
        self.conv1 = nn.Conv2d(3, 64, 7, bias=False)
        self.bn1 = nn.BatchNorm2d(64)
        for name, inc, planes, blocks in [('layer1', 64, 64, 3), ('layer2', 256, 128, 4),
                                          ('layer3', 512, 256, 6), ('layer4', 1024, 512, 3)]:
            setattr(self, name, nn.Sequential(Bottleneck(inc, planes, True),
                                              *(Bottleneck(planes * 4, planes, False) for _ in range(blocks - 1))))
        self.fc = nn.Linear(2048, 1000)


def estimate():
    torch.set_default_device('meta')
    ref.resnet50 = lambda **_: Encoder()
    model = ref.ResNet50UNetMultiTask()
    for p in model.encoder.parameters(): p.requires_grad_(False)
    for p in model.encoder.layer4.parameters(): p.requires_grad_(True)
    weights = sum(t.numel() * t.element_size() for t in model.state_dict().values())
    trainable = sum(p.numel() * p.element_size() for p in model.parameters() if p.requires_grad)
    snapshot = weights + 2 * trainable
    print(f'model tensors: {weights / 2**20:.1f} MiB; AdamW moment tensors: {2 * trainable / 2**20:.1f} MiB')
    print(f'full checkpoint estimate: {snapshot / 2**20:.1f} MiB plus serialization overhead')
    print(f'previous 1680 patient writes alone: {1680 * snapshot / 2**30:.1f} GiB')
    print(f'new 324 patient + 12 epoch writes: {336 * snapshot / 2**30:.1f} GiB; plus 6 validation weight files')


if __name__ == '__main__':
    estimate()
