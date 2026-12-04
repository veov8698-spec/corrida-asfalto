import * as THREE from 'three';
import { world, newSample, HX, HZ, fieldsAt, type Fields } from './world';
import { fbm, clamp, smoothstep, lerp, rnd2 } from './noise';
import { ATM, patchAtmos } from './atmosphere';
import { acgTex } from './textures';
import { U } from '../shaders';

export const SEGS = 48;
const ROOT = 32768;
const MIN_SIZE = 64;

const VERT_PARS = /* glsl */ `
attribute vec4 aMat; attribute vec3 aEx;
varying vec4 vMat; varying vec3 vEx; varying vec3 vWPos; varying vec3 vWN;
`;
const FRAG_PARS = /* glsl */ `
uniform sampler2D tDetail, tSandPhoto, tSandNrm, tDesertCrack, tDesertCrackNrm, tEarthPhoto, tGravelNrm, tGrassPhoto, tRockPhoto, tCliffNrm;
uniform float uTime, uWet, uPud;
varying vec4 vMat; varying vec3 vEx; varying vec3 vWPos; varying vec3 vWN;
vec3 S(vec3 c){ return pow(c, vec3(2.2)); }
float hsh(float n){ return fract(sin(n * 12.9898) * 43758.5453); }
const mat2 R_DES = mat2(0.80, 0.60, -0.60, 0.80);
const mat2 R_DES2 = mat2(0.45, -0.89, 0.89, 0.45);
vec3 strata(float y, vec2 xz){
  float warp = (texture2D(tDetail, xz * 0.00028).a - 0.5) * 2.1 + (texture2D(tDetail, xz * 0.0019).a - 0.5) * 0.6;
  float t = y * 0.068 + warp;
  float id = floor(t), b = fract(t);
  float r = hsh(id);
  // Estratos sedimentares de alto contraste: arenito vermelho-ferro, ocre queimado, cinza mineral e calcário creme
  vec3 c = r < 0.28 ? vec3(0.56,0.20,0.11) : r < 0.54 ? vec3(0.74,0.38,0.19) : r < 0.76 ? vec3(0.42,0.29,0.25) : vec3(0.70,0.52,0.34);
  float ledgeShade = 0.72 + 0.40 * smoothstep(0.05, 0.45, b) - 0.34 * smoothstep(0.84, 1.0, b);
  return S(c) * ledgeShade;
}
vec3 perturbN(vec3 pos, vec3 n, vec2 dH, float fd){
  vec3 sx = normalize(dFdx(pos)), sy = normalize(dFdy(pos));
  vec3 R1 = cross(sy, n), R2 = cross(n, sx);
  float det = dot(sx, R1) * fd;
  vec3 g = sign(det) * (dH.x * R1 + dH.y * R2);
  return normalize(abs(det) * n - g);
}
`;
const FRAG_ALBEDO = /* glsl */ `
  float dEye = length(vViewPosition);
  vec4 d1 = texture2D(tDetail, vWPos.xz * 0.41);
  vec4 d2 = texture2D(tDetail, vWPos.xz * 0.052 + 0.31);
  vec4 d3 = texture2D(tDetail, vWPos.xz * 0.0068 + 0.77);
  vec4 d4 = texture2D(tDetail, (R_DES2 * vWPos.xz) * 0.0019 + 0.19);
  vec4 det = d1 * d2 * d3 * 8.0;
  vec4 w = vMat;
  float steep = 1.0 - clamp(vWN.y, 0.0, 1.0);
  float extraRock = smoothstep(0.24, 0.44, steep);
  w.xyw *= (1.0 - extraRock);
  w.z = max(w.z, extraRock);
  float ws = w.x + w.y + w.z + w.w + 1e-4;
  w /= ws;
  // Rocha triplanar com corte por peso e distância para máxima fluidez de GPU
  float rockDet = det.a;
  vec3 rockAn = pow(abs(vWN), vec3(4.0)); rockAn /= (rockAn.x + rockAn.y + rockAn.z + 1e-4);
  vec3 rockPhoto = vec3(0.45, 0.36, 0.31);
  if (w.z > 0.02) {
    vec3 rkMacro = texture2D(tRockPhoto, vWPos.yz * 0.032).rgb * rockAn.x + texture2D(tRockPhoto, vWPos.xz * 0.032).rgb * rockAn.y + texture2D(tRockPhoto, vWPos.xy * 0.032).rgb * rockAn.z;
    if (dEye < 140.0) {
      vec3 rkFine = texture2D(tRockPhoto, vWPos.yz * 0.15).rgb * rockAn.x + texture2D(tRockPhoto, vWPos.xz * 0.15).rgb * rockAn.y + texture2D(tRockPhoto, vWPos.xy * 0.15).rgb * rockAn.z;
      rockPhoto = mix(rkMacro, rkFine, 0.52 * (1.0 - smoothstep(32.0, 140.0, dEye)));
    } else {
      rockPhoto = rkMacro;
    }
    if (w.z > 0.04 && dEye < 170.0) {
      float tx = texture2D(tDetail, vWPos.yz * 0.18).a * texture2D(tDetail, vWPos.yz * 0.024).a * 4.0;
      float ty = texture2D(tDetail, vWPos.xz * 0.18).a * texture2D(tDetail, vWPos.xz * 0.024).a * 4.0;
      float tz = texture2D(tDetail, vWPos.xy * 0.18).a * texture2D(tDetail, vWPos.xy * 0.024).a * 4.0;
      rockDet = tx * rockAn.x + ty * rockAn.y + tz * rockAn.z;
    }
  }
  // Amostragem PBR multi-escala seletiva por bioma e distância (corta leituras de textura em áreas distantes)
  float redPatch = smoothstep(0.28, 0.76, d3.g * 0.60 + d4.a * 0.40);
  float crackZone = smoothstep(0.36, 0.70, d2.g * 0.62 + d3.r * 0.38) * smoothstep(0.16, 0.58, vEx.y) * smoothstep(0.32, 0.86, vWN.y);
  float gravelMix = smoothstep(0.32, 0.76, d2.a * 0.55 + d3.b * 0.45);
  vec2 uvSandA = vWPos.xz * 0.46;
  vec2 uvCrackA = vWPos.xz * 0.42;
  vec2 uvGrvA = vWPos.xz * 0.52;
  float desMaskA = w.x + w.w;
  vec3 sandRipple = vec3(0.55);
  vec3 crackPhoto = vec3(0.50);
  vec3 gravelPhoto = vec3(0.50);
  if (desMaskA > 0.02) {
    sandRipple = texture2D(tSandPhoto, uvSandA).rgb;
    if (gravelMix > 0.02 || w.w > 0.02) gravelPhoto = texture2D(tEarthPhoto, uvGrvA).rgb;
    if (crackZone > 0.01) crackPhoto = texture2D(tDesertCrack, uvCrackA).rgb;
    if (dEye < 110.0) {
      vec2 uvSandB = (R_DES * vWPos.xz) * 0.11 + vec2(0.41, 0.27);
      float sandBlend = smoothstep(0.25, 0.78, d2.r * 0.65 + d4.r * 0.35);
      sandRipple = mix(sandRipple, texture2D(tSandPhoto, uvSandB).rgb, sandBlend * 0.58);
      if (crackZone > 0.01) {
        vec2 uvCrackB = (R_DES * vWPos.xz) * 0.12 + vec2(0.17, 0.53);
        crackPhoto = mix(crackPhoto, texture2D(tDesertCrack, uvCrackB).rgb, 0.40);
      }
      if (gravelMix > 0.02 || w.w > 0.02) {
        vec2 uvGrvB = (R_DES2 * vWPos.xz) * 0.13 + vec2(0.31, 0.71);
        gravelPhoto = mix(gravelPhoto, texture2D(tEarthPhoto, uvGrvB).rgb, 0.45);
      }
    }
  }
  float pebbleAo = clamp(0.62 + 0.56 * dot(gravelPhoto, vec3(0.333)), 0.44, 1.08);
  vec3 sandTone = mix(vec3(0.92, 0.78, 0.60), vec3(0.84, 0.56, 0.36), redPatch * 0.65);
  vec3 sandLayer = sandRipple * sandTone;
  vec3 gravelLayer = gravelPhoto * mix(vec3(0.88, 0.74, 0.62), vec3(0.86, 0.54, 0.38), redPatch * 0.72) * pebbleAo;
  vec3 crackLayer = crackPhoto * vec3(0.94, 0.72, 0.52);
  vec3 desertSoil = mix(mix(sandLayer, gravelLayer, gravelMix * 0.72), crackLayer, crackZone * 0.78);
  vec3 redDirtSoil = mix(gravelLayer * vec3(0.92, 0.68, 0.52), crackLayer * vec3(0.90, 0.62, 0.46), 0.35 + crackZone * 0.42);
  vec3 grassPhoto = vec3(0.32, 0.44, 0.20);
  if (w.y > 0.02) {
    grassPhoto = texture2D(tGrassPhoto, (R_DES * vWPos.xz) * 0.095 + vec2(0.23, 0.61)).rgb;
    if (dEye < 115.0) {
      grassPhoto = mix(texture2D(tGrassPhoto, vWPos.xz * 0.44).rgb, grassPhoto, 0.44);
    }
  }
  float dryGrassPatch = smoothstep(0.34, 0.74, d3.r * 0.55 + d4.g * 0.45);
  vec3 grassTint = mix(vec3(0.64, 0.84, 0.42), vec3(0.94, 0.78, 0.44), dryGrassPatch * 0.62);
  float sandShade = 0.78 + 0.40 * clamp(det.r, 0.25, 1.25);
  float earthShade = 0.74 + 0.46 * clamp(det.g, 0.25, 1.25);
  float grassShade = 0.64 + 0.70 * clamp(det.b, 0.25, 1.25);
  vec3 sandC  = desertSoil * sandShade * (0.86 + 0.14 * smoothstep(0.2, 0.7, dot(sandRipple, vec3(0.333))));
  vec3 earthC = redDirtSoil * earthShade;
  vec3 grassC = mix(S(vec3(0.22, 0.32, 0.12)), grassPhoto * grassTint, 0.82) * grassShade;
  vec3 greyRock = mix(S(vec3(0.34, 0.29, 0.26)), rockPhoto * vec3(0.96, 0.88, 0.82), 0.86);
  vec3 rockBase = mix(greyRock, strata(vWPos.y, vWPos.xz) * (0.58 + 0.78 * dot(rockPhoto, vec3(0.333))), clamp(vEx.y * 0.86 + extraRock * 0.35, 0.0, 1.0));
  float rockCav = clamp(0.44 + 0.78 * rockDet * (0.55 + 0.65 * dot(rockPhoto, vec3(0.333))), 0.34, 1.08);
  vec3 rockC = rockBase * rockCav;
  vec3 alb = sandC * w.x + grassC * w.y + rockC * w.z + earthC * w.w;
  // umidade, lama e poças
  float coastWet = 1.0 - smoothstep(0.25, 1.4, vWPos.y);
  float flatOk = smoothstep(0.35, 0.78, vWN.y);
  float wet = clamp(vEx.x + coastWet * 0.85 + uWet * 0.72 * flatOk, 0.0, 1.0);
  alb *= mix(1.0, 0.50, wet);
  float pn = texture2D(tDetail, vWPos.xz * 0.0085 + 0.37).b * 0.7 + texture2D(tDetail, vWPos.xz * 0.031).b * 0.3;
  float pud = smoothstep(0.57, 0.64, pn) * max(smoothstep(0.35, 0.75, vEx.x), uPud * 0.88 * flatOk);
  alb = mix(alb, alb * 0.44, pud);
  // espuma / linha d'água
  float sea = vWPos.y;
  float wv = sin(uTime * 0.7 + vWPos.x * 0.011 + vWPos.z * 0.016) * 0.22 + sin(uTime * 1.1 - vWPos.x * 0.02 + vWPos.z * 0.008) * 0.1;
  float fn = texture2D(tDetail, vWPos.xz * 0.06 + vec2(uTime * 0.01, 0.0)).b;
  float foam = smoothstep(0.32, 0.0, abs(sea - 0.05 - wv * 0.8 + (fn - 0.5) * 0.35)) * (1.0 - smoothstep(0.0, 0.2, vEx.x * 0.0)) * step(-0.9, sea) * step(sea, 0.9);
  alb = mix(alb, vec3(0.78, 0.8, 0.8), foam * 0.75 * step(vEx.z, 0.5));
  diffuseColor.rgb = alb * mix(vec3(1.0), vColor.rgb, 0.62);
`;
const FRAG_ROUGH = /* glsl */ `
  float desMicroR = 0.78 + 0.20 * clamp(1.0 - dot(sandRipple, vec3(0.333)), 0.0, 1.0);
  float grvMicroR = 0.64 + 0.32 * clamp(1.0 - dot(gravelPhoto, vec3(0.333)), 0.0, 1.0);
  float sandR = mix(desMicroR, grvMicroR, gravelMix * 0.72);
  float baseRough = sandR * w.x + 0.86 * w.y + (0.56 + 0.34 * (1.0 - rockDet)) * w.z + grvMicroR * w.w;
  roughnessFactor = clamp(baseRough, 0.48, 0.97);
  roughnessFactor = mix(roughnessFactor, 0.26, wet * 0.76);
  roughnessFactor = mix(roughnessFactor, 0.035, pud);
`;
const FRAG_NORMAL = /* glsl */ `
  float photoMicro = dot(sandRipple, vec3(0.333)) * w.x + dot(gravelPhoto, vec3(0.333)) * w.w + dot(grassPhoto, vec3(0.333)) * w.y + dot(rockPhoto, vec3(0.333)) * w.z;
  float hgt = (det.r * w.x + det.b * w.y + rockDet * w.z + det.g * w.w) * 0.44 + photoMicro * 0.56;
  float fadeSand = 1.0 - smoothstep(18.0, 105.0, dEye);
  float fade = 1.0 - smoothstep(28.0, 155.0, dEye);
  float bumpStr = mix(mix(0.78 * fade, 0.68 * fadeSand, w.x), 1.48 * fade, w.z);
  vec2 dHxy = vec2(dFdx(hgt), dFdy(hgt)) * bumpStr;
  normal = perturbN(-vViewPosition, normal, dHxy, faceDirection);
  float desMask = w.x + w.w;
  if (desMask > 0.04 && fadeSand > 0.02) {
    vec3 sN1 = texture2D(tSandNrm, uvSandA).xyz * 2.0 - 1.0;
    vec3 gN1 = (gravelMix > 0.02 || w.w > 0.02) ? texture2D(tGravelNrm, uvGrvA).xyz * 2.0 - 1.0 : sN1;
    vec3 cN1 = crackZone > 0.01 ? texture2D(tDesertCrackNrm, uvCrackA).xyz * 2.0 - 1.0 : sN1;
    vec3 sgN = mix(sN1, gN1, clamp(gravelMix * 0.76 + (w.w / max(desMask, 1e-3)) * 0.45, 0.0, 1.0));
    vec3 desN = mix(sgN, cN1, clamp(crackZone * 0.85, 0.0, 1.0));
    vec3 desNV = (viewMatrix * vec4(vec3(desN.x, 0.0, -desN.y), 0.0)).xyz;
    normal = normalize(normal + desNV * (0.76 * desMask * fadeSand * (1.0 - pud * 0.9)));
  }
  if (w.z > 0.05 && fade > 0.02) {
    vec3 cNf = texture2D(tCliffNrm, vWPos.yz * 0.14).xyz * rockAn.x + texture2D(tCliffNrm, vWPos.xz * 0.14).xyz * rockAn.y + texture2D(tCliffNrm, vWPos.xy * 0.14).xyz * rockAn.z;
    vec3 cNm = texture2D(tCliffNrm, vWPos.yz * 0.035).xyz * rockAn.x + texture2D(tCliffNrm, vWPos.xz * 0.035).xyz * rockAn.y + texture2D(tCliffNrm, vWPos.xy * 0.035).xyz * rockAn.z;
    vec3 cNrmS = mix(cNm, cNf, 0.56);
    vec3 cNrmV = (viewMatrix * vec4(vec3(cNrmS.x * 2.0 - 1.0, 0.0, cNrmS.y * 2.0 - 1.0), 0.0)).xyz;
    normal = normalize(normal + cNrmV * (0.64 * w.z * fade));
  }
  normal = normalize(mix(normal, nonPerturbedNormal, pud));
`;

export function makeTerrainMaterial(detail: THREE.Texture) {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, side: THREE.FrontSide });
  const sandPhoto = acgTex('sand_col', true);
  const sandNrm = acgTex('sand_nrm', false);
  const desertCrack = acgTex('desert_crack_col', true);
  const desertCrackNrm = acgTex('desert_crack_nrm', false);
  const earthPhoto = acgTex('desert_gravel_col', true);
  const gravelNrm = acgTex('desert_gravel_nrm', false);
  const grassPhoto = acgTex('grass_col', true);
  const rockPhoto = acgTex('cliff_col', true);
  const cliffNrm = acgTex('cliff_nrm', false);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.tDetail = { value: detail };
    shader.uniforms.tSandPhoto = { value: sandPhoto };
    shader.uniforms.tSandNrm = { value: sandNrm };
    shader.uniforms.tDesertCrack = { value: desertCrack };
    shader.uniforms.tDesertCrackNrm = { value: desertCrackNrm };
    shader.uniforms.tEarthPhoto = { value: earthPhoto };
    shader.uniforms.tGravelNrm = { value: gravelNrm };
    shader.uniforms.tGrassPhoto = { value: grassPhoto };
    shader.uniforms.tRockPhoto = { value: rockPhoto };
    shader.uniforms.tCliffNrm = { value: cliffNrm };
    shader.uniforms.uTime = ATM.uTime;
    shader.uniforms.uWet = U.uWet;
    shader.uniforms.uPud = U.uPud;
    patchAtmos(shader, true);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT_PARS)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMat = aMat; vEx = aEx; vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz; vWN = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_PARS)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + FRAG_ALBEDO)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + FRAG_ROUGH)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + FRAG_NORMAL);
  };
  mat.customProgramCacheKey = () => 'tx_terrain_acg_v3';
  return mat;
}

// ---- índices compartilhados ----
const N = SEGS + 1;
const VCOUNT = N * N + 4 * N;
const INDEX = (() => {
  const idx: number[] = [];
  for (let j = 0; j < SEGS; j++) for (let i = 0; i < SEGS; i++) {
    const a = j * N + i, b = a + 1, c = a + N, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  for (let e = 0; e < 4; e++) for (let t = 0; t < SEGS; t++) {
    const base = N * N + e * N;
    const edge = (k: number) => e === 0 ? k : e === 1 ? SEGS * N + k : e === 2 ? k * N : k * N + SEGS;
    const a = edge(t), b = edge(t + 1), sa = base + t, sb = base + t + 1;
    idx.push(a, b, sb, a, sb, sa);
  }
  return new THREE.BufferAttribute(new Uint16Array(idx), 1);
})();

const S = newSample();
const INFO = 12;

export function buildChunkGeometry(cx: number, cz: number, size: number) {
  const sp = size / SEGS;
  const M = SEGS + 3;
  const hArr = new Float32Array(M * M);
  const info = new Float32Array(N * N * INFO);
  const x0 = cx - size / 2, z0 = cz - size / 2;
  const F: Fields = { land: 0, desert: 0, forest: 0, swamp: 0, dune: 0, mount: 0, cliff: 0 };
  for (let j = -1; j <= SEGS + 1; j++) for (let i = -1; i <= SEGS + 1; i++) {
    const x = x0 + i * sp, z = z0 + j * sp;
    const h = world.sample(x, z, sp, S);
    hArr[(j + 1) * M + i + 1] = h;
    if (i >= 0 && i <= SEGS && j >= 0 && j <= SEGS) {
      fieldsAt(x, z, F);
      const o = (j * N + i) * INFO;
      info[o] = F.desert; info[o + 1] = F.forest; info[o + 2] = F.swamp; info[o + 3] = F.dune; info[o + 4] = F.mount;
      info[o + 5] = F.land; info[o + 6] = F.cliff; info[o + 7] = S.roadD; info[o + 8] = S.roadType; info[o + 9] = S.riverN;
      info[o + 10] = S.cityW; info[o + 11] = S.lakeQ;
    }
  }
  const pos = new Float32Array(VCOUNT * 3), nor = new Float32Array(VCOUNT * 3), col = new Float32Array(VCOUNT * 3);
  const mat = new Float32Array(VCOUNT * 4), ex = new Float32Array(VCOUNT * 3);
  let hmin = 1e9, hmax = -1e9;
  const skirt = Math.max(2, size * 0.035);
  for (let j = 0; j <= SEGS; j++) for (let i = 0; i <= SEGS; i++) {
    const k = j * N + i;
    const g = (j + 1) * M + i + 1;
    const h = hArr[g];
    const hL = hArr[g - 1], hR = hArr[g + 1], hD = hArr[g - M], hU = hArr[g + M];
    const dx = (hR - hL) / (2 * sp), dz = (hU - hD) / (2 * sp);
    const inv = 1 / Math.sqrt(dx * dx + 1 + dz * dz);
    const x = x0 + i * sp, z = z0 + j * sp;
    hmin = Math.min(hmin, h); hmax = Math.max(hmax, h);
    const o = k * INFO;
    const desert = info[o], forest = info[o + 1], swamp = info[o + 2], dune = info[o + 3], mount = info[o + 4];
    const land = info[o + 5], cliff = info[o + 6], roadD = info[o + 7], roadT = info[o + 8], riverN = info[o + 9];
    const cityW = info[o + 10], lakeQ = info[o + 11];
    const slope = Math.hypot(dx, dz);
    const patch = fbm(x / 260, z / 260, 2, 71);
    const patch2 = fbm(x / 900 + 5, z / 900, 2, 72);
    const beach = (1 - smoothstep(0.02, 0.075, land)) * (1 - cliff * 0.8);
    const wet = clamp(swamp * smoothstep(0.02, 0.12, land) + (1 - smoothstep(0.8, 3.5, riverN)) * 0.9 + (1 - smoothstep(1.0, 1.5, lakeQ)) * 0.9);
    const dSand = smoothstep(-0.3, 0.4, patch);
    let sand = desert * (0.15 + 0.85 * dSand) + dune * 0.6 + beach * 1.2;
    let dirt = desert * (1 - dSand) * 0.9 + wet * 0.9 + cityW * 0.8;
    let grass = (1 - desert) * (0.9 - beach) * (1 - cityW * 0.6);
    const sh = roadT >= 0 ? 1 - smoothstep(0.4, 5.5, roadD) : 0;
    dirt += sh * 1.6; grass *= 1 - sh * 0.7; sand *= 1 - sh * 0.35;
    const tot = sand + dirt + Math.max(grass, 0) + 1e-4;
    sand /= tot; dirt /= tot; grass = Math.max(grass, 0) / tot;
    let rock = smoothstep(0.55, 0.95, slope) + mount * 0.4 * smoothstep(0.25, 0.55, slope) + smoothstep(850, 1150, h) * 0.6
      + (1 - smoothstep(1.0, 2.2, riverN)) * 0.35 * (1 - wet * 0.3) + mount * 0.35 * smoothstep(0.2, 0.6, patch);
    rock = clamp(rock * (1 - cityW));
    const rs = 1 - rock;
    // tinta
    let tr = 1, tg = 1, tb = 1;
    const grassShare = grass;
    if (desert > 0.05) {
      tr += 0.12 * patch2 * desert; tg += 0.04 * patch2 * desert; tb -= 0.1 * patch2 * desert;
    }
    if (forest > 0.05) {
      const f = forest * grassShare;
      tr *= 1 - 0.3 * f; tg *= 1 - 0.18 * f; tb *= 1 - 0.32 * f;
    }
    const open = (1 - desert) * (1 - forest) * (1 - mount) * smoothstep(0.1, 0.2, land) * (1 - cityW) * (1 - swamp);
    if (open > 0.5 && slope < 0.18 && h < 160) {
      const wf = x / 380 + 0.7 * fbm(x / 2600, z / 2600, 2, 60), wz = z / 330 + 0.7 * fbm(x / 2600 + 4, z / 2600, 2, 61);
      const fi = Math.floor(wf), fj = Math.floor(wz);
      const r = rnd2(fi, fj, 5);
      let cr = 1, cg = 1, cb = 1;
      if (r < 0.28) { cr = 1.35; cg = 1.18; cb = 0.55; }
      else if (r < 0.5) { cr = 0.78; cg = 1.18; cb = 0.7; }
      else if (r < 0.66) { cr = 1.15; cg = 0.82; cb = 0.65; }
      else if (r < 0.8) { cr = 0.95; cg = 1.12; cb = 0.55; }
      const edge = Math.min(wf - fi, 1 - (wf - fi), wz - fj, 1 - (wz - fj));
      const fm = smoothstep(0.0, 0.03, edge) * grassShare * (0.6 + 0.4 * smoothstep(0.1, 0.3, rnd2(fi, fj, 9)));
      tr *= lerp(1, cr, fm); tg *= lerp(1, cg, fm); tb *= lerp(1, cb, fm);
    } else if (open > 0.1) {
      tr *= 1.04 + 0.12 * patch; tg *= 1.0 + 0.08 * patch; tb *= 0.9;
    }
    // AO por concavidade, encostas e contato nas margens das estradas
    const roadAO = roadT >= 0 ? 1 - 0.16 * Math.exp(-Math.pow((roadD - 0.15) / 1.15, 2)) : 1;
    const conc = ((hL + hR + hD + hU) * 0.25 - h) / (sp * 1.2 + 0.8);
    const ao = (1 - clamp(conc * 0.82, 0, 0.38) - clamp(slope - 0.62, 0, 0.55) * 0.20) * roadAO;
    const bi = k * 3;
    pos[bi] = i * sp - size / 2; pos[bi + 1] = h; pos[bi + 2] = j * sp - size / 2;
    nor[bi] = -dx * inv; nor[bi + 1] = inv; nor[bi + 2] = -dz * inv;
    col[bi] = tr * ao; col[bi + 1] = tg * ao; col[bi + 2] = tb * ao;
    mat[k * 4] = sand * rs; mat[k * 4 + 1] = grass * rs; mat[k * 4 + 2] = rock; mat[k * 4 + 3] = dirt * rs;
    ex[bi] = wet; ex[bi + 1] = smoothstep(0.15, 0.6, desert); ex[bi + 2] = (land < 0.0 && h < -3) ? 1 : 0;
    // skirts
    for (let e = 0; e < 4; e++) {
      const on = e === 0 ? j === 0 : e === 1 ? j === SEGS : e === 2 ? i === 0 : i === SEGS;
      if (!on) continue;
      const t = e < 2 ? i : j;
      const s = N * N + e * N + t;
      pos[s * 3] = pos[bi]; pos[s * 3 + 1] = h - skirt; pos[s * 3 + 2] = pos[bi + 2];
      nor.copyWithin(s * 3, bi, bi + 3);
      col.copyWithin(s * 3, bi, bi + 3);
      mat.copyWithin(s * 4, k * 4, k * 4 + 4);
      ex.copyWithin(s * 3, bi, bi + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aMat', new THREE.BufferAttribute(mat, 4));
  geo.setAttribute('aEx', new THREE.BufferAttribute(ex, 3));
  geo.setIndex(INDEX);
  const r = Math.sqrt(2) * size / 2, hh = (hmax - hmin) / 2 + skirt;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, (hmax + hmin) / 2 - skirt / 2, 0), Math.sqrt(r * r + hh * hh));
  geo.boundingBox = new THREE.Box3(new THREE.Vector3(-size / 2, hmin - skirt, -size / 2), new THREE.Vector3(size / 2, hmax, size / 2));
  return geo;
}

interface Chunk { key: string; size: number; cx: number; cz: number; mesh: THREE.Mesh; sphereW: THREE.Sphere; boxW: THREE.Box3; last: number }
interface Leaf { x0: number; z0: number; size: number; cx: number; cz: number; d: number; key: string }

export class Terrain {
  group = new THREE.Group();
  material: THREE.MeshStandardMaterial;
  built = new Map<string, Chunk>();
  queue: Leaf[] = [];
  leaves: Leaf[] = [];
  private lastPos = new THREE.Vector3(1e9, 0, 1e9);
  private lastFwd = new THREE.Vector3(0, 0, -1);
  private tmpBox = new THREE.Box3();
  K = 2.0;
  onChunkAdded?: (c: { cx: number; cz: number; size: number }) => void;

  constructor(scene: THREE.Scene, detail: THREE.Texture) {
    this.material = makeTerrainMaterial(detail);
    scene.add(this.group);
  }

  private keyOf(size: number, cx: number, cz: number) { return size + '_' + Math.round(cx) + '_' + Math.round(cz); }

  private collect(px: number, pz: number, fwdX = 0, fwdZ = -1, hasFwd = false, lead = 0) {
    const out: Leaf[] = [];
    const lx = px + fwdX * lead, lz = pz + fwdZ * lead;
    const visit = (x0: number, z0: number, size: number) => {
      if (x0 > HX + 1800 || x0 + size < -HX - 1800 || z0 > HZ + 1800 || z0 + size < -HZ - 1800) return;
      const dx = Math.max(x0 - px, 0, px - (x0 + size)), dz = Math.max(z0 - pz, 0, pz - (z0 + size));
      const d = Math.hypot(dx, dz);
      const cx = x0 + size / 2, cz = z0 + size / 2;
      const proj = hasFwd ? (cx - px) * fwdX + (cz - pz) * fwdZ : 1;
      // Reduz agressivamente a resolução longe atrás da câmera, mantendo máxima qualidade na frente e no entorno imediato
      const behindMul = hasFwd && d > 110 && proj < -size * 0.40 ? 0.34 : (hasFwd && d > 160 && proj < d * 0.12 ? 0.56 : 1.0);
      if (size > MIN_SIZE && d < size * this.K * behindMul) {
        const h = size / 2;
        visit(x0, z0, h); visit(x0 + h, z0, h); visit(x0, z0 + h, h); visit(x0 + h, z0 + h, h);
      } else {
        const dlx = Math.max(x0 - lx, 0, lx - (x0 + size)), dlz = Math.max(z0 - lz, 0, lz - (z0 + size));
        const dLead = Math.hypot(dlx, dlz);
        const prioD = hasFwd && proj < -size * 0.30 ? d * 2.1 + 180 : dLead * 0.85 + d * 0.15;
        out.push({ x0, z0, size, cx, cz, d: prioD, key: this.keyOf(size, cx, cz) });
      }
    };
    visit(-ROOT / 2, -ROOT / 2, ROOT);
    return out;
  }

  update(cam: THREE.Vector3, now: number, force = false, camFwd?: THREE.Vector3, frustum?: THREE.Frustum, speedMps = 0) {
    const fLen = camFwd ? Math.hypot(camFwd.x, camFwd.z) : 0;
    const fx = fLen > 1e-4 ? camFwd!.x / fLen : 0;
    const fz = fLen > 1e-4 ? camFwd!.z / fLen : -1;
    const rotChanged = fLen > 1e-4 && Math.hypot(fx - this.lastFwd.x, fz - this.lastFwd.z) > 0.28;
    const minMove = speedMps > 25 ? 14 : 6;
    if (!force && !rotChanged && Math.hypot(cam.x - this.lastPos.x, cam.z - this.lastPos.z) < minMove) return;
    this.lastPos.copy(cam);
    if (fLen > 1e-4) this.lastFwd.set(fx, 0, fz);
    const lead = fLen > 1e-4 ? clamp(speedMps * 0.75, 0, 75) : 0;
    const leaves = this.collect(cam.x, cam.z, fx, fz, fLen > 1e-4, lead);
    this.leaves = leaves;
    leaves.sort((a, b) => a.d - b.d);
    const queued = new Set(this.queue.map((l) => l.key));
    this.queue = this.queue.filter((q) => leaves.some((l) => l.key === q.key));
    for (const l of leaves) if (!this.built.has(l.key) && !queued.has(l.key)) this.queue.push(l);
    this.queue.sort((a, b) => a.d - b.d);
    this.refreshVisibility(now, cam, fx, fz, fLen > 1e-4, frustum);
  }

  private refreshVisibility(now: number, cam?: THREE.Vector3, fx = 0, fz = -1, hasFwd = false, frustum?: THREE.Frustum) {
    for (const c of this.built.values()) { c.mesh.visible = false; c.mesh.position.y = 0; }
    for (const l of this.leaves) {
      const c = this.built.get(l.key);
      if (c) { c.mesh.visible = true; c.last = now; continue; }
      // fallback: ancestral
      let size = l.size * 2, found = false;
      while (size <= ROOT && !found) {
        const ax = Math.floor((l.cx + ROOT / 2) / size) * size - ROOT / 2 + size / 2;
        const az = Math.floor((l.cz + ROOT / 2) / size) * size - ROOT / 2 + size / 2;
        const a = this.built.get(this.keyOf(size, ax, az));
        if (a) { a.mesh.visible = true; a.last = now; if (!a.mesh.position.y) a.mesh.position.y = -(a.size / 300 + 0.6); found = true; }
        size *= 2;
      }
      if (!found) {
        for (const c2 of this.built.values()) {
          if (c2.size < l.size && Math.abs(c2.cx - l.cx) < l.size / 2 && Math.abs(c2.cz - l.cz) < l.size / 2) { c2.mesh.visible = true; c2.last = now; }
        }
      }
    }
    // Otimização de sombras CSM: somente relevo real projeta sombra no terreno (economiza milhares de triângulos planos nas cascatas)
    if (cam && (hasFwd || frustum)) {
      for (const c of this.built.values()) {
        if (!c.mesh.visible || c.size > 1024) { c.mesh.castShadow = false; continue; }
        const relief = (c.boxW.max.y - c.boxW.min.y) > 9.0;
        if (!relief) { c.mesh.castShadow = false; continue; }
        const dist = Math.hypot(c.cx - cam.x, c.cz - cam.z);
        const nearRing = dist <= c.size * 0.45 + 65;
        if (nearRing) { c.mesh.castShadow = true; continue; }
        const proj = hasFwd ? (c.cx - cam.x) * fx + (c.cz - cam.z) * fz : 1;
        const inFront = proj > -c.size * 0.50;
        const inFrust = !frustum || (this.tmpBox.copy(c.boxW).translate(c.mesh.position), frustum.intersectsBox(this.tmpBox));
        c.mesh.castShadow = inFront && inFrust && dist < 340;
      }
    }
    // descarta chunks sem uso
    for (const [k, c] of this.built) {
      if (!c.mesh.visible && now - c.last > 6) {
        this.group.remove(c.mesh); c.mesh.geometry.dispose(); this.built.delete(k);
      }
    }
  }

  /** Constrói chunks pendentes dentro de um orçamento (ms). Retorna true se terminou. */
  process(budgetMs: number, now: number): boolean {
    const t0 = performance.now();
    const maxPerFrame = budgetMs > 8 ? 999 : 1;
    let n = 0;
    while (this.queue.length && n < maxPerFrame && (performance.now() - t0 < budgetMs || n === 0)) {
      const l = this.queue.shift()!;
      if (this.built.has(l.key)) continue;
      const geo = buildChunkGeometry(l.cx, l.cz, l.size);
      const mesh = new THREE.Mesh(geo, this.material);
      mesh.position.set(l.cx, 0, l.cz);
      mesh.receiveShadow = true;
      mesh.castShadow = l.size <= 1024;
      const boxW = geo.boundingBox!.clone();
      const sphereW = geo.boundingSphere!.clone();
      sphereW.center.x += l.cx; sphereW.center.z += l.cz;
      this.group.add(mesh);
      this.built.set(l.key, { key: l.key, size: l.size, cx: l.cx, cz: l.cz, mesh, sphereW, boxW, last: now });
      n++;
      this.onChunkAdded?.({ cx: l.cx, cz: l.cz, size: l.size });
    }
    if (n) this.refreshVisibility(now);
    return this.queue.length === 0;
  }

  dispose() {
    for (const c of this.built.values()) c.mesh.geometry.dispose();
    this.built.clear();
    this.material.dispose();
  }
}
