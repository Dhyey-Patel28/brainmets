"""Notebook architectures; torchvision is imported only when an encoder is constructed."""

from pathlib import Path
import torch
import torch.nn as nn
import torch.nn.functional as F


class ConvBlock(nn.Module):
    def __init__(self, inp, out):
        super().__init__()
        self.net = nn.Sequential(
            nn.Conv2d(inp, out, 3, padding=1),
            nn.ReLU(inplace=True),
            nn.Conv2d(out, out, 3, padding=1),
            nn.ReLU(inplace=True),
        )

    def forward(self, x):
        return self.net(x)


class TinyUNet(nn.Module):
    def __init__(self, base=16):
        super().__init__()
        self.enc1 = ConvBlock(1, base)
        self.enc2 = ConvBlock(base, base * 2)
        self.mid = ConvBlock(base * 2, base * 4)
        self.pool = nn.MaxPool2d(2)
        self.up2 = nn.ConvTranspose2d(base * 4, base * 2, 2, stride=2)
        self.dec2 = ConvBlock(base * 4, base * 2)
        self.up1 = nn.ConvTranspose2d(base * 2, base, 2, stride=2)
        self.dec1 = ConvBlock(base * 2, base)
        self.out = nn.Conv2d(base, 1, 1)

    def forward(self, x):
        s1 = self.enc1(x)
        s2 = self.enc2(self.pool(s1))
        b = self.mid(self.pool(s2))
        u = self.dec2(torch.cat((self.up2(b), s2), dim=1))
        u = self.dec1(torch.cat((self.up1(u), s1), dim=1))
        return self.out(u)


class DecodeBlock18(nn.Module):
    def __init__(self, in_channels, skip_channels, out_channels):
        super().__init__()
        channels = in_channels + skip_channels
        self.conv = nn.Sequential(
            nn.Conv2d(channels, out_channels, 3, padding=1, bias=False),
            nn.BatchNorm2d(out_channels),
            nn.ReLU(inplace=True),
            nn.Conv2d(out_channels, out_channels, 3, padding=1, bias=False),
            nn.BatchNorm2d(out_channels),
            nn.ReLU(inplace=True),
        )

    def forward(self, x, skip=None, size=None):
        target = skip.shape[-2:] if skip is not None else size
        x = F.interpolate(x, size=target, mode='bilinear', align_corners=False)
        if skip is not None:
            x = torch.cat([x, skip], dim=1)
        return self.conv(x)


class FrozenResNet18UNet(nn.Module):
    def __init__(self, weights_file=None):
        super().__init__()
        from torchvision.models import resnet18, ResNet18_Weights

        if weights_file is None:
            try:
                self.encoder = resnet18(weights=ResNet18_Weights.DEFAULT)
            except Exception as e:
                raise RuntimeError(
                    'ImageNet pretrained ResNet18 weights could not be loaded. '
                    'Check internet access in JupyterHub or place the official '
                    'torchvision ResNet18 .pth state_dict in Project/ and set '
                    'PRETRAINED_WEIGHTS_FILE to its absolute path. '
                    'Do not switch to weights=None for a pretrained baseline.'
                ) from e
        else:
            path = Path(weights_file).expanduser()
            if not path.is_file():
                raise FileNotFoundError(f'Missing official pretrained weight file: {path}')
            self.encoder = resnet18(weights=None)
            try:
                state = torch.load(path, map_location='cpu', weights_only=True)
            except TypeError:
                state = torch.load(path, map_location='cpu')
            self.encoder.load_state_dict(state, strict=True)
        for p in self.encoder.parameters():
            p.requires_grad_(False)
        self.encoder.eval()
        self.dec3 = DecodeBlock18(512, 256, 128)
        self.dec2 = DecodeBlock18(128, 128, 96)
        self.dec1 = DecodeBlock18(96, 64, 64)
        self.dec0 = DecodeBlock18(64, 64, 32)
        self.dec_final = DecodeBlock18(32, 0, 16)
        self.out = nn.Conv2d(16, 1, 1)
        self.register_buffer(
            'imnet_mean', torch.tensor([0.485, 0.456, 0.406]).view(1, 3, 1, 1), persistent=False
        )
        self.register_buffer(
            'imnet_std', torch.tensor([0.229, 0.224, 0.225]).view(1, 3, 1, 1), persistent=False
        )

    def train(self, mode=True):
        super().train(mode)
        self.encoder.eval()  # Keep ImageNet BN running statistics fixed.
        return self

    def forward(self, x):
        # Exact same standardized MRI input as notebook 03, then ImageNet adapter.
        rgb = torch.clamp(x, -3, 3).add(3).div(6).repeat(1, 3, 1, 1)
        rgb = (rgb - self.imnet_mean) / self.imnet_std
        e = self.encoder
        with torch.no_grad():
            s0 = e.relu(e.bn1(e.conv1(rgb)))  # 64 channels at 1/2
            s1 = e.layer1(e.maxpool(s0))  # 64 channels at 1/4
            s2 = e.layer2(s1)  # 128 at 1/8
            s3 = e.layer3(s2)  # 256 at 1/16
            b = e.layer4(s3)  # 512 at 1/32
        x = self.dec3(b, s3)
        x = self.dec2(x, s2)
        x = self.dec1(x, s1)
        x = self.dec0(x, s0)
        x = self.dec_final(x, size=rgb.shape[-2:])
        return self.out(x)


class FineTunedResNet18UNet(nn.Module):
    def __init__(self):
        super().__init__()
        from torchvision.models import resnet18

        # Checkpoint contains pretrained encoder weights. No internet required.
        self.encoder = resnet18(weights=None)
        self.dec3 = DecodeBlock18(512, 256, 128)
        self.dec2 = DecodeBlock18(128, 128, 96)
        self.dec1 = DecodeBlock18(96, 64, 64)
        self.dec0 = DecodeBlock18(64, 64, 32)
        self.dec_final = DecodeBlock18(32, 0, 16)
        self.out = nn.Conv2d(16, 1, 1)
        self.register_buffer(
            'imnet_mean', torch.tensor([0.485, 0.456, 0.406]).view(1, 3, 1, 1), persistent=False
        )
        self.register_buffer(
            'imnet_std', torch.tensor([0.229, 0.224, 0.225]).view(1, 3, 1, 1), persistent=False
        )

    def train(self, mode=True):
        super().train(mode)
        # Stabilize pretrained BN statistics; affine parameters in unfrozen stages can update.
        self.encoder.eval()
        return self

    def forward(self, x):
        rgb = torch.clamp(x, -3, 3).add(3).div(6).repeat(1, 3, 1, 1)
        rgb = (rgb - self.imnet_mean) / self.imnet_std
        e = self.encoder
        # No torch.no_grad() here: gradients must reach unfrozen encoder layers.
        s0 = e.relu(e.bn1(e.conv1(rgb)))
        s1 = e.layer1(e.maxpool(s0))
        s2 = e.layer2(s1)
        s3 = e.layer3(s2)
        b = e.layer4(s3)
        x = self.dec3(b, s3)
        x = self.dec2(x, s2)
        x = self.dec1(x, s1)
        x = self.dec0(x, s0)
        x = self.dec_final(x, size=rgb.shape[-2:])
        return self.out(x)


class DecodeBlock50(nn.Module):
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


class ResNet50UNet(nn.Module):
    def __init__(self, pretrained=True):
        super().__init__()
        from torchvision.models import resnet50, ResNet50_Weights

        if pretrained:
            try:
                self.encoder = resnet50(weights=ResNet50_Weights.IMAGENET1K_V2)
            except Exception as exc:
                raise RuntimeError(
                    'Could not load pretrained ResNet50 weights; do not silently fall back to random weights.'
                ) from exc
        else:
            self.encoder = resnet50(weights=None)
        self.dec3 = DecodeBlock50(2048, 1024, 256)
        self.dec2 = DecodeBlock50(256, 512, 128)
        self.dec1 = DecodeBlock50(128, 256, 96)
        self.dec0 = DecodeBlock50(96, 64, 64)
        self.dec_final = DecodeBlock50(64, 0, 32)
        self.out = nn.Conv2d(32, 1, 1)
        self.register_buffer(
            'imnet_mean', torch.tensor([0.485, 0.456, 0.406]).view(1, 3, 1, 1), persistent=False
        )
        self.register_buffer(
            'imnet_std', torch.tensor([0.229, 0.224, 0.225]).view(1, 3, 1, 1), persistent=False
        )

    def train(self, mode=True):
        super().train(mode)
        self.encoder.eval()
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
        x = self.dec3(b, s3)
        x = self.dec2(x, s2)
        x = self.dec1(x, s1)
        x = self.dec0(x, s0)
        x = self.dec_final(x, size=rgb.shape[-2:])
        return self.out(x)
