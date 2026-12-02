/**
 * Minimal NIfTI-1 reader/writer (local, in-browser or Node). Enough to validate shape + affine and to
 * read voxel data for metric computation. Display is delegated to NiiVue, which reads the same bytes.
 *
 * Supported: .nii and .nii.gz, little/big endian, 3D volumes, datatypes
 * uint8, int8, int16, uint16, int32, uint32, float32, float64. Affine from sform, else qform, else pixdim.
 */
import type { Affine, Dims, NumericArray, Volume } from './types';

const DT = {
  2: { name: 'uint8', bytes: 1 },
  4: { name: 'int16', bytes: 2 },
  8: { name: 'int32', bytes: 4 },
  16: { name: 'float32', bytes: 4 },
  64: { name: 'float64', bytes: 8 },
  256: { name: 'int8', bytes: 1 },
  512: { name: 'uint16', bytes: 2 },
  768: { name: 'uint32', bytes: 4 },
} as const;
export type NiftiDatatype = 'uint8' | 'int8' | 'int16' | 'uint16' | 'int32' | 'uint32' | 'float32' | 'float64';
const CODE_BY_NAME: Record<NiftiDatatype, number> = { uint8: 2, int16: 4, int32: 8, float32: 16, float64: 64, int8: 256, uint16: 512, uint32: 768 };

export function isGzip(bytes: Uint8Array): boolean {
  return bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

export async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function gzip(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function quaternionToAffine(b: number, c: number, d: number, qx: number, qy: number, qz: number, dx: number, dy: number, dz: number, qfac: number): Affine {
  let a = 1 - (b * b + c * c + d * d);
  a = a < 1e-7 ? 0 : Math.sqrt(a);
  const R = [
    [a * a + b * b - c * c - d * d, 2 * b * c - 2 * a * d, 2 * b * d + 2 * a * c],
    [2 * b * c + 2 * a * d, a * a + c * c - b * b - d * d, 2 * c * d - 2 * a * b],
    [2 * b * d - 2 * a * c, 2 * c * d + 2 * a * b, a * a + d * d - c * c - b * b],
  ];
  const sz = qfac < 0 ? -dz : dz;
  return [
    [R[0][0] * dx, R[0][1] * dy, R[0][2] * sz, qx],
    [R[1][0] * dx, R[1][1] * dy, R[1][2] * sz, qy],
    [R[2][0] * dx, R[2][1] * dy, R[2][2] * sz, qz],
    [0, 0, 0, 1],
  ];
}

export async function parseNifti(input: ArrayBuffer | Uint8Array): Promise<Volume> {
  let bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (isGzip(bytes)) bytes = await gunzip(bytes);
  if (bytes.length < 352) throw new Error('File too small to be NIfTI-1');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let le = true;
  if (view.getInt32(0, true) !== 348) {
    if (view.getInt32(0, false) === 348) le = false;
    else throw new Error('Not a NIfTI-1 file (sizeof_hdr != 348); NIfTI-2 is not supported');
  }
  const magic = String.fromCharCode(bytes[344], bytes[345], bytes[346]);
  if (magic !== 'n+1') throw new Error(`Unsupported NIfTI magic "${magic}" (expected single-file n+1)`);
  const ndim = view.getInt16(40, le);
  const nx = view.getInt16(42, le), ny = view.getInt16(44, le), nz = view.getInt16(46, le);
  const nt = ndim >= 4 ? view.getInt16(48, le) : 1;
  if (ndim < 3 || ndim > 4 || (ndim === 4 && nt !== 1)) throw new Error(`Expected a 3D volume, got dim[0]=${ndim}${ndim === 4 ? ` with ${nt} volumes` : ''}`);
  if (nx < 1 || ny < 1 || nz < 1) throw new Error('Invalid dimensions');
  const datatype = view.getInt16(70, le);
  const spec = (DT as Record<number, { name: NiftiDatatype; bytes: number }>)[datatype];
  if (!spec) throw new Error(`Unsupported NIfTI datatype code ${datatype}`);
  const voxOffset = Math.round(view.getFloat32(108, le));
  const n = nx * ny * nz;
  if (voxOffset < 352 || voxOffset + n * spec.bytes > bytes.length) throw new Error('Truncated NIfTI data');
  // Copy to an aligned buffer so typed arrays work regardless of byteOffset/endianness.
  const raw = new DataView(new ArrayBuffer(n * spec.bytes));
  new Uint8Array(raw.buffer).set(bytes.subarray(voxOffset, voxOffset + n * spec.bytes));
  let data: NumericArray;
  const get = (i: number): number => {
    switch (spec.name) {
      case 'uint8': return raw.getUint8(i);
      case 'int8': return raw.getInt8(i);
      case 'int16': return raw.getInt16(i * 2, le);
      case 'uint16': return raw.getUint16(i * 2, le);
      case 'int32': return raw.getInt32(i * 4, le);
      case 'uint32': return raw.getUint32(i * 4, le);
      case 'float32': return raw.getFloat32(i * 4, le);
      default: return raw.getFloat64(i * 8, le);
    }
  };
  const slope = view.getFloat32(112, le);
  const inter = view.getFloat32(116, le);
  const scaled = Number.isFinite(slope) && slope !== 0 && (slope !== 1 || inter !== 0);
  if (scaled) {
    const f = new Float32Array(n);
    for (let i = 0; i < n; i++) f[i] = get(i) * slope + (Number.isFinite(inter) ? inter : 0);
    data = f;
  } else {
    switch (spec.name) {
      case 'uint8': data = new Uint8Array(n); break;
      case 'int8': data = new Int8Array(n); break;
      case 'int16': data = new Int16Array(n); break;
      case 'uint16': data = new Uint16Array(n); break;
      case 'int32': data = new Int32Array(n); break;
      case 'uint32': data = new Uint32Array(n); break;
      case 'float32': data = new Float32Array(n); break;
      default: data = new Float64Array(n);
    }
    for (let i = 0; i < n; i++) data[i] = get(i);
  }
  const { affine, source } = affineFromHeader(view, le);
  return { dims: [nx, ny, nz], affine, affineSource: source, data };
}

function affineFromHeader(view: DataView, le: boolean): { affine: Affine; source: Volume['affineSource'] } {
  const qformCode = view.getInt16(252, le);
  const sformCode = view.getInt16(254, le);
  let affine: Affine;
  let source: Volume['affineSource'];
  if (sformCode > 0) {
    const row = (o: number) => [view.getFloat32(o, le), view.getFloat32(o + 4, le), view.getFloat32(o + 8, le), view.getFloat32(o + 12, le)];
    affine = [row(280), row(296), row(312), [0, 0, 0, 1]];
    source = 'sform';
  } else if (qformCode > 0) {
    const pd = (i: number) => view.getFloat32(76 + 4 * i, le);
    affine = quaternionToAffine(view.getFloat32(256, le), view.getFloat32(260, le), view.getFloat32(264, le),
      view.getFloat32(268, le), view.getFloat32(272, le), view.getFloat32(276, le), pd(1), pd(2), pd(3), pd(0) < 0 ? -1 : 1);
    source = 'qform';
  } else {
    const pd = (i: number) => view.getFloat32(76 + 4 * i, le) || 1;
    affine = [[pd(1), 0, 0, 0], [0, pd(2), 0, 0], [0, 0, pd(3), 0], [0, 0, 0, 1]];
    source = 'pixdim';
  }
  if (affine.some((r) => r.some((v) => !Number.isFinite(v)))) throw new Error('Non-finite affine in header');
  return { affine, source };
}

/**
 * Header-only read of an UNCOMPRESSED NIfTI-1 (shape + affine, no voxel decoding). Used to validate geometry of large
 * image volumes that are handed to the viewer as-is.
 */
export function parseNiftiHeader(bytes: Uint8Array): Pick<Volume, 'dims' | 'affine' | 'affineSource'> {
  if (bytes.length < 352) throw new Error('File too small to be NIfTI-1');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let le = true;
  if (view.getInt32(0, true) !== 348) {
    if (view.getInt32(0, false) === 348) le = false;
    else throw new Error('Not a NIfTI-1 file (sizeof_hdr != 348); NIfTI-2 is not supported');
  }
  const ndim = view.getInt16(40, le);
  const nt = ndim >= 4 ? view.getInt16(48, le) : 1;
  if (ndim < 3 || ndim > 4 || (ndim === 4 && nt !== 1)) throw new Error(`Expected a 3D volume, got dim[0]=${ndim}`);
  const dims: Dims = [view.getInt16(42, le), view.getInt16(44, le), view.getInt16(46, le)];
  const { affine, source } = affineFromHeader(view, le);
  return { dims, affine, affineSource: source };
}

export interface WriteOptions {
  dims: Dims;
  affine: Affine;
  data: ArrayLike<number>;
  datatype: NiftiDatatype;
  description?: string;
}

/** Write an uncompressed single-file NIfTI-1 with sform_code = 1 (scanner anatomical). */
export function writeNifti(opts: WriteOptions): Uint8Array {
  const { dims, affine, data, datatype } = opts;
  const spec = (DT as Record<number, { name: NiftiDatatype; bytes: number }>)[CODE_BY_NAME[datatype]];
  const n = dims[0] * dims[1] * dims[2];
  if (data.length !== n) throw new Error(`Data length ${data.length} does not match dims ${dims.join('x')}`);
  const out = new Uint8Array(352 + n * spec.bytes);
  const v = new DataView(out.buffer);
  v.setInt32(0, 348, true);
  v.setInt16(40, 3, true);
  v.setInt16(42, dims[0], true); v.setInt16(44, dims[1], true); v.setInt16(46, dims[2], true);
  for (let i = 4; i < 8; i++) v.setInt16(40 + 2 * i, 1, true);
  v.setInt16(70, CODE_BY_NAME[datatype], true);
  v.setInt16(72, spec.bytes * 8, true);
  const colNorm = (c: number) => Math.hypot(affine[0][c], affine[1][c], affine[2][c]);
  v.setFloat32(76, 1, true);
  v.setFloat32(80, colNorm(0), true); v.setFloat32(84, colNorm(1), true); v.setFloat32(88, colNorm(2), true);
  v.setFloat32(108, 352, true);
  v.setFloat32(112, 1, true); v.setFloat32(116, 0, true);
  v.setInt8(123, 2); // xyzt_units: mm
  const desc = (opts.description ?? 'BrainMets Explorer').slice(0, 79);
  for (let i = 0; i < desc.length; i++) out[148 + i] = desc.charCodeAt(i) & 0x7f;
  v.setInt16(252, 0, true); // qform_code
  v.setInt16(254, 1, true); // sform_code
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) v.setFloat32(280 + 16 * r + 4 * c, affine[r][c], true);
  out.set([0x6e, 0x2b, 0x31, 0], 344); // "n+1\0"
  const body = new DataView(out.buffer, 352);
  for (let i = 0; i < n; i++) {
    const x = data[i];
    switch (datatype) {
      case 'uint8': body.setUint8(i, x); break;
      case 'int8': body.setInt8(i, x); break;
      case 'int16': body.setInt16(i * 2, x, true); break;
      case 'uint16': body.setUint16(i * 2, x, true); break;
      case 'int32': body.setInt32(i * 4, x, true); break;
      case 'uint32': body.setUint32(i * 4, x, true); break;
      case 'float32': body.setFloat32(i * 4, x, true); break;
      default: body.setFloat64(i * 8, x, true);
    }
  }
  return out;
}
