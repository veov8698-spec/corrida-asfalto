import * as THREE from 'three';
import { world, ROAD_HW, type CityDef, type PlayerHomeDef, type GasStationDef } from './world';
import { roadTextures, ROAD_TILE_LEN, treeAtlas, acgTex, buildingTextures, signTexture } from './textures';
import { ATM, patchAtmos } from './atmosphere';
import { mulberry, smoothstep, clamp } from './noise';

type V3 = [number, number, number];
class Bk { pos: number[] = []; nor: number[] = []; uv: number[] = []; col: number[] = []; idx: number[] = []; }
interface Obstacle { x: number; z: number; hw: number; hd: number; yaw: number; r: number }

class Frame {
  ca: number; sa: number;
  constructor(public x: number, public z: number, public yaw: number, public y: number) { this.ca = Math.cos(yaw); this.sa = Math.sin(yaw); }
  wx(lx: number, lz: number) { return this.x + lx * this.ca - lz * this.sa; }
  wz(lx: number, lz: number) { return this.z + lx * this.sa + lz * this.ca; }
  dv(lx: number, lz: number): [number, number] { return [lx * this.ca - lz * this.sa, lx * this.sa + lz * this.ca]; }
  sub(lx: number, lz: number, dyaw = 0) { return new Frame(this.wx(lx, lz), this.wz(lx, lz), this.yaw + dyaw, this.y); }
}

class Ctx {
  buckets = new Map<string, Bk & { mat: string }>();
  obstacles: Obstacle[] = [];
  get(mat: string, x: number, z: number) {
    const key = mat + '|' + Math.floor(x / 420) + '|' + Math.floor(z / 420);
    let b = this.buckets.get(key);
    if (!b) { b = Object.assign(new Bk(), { mat }); this.buckets.set(key, b); }
    return b;
  }
}

function quad(bk: Bk, a: V3, b: V3, c: V3, d: V3, hint: V3, uv: number[], col: number[], colTop = col) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
  if (nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) { nx = -nx; ny = -ny; nz = -nz; }
  const i = bk.pos.length / 3;
  bk.pos.push(...a, ...b, ...c, ...d);
  bk.nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
  bk.col.push(col[0], col[1], col[2], col[0], col[1], col[2], colTop[0], colTop[1], colTop[2], colTop[0], colTop[1], colTop[2]);
  bk.uv.push(...uv);
  bk.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
}

/** Caixa alinhada ao frame. y0 = base absoluta. */
function box(ctx: Ctx, fr: Frame, lx: number, lz: number, y0: number, sx: number, sy: number, sz: number, wallMat: string, topMat: string | null, col: number[], topCol: number[] | null, tw = 4, th = 4, snap = false) {
  const hx = sx / 2, hz = sz / 2;
  const cs: [number, number][] = [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]];
  const W = cs.map((c) => [fr.wx(lx + c[0], lz + c[1]), fr.wz(lx + c[0], lz + c[1])]);
  const cxw = fr.wx(lx, lz), czw = fr.wz(lx, lz);
  const wb = ctx.get(wallMat, cxw, czw);
  const aoBot = sy > 0.28 ? 0.82 : 0.92;
  const colBot = [col[0] * aoBot, col[1] * aoBot, col[2] * aoBot];
  for (let k = 0; k < 4; k++) {
    const p = W[k], q = W[(k + 1) % 4];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    const u1 = snap ? Math.max(1, Math.round(len / tw)) : len / tw;
    const v1 = snap ? Math.max(1, Math.round(sy / th)) : sy / th;
    const mx = (p[0] + q[0]) / 2 - cxw, mz = (p[1] + q[1]) / 2 - czw;
    quad(wb, [p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y0 + sy, q[1]], [p[0], y0 + sy, p[1]], [mx, 0, mz], [u1, 0, 0, 0, 0, v1, u1, v1], colBot, col);
  }
  if (topMat) {
    const tb = ctx.get(topMat, cxw, czw);
    const tc = topCol ?? col;
    quad(tb, [W[0][0], y0 + sy, W[0][1]], [W[1][0], y0 + sy, W[1][1]], [W[2][0], y0 + sy, W[2][1]], [W[3][0], y0 + sy, W[3][1]], [0, 1, 0],
      [W[0][0] / tw, W[0][1] / th, W[1][0] / tw, W[1][1] / th, W[2][0] / tw, W[2][1] / th, W[3][0] / tw, W[3][1] / th], tc);
  }
}

function flatQuad(ctx: Ctx, fr: Frame, lx: number, lz: number, y: number, sx: number, sz: number, mat: string, col: number[], tw: number, th: number) {
  const hx = sx / 2, hz = sz / 2;
  const cs: [number, number][] = [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]];
  const W = cs.map((c) => [fr.wx(lx + c[0], lz + c[1]), fr.wz(lx + c[0], lz + c[1])]);
  const b = ctx.get(mat, fr.wx(lx, lz), fr.wz(lx, lz));
  quad(b, [W[0][0], y, W[0][1]], [W[1][0], y, W[1][1]], [W[2][0], y, W[2][1]], [W[3][0], y, W[3][1]], [0, 1, 0], [0, 0, sx / tw, 0, sx / tw, sz / th, 0, sz / th], col);
}

function addCityTube(bk: Bk, pts: V3[], radii: number[], seg: number, col: number[]) {
  const first = bk.pos.length / 3;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2];
    const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
    let px = 0, py = 0, pz = 1; if (Math.abs(tz) > 0.9) { px = 1; pz = 0; }
    let ux = ty * pz - tz * py, uy = tz * px - tx * pz, uz = tx * py - ty * px;
    const ul = Math.hypot(ux, uy, uz) || 1; ux /= ul; uy /= ul; uz /= ul;
    const vx = ty * uz - tz * uy, vy = tz * ux - tx * uz, vz = tx * uy - ty * ux;
    const vCoord = 0.05 + (i / (pts.length - 1)) * 0.88;
    for (let k = 0; k <= seg; k++) {
      const ang = (k / seg) * Math.PI * 2, ca = Math.cos(ang), sa = Math.sin(ang);
      const nx = ux * ca + vx * sa, ny = uy * ca + vy * sa, nz = uz * ca + vz * sa;
      bk.pos.push(pts[i][0] + nx * radii[i], pts[i][1] + ny * radii[i], pts[i][2] + nz * radii[i]);
      bk.nor.push(nx, ny, nz);
      bk.col.push(col[0], col[1], col[2]);
      bk.uv.push(0.52 + 0.24 * (k / seg), vCoord);
    }
  }
  for (let i = 0; i < pts.length - 1; i++) for (let k = 0; k < seg; k++) {
    const a = first + i * (seg + 1) + k, b = a + 1, c = a + seg + 1, d = c + 1;
    bk.idx.push(a, c, b, b, c, d);
  }
}

function addCityLeafCard(bk: Bk, bx: number, by: number, bz: number, dx: number, dy: number, dz: number, wid: number, uv: [number, number, number, number], colB: number[], colT: number[], crownY: number, cx: number, cz: number) {
  const len = Math.hypot(dx, dy, dz) || 1;
  let sx = -dz / len, sz = dx / len;
  const sl = Math.hypot(sx, sz) || 1; sx /= sl; sz /= sl;
  const hw = wid * 0.5;
  const ex = bx + dx, ey = by + dy, ez = bz + dz;
  const nAt = (px: number, py: number, pz: number): V3 => {
    const nx = px - cx, ny = (py - crownY) * 1.15 + 0.35, nz = pz - cz;
    const nl = Math.hypot(nx, ny, nz) || 1;
    return [nx / nl, ny / nl, nz / nl];
  };
  const i = bk.pos.length / 3;
  const p0: V3 = [bx - sx * hw, by, bz - sz * hw], p1: V3 = [bx + sx * hw, by, bz + sz * hw];
  const p2: V3 = [ex + sx * hw * 0.85, ey, ez + sz * hw * 0.85], p3: V3 = [ex - sx * hw * 0.85, ey, ez - sz * hw * 0.85];
  bk.pos.push(...p0, ...p1, ...p2, ...p3);
  for (const [pt, cl] of [[p0, colB], [p1, colB], [p2, colT], [p3, colT]] as [V3, number[]][]) {
    const nn = nAt(pt[0], pt[1], pt[2]);
    bk.nor.push(nn[0], nn[1], nn[2]);
    bk.col.push(cl[0], cl[1], cl[2]);
  }
  bk.uv.push(uv[0], uv[1], uv[2], uv[1], uv[2], uv[3], uv[0], uv[3]);
  bk.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
}

/** Árvore orgânica realista com tronco ramificado e folhas recortadas reais. */
function tree(ctx: Ctx, x: number, y: number, z: number, s: number, rnd: () => number, conifer = false) {
  const bk = ctx.get('treeFoliage', x, z);
  const th = (conifer ? 5.6 : 2.9) * s;
  const leanX = (rnd() - 0.5) * 0.3 * s, leanZ = (rnd() - 0.5) * 0.3 * s;
  addCityTube(bk, [[x, y - 0.08, z], [x + leanX * 0.4, y + th * 0.5, z + leanZ * 0.4], [x + leanX, y + th, z + leanZ]], [0.34 * s, 0.24 * s, (conifer ? 0.08 : 0.18) * s], 8, [0.80, 0.70, 0.60]);
  const crownY = y + (conifer ? th * 0.58 : th + 1.5 * s);
  if (conifer) {
    const uv: [number, number, number, number] = [0.008, 0.258, 0.242, 0.492];
    for (let k = 0; k < 7; k++) {
      const t = k / 6;
      const py = y + th * (0.22 + 0.74 * t);
      const r = (1.85 * (1 - t * 0.72) + 0.35) * s;
      for (let b = 0; b < 6; b++) {
        const a = (b / 6) * Math.PI * 2 + k * 0.7 + (rnd() - 0.5) * 0.25;
        const sh = 0.76 + 0.28 * t;
        addCityLeafCard(bk, x + leanX * t, py, z + leanZ * t, Math.cos(a) * r, -0.18 * r + 0.2 * t, Math.sin(a) * r, r * 0.9, uv, [0.55 * sh, 0.68 * sh, 0.48 * sh], [0.82 * sh, 0.95 * sh, 0.70 * sh], crownY, x, z);
      }
    }
  } else {
    const uv: [number, number, number, number] = [0.008, 0.508, 0.242, 0.992];
    const tx0 = x + leanX, ty0 = y + th, tz0 = z + leanZ;
    for (let b = 0; b < 4; b++) {
      const az = (b / 4) * Math.PI * 2 + rnd() * 0.5;
      const el = 0.55 + rnd() * 0.35;
      const L = (1.8 + rnd() * 0.7) * s;
      const ex = tx0 + Math.cos(az) * Math.cos(el) * L, ey = ty0 + Math.sin(el) * L, ez = tz0 + Math.sin(az) * Math.cos(el) * L;
      addCityTube(bk, [[tx0, ty0, tz0], [ex, ey, ez]], [0.15 * s, 0.06 * s], 6, [0.74, 0.65, 0.55]);
      for (let c = 0; c < 8; c++) {
        const ca = (c / 8) * Math.PI * 2 + (rnd() - 0.5) * 0.5;
        const ce = -0.15 + rnd() * 1.05;
        const cr = (1.35 + rnd() * 0.65) * s;
        const sh = 0.80 + rnd() * 0.28;
        addCityLeafCard(bk, ex, ey - 0.15 * s, ez, Math.cos(ca) * Math.cos(ce) * cr, Math.sin(ce) * cr * 0.85, Math.sin(ca) * Math.cos(ce) * cr, cr * 0.95, uv, [0.58 * sh, 0.66 * sh, 0.46 * sh], [0.92 * sh, 0.98 * sh, 0.74 * sh], crownY, x, z);
      }
    }
  }
  ctx.obstacles.push({ x, z, hw: 0.21 * s, hd: 0.21 * s, yaw: 0, r: 0.30 * s });
}

function trafficLight(ctx: Ctx, x: number, z: number, y: number, ang: number) {
  const fr = new Frame(x, z, ang, y);
  box(ctx, fr, 0, 0, y, 0.22, 6.4, 0.22, 'metal', null, [0.26, 0.28, 0.30], null);
  box(ctx, fr, 2.5, 0, y + 5.95, 5.0, 0.15, 0.15, 'metal', null, [0.26, 0.28, 0.30], null);
  for (const dx of [2.1, 4.4]) {
    box(ctx, fr, dx, 0, y + 4.9, 0.45, 1.25, 0.4, 'plain', null, [0.08, 0.08, 0.09], null);
    box(ctx, fr, dx, 0.21, y + 5.6, 0.28, 0.28, 0.06, 'plain', null, [0.88, 0.12, 0.08], null);
    box(ctx, fr, dx, 0.21, y + 5.05, 0.28, 0.28, 0.06, 'plain', null, [0.12, 0.76, 0.24], null);
  }
}

function streetLamp(ctx: Ctx, x: number, z: number, y: number, ang: number) {
  const fr = new Frame(x, z, ang, y);
  box(ctx, fr, 0, 0, y, 0.22, 8.6, 0.22, 'metal', null, [0.30, 0.32, 0.35], null);
  box(ctx, fr, 1.0, 0, y + 8.5, 2.2, 0.14, 0.28, 'metal', null, [0.30, 0.32, 0.35], null);
  box(ctx, fr, 2.0, 0, y + 8.34, 0.82, 0.14, 0.36, 'glassPlain', null, [1.0, 0.90, 0.72], null);
}

function desertBuilding(ctx: Ctx, fr: Frame, lx: number, lz: number, w: number, d: number, h: number, wallMat: string, roofMat: string, col: number[], commercial = false, rnd?: () => number) {
  const y = fr.y;
  box(ctx, fr, lx, lz, y, w, h, d, wallMat, roofMat, col, [0.62, 0.56, 0.50], 5.5, 4.0, true);
  // Platibanda e beiral no topo típico do sudoeste do Texas
  box(ctx, fr, lx, lz, y + h, w + 0.45, 0.42, d + 0.45, 'concrete', roofMat, [0.76, 0.70, 0.62], [0.58, 0.52, 0.46], 4, 2);
  if (commercial) {
    // Vitrine iluminada + toldo de metal/madeira na fachada
    box(ctx, fr, lx, lz + d / 2 + 0.08, y + 0.22, w * 0.80, Math.min(3.0, h * 0.62), 0.24, 'shopFront', null, [1, 1, 1], null, 4.5, 3.0, true);
    box(ctx, fr, lx, lz + d / 2 + 1.25, y + 3.25, w * 0.88, 0.20, 2.35, 'tin', 'tin', [0.46, 0.28, 0.20], [0.42, 0.26, 0.19], 3, 3);
    for (const px of [-w * 0.40, 0, w * 0.40]) {
      box(ctx, fr, lx + px, lz + d / 2 + 2.2, y, 0.18, 3.25, 0.18, 'metal', null, [0.28, 0.26, 0.24], null);
    }
  }
  if (!rnd || rnd() > 0.35) {
    box(ctx, fr, lx - w * 0.2, lz - d * 0.15, y + h + 0.42, 1.6, 0.85, 1.5, 'metal', 'metal', [0.58, 0.58, 0.60], [0.52, 0.52, 0.54]);
  }
  ctx.obstacles.push({ x: fr.wx(lx, lz), z: fr.wz(lx, lz), hw: w * 0.5, hd: d * 0.5, yaw: fr.yaw, r: Math.hypot(w, d) * 0.5 });
}

function waterTower(ctx: Ctx, fr: Frame, lx: number, lz: number, h = 11.5) {
  const y = fr.y;
  for (const [sx, sz] of [[-1.6, -1.6], [1.6, -1.6], [1.6, 1.6], [-1.6, 1.6]]) {
    box(ctx, fr, lx + sx, lz + sz, y, 0.28, h * 0.62, 0.28, 'metal', null, [0.42, 0.43, 0.45], null);
  }
  box(ctx, fr, lx, lz, y + h * 0.62, 4.4, 3.6, 4.4, 'tin', 'tin', [0.76, 0.75, 0.72], [0.68, 0.66, 0.62]);
  ctx.obstacles.push({ x: fr.wx(lx, lz), z: fr.wz(lx, lz), hw: 2.0, hd: 2.0, yaw: fr.yaw, r: 2.8 });
}

function buildGridCity(ctx: Ctx, c: CityDef) {
  const Wc = c.bx * c.bw + (c.bx + 1) * c.sw, Dc = c.bz * c.bd + (c.bz + 1) * c.sw;
  const fr0 = new Frame(c.x, c.z, c.ang, c.h);
  const rnd = mulberry(c.seed);

  const x0 = -Wc / 2, z0 = -Dc / 2;
  const stX = (i: number) => x0 + c.sw / 2 + i * (c.bw + c.sw);
  const stZ = (j: number) => z0 + c.sw / 2 + j * (c.bd + c.sw);
  const streetType = c.kind === 'metro' || c.kind === 'city' ? 'highway' : 'rural';
  const hy = c.h + 0.04;
  const sc = [1, 1, 1];

  // Malha viária interna conectada sem degraus até o anel viário perimetral
  const ribbonSeg = (ax: number, az: number, bx: number, bz: number) => {
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.2) return;
    const dx = (bx - ax) / len, dz = (bz - az) / len;
    const nx = -dz, nz = dx, hw = c.sw / 2;
    const P = (px: number, pz: number, s: number): V3 => { const w = fr0.wx(px + nx * hw * s, pz + nz * hw * s), zz = fr0.wz(px + nx * hw * s, pz + nz * hw * s); return [w, hy, zz]; };
    const bk = ctx.get('street_' + streetType, fr0.wx((ax + bx) / 2, (az + bz) / 2), fr0.wz((ax + bx) / 2, (az + bz) / 2));
    const v1 = len / ROAD_TILE_LEN;
    quad(bk, P(ax, az, 1), P(ax, az, -1), P(bx, bz, -1), P(bx, bz, 1), [0, 1, 0], [0, 0, 1, 0, 1, v1, 0, v1], sc);
  };
  const ringLimX = c.rx - c.ringHW * 0.3, ringLimZ = c.rz - c.ringHW * 0.3;
  for (let i = 0; i <= c.bx; i++) {
    for (let j = 0; j < c.bz; j++) ribbonSeg(stX(i), stZ(j) + c.sw / 2, stX(i), stZ(j + 1) - c.sw / 2);
    if (i % 3 === 0 || i === Math.round(c.bx / 2)) { ribbonSeg(stX(i), -Dc / 2, stX(i), -ringLimZ); ribbonSeg(stX(i), Dc / 2, stX(i), ringLimZ); }
  }
  for (let j = 0; j <= c.bz; j++) {
    for (let i = 0; i < c.bx; i++) ribbonSeg(stX(i) + c.sw / 2, stZ(j), stX(i + 1) - c.sw / 2, stZ(j));
    if (j % 3 === 0 || j === Math.round(c.bz / 2)) { ribbonSeg(-Wc / 2, stZ(j), -ringLimX, stZ(j)); ribbonSeg(Wc / 2, stZ(j), ringLimX, stZ(j)); }
  }

  // Cruzamentos, faixas de pedestres e semáforos
  for (let i = 0; i <= c.bx; i++) for (let j = 0; j <= c.bz; j++) {
    const px = stX(i), pz = stZ(j);
    flatQuad(ctx, fr0, px, pz, hy + 0.005, c.sw, c.sw, 'asphaltPlain', [1, 1, 1], 8, 8);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if ((i === 0 && dx < 0) || (i === c.bx && dx > 0) || (j === 0 && dz < 0) || (j === c.bz && dz > 0)) continue;
      for (let k = -4; k <= 4; k++) {
        const sx = dx !== 0 ? 0.55 : 0.6, sz = dx !== 0 ? 0.6 : 0.55;
        const off = c.sw / 2 - 1.6;
        const fx = px + dx * off + (dz !== 0 ? k * 1.1 : 0), fz = pz + dz * off + (dx !== 0 ? k * 1.1 : 0);
        flatQuad(ctx, fr0, fx, fz, hy + 0.02, dx !== 0 ? 2.8 : sx, dx !== 0 ? sz : 2.8, 'paint', [0.92, 0.92, 0.89], 4, 4);
      }
    }
    if ((c.kind === 'metro' || c.kind === 'city' || c.kind === 'town') && (i + j) % 2 === 0 && i > 0 && i < c.bx && j > 0 && j < c.bz) {
      const o = c.sw / 2 + 1.1;
      trafficLight(ctx, fr0.wx(px + o, pz + o), fr0.wz(px + o, pz + o), c.h + 0.045, fr0.yaw + Math.PI);
      trafficLight(ctx, fr0.wx(px - o, pz - o), fr0.wz(px - o, pz - o), c.h + 0.045, fr0.yaw);
    }
  }

  // Quarteirões urbanos e cidades do deserto do Texas (estritamente dentro de cada quadra, zero invasão de vias!)
  const isDesert = world.fields(c.x, c.z).desert > 0.35;
  const cxMid = (c.bx - 1) * 0.5, czMid = (c.bz - 1) * 0.5;
  const palette: number[][] = isDesert
    ? [[0.86, 0.72, 0.55], [0.80, 0.60, 0.44], [0.90, 0.82, 0.68], [0.74, 0.52, 0.40], [0.84, 0.78, 0.70]]
    : [[0.84, 0.82, 0.78], [0.76, 0.70, 0.64], [0.68, 0.72, 0.76], [0.82, 0.68, 0.58]];

  for (let i = 0; i < c.bx; i++) for (let j = 0; j < c.bz; j++) {
    const bxc = x0 + c.sw + i * (c.bw + c.sw) + c.bw / 2, bzc = z0 + c.sw + j * (c.bd + c.sw) + c.bd / 2;
    const bf = fr0.sub(bxc, bzc);
    const coreDist = Math.hypot((i - cxMid) / Math.max(1, c.bx * 0.5), (j - czMid) / Math.max(1, c.bz * 0.5));

    if ((i + j) % 2 === 0) {
      for (const [sx, sz] of [[1, 1], [-1, -1]]) {
        streetLamp(ctx, bf.wx(sx * (c.bw / 2 - 1.2), sz * (c.bd / 2 - 1.2)), bf.wz(sx * (c.bw / 2 - 1.2), sz * (c.bd / 2 - 1.2)), c.h + 0.045, bf.yaw + (sx > 0 ? 0 : Math.PI));
      }
    }

    // Recuo seguro de 6m de qualquer pista para construir quarteirões com calçadas texturizadas
    flatQuad(ctx, bf, 0, 0, c.h + 0.016, c.bw - 5.0, c.bd - 5.0, 'sidewalk', [0.88, 0.84, 0.78], 8, 8);
    // Praça / lote aberto arenoso no deserto em parte dos quarteirões para sensação orgânica e fluida
    if (rnd() < (c.kind === 'town' || c.kind === 'coastal' ? 0.34 : 0.24)) {
      if (rnd() > 0.35) tree(ctx, bf.wx(-8, 5), c.h + 0.02, bf.wz(-8, 5), 1.05 + rnd() * 0.35, rnd);
      if (rnd() > 0.45) tree(ctx, bf.wx(10, -7), c.h + 0.02, bf.wz(10, -7), 0.95 + rnd() * 0.35, rnd);
      continue;
    }

    if (c.kind === 'metro' && coreDist < 0.52) {
      // Edifícios comerciais e torres de médio porte no centro metropolitano
      const w1 = 22 + rnd() * 14, d1 = 20 + rnd() * 14;
      const h1 = 16 + Math.floor(rnd() * 5) * 4.5;
      const mat1 = rnd() < 0.55 ? 'office' : 'concrete';
      desertBuilding(ctx, bf, -12, -8, w1, d1, h1, mat1, 'flatRoof', palette[(i + j) % palette.length], true, rnd);
      if (rnd() > 0.3) {
        const h2 = 12 + Math.floor(rnd() * 4) * 3.8;
        desertBuilding(ctx, bf, 14, 10, 20 + rnd() * 10, 18 + rnd() * 10, h2, 'brick', 'flatRoof', palette[(i + j + 1) % palette.length], true, rnd);
      }
    } else {
      // Lojas térreas, diners, motéis de beira de estrada, oficinas e casas do Texas / Deserto
      const slots = (c.bw > 86 && rnd() > 0.25) ? [[-18, -12, 0], [18, 12, Math.PI], [-16, 16, Math.PI * 0.5]] : [[0, 0, (i % 2) * Math.PI * 0.5]];
      for (let s = 0; s < slots.length; s++) {
        const [slx, slz, syaw] = slots[s];
        const sf = bf.sub(slx, slz, syaw);
        const isTower = (c.kind === 'city' && coreDist < 0.5 && s === 0);
        const w = isTower ? 22 : 16 + rnd() * 10;
        const d = isTower ? 18 : 13 + rnd() * 8;
        const h = isTower ? (14 + rnd() * 10) : (4.2 + rnd() * 4.2);
        const matPick = isDesert
          ? (rnd() < 0.45 ? 'adobe' : rnd() < 0.72 ? 'brick' : 'siding')
          : (rnd() < 0.4 ? 'brick' : rnd() < 0.7 ? 'apt' : 'concrete');
        const roofPick = isDesert ? (rnd() < 0.55 ? 'terracotta' : 'flatRoof') : 'shingle';
        desertBuilding(ctx, sf, 0, 0, w, d, h, matPick, roofPick, palette[(i + j + s) % palette.length], s === 0 || rnd() > 0.45, rnd);
      }
      if (rnd() > 0.4) {
        tree(ctx, bf.wx(22, -18), c.h + 0.02, bf.wz(22, -18), 1.0 + rnd() * 0.3, rnd, !isDesert && rnd() > 0.6);
      }
    }
  }
}

/** Pequenos povoados e cruzamentos no deserto do Texas fora do anel viário */
function buildHamlet(ctx: Ctx, c: CityDef) {
  const rnd = mulberry(c.seed);
  const fr0 = new Frame(c.x, c.z, c.ang, c.h);
  const angles = [0.35, 1.85, 3.35, 4.95];
  angles.forEach((a, idx) => {
    const r = c.rx + 19 + idx * 2.5;
    const lx = Math.cos(a) * r, lz = Math.sin(a) * r;
    const wx = fr0.wx(lx, lz), wz = fr0.wz(lx, lz);
    if (!world.isClearOfOtherRoads(wx, wz, -1, 15.5)) return;
    const bf = fr0.sub(lx, lz, a + Math.PI * 0.5);
    if (idx === 3) {
      waterTower(ctx, bf, 0, 0, 10.5);
    } else {
      const matW = idx === 0 ? 'adobe' : idx === 1 ? 'brick' : 'wood';
      const matR = idx === 1 ? 'tin' : 'terracotta';
      desertBuilding(ctx, bf, 0, 0, 13 + rnd() * 5, 10 + rnd() * 4, 4.2 + rnd() * 2.4, matW, matR, [0.86, 0.72, 0.56], idx === 0, rnd);
    }
    const tx = fr0.wx(Math.cos(a + 0.25) * (r + 12), Math.sin(a + 0.25) * (r + 12));
    const tz = fr0.wz(Math.cos(a + 0.25) * (r + 12), Math.sin(a + 0.25) * (r + 12));
    if (world.isClearOfOtherRoads(tx, tz, -1, 6)) tree(ctx, tx, c.h, tz, 1.15, rnd);
  });
}

/** Fazendas e ranchos texanos com celeiro e silo fora das rodovias */
function buildFarm(ctx: Ctx, c: CityDef) {
  const rnd = mulberry(c.seed);
  const fr0 = new Frame(c.x, c.z, c.ang, c.h);
  const spots: [number, number, string][] = [[34, 18, 'barn'], [-32, -20, 'house'], [36, -24, 'silo']];
  for (const [lx, lz, kind] of spots) {
    const wx = fr0.wx(lx, lz), wz = fr0.wz(lx, lz);
    if (!world.isClearOfOtherRoads(wx, wz, -1, 15)) continue;
    const bf = fr0.sub(lx, lz, rnd() * 0.4);
    if (kind === 'barn') {
      desertBuilding(ctx, bf, 0, 0, 15, 11, 6.2, 'siding', 'shingle', [0.78, 0.22, 0.16], false, rnd);
    } else if (kind === 'house') {
      desertBuilding(ctx, bf, 0, 0, 12, 9.5, 4.4, 'wood', 'shingle', [0.85, 0.79, 0.69], false, rnd);
    } else {
      box(ctx, bf, 0, 0, bf.y, 4.8, 12.0, 4.8, 'tin', 'tin', [0.80, 0.81, 0.84], [0.76, 0.77, 0.80]);
      ctx.obstacles.push({ x: wx, z: wz, hw: 2.4, hd: 2.4, yaw: bf.yaw, r: 3.4 });
    }
  }
}

/** Posto de gasolina completo na beira da rodovia com loja, totens e área ampla para abastecer, trocar carro e pintar */
function buildGasStation(ctx: Ctx, gs: GasStationDef) {
  const fr = new Frame(gs.x, gs.z, gs.yaw, gs.y);
  const y = gs.y;
  // Plataforma pavimentada estendida suavemente até a borda do asfalto da rodovia (zero degrau ou parede!)
  flatQuad(ctx, fr, 0, 2.0, y + 0.015, 37.0, 25.0, 'asphaltPlain', [0.88, 0.88, 0.86], 6, 6);
  flatQuad(ctx, fr, 0, 1.8, y + 0.018, 22.0, 12.0, 'concrete', [0.90, 0.89, 0.86], 6, 6);

  // Loja de conveniência & oficina Pit-Stop ao fundo (lz = -7.0, faixa de passagem dianteira completamente livre!)
  box(ctx, fr, 0, -6.8, y, 17.5, 4.5, 5.2, 'adobe', 'flatRoof', [0.88, 0.76, 0.62], [0.55, 0.52, 0.48], 5, 4, true);
  box(ctx, fr, 0, -6.8, y + 4.5, 18.0, 0.48, 5.6, 'metal', 'flatRoof', [0.84, 0.22, 0.14], [0.55, 0.52, 0.48], 4, 2);
  box(ctx, fr, 0, -4.15, y + 0.25, 13.8, 2.85, 0.16, 'shopFront', null, [1, 1, 1], null, 4.5, 2.8, true);
  ctx.obstacles.push({ x: fr.wx(0, -6.8), z: fr.wz(0, -6.8), hw: 8.8, hd: 2.7, yaw: fr.yaw, r: 9.2 });

  // Cobertura metálica iluminada dos tanques/bombas (lz = +2.2, vãos largos de 4.2m entre bombas!)
  box(ctx, fr, 0, 2.2, y + 4.45, 16.5, 0.72, 8.2, 'metal', 'flatRoof', [0.92, 0.28, 0.12], [0.84, 0.84, 0.86], 4, 2);
  box(ctx, fr, 0, 2.2, y + 4.35, 16.2, 0.12, 7.9, 'glassPlain', null, [1.0, 0.96, 0.88], null);

  // 4 pilares da marquise + 2 ilhas de bombas espaçadas
  for (const px of [-6.9, 6.9]) for (const pz of [-0.9, 5.3]) {
    box(ctx, fr, px, pz, y, 0.42, 4.45, 0.42, 'concrete', null, [0.92, 0.90, 0.86], null);
    ctx.obstacles.push({ x: fr.wx(px, pz), z: fr.wz(px, pz), hw: 0.26, hd: 0.26, yaw: fr.yaw, r: 0.36 });
  }
  for (const bx of [-3.4, 3.4]) {
    box(ctx, fr, bx, 2.2, y, 1.3, 0.22, 2.2, 'concrete', 'concrete', [0.88, 0.88, 0.86], [0.92, 0.92, 0.90]);
    box(ctx, fr, bx, 2.2, y + 0.22, 0.75, 1.85, 0.58, 'metal', 'metal', [0.88, 0.20, 0.12], [0.2, 0.2, 0.22]);
    box(ctx, fr, bx, 2.2, y + 1.25, 0.80, 0.55, 0.62, 'glassPlain', null, [0.95, 0.98, 1.0], null);
    ctx.obstacles.push({ x: fr.wx(bx, 2.2), z: fr.wz(bx, 2.2), hw: 0.68, hd: 1.15, yaw: fr.yaw, r: 1.35 });
  }

  // Totem luminoso GAS visível à distância na rodovia
  box(ctx, fr, -15.8, 7.4, y, 0.42, 7.2, 0.42, 'metal', null, [0.26, 0.28, 0.32], null);
  box(ctx, fr, -15.8, 7.4, y + 5.6, 2.6, 2.8, 0.38, 'gasSign', 'metal', [1, 1, 1], [0.26, 0.28, 0.32], 2.6, 2.8, true);
  ctx.obstacles.push({ x: fr.wx(-15.8, 7.4), z: fr.wz(-15.8, 7.4), hw: 0.35, hd: 0.35, yaw: fr.yaw, r: 0.50 });
}

/** Área de largada natural em terra/deserto à beira da rodovia (sem piso artificial). */
function buildPlayerHome(ctx: Ctx, ph: PlayerHomeDef) {
  const rnd = mulberry(777);
  const gy = ph.y;
  const fr = new Frame(ph.x, ph.z, ph.yaw, gy);
  tree(ctx, fr.wx(-13.4, 6.5), gy, fr.wz(-13.4, 6.5), 1.28, rnd);
  tree(ctx, fr.wx(-12.2, -7.5), gy, fr.wz(-12.2, -7.5), 1.42, rnd);
  tree(ctx, fr.wx(15.4, -4.0), gy, fr.wz(15.4, -4.0), 1.15, rnd);
}

type CityTier = 'macro' | 'mid' | 'near';

export class Cities {
  group = new THREE.Group();
  obstacles: Obstacle[] = [];
  private grid = new Map<number, Obstacle[]>();
  private chunks: { mesh: THREE.Mesh; sphere: THREE.Sphere; cx: number; cz: number; radius: number; canCast: boolean; tier: CityTier }[] = [];
  private visTick = 0;
  private lastFwd = new THREE.Vector3(0, 0, -1);
  private lastCam = new THREE.Vector3(1e9, 0, 1e9);
  emissive: THREE.MeshStandardMaterial[] = [];

  async build(scene: THREE.Scene, progress: (p: number) => void, foliageTex?: THREE.Texture) {
    const tAtlas = foliageTex || treeAtlas();
    const mk = (map: THREE.Texture | null, extra: THREE.MeshStandardMaterialParameters = {}, keepLeafNormal = false, roughJitter = 0, sss = 0.34) => {
      const m = new THREE.MeshStandardMaterial({ ...(map ? { map } : {}), vertexColors: true, roughness: 0.9, side: THREE.DoubleSide, ...extra });
      m.onBeforeCompile = (s) => {
        patchAtmos(s);
        if (keepLeafNormal) {
          s.uniforms.uSunDir = ATM.uSunDir;
          s.uniforms.uSunColor = ATM.uSunColor;
          s.uniforms.uSss = { value: sss };
          s.vertexShader = s.vertexShader
            .replace('#include <common>', '#include <common>\nuniform vec3 uSunDir;\nvarying vec3 vSunV;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSunV = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);');
          s.fragmentShader = s.fragmentShader
            .replace('#include <common>', '#include <common>\nuniform float uSss;\nvarying vec3 vSunV;')
            .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal *= faceDirection;')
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
        } else if (roughJitter > 0) {
          s.fragmentShader = s.fragmentShader
            .replace(
              '#include <color_fragment>',
              `#include <color_fragment>
              {
                vec3 wC = cameraPosition + vFogRay;
                float streak = 0.5 + 0.5 * sin(wC.x * 1.37 + cos(wC.z * 1.13)) * cos(wC.z * 0.89 - sin(wC.x * 0.71));
                float rainRun = smoothstep(-0.35, 0.75, sin(wC.x * 2.1 + wC.z * 2.1 + sin(wC.y * 0.22) * 1.4));
                float broadAge = 0.5 + 0.5 * sin(wC.x * 0.085 + 1.2) * cos(wC.z * 0.095 - 0.7);
                diffuseColor.rgb *= mix(0.90, 1.03, broadAge * 0.65 + streak * 0.35);
                diffuseColor.rgb *= mix(vec3(0.91, 0.92, 0.93), vec3(1.0), 1.0 - rainRun * 0.24);
              }`
            )
            .replace(
              '#include <roughnessmap_fragment>',
              `#include <roughnessmap_fragment>
              {
                vec3 wC = cameraPosition + vFogRay;
                float rnA = 0.5 + 0.5 * sin(wC.x * 1.85 + cos(wC.z * 1.47 + wC.y * 0.52));
                float rnB = 0.5 + 0.5 * cos(wC.x * 0.29 - sin(wC.z * 0.33));
                roughnessFactor = clamp(roughnessFactor + (rnA * 0.45 + rnB * 0.55 - 0.5) * ${roughJitter.toFixed(3)}, 0.06, 0.99);
              }`
            );
        }
      };
      m.customProgramCacheKey = () => 'tx_city_' + (keepLeafNormal ? 'leaf' : roughJitter > 0 ? 'rj' + roughJitter.toFixed(2) : 'base');
      return m;
    };
    const bt = buildingTextures();
    const gasTex = signTexture('gas');
    const mats: Record<string, THREE.Material> = {
      metal: mk(null, { roughness: 0.42, metalness: 0.56 }, false, 0.12),
      plain: mk(null, { roughness: 0.72 }, false, 0.08),
      treeFoliage: mk(tAtlas, { roughness: 0.82, alphaTest: 0.36, alphaToCoverage: true }, true),
      glassPlain: mk(null, { roughness: 0.08, metalness: 0.85, emissive: new THREE.Color(1, 0.84, 0.62), emissiveIntensity: 0.14 }),
      paint: mk(null, { roughness: 0.60 }, false, 0.06),
      asphaltPlain: mk(acgTex('asphalt_col', true), { normalMap: acgTex('asphalt_nrm', false), roughnessMap: acgTex('asphalt_rgh', false), roughness: 0.92 }, false, 0.10),
      concrete: mk(acgTex('concrete_col', true), { normalMap: acgTex('concrete_nrm', false), roughnessMap: acgTex('concrete_rgh', false), roughness: 0.88 }, false, 0.10),
      brick: mk(bt.brick, { normalMap: acgTex('concrete_nrm', false), roughness: 0.84 }, false, 0.10),
      adobe: mk(bt.stucco, { normalMap: acgTex('dirt_nrm', false), roughness: 0.90 }, false, 0.12),
      wood: mk(bt.wood, { bumpMap: acgTex('bark_col', false), bumpScale: 0.7, roughness: 0.86 }, false, 0.10),
      siding: mk(bt.siding, { roughness: 0.78 }, false, 0.08),
      terracotta: mk(bt.terracotta, { roughness: 0.76 }, false, 0.08),
      shingle: mk(bt.shingle, { roughness: 0.88 }, false, 0.10),
      flatRoof: mk(bt.flatRoof, { roughness: 0.90 }, false, 0.10),
      tin: mk(bt.metal, { roughnessMap: acgTex('rock_rgh', false), roughness: 0.52, metalness: 0.45 }, false, 0.14),
      sidewalk: mk(acgTex('sand_col', true), { normalMap: acgTex('sand_nrm', false), roughness: 0.92 }, false, 0.12),
      shopFront: mk(bt.shopFront, { emissiveMap: bt.shopFrontEm, emissive: new THREE.Color(1, 0.84, 0.60), emissiveIntensity: 0.35, roughness: 0.18, metalness: 0.32 }),
      office: mk(bt.office, { emissiveMap: bt.officeEm, emissive: new THREE.Color(1, 0.88, 0.70), emissiveIntensity: 0.20, roughness: 0.22, metalness: 0.42 }),
      apt: mk(bt.apt, { emissiveMap: bt.aptEm, emissive: new THREE.Color(1, 0.86, 0.65), emissiveIntensity: 0.18, roughness: 0.32, metalness: 0.22 }),
      gasSign: mk(gasTex, { emissiveMap: gasTex, emissive: new THREE.Color(1, 0.95, 0.90), emissiveIntensity: 0.32, roughness: 0.35 }),
    };
    mats.treeFoliage.userData.noAo = true;
    this.emissive = [mats.glassPlain, mats.shopFront, mats.office, mats.apt, mats.gasSign] as THREE.MeshStandardMaterial[];

    for (const t of ['highway', 'rural'] as const) {
      const rt = roadTextures(t);
      mats['street_' + t] = mk(rt.map, { bumpMap: rt.data, bumpScale: 1.2, roughnessMap: rt.data, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2.5, polygonOffsetUnits: -2 });
    }
    (mats.asphaltPlain as THREE.MeshStandardMaterial).color.set(0xc6c4be);
    (mats.asphaltPlain as THREE.MeshStandardMaterial).polygonOffset = true;
    (mats.asphaltPlain as THREE.MeshStandardMaterial).polygonOffsetFactor = -1.5;
    (mats.asphaltPlain as THREE.MeshStandardMaterial).polygonOffsetUnits = -1.5;
    (mats.paint as THREE.MeshStandardMaterial).polygonOffset = true;
    (mats.paint as THREE.MeshStandardMaterial).polygonOffsetFactor = -3;
    (mats.paint as THREE.MeshStandardMaterial).polygonOffsetUnits = -3;

    const flushBuckets = (ctx: Ctx, label: string) => {
      for (const bk of ctx.buckets.values()) {
        if (!bk.idx.length) continue;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(bk.pos, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(bk.nor, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(bk.uv, 2));
        g.setAttribute('color', new THREE.Float32BufferAttribute(bk.col, 3));
        g.setIndex(bk.pos.length / 3 > 65000 ? new THREE.Uint32BufferAttribute(bk.idx, 1) : new THREE.Uint16BufferAttribute(bk.idx, 1));
        g.computeBoundingSphere();
        if (!isFinite(g.boundingSphere!.radius)) {
          console.error('NaN bucket', label, bk.mat);
          continue;
        }
        const mesh = new THREE.Mesh(g, mats[bk.mat] || mats.plain);
        const flat = bk.mat === 'lot' || bk.mat === 'lawn' || bk.mat === 'sidewalk' || bk.mat.startsWith('street') || bk.mat === 'paint' || bk.mat === 'asphaltPlain';
        const tier: CityTier =
          bk.mat === 'building' || bk.mat === 'roof' || bk.mat === 'tower' || bk.mat === 'canopy' || bk.mat === 'lot'
            ? 'macro'
            : bk.mat === 'sidewalk' || bk.mat === 'lawn' || bk.mat === 'asphaltPlain' || bk.mat.startsWith('street') || bk.mat === 'concrete'
              ? 'mid'
              : 'near';
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        const bs = g.boundingSphere!;
        this.chunks.push({ mesh, sphere: bs, cx: bs.center.x, cz: bs.center.z, radius: bs.radius, canCast: !flat, tier });
        this.group.add(mesh);
      }
      for (const o of ctx.obstacles) this.addObstacle(o);
    };

    // Constrói cidades texanas, vilarejos do deserto, fazendas e postos de gasolina com colisão precisa
    const total = world.cities.length;
    for (let ci = 0; ci < total; ci++) {
      const c = world.cities[ci];
      const ctx = new Ctx();
      if (c.kind === 'hamlet') {
        buildHamlet(ctx, c);
      } else if (c.kind === 'farm') {
        buildFarm(ctx, c);
      } else if (c.kind !== 'station') {
        buildGridCity(ctx, c);
      }
      flushBuckets(ctx, c.name);
      progress((ci + 1) / total);
      await new Promise((r) => setTimeout(r, 0));
    }

    if (world.gasStations.length) {
      const gCtx = new Ctx();
      for (const gs of world.gasStations) buildGasStation(gCtx, gs);
      flushBuckets(gCtx, 'GasStations');
    }

    if (world.playerHome) {
      const hCtx = new Ctx();
      buildPlayerHome(hCtx, world.playerHome);
      flushBuckets(hCtx, 'SpawnTurnout');
    }
    scene.add(this.group);
  }

  private addObstacle(o: Obstacle) {
    this.obstacles.push(o);
    const r = o.r + 1;
    for (let cx = Math.floor((o.x - r) / 64); cx <= Math.floor((o.x + r) / 64); cx++)
      for (let cz = Math.floor((o.z - r) / 64); cz <= Math.floor((o.z + r) / 64); cz++) {
        const k = (cx + 1024) * 4096 + cz + 1024;
        let l = this.grid.get(k);
        if (!l) { l = []; this.grid.set(k, l); }
        l.push(o);
      }
  }

  collide(x: number, z: number, radius: number): { nx: number; nz: number; depth: number } | null {
    const l = this.grid.get((Math.floor(x / 64) + 1024) * 4096 + Math.floor(z / 64) + 1024);
    if (!l) return null;
    let best: { nx: number; nz: number; depth: number } | null = null;
    for (const o of l) {
      const dx = x - o.x, dz = z - o.z;
      const ca = Math.cos(o.yaw), sa = Math.sin(o.yaw);
      const lx = dx * ca + dz * sa, lz = -dx * sa + dz * ca;
      const cx = clamp(lx, -o.hw, o.hw), cz = clamp(lz, -o.hd, o.hd);
      let ex = lx - cx, ez = lz - cz;
      let d = Math.hypot(ex, ez);
      if (d >= radius) continue;
      let depth: number;
      if (d < 1e-4) {
        const px = o.hw - Math.abs(lx), pz = o.hd - Math.abs(lz);
        if (px < pz) { ex = Math.sign(lx) || 1; ez = 0; depth = px + radius; } else { ez = Math.sign(lz) || 1; ex = 0; depth = pz + radius; }
        d = 1;
      } else { depth = radius - d; ex /= d; ez /= d; }
      const nx = ex * ca - ez * sa, nz = ex * sa + ez * ca;
      if (!best || depth > best.depth) best = { nx, nz, depth };
    }
    return best;
  }

  update(nightGlow: number) {
    // Vitrines térreas (shopFront) permanecem suavemente acesas no entardecer e brilham mais à noite
    this.emissive.forEach((m, idx) => {
      if (idx === 4) m.emissiveIntensity = 0.28 + nightGlow * 0.95;
      else if (idx === 5) m.emissiveIntensity = 0.05 + nightGlow * 0.80;
      else m.emissiveIntensity = 0.08 + nightGlow * 1.15;
    });
  }

  updateNear(cam: THREE.Vector3, frustum?: THREE.Frustum, camFwd?: THREE.Vector3, viewDistMul = 1) {
    const rotChanged = camFwd && camFwd.dot(this.lastFwd) < 0.985;
    const moved = Math.hypot(cam.x - this.lastCam.x, cam.z - this.lastCam.z) > 10;
    if (!rotChanged && !moved && (this.visTick++ & 3) !== 0) return;
    if (camFwd) this.lastFwd.copy(camFwd);
    this.lastCam.copy(cam);
    const cx = cam.x, cz = cam.z;
    const fx = camFwd ? camFwd.x : 0, fz = camFwd ? camFwd.z : -1;
    const hasFwd = !!(camFwd && (fx !== 0 || fz !== 0));
    const macroR = 3200 * viewDistMul, midR = 900 * viewDistMul, nearR = 280 * viewDistMul;
    for (let i = 0; i < this.chunks.length; i++) {
      const ch = this.chunks[i];
      const dx = ch.cx - cx, dz = ch.cz - cz;
      const dEdge = Math.hypot(dx, dz) - ch.radius;
      const maxD = ch.tier === 'macro' ? macroR : ch.tier === 'mid' ? midR : nearR;
      let vis = dEdge <= maxD;
      if (vis && dEdge > 90) {
        if (hasFwd && dx * fx + dz * fz < -ch.radius - 85) vis = false;
        else if (frustum && !frustum.intersectsSphere(ch.sphere)) vis = false;
      }
      if (ch.mesh.visible !== vis) ch.mesh.visible = vis;
      if (ch.canCast) {
        const cast = vis && dEdge <= 170;
        if (ch.mesh.castShadow !== cast) ch.mesh.castShadow = cast;
      }
    }
  }

  dispose() {
    this.group.traverse((o: any) => { if (o.geometry) o.geometry.dispose(); });
  }
}

export { smoothstep, ROAD_HW };
