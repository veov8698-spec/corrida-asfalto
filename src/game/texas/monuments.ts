import * as THREE from 'three';
import { world, HX, HZ, fieldsAt, newSample } from './world';
import { patchAtmos, ATM } from './atmosphere';
import { acgTex, pbrTex } from './textures';
import { mulberry, fbm, smoothstep, clamp } from './noise';

interface ButteSpec {
  x: number;
  z: number;
  baseY: number;
  rx: number;
  rz: number;
  height: number;
  flatTop: number;
  seed: number;
  spire: boolean;
  yaw: number;
}

/**
 * Paisagem Monumental AAA (estilo Monument Valley / Hunts Mesa):
 * - Anel perimetral colossal (13..24 km) com mesas estratificadas, buttes, agulhas e cânions ao redor de todo o horizonte.
 * - Formações icônicas no deserto aberto em zonas 100% livres de estradas, cidades, rios e lagos.
 * - Mesclado em um único draw call estático com shader PBR triplanar de arenito vermelho estratificado + atmosfera.
 */
export class MonumentalVista {
  group = new THREE.Group();
  mesh: THREE.Mesh | null = null;
  count = 0;
  innerFormations: { x: number; z: number; r: number }[] = [];

  build(scene: THREE.Scene, detailTex: THREE.Texture, addCol?: (x: number, z: number, r: number, kind?: number) => void) {
    const specs: ButteSpec[] = [];
    const rnd = mulberry(202607);
    const smp = newSample();
    const F = { land: 0, desert: 0, forest: 0, swamp: 0, dune: 0, mount: 0, cliff: 0 };

    // 1. Anel Monumental de Horizonte (360° ao redor do mapa, fora da malha jogável ±12x7 km)
    const ringCount = 54;
    for (let i = 0; i < ringCount; i++) {
      const a = (i / ringCount) * Math.PI * 2 + (rnd() - 0.5) * 0.07;
      const ca = Math.cos(a), sa = Math.sin(a);
      // Evita o golfo/oceano no extremo sudeste onde land == 0 se estende ao mar
      const edgeScale = 1.16 + rnd() * 0.52;
      const x = ca * (HX + 1900) * edgeScale;
      const z = sa * (HZ + 1900) * edgeScale;
      fieldsAt(clamp(x, -HX + 200, HX - 200), clamp(z, -HZ + 200, HZ - 200), F);
      if (F.land < 0.08 && ca > 0.25 && sa > 0.25) continue;

      const isGrandMesa = i % 3 === 0;
      const isMitten = i % 5 === 1;
      const rx = isGrandMesa ? 1150 + rnd() * 1350 : isMitten ? 420 + rnd() * 340 : 650 + rnd() * 680;
      const rz = isGrandMesa ? 780 + rnd() * 920 : rx * (0.68 + rnd() * 0.45);
      const height = isGrandMesa ? 680 + rnd() * 580 : isMitten ? 540 + rnd() * 420 : 480 + rnd() * 520;
      const baseY = Math.max(-12, world.heightAt(clamp(x, -HX, HX), clamp(z, -HZ, HZ), 16) - 28);
      specs.push({
        x,
        z,
        baseY,
        rx,
        rz,
        height,
        flatTop: isGrandMesa ? 0.62 + rnd() * 0.16 : 0.42 + rnd() * 0.18,
        seed: 100 + i * 17,
        spire: isMitten,
        yaw: rnd() * Math.PI * 2,
      });
    }

    // Segunda camada ultra-distante de cordilheiras colossais para profundidade infinita (20..29 km)
    const farCount = 32;
    for (let i = 0; i < farCount; i++) {
      const a = ((i + 0.5) / farCount) * Math.PI * 2 + (rnd() - 0.5) * 0.08;
      const ca = Math.cos(a), sa = Math.sin(a);
      if (ca > 0.30 && sa > 0.30) continue; // preserva horizonte oceânico limpo a sudeste
      const distMul = 1.72 + rnd() * 0.42;
      const x = ca * (HX + 2400) * distMul;
      const z = sa * (HZ + 2400) * distMul;
      specs.push({
        x,
        z,
        baseY: -20,
        rx: 1850 + rnd() * 1600,
        rz: 1200 + rnd() * 1100,
        height: 920 + rnd() * 760,
        flatTop: 0.54 + rnd() * 0.22,
        seed: 900 + i * 23,
        spire: false,
        yaw: a + Math.PI * 0.5 + (rnd() - 0.5) * 0.4,
      });
    }

    // 2. Buttes e Mesas Rochosas no Plano Intermediário do Mundo (100% fora de estradas, cidades e rios)
    let placedInner = 0;
    for (let attempt = 0; attempt < 420 && placedInner < 22; attempt++) {
      const x = (rnd() * 2 - 1) * (HX - 950);
      const z = (rnd() * 2 - 1) * (HZ - 850);
      fieldsAt(x, z, F);
      // Concentra nas regiões áridas, desérticas e de planalto/cânion preservando florestas densas e pântanos
      if (F.land < 0.25 || (F.desert < 0.22 && F.mount < 0.18)) continue;
      if (F.swamp > 0.15) continue;
      const isMesa = rnd() < 0.42;
      const rx = isMesa ? 145 + rnd() * 135 : 78 + rnd() * 75;
      const rz = rx * (0.70 + rnd() * 0.42);
      const maxR = Math.max(rx, rz);

      // Checagem rigorosa de segurança em múltiplos pontos: longe de qualquer estrada, cidade, casa do jogador, rio ou lago
      if (world.cityAt(x, z, maxR + 180)) continue;
      if (world.playerHome && Math.hypot(x - world.playerHome.x, z - world.playerHome.z) < maxR + 420) continue;
      world.sample(x, z, 4, smp);
      if (smp.roadD < maxR + 95 || smp.riverN < 3.2 || smp.lakeQ < 2.4) continue;

      let clear = true;
      for (let k = 0; k < 8; k++) {
        const ang = (k / 8) * Math.PI * 2;
        const px = x + Math.cos(ang) * (maxR * 0.88);
        const pz = z + Math.sin(ang) * (maxR * 0.88);
        world.sample(px, pz, 4, smp);
        if (smp.roadD < 52 || smp.riverN < 2.2 || smp.lakeQ < 1.8 || world.cityAt(px, pz, 90)) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;
      for (const prev of this.innerFormations) {
        if (Math.hypot(x - prev.x, z - prev.z) < maxR + prev.r + 280) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;

      const baseY = world.heightAt(x, z, 4) - 6;
      const height = isMesa ? 135 + rnd() * 145 : 115 + rnd() * 130;
      const spire = !isMesa && rnd() < 0.55;
      specs.push({
        x,
        z,
        baseY,
        rx,
        rz,
        height,
        flatTop: isMesa ? 0.56 + rnd() * 0.14 : 0.36 + rnd() * 0.14,
        seed: 2200 + attempt * 13,
        spire,
        yaw: rnd() * Math.PI * 2,
      });
      const colRadius = Math.min(rx, rz) * 0.72;
      this.innerFormations.push({ x, z, r: maxR });
      if (addCol) addCol(x, z, colRadius, 0);
      placedInner++;
    }

    const pos: number[] = [];
    const nor: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];

    for (const s of specs) {
      const segA = s.rx > 500 ? 36 : 28;
      const segR = 8;
      // Perfil radial de Monument Valley: saia suave de erosão (talus 0..0.38) -> paredão vertical canelado (0.38..0.88) -> topo plano de mesa (0.88..1.0)
      const rings = [1.08, 0.86, 0.68, 0.54, 0.48, 0.43, 0.34, 0.16, 0.0];
      const baseV = pos.length / 3;
      const ca = Math.cos(s.yaw), sa = Math.sin(s.yaw);

      const gridX = new Float32Array((segR + 1) * (segA + 1));
      const gridY = new Float32Array((segR + 1) * (segA + 1));
      const gridZ = new Float32Array((segR + 1) * (segA + 1));
      const gridAO = new Float32Array((segR + 1) * (segA + 1));

      for (let r = 0; r <= segR; r++) {
        const radFrac = rings[r];
        for (let j = 0; j <= segA; j++) {
          const jj = j % segA;
          const th = (jj / segA) * Math.PI * 2;
          const cth = Math.cos(th), sth = Math.sin(th);
          // Silhueta irregular com fendas verticais, contrafortes e agulhas ("Mittens")
          const lobe = 1.0
            + 0.22 * fbm(cth * 1.8 + s.seed, sth * 1.8 - s.seed, 3, s.seed)
            + 0.11 * Math.sin(th * 5.0 + s.seed)
            + 0.06 * Math.cos(th * 11.0 - s.seed * 0.7);
          const flute = 1.0 + 0.055 * Math.sin(th * 19.0 + s.seed * 1.3) * smoothstep(0.85, 0.42, radFrac);
          const rr = radFrac * lobe * flute;

          // Perfil de elevação geológico: talude côncavo na base + escarpa íngreme + platô rochoso
          let hNorm = 0;
          if (radFrac > 0.54) {
            const t = clamp((1.08 - radFrac) / (1.08 - 0.54), 0, 1);
            hNorm = Math.pow(t, 1.85) * 0.34;
          } else if (radFrac > 0.42) {
            const t = clamp((0.54 - radFrac) / (0.54 - 0.42), 0, 1);
            hNorm = 0.34 + smoothstep(0, 1, t) * 0.60;
          } else {
            const t = clamp((0.42 - radFrac) / 0.42, 0, 1);
            const capNoise = (fbm(cth * 2.4, sth * 2.4, 2, s.seed + 5) - 0.5) * 0.06;
            hNorm = 0.94 + t * 0.06 + capNoise;
          }
          // Pináculo lateral estilo Mitten Butte
          if (s.spire && cth > 0.45 && radFrac > 0.36 && radFrac < 0.76) {
            const spMask = smoothstep(0.45, 0.85, cth) * (1 - Math.abs(radFrac - 0.56) / 0.20);
            hNorm = Math.max(hNorm, 0.32 + clamp(spMask, 0, 1) * 0.62);
          }
          if (r === 0) hNorm = -0.04;

          const lx = cth * s.rx * rr;
          const lz = sth * s.rz * rr;
          const wx = s.x + lx * ca - lz * sa;
          const wz = s.z + lx * sa + lz * ca;
          const wy = s.baseY + hNorm * s.height;

          const gi = r * (segA + 1) + j;
          gridX[gi] = wx;
          gridY[gi] = wy;
          gridZ[gi] = wz;
          // Oclusão ambiental suave no pé da escarpa e nas fendas profundas
          const talusCrease = 1.0 - 0.20 * Math.exp(-Math.pow((radFrac - 0.54) / 0.10, 2));
          gridAO[gi] = clamp(talusCrease * (0.82 + 0.18 * clamp(hNorm, 0, 1)), 0.68, 1.0);
        }
      }

      for (let r = 0; r <= segR; r++) {
        for (let j = 0; j <= segA; j++) {
          const gi = r * (segA + 1) + j;
          const rPrev = Math.max(0, r - 1), rNext = Math.min(segR, r + 1);
          const jPrev = j === 0 ? segA - 1 : j - 1;
          const jNext = j === segA ? 1 : j + 1;
          const iR0 = rPrev * (segA + 1) + j, iR1 = rNext * (segA + 1) + j;
          const iA0 = r * (segA + 1) + jPrev, iA1 = r * (segA + 1) + jNext;

          const ux = gridX[iA1] - gridX[iA0], uy = gridY[iA1] - gridY[iA0], uz = gridZ[iA1] - gridZ[iA0];
          const vx = gridX[iR0] - gridX[iR1], vy = gridY[iR0] - gridY[iR1], vz = gridZ[iR0] - gridZ[iR1];
          let nx = uy * vz - uz * vy;
          let ny = uz * vx - ux * vz;
          let nz = ux * vy - uy * vx;
          if (r === segR) { nx = 0; ny = 1; nz = 0; }
          const nl = Math.hypot(nx, ny, nz) || 1;
          pos.push(gridX[gi], gridY[gi], gridZ[gi]);
          nor.push(nx / nl, ny / nl, nz / nl);
          const ao = gridAO[gi];
          col.push(ao, ao, ao);
        }
      }

      for (let r = 0; r < segR; r++) {
        for (let j = 0; j < segA; j++) {
          const a = baseV + r * (segA + 1) + j;
          const b = a + 1;
          const c = a + (segA + 1);
          const d = c + 1;
          idx.push(a, b, d, a, d, c);
        }
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    geo.computeBoundingSphere();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.90,
      metalness: 0.02,
    });
    mat.userData.noAo = true;
    const cliffCol = acgTex('cliff_col', true);
    const cliffNrm = acgTex('cliff_nrm', false);
    const ssDiff = pbrTex('sandstone_diff', true);
    const ssNor = pbrTex('sandstone_nor', false);
    const ssArm = pbrTex('sandstone_arm', false);
    const rockAo = acgTex('rock_ao', false);
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.tDetail = { value: detailTex };
      shader.uniforms.tSandstone = { value: cliffCol };
      shader.uniforms.tCliffNrm = { value: cliffNrm };
      shader.uniforms.tSsDiff = { value: ssDiff };
      shader.uniforms.tSsNor = { value: ssNor };
      shader.uniforms.tSsArm = { value: ssArm };
      shader.uniforms.tRockAo = { value: rockAo };
      shader.uniforms.uTime = ATM.uTime;
      patchAtmos(shader, true);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vMonWPos;\nvarying vec3 vMonWN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMonWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvMonWN = normalize(mat3(modelMatrix) * objectNormal);');
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;
          uniform sampler2D tDetail, tSandstone, tCliffNrm, tSsDiff, tSsNor, tSsArm, tRockAo;
          varying vec3 vMonWPos;
          varying vec3 vMonWN;
          float monHash(float n){ return fract(sin(n * 12.9898) * 43758.5453); }
          vec3 triWeightMon(vec3 wn){
            vec3 b = pow(abs(wn), vec3(4.5));
            return b / max(b.x + b.y + b.z, 1e-4);
          }
          vec3 sampleCliffTri(sampler2D tex, vec3 wp, vec3 w, float scale){
            return texture2D(tex, wp.zy * scale).rgb * w.x
                 + texture2D(tex, wp.xz * scale).rgb * w.y
                 + texture2D(tex, wp.xy * scale).rgb * w.z;
          }
          vec3 navajoStrata(float y, vec3 wp, vec3 wn, float steep, out float rockRgh){
            float warp = (texture2D(tDetail, wp.xz * 0.00035).a - 0.5) * 2.4 + (texture2D(tDetail, wp.xz * 0.0024).a - 0.5) * 0.7;
            float bandY = y * 0.056 + warp;
            float id = floor(bandY);
            float f = fract(bandY);
            float r = monHash(id);
            vec3 c1 = pow(vec3(0.58, 0.21, 0.11), vec3(2.2));
            vec3 c2 = pow(vec3(0.76, 0.37, 0.18), vec3(2.2));
            vec3 c3 = pow(vec3(0.42, 0.20, 0.15), vec3(2.2));
            vec3 c4 = pow(vec3(0.70, 0.49, 0.31), vec3(2.2));
            vec3 base = r < 0.34 ? c1 : r < 0.64 ? c2 : r < 0.84 ? c3 : c4;
            float ledgeUndercut = 1.0 - 0.46 * smoothstep(0.82, 0.99, f);
            float ledgeCrest = 0.78 + 0.34 * smoothstep(0.04, 0.44, f);
            vec3 bw = triWeightMon(wn);
            vec3 ssMacro = sampleCliffTri(tSsDiff, wp, bw, 0.011);
            vec3 ssMid = sampleCliffTri(tSsDiff, wp, bw, 0.046);
            vec3 cliffColS = sampleCliffTri(tSandstone, wp, bw, 0.032);
            vec3 photoRock = mix(mix(ssMacro, ssMid, 0.52), cliffColS, 0.38);
            vec3 armS = sampleCliffTri(tSsArm, wp, bw, 0.044);
            float rAo = sampleCliffTri(tRockAo, wp, bw, 0.038).r;
            // Estrias verticais de erosao / verniz mineral escuro do deserto nos paredoes
            float varnishMask = smoothstep(0.45, 0.88, steep) * smoothstep(0.48, 0.78, texture2D(tDetail, wp.xz * 0.0042 + vec2(0.11, 0.37)).g);
            rockRgh = armS.g;
            float creviceAo = clamp(armS.r * rAo * 1.15, 0.34, 1.06);
            vec3 mineralRock = base * ledgeCrest * ledgeUndercut * mix(vec3(0.62 + 0.72 * dot(photoRock, vec3(0.333))), photoRock * 1.38, 0.56);
            mineralRock = mix(mineralRock, mineralRock * vec3(0.46, 0.42, 0.46), varnishMask * 0.48) * creviceAo;
            vec3 talus = pow(vec3(0.60, 0.34, 0.21), vec3(2.2)) * mix(vec3(0.66 + 0.64 * dot(cliffColS, vec3(0.333))), cliffColS * 1.28, 0.55) * creviceAo;
            return mix(talus, mineralRock, smoothstep(0.18, 0.56, steep));
          }`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float _monRghMap = 0.85;
          {
            vec3 wn = normalize(vMonWN);
            float steep = 1.0 - clamp(wn.y, 0.0, 1.0);
            vec3 rockAlb = navajoStrata(vMonWPos.y, vMonWPos, wn, steep, _monRghMap);
            float cSh = texasCloudShadow(vMonWPos);
            diffuseColor.rgb *= rockAlb * (1.0 - cSh * 0.16);
          }`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          roughnessFactor = clamp(mix(0.96, 0.64, 1.0 - clamp(normalize(vMonWN).y, 0.0, 1.0)) * (0.62 + 0.52 * _monRghMap), 0.52, 0.98);`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          {
            vec3 wnM = normalize(vMonWN);
            vec3 bwM = triWeightMon(wnM);
            float dMon = length(vViewPosition);
            float fineFade = 1.0 - smoothstep(180.0, 1400.0, dMon);
            vec3 nSsX = texture2D(tSsNor, vMonWPos.zy * 0.048).xyz * 2.0 - 1.0;
            vec3 nSsY = texture2D(tSsNor, vMonWPos.xz * 0.048).xyz * 2.0 - 1.0;
            vec3 nSsZ = texture2D(tSsNor, vMonWPos.xy * 0.048).xyz * 2.0 - 1.0;
            vec3 nClX = texture2D(tCliffNrm, vMonWPos.zy * 0.024).xyz * 2.0 - 1.0;
            vec3 nClY = texture2D(tCliffNrm, vMonWPos.xz * 0.024).xyz * 2.0 - 1.0;
            vec3 nClZ = texture2D(tCliffNrm, vMonWPos.xy * 0.024).xyz * 2.0 - 1.0;
            vec3 nx = mix(nClX, nSsX, 0.55 * fineFade);
            vec3 ny = mix(nClY, nSsY, 0.55 * fineFade);
            vec3 nz = mix(nClZ, nSsZ, 0.55 * fineFade);
            vec3 wx = vec3(wnM.x, wnM.y + nx.y * 0.85, wnM.z + nx.x * 0.85);
            vec3 wy = vec3(wnM.x + ny.x * 0.85, wnM.y, wnM.z + ny.y * 0.85);
            vec3 wz = vec3(wnM.x + nz.x * 0.85, wnM.y + nz.y * 0.85, wnM.z);
            vec3 wPert = normalize(wx * bwM.x + wy * bwM.y + wz * bwM.z);
            normal = normalize((viewMatrix * vec4(wPert, 0.0)).xyz);
          }`
        );
    };
    mat.customProgramCacheKey = () => 'tx_monuments_acg_v2';

    // Particiona formações monumentais em setores espaciais com boundingSphere para frustum culling nativo da GPU
    const secBuckets = Array.from({ length: 8 }, () => ({
      pos: [] as number[], nor: [] as number[], col: [] as number[], idx: [] as number[], map: new Map<number, number>(),
    }));
    const vCount = pos.length / 3;
    const vxSec = new Uint8Array(vCount);
    for (let i = 0; i < vCount; i++) {
      const a = Math.atan2(pos[i * 3 + 2], pos[i * 3]);
      vxSec[i] = Math.floor(((a + Math.PI) / (2 * Math.PI)) * 8) & 7;
    }
    const pushTriToSec = (b: typeof secBuckets[0], gIdx: number) => {
      let li = b.map.get(gIdx);
      if (li === undefined) {
        li = b.pos.length / 3;
        b.map.set(gIdx, li);
        b.pos.push(pos[gIdx * 3], pos[gIdx * 3 + 1], pos[gIdx * 3 + 2]);
        b.nor.push(nor[gIdx * 3], nor[gIdx * 3 + 1], nor[gIdx * 3 + 2]);
        b.col.push(col[gIdx * 3], col[gIdx * 3 + 1], col[gIdx * 3 + 2]);
      }
      b.idx.push(li);
    };
    for (let i = 0; i < idx.length; i += 3) {
      const i0 = idx[i], i1 = idx[i + 1], i2 = idx[i + 2];
      const b = secBuckets[vxSec[i0]];
      pushTriToSec(b, i0); pushTriToSec(b, i1); pushTriToSec(b, i2);
    }
    for (const b of secBuckets) {
      if (!b.idx.length) continue;
      const sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      sg.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
      sg.setAttribute('color', new THREE.Float32BufferAttribute(b.col, 3));
      sg.setIndex(b.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(b.idx, 1) : new THREE.Uint16BufferAttribute(b.idx, 1));
      sg.computeBoundingSphere();
      const sm = new THREE.Mesh(sg, mat);
      sm.castShadow = false;
      sm.receiveShadow = false;
      sm.frustumCulled = true;
      if (!this.mesh) this.mesh = sm;
      this.group.add(sm);
    }
    geo.dispose();
    this.count = specs.length;
    scene.add(this.group);
  }

  dispose() {
    this.group.traverse((o: any) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose?.();
    });
  }
}
