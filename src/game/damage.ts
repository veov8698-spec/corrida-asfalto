import * as THREE from "three";
import { CarModel, CarSpec, PanelRef } from "./cars";
import { clamp, lerp } from "./noise";
import { patchCarWet } from "./shaders";

// ---------------------------------------------------------------- Normais Suaves por Ângulo de Vinco (elimina facetas quadradas na lataria)
export function smoothBodyNormals(geometry: THREE.BufferGeometry, creaseDeg = 52, inPlace = false): THREE.BufferGeometry {
  const triVerts = geometry.index ? geometry.index.count : (geometry.attributes.position?.count ?? 0);
  // Modelos high-poly indexados já trazem normais suaves de fábrica; evita expandir centenas de milhares de vértices na VRAM
  if (triVerts > 75000 && geometry.attributes.normal) return geometry;
  if (Array.isArray((geometry as any)._mat) || geometry.groups.length > 1 && geometry.index) {
    // Mantém multi-material indexado intacto; caso padrão dos GLBs possui 1 grupo/primitiva por Mesh
  }
  const g = geometry.index && !inPlace ? geometry.toNonIndexed() : geometry;
  if (g.index) return g;
  const posAttr = g.attributes.position as THREE.BufferAttribute | undefined;
  if (!posAttr || posAttr.count < 6) return g;

  const vCount = posAttr.count;
  const fCount = Math.floor(vCount / 3);
  const creaseDot = Math.cos((creaseDeg * Math.PI) / 180);
  const pos = posAttr.array as Float32Array;
  const aNorm = new Float32Array(fCount * 3);
  const uNorm = new Float32Array(fCount * 3);

  for (let f = 0; f < fCount; f++) {
    const i = f * 9;
    const ax = pos[i], ay = pos[i + 1], az = pos[i + 2];
    const abx = pos[i + 3] - ax, aby = pos[i + 4] - ay, abz = pos[i + 5] - az;
    const acx = pos[i + 6] - ax, acy = pos[i + 7] - ay, acz = pos[i + 8] - az;
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    aNorm[f * 3] = nx; aNorm[f * 3 + 1] = ny; aNorm[f * 3 + 2] = nz;
    const len = Math.hypot(nx, ny, nz);
    const inv = len > 1e-10 ? 1 / len : 0;
    uNorm[f * 3] = nx * inv; uNorm[f * 3 + 1] = ny * inv; uNorm[f * 3 + 2] = nz * inv;
  }

  // Hash espacial de 0.5mm (quant = 2000) para unir apenas vértices coincidentes sem juntar frisos próximos
  let tSize = 1;
  while (tSize < vCount * 2) tSize <<= 1;
  const tMask = tSize - 1;
  const table = new Int32Array(tSize);
  const vIds = new Int32Array(vCount);
  const qCoords = new Int32Array(vCount * 3);
  let uCount = 0;
  const quant = 2000;

  for (let i = 0; i < vCount; i++) {
    const qx = Math.round(pos[i * 3] * quant);
    const qy = Math.round(pos[i * 3 + 1] * quant);
    const qz = Math.round(pos[i * 3 + 2] * quant);
    let slot = (Math.imul(qx, 73856093) ^ Math.imul(qy, 19349663) ^ Math.imul(qz, 83492791)) & tMask;
    while (true) {
      const id = table[slot];
      if (id === 0) {
        const k = uCount * 3;
        qCoords[k] = qx; qCoords[k + 1] = qy; qCoords[k + 2] = qz;
        table[slot] = uCount + 1;
        vIds[i] = uCount++;
        break;
      }
      const k = (id - 1) * 3;
      if (qCoords[k] === qx && qCoords[k + 1] === qy && qCoords[k + 2] === qz) {
        vIds[i] = id - 1;
        break;
      }
      slot = (slot + 1) & tMask;
    }
  }

  const bOff = new Int32Array(uCount + 1);
  for (let i = 0; i < vCount; i++) bOff[vIds[i] + 1]++;
  for (let i = 0; i < uCount; i++) bOff[i + 1] += bOff[i];
  const bFaces = new Int32Array(vCount);
  const cursors = bOff.slice(0, uCount);
  for (let f = 0; f < fCount; f++) {
    bFaces[cursors[vIds[f * 3]]++] = f;
    bFaces[cursors[vIds[f * 3 + 1]]++] = f;
    bFaces[cursors[vIds[f * 3 + 2]]++] = f;
  }

  const outAttr = inPlace && g.attributes.normal
    ? (g.attributes.normal as THREE.BufferAttribute)
    : new THREE.BufferAttribute(new Float32Array(vCount * 3), 3);
  const out = outAttr.array as Float32Array;

  for (let i = 0; i < vCount; i++) {
    const f = Math.floor(i / 3);
    const ux = uNorm[f * 3], uy = uNorm[f * 3 + 1], uz = uNorm[f * 3 + 2];
    const id = vIds[i];
    const s = bOff[id], e = bOff[id + 1];
    let sx = 0, sy = 0, sz = 0;
    for (let k = s; k < e; k++) {
      const f2 = bFaces[k];
      const dot = ux * uNorm[f2 * 3] + uy * uNorm[f2 * 3 + 1] + uz * uNorm[f2 * 3 + 2];
      if (dot >= creaseDot) {
        sx += aNorm[f2 * 3]; sy += aNorm[f2 * 3 + 1]; sz += aNorm[f2 * 3 + 2];
      }
    }
    const len = Math.hypot(sx, sy, sz);
    if (len > 1e-10) {
      out[i * 3] = sx / len; out[i * 3 + 1] = sy / len; out[i * 3 + 2] = sz / len;
    } else {
      out[i * 3] = ux; out[i * 3 + 1] = uy; out[i * 3 + 2] = uz;
    }
  }

  if (!inPlace || !g.attributes.normal) g.setAttribute("normal", outAttr);
  else outAttr.needsUpdate = true;
  return g;
}

// ---------------------------------------------------------------- Texture de rachadura procedural para vidros
let _crackTex: THREE.CanvasTexture | null = null;
function getCrackTex() {
  if (_crackTex) return _crackTex;
  const S = 512;
  const cv = document.createElement("canvas");
  cv.width = S; cv.height = S;
  const c = cv.getContext("2d")!;
  c.clearRect(0, 0, S, S);
  const drawWeb = (ox: number, oy: number, arms: number, maxR: number) => {
    for (let i = 0; i < arms; i++) {
      let a = (i / arms) * Math.PI * 2 + (i % 3) * 0.21;
      let x = ox, y = oy;
      c.strokeStyle = "rgba(235,245,255,0.85)";
      c.lineWidth = 1.4;
      c.beginPath(); c.moveTo(x, y);
      for (let s = 1; s <= 7; s++) {
        a += Math.sin(s * 3.7 + i * 1.9) * 0.28;
        const step = (maxR / 7) * (0.7 + ((i + s) % 3) * 0.2);
        x += Math.cos(a) * step; y += Math.sin(a) * step;
        c.lineTo(x, y);
        if (s > 1 && s < 6 && (i + s) % 2 === 0) {
          c.moveTo(x, y);
          const ba = a + (s % 2 ? 0.65 : -0.65);
          c.lineTo(x + Math.cos(ba) * step * 1.1, y + Math.sin(ba) * step * 1.1);
          c.moveTo(x, y);
        }
      }
      c.stroke();
    }
    for (const r of [14, 28, 48, 74]) {
      c.strokeStyle = "rgba(220,235,250,0.45)";
      c.lineWidth = 0.9;
      c.beginPath(); c.arc(ox, oy, r, 0, Math.PI * 2); c.stroke();
    }
  };
  drawWeb(180, 220, 14, 150);
  drawWeb(360, 290, 11, 115);
  _crackTex = new THREE.CanvasTexture(cv);
  _crackTex.colorSpace = THREE.SRGBColorSpace;
  return _crackTex;
}

// ---------------------------------------------------------------- Fatiamento Planar & Dobradiças Automáticas de Portas, Capô e Porta-Malas
type ClipVert = { p: THREE.Vector3; n: THREE.Vector3; u: number; v: number };
type ClipTri = [ClipVert, ClipVert, ClipVert];

let _innerPanelMat: THREE.MeshStandardMaterial | null = null;
function getInnerPanelMat() {
  return (_innerPanelMat ??= new THREE.MeshStandardMaterial({
    color: 0x161920,
    roughness: 0.80,
    metalness: 0.22,
    side: THREE.BackSide,
  }));
}

function lerpClipVert(a: ClipVert, b: ClipVert, t: number): ClipVert {
  return {
    p: new THREE.Vector3().lerpVectors(a.p, b.p, t),
    n: new THREE.Vector3().lerpVectors(a.n, b.n, t).normalize(),
    u: a.u + (b.u - a.u) * t,
    v: a.v + (b.v - a.v) * t,
  };
}

function splitPolyByPlane(poly: ClipVert[], axis: 0 | 1 | 2, val: number, keepGreater: boolean) {
  const inPoly: ClipVert[] = [];
  const outPoly: ClipVert[] = [];
  const sign = keepGreater ? 1 : -1;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const A = poly[i];
    const B = poly[(i + 1) % n];
    const da = sign * ((axis === 0 ? A.p.x : axis === 1 ? A.p.y : A.p.z) - val);
    const db = sign * ((axis === 0 ? B.p.x : axis === 1 ? B.p.y : B.p.z) - val);
    const inA = da >= 0;
    const inB = db >= 0;
    if (inA) inPoly.push(A);
    else outPoly.push(A);
    if (inA !== inB) {
      const denom = da - db;
      const t = Math.abs(denom) > 1e-8 ? clamp(da / denom, 0, 1) : 0.5;
      const M = lerpClipVert(A, B, t);
      inPoly.push(M);
      outPoly.push({ p: M.p.clone(), n: M.n.clone(), u: M.u, v: M.v });
    }
  }
  return { inPoly, outPoly };
}

function fanTriangulate(poly: ClipVert[], out: ClipTri[]) {
  for (let i = 1; i + 1 < poly.length; i++) {
    const a = poly[0], b = poly[i], c = poly[i + 1];
    // Descarta triângulos degenerados criados em bordas rentes ao plano
    const abx = b.p.x - a.p.x, aby = b.p.y - a.p.y, abz = b.p.z - a.p.z;
    const acx = c.p.x - a.p.x, acy = c.p.y - a.p.y, acz = c.p.z - a.p.z;
    const cx = aby * acz - abz * acy, cy = abz * acx - abx * acz, cz = abx * acy - aby * acx;
    if (cx * cx + cy * cy + cz * cz > 1e-12) out.push([a, b, c]);
  }
}

function splitTriAgainstBox(
  tri: ClipTri,
  box: { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number },
  outRem: ClipTri[],
  outInside: ClipTri[],
): boolean {
  const minX = Math.min(tri[0].p.x, tri[1].p.x, tri[2].p.x);
  const maxX = Math.max(tri[0].p.x, tri[1].p.x, tri[2].p.x);
  const minY = Math.min(tri[0].p.y, tri[1].p.y, tri[2].p.y);
  const maxY = Math.max(tri[0].p.y, tri[1].p.y, tri[2].p.y);
  const minZ = Math.min(tri[0].p.z, tri[1].p.z, tri[2].p.z);
  const maxZ = Math.max(tri[0].p.z, tri[1].p.z, tri[2].p.z);
  if (maxX < box.x0 || minX > box.x1 || maxY < box.y0 || minY > box.y1 || maxZ < box.z0 || minZ > box.z1) {
    outRem.push(tri);
    return false;
  }

  let cur: ClipVert[] = [tri[0], tri[1], tri[2]];
  const localOut: ClipTri[] = [];
  const planes: [0 | 1 | 2, number, boolean][] = [
    [0, box.x0, true], [0, box.x1, false],
    [1, box.y0, true], [1, box.y1, false],
    [2, box.z0, true], [2, box.z1, false],
  ];
  for (const [ax, val, gtr] of planes) {
    const { inPoly, outPoly } = splitPolyByPlane(cur, ax, val, gtr);
    if (outPoly.length >= 3) fanTriangulate(outPoly, localOut);
    if (inPoly.length < 3) { cur = []; break; }
    cur = inPoly;
  }
  if (cur.length < 3) {
    outRem.push(tri);
    return false;
  }
  fanTriangulate(cur, outInside);
  for (const ot of localOut) outRem.push(ot);
  return true;
}

function buildGeoFromTris(tris: ClipTri[], hasNorm: boolean, hasUv: boolean, xform?: THREE.Matrix4, offset?: THREE.Vector3) {
  const n = tris.length * 3;
  const pos = new Float32Array(n * 3);
  const nrm = hasNorm ? new Float32Array(n * 3) : null;
  const uv = hasUv ? new Float32Array(n * 2) : null;
  const nrmMat = xform ? new THREE.Matrix3().getNormalMatrix(xform) : null;
  const vp = new THREE.Vector3(), vn = new THREE.Vector3();
  let k = 0;
  for (const t of tris) {
    for (let i = 0; i < 3; i++) {
      const v = t[i];
      vp.copy(v.p);
      if (offset) vp.sub(offset);
      if (xform) vp.applyMatrix4(xform);
      pos[k * 3] = vp.x; pos[k * 3 + 1] = vp.y; pos[k * 3 + 2] = vp.z;
      if (nrm) {
        vn.copy(v.n);
        if (nrmMat) vn.applyMatrix3(nrmMat).normalize();
        nrm[k * 3] = vn.x; nrm[k * 3 + 1] = vn.y; nrm[k * 3 + 2] = vn.z;
      }
      if (uv) {
        uv[k * 2] = v.u;
        uv[k * 2 + 1] = v.v;
      }
      k++;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  if (nrm) geo.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
  else geo.computeVertexNormals();
  if (uv) geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export function setupVehiclePanels(model: CarModel, spec: CarSpec, srcObj: THREE.Object3D, skipSlice = false): PanelRef[] {
  const panels: PanelRef[] = [];
  const L = model.length, W = model.width, H = model.height;
  const is4Door = spec.vclass === "sedan" || /m5|ff|suv|4x4|sedan/i.test(spec.id + spec.name);
  const isButterfly = /aventador|laferrari|p1|regera|agera|sesto/i.test(spec.id + spec.name);

  if (skipSlice) return panels;

  // Coleta malhas da carroceria pintada (sem vidros, colunas superiores, rodas, interior ou cromo)
  const meshes: THREE.Mesh[] = [];
  srcObj.traverse((o: any) => {
    if (!o.isMesh || !o.geometry) return;
    if (model.wheels.some((w) => w.spin.children.includes(o) || w.steer.children.includes(o))) return;
    if (model.steerWheel && (o === model.steerWheel || model.steerWheel.children.includes(o))) return;
    const n = (o.name || "").toLowerCase();
    const mn = ((Array.isArray(o.material) ? o.material[0]?.name : o.material?.name) || "").toLowerCase();
    const isExt = /bodypaint|body|paint|door|hood|bonnet|trunk|boot|fender/.test(n + "|" + mn)
      && !/glass|window|windshield|rearwindow|chrome|tire|rim|brake|interior|badge|mirror|spoiler|wing/.test(n + "|" + mn);
    if (isExt) meshes.push(o);
  });

  type PanelDef = {
    name: PanelRef["name"]; axis: PanelRef["axis"]; side: number; maxAngle: number;
    pivotPos: THREE.Vector3;
    box: { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number };
  };

  const zHood0 = -L * 0.43, zHood1 = -L * 0.145;
  const zDoorF0 = -L * 0.14, zDoorF1 = is4Door ? L * 0.04 : L * 0.135;
  const zDoorR0 = L * 0.04, zDoorR1 = L * 0.225;
  const zTrunk0 = L * 0.21, zTrunk1 = L * 0.43;

  const defs: PanelDef[] = [
    {
      name: "hood", axis: "x", side: 1, maxAngle: 0.72,
      pivotPos: new THREE.Vector3(0, H * 0.52, zHood1),
      box: { x0: -W * 0.30, x1: W * 0.30, y0: H * 0.28, y1: H * 0.85, z0: zHood0, z1: zHood1 },
    },
    {
      name: "trunk", axis: "x", side: -1, maxAngle: 0.85,
      pivotPos: new THREE.Vector3(0, H * 0.62, zTrunk0),
      box: { x0: -W * 0.30, x1: W * 0.30, y0: H * 0.36, y1: H * 0.98, z0: zTrunk0, z1: zTrunk1 },
    },
    {
      name: "fl", axis: isButterfly ? "fly" : "y", side: -1, maxAngle: isButterfly ? 0.90 : 1.00,
      pivotPos: new THREE.Vector3(-W * 0.43, H * 0.40, zDoorF0),
      box: { x0: -W * 0.54, x1: -W * 0.33, y0: H * 0.20, y1: H * 0.61, z0: zDoorF0, z1: zDoorF1 },
    },
    {
      name: "fr", axis: isButterfly ? "fly" : "y", side: 1, maxAngle: isButterfly ? 0.90 : 1.00,
      pivotPos: new THREE.Vector3(W * 0.43, H * 0.40, zDoorF0),
      box: { x0: W * 0.33, x1: W * 0.54, y0: H * 0.20, y1: H * 0.61, z0: zDoorF0, z1: zDoorF1 },
    },
  ];
  if (is4Door) {
    defs.push(
      {
        name: "rl", axis: "y", side: -1, maxAngle: 0.96,
        pivotPos: new THREE.Vector3(-W * 0.43, H * 0.40, zDoorR0),
        box: { x0: -W * 0.54, x1: -W * 0.33, y0: H * 0.21, y1: H * 0.62, z0: zDoorR0, z1: zDoorR1 },
      },
      {
        name: "rr", axis: "y", side: 1, maxAngle: 0.96,
        pivotPos: new THREE.Vector3(W * 0.43, H * 0.40, zDoorR0),
        box: { x0: W * 0.33, x1: W * 0.54, y0: H * 0.21, y1: H * 0.62, z0: zDoorR0, z1: zDoorR1 },
      },
    );
  }

  const groups = new Map<PanelRef["name"], THREE.Group>();
  for (const d of defs) {
    const pv = new THREE.Group();
    pv.name = "panel_" + d.name;
    pv.position.copy(d.pivotPos);
    pv.userData.side = d.side;
    model.root.add(pv);
    groups.set(d.name, pv);
    panels.push({
      name: d.name, pivot: pv, side: d.side, axis: d.axis, maxAngle: d.maxAngle,
      angle: 0, target: 0, open: false, jammed: false, bent: 0, zonePos: d.pivotPos.clone(),
    });
  }

  model.root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(model.root.matrixWorld).invert();
  const toLocal = new THREE.Matrix4();
  const invToLocal = new THREE.Matrix4();
  const nrmMat = new THREE.Matrix3();

  for (const m of meshes) {
    const g = m.geometry;
    if (Array.isArray(m.material)) continue;
    const posAttr = g.attributes.position as THREE.BufferAttribute | undefined;
    if (!posAttr) continue;
    const idxAttr = g.index;
    const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(posAttr.count / 3);
    if (triCount < 4) continue;

    m.updateMatrixWorld();
    toLocal.multiplyMatrices(invRoot, m.matrixWorld);
    nrmMat.getNormalMatrix(toLocal);

    const normAttr = g.attributes.normal as THREE.BufferAttribute | undefined;
    const uvAttr = g.attributes.uv as THREE.BufferAttribute | undefined;
    const hasNorm = !!normAttr;
    const hasUv = !!uvAttr;

    const readV = (idx: number): ClipVert => {
      const p = new THREE.Vector3().fromBufferAttribute(posAttr, idx).applyMatrix4(toLocal);
      const n = normAttr
        ? new THREE.Vector3().fromBufferAttribute(normAttr, idx).applyMatrix3(nrmMat).normalize()
        : new THREE.Vector3(0, 1, 0);
      return { p, n, u: uvAttr ? uvAttr.getX(idx) : 0, v: uvAttr ? uvAttr.getY(idx) : 0 };
    };

    let remTris: ClipTri[] = [];
    for (let t = 0; t < triCount; t++) {
      const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
      const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;
      remTris.push([readV(i0), readV(i1), readV(i2)]);
    }

    let movedAny = false;
    const panelTris: Record<string, ClipTri[]> = {};
    for (const d of defs) {
      const nextRem: ClipTri[] = [];
      const inside: ClipTri[] = [];
      for (const tri of remTris) {
        if (splitTriAgainstBox(tri, d.box, nextRem, inside)) movedAny = true;
      }
      if (inside.length) panelTris[d.name] = inside;
      remTris = nextRem;
    }

    if (!movedAny) continue;
    invToLocal.copy(toLocal).invert();
    m.geometry = buildGeoFromTris(remTris, hasNorm, hasUv, invToLocal);

    for (const [pName, tris] of Object.entries(panelTris)) {
      if (!tris.length) continue;
      const pv = groups.get(pName as PanelRef["name"])!;
      const pGeo = buildGeoFromTris(tris, hasNorm, hasUv, undefined, pv.position);
      const pm = new THREE.Mesh(pGeo, m.material);
      pm.castShadow = m.castShadow; pm.receiveShadow = m.receiveShadow;
      pm.renderOrder = m.renderOrder;
      pv.add(pm);
      // Revestimento interno escuro atrás da chapa pintada para não ficar oco/transparente por dentro
      const liner = new THREE.Mesh(pGeo, getInnerPanelMat());
      liner.receiveShadow = true;
      pv.add(liner);
    }
  }

  const activePanels = panels.filter((p) => p.pivot.children.length > 0);
  model.panels = activePanels;
  model.doors = activePanels.map((p) => p.pivot);
  return activePanels;
}

export function stepPanels(panels: PanelRef[] | undefined, dt: number, colliders?: { test(x: number, z: number, r: number, cb: (cx: number, cz: number, cr: number, kind?: number) => void): void }, carWorld?: THREE.Object3D) {
  if (!panels || !panels.length) return;
  for (const p of panels) {
    if (p.detached) continue;
    let want = p.open ? p.maxAngle : 0;
    if (p.jammed && p.open) want = Math.min(want, 0.14); // emperrada: abre só uma fresta
    // colisão simples da porta aberta contra obstáculos próximos
    if (want > 0.15 && colliders && carWorld && (p.name === "fl" || p.name === "fr" || p.name === "rl" || p.name === "rr")) {
      const wp = p.pivot.getWorldPosition(new THREE.Vector3());
      const outDir = new THREE.Vector3(p.side * 0.9, 0, 0).applyQuaternion(carWorld.quaternion);
      wp.addScaledVector(outDir, 0.55);
      let blocked = false;
      colliders.test(wp.x, wp.z, 0.45, (_cx, _cz, _cr, kind = 0) => { if (kind === 0) blocked = true; });
      if (blocked) want = Math.min(want, 0.25);
    }
    p.target = want;
    p.angle = lerp(p.angle, p.target, 1 - Math.exp(-8.5 * dt));
    const rattle = p.bent > 0.2 && !p.open ? Math.sin(performance.now() * 0.028) * 0.015 * p.bent : 0;
    const tot = p.angle + rattle + p.bent * 0.06;
    if (p.axis === "x") {
      p.pivot.rotation.set(p.side * tot, 0, 0);
    } else if (p.axis === "fly") {
      p.pivot.rotation.set(-tot * 0.58, p.side * tot * 0.35, -p.side * tot * 0.42);
    } else {
      p.pivot.rotation.set(0, p.side * tot, -p.side * p.bent * 0.04);
    }
  }
}

// ---------------------------------------------------------------- Controlador de Danos Progressivos e Localizados
interface DeformMesh {
  mesh: THREE.Mesh;
  basePos: Float32Array;
  baseCol?: Float32Array;
  toLocal: THREE.Matrix4;
  zone: string;
}

interface LooseDebris {
  mesh: THREE.Object3D;
  vel: THREE.Vector3;
  ang: THREE.Vector3;
  life: number;
}

export class VehicleDamage {
  model: CarModel;
  spec: CarSpec;
  scene: THREE.Scene;
  zoneDamage = { fl: 0, fr: 0, rl: 0, rr: 0, hood: 0, trunk: 0, front: 0, rear: 0, roof: 0 };
  brokenHead = [false, false];
  brokenTail = [false, false];
  wheelBend = [0, 0, 0, 0];
  totalDamage = 0;
  private prepared = false;
  private meshes: DeformMesh[] = [];
  private detachable: { mesh: THREE.Object3D; zone: "front" | "rear" | "fl" | "fr"; detached: boolean; baseRot: THREE.Euler; basePos: THREE.Vector3 }[] = [];
  private debris: LooseDebris[] = [];
  private glassOverlayMat?: THREE.MeshPhysicalMaterial;

  constructor(model: CarModel, spec: CarSpec, scene: THREE.Scene) {
    this.model = model; this.spec = spec; this.scene = scene;
  }

  private ensurePrepared() {
    if (this.prepared) return;
    this.prepared = true;
    const L = this.model.length, W = this.model.width, H = this.model.height;
    this.model.root.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(this.model.root.matrixWorld).invert();

    this.model.root.traverse((o: any) => {
      if (!o.isMesh || !o.geometry) return;
      if (this.model.wheels.some((w) => w.spin.children.includes(o) || w.steer.children.includes(o))) return;
      const n = (o.name || "").toLowerCase();
      const mn = ((Array.isArray(o.material) ? o.material[0]?.name : o.material?.name) || "").toLowerCase();
      if (/exhaustflame|shadow|underglow|steering/.test(n + mn)) return;

      const box = new THREE.Box3().setFromObject(o);
      const center = box.getCenter(new THREE.Vector3()).applyMatrix4(invRoot);

      // Peças soltáveis / desalinháveis (espelhos, para-choque, asa, difusor)
      if (/mirror|retrovisor|spoiler|wing|bumper|diffuser|lip|grille/.test(n + mn) && o.geometry.attributes.position.count < 22000) {
        const zone = center.z < -L * 0.25 ? "front" : center.z > L * 0.25 ? "rear" : center.x < 0 ? "fl" : "fr";
        this.detachable.push({ mesh: o, zone, detached: false, baseRot: o.rotation.clone(), basePos: o.position.clone() });
      }

      const isGlass = this.model.glassMats.includes(Array.isArray(o.material) ? o.material[0] : o.material);
      if (isGlass && !this.glassOverlayMat) {
        const g0 = this.model.glassMats[0];
        if (g0 && (g0 as any).isMeshPhysicalMaterial) {
          this.glassOverlayMat = (g0 as THREE.MeshPhysicalMaterial).clone();
          this.model.glassMats[0] = this.glassOverlayMat;
          o.material = this.glassOverlayMat;
        }
      }
      if (isGlass || /tire|rim|brake|chrome|interior|engine|badge/.test(n + mn)) return;

      // Clona geometry só no 1º choque para não duplicar memória dos carros que não bateram
      const g = o.geometry.clone() as THREE.BufferGeometry;
      o.geometry = g;
      const pos = g.attributes.position as THREE.BufferAttribute;
      if (!pos || pos.count > 90000) return;

      if (!g.attributes.color) {
        const cArr = new Float32Array(pos.count * 3).fill(1);
        g.setAttribute("color", new THREE.BufferAttribute(cArr, 3));
      }
      const mList = Array.isArray(o.material) ? o.material : [o.material];
      const cloned = mList.map((mm: THREE.Material) => {
        if (!mm) return mm;
        const c2 = mm.clone();
        (c2 as any).vertexColors = true;
        if ((mm as any).envMap) (c2 as any).envMap = (mm as any).envMap;
        if ((c2 as any).isMeshPhysicalMaterial && !c2.transparent) patchCarWet(c2);
        c2.needsUpdate = true;
        const pIdx = this.model.paintMats.indexOf(mm);
        if (pIdx >= 0) this.model.paintMats[pIdx] = c2;
        return c2;
      });
      o.material = Array.isArray(o.material) ? cloned : cloned[0];
      (this.model as any)._reflMats = undefined;

      o.updateMatrixWorld();
      const toLocal = new THREE.Matrix4().multiplyMatrices(invRoot, o.matrixWorld);
      this.meshes.push({
        mesh: o,
        basePos: new Float32Array(pos.array as Float32Array),
        baseCol: new Float32Array((g.attributes.color as THREE.BufferAttribute).array as Float32Array),
        toLocal,
        zone: center.z < -L * 0.2 ? "front" : center.z > L * 0.2 ? "rear" : center.x < 0 ? "left" : "right",
      });
      void W; void H;
    });
  }

  applyImpact(worldPoint: THREE.Vector3, worldNormal: THREE.Vector3, impulseSpeed: number) {
    if (impulseSpeed < 3.6) return;
    this.ensurePrepared();
    const sev = clamp((impulseSpeed - 3.5) / 22, 0.08, 1.0);
    this.totalDamage = clamp(this.totalDamage + sev * 0.26, 0, 1);

    this.model.root.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(this.model.root.matrixWorld).invert();
    const pLoc = worldPoint.clone().applyMatrix4(invRoot);
    const L = this.model.length, W = this.model.width, H = this.model.height;

    pLoc.x = clamp(pLoc.x, -W * 0.52, W * 0.52);
    pLoc.y = clamp(pLoc.y, 0.14, H * 0.95);
    pLoc.z = clamp(pLoc.z, -L * 0.52, L * 0.52);

    // Garante que o sentido do amassado sempre aponte PARA DENTRO da carroceria (nunca estufando para fora)
    const inwardCar = new THREE.Vector3(-pLoc.x, clamp((H * 0.42 - pLoc.y) * 0.35, -0.22, 0.22), -pLoc.z);
    if (inwardCar.lengthSq() < 1e-4) inwardCar.set(0, 0, -1);
    else inwardCar.normalize();
    const rawDirCar = worldNormal.clone().transformDirection(invRoot);
    if (rawDirCar.lengthSq() < 1e-4) rawDirCar.copy(inwardCar);
    else rawDirCar.normalize();
    if (rawDirCar.dot(inwardCar) < 0) rawDirCar.negate();
    const dirCar = rawDirCar.lerp(inwardCar, 0.32).normalize();
    const dirInWorld = dirCar.clone().transformDirection(this.model.root.matrixWorld).normalize();
    const launchOutWorld = dirInWorld.clone().negate();

    // Atualiza dano por zona
    if (pLoc.z < -L * 0.22) {
      this.zoneDamage.front = clamp(this.zoneDamage.front + sev * 0.45, 0, 1);
      this.zoneDamage.hood = clamp(this.zoneDamage.hood + sev * 0.35, 0, 1);
      const sideIdx = pLoc.x < 0 ? 0 : 1;
      if (this.zoneDamage.front > 0.42 && Math.abs(pLoc.x) > W * 0.18) this.brokenHead[sideIdx] = true;
    } else if (pLoc.z > L * 0.22) {
      this.zoneDamage.rear = clamp(this.zoneDamage.rear + sev * 0.45, 0, 1);
      this.zoneDamage.trunk = clamp(this.zoneDamage.trunk + sev * 0.35, 0, 1);
      const sideIdx = pLoc.x < 0 ? 0 : 1;
      if (this.zoneDamage.rear > 0.42 && Math.abs(pLoc.x) > W * 0.18) this.brokenTail[sideIdx] = true;
    }
    if (pLoc.x < -W * 0.25) {
      if (pLoc.z < L * 0.05) this.zoneDamage.fl = clamp(this.zoneDamage.fl + sev * 0.45, 0, 1);
      else this.zoneDamage.rl = clamp(this.zoneDamage.rl + sev * 0.45, 0, 1);
    } else if (pLoc.x > W * 0.25) {
      if (pLoc.z < L * 0.05) this.zoneDamage.fr = clamp(this.zoneDamage.fr + sev * 0.45, 0, 1);
      else this.zoneDamage.rr = clamp(this.zoneDamage.rr + sev * 0.45, 0, 1);
    }

    // Entorta a roda e suspensão próximas em batidas laterais/frontais fortes
    if (sev > 0.18 && this.model.wheels.length) {
      for (let wi = 0; wi < Math.min(4, this.model.wheels.length); wi++) {
        const wNode = this.model.wheels[wi];
        const dw = Math.hypot(pLoc.x - wNode.pos.x, pLoc.z - wNode.pos.z);
        if (dw < 1.42) {
          const wHit = (1 - dw / 1.42) * sev * 1.15;
          const dirSign = wNode.left ? 1 : -1;
          this.wheelBend[wi] = clamp(this.wheelBend[wi] + dirSign * wHit, -1, 1);
        }
      }
    }

    // Desalinhamento, emperramento e desprendimento real de capô, portas e porta-malas em batidas fortes
    if (this.model.panels) {
      for (const p of this.model.panels) {
        if (p.detached) continue;
        const zd = (this.zoneDamage as any)[p.name] || (p.name === "hood" ? this.zoneDamage.front : p.name === "trunk" ? this.zoneDamage.rear : 0);
        p.bent = clamp(zd * 1.15, 0, 1);
        if (zd > 0.58) p.jammed = true;
        const detachThr = p.name === "hood" ? 0.80 : p.name === "trunk" ? 0.85 : 0.90;
        const nearHit = (p.name === "hood" && pLoc.z < -L * 0.12) || (p.name === "trunk" && pLoc.z > L * 0.12) || (p.name !== "hood" && p.name !== "trunk" && p.zonePos.distanceTo(pLoc) < 1.35);
        if (nearHit && (zd > detachThr || (sev > 0.58 && zd > 0.62)) && this.debris.length < 7) {
          p.detached = true;
          p.open = false;
          const wp = p.pivot.getWorldPosition(new THREE.Vector3());
          const wq = p.pivot.getWorldQuaternion(new THREE.Quaternion());
          this.scene.add(p.pivot);
          p.pivot.position.copy(wp);
          p.pivot.quaternion.copy(wq);
          const launch = launchOutWorld.clone().multiplyScalar(3.5 + sev * 5.5).add(new THREE.Vector3((Math.random() - 0.5) * 2.5, 2.8 + sev * 2.4, (Math.random() - 0.5) * 2.5));
          this.debris.push({
            mesh: p.pivot,
            vel: launch,
            ang: new THREE.Vector3((Math.random() - 0.5) * 7, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 7),
            life: 5.5,
          });
        }
      }
    }

    // Rachaduras nos vidros conforme dano acumulado
    if (this.glassOverlayMat) {
      const glassDmg = Math.max(this.zoneDamage.front, this.zoneDamage.roof, (this.zoneDamage.fl + this.zoneDamage.fr) * 0.7);
      if (glassDmg > 0.28) {
        if (!this.glassOverlayMat.map) {
          this.glassOverlayMat.map = getCrackTex();
          this.glassOverlayMat.needsUpdate = true;
        }
        this.glassOverlayMat.opacity = clamp(0.36 + glassDmg * 0.48, 0.34, 0.85);
        this.glassOverlayMat.roughness = clamp(0.04 + glassDmg * 0.38, 0.02, 0.45);
      }
    }

    // Desalinhamento e desprendimento de peças soltáveis (espelhos / spoilers / para-choques)
    for (const d of this.detachable) {
      if (d.detached) continue;
      const zd = this.zoneDamage[d.zone];
      if (zd > 0.25) {
        d.mesh.rotation.set(d.baseRot.x + (zd - 0.25) * 0.14, d.baseRot.y + (Math.random() - 0.5) * 0.1 * zd, d.baseRot.z + (zd - 0.25) * 0.18);
      }
      if (zd > 0.68 && Math.random() < 0.72 && this.debris.length < 7) {
        d.detached = true;
        const wp = d.mesh.getWorldPosition(new THREE.Vector3());
        const wq = d.mesh.getWorldQuaternion(new THREE.Quaternion());
        this.scene.add(d.mesh);
        d.mesh.position.copy(wp); d.mesh.quaternion.copy(wq);
        this.debris.push({
          mesh: d.mesh,
          vel: launchOutWorld.clone().multiplyScalar(3 + Math.random() * 4).add(new THREE.Vector3(0, 2.5 + Math.random() * 2, 0)),
          ang: new THREE.Vector3((Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6),
          life: 6.0,
        });
      }
    }

    // Deformação estrutural severa realista sempre PARA DENTRO (vincos côncavos no capô/para-lama/laterais e descascado metálico)
    const radius = 0.64 + sev * 0.96;
    const rad2 = radius * radius;
    const maxDent = 0.36 + sev * 0.48;
    const vt = new THREE.Vector3(), vtCar = new THREE.Vector3(), invLocal = new THREE.Matrix4(), toCar = new THREE.Matrix4();
    const frontCrush = pLoc.z < -L * 0.14;

    for (const dm of this.meshes) {
      const g = dm.mesh.geometry;
      const pos = g.attributes.position as THREE.BufferAttribute;
      const col = g.attributes.color as THREE.BufferAttribute | undefined;
      dm.mesh.updateMatrixWorld(true);
      invLocal.copy(dm.mesh.matrixWorld).invert();
      toCar.multiplyMatrices(invRoot, dm.mesh.matrixWorld);
      const pMesh = worldPoint.clone().applyMatrix4(invLocal);
      const dirMesh = dirInWorld.clone().transformDirection(invLocal).normalize();
      let changed = false;

      for (let i = 0; i < pos.count; i++) {
        vt.fromBufferAttribute(pos, i);
        const dx = vt.x - pMesh.x, dy = vt.y - pMesh.y, dz = vt.z - pMesh.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > rad2) continue;

        vtCar.copy(vt).applyMatrix4(toCar);
        // Protege o habitáculo dos ocupantes para não invadir bancos/piloto
        if (Math.abs(vtCar.x) < W * 0.28 && vtCar.z > -L * 0.06 && vtCar.z < L * 0.22 && vtCar.y > H * 0.44) continue;

        const d = Math.sqrt(d2);
        const falloff = 1 - d / radius;
        const smooth = falloff * falloff * (3 - 2 * falloff);
        const fold1 = Math.sin(vtCar.x * 26 + vtCar.z * 21);
        const fold2 = Math.abs(Math.sin(vtCar.z * 38 + vtCar.y * 19));
        const crinkle = clamp(0.68 + 0.26 * fold1 + 0.20 * (fold2 - 0.5), 0.35, 1.25);
        const push = Math.min(maxDent, maxDent * smooth * crinkle * 0.78);

        const ox = dm.basePos[i * 3], oy = dm.basePos[i * 3 + 1], oz = dm.basePos[i * 3 + 2];
        vt.addScaledVector(dirMesh, push);
        // Dobramento em vinco côncavo adicional em impactos frontais no capô e para-lamas (sempre para dentro)
        if (frontCrush && vtCar.z > -L * 0.44 && vtCar.z < -L * 0.06 && vtCar.y > H * 0.42) {
          vt.addScaledVector(dirMesh, smooth * sev * 0.11 * fold2);
        }
        const totDisp = Math.hypot(vt.x - ox, vt.y - oy, vt.z - oz);
        if (totDisp > maxDent) {
          const k = maxDent / totDisp;
          vt.set(ox + (vt.x - ox) * k, oy + (vt.y - oy) * k, oz + (vt.z - oz) * k);
        }
        pos.setXYZ(i, vt.x, vt.y, vt.z);
        if (col) {
          // Chapa metálica exposta + vincos profundos escuros nas dobras do amassado
          const creaseDark = fold2 > 0.72 ? 0.12 : 0.28;
          const scratch = clamp(smooth * (0.52 + 0.48 * Math.abs(Math.sin(vtCar.x * 33 + vtCar.z * 25))), 0, 1);
          const rC = lerp(col.getX(i), creaseDark, scratch * 0.82);
          const gC = lerp(col.getY(i), creaseDark, scratch * 0.82);
          const bC = lerp(col.getZ(i), creaseDark + 0.02, scratch * 0.82);
          col.setXYZ(i, rC, gC, bC);
        }
        changed = true;
      }

      if (changed) {
        pos.needsUpdate = true;
        if (col) col.needsUpdate = true;
        if (!g.index) smoothBodyNormals(g, 38, true);
        else g.computeVertexNormals();
      }
    }
  }

  updateDebris(dt: number, heightAt: (x: number, z: number) => number) {
    for (let i = this.debris.length - 1; i >= 0; i--) {
      const db = this.debris[i];
      db.life -= dt;
      if (db.life <= 0) {
        this.scene.remove(db.mesh);
        this.debris.splice(i, 1);
        continue;
      }
      db.vel.y -= 9.81 * dt;
      db.mesh.position.addScaledVector(db.vel, dt);
      db.mesh.rotation.x += db.ang.x * dt;
      db.mesh.rotation.y += db.ang.y * dt;
      db.mesh.rotation.z += db.ang.z * dt;
      const g = heightAt(db.mesh.position.x, db.mesh.position.z) + 0.08;
      if (db.mesh.position.y < g) {
        db.mesh.position.y = g;
        db.vel.y *= -0.25;
        db.vel.x *= 0.82; db.vel.z *= 0.82;
        db.ang.multiplyScalar(0.8);
      }
    }
  }
}
