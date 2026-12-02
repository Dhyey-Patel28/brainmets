/** Shared types for volumes and masks. Voxel order is NIfTI order: x fastest, then y, then z. */

export type Dims = [number, number, number];

/** 4x4 row-major voxel -> world affine (mm). */
export type Affine = number[][];

export type NumericArray = Uint8Array | Int8Array | Int16Array | Uint16Array | Int32Array | Uint32Array | Float32Array | Float64Array;

export interface Volume {
  dims: Dims;
  affine: Affine;
  /** Where the affine came from; 'pixdim' means the file declared no orientation. */
  affineSource: 'sform' | 'qform' | 'pixdim' | 'declared';
  data: NumericArray;
}

export interface BinaryMask {
  dims: Dims;
  affine: Affine;
  data: Uint8Array; // 0 / 1
}

export interface Confusion {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
}

export interface SegmentationMetrics extends Confusion {
  dice: number;
  iou: number;
  predVoxels: number;
  truthVoxels: number;
  /** True when both masks are empty and Dice/IoU were defined as 1 by convention. */
  bothEmpty: boolean;
}

export type Connectivity = 6 | 18 | 26;

export interface RegionStat {
  label: number;
  size: number;
  overlap: number;
  /** overlap / size */
  fraction: number;
  covered: boolean;
  small: boolean;
  /** centroid in voxel coordinates */
  centroid: [number, number, number];
}

export interface CoverageResult {
  criterion: { minOverlapFraction: number; smallBelowVoxels: number; connectivity: Connectivity };
  regions: RegionStat[];
  nRegions: number;
  nCovered: number;
  nSmall: number;
  nSmallCovered: number;
  /** regions overlapping by at least one voxel (the lenient package helper's definition) */
  nAnyOverlap: number;
}
