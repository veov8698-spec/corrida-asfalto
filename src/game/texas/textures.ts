import * as THREE from 'three';
import { rnd2, mulberry } from './noise';

const ANISO = 6;

function cv(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
function tex(c: HTMLCanvasElement, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = ANISO;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

/** Carrega textura fotogramétrica real CC0 (AmbientCG) no navegador sem bloquear e mantendo fallback seguro em Node. */
function applyPhotoOverlay(url: string, onImg: (img: HTMLImageElement) => void) {
  if (typeof Image === 'undefined') return;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => onImg(img);
  img.src = url;
}

const acgCache = new Map<string, THREE.Texture>();
/** Carrega textura PBR de alta resolução (`/textures/<rel>.jpg` ou `.png`/`.webp`) com filtro anisotrópico 16x e fallback Node seguro. */
export function pbrTex(rel: string, srgb = true, repeat = true): THREE.Texture {
  const key = `p:${rel}:${srgb ? 1 : 0}:${repeat ? 1 : 0}`;
  const hit = acgCache.get(key);
  if (hit) return hit;
  if (typeof Image === 'undefined') {
    const px = rel.includes('_nor') || rel.includes('_nrm') ? [128, 128, 255, 255] : [180, 180, 180, 255];
    const dt = new THREE.DataTexture(new Uint8Array(px), 1, 1);
    dt.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    dt.wrapS = dt.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    dt.needsUpdate = true;
    acgCache.set(key, dt);
    return dt;
  }
  const tl = new THREE.TextureLoader();
  const url = /\.(png|jpe?g|webp)$/i.test(rel) ? `/textures/${rel}` : `/textures/${rel}.jpg`;
  const tx = tl.load(url, (t) => {
    t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = ANISO;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
  });
  tx.wrapS = tx.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tx.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tx.anisotropy = ANISO;
  tx.generateMipmaps = true;
  tx.minFilter = THREE.LinearMipmapLinearFilter;
  tx.magFilter = THREE.LinearFilter;
  acgCache.set(key, tx);
  return tx;
}
/** Retorna Textura PBR real da coleção AmbientCG (`/textures/acg/<name>.jpg`) com fallback DataTexture em Node. */
export function acgTex(name: string, srgb = true, repeat = true): THREE.Texture {
  return pbrTex(`acg/${name}`, srgb, repeat);
}

// ---- ruído periódico ----
function tn(x: number, y: number, p: number, s: number) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = rnd2(ix % p, iy % p, s), b = rnd2((ix + 1) % p, iy % p, s);
  const c = rnd2(ix % p, (iy + 1) % p, s), d = rnd2((ix + 1) % p, (iy + 1) % p, s);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function tfbm(u: number, v: number, p0: number, oct: number, s: number) {
  let a = 0.5, sum = 0, p = p0, norm = 0;
  for (let i = 0; i < oct; i++) { sum += a * tn(u * p, v * p, p, s + i * 3); norm += a; a *= 0.5; p *= 2; }
  return sum / norm;
}
function cellular(u: number, v: number, p: number, s: number): [number, number] {
  const x = u * p, y = v * p;
  const ix = Math.floor(x), iy = Math.floor(y);
  let f1 = 9, f2 = 9;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = ix + i, cy = iy + j;
    const wx = ((cx % p) + p) % p, wy = ((cy % p) + p) % p;
    const px = cx + rnd2(wx, wy, s), py = cy + rnd2(wx, wy, s + 99);
    const d = Math.hypot(px - x, py - y);
    if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
  }
  return [f1, f2];
}

/** Textura de detalhe de terreno: R areia, G terra rachada, B grama, A rocha. */
export function terrainDetailTexture() {
  const N = 512;
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N;
    // areia: grãos orgânicos soprados pelo vento (zero ondulações senoidais periódicas / ilusão de ótica!)
    const w = tfbm(u, v, 4, 3, 1);
    const sandPatch = tfbm(u + 0.14 * w, v - 0.11 * w, 8, 3, 2);
    const sand = 0.48 + 0.18 * (sandPatch - 0.5) + 0.24 * (tfbm(u, v, 36, 3, 5) - 0.5) + 0.14 * (tn(u * 256, v * 256, 256, 9) - 0.5);
    // terra rachada
    const [f1, f2] = cellular(u + 0.03 * (w - 0.5), v, 9, 12);
    const edge = f2 - f1;
    const crack = edge < 0.07 ? 0.25 + edge * 3 : 0.62 + (f1 * 0.2);
    const earth = crack * (0.8 + 0.35 * (tfbm(u, v, 16, 4, 14) - 0.5)) + 0.1 * (tn(u * 256, v * 256, 256, 15) - 0.5);
    // grama
    const grass = 0.34 + 0.5 * tfbm(u, v, 48, 3, 20) + 0.22 * (tn(u * 256, v * 256, 256, 21) - 0.5) + 0.15 * (tfbm(u, v, 6, 2, 22) - 0.5);
    // rocha
    let r = 1 - Math.abs(tfbm(u, v, 8, 1, 30) - 0.5) * 3.2;
    r = Math.max(0, r);
    const [c1, c2] = cellular(u, v, 6, 31);
    const rock = 0.3 + 0.35 * r * r + 0.25 * (tfbm(u, v, 32, 4, 33)) + (c2 - c1 < 0.06 ? -0.12 : 0.0);
    const i = (y * N + x) * 4;
    data[i] = Math.max(0, Math.min(255, sand * 255));
    data[i + 1] = Math.max(0, Math.min(255, earth * 255));
    data[i + 2] = Math.max(0, Math.min(255, grass * 255));
    data[i + 3] = Math.max(0, Math.min(255, rock * 255));
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = ANISO;
  t.needsUpdate = true;
  return t;
}

// ---- Estradas ----
export interface RoadTexSpec { width: number; base: [number, number, number]; lanes: number[]; kind: 'interstate' | 'highway' | 'rural' | 'dirt' }
export const ROAD_TILE_LEN = 36.6;

export function roadTextures(kind: 'interstate' | 'highway' | 'rural' | 'dirt') {
  const widths = { interstate: 26, highway: 12.8, rural: 9.6, dirt: 7.2 };
  const W = widths[kind];
  const pxm = kind === 'interstate' ? 38 : 56;
  const w = Math.round(W * pxm), h = 1536;
  const c = cv(w, h);
  const ctx = c.getContext('2d')!;
  const rnd = mulberry(kind.length * 977 + 5);
  const base = { interstate: [62, 62, 64], highway: [82, 79, 76], rural: [92, 86, 78], dirt: [124, 98, 70] }[kind];
  const X = (m: number) => (m + W / 2) * pxm; // metros -> px
  const ppy = h / ROAD_TILE_LEN;
  // base com grão e manchas
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const u = x / w, v = y / h;
    const blot = (tfbm(u, v, 6, 4, 3) - 0.5) * 26 + (tfbm(u, v, 40, 2, 7) - 0.5) * 16;
    let g = (rnd() - 0.5) * (kind === 'dirt' ? 50 : 34) + blot;
    if (rnd() < 0.015) g += 28; // pedrisco
    img.data[i] = base[0] + g; img.data[i + 1] = base[1] + g * 0.95; img.data[i + 2] = base[2] + g * 0.9; img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const lanesCenters: number[] = kind === 'interstate' ? [-9, -5.4, -1.8, 1.8, 5.4, 9] : kind === 'highway' ? [-1.75 - 0.1, 1.75 + 0.1] : kind === 'rural' ? [-2.2, 2.2] : [];
  if (kind !== 'dirt') {
    // remendos
    for (let i = 0; i < 12; i++) {
      const pw = (1 + rnd() * 3) * pxm, ph = (1 + rnd() * 5) * ppy;
      ctx.fillStyle = `rgba(${rnd() < 0.5 ? '20,20,22' : '110,108,104'},${0.12 + rnd() * 0.12})`;
      ctx.fillRect(X(-W / 2 + rnd() * W * 0.8), rnd() * h, pw, ph);
    }
    // trilhas de pneus e óleo
    for (const lc of lanesCenters) {
      for (const off of [-0.85, 0.85]) {
        const gx = ctx.createLinearGradient(X(lc + off - 0.45), 0, X(lc + off + 0.45), 0);
        gx.addColorStop(0, 'rgba(0,0,0,0)'); gx.addColorStop(0.5, 'rgba(10,10,12,0.17)'); gx.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = gx;
        ctx.fillRect(X(lc + off - 0.45), 0, 0.9 * pxm, h);
      }
      for (let i = 0; i < 40; i++) {
        ctx.fillStyle = `rgba(8,8,8,${0.04 + rnd() * 0.06})`;
        ctx.beginPath(); ctx.ellipse(X(lc + (rnd() - 0.5) * 0.5), rnd() * h, (0.12 + rnd() * 0.2) * pxm, (0.4 + rnd() * 1.4) * ppy, 0, 0, 7); ctx.fill();
      }
    }
    // rachaduras
    ctx.lineCap = 'round';
    for (let i = 0; i < 70; i++) {
      let x = rnd() * w, y = rnd() * h;
      const longi = rnd() < 0.6;
      ctx.strokeStyle = `rgba(10,10,10,${0.35 + rnd() * 0.4})`;
      ctx.lineWidth = 0.7 + rnd() * 1.1;
      ctx.beginPath(); ctx.moveTo(x, y);
      const len = 6 + Math.floor(rnd() * 14);
      for (let k = 0; k < len; k++) {
        x += (longi ? (rnd() - 0.5) * 6 : 7 + rnd() * 8); y += longi ? 9 + rnd() * 10 : (rnd() - 0.5) * 7;
        ctx.lineTo(x, y);
        if (rnd() < 0.12) { ctx.moveTo(x, y); ctx.lineTo(x + (rnd() - 0.5) * 20, y + (rnd() - 0.5) * 20); ctx.moveTo(x, y); }
      }
      ctx.stroke();
    }
    // selagem de trincas (tar snakes)
    ctx.strokeStyle = 'rgba(5,5,6,0.65)'; ctx.lineWidth = 2.4;
    for (let i = 0; i < 10; i++) {
      let x = X(-W / 2 + rnd() * W), y = rnd() * h;
      ctx.beginPath(); ctx.moveTo(x, y);
      for (let k = 0; k < 8; k++) { x += (rnd() - 0.5) * 22; y += 16 + rnd() * 14; ctx.lineTo(x, y); }
      ctx.stroke();
    }
    // marcações
    const mk = cv(w, h);
    const m = mk.getContext('2d')!;
    const yellow = '#d9a514', white = '#dcdcd6';
    const line = (xm: number, wm: number, color: string, dash: boolean) => {
      m.fillStyle = color;
      if (!dash) m.fillRect(X(xm - wm / 2), 0, wm * pxm, h);
      else for (let k = 0; k < 3; k++) m.fillRect(X(xm - wm / 2), h - (k * 12.2 + 3.05) * ppy - 0, wm * pxm, 3.05 * ppy);
    };
    if (kind === 'interstate') {
      line(-0.2, 0.15, yellow, false); line(0.2, 0.15, yellow, false);
      line(-3.6, 0.15, white, true); line(-7.2, 0.15, white, true); line(3.6, 0.15, white, true); line(7.2, 0.15, white, true);
      line(-10.9, 0.2, white, false); line(10.9, 0.2, white, false);
    } else if (kind === 'highway') {
      line(-0.17, 0.12, yellow, false); line(0.17, 0.12, yellow, false);
      line(-3.55, 0.15, white, false); line(3.55, 0.15, white, false);
    } else {
      line(0, 0.12, yellow, true);
      line(-3.9, 0.12, white, false); line(3.9, 0.12, white, false);
    }
    // desgaste da tinta
    const md = m.getImageData(0, 0, w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4 + 3;
      if (md.data[i] === 0) continue;
      const u = x / w, v = y / h;
      const wear = tfbm(u, v, 24, 3, 40);
      let a = 0.82 - Math.max(0, wear - 0.5) * 1.6 - rnd() * 0.35;
      if (rnd() < 0.05) a -= 0.4;
      md.data[i] = Math.max(0, Math.min(255, a * 255));
    }
    m.putImageData(md, 0, 0);
    ctx.drawImage(mk, 0, 0);
    // areia/poeira acumulada nas bordas
    for (const side of [-1, 1]) {
      const g = ctx.createLinearGradient(X(side * W / 2), 0, X(side * (W / 2 - 0.9)), 0);
      g.addColorStop(0, 'rgba(160,140,105,0.55)'); g.addColorStop(1, 'rgba(160,140,105,0)');
      ctx.fillStyle = g;
      ctx.fillRect(side < 0 ? 0 : X(W / 2 - 0.9), 0, 0.9 * pxm, h);
    }
  } else {
    // terra batida: sulcos, cascalho e bordas macias
    for (const off of [-1.45, 1.45]) {
      const g = ctx.createLinearGradient(X(off - 0.6), 0, X(off + 0.6), 0);
      g.addColorStop(0, 'rgba(40,25,15,0)'); g.addColorStop(0.5, 'rgba(40,25,15,0.5)'); g.addColorStop(1, 'rgba(40,25,15,0)');
      ctx.fillStyle = g; ctx.fillRect(X(off - 0.6), 0, 1.2 * pxm, h);
    }
    for (let i = 0; i < 2600; i++) {
      const s = 1 + rnd() * 2.6;
      const l = 90 + rnd() * 90;
      ctx.fillStyle = `rgba(${l},${l * 0.88},${l * 0.7},${0.5 + rnd() * 0.4})`;
      ctx.beginPath(); ctx.ellipse(rnd() * w, rnd() * h, s, s * 0.8, rnd() * 3, 0, 7); ctx.fill();
    }
    // faixa central de mato seco
    const g2 = ctx.createLinearGradient(X(-0.7), 0, X(0.7), 0);
    g2.addColorStop(0, 'rgba(130,120,70,0)'); g2.addColorStop(0.5, 'rgba(130,120,70,0.35)'); g2.addColorStop(1, 'rgba(130,120,70,0)');
    ctx.fillStyle = g2; ctx.fillRect(X(-0.7), 0, 1.4 * pxm, h);
    // bordas transparentes
    ctx.globalCompositeOperation = 'destination-in';
    const ga = ctx.createLinearGradient(0, 0, w, 0);
    ga.addColorStop(0, 'rgba(0,0,0,0)'); ga.addColorStop(0.14, 'rgba(0,0,0,1)'); ga.addColorStop(0.86, 'rgba(0,0,0,1)'); ga.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = ga; ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'source-over';
  }
  // mapa de dados: R = relevo (luma), G = rugosidade
  const src = ctx.getImageData(0, 0, w, h);
  const dc = cv(w, h);
  const dctx = dc.getContext('2d')!;
  const dimg = dctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const lum = src.data[i * 4] * 0.3 + src.data[i * 4 + 1] * 0.5 + src.data[i * 4 + 2] * 0.2;
    dimg.data[i * 4] = lum;
    dimg.data[i * 4 + 1] = Math.max(110, Math.min(255, 245 - (lum - 60) * 0.25));
    dimg.data[i * 4 + 2] = 0; dimg.data[i * 4 + 3] = 255;
  }
  dctx.putImageData(dimg, 0, 0);
  const map = tex(c), data = tex(dc, false);
  map.wrapS = THREE.ClampToEdgeWrapping; data.wrapS = THREE.ClampToEdgeWrapping;
  if (kind !== 'dirt') {
    const savedMarks = cv(w, h);
    savedMarks.getContext('2d')!.drawImage(c, 0, 0);
    applyPhotoOverlay('/textures/acg/asphalt_col.jpg', (img) => {
      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(savedMarks, 0, 0);
      ctx.globalCompositeOperation = 'overlay';
      ctx.globalAlpha = 0.44;
      for (let ty = 0; ty < h; ty += 512) {
        for (let tx = 0; tx < w; tx += 512) {
          ctx.drawImage(img, tx, ty, 512, 512);
        }
      }
      ctx.restore();
      map.needsUpdate = true;
    });
  } else {
    applyPhotoOverlay('/textures/acg/dirt_col.jpg', (img) => {
      ctx.save();
      ctx.globalCompositeOperation = 'source-atop';
      ctx.globalAlpha = 0.48;
      for (let ty = 0; ty < h; ty += 512) {
        for (let tx = 0; tx < w; tx += 512) {
          ctx.drawImage(img, tx, ty, 512, 512);
        }
      }
      ctx.restore();
      map.needsUpdate = true;
    });
  }
  return { map, data, width: W, hasAlpha: kind === 'dirt' };
}

// ---- Texturas de construções ----
function fillNoise(ctx: CanvasRenderingContext2D, w: number, h: number, base: [number, number, number], amp: number, seed: number, per = 8) {
  const img = ctx.createImageData(w, h);
  const r = mulberry(seed);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const g = (r() - 0.5) * amp + (tfbm(x / w, y / h, per, 3, seed) - 0.5) * amp * 1.6;
    img.data[i] = base[0] + g; img.data[i + 1] = base[1] + g; img.data[i + 2] = base[2] + g; img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

export function buildingTextures() {
  const out: Record<string, THREE.Texture> = {};
  const clamp255 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

  // 1. Tijolo aparente arquitetônico com argamassa rebaixada (tile 2m x 2m)
  {
    const c = cv(512, 512), x = c.getContext('2d')!;
    fillNoise(x, 512, 512, [172, 166, 156], 18, 10, 12);
    const r = mulberry(11);
    const bh = 16, bw = 48;
    for (let row = 0; row < 512 / bh; row++) {
      const off = (row % 2) * (bw / 2);
      for (let col = -1; col < 512 / bw + 1; col++) {
        const t = r();
        const base = t < 0.52 ? [154, 72, 54] : t < 0.80 ? [132, 60, 45] : t < 0.93 ? [174, 98, 72] : [112, 54, 44];
        const k = (r() - 0.5) * 26;
        const bx = col * bw + off + 2, by = row * bh + 2, w = bw - 3, h = bh - 3;
        x.fillStyle = `rgb(${clamp255(base[0] + k)},${clamp255(base[1] + k * 0.65)},${clamp255(base[2] + k * 0.55)})`;
        x.fillRect(bx, by, w, h);
        x.fillStyle = 'rgba(0,0,0,0.24)'; x.fillRect(bx, by, w, 2);
        x.fillStyle = 'rgba(255,235,215,0.12)'; x.fillRect(bx, by + h - 2, w, 1.5);
      }
    }
    out.brick = tex(c);
  }

  // 2. Concreto arquitetônico aparente pré-moldado + mapa de relevo (tile 4m x 4m)
  {
    const c = cv(512, 512), x = c.getContext('2d')!;
    const bc = cv(512, 512), bx = bc.getContext('2d')!;
    fillNoise(x, 512, 512, [164, 161, 155], 24, 21, 7);
    fillNoise(bx, 512, 512, [132, 132, 132], 34, 21, 9);
    const r = mulberry(22);
    for (let py = 0; py < 512; py += 128) {
      x.fillStyle = 'rgba(35,34,32,0.42)'; x.fillRect(0, py, 512, 2);
      x.fillStyle = 'rgba(255,255,250,0.18)'; x.fillRect(0, py + 2, 512, 1.5);
      bx.fillStyle = '#383838'; bx.fillRect(0, py, 512, 3);
      for (let px = 0; px < 512; px += 256) {
        const shade = (r() - 0.5) * 14;
        x.fillStyle = shade > 0 ? `rgba(255,255,250,${shade / 255})` : `rgba(20,20,22,${-shade / 255})`;
        x.fillRect(px + 2, py + 2, 252, 124);
        x.fillStyle = 'rgba(35,34,32,0.38)'; x.fillRect(px, py, 2, 128);
        bx.fillStyle = '#404040'; bx.fillRect(px, py, 3, 128);
        for (const [tx, ty] of [[28, 28], [228, 28], [28, 100], [228, 100]]) {
          x.fillStyle = 'rgba(32,32,34,0.55)';
          x.beginPath(); x.arc(px + tx, py + ty, 3.2, 0, Math.PI * 2); x.fill();
          bx.fillStyle = '#202020';
          bx.beginPath(); bx.arc(px + tx, py + ty, 3.5, 0, Math.PI * 2); bx.fill();
        }
      }
    }
    for (let i = 0; i < 28; i++) {
      x.fillStyle = `rgba(58,54,46,${0.03 + r() * 0.05})`;
      x.fillRect(r() * 512, 0, 4 + r() * 18, 512);
    }
    out.concrete = tex(c);
    applyPhotoOverlay('/textures/acg/concrete_col.jpg', (img) => {
      x.drawImage(img, 0, 0, 512, 512);
      out.concrete.needsUpdate = true;
    });
    out.concreteBump = tex(bc, false);
  }

  // 3. Pedra calcária texana (Limestone Ashlar — fundações, pórticos, pilares e casas de rancho, tile 2.5m)
  {
    const c = cv(512, 512), x = c.getContext('2d')!;
    fillNoise(x, 512, 512, [168, 158, 142], 22, 27, 10);
    const r = mulberry(28);
    let y = 0, row = 0;
    while (y < 512) {
      const rh = row % 3 === 0 ? 44 : row % 3 === 1 ? 32 : 38;
      let xx = -((row * 37) % 72);
      while (xx < 512) {
        const rw = 58 + Math.floor(r() * 56);
        const k = (r() - 0.5) * 32;
        const warm = r() * 12;
        x.fillStyle = `rgb(${clamp255(196 + k + warm)},${clamp255(182 + k + warm * 0.6)},${clamp255(158 + k)})`;
        x.fillRect(xx + 2, y + 2, rw - 4, rh - 4);
        x.fillStyle = 'rgba(40,34,28,0.34)'; x.fillRect(xx + 2, y + 2, rw - 4, 2.5);
        x.fillStyle = 'rgba(255,250,240,0.22)'; x.fillRect(xx + 2, y + rh - 4, rw - 4, 2);
        xx += rw;
      }
      y += rh; row++;
    }
    out.stone = tex(c);
  }

  // 4. Estuque artesanal de Adobe / Santa Fe (casas do deserto, tile 3m)
  {
    const c = cv(512, 512), x = c.getContext('2d')!;
    fillNoise(x, 512, 512, [214, 196, 174], 26, 33, 6);
    const r = mulberry(34);
    for (let i = 0; i < 220; i++) {
      const gx = r() * 512, gy = r() * 512, rad = 14 + r() * 34;
      x.strokeStyle = r() < 0.5 ? 'rgba(255,245,230,0.09)' : 'rgba(95,70,48,0.08)';
      x.lineWidth = 3 + r() * 4;
      x.beginPath(); x.arc(gx, gy, rad, r() * 3, r() * 3 + 1.8); x.stroke();
    }
    out.stucco = tex(c);
  }

  // 5. Madeira rústica / toras de cedro (cabanas de floresta e montanha, tile 2m)
  {
    const c = cv(512, 512), x = c.getContext('2d')!;
    const r = mulberry(39);
    const ph = 32;
    for (let row = 0; row < 512 / ph; row++) {
      const py = row * ph;
      const tone = (r() - 0.5) * 22;
      const g = x.createLinearGradient(0, py, 0, py + ph);
      g.addColorStop(0, `rgb(${clamp255(126 + tone)},${clamp255(84 + tone * 0.7)},${clamp255(52 + tone * 0.5)})`);
      g.addColorStop(0.45, `rgb(${clamp255(162 + tone)},${clamp255(112 + tone * 0.7)},${clamp255(70 + tone * 0.5)})`);
      g.addColorStop(0.88, `rgb(${clamp255(116 + tone)},${clamp255(76 + tone * 0.7)},${clamp255(46 + tone * 0.5)})`);
      g.addColorStop(1, '#362214');
      x.fillStyle = g; x.fillRect(0, py, 512, ph);
      for (let s = 0; s < 12; s++) {
        x.fillStyle = `rgba(45,25,12,${0.06 + r() * 0.08})`;
        x.fillRect(0, py + r() * (ph - 4), 512, 1.2);
      }
    }
    out.wood = tex(c);
  }

  // 6. Fachada Cortina de Vidro Azul-Petróleo / Prata para Arranha-Céus (tile 12m x 7.2m)
  {
    const W = 512, H = 512;
    const c = cv(W, H), x = c.getContext('2d')!, e = cv(W, H), ex = e.getContext('2d')!;
    x.fillStyle = '#48525c'; x.fillRect(0, 0, W, H);
    ex.fillStyle = '#000'; ex.fillRect(0, 0, W, H);
    const r = mulberry(31);
    const cols = 4, rows = 2;
    const ww = W / cols, wh = H / rows;
    for (let j = 0; j < rows; j++) {
      const py = j * wh;
      const spG = x.createLinearGradient(0, py, 0, py + 42);
      spG.addColorStop(0, '#2b333c'); spG.addColorStop(0.5, '#596572'); spG.addColorStop(1, '#232a32');
      x.fillStyle = spG; x.fillRect(0, py, W, 42);
      x.fillStyle = '#8d99a6'; x.fillRect(0, py + 40, W, 3);
      for (let i = 0; i < cols; i++) {
        const px = i * ww + 5, gy = py + 45, pw = ww - 10, gh = wh - 50;
        const g = x.createLinearGradient(px, gy, px + pw * 0.4, gy + gh);
        g.addColorStop(0, '#7ea2b8'); g.addColorStop(0.38, '#385267'); g.addColorStop(0.75, '#1e3040'); g.addColorStop(1, '#14202b');
        x.fillStyle = g; x.fillRect(px, gy, pw, gh);
        const blindH = r() < 0.45 ? gh * (0.18 + r() * 0.45) : 0;
        if (blindH > 4) {
          x.fillStyle = 'rgba(205,212,218,0.34)';
          x.fillRect(px + 2, gy + 2, pw - 4, blindH);
          for (let by = gy + 4; by < gy + blindH; by += 5) {
            x.fillStyle = 'rgba(30,40,50,0.28)'; x.fillRect(px + 2, by, pw - 4, 1.5);
          }
        }
        x.fillStyle = 'rgba(225,242,255,0.14)';
        x.beginPath(); x.moveTo(px, gy + gh); x.lineTo(px + pw * 0.46, gy); x.lineTo(px + pw * 0.68, gy); x.lineTo(px + pw * 0.22, gy + gh); x.fill();
        x.strokeStyle = '#9aa6b2'; x.lineWidth = 2; x.strokeRect(px - 1, gy - 1, pw + 2, gh + 2);
        if (r() < 0.44) {
          const warm = r() < 0.68;
          const eg = ex.createLinearGradient(px, gy, px, gy + gh);
          eg.addColorStop(0, warm ? '#ffe0a6' : '#d6ebff');
          eg.addColorStop(0.6, warm ? '#d89b52' : '#8cb6de');
          eg.addColorStop(1, warm ? '#5c3d1c' : '#35506b');
          ex.fillStyle = eg; ex.fillRect(px + 2, gy + 2, pw - 4, gh - 4);
        }
      }
    }
    out.glass = tex(c); out.glassEm = tex(e);
  }

  // 7. Fachada Cortina Bronze Escuro / Grafite Executivo (tile 12m x 7.2m)
  {
    const W = 512, H = 512;
    const c = cv(W, H), x = c.getContext('2d')!, e = cv(W, H), ex = e.getContext('2d')!;
    x.fillStyle = '#242220'; x.fillRect(0, 0, W, H);
    ex.fillStyle = '#000'; ex.fillRect(0, 0, W, H);
    const r = mulberry(137);
    const cols = 6, rows = 2;
    const ww = W / cols, wh = H / rows;
    for (let j = 0; j < rows; j++) {
      const py = j * wh;
      x.fillStyle = '#1b1918'; x.fillRect(0, py, W, 38);
      x.fillStyle = '#8b7352'; x.fillRect(0, py + 16, W, 5);
      x.fillStyle = '#574a38'; x.fillRect(0, py + 36, W, 3);
      for (let i = 0; i < cols; i++) {
        const px = i * ww + 4, gy = py + 41, pw = ww - 8, gh = wh - 46;
        const g = x.createLinearGradient(px, gy, px + pw, gy + gh);
        g.addColorStop(0, '#6e685e'); g.addColorStop(0.45, '#343230'); g.addColorStop(1, '#171616');
        x.fillStyle = g; x.fillRect(px, gy, pw, gh);
        x.fillStyle = '#7b684c'; x.fillRect(px - 3, py, 3, wh);
        if (r() < 0.38) {
          const eg = ex.createLinearGradient(px, gy, px, gy + gh);
          eg.addColorStop(0, '#ffd796'); eg.addColorStop(1, '#6e451b');
          ex.fillStyle = eg; ex.fillRect(px + 2, gy + 4, pw - 4, gh - 8);
        }
      }
    }
    out.glassDark = tex(c); out.glassDarkEm = tex(e);
  }

  // 8. Edifício Comercial em Concreto Pré-Moldado e Calcário com Janelas Rebaixadas (tile 12m x 7.2m)
  {
    const W = 512, H = 384;
    const c = cv(W, H), x = c.getContext('2d')!, e = cv(W, H), ex = e.getContext('2d')!;
    fillNoise(x, W, H, [202, 194, 178], 18, 41, 8);
    ex.fillStyle = '#000'; ex.fillRect(0, 0, W, H);
    const r = mulberry(42);
    const ww = W / 4, wh = H / 2;
    for (let j = 0; j < 2; j++) {
      const py = j * wh;
      x.fillStyle = 'rgba(70,64,56,0.38)'; x.fillRect(0, py, W, 5);
      x.fillStyle = 'rgba(255,252,244,0.45)'; x.fillRect(0, py + 5, W, 4);
      for (let i = 0; i < 4; i++) {
        x.fillStyle = 'rgba(0,0,0,0.10)'; x.fillRect(i * ww, py, 6, wh);
        x.fillStyle = 'rgba(255,255,250,0.16)'; x.fillRect(i * ww + 6, py, 4, wh);
        const px = i * ww + 18, gy = py + 22, pw = ww - 36, gh = wh - 46;
        x.fillStyle = '#383430'; x.fillRect(px - 5, gy - 5, pw + 10, gh + 10);
        const g = x.createLinearGradient(px, gy, px, gy + gh);
        g.addColorStop(0, '#6c8799'); g.addColorStop(0.55, '#334654'); g.addColorStop(1, '#1d2830');
        x.fillStyle = g; x.fillRect(px, gy, pw, gh);
        x.fillStyle = '#c8c2b6';
        x.fillRect(px + pw * 0.5 - 1.5, gy, 3, gh);
        x.fillRect(px, gy + gh * 0.36, pw, 2.5);
        x.fillStyle = '#dfd8ca'; x.fillRect(px - 8, gy + gh + 3, pw + 16, 7);
        x.fillStyle = 'rgba(0,0,0,0.28)'; x.fillRect(px - 7, gy + gh + 10, pw + 14, 4);
        if (r() < 0.38) {
          ex.fillStyle = r() < 0.78 ? '#ffd28e' : '#dcecff';
          ex.fillRect(px + 2, gy + 2, pw - 4, gh - 4);
        }
      }
    }
    out.office = tex(c); out.officeEm = tex(e);
  }

  // 9. Fachada Residencial Urbana / Hotel em Tijolo, Pedra e Sacadas (tile 12m x 7.2m)
  {
    const W = 512, H = 384;
    const c = cv(W, H), x = c.getContext('2d')!, e = cv(W, H), ex = e.getContext('2d')!;
    fillNoise(x, W, H, [172, 114, 92], 24, 145, 10);
    for (let y = 0; y < H; y += 8) { x.fillStyle = 'rgba(55,35,28,0.18)'; x.fillRect(0, y, W, 1.5); }
    ex.fillStyle = '#000'; ex.fillRect(0, 0, W, H);
    const r = mulberry(146);
    const ww = W / 4, wh = H / 2;
    for (let j = 0; j < 2; j++) {
      const py = j * wh;
      x.fillStyle = '#d8cfc0'; x.fillRect(0, py, W, 12);
      x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(0, py + 12, W, 4);
      for (let i = 0; i < 4; i++) {
        const px = i * ww + 22, gy = py + 26, pw = ww - 44, gh = wh - 42;
        x.fillStyle = '#e4dcd0'; x.fillRect(px - 6, gy - 9, pw + 12, 8);
        x.fillStyle = '#242b33'; x.fillRect(px - 3, gy - 2, pw + 6, gh + 4);
        const g = x.createLinearGradient(px, gy, px, gy + gh);
        g.addColorStop(0, '#5a7284'); g.addColorStop(1, '#212c36');
        x.fillStyle = g; x.fillRect(px, gy, pw, gh);
        x.strokeStyle = '#ece8df'; x.lineWidth = 2.5; x.strokeRect(px + 1, gy + 1, pw - 2, gh - 2);
        x.fillStyle = '#ece8df'; x.fillRect(px + pw / 2 - 1.2, gy, 2.4, gh);
        x.fillStyle = '#1b1d20'; x.fillRect(px - 4, gy + gh * 0.66, pw + 8, 3);
        for (let bx = px; bx <= px + pw; bx += 8) x.fillRect(bx, gy + gh * 0.66, 2, gh * 0.34);
        if (r() < 0.46) {
          ex.fillStyle = r() < 0.85 ? '#ffca7a' : '#ffe9b8';
          ex.fillRect(px + 3, gy + 3, pw - 6, gh - 6);
        }
      }
    }
    out.apt = tex(c); out.aptEm = tex(e);
  }

  // 10. Vitrine Térrea de Lojas / Lobby Comercial Iluminado (tile 8m x 4m)
  {
    const W = 512, H = 256;
    const c = cv(W, H), x = c.getContext('2d')!, e = cv(W, H), ex = e.getContext('2d')!;
    x.fillStyle = '#25282c'; x.fillRect(0, 0, W, H);
    ex.fillStyle = '#000'; ex.fillRect(0, 0, W, H);
    x.fillStyle = '#383a3e'; x.fillRect(0, H - 28, W, 28);
    const bays = [12, 186, 330];
    const widths = [162, 132, 170];
    for (let b = 0; b < 3; b++) {
      const bx = bays[b], bw = widths[b], by = 22, bh = b === 1 ? H - 26 : H - 54;
      const g = x.createLinearGradient(bx, by, bx, by + bh);
      g.addColorStop(0, '#6a8394'); g.addColorStop(0.5, '#3d4c56'); g.addColorStop(1, '#2b241d');
      x.fillStyle = g; x.fillRect(bx, by, bw, bh);
      x.fillStyle = 'rgba(255,214,156,0.25)'; x.fillRect(bx + 8, by + bh * 0.35, bw - 16, bh * 0.55);
      x.strokeStyle = '#9aa2aa'; x.lineWidth = 3; x.strokeRect(bx, by, bw, bh);
      x.fillStyle = '#8e969e'; x.fillRect(bx, by + 44, bw, 3);
      if (b === 1) {
        x.fillRect(bx + bw / 2 - 2, by + 44, 4, bh - 44);
        x.fillStyle = '#d8dde2';
        x.fillRect(bx + bw / 2 - 10, by + 115, 3, 28);
        x.fillRect(bx + bw / 2 + 7, by + 115, 3, 28);
      }
      const eg = ex.createLinearGradient(bx, by + 46, bx, by + bh);
      eg.addColorStop(0, '#ffe3ad'); eg.addColorStop(1, '#8c5d2b');
      ex.fillStyle = eg; ex.fillRect(bx + 4, by + 48, bw - 8, bh - 52);
    }
    out.shopFront = tex(c); out.shopFrontEm = tex(e);
  }

  // 11. Revestimento horizontal Siding / Clapboard para casas (tile 2m)
  {
    const c = cv(512, 512), x = c.getContext('2d')!;
    const r = mulberry(49);
    for (let y = 0; y < 512; y += 24) {
      const g = x.createLinearGradient(0, y, 0, y + 24);
      g.addColorStop(0, '#f2f1ee'); g.addColorStop(0.82, '#e2e0dc'); g.addColorStop(1, '#b6b3ad');
      x.fillStyle = g; x.fillRect(0, y, 512, 24);
      x.fillStyle = 'rgba(0,0,0,0.22)'; x.fillRect(0, y + 21, 512, 3);
      x.fillStyle = 'rgba(255,255,255,0.40)'; x.fillRect(0, y, 512, 2);
    }
    for (let i = 0; i < 4000; i++) { x.fillStyle = `rgba(0,0,0,${r() * 0.04})`; x.fillRect(r() * 512, r() * 512, 4, 1); }
    out.siding = tex(c);
  }

  // 12. Telhas asfálticas dimensionais (shingle) + Telhas coloniais de barro (terracotta)
  {
    const c = cv(512, 512), x = c.getContext('2d')!;
    fillNoise(x, 512, 512, [96, 90, 86], 24, 51, 10);
    const r = mulberry(52);
    for (let row = 0; row < 32; row++) {
      for (let col = 0; col < 16; col++) {
        const off = (row % 2) * 16;
        const k = (r() - 0.5) * 28;
        x.fillStyle = `rgba(${clamp255(104 + k)},${clamp255(96 + k)},${clamp255(92 + k)},0.72)`;
        x.fillRect(col * 32 + off, row * 16, 30, 14);
      }
      x.fillStyle = 'rgba(0,0,0,0.38)'; x.fillRect(0, row * 16 + 14, 512, 2);
    }
    out.shingle = tex(c);

    const tc = cv(512, 512), tx = tc.getContext('2d')!;
    const r2 = mulberry(58);
    for (let col = 0; col < 16; col++) {
      const px = col * 32;
      const g = tx.createLinearGradient(px, 0, px + 32, 0);
      g.addColorStop(0, '#7c3822'); g.addColorStop(0.45, '#c86642'); g.addColorStop(0.85, '#96452b'); g.addColorStop(1, '#582415');
      tx.fillStyle = g; tx.fillRect(px, 0, 32, 512);
    }
    for (let row = 0; row < 16; row++) {
      tx.fillStyle = 'rgba(35,12,6,0.34)'; tx.fillRect(0, row * 32 + 28, 512, 4);
      for (let col = 0; col < 16; col++) {
        const v = (r2() - 0.5) * 26;
        tx.fillStyle = v > 0 ? `rgba(255,190,140,${v / 255})` : `rgba(40,15,8,${-v / 255})`;
        tx.fillRect(col * 32 + 2, row * 32, 28, 28);
      }
    }
    out.terracotta = tex(tc);
  }

  // 13. Chapa metálica trapezoidal (galpões, telhados industriais e silos, tile 3m)
  {
    const c = cv(512, 512), x = c.getContext('2d')!;
    for (let i = 0; i < 32; i++) {
      const g = x.createLinearGradient(i * 16, 0, i * 16 + 16, 0);
      g.addColorStop(0, '#8d9499'); g.addColorStop(0.35, '#d6dce0'); g.addColorStop(0.65, '#c2c8cc'); g.addColorStop(1, '#7a8085');
      x.fillStyle = g; x.fillRect(i * 16, 0, 16, 512);
    }
    x.fillStyle = 'rgba(0,0,0,0.22)'; x.fillRect(0, 254, 512, 3);
    const r = mulberry(61);
    for (let i = 0; i < 26; i++) { x.fillStyle = `rgba(110,72,42,${0.04 + r() * 0.08})`; x.fillRect(r() * 512, r() * 512, 12 + r() * 24, 40 + r() * 180); }
    out.metal = tex(c);
  }

  // 14. Calçada de concreto escovado com juntas de dilatação (tile 3m)
  {
    const c = cv(512, 512), x = c.getContext('2d')!;
    fillNoise(x, 512, 512, [184, 180, 172], 18, 71, 8);
    x.strokeStyle = 'rgba(55,53,50,0.62)'; x.lineWidth = 3;
    x.strokeRect(1.5, 1.5, 509, 509);
    x.beginPath(); x.moveTo(256, 0); x.lineTo(256, 512); x.moveTo(0, 256); x.lineTo(512, 256); x.stroke();
    out.sidewalk = tex(c);
  }

  // 15. Pátio de asfalto com vagas demarcadas (tile 5.4m x 5.5m)
  {
    const c = cv(512, 512), x = c.getContext('2d')!;
    fillNoise(x, 512, 512, [58, 59, 62], 22, 81, 6);
    x.fillStyle = 'rgba(232,230,220,0.86)';
    x.fillRect(0, 24, 5, 464); x.fillRect(256 - 2, 24, 5, 464); x.fillRect(507, 24, 5, 464);
    const r = mulberry(82);
    for (let i = 0; i < 14; i++) { x.strokeStyle = `rgba(0,0,0,${0.28 + r() * 0.35})`; x.lineWidth = 1.5; x.beginPath(); let px = r() * 512, py = r() * 512; x.moveTo(px, py); for (let k = 0; k < 6; k++) { px += (r() - 0.5) * 32; py += (r() - 0.5) * 32; x.lineTo(px, py); } x.stroke(); }
    out.lot = tex(c);
  }

  // 16. Gramado urbano / jardins + Laje impermeabilizada de cobertura (flatRoof)
  {
    const c = cv(512, 512), x = c.getContext('2d')!;
    fillNoise(x, 512, 512, [82, 114, 54], 32, 91, 12);
    out.lawn = tex(c);
  }
  {
    const c = cv(512, 512), x = c.getContext('2d')!;
    fillNoise(x, 512, 512, [84, 82, 80], 22, 101, 8);
    x.strokeStyle = 'rgba(38,36,35,0.45)'; x.lineWidth = 2;
    for (let y = 64; y < 512; y += 64) { x.beginPath(); x.moveTo(0, y); x.lineTo(512, y); x.stroke(); }
    out.flatRoof = tex(c);
  }

  return out;
}

/**
 * Atlas botânico de alta definição (1024x1024 RGBA):
 *  - u in [0.00, 0.50]: folhagens recortadas em alfa (ramos de carvalho/mesquite, rosetas espinhosas de Joshua Tree, agulhas de pinheiro, palmas e arbustos)
 *  - u in [0.50, 0.78]: casca fibrosa e fendida realista (opaca)
 *  - u in [0.78, 1.00]: pele canelada de cacto Saguaro com aréolas (opaca)
 */
export function treeAtlas() {
  const W = 1024, H = 1024;
  const c = cv(W, H), x = c.getContext('2d')!;
  x.clearRect(0, 0, W, H);

  // 1. Metade direita (x = 512..1024): Casca de árvore realista + Pele de cacto Saguaro (100% opaco)
  {
    const bw = 512, bh = H;
    const bc = cv(bw, bh), bx = bc.getContext('2d')!;
    const img = bx.createImageData(bw, bh);
    for (let y = 0; y < bh; y++) for (let xx = 0; xx < bw; xx++) {
      const i = (y * bw + xx) * 4;
      if (xx < 290) {
        // Casca natural de árvore com estrias verticais suaves e zero ruído de pixel
        const u = xx / 290, v = y / bh;
        const warp = (tfbm(u * 2, v * 1, 2, 2, 15) - 0.5) * 0.045;
        const ridge = tfbm(u * 5 + warp, v * 1, 3, 3, 9);
        const fiber = tfbm(u * 8 + warp * 1.2, v * 2, 3, 2, 17);
        const groove = smoothstep01((ridge * 0.72 + fiber * 0.28 - 0.30) / 0.48);
        const subtle = (tfbm(u * 6, v * 2, 4, 2, 21) - 0.5) * 0.08;
        const L = Math.max(0.38, Math.min(0.94, 0.44 + 0.40 * groove + subtle));
        img.data[i] = 255 * L * 0.82;
        img.data[i + 1] = 255 * L * 0.69;
        img.data[i + 2] = 255 * L * 0.55;
      } else {
        // Epiderme realista de cacto do deserto: costelas marcadas, dobra horizontal seca, poeira cerosa nos sulcos e aréolas com espinhos
        const u = (xx - 290) / (bw - 290), v = y / bh;
        const ribPhase = u * Math.PI * 2 * 8;
        const rib = 0.5 + 0.5 * Math.cos(ribPhase);
        const crease = 1 - 0.14 * Math.pow(Math.max(0, Math.sin(v * Math.PI * 52 + tfbm(u * 4, v * 6, 4, 2, 13) * 3.2)), 4);
        const mottle = (tfbm(u * 6, v * 12, 14, 3, 31) - 0.5) * 0.20 + (tfbm(u * 14, v * 28, 22, 2, 43) - 0.5) * 0.10;
        const waxDust = smoothstep01((0.36 - rib) / 0.36) * (0.10 + 0.10 * tfbm(u * 5, v * 10, 8, 2, 51));
        const callous = smoothstep01((tfbm(u * 3, v * 5, 6, 3, 67) - 0.64) / 0.16) * 0.24;
        const grooveAO = 0.34 + 0.54 * Math.pow(rib, 0.72);
        const baseShade = grooveAO * crease + mottle;
        const arWave = Math.abs(((v * 48) % 1) - 0.5);
        const areoleCore = rib > 0.92 && arWave < 0.085 ? 1 - arWave / 0.085 : 0;
        const spine = rib > 0.89 && rib < 0.96 && arWave < 0.032 ? 0.16 : 0;
        const rC = baseShade * (0.56 + 0.18 * callous) + waxDust * 0.48 + areoleCore * 0.24 + spine;
        const gC = baseShade * (0.64 - 0.06 * callous) + waxDust * 0.50 + areoleCore * 0.20 + spine * 0.94;
        const bC = baseShade * (0.43 - 0.02 * callous) + waxDust * 0.44 + areoleCore * 0.14 + spine * 0.74;
        img.data[i] = Math.min(255, Math.max(0, 255 * rC));
        img.data[i + 1] = Math.min(255, Math.max(0, 255 * gC));
        img.data[i + 2] = Math.min(255, Math.max(0, 255 * bC));
      }
      img.data[i + 3] = 255;
    }
    bx.putImageData(img, 0, 0);
    x.drawImage(bc, 512, 0);
  }

  // 2. Quadrante Superior Esquerdo (x: 0..256, y: 0..512 -> UV u: 0..0.25, v: 0.5..1.0): Ramo folhoso realista (Carvalho / Mesquite / Árvores urbanas)
  {
    const r = mulberry(101);
    x.save();
    x.beginPath(); x.rect(0, 0, 256, 512); x.clip();
    // Galhos lenhosos finos ramificados
    const drawTwig = (x0: number, y0: number, x1: number, y1: number, w0: number) => {
      x.strokeStyle = '#3d2c1e'; x.lineWidth = w0; x.lineCap = 'round';
      x.beginPath(); x.moveTo(x0, y0); x.quadraticCurveTo((x0 + x1) * 0.5 + (r() - 0.5) * 18, (y0 + y1) * 0.5, x1, y1); x.stroke();
    };
    drawTwig(128, 500, 128, 120, 6.5);
    const subTwigs: [number, number, number, number][] = [
      [128, 410, 48, 285], [128, 395, 210, 270], [128, 305, 36, 165],
      [128, 290, 220, 155], [128, 200, 68, 72], [128, 195, 192, 68], [128, 140, 128, 34],
    ];
    for (const [ax, ay, bx, by] of subTwigs) drawTwig(ax, ay, bx, by, 3.4);
    // 210 folhas individuais com nervura central, variação de luz e sombreamento interno
    for (let pass = 0; pass < 2; pass++) {
      const count = pass === 0 ? 95 : 120;
      for (let i = 0; i < count; i++) {
        const br = subTwigs[Math.floor(r() * subTwigs.length)];
        const t = 0.15 + 0.85 * r();
        const lx = br[0] + (br[2] - br[0]) * t + (r() - 0.5) * (pass === 0 ? 52 : 44);
        const ly = br[1] + (br[3] - br[1]) * t + (r() - 0.5) * (pass === 0 ? 56 : 46);
        if (lx < 16 || lx > 240 || ly < 16 || ly > 492) continue;
        const ang = Math.atan2(br[3] - br[1], br[2] - br[0]) + (r() - 0.5) * 1.45;
        const len = (pass === 0 ? 22 : 19) + r() * 14;
        const wid = len * (0.42 + r() * 0.18);
        const sun = pass === 0 ? (0.44 + r() * 0.24) : (0.76 + r() * 0.34);
        const hueVar = r();
        const baseLeaf = hueVar < 0.35 ? [64, 102, 42] : hueVar < 0.72 ? [84, 118, 48] : [104, 124, 52];
        const gr = Math.round(baseLeaf[1] * sun + r() * 14);
        const rd = Math.round(baseLeaf[0] * sun + r() * 14);
        const bl = Math.round(baseLeaf[2] * sun + r() * 10);
        x.save();
        x.translate(lx, ly); x.rotate(ang);
        x.fillStyle = `rgb(${rd},${gr},${bl})`;
        x.beginPath();
        x.moveTo(-len * 0.5, 0);
        x.bezierCurveTo(-len * 0.18, -wid, len * 0.25, -wid * 0.85, len * 0.55, 0);
        x.bezierCurveTo(len * 0.25, wid * 0.85, -len * 0.18, wid, -len * 0.5, 0);
        x.fill();
        // Nervura central sutil
        x.strokeStyle = `rgba(${Math.min(255, rd + 34)},${Math.min(255, gr + 36)},${Math.min(255, bl + 20)},0.55)`;
        x.lineWidth = 1.0;
        x.beginPath(); x.moveTo(-len * 0.42, 0); x.lineTo(len * 0.44, 0); x.stroke();
        x.restore();
      }
    }
    x.restore();
  }

  // 3. Quadrante Superior Central (x: 256..512, y: 0..512 -> UV u: 0.25..0.50, v: 0.5..1.0): Roseta espinhosa realista de Joshua Tree (Yucca brevifolia)
  {
    const r = mulberry(202);
    x.save();
    x.beginPath(); x.rect(256, 0, 256, 512); x.clip();
    const cx = 384, cy = 278;
    // Saia inferior de folhas secas fibrosas curvadas para baixo (característica real da Joshua Tree)
    for (let i = 0; i < 55; i++) {
      const a = Math.PI * 0.12 + r() * Math.PI * 0.76;
      const len = 68 + r() * 58;
      const lx = cx + Math.cos(a) * len, ly = cy + 24 + Math.sin(a) * len * 1.25;
      const sh = 0.65 + r() * 0.45;
      x.strokeStyle = `rgb(${Math.round(126 * sh)},${Math.round(104 * sh)},${Math.round(74 * sh)})`;
      x.lineWidth = 3.2 + r() * 2.2;
      x.beginPath(); x.moveTo(cx + (r() - 0.5) * 20, cy + 12); x.lineTo(lx, ly); x.stroke();
    }
    // 135 lâminas pontiagudas rígidas irradiando da roseta (núcleo oliva escuro -> pontas verde-douradas iluminadas)
    for (let layer = 0; layer < 3; layer++) {
      const nSpikes = layer === 0 ? 52 : layer === 1 ? 48 : 38;
      for (let i = 0; i < nSpikes; i++) {
        const a = (i / nSpikes) * Math.PI * 2 + (r() - 0.5) * 0.18;
        const upBias = -Math.abs(Math.sin(a)) * 0.22;
        const len = (layer === 0 ? 112 : layer === 1 ? 92 : 64) * (0.76 + r() * 0.34);
        const bx = cx + Math.cos(a) * 10, by = cy + Math.sin(a) * 10;
        const tx = cx + Math.cos(a) * len, ty = cy + (Math.sin(a) + upBias) * len * 1.08;
        const px = -Math.sin(a), py = Math.cos(a);
        const wBase = (layer === 0 ? 5.2 : 4.2) * (0.85 + r() * 0.3);
        const g = x.createLinearGradient(bx, by, tx, ty);
        const lit = 0.72 + layer * 0.16 + r() * 0.20;
        g.addColorStop(0, `rgb(${Math.round(58 * lit)},${Math.round(74 * lit)},${Math.round(34 * lit)})`);
        g.addColorStop(0.65, `rgb(${Math.round(118 * lit)},${Math.round(142 * lit)},${Math.round(62 * lit)})`);
        g.addColorStop(1, `rgb(${Math.round(176 * lit)},${Math.round(182 * lit)},${Math.round(92 * lit)})`);
        x.fillStyle = g;
        x.beginPath();
        x.moveTo(bx + px * wBase, by + py * wBase);
        x.lineTo(tx, ty);
        x.lineTo(bx - px * wBase, by - py * wBase);
        x.closePath();
        x.fill();
      }
    }
    x.restore();
  }

  // 4. Quadrante Inferior Esquerdo (x: 0..256, y: 512..1024 -> UV u: 0..0.25, v: 0..0.5): Ramo de Pinheiro (y: 512..768) + Palma arqueada (y: 768..1024)
  {
    const r = mulberry(303);
    // 4a. Ramo de Pinheiro com centenas de agulhas finas (y: 512..768 -> UV v: 0.25..0.50)
    x.save();
    x.beginPath(); x.rect(0, 512, 256, 256); x.clip();
    x.strokeStyle = '#473323'; x.lineWidth = 5; x.lineCap = 'round';
    x.beginPath(); x.moveTo(128, 756); x.lineTo(128, 536); x.stroke();
    const pBranches = [[128, 720, 42, 640], [128, 715, 214, 635], [128, 655, 36, 575], [128, 650, 220, 572], [128, 595, 74, 532], [128, 595, 184, 532]];
    for (const [ax, ay, bx, by] of pBranches) {
      x.strokeStyle = '#473323'; x.lineWidth = 3;
      x.beginPath(); x.moveTo(ax, ay); x.lineTo(bx, by); x.stroke();
      for (let k = 0; k < 44; k++) {
        const t = k / 43;
        const nx = ax + (bx - ax) * t, ny = ay + (by - ay) * t;
        const dir = Math.atan2(by - ay, bx - ax) + (k % 2 ? 0.68 : -0.68) + (r() - 0.5) * 0.35;
        const nl = 22 + r() * 18;
        const sh = 0.56 + r() * 0.48;
        const toneP = r();
        const pr = toneP < 0.5 ? 46 : 62, pg = toneP < 0.5 ? 96 : 114, pb = toneP < 0.5 ? 44 : 48;
        x.strokeStyle = `rgb(${Math.round(pr * sh)},${Math.round(pg * sh)},${Math.round(pb * sh)})`;
        x.lineWidth = 1.6;
        x.beginPath(); x.moveTo(nx, ny); x.lineTo(nx + Math.cos(dir) * nl, ny + Math.sin(dir) * nl); x.stroke();
      }
    }
    x.restore();

    // 4b. Folha de Palmeira com folíolos recortados (y: 768..1024 -> UV v: 0.00..0.25)
    x.save();
    x.beginPath(); x.rect(0, 768, 256, 256); x.clip();
    x.strokeStyle = '#5c5330'; x.lineWidth = 4.5;
    x.beginPath(); x.moveTo(128, 1016); x.quadraticCurveTo(130, 890, 128, 776); x.stroke();
    for (let k = 0; k < 56; k++) {
      const t = k / 55;
      const side = k % 2 ? 1 : -1;
      const ry = 1008 - t * 226;
      const tap = Math.sin(Math.pow(t, 0.75) * Math.PI);
      const fl = (26 + 78 * tap) * (0.88 + r() * 0.22);
      const ang = side * (1.05 - t * 0.42) + (r() - 0.5) * 0.08;
      const ex = 128 + Math.sin(ang) * fl, ey = ry - Math.cos(ang) * fl * 0.45;
      const sh = 0.72 + r() * 0.38;
      x.fillStyle = `rgb(${Math.round(96 * sh)},${Math.round(142 * sh)},${Math.round(66 * sh)})`;
      x.beginPath();
      x.moveTo(128, ry - 2.2);
      x.quadraticCurveTo((128 + ex) * 0.55, ry - 6, ex, ey);
      x.quadraticCurveTo((128 + ex) * 0.55, ry + 4, 128, ry + 2.2);
      x.fill();
    }
    x.restore();
  }

  // 5. Quadrante Inferior Central (x: 256..512, y: 512..1024 -> UV u: 0.25..0.50, v: 0..0.5): Arbustos do deserto (Sagebrush / Creosote / Galhos finos com microfolhas)
  {
    const r = mulberry(404);
    x.save();
    x.beginPath(); x.rect(256, 512, 256, 512); x.clip();
    const branchRec = (x0: number, y0: number, ang: number, len: number, w: number, depth: number) => {
      const x1 = x0 + Math.sin(ang) * len, y1 = y0 - Math.cos(ang) * len;
      x.strokeStyle = depth > 2 ? '#594838' : '#6e5c49';
      x.lineWidth = w; x.lineCap = 'round';
      x.beginPath(); x.moveTo(x0, y0); x.lineTo(x1, y1); x.stroke();
      if (depth <= 2) {
        for (let j = 0; j < 9; j++) {
          const t = r();
          const lx = x0 + (x1 - x0) * t + (r() - 0.5) * 16;
          const ly = y0 + (y1 - y0) * t + (r() - 0.5) * 16;
          const sh = 0.75 + r() * 0.35;
          x.fillStyle = `rgb(${Math.round(148 * sh)},${Math.round(156 * sh)},${Math.round(112 * sh)})`;
          x.beginPath(); x.ellipse(lx, ly, 5.5 + r() * 4, 2.8 + r() * 2, r() * 3.14, 0, Math.PI * 2); x.fill();
        }
      }
      if (depth > 0) {
        branchRec(x1, y1, ang - 0.32 - r() * 0.28, len * (0.72 + r() * 0.14), w * 0.68, depth - 1);
        branchRec(x1, y1, ang + 0.32 + r() * 0.28, len * (0.72 + r() * 0.14), w * 0.68, depth - 1);
      }
    };
    branchRec(384, 1012, -0.12, 118, 5.5, 4);
    branchRec(384, 1012, 0.16, 112, 5.0, 4);
    x.restore();
  }

  const t = tex(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  applyPhotoOverlay('/textures/acg/bark_col.jpg', (img) => {
    x.save();
    x.beginPath();
    x.rect(512, 0, 290, 1024);
    x.clip();
    x.drawImage(img, 512, 0, 290, 512);
    x.drawImage(img, 512, 512, 290, 512);
    x.restore();
    t.needsUpdate = true;
  });
  return t;
}

function smoothstep01(t: number) {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

let cachedRockBump: THREE.Texture | null = null;
export function rockBumpTexture() {
  if (cachedRockBump) return cachedRockBump;
  const S = 512;
  const c = cv(S, S), x = c.getContext('2d')!;
  const img = x.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let xx = 0; xx < S; xx++) {
    const u = xx / S, v = y / S;
    // Macro estratos geológicos suaves + fraturas naturais sem ruído granular de pixel
    const warp = (tfbm(u, v, 3, 3, 11) - 0.5) * 0.36;
    const strata = tfbm(u, (v + warp * 0.40) * 2, 5, 3, 19);
    const fracture = 1 - Math.abs(tfbm(u + warp * 0.2, v - warp * 0.15, 5, 3, 31) * 2 - 1);
    const craze = Math.pow(1 - Math.abs(tfbm(u, v, 8, 2, 37) * 2 - 1), 2.5);
    const grain = tfbm(u, v, 10, 3, 23) * 0.65 + tfbm(u, v, 18, 2, 29) * 0.35;
    const cav = Math.max(0, 1 - fracture * 1.25) * 0.18 + craze * 0.10;
    const h = Math.max(0, Math.min(1, strata * 0.38 + fracture * 0.28 + grain * 0.42 - cav));
    // Rugosidade PBR orgânica sem serrilhado nem pontos ruidosos
    const rough = Math.max(150, Math.min(242, Math.round(234 - h * 64 + cav * 36)));
    const i = (y * S + xx) * 4;
    img.data[i] = Math.round(h * 255);
    img.data[i + 1] = rough;
    img.data[i + 2] = Math.round(Math.max(0.55, Math.min(1.0, 0.94 - cav * 1.1)) * 255);
    img.data[i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  const rb = tex(c, false);
  cachedRockBump = rb;
  let rghImg: HTMLImageElement | null = null;
  let aoImg: HTMLImageElement | null = null;
  const mergeAcgRock = () => {
    if (!aoImg && !rghImg) return;
    if (aoImg) x.drawImage(aoImg, 0, 0, S, S);
    const dAo = x.getImageData(0, 0, S, S);
    let dRgh = dAo;
    if (rghImg) {
      x.drawImage(rghImg, 0, 0, S, S);
      dRgh = x.getImageData(0, 0, S, S);
    }
    for (let p = 0; p < S * S * 4; p += 4) {
      const ao = aoImg ? dAo.data[p] : dAo.data[p + 2];
      const rgh = rghImg ? dRgh.data[p] : dAo.data[p + 1];
      dAo.data[p] = Math.min(255, Math.round(ao * 0.62 + (255 - rgh) * 0.38));
      dAo.data[p + 1] = rgh;
      dAo.data[p + 2] = Math.max(115, ao);
      dAo.data[p + 3] = 255;
    }
    x.putImageData(dAo, 0, 0);
    rb.needsUpdate = true;
  };
  applyPhotoOverlay('/textures/acg/rock_ao.jpg', (img) => { aoImg = img; mergeAcgRock(); });
  applyPhotoOverlay('/textures/acg/rock_rgh.jpg', (img) => { rghImg = img; mergeAcgRock(); });
  return cachedRockBump;
}

export function rockTexture() {
  const S = 512;
  const c = cv(S, S), x = c.getContext('2d')!;
  const img = x.createImageData(S, S);
  for (let y = 0; y < S; y++) for (let xx = 0; xx < S; xx++) {
    const u = xx / S, v = y / S;
    // Arenito sedimentar e granito natural contínuo (zero pontos estáticos de pixel)
    const warp = (tfbm(u, v, 3, 3, 41) - 0.5) * 0.14;
    const band = tfbm(u, (v + warp) * 2, 5, 3, 43);
    const fracture = Math.abs(tfbm(u + warp * 0.45, v - warp * 0.35, 5, 3, 31) * 2 - 1);
    const crevice = smoothstep01((0.18 - fracture) / 0.18);
    const macro = tfbm(u, v, 5, 3, 3);
    const med = tfbm(u, v, 11, 3, 47);
    const fine = tfbm(u, v, 18, 2, 53);
    const L = Math.max(0.28, Math.min(0.88, (0.38 + 0.22 * band + 0.20 * macro + 0.13 * med + 0.06 * fine) * (1 - crevice * 0.30)));
    const warm = 0.95 + 0.12 * smoothstep01((band - 0.30) / 0.42) - crevice * 0.05;
    const i = (y * S + xx) * 4;
    img.data[i] = Math.min(255, Math.round(255 * L * warm));
    img.data[i + 1] = Math.min(255, Math.round(255 * L * (0.93 - crevice * 0.03)));
    img.data[i + 2] = Math.min(255, Math.round(255 * L * (0.84 - crevice * 0.04)));
    img.data[i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  const rt = tex(c);
  applyPhotoOverlay('/textures/acg/rock_col.jpg', (rImg) => {
    x.drawImage(rImg, 0, 0, S, S);
    rt.needsUpdate = true;
  });
  return rt;
}

export function signTexture(kind: 'speed' | 'green' | 'mile' | 'gas', text = '') {
  const c = cv(512, 512), x = c.getContext('2d')!;
  x.fillStyle = '#7d8083'; x.fillRect(0, 0, 512, 512);
  if (kind === 'speed') {
    x.fillStyle = '#f2f2f0'; x.fillRect(8, 8, 496, 496);
    x.strokeStyle = '#111'; x.lineWidth = 12; x.strokeRect(22, 22, 468, 468);
    x.fillStyle = '#111'; x.textAlign = 'center';
    x.font = 'bold 90px Arial'; x.fillText('SPEED', 256, 130); x.fillText('LIMIT', 256, 222);
    x.font = 'bold 230px Arial'; x.fillText(text || '75', 256, 450);
  } else if (kind === 'green') {
    x.fillStyle = '#0b6b3a'; x.fillRect(8, 8, 496, 496);
    x.strokeStyle = '#fff'; x.lineWidth = 8; x.strokeRect(22, 22, 468, 468);
    x.fillStyle = '#fff'; x.textAlign = 'center';
    x.font = 'bold 74px Arial'; x.fillText(text || 'EXIT 12', 256, 170);
    x.font = 'bold 56px Arial'; x.fillText('NEXT 24 MI', 256, 300);
    x.font = 'bold 120px Arial'; x.fillText('→', 256, 440);
  } else if (kind === 'mile') {
    x.fillStyle = '#0b6b3a'; x.fillRect(8, 8, 496, 496);
    x.fillStyle = '#fff'; x.textAlign = 'center';
    x.font = 'bold 80px Arial'; x.fillText('MILE', 256, 170);
    x.font = 'bold 230px Arial'; x.fillText(text || '88', 256, 420);
  } else {
    x.fillStyle = '#c8102e'; x.fillRect(8, 8, 496, 200);
    x.fillStyle = '#fff'; x.fillRect(8, 208, 496, 296);
    x.textAlign = 'center'; x.fillStyle = '#fff'; x.font = 'bold 120px Arial'; x.fillText('GAS', 256, 160);
    x.fillStyle = '#111'; x.font = 'bold 70px Arial'; x.fillText('REGULAR 3.19', 256, 300);
    x.fillText('DIESEL  3.79', 256, 400);
  }
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
