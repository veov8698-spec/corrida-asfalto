// Ruído procedural: gradiente com derivadas analíticas, fBm, fBm "erodido" e ridged.
export function ihash(x: number, y: number, s: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return h >>> 0;
}
export const rnd2 = (x: number, y: number, s = 0) => ihash(x, y, s) / 4294967296;

const GX = new Float32Array(256);
const GY = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const a = (i / 256) * Math.PI * 2 + (i % 7) * 0.13;
  GX[i] = Math.cos(a);
  GY[i] = Math.sin(a);
}

export const nout = new Float32Array(3);

/** Ruído de gradiente com derivadas. Resultado em nout = [valor, dx, dy]. */
export function noised(x: number, y: number, seed = 0) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const dux = 30 * fx * fx * (fx - 1) * (fx - 1);
  const duy = 30 * fy * fy * (fy - 1) * (fy - 1);
  const h00 = ihash(ix, iy, seed) & 255, h10 = ihash(ix + 1, iy, seed) & 255;
  const h01 = ihash(ix, iy + 1, seed) & 255, h11 = ihash(ix + 1, iy + 1, seed) & 255;
  const a = GX[h00] * fx + GY[h00] * fy;
  const b = GX[h10] * (fx - 1) + GY[h10] * fy;
  const c = GX[h01] * fx + GY[h01] * (fy - 1);
  const d = GX[h11] * (fx - 1) + GY[h11] * (fy - 1);
  const k = a - b - c + d;
  nout[0] = (a + ux * (b - a) + uy * (c - a) + ux * uy * k) * 1.4;
  nout[1] = (GX[h00] + ux * (GX[h10] - GX[h00]) + uy * (GX[h01] - GX[h00]) + ux * uy * (GX[h00] - GX[h10] - GX[h01] + GX[h11]) + dux * (b - a + uy * k)) * 1.4;
  nout[2] = (GY[h00] + ux * (GY[h10] - GY[h00]) + uy * (GY[h01] - GY[h00]) + ux * uy * (GY[h00] - GY[h10] - GY[h01] + GY[h11]) + duy * (c - a + ux * k)) * 1.4;
}

export function noise(x: number, y: number, seed = 0): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const h00 = ihash(ix, iy, seed) & 255, h10 = ihash(ix + 1, iy, seed) & 255;
  const h01 = ihash(ix, iy + 1, seed) & 255, h11 = ihash(ix + 1, iy + 1, seed) & 255;
  const a = GX[h00] * fx + GY[h00] * fy;
  const b = GX[h10] * (fx - 1) + GY[h10] * fy;
  const c = GX[h01] * fx + GY[h01] * (fy - 1);
  const d = GX[h11] * (fx - 1) + GY[h11] * (fy - 1);
  return (a + ux * (b - a) + uy * (c - a) + ux * uy * (a - b - c + d)) * 1.4;
}

/** fBm [-1,1] aprox. */
export function fbm(x: number, y: number, oct: number, seed = 0): number {
  let a = 0.5, s = 0, nx = x, ny = y;
  for (let i = 0; i < oct; i++) {
    s += a * noise(nx, ny, seed + i * 17);
    const t = nx * 0.8 - ny * 0.6;
    ny = (nx * 0.6 + ny * 0.8) * 2.02;
    nx = t * 2.02;
    a *= 0.5;
  }
  return s * 1.9;
}

/** fBm com amortecimento por gradiente (aparência erodida) -> aprox [0,1]. */
export function erodedFbm(x: number, y: number, oct: number, seed = 0): number {
  let a = 0, b = 0.5, dx = 0, dy = 0, nx = x, ny = y;
  for (let i = 0; i < oct; i++) {
    noised(nx, ny, seed + i * 31);
    dx += nout[1]; dy += nout[2];
    a += (b * (nout[0] + 0.5)) / (1 + 1.2 * (dx * dx + dy * dy));
    const t = nx * 0.8 - ny * 0.6;
    ny = (nx * 0.6 + ny * 0.8) * 2.0;
    nx = t * 2.0;
    b *= 0.5;
  }
  return a * 1.5;
}

/** Ridged multifractal 0..1 */
export function ridged(x: number, y: number, oct: number, seed = 0): number {
  let s = 0, a = 0.5, w = 1, nx = x, ny = y;
  for (let i = 0; i < oct; i++) {
    let n = 1 - Math.abs(noise(nx, ny, seed + i * 13)) * 1.6;
    n = Math.max(0, n);
    n *= n;
    n *= w;
    w = Math.min(1, Math.max(0, n * 1.6));
    s += n * a;
    const t = nx * 0.8 - ny * 0.6;
    ny = (nx * 0.6 + ny * 0.8) * 2.1;
    nx = t * 2.1;
    a *= 0.5;
  }
  return s * 1.5;
}

/** Número de oitavas útil para uma resolução de amostragem (LOD). */
export function octFor(baseWavelength: number, res: number, max: number): number {
  const n = Math.floor(Math.log2(baseWavelength / (res * 2.2))) + 1;
  return Math.max(1, Math.min(max, n));
}

export const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
