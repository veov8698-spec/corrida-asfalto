import * as THREE from 'three';
import { world, HX, HZ, WORLD_W, WORLD_H } from './world';
import { ATM, SKY_FN, ATMOS_FRAG_CHUNK } from './atmosphere';
import { clamp } from './noise';

const VERT = /* glsl */ `
uniform float uTime; uniform float uAmp;
#ifdef OCEAN
uniform sampler2D tDepth; uniform vec2 uWorld;
#else
attribute float aAlpha;
#endif
varying vec3 vWP; varying vec3 vFogRay; varying float vAlpha; varying float vDepth;
vec3 waveSum(vec2 p, float t){
  float h = 0.0; float dx = 0.0; float dz = 0.0;
  vec2 d1 = normalize(vec2(1.0, 0.35)); float k1 = 0.045, w1 = sqrt(9.8*k1);
  vec2 d2 = normalize(vec2(-0.4, 1.0)); float k2 = 0.09, w2 = sqrt(9.8*k2);
  vec2 d3 = normalize(vec2(0.8, -0.9)); float k3 = 0.17, w3 = sqrt(9.8*k3);
  float p1 = dot(d1,p)*k1 - w1*t, p2 = dot(d2,p)*k2 - w2*t, p3 = dot(d3,p)*k3 - w3*t;
  h = 0.9*sin(p1) + 0.45*sin(p2) + 0.2*sin(p3);
  dx = 0.9*k1*d1.x*cos(p1) + 0.45*k2*d2.x*cos(p2) + 0.2*k3*d3.x*cos(p3);
  dz = 0.9*k1*d1.y*cos(p1) + 0.45*k2*d2.y*cos(p2) + 0.2*k3*d3.y*cos(p3);
  return vec3(h, dx, dz);
}
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float amp = uAmp;
#ifdef OCEAN
  vec2 uv = (wp.xz + uWorld * 0.5) / uWorld;
  float depth = (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? 40.0 : texture2D(tDepth, uv).r * 40.0;
  vDepth = depth;
  amp *= smoothstep(0.0, 7.0, depth);
  vAlpha = 1.0;
#else
  vDepth = 3.0; vAlpha = aAlpha;
#endif
  wp.y += waveSum(wp.xz, uTime).x * amp;
  vWP = wp.xyz;
  vFogRay = wp.xyz - cameraPosition;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
uniform float uAmp; uniform vec3 uShallow; uniform vec3 uDeep; uniform float uOpacity;
varying vec3 vWP; varying float vAlpha; varying float vDepth;
${SKY_FN}
${ATMOS_FRAG_CHUNK.replace('uniform vec3 uSunDir; uniform vec3 uSunColor; uniform vec3 uFogColor;', 'uniform vec3 uFogColor;')}
vec3 waveSum(vec2 p, float t){
  float h = 0.0; float dx = 0.0; float dz = 0.0;
  vec2 d1 = normalize(vec2(1.0, 0.35)); float k1 = 0.045, w1 = sqrt(9.8*k1);
  vec2 d2 = normalize(vec2(-0.4, 1.0)); float k2 = 0.09, w2 = sqrt(9.8*k2);
  vec2 d3 = normalize(vec2(0.8, -0.9)); float k3 = 0.17, w3 = sqrt(9.8*k3);
  vec2 d4 = normalize(vec2(-0.9, -0.3)); float k4 = 0.42, w4 = sqrt(9.8*k4);
  vec2 d5 = normalize(vec2(0.3, 0.95)); float k5 = 0.95, w5 = sqrt(9.8*k5);
  vec2 d6 = normalize(vec2(-0.7, 0.6)); float k6 = 2.1, w6 = sqrt(9.8*k6);
  float p1 = dot(d1,p)*k1 - w1*t, p2 = dot(d2,p)*k2 - w2*t, p3 = dot(d3,p)*k3 - w3*t;
  float p4 = dot(d4,p)*k4 - w4*t, p5 = dot(d5,p)*k5 - w5*t, p6 = dot(d6,p)*k6 - w6*t;
  h = 0.9*sin(p1) + 0.45*sin(p2) + 0.2*sin(p3);
  dx = 0.9*k1*d1.x*cos(p1) + 0.45*k2*d2.x*cos(p2) + 0.2*k3*d3.x*cos(p3) + 0.09*k4*d4.x*cos(p4) + 0.04*k5*d5.x*cos(p5) + 0.015*k6*d6.x*cos(p6);
  dz = 0.9*k1*d1.y*cos(p1) + 0.45*k2*d2.y*cos(p2) + 0.2*k3*d3.y*cos(p3) + 0.09*k4*d4.y*cos(p4) + 0.04*k5*d5.y*cos(p5) + 0.015*k6*d6.y*cos(p6);
  return vec3(h, dx, dz);
}
void main(){
  vec3 V = normalize(cameraPosition - vWP);
  float dist = length(cameraPosition - vWP);
  vec3 w = waveSum(vWP.xz, uTime);
  float fadeN = 1.0 / (1.0 + dist * 0.0012);
  float ampN = max(uAmp, 0.25);
  vec3 N = normalize(vec3(-w.y * ampN * 0.55 * fadeN, 1.0, -w.z * ampN * 0.55 * fadeN));
  vec3 R = reflect(-V, N);
  R.y = abs(R.y) + 0.01;
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  vec3 refl = skyColor(normalize(R), false);
  float sunUp = smoothstep(-0.1, 0.15, uSunDir.y);
  float depthK = smoothstep(0.0, 22.0, vDepth);
  vec3 body = mix(uShallow, uDeep, depthK);
  vec3 light = uSunColor * max(uSunDir.y, 0.0) * 0.9 + mix(uZenith, uHorizon, 0.5) * 0.6;
  vec3 col = body * (0.25 + light) * (0.6 + 0.4 * max(dot(N, uSunDir), 0.0));
  col = mix(col, refl, fres);
  float crest = smoothstep(0.55, 1.05, w.x * ampN * 0.7) * smoothstep(3.0, 9.0, vDepth);
  float fn = h21(floor(vWP.xz * 3.0)) * 0.5 + 0.5;
  col = mix(col, vec3(0.8, 0.85, 0.87) * (0.3 + light * 0.8), crest * 0.18 * fn);
#ifdef OCEAN
  float shoreFoam = (1.0 - smoothstep(0.0, 0.9, vDepth + w.x * 0.2)) * (0.5 + 0.5 * vn(vWP.xz * 0.45 + uTime * 0.3));
  col = mix(col, vec3(0.9, 0.93, 0.93) * (0.25 + light * 0.9), shoreFoam * 0.55);
  float alpha = mix(0.22, 0.985, smoothstep(0.0, 4.5, vDepth));
#else
  float alpha = uOpacity;
#endif
  alpha = max(alpha, fres) * vAlpha;
  col = applyAtmos(col);
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function makeMat(ocean: boolean, depthTex: THREE.Texture | null) {
  const m = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
    defines: ocean ? { OCEAN: '' } : {},
    uniforms: {
      uTime: ATM.uTime, uAmp: { value: ocean ? 0.7 : 0.14 },
      uSunDir: ATM.uSunDir, uSunColor: ATM.uSunColor, uZenith: ATM.uZenith, uHorizon: ATM.uHorizon,
      uCloudCover: ATM.uCloudCover, uNight: ATM.uNight,
      uFogColor: ATM.uFogColor, uFogDensity: ATM.uFogDensity, uGroundFog: ATM.uGroundFog, uFogK: ATM.uFogK,
      uShallow: { value: ocean ? new THREE.Color(0.02, 0.2, 0.2) : new THREE.Color(0.05, 0.12, 0.08) },
      uDeep: { value: ocean ? new THREE.Color(0.0, 0.03, 0.07) : new THREE.Color(0.02, 0.08, 0.07) },
      uOpacity: { value: ocean ? 1 : 0.88 },
      tDepth: { value: depthTex }, uWorld: { value: new THREE.Vector2(WORLD_W, WORLD_H) },
    },
  });
  return m;
}

export class Water {
  ocean: THREE.Mesh;
  group = new THREE.Group();
  private lakes: { mesh: THREE.Mesh; sphere: THREE.Sphere }[] = [];

  constructor(scene: THREE.Scene, depthTex: THREE.Texture) {
    const seg = 160;
    const radii: number[] = [0];
    let r = 6;
    while (r < 70000) { radii.push(r); r *= 1.075; }
    const pos: number[] = [0, 0, 0];
    const idx: number[] = [];
    for (let i = 1; i < radii.length; i++) for (let k = 0; k < seg; k++) {
      const a = (k / seg) * Math.PI * 2;
      pos.push(Math.cos(a) * radii[i], 0, Math.sin(a) * radii[i]);
    }
    for (let k = 0; k < seg; k++) idx.push(0, 1 + ((k + 1) % seg), 1 + k);
    for (let i = 1; i < radii.length - 1; i++) for (let k = 0; k < seg; k++) {
      const a = 1 + (i - 1) * seg + k, b = 1 + (i - 1) * seg + ((k + 1) % seg), c = a + seg, d = b + seg;
      idx.push(a, b, c, b, d, c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    this.ocean = new THREE.Mesh(g, makeMat(true, depthTex));
    this.ocean.frustumCulled = false;
    this.ocean.renderOrder = 5;
    this.group.add(this.ocean);

    const fresh = makeMat(false, null);
    // lagos
    for (const L of world.lakes) {
      const rays = 96, rings = 16;
      const rad: number[] = [];
      for (let k = 0; k < rays; k++) {
        const a = (k / rays) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        let rr = 0, step = 20;
        let lastIn = 0;
        for (rr = 10; rr < L.R * 2.8; rr += step) {
          const h = world.heightAt(L.x + ca * rr, L.z + sa * rr, 2);
          if (h > L.H + 0.03) break;
          lastIn = rr;
        }
        let lo = lastIn, hi = Math.min(lastIn + step, L.R * 2.8);
        for (let b = 0; b < 8; b++) {
          const m = (lo + hi) / 2;
          if (world.heightAt(L.x + ca * m, L.z + sa * m, 2) > L.H + 0.03) hi = m; else lo = m;
        }
        rad.push(lo);
      }
      const pos2: number[] = [], al: number[] = [], id2: number[] = [];
      pos2.push(L.x, L.H, L.z); al.push(1);
      for (let i = 1; i <= rings; i++) for (let k = 0; k < rays; k++) {
        const a = (k / rays) * Math.PI * 2;
        const rr = rad[k] * (i / rings) * (i === rings ? 1.015 : 1);
        pos2.push(L.x + Math.cos(a) * rr, L.H, L.z + Math.sin(a) * rr);
        al.push(i === rings ? 0.5 : 1);
      }
      for (let k = 0; k < rays; k++) id2.push(0, 1 + k, 1 + ((k + 1) % rays));
      for (let i = 1; i < rings; i++) for (let k = 0; k < rays; k++) {
        const a = 1 + (i - 1) * rays + k, b = 1 + (i - 1) * rays + ((k + 1) % rays), c = a + rays, d = b + rays;
        id2.push(a, c, b, b, c, d);
      }
      const gg = new THREE.BufferGeometry();
      gg.setAttribute('position', new THREE.Float32BufferAttribute(pos2, 3));
      gg.setAttribute('aAlpha', new THREE.Float32BufferAttribute(al, 1));
      gg.setIndex(id2);
      gg.computeBoundingSphere();
      const m = new THREE.Mesh(gg, fresh);
      m.frustumCulled = true; m.renderOrder = 4;
      this.group.add(m);
      this.lakes.push({ mesh: m, sphere: gg.boundingSphere! });
    }
    // rios
    const pos3: number[] = [], al3: number[] = [], id3: number[] = [];
    for (const R of world.rivers) {
      const base = pos3.length / 3;
      for (let i = 0; i < R.n; i++) {
        const a = Math.max(0, i - 1), b = Math.min(R.n - 1, i + 1);
        let tx = R.x[b] - R.x[a], tz = R.z[b] - R.z[a];
        const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
        const nx = -tz, nz = tx;
        const W = R.w[i] * 1.02;
        const y = R.hs[i];
        pos3.push(R.x[i] + nx * W, y, R.z[i] + nz * W, R.x[i], y, R.z[i], R.x[i] - nx * W, y, R.z[i] - nz * W);
        al3.push(0.45, 1, 0.45);
        if (i < R.n - 1) {
          const k = base + i * 3;
          id3.push(k, k + 3, k + 1, k + 1, k + 3, k + 4, k + 1, k + 4, k + 2, k + 2, k + 4, k + 5);
        }
      }
    }
    if (id3.length) {
      const gr = new THREE.BufferGeometry();
      gr.setAttribute('position', new THREE.Float32BufferAttribute(pos3, 3));
      gr.setAttribute('aAlpha', new THREE.Float32BufferAttribute(al3, 1));
      gr.setIndex(id3);
      gr.computeBoundingSphere();
      const m = new THREE.Mesh(gr, fresh);
      m.frustumCulled = true; m.renderOrder = 4;
      this.group.add(m);
    }
    scene.add(this.group);
  }

  update(cam: THREE.Vector3) {
    this.ocean.position.set(Math.round(cam.x / 8) * 8, 0, Math.round(cam.z / 8) * 8);
    for (let i = 0; i < this.lakes.length; i++) {
      const l = this.lakes[i];
      const sp = l.sphere;
      const d = Math.hypot(sp.center.x - cam.x, sp.center.z - cam.z) - sp.radius;
      const vis = d < 6200;
      if (l.mesh.visible !== vis) l.mesh.visible = vis;
    }
  }

  dispose() {
    this.group.traverse((o: any) => { if (o.geometry) o.geometry.dispose(); });
  }
}

// ---- Textura de profundidade (para o oceano) + imagem de visão geral (minimapa) ----
export const OV_W = 896, OV_H = 522;
export interface Overview { depth: THREE.DataTexture; canvas: HTMLCanvasElement }

export async function buildOverview(progress: (p: number) => void): Promise<Overview> {
  const depthData = new Uint8Array(OV_W * OV_H * 4);
  const canvas = document.createElement('canvas');
  canvas.width = OV_W; canvas.height = OV_H;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(OV_W, OV_H);
  const hs = new Float32Array(OV_W * OV_H);
  const S = { h: 0, roadD: 0, roadType: 0, roadW: 0, riverN: 0, riverH: 0, cityW: 0, lakeQ: 0, swamp: 0 };
  const rowsPer = 28;
  for (let y0 = 0; y0 < OV_H; y0 += rowsPer) {
    for (let y = y0; y < Math.min(OV_H, y0 + rowsPer); y++) for (let x = 0; x < OV_W; x++) {
      const wx = -HX + ((x + 0.5) / OV_W) * WORLD_W, wz = -HZ + ((y + 0.5) / OV_H) * WORLD_H;
      const h = world.sample(wx, wz, 26, S);
      const f = world.fields(wx, wz);
      hs[y * OV_W + x] = h;
      const i = (y * OV_W + x) * 4;
      let r: number, g: number, b: number;
      const sea = h < 0;
      if (sea) {
        const d = clamp(-h / 60);
        r = 10 + 20 * (1 - d); g = 60 + 60 * (1 - d); b = 100 + 50 * (1 - d);
      } else if (S.lakeQ < 1 || S.riverN < 1.0) { r = 40; g = 110; b = 150; }
      else if (f.mount > 0.25 && h > 120) {
        const sh = clamp(h / 1100);
        if (f.desert > 0.4) { r = 150 + 50 * sh; g = 90 + 40 * sh; b = 60 + 30 * sh; } else { r = 80 + 60 * sh; g = 90 + 50 * sh; b = 70 + 50 * sh; }
      } else if (f.desert > 0.5) { r = 214; g = 178; b = 120; if (f.dune > 0.4) { r = 224; g = 190; b = 130; } }
      else if (f.swamp > 0.4) { r = 70; g = 95; b = 60; }
      else if (f.forest > 0.45) { r = 40; g = 82; b = 44; }
      else if (f.land < 0.06) { r = 224; g = 205; b = 160; }
      else { r = 118 + 40 * f.desert; g = 132; b = 70; }
      img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b; img.data[i + 3] = 255;
      const d = sea ? Math.min(255, (-h / 40) * 255) : 0;
      depthData[i] = d; depthData[i + 1] = d; depthData[i + 2] = d; depthData[i + 3] = 255;
    }
    progress(Math.min(1, (y0 + rowsPer) / OV_H));
    await new Promise((r) => setTimeout(r, 0));
  }
  // hillshade
  for (let y = 1; y < OV_H - 1; y++) for (let x = 1; x < OV_W - 1; x++) {
    const i = y * OV_W + x;
    const dx = hs[i + 1] - hs[i - 1], dz = hs[i + OV_W] - hs[i - OV_W];
    const sh = 1 + clamp((-dx * 0.7 - dz * 0.7) / 90, -0.4, 0.4) * (hs[i] > 0 ? 1 : 0.2);
    const p = i * 4;
    img.data[p] *= sh; img.data[p + 1] *= sh; img.data[p + 2] *= sh;
  }
  ctx.putImageData(img, 0, 0);
  // estradas e cidades
  const tx = (x: number) => ((x + HX) / WORLD_W) * OV_W, tz = (z: number) => ((z + HZ) / WORLD_H) * OV_H;
  for (const type of ['dirt', 'rural', 'highway', 'interstate'] as const) {
    ctx.strokeStyle = type === 'interstate' ? '#f2f2f0' : type === 'highway' ? '#e8d9a8' : type === 'rural' ? '#c9c2b0' : '#9c7a52';
    ctx.lineWidth = type === 'interstate' ? 2.2 : type === 'highway' ? 1.6 : 1.1;
    for (const r of world.roads) {
      if (r.type !== type) continue;
      ctx.beginPath();
      for (let i = 0; i < r.n; i += 3) { if (i === 0) ctx.moveTo(tx(r.x[i]), tz(r.z[i])); else ctx.lineTo(tx(r.x[i]), tz(r.z[i])); }
      ctx.stroke();
    }
  }
  // Marcos viários discretos removidos — cenário sem edificações/cidades, apenas estradas e natureza
  const depth = new THREE.DataTexture(depthData, OV_W, OV_H, THREE.RGBAFormat);
  depth.magFilter = THREE.LinearFilter; depth.minFilter = THREE.LinearFilter;
  depth.wrapS = depth.wrapT = THREE.ClampToEdgeWrapping;
  depth.needsUpdate = true;
  return { depth, canvas };
}
