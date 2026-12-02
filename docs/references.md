# Research references and acknowledgments

## Data and methods

- The Cancer Imaging Archive distributes the **PRETREAT-METSTOBRAIN-MASKS** collection. The data authors provide pretreatment MRI and expert reference segmentations. Consult the collection record for its data citation and access terms. [Collection](https://www.cancerimagingarchive.net/collection/pretreat-metstobrain-masks/) · [Dataset DOI](https://doi.org/10.7937/6be1-r748) · [Dataset paper](https://pmc.ncbi.nlm.nih.gov/articles/PMC10904366/)
- The modality experiments draw on prior work on the contribution of contrast-enhanced T1 and FLAIR. [Identifying core MRI sequences for reliable automatic brain metastasis segmentation](https://pubmed.ncbi.nlm.nih.gov/37678623/)
- The encoder–decoders draw on U-Net and residual networks. Pretrained encoder weights were obtained through torchvision. [Ronneberger et al., U-Net](https://arxiv.org/abs/1505.04597) · [He et al., Deep Residual Learning](https://arxiv.org/abs/1512.03385)
- The volumetric experiment uses MONAI’s U-Net and sliding-window inference. The nested decoder is a lightweight project implementation influenced by U-Net++. [3D U-Net](https://arxiv.org/abs/1606.06650) · [MONAI networks](https://monai.readthedocs.io/en/latest/networks.html) · [MONAI inferers](https://monai.readthedocs.io/en/stable/inferers.html) · [Zhou et al., UNet++](https://arxiv.org/abs/1807.10165)

## External models

| Pilot | Upstream sources and local adaptation |
|---|---|
| 46–47, Met-Seg | Ottesen et al., *2.5D and 3D segmentation of brain metastases with deep learning on multinational MRI data*. The local adapter leaves the missing BRAVO input at zero and scores enhancing, core and whole-tumor targets separately. [Paper](https://doi.org/10.3389/fninf.2022.1056068) · [Authors’ repository](https://github.com/JonOttesen/Met-Seg) · [3D weights](https://drive.google.com/file/d/1zL5oiwE48LVXTsDd7kiJ8KN-hx4oGAiB/view) · [BrainMetShare](https://aimi.stanford.edu/datasets/brainmetshare) |
| 49, HD-BM | Pflüger et al., *Automated detection and quantification of brain metastases on clinical MRI data using artificial neural networks*. The pilot used the official weights through legacy nnU-Net with fold 0 and mirroring disabled. [Paper](https://doi.org/10.1093/noajnl/vdac138) · [HD-BM](https://github.com/CCI-Bonn/HD-BM) · [Weights](https://zenodo.org/records/7024601) · [nnU-Net](https://doi.org/10.1038/s41592-020-01008-z) |
| 50, mmFormer and M2FTrans | The authors’ implementations and author-linked glioma-era BraTS weights were used in a cross-dataset transfer pilot. The local worker adapts input preparation and checkpoint loading. [mmFormer](https://github.com/YaoZhang93/mmFormer) · [M2FTrans](https://github.com/Jun-Jie-Shi/M2FTrans) |

Upstream authors retain attribution for their implementations and weights. The local Git release contains project-authored code and source links. Third-party source trees, binaries and checkpoints remain outside the release.
