import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { world, newSample, fieldsAt, type Fields } from './world';
import { fbm, noise, rnd2, smoothstep, clamp, mulberry } from './noise';
import { patchAtmos, ATM } from './atmosphere';
import { acgTex, pbrTex } from './textures';

const VEG_CAR = {
  uCarPos: { value: new THREE.Vector3(1e9, 0, 1e9) },
  uCarFwd: { value: new THREE.Vector3(0, 0, -1) },
  uCarHalf: { value: new THREE.Vector2(1.05, 2.35) },
};

function nearGasStation(x: number, z: number) {
  for (let k = 0; k < world.gasStations.length; k++) {
    const gs = world.gasStations[k];
    const dx = x - gs.x, dz = z - gs.z;
    const r = gs.radius + 4;
    if (dx * dx + dz * dz < r * r) return true;
  }
  return false;
}

function nearPlayerSpawn(x: number, z: number) {
  const ph = world.playerHome;
  if (!ph) return false;
  const dx = x - ph.spawnX, dz = z - ph.spawnZ;
  return dx * dx + dz * dz < 64;
}

// ---------- construtor de geometria ----------
class GB {
  pos: number[] = []; nor: number[] = []; col: number[] = []; uv: number[] = []; idx: number[] = [];
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, c: number[], u: number, v: number) {
    this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.col.push(c[0], c[1], c[2]); this.uv.push(u, v);
    return this.pos.length / 3 - 1;
  }
  tri(a: number, b: number, c: number) { this.idx.push(a, b, c); }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    return g;
  }
}
type V3 = [number, number, number];
const mix3 = (a: number[], b: number[], t: number): number[] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Tubo orgânico ao longo de uma polilinha (troncos, galhos, braços de cacto com costelas 3D opcionais). */
function tube(gb: GB, pts: V3[], radii: number[], seg: number, colorFn: (t: number) => number[], uBase: number, vScale: number, capTip = false, uSpan = 0.25, ribFreq = 0, ribAmp = 0) {
  const first = gb.pos.length / 3;
  let vAcc = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2];
    const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
    let px = 0, py = 0, pz = 1;
    if (Math.abs(tz) > 0.9) { px = 1; pz = 0; }
    let ux = ty * pz - tz * py, uy = tz * px - tx * pz, uz = tx * py - ty * px;
    const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
    const vx = ty * uz - tz * uy, vy = tz * ux - tx * uz, vz = tx * uy - ty * ux;
    if (i > 0) vAcc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
    const rootAo = pts[0][1] < 0.25 ? (0.62 + 0.38 * smoothstep(-0.08, 0.72, pts[i][1])) : 1;
    const cRaw = colorFn(i / (pts.length - 1));
    const c = [cRaw[0] * rootAo, cRaw[1] * rootAo, cRaw[2] * rootAo];
    const vp = (vAcc * vScale) % 2;
    const vCoord = 0.04 + 0.92 * (vp <= 1 ? vp : 2 - vp);
    for (let k = 0; k <= seg; k++) {
      const ang = (k / seg) * Math.PI * 2;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const rx = ux * ca + vx * sa, ry = uy * ca + vy * sa, rz = uz * ca + vz * sa;
      const rMod = ribAmp > 0 ? 1 + ribAmp * Math.cos(ang * ribFreq) : 1;
      const rCur = radii[i] * rMod;
      let nx = rx, ny = ry, nz = rz;
      if (ribAmp > 0) {
        const ax = -ux * sa + vx * ca, ay = -uy * sa + vy * ca, az = -uz * sa + vz * ca;
        const tilt = ribFreq * ribAmp * Math.sin(ang * ribFreq) * 0.72;
        nx += ax * tilt; ny += ay * tilt; nz += az * tilt;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;
      }
      gb.vert(pts[i][0] + rx * rCur, pts[i][1] + ry * rCur, pts[i][2] + rz * rCur, nx, ny, nz, c, uBase + uSpan * (k / seg), vCoord);
    }
  }
  for (let i = 0; i < pts.length - 1; i++) for (let k = 0; k < seg; k++) {
    const a = first + i * (seg + 1) + k, b = a + 1, c = a + seg + 1, d = c + 1;
    gb.tri(a, c, b); gb.tri(b, c, d);
  }
  if (capTip) {
    const p = pts[pts.length - 1];
    const tipCol = colorFn(1);
    const top = gb.vert(p[0], p[1] + radii[radii.length - 1] * 1.15, p[2], 0, 1, 0, tipCol, uBase + uSpan * 0.5, 0.95);
    const lastRing = first + (pts.length - 1) * (seg + 1);
    for (let k = 0; k < seg; k++) gb.tri(lastRing + k, top, lastRing + k + 1);
  }
}

/** Cartão 3D levemente arqueado de folhagem com normais esféricas de copa. */
function leafCard(gb: GB, bx: number, by: number, bz: number, dx: number, dy: number, dz: number, wid: number, arch: number, uv: [number, number, number, number], cBase: number[], cTip: number[], crown: V3) {
  const len = Math.hypot(dx, dy, dz) || 1;
  const fx = dx / len, fy = dy / len, fz = dz / len;
  let sx = -fz, sy = 0, sz = fx;
  if (Math.hypot(sx, sz) < 0.05) { sx = 1; sz = 0; }
  const sl = Math.hypot(sx, sy, sz) || 1; sx /= sl; sy /= sl; sz /= sl;
  const ux = fy * sz - fz * sy, uy = fz * sx - fx * sz, uz = fx * sy - fy * sx;
  const hw = wid * 0.5;
  const mx = bx + dx * 0.5 + ux * arch, my = by + dy * 0.5 + uy * arch, mz = bz + dz * 0.5 + uz * arch;
  const ex = bx + dx, ey = by + dy, ez = bz + dz;
  const cMid = mix3(cBase, cTip, 0.55);
  const normAt = (px: number, py: number, pz: number): V3 => {
    let nx = px - crown[0], ny = (py - crown[1]) * 1.15 + 0.35, nz = pz - crown[2];
    const nl = Math.hypot(nx, ny, nz) || 1;
    return [nx / nl, ny / nl, nz / nl];
  };
  const [u0, v0, u1, v1] = uv;
  const vm = (v0 + v1) * 0.5;
  const n0 = normAt(bx - sx * hw, by, bz - sz * hw), n1 = normAt(bx + sx * hw, by, bz + sz * hw);
  const n2 = normAt(mx - sx * hw * 1.08, my, mz - sz * hw * 1.08), n3 = normAt(mx + sx * hw * 1.08, my, mz + sz * hw * 1.08);
  const n4 = normAt(ex - sx * hw * 0.72, ey, ez - sz * hw * 0.72), n5 = normAt(ex + sx * hw * 0.72, ey, ez + sz * hw * 0.72);
  const i0 = gb.vert(bx - sx * hw, by - sy * hw, bz - sz * hw, n0[0], n0[1], n0[2], cBase, u0, v0);
  const i1 = gb.vert(bx + sx * hw, by + sy * hw, bz + sz * hw, n1[0], n1[1], n1[2], cBase, u1, v0);
  const i2 = gb.vert(mx - sx * hw * 1.08, my - sy * hw * 1.08, mz - sz * hw * 1.08, n2[0], n2[1], n2[2], cMid, u0, vm);
  const i3 = gb.vert(mx + sx * hw * 1.08, my + sy * hw * 1.08, mz + sz * hw * 1.08, n3[0], n3[1], n3[2], cMid, u1, vm);
  const i4 = gb.vert(ex - sx * hw * 0.72, ey - sy * hw * 0.72, ez - sz * hw * 0.72, n4[0], n4[1], n4[2], cTip, u0, v1);
  const i5 = gb.vert(ex + sx * hw * 0.72, ey + sy * hw * 0.72, ez + sz * hw * 0.72, n5[0], n5[1], n5[2], cTip, u1, v1);
  gb.tri(i0, i2, i1); gb.tri(i1, i2, i3);
  gb.tri(i2, i4, i3); gb.tri(i3, i4, i5);
}

function foliageCluster(gb: GB, cx: number, cy: number, cz: number, rx: number, ry: number, nCards: number, uv: [number, number, number, number], cDark: number[], cLight: number[], crown: V3, rnd: () => number, droop = 0.08) {
  for (let i = 0; i < nCards; i++) {
    const az = (i / nCards) * Math.PI * 2 + (rnd() - 0.5) * 0.65;
    const el = -0.22 + rnd() * 1.15;
    const rOff = (0.12 + 0.42 * rnd());
    const bx = cx + Math.cos(az) * rx * rOff * 0.35;
    const by = cy + (rnd() - 0.45) * ry * 0.45;
    const bz = cz + Math.sin(az) * rx * rOff * 0.35;
    const L = rx * (0.78 + 0.46 * rnd());
    const dx = Math.cos(az) * Math.cos(el) * L;
    const dy = (Math.sin(el) - droop) * ry * (0.85 + 0.35 * rnd());
    const dz = Math.sin(az) * Math.cos(el) * L;
    const sunK = Math.max(0, Math.min(1, (by + dy - crown[1]) / Math.max(0.8, ry * 1.8) + 0.55));
    const cB = mix3(cDark, cLight, sunK * 0.45);
    const cT = mix3(cDark, cLight, 0.45 + sunK * 0.55);
    leafCard(gb, bx, by, bz, dx, dy, dz, L * (0.78 + 0.28 * rnd()), L * 0.14 * (rnd() > 0.5 ? 1 : -1), uv, cB, cT, crown);
    if (i % 2 === 0) {
      const pAz = az + 1.57;
      const hw = L * 0.42;
      leafCard(gb, bx + dx * 0.15 - Math.cos(pAz) * hw * 0.2, by + dy * 0.1, bz + dz * 0.15 - Math.sin(pAz) * hw * 0.2, dx * 0.88, dy * 0.88 + 0.22, dz * 0.88, L * 0.72, -L * 0.12, uv, cB, cT, crown);
    }
  }
}

const UV_BROADLEAF: [number, number, number, number] = [0.008, 0.508, 0.242, 0.992];
const UV_JOSHUA_ROSETTE: [number, number, number, number] = [0.258, 0.508, 0.492, 0.992];
const UV_PINE_BOUGH: [number, number, number, number] = [0.008, 0.258, 0.242, 0.492];
const UV_PALM_FROND: [number, number, number, number] = [0.008, 0.008, 0.242, 0.242];
const UV_SCRUB_TWIG: [number, number, number, number] = [0.258, 0.008, 0.492, 0.492];

// ---------- espécies realistas ----------
function buildPine(seed: number, H: number, nWh: number, Rmax: number, lo: boolean) {
  const rnd = mulberry(seed);
  const gb = new GB();
  const lean = [(rnd() - 0.5) * 0.7, (rnd() - 0.5) * 0.7];
  const pts: V3[] = [], radii: number[] = [];
  const n = lo ? 5 : 8;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    pts.push([lean[0] * t * t, H * 0.97 * t, lean[1] * t * t]);
    radii.push((0.48 - 0.41 * t) * (1 + (i === 0 ? 0.32 : 0)) * (H / 18));
  }
  pts.unshift([0, -0.42, 0]);
  radii.unshift(radii[0] * 1.24);
  tube(gb, pts, radii, lo ? 6 : 10, (t) => [0.82 - t * 0.15, 0.70 - t * 0.14, 0.58 - t * 0.12], 0.51, 0.56, true, 0.25);
  const crown: V3 = [lean[0] * 0.5, H * 0.56, lean[1] * 0.5];
  const tiers = lo ? Math.max(9, Math.floor(nWh * 0.82)) : nWh + 4;
  for (let k = 0; k < tiers; k++) {
    const t = k / Math.max(1, tiers - 1);
    const y = H * (0.13 + 0.84 * t);
    const ox = lean[0] * t * t, oz = lean[1] * t * t;
    const r = Rmax * Math.pow(1 - t * 0.86, 0.72) + 0.58;
    const boughs = lo ? 6 : (k < tiers - 2 ? 9 : 7);
    for (let b = 0; b < boughs; b++) {
      const a = (b / boughs) * Math.PI * 2 + k * 0.65 + (rnd() - 0.5) * 0.28;
      const len = r * (0.86 + 0.32 * rnd());
      const droop = -0.30 * len + t * 0.24;
      const dx = Math.cos(a) * len, dz = Math.sin(a) * len;
      if (!lo && k < tiers - 3 && b % 2 === 0) {
        tube(gb, [[ox, y, oz], [ox + dx * 0.52, y + droop * 0.35, oz + dz * 0.52]], [0.08 * (1 - t * 0.6), 0.025], 4, () => [0.52, 0.41, 0.32], 0.51, 0.55, false, 0.25);
      }
      const sh = 0.76 + 0.32 * t + (rnd() - 0.5) * 0.10;
      const cB = [0.34 * sh, 0.49 * sh, 0.30 * sh];
      const cT = [0.64 * sh, 0.82 * sh, 0.52 * sh];
      leafCard(gb, ox + dx * 0.04, y + 0.04, oz + dz * 0.04, dx, droop, dz, len * 0.96, len * 0.18, UV_PINE_BOUGH, cB, cT, crown);
      leafCard(gb, ox + dx * 0.10, y + 0.14, oz + dz * 0.10, dx * 0.88, droop * 0.48 + 0.22, dz * 0.88, len * 0.82, -len * 0.20, UV_PINE_BOUGH, cB, cT, crown);
    }
  }
  const topOx = lean[0] * 0.96, topOz = lean[1] * 0.96, topY = H * 0.95;
  for (let b = 0; b < 4; b++) {
    const a = (b / 4) * Math.PI * 2 + 0.4;
    const dx = Math.cos(a) * 0.68, dz = Math.sin(a) * 0.68;
    leafCard(gb, topOx, topY, topOz, dx, 0.95, dz, 0.85, b % 2 === 0 ? 0.22 : -0.22, UV_PINE_BOUGH, [0.34, 0.48, 0.29], [0.68, 0.86, 0.54], crown);
  }
  return gb.build();
}

function buildOak(seed: number, scale: number, tone: number[], lo: boolean, sparse = false) {
  const rnd = mulberry(seed);
  const gb = new GB();
  const th = (2.5 + rnd() * 1.3) * scale;
  const leanX = (rnd() - 0.5) * 0.45 * scale, leanZ = (rnd() - 0.5) * 0.45 * scale;
  const pts: V3[] = [
    [0, -0.42, 0],
    [leanX * 0.25, th * 0.32, leanZ * 0.25],
    [leanX * 0.65, th * 0.68, leanZ * 0.65],
    [leanX, th, leanZ],
  ];
  const r0 = (sparse ? 0.38 : 0.52) * scale;
  tube(gb, pts, [r0 * 1.44, r0 * 0.88, r0 * 0.70, r0 * 0.55], lo ? 6 : 10, (t) => [0.84 - t * 0.10, 0.75 - t * 0.10, 0.66 - t * 0.08], 0.51, 0.58, false, 0.25);

  const crown: V3 = [leanX, th + 2.4 * scale, leanZ];
  const cDark = [tone[0] * 2.2 + 0.16, tone[1] * 2.1 + 0.18, tone[2] * 2.0 + 0.12];
  const cLight = [Math.min(1.15, cDark[0] * 1.65 + 0.12), Math.min(1.18, cDark[1] * 1.55 + 0.12), Math.min(1.0, cDark[2] * 1.45 + 0.08)];

  const nl = sparse ? 4 : 5;
  for (let i = 0; i < nl; i++) {
    const az = (i / nl) * Math.PI * 2 + (rnd() - 0.5) * 0.55;
    const el = (sparse ? 0.52 : 0.62) + rnd() * 0.45;
    const L = (2.8 + rnd() * 1.9) * scale;
    const topP = pts[3];
    const m1: V3 = [
      topP[0] + Math.cos(az) * L * 0.48 * Math.cos(el) + (rnd() - 0.5) * 0.35,
      topP[1] + Math.sin(el) * L * 0.44,
      topP[2] + Math.sin(az) * L * 0.48 * Math.cos(el) + (rnd() - 0.5) * 0.35,
    ];
    const e1: V3 = [
      topP[0] + Math.cos(az) * L * Math.cos(el),
      topP[1] + Math.sin(el) * L * 0.86,
      topP[2] + Math.sin(az) * L * Math.cos(el),
    ];
    tube(gb, [topP, m1, e1], [r0 * 0.46, r0 * 0.30, r0 * 0.15], lo ? 4 : 7, () => [0.76, 0.67, 0.58], 0.51, 0.32, false, 0.25);

    const nSub = sparse ? 2 : 3;
    for (let s = 0; s < nSub; s++) {
      const sAz = az + (s - (nSub - 1) / 2) * 0.72 + (rnd() - 0.5) * 0.25;
      const sEl = 0.28 + rnd() * 0.55;
      const sL = (1.35 + rnd() * 0.95) * scale;
      const bStart = s === 0 ? e1 : m1;
      const e2: V3 = [
        bStart[0] + Math.cos(sAz) * sL * Math.cos(sEl),
        bStart[1] + Math.sin(sEl) * sL,
        bStart[2] + Math.sin(sAz) * sL * Math.cos(sEl),
      ];
      if (!lo) tube(gb, [bStart, e2], [r0 * 0.16, r0 * 0.06], 5, () => [0.70, 0.61, 0.52], 0.51, 0.38, true, 0.25);
      const clR = (sparse ? 1.45 : 1.95 + rnd() * 0.55) * scale;
      foliageCluster(gb, e2[0], e2[1], e2[2], clR, clR * 0.78, lo ? 4 : (sparse ? 6 : 9), UV_BROADLEAF, cDark, cLight, crown, rnd, 0.06);
    }
    const mainR = (sparse ? 1.55 : 2.15) * scale;
    foliageCluster(gb, e1[0], e1[1] + 0.25 * scale, e1[2], mainR, mainR * 0.82, lo ? 4 : (sparse ? 6 : 10), UV_BROADLEAF, cDark, cLight, crown, rnd, 0.04);
  }
  if (!sparse) {
    foliageCluster(gb, crown[0], crown[1] + 1.2 * scale, crown[2], 2.2 * scale, 1.8 * scale, lo ? 5 : 10, UV_BROADLEAF, cDark, cLight, crown, rnd, 0.02);
  }
  return gb.build();
}

function buildPalm(seed: number, H: number, lo: boolean) {
  const rnd = mulberry(seed);
  const gb = new GB();
  const bend = 0.8 + rnd() * 1.3, az = rnd() * 6.28;
  const pts: V3[] = [], radii: number[] = [];
  const n = lo ? 5 : 11;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    pts.push([Math.cos(az) * bend * t * t * 1.5, H * t, Math.sin(az) * bend * t * t * 1.5]);
    radii.push((0.31 - 0.13 * t) * (1 + (i % 2 ? 0.06 : -0.03)));
  }
  pts.unshift([0, -0.38, 0]);
  radii.unshift(0.42);
  tube(gb, pts, radii, lo ? 6 : 9, (t) => [0.76 - 0.12 * t, 0.66 - 0.12 * t, 0.54 - 0.10 * t], 0.51, 0.72, true, 0.25);
  const top = pts[pts.length - 1];
  const crown: V3 = [top[0], top[1] + 0.5, top[2]];
  const nf = lo ? 8 : 15;
  for (let f = 0; f < nf; f++) {
    const a = (f / nf) * Math.PI * 2 + rnd() * 0.32;
    const tier = f % 3;
    const L = (3.4 + rnd() * 1.3) * (tier === 0 ? 1.05 : 0.92);
    const rise = tier === 0 ? -0.15 : tier === 1 ? 0.35 : 0.85;
    const dx = Math.cos(a) * L, dz = Math.sin(a) * L, dy = rise * 1.4 - 0.65;
    const sh = 0.78 + 0.26 * rnd();
    leafCard(gb, top[0], top[1] - 0.08, top[2], dx, dy, dz, 1.35 + rnd() * 0.35, 0.55, UV_PALM_FROND, [0.55 * sh, 0.68 * sh, 0.45 * sh], [0.85 * sh, 0.98 * sh, 0.68 * sh], crown);
  }
  return gb.build();
}

function buildSaguaro(seed: number, H: number, arms: number, lo: boolean) {
  const rnd = mulberry(seed);
  const gb = new GB();
  const trunkCol = (t: number) => {
    const cork = 1 - smoothstep(0.03, 0.20, t);
    const olive = [0.64 + 0.14 * t, 0.71 + 0.13 * t, 0.56 + 0.08 * t];
    const bark = [0.66, 0.56, 0.44];
    return mix3(olive, bark, cork * 0.82);
  };
  const armCol = (t: number) => [0.64 + 0.12 * t, 0.71 + 0.12 * t, 0.55 + 0.08 * t];
  const seg = lo ? 12 : 32;
  const ribF = lo ? 6 : 8;
  const pts: V3[] = [], radii: number[] = [];
  for (let i = 0; i < 9; i++) {
    const t = i / 8;
    pts.push([Math.sin(t * 2.4 + seed) * 0.06, H * t, Math.cos(t * 2.0 + seed) * 0.05]);
    const rBase = i === 0 ? 0.34 : i === 8 ? 0.13 : i === 7 ? 0.28 : 0.37 * (1 - 0.10 * t) * (1 + 0.04 * Math.sin(i * 1.9));
    radii.push(rBase);
  }
  tube(gb, pts, radii, seg, trunkCol, 0.785, 0.36, true, 0.21, ribF, 0.13);
  for (let a = 0; a < arms; a++) {
    const side = a % 2 ? 1 : -1;
    const y0 = H * (0.31 + 0.17 * rnd() + a * 0.09);
    const d = side * (0.92 + rnd() * 0.46);
    const up = H * (0.24 + 0.22 * rnd());
    const ap: V3[] = [[0, y0, 0], [d * 0.32, y0 + 0.02, 0], [d * 0.72, y0 + 0.14, 0], [d * 1.05, y0 + 0.38, 0], [d * 1.22, y0 + up * 0.56, 0], [d * 1.24, y0 + up, 0]];
    const rot = a * 2.1 + (rnd() - 0.5) * 1.05;
    const c = Math.cos(rot), s = Math.sin(rot);
    for (const p of ap) { const x = p[0]; p[0] = x * c; p[2] = x * s; }
    tube(gb, ap, [0.16, 0.24, 0.25, 0.24, 0.22, 0.11], lo ? 10 : 24, armCol, 0.785, 0.36, true, 0.21, lo ? 5 : 6, 0.12);
  }
  return gb.build();
}

function buildJoshua(seed: number, lo: boolean) {
  const rnd = mulberry(seed);
  const gb = new GB();
  const H0 = 1.9 + rnd() * 1.0;
  const leanX = (rnd() - 0.5) * 0.22, leanZ = (rnd() - 0.5) * 0.22;
  const crown: V3 = [leanX, H0 + 1.8, leanZ];

  const trunkPts: V3[] = [
    [0, -0.38, 0],
    [leanX * 0.3, H0 * 0.38, leanZ * 0.3],
    [leanX * 0.7, H0 * 0.72, leanZ * 0.7],
    [leanX, H0, leanZ],
  ];
  tube(gb, trunkPts, [0.46, 0.28, 0.25, 0.22], lo ? 6 : 10, (t) => [0.68 - t * 0.06, 0.58 - t * 0.06, 0.48 - t * 0.05], 0.51, 0.65, false, 0.25);

  const addRosette = (rx: number, ry: number, rz: number, dirX: number, dirY: number, dirZ: number, rad: number) => {
    const nCards = lo ? 5 : 9;
    for (let i = 0; i < nCards; i++) {
      const a = (i / nCards) * Math.PI * 2 + rnd() * 0.35;
      const tilt = 0.25 + rnd() * 0.65;
      const dx = dirX * rad * 0.55 + Math.cos(a) * rad * tilt;
      const dy = Math.max(0.28, dirY) * rad * (0.72 + 0.35 * rnd());
      const dz = dirZ * rad * 0.55 + Math.sin(a) * rad * tilt;
      const sh = 0.85 + rnd() * 0.28;
      leafCard(
        gb,
        rx - dx * 0.28, ry - dy * 0.22, rz - dz * 0.28,
        dx * 1.18, dy * 1.18, dz * 1.18,
        rad * (1.25 + 0.25 * rnd()),
        rad * 0.08,
        UV_JOSHUA_ROSETTE,
        [0.72 * sh, 0.74 * sh, 0.62 * sh],
        [0.98 * sh, 1.02 * sh, 0.84 * sh],
        crown
      );
    }
  };

  const forkBranch = (p0: V3, az: number, el: number, len: number, rStart: number, depth: number) => {
    const mid: V3 = [
      p0[0] + Math.cos(az) * Math.cos(el) * len * 0.52 + (rnd() - 0.5) * 0.16,
      p0[1] + Math.sin(el) * len * 0.48 + (depth === 2 ? -0.08 : 0.04),
      p0[2] + Math.sin(az) * Math.cos(el) * len * 0.52 + (rnd() - 0.5) * 0.16,
    ];
    const p1: V3 = [
      p0[0] + Math.cos(az) * Math.cos(el) * len,
      p0[1] + Math.sin(el) * len + 0.12,
      p0[2] + Math.sin(az) * Math.cos(el) * len,
    ];
    const rEnd = Math.max(0.085, rStart * 0.72);
    tube(gb, [p0, mid, p1], [rStart, (rStart + rEnd) * 0.52, rEnd], lo ? 5 : 8, (t) => [0.64 - t * 0.05, 0.55 - t * 0.05, 0.45 - t * 0.04], 0.51, 0.38, depth <= 0, 0.25);

    if (depth <= 0 || (depth === 1 && rnd() < 0.28)) {
      const dl = Math.hypot(p1[0] - mid[0], p1[1] - mid[1], p1[2] - mid[2]) || 1;
      addRosette(p1[0], p1[1], p1[2], (p1[0] - mid[0]) / dl, (p1[1] - mid[1]) / dl, (p1[2] - mid[2]) / dl, 0.68 + rnd() * 0.24);
      return;
    }
    if (!lo && rnd() < 0.35) {
      addRosette(p1[0], p1[1] + 0.05, p1[2], 0, 1, 0, 0.52);
    }
    const nForks = depth === 2 ? 3 : 2;
    for (let k = 0; k < nForks; k++) {
      const spread = nForks === 3 ? (k - 1) * 1.05 : (k === 0 ? -0.68 : 0.68);
      const nextAz = az + spread + (rnd() - 0.5) * 0.42;
      const nextEl = clamp(el + 0.18 + (rnd() - 0.42) * 0.48, 0.15, 1.25);
      forkBranch(p1, nextAz, nextEl, len * (0.74 + rnd() * 0.18), rEnd * 0.92, depth - 1);
    }
  };

  const baseTop = trunkPts[3];
  const nMain = 3;
  const baseRot = rnd() * Math.PI * 2;
  for (let m = 0; m < nMain; m++) {
    const az = baseRot + (m / nMain) * Math.PI * 2 + (rnd() - 0.5) * 0.45;
    const el = 0.42 + rnd() * 0.38;
    forkBranch(baseTop, az, el, 1.15 + rnd() * 0.45, 0.18, lo ? 1 : 2);
  }
  return gb.build();
}

function buildDeadTree(seed: number, lo: boolean) {
  const rnd = mulberry(seed);
  const gb = new GB();
  const H = 2.2 + rnd() * 1.4;
  const leanA = rnd() * Math.PI * 2, leanD = 0.55 + rnd() * 0.65;
  const p0: V3 = [0, -0.40, 0];
  const p1: V3 = [Math.cos(leanA) * leanD * 0.45, H * 0.42, Math.sin(leanA) * leanD * 0.45];
  const p2: V3 = [Math.cos(leanA) * leanD, H, Math.sin(leanA) * leanD];
  const bleach = (t: number) => [0.82 + 0.10 * t, 0.77 + 0.10 * t, 0.70 + 0.08 * t];
  tube(gb, [p0, p1, p2], [0.48, 0.25, 0.16], lo ? 6 : 10, bleach, 0.51, 0.62, false, 0.25);
  for (let r = 0; r < 3; r++) {
    const ra = leanA + Math.PI + (r - 1) * 0.95 + (rnd() - 0.5) * 0.3;
    tube(gb, [[0, 0.35, 0], [Math.cos(ra) * 0.65, 0.08, Math.sin(ra) * 0.65], [Math.cos(ra) * 1.15, -0.15, Math.sin(ra) * 1.15]], [0.16, 0.10, 0.04], lo ? 4 : 6, bleach, 0.51, 0.35, true, 0.25);
  }
  const branchDead = (s0: V3, az: number, el: number, L: number, rad: number, depth: number) => {
    const m: V3 = [s0[0] + Math.cos(az) * Math.cos(el) * L * 0.5 + (rnd() - 0.5) * 0.28, s0[1] + Math.sin(el) * L * 0.45, s0[2] + Math.sin(az) * Math.cos(el) * L * 0.5 + (rnd() - 0.5) * 0.28];
    const e: V3 = [s0[0] + Math.cos(az) * Math.cos(el) * L, s0[1] + Math.sin(el) * L, s0[2] + Math.sin(az) * Math.cos(el) * L];
    tube(gb, [s0, m, e], [rad, rad * 0.62, Math.max(0.02, rad * 0.28)], lo ? 4 : 7, bleach, 0.51, 0.4, depth === 0, 0.25);
    if (depth > 0) {
      branchDead(e, az - 0.6 - rnd() * 0.4, el + 0.15 + (rnd() - 0.5) * 0.4, L * 0.68, rad * 0.58, depth - 1);
      branchDead(e, az + 0.6 + rnd() * 0.4, el - 0.1 + (rnd() - 0.5) * 0.4, L * 0.64, rad * 0.52, depth - 1);
    }
  };
  for (let b = 0; b < 4; b++) {
    const az = (b / 4) * Math.PI * 2 + rnd() * 0.6;
    branchDead(b === 0 ? p1 : p2, az, 0.32 + rnd() * 0.55, 1.35 + rnd() * 0.65, 0.13, lo ? 1 : 2);
  }
  return gb.build();
}

function buildShrub(seed: number, tone: number[], lo: boolean, tall = 0.85) {
  const rnd = mulberry(seed);
  const gb = new GB();
  const crown: V3 = [0, 0.45 * tall, 0];
  const nCards = lo ? 5 : 12;
  const cDark = [tone[0] * 1.45 + 0.08, tone[1] * 1.45 + 0.08, tone[2] * 1.4 + 0.06];
  const cLight = [Math.min(1.1, cDark[0] * 1.5 + 0.12), Math.min(1.1, cDark[1] * 1.45 + 0.12), Math.min(1.0, cDark[2] * 1.4 + 0.08)];
  for (let i = 0; i < nCards; i++) {
    const a = (i / nCards) * Math.PI * 2 + (rnd() - 0.5) * 0.45;
    const tilt = 0.35 + rnd() * 0.65;
    const L = (0.75 + rnd() * 0.48);
    const dx = Math.cos(a) * L * tilt;
    const dy = L * tall * (0.68 + 0.42 * rnd());
    const dz = Math.sin(a) * L * tilt;
    leafCard(gb, Math.cos(a) * 0.08, -0.03, Math.sin(a) * 0.08, dx, dy, dz, L * 0.95, L * 0.08, UV_SCRUB_TWIG, cDark, cLight, crown);
  }
  return gb.build();
}

function buildPear(seed: number, lo: boolean) {
  const rnd = mulberry(seed);
  const gb = new GB();
  const addPad = (bx: number, by: number, bz: number, yaw: number, pitch: number, roll: number, h: number, w: number, woody: boolean): V3 => {
    const rings = lo ? 4 : 6, seg = lo ? 8 : 12;
    const first = gb.pos.length / 3;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
    const xf = (lx: number, ly: number, lz: number): V3 => {
      let x1 = lx * cr - ly * sr, y1 = lx * sr + ly * cr, z1 = lz;
      let y2 = y1 * cp - z1 * sp, z2 = y1 * sp + z1 * cp;
      return [bx + x1 * cy + z2 * sy, by + y2, bz - x1 * sy + z2 * cy];
    };
    for (let i = 0; i < rings; i++) {
      const t = i / (rings - 1);
      const profile = Math.sin(Math.pow(t, 0.74) * Math.PI);
      const rw = Math.max(0.032, w * (0.20 + 0.85 * profile));
      const rt = Math.max(0.018, 0.042 * (0.55 + 0.55 * profile));
      const cA = woody ? [0.62, 0.56, 0.43] : [0.56 + t * 0.10, 0.65 + t * 0.12, 0.45 + t * 0.08];
      for (let k = 0; k <= seg; k++) {
        const ang = (k / seg) * Math.PI * 2;
        const lx = Math.cos(ang) * rw, lz = Math.sin(ang) * rt, ly = t * h;
        const p = xf(lx, ly, lz);
        const n0 = xf(Math.cos(ang), 0.15 * (t - 0.5), Math.sin(ang) * 1.9);
        let nx = n0[0] - bx, ny = n0[1] - by, nz = n0[2] - bz;
        const nl = Math.hypot(nx, ny, nz) || 1;
        gb.vert(p[0], p[1], p[2], nx / nl, ny / nl, nz / nl, cA, 0.79 + 0.20 * (k / seg), 0.1 + 0.8 * t);
      }
    }
    for (let i = 0; i < rings - 1; i++) for (let k = 0; k < seg; k++) {
      const a = first + i * (seg + 1) + k, b = a + 1, c = a + seg + 1, d = c + 1;
      gb.tri(a, c, b); gb.tri(b, c, d);
    }
    return xf(0, h * 0.86, 0);
  };
  const roots = lo ? 2 : 3;
  for (let r = 0; r < roots; r++) {
    const a0 = (r / roots) * Math.PI * 2 + rnd() * 0.6;
    const tip1 = addPad(Math.cos(a0) * 0.12, -0.02, Math.sin(a0) * 0.12, a0, (rnd() - 0.5) * 0.45, (rnd() - 0.5) * 0.45, 0.36 + rnd() * 0.12, 0.19, true);
    const ch = lo ? 1 : 2;
    for (let j = 0; j < ch; j++) {
      addPad(tip1[0] + (rnd() - 0.5) * 0.08, tip1[1], tip1[2] + (rnd() - 0.5) * 0.08, a0 + (j - 0.5) * 0.9 + (rnd() - 0.5) * 0.4, (rnd() - 0.5) * 0.55, (rnd() - 0.5) * 0.6, 0.30 + rnd() * 0.12, 0.17, false);
    }
  }
  return gb.build();
}

function buildRock(seed: number, sx: number, sy: number, sz: number, lo: boolean) {
  const rnd = mulberry(seed);
  const gb = new GB();
  const addSmoothBoulder = (cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, detail: number, sOff: number) => {
    const ico = new THREE.IcosahedronGeometry(1, detail);
    const posAttr = ico.getAttribute('position') as THREE.BufferAttribute;
    const map = new Map<string, number>();
    const uPos: V3[] = [];
    const triIdx: number[] = [];
    const tiltA = (rnd() - 0.5) * 0.55, tiltB = (rnd() - 0.5) * 0.55;
    const ca = Math.cos(tiltA), sa = Math.sin(tiltA), cb = Math.cos(tiltB), sb = Math.sin(tiltB);

    for (let i = 0; i < posAttr.count; i++) {
      const vx = posAttr.getX(i), vy = posAttr.getY(i), vz = posAttr.getZ(i);
      const key = `${Math.round(vx * 2048)}_${Math.round(vy * 2048)}_${Math.round(vz * 2048)}`;
      let idx = map.get(key);
      if (idx === undefined) {
        const l = Math.hypot(vx, vy, vz) || 1;
        const nx = vx / l, ny = vy / l, nz = vz / l;
        const nMacro = fbm(nx * 1.6 + sOff, ny * 1.6 + nz * 1.6, 3, 17);
        const strata = Math.sin((ny * 5.5 + nMacro * 2.2) * Math.PI) * 0.055;
        const ridge = (1 - Math.abs(noise(nx * 2.8 + sOff, ny * 2.4, nz * 2.8 + 4))) * 0.18;
        const fine = noise(nx * 6.2 + sOff, ny * 6.2 + 2, nz * 6.2) * 0.05;
        const disp = 0.86 + nMacro * 0.24 + strata + ridge + fine;
        let px = nx * rx * disp, py = ny * ry * disp, pz = nz * rz * disp;
        if (py < -ry * 0.42) py = -ry * 0.42 + (py + ry * 0.42) * 0.28;
        let ty = py * ca - pz * sa, tz = py * sa + pz * ca; py = ty; pz = tz;
        let tx = px * cb - py * sb; ty = px * sb + py * cb; px = tx; py = ty;
        idx = uPos.length;
        uPos.push([cx + px, cy + py, cz + pz]);
        map.set(key, idx);
      }
      triIdx.push(idx);
    }
    ico.dispose();

    const nAcc = new Float32Array(uPos.length * 3);
    for (let t = 0; t < triIdx.length; t += 3) {
      const i0 = triIdx[t], i1 = triIdx[t + 1], i2 = triIdx[t + 2];
      const a = uPos[i0], b = uPos[i1], c = uPos[i2];
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
      const fnx = uy * wz - uz * wy, fny = uz * wx - ux * wz, fnz = ux * wy - uy * wx;
      for (const iv of [i0, i1, i2]) {
        nAcc[iv * 3] += fnx; nAcc[iv * 3 + 1] += fny; nAcc[iv * 3 + 2] += fnz;
      }
    }

    const baseIdx = gb.pos.length / 3;
    for (let i = 0; i < uPos.length; i++) {
      const p = uPos[i];
      let nx = nAcc[i * 3], ny = nAcc[i * 3 + 1], nz = nAcc[i * 3 + 2];
      const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const h01 = clamp((p[1] - (cy - ry * 0.5)) / Math.max(0.2, ry * 1.4), 0, 1);
      const cav = clamp(0.76 + 0.22 * h01 + 0.12 * ny, 0.58, 1.08);
      const col = [0.98 * cav, (0.91 + 0.04 * h01) * cav, (0.83 + 0.03 * h01) * cav];
      const u = (p[0] * 0.36 + p[1] * 0.18) / Math.max(0.6, rx);
      const v = (p[2] * 0.36 + p[1] * 0.32) / Math.max(0.6, rz);
      gb.vert(p[0], p[1], p[2], nx, ny, nz, col, u, v);
    }
    for (let t = 0; t < triIdx.length; t += 3) {
      gb.tri(baseIdx + triIdx[t], baseIdx + triIdx[t + 1], baseIdx + triIdx[t + 2]);
    }
  };

  addSmoothBoulder(0, sy * 0.42, 0, sx, sy, sz, lo ? 2 : 3, rnd() * 50);
  if (!lo && rnd() < 0.65) {
    const a = rnd() * Math.PI * 2;
    addSmoothBoulder(Math.cos(a) * sx * 0.68, sy * 0.18, Math.sin(a) * sz * 0.68, sx * 0.48, sy * 0.46, sz * 0.48, 2, rnd() * 50 + 17);
  }
  return gb.build();
}

function buildTuft(seed: number, _n: number, h: number, spread: number, cattail: boolean) {
  const rnd = mulberry(seed);
  const gb = new GB();
  const uMin = cattail ? 0.52 : 0.02;
  const uMax = cattail ? 0.98 : 0.48;
  const halfW = Math.max(spread * (cattail ? 1.05 : 1.25), cattail ? 0.46 : 0.44);
  const b0 = [0.46, 0.48, 0.44];
  const b1 = [0.88, 0.90, 0.84];
  const b2 = [1.08, 1.06, 0.96];
  // 3 planos cruzados leves em leque curvo (18 vertices / 12 triangulos por touceira)
  for (let p = 0; p < 3; p++) {
    const yaw = p * (Math.PI / 3) + (rnd() - 0.5) * 0.28;
    const ux = Math.cos(yaw), uz = Math.sin(yaw);
    const nx = -uz, nz = ux;
    const hh = h * (0.86 + 0.28 * rnd());
    const pw = halfW * (0.88 + 0.24 * rnd());
    const lean = hh * (0.14 + 0.12 * rnd()) * (p === 1 ? -1 : 1);
    const midOff = lean * 0.34;
    const flipU = p === 1;
    const uL = flipU ? uMax : uMin;
    const uR = flipU ? uMin : uMax;
    const nyBase = 0.88, nzMag = 0.45;
    const n0x = nx * nzMag, n0z = nz * nzMag;
    const v0 = gb.vert(-ux * pw, -0.05, -uz * pw, n0x, nyBase, n0z, b0, uL, 0.02);
    const v1 = gb.vert(ux * pw, -0.05, uz * pw, n0x, nyBase, n0z, b0, uR, 0.02);
    const v2 = gb.vert(-ux * pw * 1.04 + nx * midOff, hh * 0.52, -uz * pw * 1.04 + nz * midOff, n0x * 0.9, nyBase + 0.04, n0z * 0.9, b1, uL, 0.52);
    const v3 = gb.vert(ux * pw * 1.04 + nx * midOff, hh * 0.52, uz * pw * 1.04 + nz * midOff, n0x * 0.9, nyBase + 0.04, n0z * 0.9, b1, uR, 0.52);
    const v4 = gb.vert(-ux * pw * 1.06 + nx * lean, hh, -uz * pw * 1.06 + nz * lean, n0x * 0.7, nyBase + 0.08, n0z * 0.7, b2, uL, 0.98);
    const v5 = gb.vert(ux * pw * 1.06 + nx * lean, hh, uz * pw * 1.06 + nz * lean, n0x * 0.7, nyBase + 0.08, n0z * 0.7, b2, uR, 0.98);
    gb.tri(v0, v1, v2); gb.tri(v1, v3, v2);
    gb.tri(v2, v3, v4); gb.tri(v3, v5, v4);
  }
  return gb.build();
}

function grassCardMaterial(grassTex: THREE.Texture, sway = 0.28, fadeEnd = 64) {
  const mat = new THREE.MeshStandardMaterial({
    map: grassTex,
    vertexColors: true,
    roughness: 0.78,
    metalness: 0,
    alphaTest: 0.28,
    side: THREE.DoubleSide,
  });
  mat.userData.noAo = true;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = ATM.uTime;
    shader.uniforms.uSway = { value: sway };
    shader.uniforms.uFadeEnd = { value: fadeEnd };
    shader.uniforms.uSunDir = ATM.uSunDir;
    shader.uniforms.uSunColor = ATM.uSunColor;
    shader.uniforms.uSss = { value: 0.48 };
    shader.uniforms.uCarPos = VEG_CAR.uCarPos;
    shader.uniforms.uCarFwd = VEG_CAR.uCarFwd;
    shader.uniforms.uCarHalf = VEG_CAR.uCarHalf;
    patchAtmos(shader);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime; uniform float uSway; uniform float uFadeEnd; uniform vec3 uSunDir; uniform vec3 uCarPos, uCarFwd; uniform vec2 uCarHalf;\nvarying vec3 vSunV;\nvarying vec2 vGrassUv; varying float vInstSeed;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSunV = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
        vInstSeed = 0.5;
        vGrassUv = uv;
        #ifdef USE_INSTANCING
          vec3 ipv = instanceMatrix[3].xyz;
          vInstSeed = fract(sin(dot(ipv.xz, vec2(12.9898, 78.233))) * 43758.5453);
          float yy = max(transformed.y, 0.0);
          float ph = uTime * 1.35 + ipv.x * 0.31 + ipv.z * 0.23;
          transformed.x += (sin(ph) + 0.4 * sin(ph * 2.3 + 1.0)) * uSway * yy * yy;
          transformed.z += cos(ph * 0.9 + 0.5) * uSway * 0.7 * yy * yy;
          vec3 wVert = (instanceMatrix * vec4(transformed, 1.0)).xyz;
          if (abs(uCarPos.y - ipv.y) < 3.2) {
            vec2 dCar = wVert.xz - uCarPos.xz;
            vec2 fwd2 = normalize(uCarFwd.xz + vec2(1e-5, 0.0));
            vec2 rgt2 = vec2(-fwd2.y, fwd2.x);
            float locX = dot(dCar, rgt2);
            float locZ = dot(dCar, fwd2);
            vec2 qBox = abs(vec2(locX, locZ)) - uCarHalf;
            float boxDist = length(max(qBox, 0.0)) + min(max(qBox.x, qBox.y), 0.0);
            float crush = 1.0 - smoothstep(-0.22, 0.52, boxDist);
            if (crush > 0.001) {
              vec2 pushDir = normalize(dCar + rgt2 * sign(locX + 1e-4) * 0.35 + vec2(1e-4));
              float pushAmt = crush * min(yy, 0.95) * (0.58 + 0.34 * crush);
              vec2 wPush = pushDir * pushAmt;
              vec2 c0 = instanceMatrix[0].xz;
              vec2 c2 = instanceMatrix[2].xz;
              transformed.x += dot(wPush, c0) / max(dot(c0, c0), 1e-5);
              transformed.z += dot(wPush, c2) / max(dot(c2, c2), 1e-5);
              transformed.y = min(transformed.y, mix(transformed.y, 0.025, clamp(crush * 1.15, 0.0, 0.96)));
            }
          }
          if (uFadeEnd > 0.0) { float dd = length(ipv - cameraPosition); transformed *= 1.0 - smoothstep(uFadeEnd * 0.68, uFadeEnd, dd); }
        #endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vGrassUv; varying float vInstSeed;\nuniform float uSss;\nvarying vec3 vSunV;')
      .replace(
        '#include <alphatest_fragment>',
        `{
          float gDist = length(vViewPosition);
          float aBoost = 1.0 + 0.95 * smoothstep(14.0, 56.0, gDist);
          diffuseColor.a = clamp(diffuseColor.a * aBoost, 0.0, 1.0);
        }
        #include <alphatest_fragment>`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        {
          float bladeRib = 0.90 + 0.14 * sin(vGrassUv.x * 160.0);
          float rootOcc = 0.48 + 0.52 * smoothstep(0.0, 0.38, vGrassUv.y);
          vec3 clumpPal = mix(vec3(0.84, 0.92, 0.72), mix(vec3(1.02, 0.94, 0.74), vec3(1.12, 0.92, 0.66), smoothstep(0.5, 1.0, vInstSeed)), vInstSeed);
          diffuseColor.rgb *= bladeRib * rootOcc * clumpPal;
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.12, 1.02, 0.76), smoothstep(0.55, 1.0, vGrassUv.y) * 0.32);
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(0.88, 0.50, smoothstep(0.15, 1.0, vGrassUv.y));`
      )
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        normal *= faceDirection;`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        {
          vec3 sv = normalize(vSunV);
          float backLit = pow(clamp(dot(geometryViewDir, -sv), 0.0, 1.0), 2.6);
          float wrapLit = clamp(dot(geometryNormal, sv) * 0.5 + 0.5, 0.0, 1.0);
          float sunVis = smoothstep(-0.02, 0.16, uSunDir.y);
          reflectedLight.directDiffuse += diffuseColor.rgb * uSunColor * (backLit * 0.34 + wrapLit * 0.08) * sunVis * uSss;
        }`
      );
  };
  mat.customProgramCacheKey = () => `tx_grass_cards_v1_${sway.toFixed(2)}_${fadeEnd}`;
  return mat;
}

// ---------- materiais ----------
function swayMaterial(map: THREE.Texture | null, sway: number, fadeEnd = 0, rough = 0.85, cutout = true, keepFoliageNormal = true, sss = 0.36, solidAtlas = false) {
  const mat = new THREE.MeshStandardMaterial({
    ...(map ? { map } : {}),
    vertexColors: true,
    roughness: rough,
    metalness: 0,
    side: THREE.DoubleSide,
    ...(cutout && !solidAtlas ? { alphaTest: 0.20 } : {}),
  });
  const useAtlas = cutout || solidAtlas;
  const barkDiff = useAtlas ? pbrTex('bark_diff', true) : null;
  const barkNor = useAtlas ? pbrTex('bark_nor', false) : null;
  const barkArm = useAtlas ? pbrTex('bark_arm', false) : null;
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = ATM.uTime;
    shader.uniforms.uSway = { value: sway };
    shader.uniforms.uFadeEnd = { value: fadeEnd };
    shader.uniforms.uSunDir = ATM.uSunDir;
    shader.uniforms.uSunColor = ATM.uSunColor;
    shader.uniforms.uSss = { value: sss };
    if (useAtlas) {
      shader.uniforms.tBarkDiff = { value: barkDiff };
      shader.uniforms.tBarkNor = { value: barkNor };
      shader.uniforms.tBarkArm = { value: barkArm };
    }
    patchAtmos(shader);
    const vExtraPars = useAtlas
      ? 'varying vec3 vBarkP; varying vec2 vAtlasUv; varying float vInstSeed;'
      : 'varying vec2 vGrassUv; varying float vInstSeed;';
    const vExtraAssign = useAtlas
      ? 'vBarkP = transformed; vAtlasUv = uv;'
      : 'vGrassUv = uv;';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime; uniform float uSway; uniform float uFadeEnd; uniform vec3 uSunDir;\nvarying vec3 vSunV;\n${vExtraPars}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSunV = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
        vInstSeed = 0.5;
        ${vExtraAssign}
        #ifdef USE_INSTANCING
          vec3 ipv = instanceMatrix[3].xyz;
          vInstSeed = fract(sin(dot(ipv.xz, vec2(12.9898, 78.233))) * 43758.5453);
          float yy = max(transformed.y, 0.0);
          float ph = uTime * 1.25 + ipv.x * 0.31 + ipv.z * 0.23;
          transformed.x += (sin(ph) + 0.4 * sin(ph * 2.3 + 1.0)) * uSway * yy * yy;
          transformed.z += cos(ph * 0.9 + 0.5) * uSway * 0.7 * yy * yy;
          if (uFadeEnd > 0.0) { float dd = length(ipv - cameraPosition); transformed *= 1.0 - smoothstep(uFadeEnd * 0.72, uFadeEnd, dd); }
        #endif`);
    const fExtraUnif = useAtlas ? 'uniform sampler2D tBarkDiff, tBarkNor, tBarkArm;\n' : '';
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${fExtraUnif}${vExtraPars}`);
    if (useAtlas && map) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float _vegRgh = 0.78;
        vec3 _vegPertN = vec3(0.0);
        float _cactRibN = 0.0;
        {
          float barkArea = smoothstep(0.495, 0.515, vAtlasUv.x) * (1.0 - smoothstep(0.76, 0.79, vAtlasUv.x));
          float cactusArea = smoothstep(0.775, 0.792, vAtlasUv.x);
          float leafArea = clamp(1.0 - barkArea - cactusArea, 0.0, 1.0);
          float vVegDist = length(vViewPosition);
          if (barkArea > 0.01) {
            float angB = atan(vBarkP.z, abs(vBarkP.x) + abs(vBarkP.z) > 1e-4 ? vBarkP.x : 1.0);
            vec2 bUv = vec2(angB * 0.64 + vAtlasUv.y * 0.40, vBarkP.y * 0.52);
            vec3 bTex = texture2D(tBarkDiff, bUv).rgb;
            vec3 bArm = texture2D(tBarkArm, bUv).rgb;
            vec3 bTint = mix(vec3(0.84, 0.74, 0.66), vec3(1.06, 0.94, 0.80), vInstSeed);
            float bAo = 0.46 + 0.60 * bArm.r;
            vec3 bCol = bTex * bTint * bAo * 1.16;
            diffuseColor.rgb = mix(diffuseColor.rgb, bCol, barkArea);
            _vegRgh = mix(_vegRgh, clamp(bArm.g * 1.06, 0.70, 0.98), barkArea);
            if (vVegDist < 54.0) {
              vec3 bNrm = texture2D(tBarkNor, bUv).xyz * 2.0 - 1.0;
              _vegPertN += vec3(bNrm.x, bNrm.y * 0.5, -bNrm.x * 0.5) * (0.58 * barkArea * (1.0 - smoothstep(14.0, 54.0, vVegDist)));
            }
          }
          if (cactusArea > 0.01) {
            float cactusU = (vAtlasUv.x - 0.785) / 0.215;
            float ribPhase = cactusU * 6.2831853 * 16.0;
            float ribSin = sin(ribPhase);
            float ribCos = cos(ribPhase);
            float ribCrest = smoothstep(-0.25, 0.95, ribSin);
            float ribAo = 0.50 + 0.56 * ribCrest;
            float arFreq = abs(fract(vBarkP.y * 8.5 + vInstSeed) - 0.5);
            float spineDot = smoothstep(0.84, 0.99, ribSin) * (1.0 - smoothstep(0.05, 0.20, arFreq));
            float corkBase = 1.0 - smoothstep(0.18, 1.45, vBarkP.y);
            vec3 cSkin = mix(vec3(0.16, 0.34, 0.14), vec3(0.28, 0.44, 0.22), vInstSeed);
            vec3 dustBand = mix(vec3(0.85, 0.84, 0.76), vec3(1.02), 0.5 + 0.5 * sin(vBarkP.y * 17.0));
            vec3 cCol = mix(cSkin * ribAo * dustBand, vec3(0.44, 0.35, 0.26) * ribAo, corkBase * 0.60) + vec3(0.58, 0.53, 0.40) * spineDot * 0.55;
            diffuseColor.rgb = mix(diffuseColor.rgb, cCol, cactusArea * 0.90);
            _vegRgh = mix(_vegRgh, mix(0.86, 0.42, ribCrest * (1.0 - corkBase * 0.8)), cactusArea);
            if (vVegDist < 48.0) {
              _cactRibN = ribCos * 0.52 * cactusArea * (1.0 - smoothstep(12.0, 48.0, vVegDist));
            }
          }
          if (leafArea > 0.01) {
            vec3 leafPal = mix(vec3(0.68, 0.84, 0.62), mix(vec3(0.86, 0.92, 0.64), vec3(0.96, 0.82, 0.54), smoothstep(0.55, 0.98, vInstSeed)), vInstSeed);
            float veinGrain = 0.90 + 0.14 * sin(vAtlasUv.x * 210.0 + vAtlasUv.y * 180.0);
            float heightGrad = 0.76 + 0.30 * smoothstep(0.6, 12.0, vBarkP.y);
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * leafPal * veinGrain * heightGrad, leafArea * 0.82);
            _vegRgh = mix(_vegRgh, mix(0.76, 0.44, smoothstep(1.0, 10.0, vBarkP.y)), leafArea);
          }
        }`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = _vegRgh;`
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (abs(_cactRibN) > 1e-4) {
          vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz + vec3(0.0, 1e-4, 0.0));
          vec3 cTang = cross(upV, normal);
          float ctLen = length(cTang);
          if (ctLen > 1e-4) _vegPertN += (cTang / ctLen) * _cactRibN;
        }
        if (dot(_vegPertN, _vegPertN) > 1e-6) normal = normalize(normal + _vegPertN);`
      );
      if (cutout && !solidAtlas) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <alphatest_fragment>',
          `{
            float mDist = length(vViewPosition);
            float aBoost = 1.0 + 1.20 * smoothstep(22.0, 140.0, mDist);
            diffuseColor.a = clamp(diffuseColor.a * aBoost, 0.0, 1.0);
          }
          #include <alphatest_fragment>`
        );
      }
    } else if (!useAtlas) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          {
            float bladeRib = 0.82 + 0.26 * exp(-pow((vGrassUv.x - 0.5) * 4.4, 2.0));
            float rootOcc = 0.42 + 0.58 * smoothstep(0.0, 0.42, vGrassUv.y);
            vec3 clumpPal = mix(vec3(0.74, 0.88, 0.52), mix(vec3(0.98, 0.90, 0.58), vec3(1.12, 0.88, 0.50), smoothstep(0.5, 1.0, vInstSeed)), vInstSeed);
            diffuseColor.rgb *= bladeRib * rootOcc * clumpPal;
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.18, 1.02, 0.66), smoothstep(0.45, 1.0, vGrassUv.y) * 0.48);
          }`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          roughnessFactor = mix(0.90, 0.46, smoothstep(0.18, 1.0, vGrassUv.y));`
        );
    }
    if (keepFoliageNormal) {
      // Desfaz a inversão de normal do DoubleSide no verso das folhas/capim para que nunca fiquem pretos contra o sol!
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
         normal *= faceDirection;`
      );
    }
    if (sss > 0) {
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uSss;\nvarying vec3 vSunV;')
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
          {
            vec3 sv = normalize(vSunV);
            float backLit = pow(clamp(dot(geometryViewDir, -sv), 0.0, 1.0), 2.8);
            float wrapLit = clamp(dot(geometryNormal, sv) * 0.5 + 0.5, 0.0, 1.0);
            float sunVis = smoothstep(-0.02, 0.16, uSunDir.y);
            reflectedLight.directDiffuse += diffuseColor.rgb * uSunColor * (backLit * 0.36 + wrapLit * 0.07) * sunVis * uSss;
          }`
        );
    }
  };
  mat.customProgramCacheKey = () => `tx_sway_${cutout ? 1 : 0}_${solidAtlas ? 1 : 0}_${keepFoliageNormal ? 1 : 0}_${sss > 0 ? 1 : 0}_${sway.toFixed(2)}_${fadeEnd}`;
  return mat;
}

// ---------- camadas de instâncias ----------
interface KindDef { name: string; hi: THREE.BufferGeometry; lo: THREE.BufferGeometry | null; mat: THREE.Material; hiRange: number; cap: number; shadow: boolean; colR?: number; colKind?: number }
interface CellData { m: Float32Array[]; c: Float32Array[]; n: number[] }

const F: Fields = { land: 0, desert: 0, forest: 0, swamp: 0, dune: 0, mount: 0, cliff: 0 };
const SM = newSample();

function pushInst(acc: number[][], cols: number[][], k: number, x: number, y: number, z: number, yaw: number, sx: number, sy: number, col: number[]) {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  acc[k].push(sx * c, 0, -sx * s, 0, 0, sy, 0, 0, sx * s, 0, sx * c, 0, x, y, z, 1);
  cols[k].push(col[0], col[1], col[2]);
}

class Layer {
  cache = new Map<number, CellData>();
  meshHi: THREE.InstancedMesh[] = [];
  meshLo: (THREE.InstancedMesh | null)[] = [];
  private prevCounts: [number, number][] = [];
  queue: { cx: number; cz: number; d: number; sd: number }[] = [];
  lastCell = [1e9, 1e9];
  private mergeFwdX = 0;
  private mergeFwdZ = -1;
  private mergeSunX = 0;
  private mergeSunZ = 0;
  dirty = false;
  forceMerge = false;
  constructor(public name: string, public kinds: KindDef[], public cell: number, public radius: number, public gen: (cx: number, cz: number, acc: number[][], cols: number[][]) => void, group: THREE.Group) {
    for (const k of kinds) {
      const mk = (g: THREE.BufferGeometry, cap: number, shadow: boolean) => {
        const im = new THREE.InstancedMesh(g, k.mat, cap);
        im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
        im.count = 0; im.frustumCulled = false; im.castShadow = shadow && (name === 'trees' || k.name !== 'dry'); im.receiveShadow = true;
        group.add(im);
        return im;
      };
      this.meshHi.push(mk(k.hi, k.cap, k.shadow));
      this.meshLo.push(k.lo ? mk(k.lo, k.cap * 2, false) : null);
      this.prevCounts.push([0, 0]);
    }
  }
  key(cx: number, cz: number) { return (cx + 4096) * 8192 + (cz + 4096); }
  private buildCell(cx: number, cz: number): CellData {
    const acc: number[][] = this.kinds.map(() => []), cols: number[][] = this.kinds.map(() => []);
    this.gen(cx, cz, acc, cols);
    return { m: acc.map((a) => Float32Array.from(a)), c: cols.map((a) => Float32Array.from(a)), n: acc.map((a) => a.length / 16) };
  }
  private make(cx: number, cz: number) {
    this.cache.set(this.key(cx, cz), this.buildCell(cx, cz));
    this.dirty = true;
  }
  refresh(px: number, pz: number, rScale: number, fwdX = 0, fwdZ = -1, coneCos = -2, shadowKeep = 0, leadDist = 0, sunHx = 0, sunHz = 0, sunKeep = 0) {
    const R = this.radius * rScale;
    const ccx = Math.floor(px / this.cell), ccz = Math.floor(pz / this.cell);
    const rotChanged = coneCos > -1 && (Math.hypot(fwdX - this.mergeFwdX, fwdZ - this.mergeFwdZ) > 0.30 || (sunKeep > 0 && Math.hypot(sunHx - this.mergeSunX, sunHz - this.mergeSunZ) > 0.30));
    if (rotChanged) { this.dirty = true; this.forceMerge = true; }
    if (ccx === this.lastCell[0] && ccz === this.lastCell[1] && this.queue.length === 0 && !rotChanged) return;
    this.lastCell = [ccx, ccz];
    const rc = Math.ceil(R / this.cell) + 1;
    const diag = this.cell * 0.85;
    const lx = px + fwdX * leadDist, lz = pz + fwdZ * leadDist;
    const useSunCorridor = sunKeep > 0 && (sunHx !== 0 || sunHz !== 0);
    this.queue = [];
    for (let dz = -rc; dz <= rc; dz++) for (let dx = -rc; dx <= rc; dx++) {
      const cx = ccx + dx, cz = ccz + dz;
      const wx = (cx + 0.5) * this.cell, wz = (cz + 0.5) * this.cell;
      const vx = wx - px, vz = wz - pz;
      const d = Math.hypot(vx, vz);
      if (d > R + this.cell * 0.7) continue;
      let sd = Math.hypot(wx - lx, wz - lz);
      if (coneCos > -1) {
        const proj = vx * fwdX + vz * fwdZ;
        const inSunShadow = useSunCorridor && d <= sunKeep + this.cell && (vx * sunHx + vz * sunHz) > -32 && Math.abs(vx * sunHz - vz * sunHx) < 105;
        // Ignora geração de células distantes fora do cone frontal de visão (preservando corredor solar)
        if (!inSunShadow && d > Math.max(shadowKeep + this.cell, 92) && proj + diag < d * (coneCos - 0.12)) continue;
        if (proj < -this.cell && !inSunShadow) sd = d * 2.4 + 90;
      }
      if (!this.cache.has(this.key(cx, cz))) this.queue.push({ cx, cz, d, sd });
    }
    this.queue.sort((a, b) => a.sd - b.sd);
    for (const k of this.cache.keys()) {
      const cx = Math.floor(k / 8192) - 4096, cz = (k % 8192) - 4096;
      if (Math.hypot((cx + 0.5) * this.cell - px, (cz + 0.5) * this.cell - pz) > R * 1.45 + this.cell * 2) this.cache.delete(k);
    }
    this.dirty = true;
  }
  process(budgetMs: number, forceOne = true) {
    const t0 = performance.now();
    let n = 0;
    while (this.queue.length && (performance.now() - t0 < budgetMs || (forceOne && n === 0))) {
      const q = this.queue.shift()!;
      if (!this.cache.has(this.key(q.cx, q.cz))) this.make(q.cx, q.cz);
      n++;
    }
    return this.queue.length === 0;
  }
  merge(px: number, pz: number, rScale: number, fwdX = 0, fwdZ = -1, coneCos = -2, shadowKeep = 0, hiScale = 1, sunHx = 0, sunHz = 0, sunKeep = 0) {
    const R = this.radius * rScale;
    const rc = Math.ceil(R / this.cell) + 1;
    const ccx = Math.floor(px / this.cell), ccz = Math.floor(pz / this.cell);
    const counts = this.kinds.map(() => [0, 0]);
    const halfDiag = this.cell * 0.72;
    const useSunCorridor = sunKeep > 0 && (sunHx !== 0 || sunHz !== 0);
    this.mergeFwdX = fwdX;
    this.mergeFwdZ = fwdZ;
    this.mergeSunX = sunHx;
    this.mergeSunZ = sunHz;
    for (let dz = -rc; dz <= rc; dz++) for (let dx = -rc; dx <= rc; dx++) {
      const cx = ccx + dx, cz = ccz + dz;
      const cd = this.cache.get(this.key(cx, cz));
      if (!cd) continue;
      const vx = (cx + 0.5) * this.cell - px, vz = (cz + 0.5) * this.cell - pz;
      const d = Math.hypot(vx, vz);
      if (d > R + this.cell * 0.5) continue;
      // Frustum culling frontal: renderiza o que está na frente e mantém árvores no corredor solar para projetar sombras na via
      if (coneCos > -1 && d > shadowKeep) {
        const proj = vx * fwdX + vz * fwdZ;
        const inSunShadow = useSunCorridor && d <= sunKeep && (vx * sunHx + vz * sunHz) > -28 && Math.abs(vx * sunHz - vz * sunHx) < 95;
        if (!inSunShadow && proj + halfDiag < d * coneCos) continue;
      }
      for (let k = 0; k < this.kinds.length; k++) {
        const n = cd.n[k];
        if (!n) continue;
        const kd = this.kinds[k];
        const useLo = kd.lo && d > kd.hiRange * hiScale;
        const mesh = useLo ? this.meshLo[k]! : this.meshHi[k];
        const slot = useLo ? 1 : 0;
        const cap = mesh.instanceMatrix.count;
        const at = counts[k][slot];
        const take = Math.min(n, cap - at);
        if (take <= 0) continue;
        (mesh.instanceMatrix.array as Float32Array).set(take === n ? cd.m[k] : cd.m[k].subarray(0, take * 16), at * 16);
        (mesh.instanceColor!.array as Float32Array).set(take === n ? cd.c[k] : cd.c[k].subarray(0, take * 3), at * 3);
        counts[k][slot] = at + take;
      }
    }
    for (let k = 0; k < this.kinds.length; k++) {
      const h = this.meshHi[k], hc = counts[k][0];
      if (hc > 0 || this.prevCounts[k][0] > 0) {
        h.count = hc;
        if (hc > 0) {
          h.instanceMatrix.clearUpdateRanges(); h.instanceMatrix.addUpdateRange(0, hc * 16);
          h.instanceMatrix.needsUpdate = true;
          h.instanceColor!.clearUpdateRanges(); h.instanceColor!.addUpdateRange(0, hc * 3);
          h.instanceColor!.needsUpdate = true;
        }
        this.prevCounts[k][0] = hc;
      }
      const l = this.meshLo[k], lc = counts[k][1];
      if (l && (lc > 0 || this.prevCounts[k][1] > 0)) {
        l.count = lc;
        if (lc > 0) {
          l.instanceMatrix.clearUpdateRanges(); l.instanceMatrix.addUpdateRange(0, lc * 16);
          l.instanceMatrix.needsUpdate = true;
          l.instanceColor!.clearUpdateRanges(); l.instanceColor!.addUpdateRange(0, lc * 3);
          l.instanceColor!.needsUpdate = true;
        }
        this.prevCounts[k][1] = lc;
      }
    }
    this.dirty = false;
    this.forceMerge = false;
  }
  snapNear(px: number, pz: number, rScale: number, maxDist: number) {
    this.lastCell = [1e9, 1e9];
    this.refresh(px, pz, rScale);
    let i = 0;
    while (i < this.queue.length && this.queue[i].d <= maxDist) {
      const q = this.queue[i++];
      if (!this.cache.has(this.key(q.cx, q.cz))) this.make(q.cx, q.cz);
    }
    if (i > 0) this.queue.splice(0, i);
    this.merge(px, pz, rScale);
  }
  test(x: number, z: number, r: number, cb: (cx: number, cz: number, cr: number, kind: number) => void) {
    const ccx = Math.floor(x / this.cell), ccz = Math.floor(z / this.cell);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const cx = ccx + dx, cz = ccz + dz;
      const k = this.key(cx, cz);
      let cd = this.cache.get(k);
      if (!cd) {
        const dCam = this.lastCell[0] < 1e8 ? Math.hypot((cx - this.lastCell[0]) * this.cell, (cz - this.lastCell[1]) * this.cell) : 1e9;
        if (dCam <= this.radius * 1.25) {
          this.make(cx, cz);
          cd = this.cache.get(k);
        } else {
          // Consulta leve sem poluir cache visual quando testado em posições distantes
          cd = this.buildCell(cx, cz);
        }
      }
      if (!cd) continue;
      for (let ki = 0; ki < this.kinds.length; ki++) {
        const kd = this.kinds[ki];
        if (!kd.colR) continue;
        const n = cd.n[ki];
        if (!n) continue;
        const m = cd.m[ki];
        for (let i = 0; i < n; i++) {
          const o = i * 16;
          const ix = m[o + 12], iz = m[o + 14];
          const ddx = x - ix;
          if (ddx > r + 7 || ddx < -(r + 7)) continue;
          const ddz = z - iz;
          if (ddz > r + 7 || ddz < -(r + 7)) continue;
          const sx = Math.hypot(m[o], m[o + 2]);
          const cr = kd.colR * sx;
          const rr = r + cr;
          if (ddx * ddx + ddz * ddz < rr * rr) {
            const kOut = kd.colKind === 2 ? (cr >= 0.48 ? 0 : 1) : (kd.colKind ?? 0);
            cb(ix, iz, cr, kOut);
          }
        }
      }
    }
  }
  clear() { this.cache.clear(); this.queue = []; this.lastCell = [1e9, 1e9]; }
}

const jit = (i: number, j: number, s: number) => rnd2(i, j, s);

export class Vegetation {
  group = new THREE.Group();
  layers: Layer[] = [];
  rScale = 1;
  private frame = 0;

  constructor(scene: THREE.Scene, atlas: THREE.Texture, rockTex: THREE.Texture, rockBump?: THREE.Texture) {
    scene.add(this.group);
    const treeMat = swayMaterial(atlas, 0.00055, 0, 0.82, true, true, 0.34);
    const cactMat = swayMaterial(atlas, 0.0002, 0, 0.78, true, true, 0.14);
    const cactOpaqueMat = swayMaterial(atlas, 0.0002, 0, 0.76, false, true, 0.14, true);
    const rockMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 1.0,
      metalness: 0.03,
    });
    rockMat.onBeforeCompile = (s) => {
      s.uniforms.tRockMap = { value: rockTex };
      s.uniforms.tRockBump = { value: rockBump ?? rockTex };
      s.uniforms.tRockNrm = { value: acgTex('rock_nrm', false) };
      patchAtmos(s);
      s.vertexShader = s.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vRockP;\nvarying vec3 vRockN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRockP = transformed;\nvRockN = normal;');
      s.fragmentShader = s.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform sampler2D tRockMap;
          uniform sampler2D tRockBump;
          uniform sampler2D tRockNrm;
          varying vec3 vRockP;
          varying vec3 vRockN;
          vec4 triRock(sampler2D tx, vec3 p, vec3 w, float sc) {
            return texture2D(tx, p.yz * sc) * w.x + texture2D(tx, p.xz * sc) * w.y + texture2D(tx, p.xy * sc) * w.z;
          }`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          vec3 rnTri = abs(normalize(vRockN));
          vec3 triW = pow(rnTri, vec3(5.0));
          triW /= (triW.x + triW.y + triW.z + 1e-4);
          float rkDist = length(vViewPosition);
          vec4 rkMac = triRock(tRockMap, vRockP, triW, 0.24);
          vec4 rkDatM = triRock(tRockBump, vRockP, triW, 0.24);
          vec4 rkMic = rkMac;
          vec4 rkDatF = rkDatM;
          if (rkDist < 55.0) {
            rkMic = triRock(tRockMap, vRockP + vec3(1.7, 3.1, 0.9), triW, 0.56);
            rkDatF = triRock(tRockBump, vRockP + vec3(1.7, 3.1, 0.9), triW, 0.56);
          }
          float rkH = rkDatM.r * 0.68 + rkDatF.r * 0.32;
          float rkAo = rkDatM.b * 0.65 + rkDatF.b * 0.35;
          float rkTop = smoothstep(0.45, 0.88, normalize(vRockN).y);
          vec3 rkCol = (rkMac.rgb * 0.68 + rkMic.rgb * 0.32) * vec3(1.42, 1.26, 1.12) * (0.82 + 0.28 * rkH) * mix(0.62, 1.05, rkAo);
          rkCol = mix(rkCol, rkCol * vec3(1.06, 0.98, 0.88), rkTop * 0.32);
          diffuseColor.rgb *= rkCol;`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          float rkR = rkDatM.g * 0.65 + rkDatF.g * 0.35;
          roughnessFactor *= clamp(rkR * (0.92 + 0.14 * (1.0 - rkTop)), 0.48, 0.96);`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          {
            float rkDistFade = 1.0 - smoothstep(22.0, 96.0, length(vViewPosition));
            vec2 rkD = vec2(dFdx(rkH), dFdy(rkH)) * (0.48 * rkDistFade);
            vec3 pView = -vViewPosition;
            vec3 dpx = dFdx(pView);
            vec3 dpy = dFdy(pView);
            vec3 r1 = cross(dpy, normal);
            vec3 r2 = cross(normal, dpx);
            float det = dot(dpx, r1);
            if (abs(det) > 1e-4) {
              vec3 surfGrad = sign(det) * (rkD.x * r1 + rkD.y * r2);
              float sgMax = abs(det) * 0.60;
              float sgLen = length(surfGrad);
              if (sgLen > sgMax) surfGrad *= sgMax / max(sgLen, 1e-6);
              vec3 nPert = abs(det) * normal - surfGrad;
              if (dot(nPert, nPert) > 1e-12) normal = normalize(nPert);
            }
          }`
        );
    };
    rockMat.customProgramCacheKey = () => 'tx_rock_acg_v1';
    const bushMat = swayMaterial(atlas, 0.01, 210, 0.84, true, true, 0.44);
    const grassTex = pbrTex('foliage/grass_tuft.png', true, false);
    const grassMat = grassCardMaterial(grassTex, 0.28, 50);

    // --- Camada 1: árvores grandes com redução de qualidade à distância (LOD hi -> lo) ---
    const L1: KindDef[] = [];
    const add = (arr: KindDef[], name: string, hi: THREE.BufferGeometry, lo: THREE.BufferGeometry | null, mat: THREE.Material, hiRange: number, cap: number, shadow = true, colR = 0, colKind = 0) => arr.push({ name, hi, lo, mat, hiRange, cap, shadow, colR, colKind });
    add(L1, 'pine0', buildPine(1, 17, 12, 3.6, false), buildPine(1, 17, 5, 3.6, true), treeMat, 135, 4200, true, 0.46, 0);
    add(L1, 'pine1', buildPine(2, 21, 14, 4.2, false), buildPine(2, 21, 6, 4.2, true), treeMat, 142, 4200, true, 0.56, 0);
    add(L1, 'pine2', buildPine(3, 14, 10, 3.0, false), buildPine(3, 14, 4, 3.0, true), treeMat, 130, 4200, true, 0.38, 0);
    add(L1, 'oak0', buildOak(11, 1, [0.12, 0.25, 0.07], false), buildOak(11, 1, [0.12, 0.25, 0.07], true), treeMat, 105, 2200, true, 0.46, 0);
    add(L1, 'oak1', buildOak(12, 1.25, [0.09, 0.2, 0.06], false), buildOak(12, 1.25, [0.09, 0.2, 0.06], true), treeMat, 110, 2200, true, 0.58, 0);
    add(L1, 'mesquite', buildOak(13, 0.78, [0.22, 0.30, 0.11], false, true), buildOak(13, 0.78, [0.22, 0.30, 0.11], true, true), treeMat, 95, 2200, true, 0.31, 0);
    add(L1, 'palm0', buildPalm(21, 9, false), buildPalm(21, 9, true), treeMat, 100, 1400, true, 0.32, 0);
    add(L1, 'palm1', buildPalm(22, 11.5, false), buildPalm(22, 11.5, true), treeMat, 100, 1400, true, 0.34, 0);
    add(L1, 'sag0', buildSaguaro(31, 6.5, 2, false), buildSaguaro(31, 6.5, 2, true), cactOpaqueMat, 95, 1800, true, 0.36, 0);
    add(L1, 'sag1', buildSaguaro(32, 5, 3, false), buildSaguaro(32, 5, 3, true), cactOpaqueMat, 95, 1800, true, 0.35, 0);
    add(L1, 'joshua', buildJoshua(41, false), buildJoshua(41, true), cactMat, 100, 2200, true, 0.32, 0);
    add(L1, 'boulder0', buildRock(51, 2.6, 1.9, 2.2, false), buildRock(51, 2.6, 1.9, 2.2, true), rockMat, 140, 2200, true, 2.05, 0);
    add(L1, 'boulder1', buildRock(52, 3.2, 2.8, 3.0, false), buildRock(52, 3.2, 2.8, 3.0, true), rockMat, 145, 2200, true, 2.65, 0);
    add(L1, 'boulder2', buildRock(53, 2.2, 1.2, 3.4, false), buildRock(53, 2.2, 1.2, 3.4, true), rockMat, 140, 2200, true, 2.30, 0);
    add(L1, 'dead0', buildDeadTree(59, false), buildDeadTree(59, true), treeMat, 100, 1100, true, 0.33, 0);
    this.layers.push(new Layer('trees', L1, 64, 580, (cx, cz, acc, cols) => this.genTrees(cx, cz, acc, cols), this.group));

    // --- Camada 2: arbustos e pedras pequenas (redução de qualidade além de 44m; Contact Shadows fazem o ancoramento sem pesar no CSM) ---
    const L2: KindDef[] = [];
    add(L2, 'sage', buildShrub(61, [0.42, 0.45, 0.3], false), buildShrub(61, [0.42, 0.45, 0.3], true), bushMat, 44, 2400, false);
    add(L2, 'creosote', buildShrub(62, [0.36, 0.38, 0.15], false, 1.0), buildShrub(62, [0.36, 0.38, 0.15], true, 1.0), bushMat, 44, 2400, false);
    add(L2, 'bush', buildShrub(63, [0.1, 0.22, 0.06], false, 0.9), buildShrub(63, [0.1, 0.22, 0.06], true, 0.9), bushMat, 44, 2400, false);
    add(L2, 'pear', buildPear(64, false), buildPear(64, true), cactOpaqueMat, 44, 1800, false, 0.30, 1);
    add(L2, 'rockA', buildRock(71, 0.7, 0.45, 0.6, false), buildRock(71, 0.7, 0.45, 0.6, true), rockMat, 52, 2400, false, 0.58, 2);
    add(L2, 'rockB', buildRock(72, 0.5, 0.35, 0.8, false), buildRock(72, 0.5, 0.35, 0.8, true), rockMat, 52, 2400, false, 0.56, 2);
    add(L2, 'dry', buildShrub(65, [0.5, 0.42, 0.2], false, 0.7), buildShrub(65, [0.5, 0.42, 0.2], true, 0.7), bushMat, 44, 2200, false);
    this.layers.push(new Layer('scrub', L2, 64, 190, (cx, cz, acc, cols) => this.genScrub(cx, cz, acc, cols), this.group));

    // --- Camada 3: gramíneas leves em cards cruzados apenas próximas ao carro ---
    const L3: KindDef[] = [];
    add(L3, 'tuft', buildTuft(81, 9, 0.72, 0.42, false), null, grassMat, 1e9, 6800, false);
    add(L3, 'tall', buildTuft(82, 7, 1.08, 0.48, false), null, grassMat, 1e9, 4000, false);
    add(L3, 'reed', buildTuft(83, 6, 1.85, 0.54, true), null, grassMat, 1e9, 2400, false);
    this.layers.push(new Layer('grass', L3, 32, 46, (cx, cz, acc, cols) => this.genGrass(cx, cz, acc, cols), this.group));
  }

  // ---------- geração ----------
  private genTrees(cx: number, cz: number, acc: number[][], cols: number[][]) {
    const size = 64, sp = 4.5, n = Math.ceil(size / sp);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const gi = cx * n + i, gj = cz * n + j;
      const x = cx * size + (i + jit(gi, gj, 1)) * sp, z = cz * size + (j + jit(gi, gj, 2)) * sp;
      fieldsAt(x, z, F);
      if (F.land < 0.015) continue;
      const clear = smoothstep(-0.3, -0.08, fbm(x / 200 + 3, z / 200, 2, 99));
      const dPine = F.forest * F.forest * 0.036 * clear;
      const dOak = (1 - F.desert) * (0.0013 + 0.004 * F.forest * (1 - F.forest) + 0.01 * F.swamp) * clear;
      const dMes = F.desert * 0.0018 * (1 - F.dune) + (1 - F.desert) * (1 - F.forest) * 0.0006;
      const coast = smoothstep(0.02, 0.04, F.land) * (1 - smoothstep(0.1, 0.16, F.land));
      const dPalm = coast * (1 - F.desert * 0.4) * 0.0045;
      const pat = smoothstep(-0.25, 0.3, fbm(x / 500, z / 500, 2, 98));
      const dSag = F.desert * (1 - F.dune) * 0.00042 * pat;
      const dJosh = F.desert * 0.00045 * (1 - pat * 0.5);
      const dDead = (coast * 0.0014) + (F.desert * 0.00045 * (0.4 + F.dune));
      const dBoul = 0.00035 + F.mount * 0.0014 + F.desert * 0.0006;
      const total = (dPine + dOak + dMes + dPalm + dSag + dJosh + dDead + dBoul) * sp * sp;
      const r4 = jit(gi, gj, 4);
      if (r4 >= total) continue;
      let pick = (r4 / total) * (total / (sp * sp));
      const sel = (d: number) => { if (pick < d) return true; pick -= d; return false; };
      let kind = -1, minRoad = 5.5;
      const r3 = jit(gi, gj, 3), r5 = jit(gi, gj, 5), r6 = jit(gi, gj, 6);
      if (sel(dPine)) kind = Math.floor(r3 * 3);
      else if (sel(dOak)) kind = 3 + Math.floor(r3 * 2);
      else if (sel(dMes)) kind = 5;
      else if (sel(dPalm)) kind = 6 + Math.floor(r3 * 2);
      else if (sel(dSag)) { kind = 8 + Math.floor(r3 * 2); minRoad = 4.6; }
      else if (sel(dJosh)) { kind = 10; minRoad = 4.6; }
      else if (sel(dDead)) { kind = 14; minRoad = 4.6; }
      else { kind = 11 + Math.floor(r3 * 3); minRoad = 6.2; }
      const h = world.sample(x, z, 2, SM);
      if (h < 0.7 || SM.roadD < minRoad || SM.cityW > 0.1 || SM.lakeQ < 1.25 || SM.riverN < 1.6 || nearGasStation(x, z) || nearPlayerSpawn(x, z)) continue;
      const sl = Math.hypot(world.heightAt(x + 3, z, 4) - h, world.heightAt(x, z + 3, 4) - h) / 3;
      if (kind <= 7 && sl > 0.75) continue;
      if ((kind >= 8 && kind <= 10 || kind === 14) && sl > 0.5) continue;
      if (kind <= 2 && h > 1000 - r6 * 150) continue;
      let s = 1, col: number[];
      let sy = 1;
      if (kind <= 2) { s = 0.65 + 0.85 * Math.pow(r5, 1.4); sy = s * (0.9 + r6 * 0.25); const t = 0.88 + jit(gi, gj, 7) * 0.26; col = [t * 0.95, t, t * 0.9]; }
      else if (kind <= 5) { s = 0.75 + 0.7 * r5; sy = s * (0.9 + r6 * 0.2); const t = 0.85 + jit(gi, gj, 7) * 0.3; col = [t, t * (0.95 + r6 * 0.1), t * 0.9]; }
      else if (kind <= 7) { s = 0.8 + 0.4 * r5; sy = s; col = [1, 1, 1]; }
      else if (kind <= 10 || kind === 14) { s = 0.75 + 0.7 * r5; sy = s; const t = 0.9 + 0.2 * r6; col = [t, t, t]; }
      else {
        s = 0.5 + 2.2 * Math.pow(r5, 2.2); sy = s * (0.7 + r6 * 0.6);
        const des = F.desert;
        col = [0.85 + 0.35 * des + 0.1 * r6, 0.8 + 0.1 * des + 0.1 * r6, 0.75 - 0.15 * des];
      }
      pushInst(acc, cols, kind, x, h - (kind >= 11 && kind <= 13 ? 0.32 * s : 0.12), z, r5 * 6.28, s, sy, col);
    }
  }

  private genScrub(cx: number, cz: number, acc: number[][], cols: number[][]) {
    const size = 64, sp = 2.6, n = Math.ceil(size / sp);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const gi = cx * n + i, gj = cz * n + j;
      const x = cx * size + (i + jit(gi, gj, 11)) * sp, z = cz * size + (j + jit(gi, gj, 12)) * sp;
      fieldsAt(x, z, F);
      if (F.land < 0.02) continue;
      const pat = smoothstep(-0.3, 0.35, fbm(x / 300, z / 300, 2, 97));
      const dShrub = F.desert * 0.05 * (1 - F.dune * 0.85) * (0.3 + pat) + (1 - F.desert) * (1 - F.forest) * 0.02 * pat + F.forest * 0.035;
      const dDry = F.desert * 0.012 + (1 - F.desert) * (1 - F.forest) * 0.01;
      const dPear = F.desert * 0.0018 * pat;
      const dRock = 0.004 + F.mount * 0.02 + F.desert * 0.006;
      const total = (dShrub + dDry + dPear + dRock) * sp * sp;
      const r4 = jit(gi, gj, 14);
      if (r4 >= total) continue;
      let pick = r4 / (sp * sp);
      const r3 = jit(gi, gj, 13), r5 = jit(gi, gj, 15), r6 = jit(gi, gj, 16);
      let kind;
      if (pick < dShrub) kind = F.forest > 0.25 || F.desert < 0.3 ? 2 : r3 < 0.5 ? 0 : 1;
      else if ((pick -= dShrub) < dDry) kind = 6;
      else if ((pick -= dDry) < dPear) kind = 3;
      else kind = 4 + (r3 < 0.5 ? 0 : 1);
      const h = world.sample(x, z, 2, SM);
      if (h < 0.7 || SM.roadD < (kind === 4 || kind === 5 ? 3.4 : 2.5) || SM.cityW > 0.1 || SM.lakeQ < 1.15 || SM.riverN < 1.3 || nearGasStation(x, z) || nearPlayerSpawn(x, z)) continue;
      if (kind !== 4 && kind !== 5 && F.mount > 0.2) { const sl = Math.hypot(world.heightAt(x + 3, z, 4) - h, world.heightAt(x, z + 3, 4) - h) / 3; if (sl > 0.8) continue; }
      let s = 0.45 + 0.6 * r5, col: number[];
      const t = 0.85 + 0.3 * r6;
      if (kind <= 2 || kind === 6) col = [t, t, t * 0.95];
      else if (kind === 3) { s = 0.7 + 0.7 * r5; col = [1, 1, 1]; }
      else { s = 0.4 + 1.1 * Math.pow(r5, 1.5); const d = F.desert; col = [0.85 + 0.35 * d + 0.1 * r6, 0.8 + 0.1 * d, 0.75 - 0.15 * d]; }
      pushInst(acc, cols, kind, x, h - 0.05, z, r5 * 6.28, s, s * (0.8 + r6 * 0.4), col);
    }
    // pedras nas margens de rios e lagos
    for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
      const gi = cx * 8 + i, gj = cz * 8 + j;
      const x = cx * size + (i + jit(gi, gj, 21)) * 8, z = cz * size + (j + jit(gi, gj, 22)) * 8;
      const h = world.sample(x, z, 2, SM);
      if ((SM.riverN > 1.1 && SM.riverN < 2.8) || (SM.lakeQ > 0.98 && SM.lakeQ < 1.2)) {
        if (jit(gi, gj, 23) > 0.5 || h < 0.5 || SM.roadD < 3) continue;
        const s = 0.5 + 1.4 * jit(gi, gj, 24);
        pushInst(acc, cols, 4 + (jit(gi, gj, 25) < 0.5 ? 0 : 1), x, h - 0.1, z, jit(gi, gj, 26) * 6.28, s, s, [0.75, 0.72, 0.68]);
      }
    }
  }

  private genGrass(cx: number, cz: number, acc: number[][], cols: number[][]) {
    const size = 32, sp = 1.48, n = Math.ceil(size / sp);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const gi = cx * n + i, gj = cz * n + j;
      const x = cx * size + (i + jit(gi, gj, 31)) * sp, z = cz * size + (j + jit(gi, gj, 32)) * sp;
      fieldsAt(x, z, F);
      if (F.land < 0.03) continue;
      const beach = 1 - smoothstep(0.03, 0.08, F.land);
      const patch = smoothstep(-0.4, 0.3, fbm(x / 40, z / 40, 2, 96));
      const dGreen = (1 - F.desert) * (0.45 + 0.4 * F.forest) * (1 - beach) * (0.4 + 0.8 * patch);
      const dDry = F.desert * 0.22 * (1 - F.dune) * patch + (1 - F.desert) * 0.12 * (1 - F.forest);
      const wetZone = F.swamp > 0.25;
      const total = (dGreen + dDry + (wetZone ? 0.3 : 0.06)) * sp * sp;
      const r4 = jit(gi, gj, 34);
      if (r4 >= total) continue;
      const r3 = jit(gi, gj, 33), r5 = jit(gi, gj, 35), r6 = jit(gi, gj, 36);
      const h = world.sample(x, z, 2, SM);
      if (SM.roadD < 1.4 || SM.cityW > 0.12 || h < 0.3 || SM.lakeQ < 1.05 || nearGasStation(x, z)) continue;
      const nearWater = SM.riverN < 3.4 || SM.lakeQ < 1.5 || wetZone;
      const t = 0.86 + 0.32 * r6;
      let kind: number, col: number[];
      if (nearWater && r3 < 0.45 && SM.riverN > 1.1) { kind = 2; col = [0.92 * t, 0.98 * t, 0.86 * t]; }
      else if (r3 * (dGreen + dDry) < dGreen) {
        kind = r5 < 0.35 ? 1 : 0;
        col = [0.84 * t, 0.98 * t, 0.78 * t];
        if (F.forest > 0.4) { col = [0.72 * t, 0.88 * t, 0.68 * t]; }
      } else { kind = r5 < 0.5 ? 1 : 0; col = [1.14 * t, 0.98 * t, 0.66 * t]; }
      if (r6 > 0.97 && kind !== 2 && F.desert < 0.5) col = [1.06, 0.92 - 0.16 * r5, 0.54 + 0.30 * r5]; // flores silvestres
      const s = 0.7 + 0.8 * r5;
      pushInst(acc, cols, kind, x, h - 0.02, z, r6 * 6.28, s, s * (0.8 + r3 * 0.5), col);
    }
  }

  // ---------- ciclo ----------
  setQuality(q: number) {
    this.rScale = q;
    for (const l of this.layers) l.clear();
  }

  private lastCamX = 1e9;
  private lastCamZ = 1e9;

  snapTo(pos: THREE.Vector3) {
    this.lastCamX = pos.x;
    this.lastCamZ = pos.z;
    for (let li = 0; li < this.layers.length; li++) {
      this.layers[li].snapNear(pos.x, pos.z, this.rScale, li === 0 ? 280 : li === 1 ? 180 : 95);
    }
  }

  async prime(px: number, pz: number, progress: (p: number) => void) {
    this.lastCamX = px;
    this.lastCamZ = pz;
    const layers = this.layers;
    for (let li = 0; li < layers.length; li++) {
      const l = layers[li];
      l.refresh(px, pz, this.rScale * (li === 0 ? 0.45 : 1));
      const total = l.queue.length;
      while (!l.process(8)) { progress((li + 1 - l.queue.length / Math.max(1, total)) / layers.length); await new Promise((r) => setTimeout(r, 0)); }
      l.merge(px, pz, this.rScale);
    }
  }

  update(cam: THREE.Vector3, camFwd?: THREE.Vector3, fovDeg = 60, aspect = 1.7, speedMps = 0, lodScale = 1, sunDir?: THREE.Vector3, carPos?: THREE.Vector3, carFwd?: THREE.Vector3, carHalfW = 1.05, carHalfL = 2.35) {
    if (carPos) {
      VEG_CAR.uCarPos.value.copy(carPos);
      if (carFwd) VEG_CAR.uCarFwd.value.copy(carFwd);
      VEG_CAR.uCarHalf.value.set(carHalfW, carHalfL);
    }
    if (Math.hypot(cam.x - this.lastCamX, cam.z - this.lastCamZ) > 140) {
      this.snapTo(cam);
      return;
    }
    this.lastCamX = cam.x;
    this.lastCamZ = cam.z;
    this.frame++;
    const fLen = camFwd ? Math.hypot(camFwd.x, camFwd.z) : 0;
    const useCone = fLen > 1e-4;
    const fx = useCone ? camFwd!.x / fLen : 0;
    const fz = useCone ? camFwd!.z / fLen : -1;
    const sHL = sunDir && sunDir.y > 0.04 ? Math.hypot(sunDir.x, sunDir.z) : 0;
    const sHx = sHL > 1e-4 ? sunDir!.x / sHL : 0;
    const sHz = sHL > 1e-4 ? sunDir!.z / sHL : 0;
    const halfFovH = Math.atan(Math.tan(THREE.MathUtils.degToRad(clamp(fovDeg, 35, 95) * 0.5)) * clamp(aspect, 1.0, 2.5));
    const baseCone = clamp(Math.cos(halfFovH + 0.22), 0.22, 0.52);
    const effR = this.rScale;
    const hiScale = clamp(lodScale, 0.72, 1.05);
    const leadDist = useCone ? clamp(speedMps * 0.72, 0, 58) : 0;
    const frameStart = performance.now();
    const totalBudget = speedMps > 35 ? 2.0 : 1.5;
    for (let li = 0; li < this.layers.length; li++) {
      const l = this.layers[li];
      const coneCos = useCone ? clamp(baseCone + (li === 0 ? 0 : li === 1 ? 0.05 : 0.09), 0.22, 0.60) : -2;
      const shadowKeep = li === 0 ? 58 : li === 1 ? 18 : 8;
      const sunKeep = li === 0 && sHL > 1e-4 ? 128 : 0;
      l.refresh(cam.x, cam.z, effR, fx, fz, coneCos, shadowKeep, leadDist, sHx, sHz, sunKeep);
      const elapsedMs = performance.now() - frameStart;
      const remBudget = Math.max(0, totalBudget - elapsedMs);
      const isTurn = (this.frame % this.layers.length) === li || li === 2;
      const done = remBudget > 0.1 || (speedMps < 15 && isTurn) ? l.process(remBudget, isTurn) : (l.queue.length === 0);
      if (l.dirty && (done || l.forceMerge || this.frame % 6 === 0)) l.merge(cam.x, cam.z, effR, fx, fz, coneCos, shadowKeep, hiScale, sHx, sHz, sunKeep);
    }
  }

  testColliders(x: number, z: number, r: number, cb: (cx: number, cz: number, cr: number, kind: number) => void) {
    if (this.layers[0]) this.layers[0].test(x, z, r, cb);
    if (this.layers[1]) this.layers[1].test(x, z, r, cb);
  }

  dispose() {
    this.group.traverse((o: any) => { if (o.geometry) o.geometry.dispose(); });
  }
}

export { mergeGeometries, clamp };
