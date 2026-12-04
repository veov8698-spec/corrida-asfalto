import * as THREE from "three";
import { mulberry, fbm } from "./noise";

const cache: Record<string, any> = {};
function cv(w: number, h: number) { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; }
function tex(c: HTMLCanvasElement, srgb = true, repeat = true) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
const rgb = (r: number, g: number, b: number, a = 1) => `rgba(${r | 0},${g | 0},${b | 0},${a})`;

export function asphalt(q: number) {
  const key = "asph" + q; if (cache[key]) return cache[key] as { map: THREE.Texture; rough: THREE.Texture; bump: THREE.Texture };
  const S = q >= 3 ? 2048 : q >= 2 ? 1024 : 512;
  const rnd = mulberry(7);
  const a = cv(S, S), r = cv(S, S), b = cv(S, S);
  const ca = a.getContext("2d")!, cr = r.getContext("2d")!, cb = b.getContext("2d")!;
  ca.fillStyle = "#2b2d31"; ca.fillRect(0, 0, S, S);
  cr.fillStyle = "#c8c8c8"; cr.fillRect(0, 0, S, S);
  cb.fillStyle = "#808080"; cb.fillRect(0, 0, S, S);
  const px = S / 12; // pixels por metro (largura)
  // variação macro de tom
  for (let i = 0; i < 80; i++) { const x = rnd() * S, y = rnd() * S, rad = 50 + rnd() * 220; const g = ca.createRadialGradient(x, y, 0, x, y, rad); const v = rnd() < 0.5 ? 0 : 210; g.addColorStop(0, rgb(v, v, v, 0.06)); g.addColorStop(1, rgb(v, v, v, 0)); ca.fillStyle = g; ca.fillRect(x - rad, y - rad, rad * 2, rad * 2); }
  // agregado mineral / brita fina
  const N = S * S / 9;
  for (let i = 0; i < N; i++) {
    const x = rnd() * S, y = rnd() * S, v = 30 + rnd() * 72, s = 0.7 + rnd() * 1.8;
    ca.fillStyle = rgb(v, v + 1, v + 3, 0.65); ca.fillRect(x, y, s, s);
    cb.fillStyle = rgb(90 + rnd() * 145, 90 + rnd() * 145, 90 + rnd() * 145, 0.55); cb.fillRect(x, y, s, s);
    if (i % 3 === 0) { cr.fillStyle = rgb(140 + rnd() * 95, 140 + rnd() * 95, 140 + rnd() * 95, 0.45); cr.fillRect(x, y, s, s); }
  }
  // faixas de desgaste dos pneus (mais lisas e escuras)
  for (const u of [0.26, 0.74]) {
    const x = u * S, w = 0.65 * px; const g = ca.createLinearGradient(x - w, 0, x + w, 0);
    g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(0.5, "rgba(8,8,10,0.38)"); g.addColorStop(1, "rgba(0,0,0,0)");
    ca.fillStyle = g; ca.fillRect(x - w, 0, w * 2, S);
    const g2 = cr.createLinearGradient(x - w, 0, x + w, 0); g2.addColorStop(0, "rgba(0,0,0,0)"); g2.addColorStop(0.5, "rgba(30,30,30,0.35)"); g2.addColorStop(1, "rgba(0,0,0,0)");
    cr.fillStyle = g2; cr.fillRect(x - w, 0, w * 2, S);
  }
  // bordas com poeira sutil
  for (const [x0, x1] of [[0, 0.09], [1, 0.91]]) { const g = ca.createLinearGradient(x0 * S, 0, x1 * S, 0); g.addColorStop(0, "rgba(75,66,52,0.55)"); g.addColorStop(1, "rgba(75,66,52,0)"); ca.fillStyle = g; ca.fillRect(Math.min(x0, x1) * S, 0, 0.09 * S, S); }
  // remendos sutis
  for (let i = 0; i < 8; i++) {
    const x = rnd() * S * 0.76 + S * 0.12, y = rnd() * S, rad = (1.0 + rnd() * 2.2) * px;
    const g = ca.createRadialGradient(x, y, rad * 0.1, x, y, rad);
    g.addColorStop(0, rgb(28 + rnd() * 12, 30 + rnd() * 12, 33 + rnd() * 12, 0.28));
    g.addColorStop(1, "rgba(0,0,0,0)");
    ca.fillStyle = g; ca.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  // rachaduras finas
  for (let i = 0; i < 20; i++) {
    let x = rnd() * S, y = rnd() * S; const ang = rnd() * Math.PI * 2; let aa = ang;
    ca.strokeStyle = "rgba(12,12,14,0.45)"; ca.lineWidth = 0.6 + rnd() * 0.7; ca.beginPath(); ca.moveTo(x, y);
    cb.strokeStyle = "rgba(35,35,35,0.55)"; cb.lineWidth = ca.lineWidth * 1.5; cb.beginPath(); cb.moveTo(x, y);
    const n = 6 + rnd() * 14 | 0;
    for (let k = 0; k < n; k++) { aa += (rnd() - 0.5) * 1.0; x += Math.cos(aa) * (5 + rnd() * 10); y += Math.sin(aa) * (5 + rnd() * 10); ca.lineTo(x, y); cb.lineTo(x, y); }
    ca.stroke(); cb.stroke();
  }
  // trilhas sutis de rodagem dos pneus (polimento natural do asfalto nas duas faixas)
  for (const lane of [0.27 * S, 0.73 * S]) {
    for (const trackOff of [-0.075 * S, 0.075 * S]) {
      const gx = lane + trackOff, gw = 0.055 * S;
      const g = ca.createLinearGradient(gx - gw, 0, gx + gw, 0);
      g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(0.5, "rgba(10,11,13,0.16)"); g.addColorStop(1, "rgba(0,0,0,0)");
      ca.fillStyle = g; ca.fillRect(gx - gw, 0, gw * 2, S);
      const gr = cr.createLinearGradient(gx - gw, 0, gx + gw, 0);
      gr.addColorStop(0, "rgba(0,0,0,0)"); gr.addColorStop(0.5, "rgba(0,0,0,0.14)"); gr.addColorStop(1, "rgba(0,0,0,0)");
      cr.fillStyle = gr; cr.fillRect(gx - gw, 0, gw * 2, S);
    }
  }
  // marcações rodoviárias realistas (guias laterais brancas + sonorizadores de acostamento + eixo central duplo amarelo)
  const white = "rgba(232,232,226,0.92)";
  const yellow = "rgba(234,179,52,0.92)";
  const mark = (x: number, w: number, y0: number, y1: number, col = white) => {
    ca.fillStyle = col; ca.fillRect(x - w / 2, y0, w, y1 - y0);
    cr.fillStyle = "rgba(225,225,225,0.95)"; cr.fillRect(x - w / 2, y0, w, y1 - y0);
    cb.fillStyle = "rgba(165,165,165,0.45)"; cb.fillRect(x - w / 2, y0, w, y1 - y0);
    for (let i = 0; i < (y1 - y0) * w * 0.03; i++) { const xx = x - w / 2 + rnd() * w, yy = y0 + rnd() * (y1 - y0); ca.fillStyle = rgb(44, 46, 48, 0.55); ca.fillRect(xx, yy, 1.5, 1.5); }
  };
  mark(0.055 * S, 0.16 * px, 0, S, white); mark(0.945 * S, 0.16 * px, 0, S, white);
  // sonorizadores fresados nas bordas externas da pista
  for (let y = 0; y < S; y += S / 32) {
    for (const rx of [0.024 * S, 0.976 * S]) {
      ca.fillStyle = "rgba(22,23,26,0.42)"; ca.fillRect(rx - 0.09 * px, y, 0.18 * px, S / 68);
      cb.fillStyle = "rgba(40,40,40,0.75)"; cb.fillRect(rx - 0.09 * px, y, 0.18 * px, S / 68);
    }
  }
  mark(0.488 * S, 0.10 * px, 0, S, yellow); mark(0.512 * S, 0.10 * px, 0, S, yellow);
  // olho-de-gato (tachão refletivo discreto no eixo central)
  for (let y = S * 0.125; y < S; y += S * 0.25) {
    ca.fillStyle = "rgba(255,220,110,0.88)"; ca.fillRect(0.5 * S - 2.2, y - 2.2, 4.4, 4.4);
  }
  const t = { map: tex(a), rough: tex(r, false), bump: tex(b, false) };
  return (cache[key] = t);
}

export function rockTex(baseTint = "#7b756c") {
  const key = "rock_" + baseTint;
  if (cache[key]) return cache[key] as { map: THREE.Texture; bump: THREE.Texture; rough: THREE.Texture };
  const S = 512;
  const a = cv(S, S), b = cv(S, S), r = cv(S, S);
  const ca = a.getContext("2d")!, cb = b.getContext("2d")!, cr = r.getContext("2d")!;
  const da = ca.createImageData(S, S), db = cb.createImageData(S, S), dr = cr.createImageData(S, S);
  const col = new THREE.Color(baseTint);
  const br = col.r * 255, bg = col.g * 255, bb = col.b * 255;
  const rnd = mulberry(42);
  // pontos de fratura Voronoi (em espaço periódico)
  const pts: [number, number][] = [];
  for (let i = 0; i < 28; i++) pts.push([rnd(), rnd()]);
  const wrapD = (u: number) => (u > 0.5 ? u - 1 : u < -0.5 ? u + 1 : u);

  for (let j = 0; j < S; j++) {
    const v = j / S;
    const ay = v * Math.PI * 2;
    for (let i = 0; i < S; i++) {
      const u = i / S;
      const ax = u * Math.PI * 2;
      // ruído 3D tileável em toro 4D
      const nx = Math.cos(ax) * 2.4, ny = Math.sin(ax) * 2.4, nz = Math.cos(ay) * 2.4, nw = Math.sin(ay) * 2.4;
      const macro = fbm(nx + nz * 0.7 + 1.5, ny + nw * 0.7 + 2.3, 4, 17);
      const strata = fbm(nx * 0.9 + macro * 1.4, ny * 3.8 + nz * 2.2, 3, 29);
      const grain = fbm(nx * 7.5 + nw * 4.2, ny * 7.5 + nz * 4.2, 3, 53);

      // distância Voronoi (fendas e facetas de rocha)
      let d1 = 9, d2 = 9;
      for (let p = 0; p < pts.length; p++) {
        const dx = wrapD(u - pts[p][0]) + (macro - 0.5) * 0.08;
        const dy = wrapD(v - pts[p][1]) + (strata - 0.5) * 0.08;
        const d = Math.hypot(dx, dy);
        if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
      }
      const edge = Math.min(1, (d2 - d1) * 18); // 0 = fenda profunda, 1 = face da rocha
      const crack = edge < 0.28 ? 0.35 + 0.65 * (edge / 0.28) : 1.0;

      // altura de relevo combinada
      const hgt = Math.max(0, Math.min(1, (0.35 * macro + 0.35 * strata + 0.30 * grain) * crack));
      // variação mineral quente/fria com boa luminosidade natural sob sol forte
      const shade = (0.82 + 0.44 * hgt) * (0.86 + 0.28 * strata);
      const warm = (macro - 0.5) * 26, mossSpot = edge > 0.5 && grain > 0.68 ? (grain - 0.68) * 1.1 : 0;

      const k = (j * S + i) * 4;
      da.data[k] = Math.max(0, Math.min(255, br * shade + warm - mossSpot * 22));
      da.data[k + 1] = Math.max(0, Math.min(255, bg * shade + warm * 0.5 + mossSpot * 18));
      da.data[k + 2] = Math.max(0, Math.min(255, bb * shade - warm * 0.4 - mossSpot * 26));
      da.data[k + 3] = 255;

      const bv = Math.max(0, Math.min(255, hgt * 255));
      db.data[k] = db.data[k + 1] = db.data[k + 2] = bv; db.data[k + 3] = 255;

      const rv = Math.max(150, Math.min(255, 238 - edge * 35 + (grain - 0.5) * 30));
      dr.data[k] = dr.data[k + 1] = dr.data[k + 2] = rv; dr.data[k + 3] = 255;
    }
  }
  ca.putImageData(da, 0, 0); cb.putImageData(db, 0, 0); cr.putImageData(dr, 0, 0);
  const out = { map: tex(a), bump: tex(b, false), rough: tex(r, false) };
  return (cache[key] = out);
}

export function gravelTex(baseTint = "#655844") {
  const key = "gravel_" + baseTint;
  if (cache[key]) return cache[key] as { map: THREE.Texture; bump: THREE.Texture };
  const S = 512;
  const a = cv(S, S), b = cv(S, S);
  const ca = a.getContext("2d")!, cb = b.getContext("2d")!;
  const rnd = mulberry(88);
  const col = new THREE.Color(baseTint);
  ca.fillStyle = rgb(col.r * 255, col.g * 255, col.b * 255); ca.fillRect(0, 0, S, S);
  cb.fillStyle = "#808080"; cb.fillRect(0, 0, S, S);
  for (let i = 0; i < 6500; i++) {
    const x = rnd() * S, y = rnd() * S, rad = 0.8 + rnd() * 2.6;
    const f = 0.55 + rnd() * 0.85;
    ca.fillStyle = rgb(col.r * 255 * f, col.g * 255 * f, col.b * 255 * f, 0.72);
    ca.beginPath(); ca.arc(x, y, rad, 0, Math.PI * 2); ca.fill();
    const bv = 70 + f * 110;
    cb.fillStyle = rgb(bv, bv, bv, 0.75);
    cb.beginPath(); cb.arc(x, y, rad, 0, Math.PI * 2); cb.fill();
  }
  const out = { map: tex(a), bump: tex(b, false) };
  return (cache[key] = out);
}

export function leafTex(kind: "green" | "dark" | "pink" | "autumn" | "palm" | "needle" | "fern" | "bamboo" | "birch") {
  const key = "leaf" + kind; if (cache[key]) return cache[key] as THREE.Texture;
  const S = 256, c = cv(S, S), x = c.getContext("2d")!; const rnd = mulberry(kind.length * 31 + kind.charCodeAt(0));
  x.clearRect(0, 0, S, S);
  const leaf = (px: number, py: number, len: number, ang: number, col: string, wid = 0.4) => {
    x.save(); x.translate(px, py); x.rotate(ang); x.fillStyle = col; x.beginPath(); x.moveTo(0, 0); x.quadraticCurveTo(len * 0.5, -len * wid, len, 0); x.quadraticCurveTo(len * 0.5, len * wid, 0, 0); x.fill();
    x.strokeStyle = "rgba(255,255,255,0.18)"; x.lineWidth = 0.8; x.beginPath(); x.moveTo(0, 0); x.lineTo(len * 0.9, 0); x.stroke(); x.restore();
  };
  const greens: Record<string, [number, number, number][]> = {
    green: [[48, 108, 34], [66, 130, 40], [38, 92, 30], [86, 148, 52]], dark: [[28, 70, 32], [36, 86, 38], [22, 58, 28]],
    autumn: [[170, 90, 28], [196, 120, 30], [140, 70, 24], [90, 120, 36]], birch: [[110, 150, 54], [140, 170, 66], [90, 128, 48]],
    bamboo: [[84, 140, 48], [110, 160, 56], [64, 110, 40]], pink: [[236, 160, 190], [248, 190, 210], [220, 130, 170], [255, 214, 226]],
    palm: [[50, 120, 44], [70, 140, 50]], needle: [[30, 76, 44], [40, 92, 50]], fern: [[56, 120, 44], [72, 140, 54]],
  };
  const pal = greens[kind];
  const col = () => { const p = pal[(rnd() * pal.length) | 0]; const j = (rnd() - 0.5) * 18; return rgb(p[0] + j, p[1] + j, p[2] + j * 0.5); };
  if (kind === "green" || kind === "dark" || kind === "autumn" || kind === "birch" || kind === "pink") {
    const n = kind === "pink" ? 260 : 150;
    for (let i = 0; i < n; i++) {
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * 110;
      const px = 128 + Math.cos(a) * r, py = 128 + Math.sin(a) * r;
      if (kind === "pink" && rnd() < 0.8) { x.fillStyle = col(); x.beginPath(); x.arc(px, py, 6 + rnd() * 6, 0, 7); x.fill(); }
      else leaf(px, py, 22 + rnd() * 20, rnd() * 6.28, kind === "pink" ? rgb(80, 120, 50) : col(), 0.35);
    }
    // sombra interna para volume
    const g = x.createRadialGradient(128, 128, 20, 128, 128, 128); g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,0)");
  } else if (kind === "needle" || kind === "palm" || kind === "fern") {
    const n = kind === "needle" ? 60 : 36;
    x.strokeStyle = kind === "needle" ? "rgb(60,44,28)" : "rgb(90,110,50)"; x.lineWidth = 3; x.beginPath(); x.moveTo(4, 128); x.lineTo(S - 8, 128 + (kind === "palm" ? 0 : 0)); x.stroke();
    for (let i = 0; i < n; i++) {
      const t = i / n, px = 10 + t * (S - 30);
      const len = (kind === "needle" ? 46 : 70) * Math.sin(Math.PI * Math.min(1, t * 1.15 + 0.1)) + 8;
      for (const s of [-1, 1]) {
        x.strokeStyle = col(); x.lineWidth = kind === "needle" ? 2.4 : 3.2; x.beginPath(); x.moveTo(px, 128);
        const ex = px + (kind === "palm" ? 14 : 8), ey = 128 + s * len; x.quadraticCurveTo(px + 6, 128 + s * len * 0.6, ex, ey + (kind === "palm" ? s * 6 : 0)); x.stroke();
      }
    }
  } else if (kind === "bamboo") {
    for (let i = 0; i < 40; i++) { const a = -0.6 + rnd() * 1.2; leaf(30 + rnd() * 50, 128 + (rnd() - 0.5) * 80, 70 + rnd() * 90, a + (rnd() < 0.5 ? 0 : 0.2), col(), 0.07); }
  }
  return (cache[key] = tex(c));
}

export function grassTex(flower = 0) {
  const key = "grass" + flower; if (cache[key]) return cache[key] as THREE.Texture;
  const S = 256, c = cv(S, S), x = c.getContext("2d")!; const rnd = mulberry(5 + flower);
  for (let i = 0; i < 26; i++) {
    const bx = 20 + rnd() * 216, h = 90 + rnd() * 150, lean = (rnd() - 0.5) * 70;
    const g = 70 + rnd() * 80;
    x.strokeStyle = rgb(g * 0.55, g, g * 0.28); x.lineWidth = 2.5 + rnd() * 3.5; x.lineCap = "round";
    x.beginPath(); x.moveTo(bx, S); x.quadraticCurveTo(bx + lean * 0.3, S - h * 0.6, bx + lean, S - h); x.stroke();
  }
  if (flower) {
    const cols = flower === 1 ? ["#fff", "#ffe066", "#ff7ab0"] : ["#9b6bff", "#ff5a4a", "#ffd23f"];
    for (let i = 0; i < 6; i++) { const bx = 30 + rnd() * 196, h = 80 + rnd() * 120; x.strokeStyle = "rgb(60,110,40)"; x.lineWidth = 2; x.beginPath(); x.moveTo(bx, S); x.lineTo(bx + (rnd() - 0.5) * 20, S - h); x.stroke(); x.fillStyle = cols[i % 3]; x.beginPath(); x.arc(bx + (rnd() - 0.5) * 20, S - h, 8 + rnd() * 6, 0, 7); x.fill(); }
  }
  return (cache[key] = tex(c));
}

export function barkTex() {
  if (cache.bark) return cache.bark as THREE.Texture;
  const W = 128, H = 256, c = cv(W, H), x = c.getContext("2d")!; const rnd = mulberry(11);
  x.fillStyle = "#5a4634"; x.fillRect(0, 0, W, H);
  for (let i = 0; i < 380; i++) { const px = rnd() * W, v = 30 + rnd() * 60; x.strokeStyle = rgb(v + 20, v + 8, v - 8, 0.55); x.lineWidth = 1 + rnd() * 3; x.beginPath(); const y0 = rnd() * H; x.moveTo(px, y0); x.bezierCurveTo(px + 4, y0 + 20, px - 4, y0 + 40, px + 2, y0 + 30 + rnd() * 60); x.stroke(); }
  return (cache.bark = tex(c));
}

export function detailTex() {
  if (cache.detail) return cache.detail as THREE.Texture;
  const S = 256, c = cv(S, S), x = c.getContext("2d")!; const d = x.createImageData(S, S);
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    // ruído tileável: amostra em torus
    const a = (i / S) * Math.PI * 2, b = (j / S) * Math.PI * 2;
    const nx = Math.cos(a) * 3, ny = Math.sin(a) * 3, nz = Math.cos(b) * 3, nw = Math.sin(b) * 3;
    const v = fbm(nx + nz * 0.7 + 10, ny + nw * 0.7 + 10, 5, 3) * 0.6 + fbm(nx * 2.3 + nw + 40, ny * 2.3 + nz + 40, 3, 9) * 0.4;
    const g = Math.max(0, Math.min(255, (v - 0.5) * 420 + 128));
    const k = (j * S + i) * 4; d.data[k] = d.data[k + 1] = d.data[k + 2] = g; d.data[k + 3] = 255;
  }
  x.putImageData(d, 0, 0);
  return (cache.detail = tex(c, false));
}

export function waterNormal() {
  if (cache.wn) return cache.wn as THREE.Texture;
  const S = 256, c = cv(S, S), x = c.getContext("2d")!; const d = x.createImageData(S, S);
  const h = (i: number, j: number) => {
    const a = (i / S) * Math.PI * 2, b = (j / S) * Math.PI * 2;
    return Math.sin(a * 3 + Math.sin(b * 2) * 1.5) * 0.5 + Math.sin(b * 5 + a * 2) * 0.3 + Math.sin((a + b) * 7) * 0.2 + Math.sin(a * 11 - b * 9) * 0.1;
  };
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const dx = h(i + 1, j) - h(i - 1, j), dy = h(i, j + 1) - h(i, j - 1);
    const k = (j * S + i) * 4; d.data[k] = 128 + dx * 160; d.data[k + 1] = 128 + dy * 160; d.data[k + 2] = 255; d.data[k + 3] = 255;
  }
  x.putImageData(d, 0, 0);
  return (cache.wn = tex(c, false));
}

export function cloudTex() {
  if (cache.cloud) return cache.cloud as THREE.Texture;
  const S = 256, c = cv(S, S), x = c.getContext("2d")!; const rnd = mulberry(99);
  for (let i = 0; i < 70; i++) {
    const a = rnd() * 6.28, r = rnd() * 80, px = 128 + Math.cos(a) * r * 1.3, py = 128 + Math.sin(a) * r * 0.6, rad = 24 + rnd() * 40;
    const g = x.createRadialGradient(px, py, 0, px, py, rad); g.addColorStop(0, "rgba(255,255,255,0.22)"); g.addColorStop(1, "rgba(255,255,255,0)");
    x.fillStyle = g; x.fillRect(px - rad, py - rad, rad * 2, rad * 2);
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return (cache.cloud = t);
}

export function windowTex(seed: number, neon = false) {
  const key = "win" + seed + neon; if (cache[key]) return cache[key] as { map: THREE.Texture; emi: THREE.Texture };
  const S = 256, a = cv(S, S), e = cv(S, S), ca = a.getContext("2d")!, ce = e.getContext("2d")!; const rnd = mulberry(seed);
  ca.fillStyle = "#4a5058"; ca.fillRect(0, 0, S, S); ce.fillStyle = "#000"; ce.fillRect(0, 0, S, S);
  const cols = 8, rows = 16, cw = S / cols, rh = S / rows;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const lit = rnd() < (neon ? 0.55 : 0.38);
    ca.fillStyle = lit ? "#bbb" : rgb(18 + rnd() * 20, 26 + rnd() * 25, 36 + rnd() * 30);
    ca.fillRect(i * cw + 3, j * rh + 3, cw - 6, rh - 6);
    if (lit) { const warm = rnd() < 0.6; ce.fillStyle = warm ? rgb(255, 205 + rnd() * 30, 140 + rnd() * 40) : rgb(150, 200 + rnd() * 50, 255); ce.globalAlpha = 0.5 + rnd() * 0.5; ce.fillRect(i * cw + 3, j * rh + 3, cw - 6, rh - 6); ce.globalAlpha = 1; }
  }
  const t = { map: tex(a), emi: tex(e) };
  return (cache[key] = t);
}

export function neonSignTex(text: string, color: string) {
  const key = "neon" + text + color; if (cache[key]) return cache[key] as THREE.Texture;
  const c = cv(512, 256), x = c.getContext("2d")!;
  x.fillStyle = "#06070a"; x.fillRect(0, 0, 512, 256);
  x.strokeStyle = color; x.lineWidth = 8; x.shadowColor = color; x.shadowBlur = 24; x.strokeRect(14, 14, 484, 228);
  x.fillStyle = "#fff"; x.font = "900 110px Arial Black, Impact, sans-serif"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(text, 256, 134);
  x.shadowBlur = 40; x.fillStyle = color; x.fillText(text, 256, 134);
  return (cache[key] = tex(c, true, false));
}
