import * as THREE from "three";
import { detailTex, waterNormal } from "./textures";

// Uniforms compartilhados entre todos os materiais: clima, tempo, vento, sombras de nuvens e GI atmosférica
export const U = {
  uTime: { value: 0 }, uWet: { value: 0 }, uPud: { value: 0 }, uRain: { value: 0 }, uWind: { value: 1 },
  uSunDir: { value: new THREE.Vector3(0.3, 0.8, 0.2) }, uWave: { value: 1 }, uNight: { value: 0 },
  uCloud: { value: 0.26 }, uCloudShadow: { value: 0.45 }, uCloudFlow: { value: new THREE.Vector2(0, 0) },
  uSunColor: { value: new THREE.Color(1, 0.72, 0.42) },
  uZenith: { value: new THREE.Color(0.12, 0.23, 0.46) },
  uHorizon: { value: new THREE.Color(0.90, 0.50, 0.22) },
};

/**
 * Núcleo unificado de iluminação difusa realista + Global Illumination:
 * - Modelo Burley (retro-dispersão em materiais ásperos conservando energia e detalhes)
 * - Transição suave de terminador solar em carrocerias curvas, rochas e terreno
 * - GI hemisférica física: domo do céu + horizonte solar + rebatimento quente do solo desértico
 */
export const DIFFUSE_GI_PARS = /* glsl */ `
void applyRealisticDiffuseAndGI(
  const in vec3 gNormal,
  const in vec3 gViewDir,
  const in float surfRoughness,
  const in float surfMetalness,
  const in vec3 sunDirW,
  const in vec3 sunCol,
  const in vec3 skyZenith,
  const in vec3 skyHorizon,
  const in float cloudCov,
  const in float nightK,
  const in float wrapStrength,
  inout vec3 directDiff,
  inout vec3 indirectIrrad
) {
  vec3 wn = (vec4(gNormal, 0.0) * viewMatrix).xyz;
  float wnLen = length(wn);
  wn = wnLen > 1e-4 ? wn / wnLen : vec3(0.0, 1.0, 0.0);
  vec3 sunV = (viewMatrix * vec4(sunDirW, 0.0)).xyz;
  float svLen = length(sunV);
  sunV = svLen > 1e-4 ? sunV / svLen : vec3(0.0, 1.0, 0.0);
  float ndv = clamp(dot(gNormal, gViewDir), 0.02, 1.0);
  float ndlRaw = dot(gNormal, sunV);
  float ndl = clamp(ndlRaw, 0.0, 1.0);
  vec3 hSum = sunV + gViewDir;
  float hLen = length(hSum);
  vec3 H = hLen > 1e-4 ? hSum / hLen : gViewDir;
  float ldh = clamp(dot(sunV, H), 0.0, 1.0);

  // Modelo difuso Burley (micro-dispersão física de rugosidade preservando albedo)
  float dielectric = 1.0 - surfMetalness;
  float fd90 = 0.5 + 2.0 * surfRoughness * ldh * ldh;
  float nl5 = pow(max(1.0 - ndl, 1e-4), 5.0);
  float nv5 = pow(max(1.0 - ndv, 1e-4), 5.0);
  float burley = (1.0 + (fd90 - 1.0) * nl5) * (1.0 + (fd90 - 1.0) * nv5);
  directDiff *= mix(1.0, clamp(burley, 0.85, 1.24), dielectric * (0.58 + 0.34 * surfRoughness));

  // Transição suave ao redor do terminador solar (sem quina dura artificial de CG)
  float sunUp = smoothstep(-0.08, 0.16, sunDirW.y);
  float sunsetK = smoothstep(0.38, 0.03, sunDirW.y) * sunUp;
  float termWrap = smoothstep(-0.24, 0.24, ndlRaw) * (1.0 - smoothstep(0.02, 0.44, ndlRaw));
  vec3 wrapTint = mix(sunCol * 0.65 + skyHorizon * 0.35, skyHorizon * 0.65 + skyZenith * 0.35, 0.38 + cloudCov * 0.42);
  indirectIrrad += wrapTint * termWrap * sunUp * (0.11 + 0.14 * surfRoughness) * wrapStrength * (1.0 - cloudCov * 0.45);

  // Global Illumination de Domo + Horizonte + Rebatimento Indireto Quente do Deserto
  float upMask = clamp(wn.y * 0.5 + 0.5, 0.0, 1.0);
  float downMask = clamp(-wn.y * 0.72 + 0.28, 0.0, 1.0);
  float horizMask = clamp(1.0 - abs(wn.y), 0.0, 1.0);
  float sunFacing = clamp(dot(normalize(wn.xz + vec2(1e-4)), normalize(sunDirW.xz + vec2(1e-4))) * 0.5 + 0.5, 0.0, 1.0);
  vec3 skyCol = mix(skyZenith * 1.24 + vec3(0.03, 0.06, 0.12), mix(skyHorizon, skyZenith, 0.52), horizMask * 0.55 + sunFacing * 0.20);
  vec3 overcastCol = vec3(dot(skyHorizon, vec3(0.30, 0.58, 0.12)) * 0.82 + 0.05);
  vec3 giSky = mix(skyCol, overcastCol, cloudCov * 0.58) * (0.14 + 0.14 * upMask) * mix(1.0, 0.24, nightK);

  vec3 desertSandBounce = mix(vec3(0.42, 0.26, 0.17), vec3(0.58, 0.31, 0.16), sunsetK) * mix(sunCol, skyHorizon, 0.35);
  vec3 giBounce = desertSandBounce * downMask * (0.09 + 0.08 * sunFacing) * sunUp * (1.0 - cloudCov * 0.52);

  indirectIrrad += giSky + giBounce;
}
`;

const NOISE = /* glsl */ `
float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
`;

const CLOUD_SHAD = /* glsl */ `
uniform float uCloud, uCloudShadow;
uniform vec2 uCloudFlow;
uniform vec3 uSunDir;
float cloudGroundShadow(vec2 xz) {
  vec2 sunOff = uSunDir.xz / max(0.24, uSunDir.y) * 260.0;
  vec2 cp = (xz - sunOff) * 0.00125 + uCloudFlow;
  float n1 = vn(cp);
  float n2 = vn(cp * 2.25 + vec2(4.7, 9.2));
  float cov = n1 * 0.66 + n2 * 0.34;
  float lo = mix(0.58, 0.28, uCloud);
  return smoothstep(lo, lo + 0.26, cov) * uCloudShadow;
}
`;

export function patchRoad(mat: THREE.MeshStandardMaterial) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uWet: U.uWet, uPud: U.uPud, uRain: U.uRain, uTime: U.uTime, uCloud: U.uCloud, uCloudShadow: U.uCloudShadow, uCloudFlow: U.uCloudFlow, uSunDir: U.uSunDir });
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aPool;\nvarying float vPool;\nvarying vec3 vWPos;\nvarying vec2 vRU;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPool=aPool; vRU=uv; vWPos=(modelMatrix*vec4(position,1.)).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vPool; varying vec3 vWPos; varying vec2 vRU; uniform float uWet,uPud,uRain,uTime;\n" + NOISE + "\n" + CLOUD_SHAD + "\nfloat gPm;")
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        float pn = vn(vWPos.xz*0.21)*0.5 + vn(vWPos.xz*0.83)*0.28 + vn(vWPos.xz*3.1)*0.22;
        float edgeW = smoothstep(0.7,1.0,abs(vRU.x*2.-1.))*0.3;
        float pot = vPool*0.5 + pn*0.7 + edgeW;
        float thr = 1.0 - uPud*1.2;
        float pm = smoothstep(thr, thr+0.07, pot) * step(0.02,uPud);
        gPm = pm;
        roughnessFactor = mix(roughnessFactor, roughnessFactor*0.42, uWet*(1.-pm));
        roughnessFactor = mix(roughnessFactor, 0.03, pm);
        float cShad = cloudGroundShadow(vWPos.xz);
        diffuseColor.rgb *= (1.0 - cShad * 0.40) * mix(1.0, 0.6, uWet) * mix(1.0, 0.72, pm);`)
      .replace("#include <normal_fragment_begin>", "#include <normal_fragment_begin>\nvec3 n0 = normal;")
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        vec3 nMix = mix(normal, n0, gPm*0.92);
        if (dot(nMix, nMix) > 1e-12) normal = normalize(nMix);
        if (uRain>0.01 && gPm>0.02) {
          vec2 rp = vWPos.xz*1.7; vec2 id=floor(rp); vec2 f=fract(rp)-0.5; float ph=h21(id);
          float t=fract(uTime*(0.8+ph*0.6)+ph*7.); float r=length(f); float rad=t*0.5;
          float rd=(r-rad)*13.; float w=exp(-rd*rd); float amp=(1.-t)*w*step(h21(id+7.3),uRain*0.85+0.1);
          vec2 dir=f/(r+0.001); vec3 g=vec3(dir.x,0.,dir.y)*amp*cos((r-rad)*34.)*0.9;
          vec3 nRain = normal+(viewMatrix*vec4(g,0.)).xyz*gPm;
          if (dot(nRain, nRain) > 1e-12) normal = normalize(nRain);
        }`);
  };
  mat.customProgramCacheKey = () => "road_cs";
}

export function patchTerrain(mat: THREE.MeshStandardMaterial, strength = 1) {
  const dt = detailTex();
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uDetail: { value: dt }, uWet: U.uWet, uNight: U.uNight, uStr: { value: strength }, uCloud: U.uCloud, uCloudShadow: U.uCloudShadow, uCloudFlow: U.uCloudFlow, uSunDir: U.uSunDir });
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWP, vWN;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWP=(modelMatrix*vec4(position,1.)).xyz;\nvWN=normalize(mat3(modelMatrix)*normal);");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWP, vWN; uniform sampler2D uDetail; uniform float uWet,uNight,uStr;\n" + NOISE + "\n" + CLOUD_SHAD)
      .replace("#include <color_fragment>", `#include <color_fragment>
        float dd = length(vViewPosition);
        float d1 = texture2D(uDetail, vWP.xz*0.09).r, d2 = texture2D(uDetail, vWP.xz*0.014+0.37).r, d3 = texture2D(uDetail, vWP.xz*0.48).r, d4 = texture2D(uDetail, vWP.xz*1.65+0.19).r;
        float near = 1.0 - smoothstep(22.0, 120.0, dd);
        float det = (d1-0.5)*0.48 + (d2-0.5)*0.45 + (d3-0.5)*0.45*near + (d4-0.5)*0.32*(1.0 - smoothstep(10.0, 55.0, dd));
        diffuseColor.rgb *= clamp(1.0 + det*uStr, 0.45, 1.55);
        float skyGI = clamp(vWN.y * 0.5 + 0.5, 0.0, 1.0);
        diffuseColor.rgb += diffuseColor.rgb * mix(vec3(0.05, 0.04, 0.03), vec3(0.11, 0.16, 0.22), skyGI) * (1.0 - 0.65 * uNight);
        float cShad = cloudGroundShadow(vWP.xz);
        diffuseColor.rgb *= (1.0 - cShad * 0.46) * mix(1.0, 0.72, uWet);`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        float nd = length(vViewPosition);
        float nFade = 1.0 - smoothstep(18.0, 110.0, nd);
        if (nFade > 0.01) {
          float hC = texture2D(uDetail, vWP.xz*0.55).r;
          float hX = texture2D(uDetail, vWP.xz*0.55 + vec2(0.015, 0.0)).r;
          float hZ = texture2D(uDetail, vWP.xz*0.55 + vec2(0.0, 0.015)).r;
          vec3 tn = normal + (viewMatrix * vec4((hC - hX) * 1.15 * nFade * uStr, 0.0, (hC - hZ) * 1.15 * nFade * uStr, 0.0)).xyz;
          if (dot(tn, tn) > 1e-12) normal = normalize(tn);
        }`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, roughnessFactor*0.65, uWet);");
  };
  mat.customProgramCacheKey = () => "terrain3_cs";
}

export function patchFoliage(mat: THREE.Material, amp = 1) {
  (mat as any).onBeforeCompile = (sh: any) => {
    Object.assign(sh.uniforms, { uTime: U.uTime, uWind: U.uWind, uAmp: { value: amp }, uWet: U.uWet });
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime,uWind,uAmp;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        {
          #ifdef USE_INSTANCING
          vec3 ip = vec3(instanceMatrix[3].x, 0., instanceMatrix[3].z);
          #else
          vec3 ip = vec3(0.);
          #endif
          float hh = max(position.y, 0.);
          float sw = sin(uTime*1.25 + ip.x*0.19 + ip.z*0.13 + hh*0.3);
          float sw2 = sin(uTime*3.1 + position.x*1.9 + position.z*1.4 + ip.x*0.7);
          float gust = 0.6 + 0.4*sin(uTime*0.37 + ip.x*0.01);
          transformed.x += (sw*0.7 + sw2*0.18)*uWind*gust*0.04*hh*uAmp;
          transformed.z += (sw*0.35 + sw2*0.12)*uWind*gust*0.04*hh*uAmp;
        }`);
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nuniform float uWet;")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb *= mix(1.0,0.78,uWet);");
  };
  (mat as any).customProgramCacheKey = () => "foliage" + amp;
}

export function patchWater(mat: THREE.MeshStandardMaterial, hp: { tex: THREE.DataTexture; x0: number; z0: number; sx: number; sz: number; nx: number; nz: number; hmin: number; hmax: number; waterY: number; shallow: THREE.Color; deep: THREE.Color }) {
  const wn = waterNormal();
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, {
      uTime: U.uTime, uWave: U.uWave, uWN: { value: wn }, uHT: { value: hp.tex }, uBox: { value: new THREE.Vector4(hp.x0, hp.z0, hp.sx, hp.sz) },
      uGrid: { value: new THREE.Vector2(hp.nx, hp.nz) }, uRange: { value: new THREE.Vector2(hp.hmin, hp.hmax) }, uWY: { value: hp.waterY },
      uShallow: { value: hp.shallow }, uDeep: { value: hp.deep }, uRain: U.uRain, uWind: U.uWind,
    });
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWP; uniform float uTime,uWave;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vec3 wp0 = (modelMatrix*vec4(position,1.)).xyz;
        transformed.y += (sin(wp0.x*0.05+uTime*0.9)*0.5 + sin(wp0.z*0.07-uTime*0.7)*0.4 + sin((wp0.x+wp0.z)*0.13+uTime*1.6)*0.2)*uWave;
        vWP=(modelMatrix*vec4(transformed,1.)).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>
        varying vec3 vWP; uniform float uTime,uWY,uRain,uWind; uniform sampler2D uWN,uHT; uniform vec4 uBox; uniform vec2 uGrid,uRange; uniform vec3 uShallow,uDeep;
        ${NOISE}
        float terrH(vec2 ij){ vec2 c=clamp(ij,vec2(0.),uGrid); vec4 t=texture2D(uHT,(c+0.5)/(uGrid+1.)); return uRange.x+(t.r*255.*256.+t.g*255.)/65535.*(uRange.y-uRange.x); }
        float depthAt(vec2 w){ vec2 f=(w-uBox.xy)/uBox.zw*uGrid; vec2 i=floor(f), fr=fract(f);
          float a=terrH(i),b=terrH(i+vec2(1,0)),c=terrH(i+vec2(0,1)),d=terrH(i+vec2(1,1)); return uWY-mix(mix(a,b,fr.x),mix(c,d,fr.x),fr.y); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        float dep = depthAt(vWP.xz);
        float dm = smoothstep(0.0, 14.0, dep);
        diffuseColor.rgb = mix(uShallow, uDeep, dm);
        diffuseColor.a = mix(0.28, 0.93, smoothstep(0.0, 3.5, dep)) * step(-0.2, dep);
        float fw = vn(vWP.xz*0.7 + uTime*0.35)*0.6 + vn(vWP.xz*2.3 - uTime*0.5)*0.4;
        float foam = smoothstep(1.6 + sin(uTime*1.1+vWP.x*0.1)*0.7, 0.0, dep) * smoothstep(0.35,0.75,fw);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.95), foam*0.9); diffuseColor.a = max(diffuseColor.a, foam*0.95);`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        float wF1 = sin(dot(vWP.xz, vec2(0.41, 0.27)) + uTime * 2.1);
        float wF2 = sin(dot(vWP.xz, vec2(-0.33, 0.49)) - uTime * 1.7);
        float wF3 = sin(dot(vWP.xz, vec2(0.82, -0.44)) + uTime * 3.1);
        float wF4 = sin(dot(vWP.xz, vec2(-0.67, -0.78)) - uTime * 2.6);
        vec2 ruv1 = vec2(vWP.x * 0.80 - vWP.z * 0.60, vWP.x * 0.60 + vWP.z * 0.80) * 0.022 + vec2(uTime * 0.011, uTime * 0.007);
        vec2 ruv2 = vec2(vWP.x * 0.35 + vWP.z * 0.93, -vWP.x * 0.93 + vWP.z * 0.35) * 0.058 - vec2(uTime * 0.015, -uTime * 0.012);
        vec3 n1 = texture2D(uWN, ruv1).xyz * 2. - 1.;
        vec3 n2 = texture2D(uWN, ruv2).xyz * 2. - 1.;
        vec2 waveN = vec2(wF1 * 0.28 - wF2 * 0.24 + wF3 * 0.18 - wF4 * 0.14, wF1 * 0.18 + wF2 * 0.31 - wF3 * 0.12 - wF4 * 0.18) * 0.35;
        vec3 nn = vec3(n1.xy * 0.32 + n2.xy * 0.24 + waveN, 1.0) * (0.28 + uWind * 0.22 + uRain * 0.28);
        vec3 wn = normal + (viewMatrix * vec4(nn.x, 0., nn.y, 0.)).xyz;
        if (dot(wn, wn) > 1e-12) normal = normalize(wn);`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = 0.05 + uRain*0.1;");
  };
  mat.customProgramCacheKey = () => "water";
}

let _carDirtTex: THREE.Texture | null = null;
function carDirtTex(): THREE.Texture {
  if (_carDirtTex) return _carDirtTex;
  if (typeof Image === "undefined") {
    const dt = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
    dt.wrapS = dt.wrapT = THREE.RepeatWrapping;
    dt.needsUpdate = true;
    return (_carDirtTex = dt);
  }
  const t = new THREE.TextureLoader().load("/textures/car/dirt_mask.jpg");
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return (_carDirtTex = t);
}

// Brilho de pista molhada + acúmulo natural de areia/poeira nas laterais, baixo e rodas + sombras de nuvens + GI + roll-off fotográfico
export function patchCarWet(mat: THREE.Material, wrapStrength = 1.0, isTire?: boolean) {
  const dirtU = (mat as any)._carDirtU ?? ((mat as any)._carDirtU = { value: 0 });
  const baseYU = (mat as any)._carBaseYU ?? ((mat as any)._carBaseYU = { value: 0 });
  const tireFlag = isTire ?? (!!(mat as any)._isTireMat || /tire|tyre|tread|pneu|rubber/i.test(mat.name || ""));
  (mat as any).onBeforeCompile = (sh: any) => {
    Object.assign(sh.uniforms, {
      uWet: U.uWet,
      uSunDir: U.uSunDir,
      uSunColor: U.uSunColor,
      uZenith: U.uZenith,
      uHorizon: U.uHorizon,
      uCloud: U.uCloud,
      uCloudShadow: U.uCloudShadow,
      uCloudFlow: U.uCloudFlow,
      uNight: U.uNight,
      uWrap: { value: wrapStrength },
      uIsTire: { value: tireFlag ? 1.0 : 0.0 },
      tCarDirt: { value: carDirtTex() },
      uCarDirt: dirtU,
      uCarBaseY: baseYU,
    });
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vCarWP;\nvarying vec3 vCarLP;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvCarLP = transformed; vCarWP = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vCarWP;
varying vec3 vCarLP;
uniform float uWet, uNight, uWrap, uIsTire, uCarDirt, uCarBaseY;
uniform vec3 uSunColor, uZenith, uHorizon;
uniform sampler2D tCarDirt;
${NOISE}
${CLOUD_SHAD}
${DIFFUSE_GI_PARS}`
      )
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        float _sandDustMask = 0.0;
        if (uCarDirt > 0.01) {
          float relH = max(0.0, vCarWP.y - uCarBaseY);
          float dirtTexA = texture2D(tCarDirt, vCarLP.xz * 1.85 + vec2(vCarLP.y * 0.9, 0.13)).r;
          float dirtTexB = texture2D(tCarDirt, vCarLP.xy * 2.40 + vec2(0.41, vCarLP.z * 1.3)).r;
          float microD = dirtTexA * 0.58 + dirtTexB * 0.42;
          float sprayN = vn(vCarLP.xz * 8.5 + vec2(vCarLP.y * 12.0, 2.7)) * 0.55 + microD * 0.45;
          if (uIsTire > 0.5) {
            // Nos pneus: poeira granular sutil preservando 100% da textura e sulcos da borracha (nunca cor chapada)
            float lumaTire = clamp(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)), 0.02, 1.0);
            float fineGrain = microD * (0.45 + 0.55 * vn(vCarLP.yz * 28.0 + vCarLP.xy * 24.0));
            float speck = smoothstep(0.22, 0.86, fineGrain);
            _sandDustMask = clamp(speck * uCarDirt * 0.34, 0.0, 0.32);
            vec3 dustCol = mix(vec3(0.46, 0.37, 0.27), vec3(0.62, 0.50, 0.37), microD);
            vec3 texturedDust = dustCol * clamp(0.48 + lumaTire * 2.6, 0.42, 1.18);
            diffuseColor.rgb = mix(diffuseColor.rgb, texturedDust, _sandDustMask);
          } else {
            float lowBand = 1.0 - smoothstep(0.08, 0.54, relH);
            float sideFeather = (1.0 - smoothstep(0.30, 0.92, relH)) * 0.62;
            float rawCov = clamp(lowBand * 0.85 + sideFeather * smoothstep(0.26, 0.80, sprayN), 0.0, 1.0);
            _sandDustMask = clamp(rawCov * uCarDirt * (0.52 + 0.48 * microD), 0.0, 0.70);
            vec3 sandCol = mix(vec3(0.52, 0.41, 0.29), vec3(0.67, 0.54, 0.39), microD * 0.65 + sprayN * 0.35);
            diffuseColor.rgb = mix(diffuseColor.rgb, sandCol, _sandDustMask);
          }
        }`
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, max(0.08, roughnessFactor * 0.78), uWet * (1.0 - _sandDustMask));
if (_sandDustMask > 0.01) roughnessFactor = mix(roughnessFactor, uIsTire > 0.5 ? 0.96 : 0.92, _sandDustMask);`
      )
      .replace(
        "#include <lights_fragment_begin>",
        `#include <lights_fragment_begin>
#ifdef USE_CLEARCOAT
if (_sandDustMask > 0.01) {
  material.clearcoat *= (1.0 - _sandDustMask * 0.92);
  material.clearcoatRoughness = mix(material.clearcoatRoughness, 0.85, _sandDustMask);
}
#endif`
      )
      .replace(
        "#include <lights_fragment_end>",
        `if (uWrap > 0.01) {
  applyRealisticDiffuseAndGI(geometryNormal, geometryViewDir, material.roughness, material.metalness, uSunDir, uSunColor, uZenith, uHorizon, uCloud, uNight, uWrap, reflectedLight.directDiffuse, irradiance);
}
#include <lights_fragment_end>
{
  float cShCar = cloudGroundShadow(vCarWP.xz);
  reflectedLight.directDiffuse *= 1.0 - cShCar * 0.45;
  reflectedLight.directSpecular *= 1.0 - cShCar * 0.75;
  vec3 wnCar = normalize((vec4(geometryNormal, 0.0) * viewMatrix).xyz);
  float sunFace = dot(wnCar, uSunDir);
  float underOcc = smoothstep(-0.68, 0.28, wnCar.y);
  float backOcc = mix(0.46, 1.0, smoothstep(-0.58, 0.34, sunFace));
  float skyUpCar = smoothstep(-0.35, 0.65, wnCar.y);
  float aoCar = mix(0.28, 1.0, underOcc) * backOcc;
  float ndvR = clamp(dot(geometryNormal, geometryViewDir), 0.02, 1.0);
  float fresRefl = mix(0.88, 1.15, pow(max(1.0 - ndvR, 1e-4), 3.0)) * (1.0 - _sandDustMask * 0.72);
  reflectedLight.indirectDiffuse *= aoCar;
  reflectedLight.indirectSpecular = reflectedLight.indirectSpecular * fresRefl * mix(0.28, 1.0, skyUpCar) * mix(0.50, 1.0, backOcc) * mix(1.0, 0.82, uNight)
    + mix(uHorizon, uZenith, 0.50) * (0.010 + 0.014 * uCloud) * skyUpCar * backOcc * fresRefl * (1.0 - 0.85 * uNight) * (1.0 - _sandDustMask);
}`
      )
      .replace(
        "#include <opaque_fragment>",
        `vec3 hiEx = max(vec3(0.0), outgoingLight - vec3(0.90));
outgoingLight = min(outgoingLight, vec3(0.90)) + hiEx / (vec3(1.0) + hiEx * 0.88);
#include <opaque_fragment>`
      );
  };
  (mat as any).customProgramCacheKey = () => "carwet6_" + Math.round(wrapStrength * 10) + "_" + (tireFlag ? "t" : "b");
}
