import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { world, ROAD_HW, type RoadType, fieldsAt, type Fields } from './world';
import { patchAtmos } from './atmosphere';
import { U } from '../shaders';
import { roadTextures, ROAD_TILE_LEN, signTexture, acgTex } from './textures';
import { mulberry } from './noise';

const LIFT_VERT = `
  vec4 wpR = modelMatrix * vec4(transformed, 1.0);
  vWPosR = wpR.xyz;
  vWetR = aWet;
  vRoadUv = uv;
  float ddR = length(wpR.xyz - cameraPosition);
  transformed.y += 0.055 + smoothstep(65.0, 900.0, ddR) * 0.50;
`;

function roadMaterial(type: RoadType, detail: THREE.Texture) {
  const t = roadTextures(type);
  const paved = type !== 'dirt';
  const acgCol = acgTex(paved ? 'asphalt_col' : 'dirt_col', true);
  const acgNrm = acgTex(paved ? 'asphalt_nrm' : 'dirt_nrm', false);
  const acgRgh = acgTex(paved ? 'asphalt_rgh' : 'dirt_rgh', false);
  const mat = new THREE.MeshStandardMaterial({
    map: t.map, bumpMap: t.data, bumpScale: type === 'dirt' ? 1.8 : 1.15, roughnessMap: t.data, roughness: 1, metalness: 0,
    transparent: t.hasAlpha, depthWrite: !t.hasAlpha, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.tDetail = { value: detail };
    shader.uniforms.tAcgCol = { value: acgCol };
    shader.uniforms.tAcgNrm = { value: acgNrm };
    shader.uniforms.tAcgRgh = { value: acgRgh };
    shader.uniforms.uWet = U.uWet;
    shader.uniforms.uPud = U.uPud;
    patchAtmos(shader);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aWet; varying vec3 vWPosR; varying float vWetR; varying vec2 vRoadUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + LIFT_VERT);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tDetail, tAcgCol, tAcgNrm, tAcgRgh; uniform float uWet, uPud; varying vec3 vWPosR; varying float vWetR; varying vec2 vRoadUv;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec2 wUvR = vWPosR.xz * ${paved ? '0.52' : '0.42'};
        vec2 wUvMacroR = vec2(vWPosR.x * 0.8 - vWPosR.z * 0.6, vWPosR.x * 0.6 + vWPosR.z * 0.8) * 0.11;
        vec3 acgSample = mix(texture2D(tAcgCol, wUvR).rgb, texture2D(tAcgCol, wUvMacroR).rgb, 0.35);
        float acgRoughSample = mix(texture2D(tAcgRgh, wUvR).r, texture2D(tAcgRgh, wUvMacroR).r, 0.35);
        float macro = texture2D(tDetail, vWPosR.xz * 0.011).g;
        float fineR = texture2D(tDetail, vWPosR.xz * 0.27).r;
        float rutL = exp(-pow((vRoadUv.x - 0.18) / 0.068, 2.0)) + exp(-pow((vRoadUv.x - 0.32) / 0.068, 2.0));
        float rutR = exp(-pow((vRoadUv.x - 0.68) / 0.068, 2.0)) + exp(-pow((vRoadUv.x - 0.82) / 0.068, 2.0));
        float trackWorn = clamp(rutL + rutR, 0.0, 1.0);
        float shoulderEdge = 1.0 - smoothstep(0.0, 0.065, vRoadUv.x) * smoothstep(1.0, 0.935, vRoadUv.x);
        float paintKeep = smoothstep(0.32, 0.56, dot(diffuseColor.rgb, vec3(0.35, 0.45, 0.20)));
        diffuseColor.rgb = mix(mix(diffuseColor.rgb, acgSample * ${paved ? '0.92' : '1.05'}, ${paved ? '0.46' : '0.62'}), diffuseColor.rgb, paintKeep * 0.86);
        diffuseColor.rgb *= (0.84 + 0.32 * macro) * (0.94 + 0.12 * fineR);
        diffuseColor.rgb *= 1.0 - trackWorn * ${type === 'dirt' ? '0.06' : '0.10'} - shoulderEdge * 0.12;
        float effWetR = clamp(max(vWetR, uWet * ${type === 'dirt' ? '0.85' : '0.96'}), 0.0, 1.0);
        diffuseColor.rgb *= mix(1.0, ${type === 'dirt' ? '0.62' : '0.66'}, effWetR * 0.56);
        float pnR = texture2D(tDetail, vWPosR.xz * 0.0085 + 0.37).b * 0.7 + texture2D(tDetail, vWPosR.xz * 0.031).b * 0.3;
        float pudR = smoothstep(0.55, 0.63, pnR) * max(smoothstep(0.28, 0.72, vWetR), uPud * 0.92);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.44, pudR);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp(mix(roughnessFactor, acgRoughSample, 0.68) * (0.88 + 0.24 * fineR) + shoulderEdge * 0.08, 0.36, 0.98);
        roughnessFactor = mix(roughnessFactor, ${type === 'dirt' ? '0.68' : '0.44'}, trackWorn * 0.56);
        roughnessFactor = mix(roughnessFactor, ${type === 'dirt' ? '0.42' : '0.26'}, effWetR * 0.68);
        roughnessFactor = mix(roughnessFactor, 0.035, pudR);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          float nFadeR = 1.0 - smoothstep(22.0, 92.0, length(vViewPosition));
          vec3 rnA = texture2D(tAcgNrm, wUvR).xyz * 2.0 - 1.0;
          vec3 rnW = (viewMatrix * vec4(rnA.x, 0.0, -rnA.y, 0.0)).xyz;
          normal = normalize(normal + rnW * (${paved ? '0.56' : '0.68'} * nFadeR * (1.0 - pudR * 0.9)));
        }`);
  };
  mat.customProgramCacheKey = () => 'tx_road_acg_' + (paved ? 'paved' : 'dirt');
  return mat;
}

function ribbon(type: RoadType) {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], wet: number[] = [], idx: number[] = [];
  const paved = type !== 'dirt';
  for (const r of world.roads) {
    if (r.type !== type) continue;
    const base = pos.length / 3;
    const stride = paved ? 4 : 2;
    for (let i = 0; i < r.n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(r.n - 1, i + 1);
      let tx = r.x[b] - r.x[a], tz = r.z[b] - r.z[a];
      const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      const nx = -tz, nz = tx;
      const v = r.s[i] / ROAD_TILE_LEN;
      if (paved) {
        const skW = r.bridge[i] ? r.hw + 0.05 : r.hw + 1.15;
        const skDrop = r.bridge[i] ? -0.08 : -0.32;
        pos.push(
          r.x[i] + nx * skW, r.y[i] + skDrop, r.z[i] + nz * skW,
          r.x[i] + nx * r.hw, r.y[i], r.z[i] + nz * r.hw,
          r.x[i] - nx * r.hw, r.y[i], r.z[i] - nz * r.hw,
          r.x[i] - nx * skW, r.y[i] + skDrop, r.z[i] - nz * skW
        );
        nor.push(nx * 0.3, 0.95, nz * 0.3, 0, 1, 0, 0, 1, 0, -nx * 0.3, 0.95, -nz * 0.3);
        uv.push(0.01, v, 0, v, 1, v, 0.99, v);
        wet.push(r.wet[i], r.wet[i], r.wet[i], r.wet[i]);
        if (i < r.n - 1) {
          const k = base + i * stride;
          idx.push(
            k, k + stride, k + 1, k + 1, k + stride, k + stride + 1,
            k + 1, k + stride + 1, k + 2, k + 2, k + stride + 1, k + stride + 2,
            k + 2, k + stride + 2, k + 3, k + 3, k + stride + 2, k + stride + 3
          );
        }
      } else {
        pos.push(r.x[i] + nx * r.hw, r.y[i], r.z[i] + nz * r.hw, r.x[i] - nx * r.hw, r.y[i], r.z[i] - nz * r.hw);
        nor.push(0, 1, 0, 0, 1, 0);
        uv.push(0, v, 1, v);
        wet.push(r.wet[i], r.wet[i]);
        if (i < r.n - 1) {
          const k = base + i * 2;
          idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
        }
      }
    }
  }
  if (!idx.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aWet', new THREE.Float32BufferAttribute(wet, 1));
  g.setIndex(idx);
  return g;
}

function box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, yaw: number) {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  g.rotateY(yaw);
  g.translate(cx, cy, cz);
  return g;
}

export type AddColliderFn = (x: number, z: number, r: number, kind?: number) => void;

interface RoadSector {
  obj: THREE.Object3D;
  sphere: THREE.Sphere;
  maxDist: number;
  shadowDist: number;
  canCast: boolean;
}

export class Roads {
  group = new THREE.Group();
  private sectors: RoadSector[] = [];
  private visTick = 0;
  private lastFwd = new THREE.Vector3(0, 0, -1);

  constructor(scene: THREE.Scene, detail: THREE.Texture, concrete: THREE.Texture, private addCollider?: AddColliderFn) {
    for (const type of ['interstate', 'highway', 'rural', 'dirt'] as RoadType[]) {
      const g = ribbon(type);
      if (!g) continue;
      const m = new THREE.Mesh(g, roadMaterial(type, detail));
      m.frustumCulled = false;
      m.receiveShadow = true;
      m.renderOrder = type === 'dirt' ? 2 : 1;
      this.group.add(m);
    }
    this.buildStructures(concrete);
    this.buildPoles();
    this.buildSigns();
    scene.add(this.group);
  }

  private addInstancedSectors(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    list: { m: THREE.Matrix4; x: number; y: number; z: number }[],
    maxDist: number,
    shadowDist: number,
    canCast: boolean,
  ) {
    const bySec = new Map<string, typeof list>();
    for (const item of list) {
      const key = `${Math.floor(item.x / 2048)}_${Math.floor(item.z / 2048)}`;
      let arr = bySec.get(key);
      if (!arr) { arr = []; bySec.set(key, arr); }
      arr.push(item);
    }
    for (const items of bySec.values()) {
      const im = new THREE.InstancedMesh(geo, mat, items.length);
      let minX = 1e9, minY = 1e9, minZ = 1e9, maxX = -1e9, maxY = -1e9, maxZ = -1e9;
      items.forEach((it, idx) => {
        im.setMatrixAt(idx, it.m);
        minX = Math.min(minX, it.x); maxX = Math.max(maxX, it.x);
        minY = Math.min(minY, it.y); maxY = Math.max(maxY, it.y);
        minZ = Math.min(minZ, it.z); maxZ = Math.max(maxZ, it.z);
      });
      const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5 + 5, cz = (minZ + maxZ) * 0.5;
      const rad = Math.hypot((maxX - minX) * 0.5, (maxY - minY) * 0.5, (maxZ - minZ) * 0.5) + 18;
      const sp = new THREE.Sphere(new THREE.Vector3(cx, cy, cz), rad);
      im.boundingSphere = sp;
      im.castShadow = canCast;
      im.receiveShadow = true;
      im.frustumCulled = true;
      this.group.add(im);
      this.sectors.push({ obj: im, sphere: sp, maxDist, shadowDist, canCast });
    }
  }

  private buildStructures(concrete: THREE.Texture) {
    const partSecs = new Map<string, THREE.BufferGeometry[]>();
    const railSecs = new Map<string, THREE.BufferGeometry[]>();
    const pushSec = (map: Map<string, THREE.BufferGeometry[]>, x: number, z: number, g: THREE.BufferGeometry) => {
      const key = `${Math.floor(x / 2048)}_${Math.floor(z / 2048)}`;
      let arr = map.get(key);
      if (!arr) { arr = []; map.set(key, arr); }
      arr.push(g);
    };
    for (const r of world.roads) {
      for (let i = 1; i < r.n - 1; i++) {
        const tx = r.x[i + 1] - r.x[i - 1], tz = r.z[i + 1] - r.z[i - 1];
        const l = Math.hypot(tx, tz) || 1;
        const fdx = tx / l, fdz = tz / l;
        const nx = -tz / l, nz = tx / l;
        const yaw = Math.atan2(-tz, tx);
        const br = r.bridge[i] && r.bridge[i + 1];
        if (br) {
          const w = r.hw * 2 + 1.1;
          pushSec(partSecs, r.x[i], r.z[i], box(r.x[i], r.y[i] - 0.58, r.z[i], 9.2, 1.18, w, yaw));
          for (const s of [-1, 1]) {
            const bx = r.x[i] + nx * s * (r.hw + 0.25), bz = r.z[i] + nz * s * (r.hw + 0.25);
            if (!world.isClearOfOtherRoads(bx, bz, r.id, 0.8)) continue;
            pushSec(partSecs, r.x[i], r.z[i], box(bx, r.y[i] + 0.52, bz, 9.2, 1.02, 0.52, yaw));
            if (this.addCollider) {
              for (let d = -4; d <= 4; d += 2.0) {
                const cx = bx + fdx * d, cz = bz + fdz * d;
                if (world.isClearOfOtherRoads(cx, cz, r.id, 0.8)) this.addCollider(cx, cz, 0.34, 0);
              }
            }
          }
          if (i % 4 === 0) for (const s of [-0.55, 0.55]) {
            const px = r.x[i] + nx * s * r.hw, pz = r.z[i] + nz * s * r.hw;
            const gy = world.heightAt(px, pz, 2) - 2;
            const hgt = r.y[i] - 1.15 - gy;
            if (hgt > 0.5) pushSec(partSecs, r.x[i], r.z[i], box(px, gy + hgt / 2, pz, 1.65, hgt, 1.65, yaw));
          }
        } else if (r.type !== 'dirt' && i % 2 === 0) {
          // guard-rail onde há aterro alto (nunca bloqueando estradas cruzando ou adjacentes)
          for (const s of [-1, 1]) {
            const off = r.hw + 2.0;
            const px = r.x[i] + nx * s * off, pz = r.z[i] + nz * s * off;
            if (!world.isClearOfOtherRoads(px, pz, r.id, 1.4)
              || !world.isClearOfOtherRoads(px - fdx * 7.5, pz - fdz * 7.5, r.id, 1.1)
              || !world.isClearOfOtherRoads(px + fdx * 7.5, pz + fdz * 7.5, r.id, 1.1)) continue;
            const gy = world.heightAt(px, pz, 2);
            if (r.y[i] - gy > 2.2) {
              pushSec(railSecs, px, pz, box(px, r.y[i] + 0.62, pz, 16.8, 0.32, 0.1, yaw));
              pushSec(railSecs, px, pz, box(px, r.y[i] + 0.35, pz, 0.14, 0.75, 0.14, yaw));
              if (this.addCollider) {
                for (let d = -7.5; d <= 7.5; d += 2.5) this.addCollider(px + fdx * d, pz + fdz * d, 0.28, 0);
              }
            }
          }
        }
      }
    }
    if (partSecs.size) {
      const concCol = acgTex('concrete_col', true);
      const concNrm = acgTex('concrete_nrm', false);
      const concRgh = acgTex('concrete_rgh', false);
      const bm = new THREE.MeshStandardMaterial({ color: 0xbcb8ae, roughness: 0.92, map: concCol || concrete, normalMap: concNrm, roughnessMap: concRgh });
      bm.onBeforeCompile = (s) => patchAtmos(s);
      bm.customProgramCacheKey = () => 'tx_atmos_pbr';
      for (const geos of partSecs.values()) {
        const mg = mergeGeometries(geos.map((g) => g.toNonIndexed()))!;
        mg.computeBoundingSphere();
        const m = new THREE.Mesh(mg, bm);
        m.castShadow = true; m.receiveShadow = true; m.frustumCulled = true;
        this.group.add(m);
        this.sectors.push({ obj: m, sphere: mg.boundingSphere!, maxDist: 3600, shadowDist: 340, canCast: true });
      }
    }
    if (railSecs.size) {
      const rm = new THREE.MeshStandardMaterial({ color: 0xb8bcc0, roughness: 0.42, metalness: 0.78 });
      rm.onBeforeCompile = (s) => patchAtmos(s);
      rm.customProgramCacheKey = () => 'tx_atmos_pbr';
      for (const geos of railSecs.values()) {
        const mg = mergeGeometries(geos.map((g) => g.toNonIndexed()))!;
        mg.computeBoundingSphere();
        const m = new THREE.Mesh(mg, rm);
        m.castShadow = true; m.receiveShadow = true; m.frustumCulled = true;
        this.group.add(m);
        this.sectors.push({ obj: m, sphere: mg.boundingSphere!, maxDist: 1250, shadowDist: 220, canCast: true });
      }
    }
  }

  private buildPoles() {
    const pole = mergeGeometries([
      box(0, 5.4, 0, 0.3, 10.8, 0.3, 0).toNonIndexed(),
      box(0, 10.1, 0, 0.14, 0.14, 2.6, 0).toNonIndexed(),
      box(0, 9.3, 0, 0.12, 0.12, 1.8, 0).toNonIndexed(),
    ])!;
    const poles: { m: THREE.Matrix4; x: number; y: number; z: number }[] = [];
    const wireSecs = new Map<string, number[]>();
    const rnd = mulberry(5);
    const F: Fields = { land: 0, desert: 0, forest: 0, swamp: 0, dune: 0, mount: 0, cliff: 0 };
    for (const r of world.roads) {
      if (r.type === 'interstate' || r.loop || r.type === 'dirt' && rnd() < 0.5) continue;
      const side = rnd() < 0.5 ? 1 : -1;
      const off = r.hw + 7;
      let prev: { x: number; y: number; z: number; nx: number; nz: number } | null = null;
      let next = 40;
      for (let i = 1; i < r.n - 1; i++) {
        if (r.s[i] < next) continue;
        next = r.s[i] + 52;
        const tx = r.x[i + 1] - r.x[i - 1], tz = r.z[i + 1] - r.z[i - 1], l = Math.hypot(tx, tz) || 1;
        const nx = -tz / l, nz = tx / l;
        const px = r.x[i] + nx * side * off, pz = r.z[i] + nz * side * off;
        fieldsAt(px, pz, F);
        let skip = r.bridge[i] || F.forest > 0.6 || F.land < 0.06 || !!world.cityAt(px, pz, 250) || !world.isClearOfOtherRoads(px, pz, r.id, 1.6);
        if (skip) { prev = null; continue; }
        const py = world.heightAt(px, pz, 2);
        const m = new THREE.Matrix4().compose(new THREE.Vector3(px, py - 0.3, pz), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(nx, nz) + (rnd() - 0.5) * 0.04), new THREE.Vector3(1, 0.96 + rnd() * 0.1, 1));
        poles.push({ m, x: px, y: py, z: pz });
        this.addCollider?.(px, pz, 0.22, 0);
        const cur = { x: px, y: py, z: pz, nx: nx * side, nz: nz * side };
        if (prev && Math.hypot(prev.x - px, prev.z - pz) < 70) {
          const wKey = `${Math.floor((prev.x + px) * 0.5 / 2048)}_${Math.floor((prev.z + pz) * 0.5 / 2048)}`;
          let wArr = wireSecs.get(wKey);
          if (!wArr) { wArr = []; wireSecs.set(wKey, wArr); }
          for (const o of [-1, 0, 1]) {
            const hy = o === 0 ? 10.4 : 10.1;
            const ox = o * 1.1;
            // fio com catenária (offset lateral ao longo do eixo da cruzeta)
            const ax = prev.x + prev.nx * ox, az = prev.z + prev.nz * ox;
            const bx = cur.x + cur.nx * ox, bz = cur.z + cur.nz * ox;
            let lx = ax, ly = prev.y + hy - 0.3, lz = az;
            for (let k = 1; k <= 5; k++) {
              const t = k / 5;
              const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
              const y = prev.y + hy - 0.3 + (cur.y - prev.y) * t - 1.3 * 4 * t * (1 - t);
              wArr.push(lx, ly, lz, x, y, z);
              lx = x; ly = y; lz = z;
            }
          }
        }
        prev = cur;
      }
    }
    if (poles.length) {
      const pm = new THREE.MeshStandardMaterial({ color: 0x5a4636, roughness: 0.92 });
      pm.onBeforeCompile = (s) => patchAtmos(s);
      pm.customProgramCacheKey = () => 'tx_atmos_pbr';
      this.addInstancedSectors(pole, pm, poles, 1350, 260, true);
    }
    if (wireSecs.size) {
      const wMat = new THREE.LineBasicMaterial({ color: 0x14130f, fog: false });
      for (const wires of wireSecs.values()) {
        if (!wires.length) continue;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3));
        g.computeBoundingSphere();
        const ln = new THREE.LineSegments(g, wMat);
        ln.frustumCulled = true;
        this.group.add(ln);
        this.sectors.push({ obj: ln, sphere: g.boundingSphere!, maxDist: 880, shadowDist: 0, canCast: false });
      }
    }
  }

  private buildSigns() {
    const mk = (kind: 'speed' | 'green' | 'mile', text: string) => {
      const plane = new THREE.PlaneGeometry(1.1, 1.1); plane.translate(0, 2.7, 0.06);
      const pole = new THREE.BoxGeometry(0.1, 3.2, 0.1); pole.translate(0, 1.6, 0);
      const puv = pole.getAttribute('uv') as THREE.BufferAttribute;
      for (let i = 0; i < puv.count; i++) puv.setXY(i, 0.02, 0.02);
      const g = mergeGeometries([plane, pole])!;
      const sm = new THREE.MeshStandardMaterial({ map: signTexture(kind, text), roughness: 0.42, metalness: 0.18, side: THREE.DoubleSide });
      sm.onBeforeCompile = (s) => patchAtmos(s);
      sm.customProgramCacheKey = () => 'tx_atmos_pbr';
      return { geo: g, mat: sm, list: [] as { m: THREE.Matrix4; x: number; y: number; z: number }[] };
    };
    const S = { speed: mk('speed', '75'), mile: mk('mile', '88'), green: mk('green', 'EXIT 12') };
    const up = new THREE.Vector3(0, 1, 0);
    let seed = 1;
    for (const r of world.roads) {
      if (r.type === 'dirt' || r.loop) continue;
      let nextSp = 500 + (seed++ * 311) % 400, nextMile = 900, nextG = 2500;
      for (let i = 1; i < r.n - 1; i++) {
        const tx = r.x[i + 1] - r.x[i - 1], tz = r.z[i + 1] - r.z[i - 1], l = Math.hypot(tx, tz) || 1;
        const nx = -tz / l, nz = tx / l;
        if (r.bridge[i] || world.cityAt(r.x[i], r.z[i], 300)) continue;
        const place = (kind: 'speed' | 'green' | 'mile', side: number, off: number) => {
          const px = r.x[i] + nx * side * (r.hw + off), pz = r.z[i] + nz * side * (r.hw + off);
          if (!world.isClearOfOtherRoads(px, pz, r.id, 1.3)) return;
          const py = world.heightAt(px, pz, 2);
          // face aos motoristas: lado esquerdo (+n) -> tráfego contrário
          const dirx = side > 0 ? -tx / l : tx / l, dirz = side > 0 ? -tz / l : tz / l;
          const q = new THREE.Quaternion().setFromAxisAngle(up, Math.atan2(-dirx, -dirz));
          S[kind].list.push({ m: new THREE.Matrix4().compose(new THREE.Vector3(px, py, pz), q, new THREE.Vector3(1, 1, 1)), x: px, y: py, z: pz });
          this.addCollider?.(px, pz, 0.16, 0);
        };
        if (r.s[i] > nextSp) { nextSp = r.s[i] + 1800; place('speed', -1, 3.2); place('speed', 1, 3.2); }
        if (r.s[i] > nextMile) { nextMile = r.s[i] + 1609; place('mile', -1, 2.4); }
        if (r.type === 'interstate' || r.type === 'highway') if (r.s[i] > nextG) { nextG = r.s[i] + 7000; place('green', -1, 5); place('green', 1, 5); }
      }
    }
    for (const k of Object.keys(S) as (keyof typeof S)[]) {
      const s = S[k];
      if (!s.list.length) continue;
      this.addInstancedSectors(s.geo, s.mat, s.list, k === 'green' ? 1150 : 720, 115, true);
    }
  }

  update(cam: THREE.Vector3, frustum?: THREE.Frustum, camFwd?: THREE.Vector3, viewDistMul = 1) {
    const rotChanged = camFwd && camFwd.dot(this.lastFwd) < 0.992;
    if (!rotChanged && (this.visTick++ & 1) !== 0) return;
    if (camFwd) this.lastFwd.copy(camFwd);
    const fx = camFwd ? camFwd.x : 0, fz = camFwd ? camFwd.z : -1;
    const hasFwd = !!(camFwd && (fx !== 0 || fz !== 0));
    for (let i = 0; i < this.sectors.length; i++) {
      const sc = this.sectors[i];
      const sp = sc.sphere;
      const dx = sp.center.x - cam.x, dz = sp.center.z - cam.z;
      const dEdge = Math.hypot(dx, dz) - sp.radius;
      let vis = dEdge <= sc.maxDist * viewDistMul;
      if (vis && dEdge > 95) {
        if (hasFwd && dx * fx + dz * fz < -sp.radius - 85) vis = false;
        else if (frustum && !frustum.intersectsSphere(sp)) vis = false;
      }
      if (sc.obj.visible !== vis) sc.obj.visible = vis;
      if (sc.canCast) {
        const cast = vis && dEdge <= sc.shadowDist;
        if (sc.obj.castShadow !== cast) sc.obj.castShadow = cast;
      }
    }
  }

  dispose() {
    this.group.traverse((o: any) => { if (o.geometry) o.geometry.dispose(); });
  }
}

export { ROAD_HW };
