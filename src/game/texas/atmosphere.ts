import * as THREE from 'three';
import { CSM } from 'three/examples/jsm/csm/CSM.js';
import { DIFFUSE_GI_PARS } from '../shaders';

export const ATM = {
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunColor: { value: new THREE.Color(1, 1, 1) },
  uZenith: { value: new THREE.Color(0.1, 0.3, 0.7) },
  uHorizon: { value: new THREE.Color(0.6, 0.75, 0.9) },
  uFogColor: { value: new THREE.Color(0.6, 0.75, 0.9) },
  uFogDensity: { value: 6.0e-5 },
  uGroundFog: { value: 1.2e-4 },
  uFogK: { value: 1 / 260 },
  uTime: { value: 0 },
  uCloudTime: { value: 0 },
  uCloudCover: { value: 0.34 },
  uCloudShadowStr: { value: 0.85 },
  uGiMul: { value: 1.05 },
  uVolDens: { value: 0.78 },
  uNight: { value: 0 },
};

const ATMOS_FRAG = /* glsl */ `
varying vec3 vFogRay;
uniform vec3 uSunDir; uniform vec3 uSunColor; uniform vec3 uFogColor;
uniform float uFogDensity; uniform float uGroundFog; uniform float uFogK;
vec3 applyAtmos(vec3 col){
  float dist = length(vFogRay);
  vec3 dir = vFogRay / max(dist, 0.001);
  // Perspectiva aérea limpa: primeiro e médio planos 100% nítidos e ricos em contraste; névoa só cresce no horizonte distante
  float effDist = max(0.0, dist - 105.0) * smoothstep(85.0, 420.0, dist);
  float a = uFogK * dir.y;
  float f = abs(a) < 1e-4 ? effDist : (1.0 - exp(min(-a * effDist, 40.0))) / a;
  float worldH = max(cameraPosition.y + vFogRay.y, 0.0);
  float valleyMist = uGroundFog * (0.45 * exp(-uFogK * max(cameraPosition.y, 0.0)) + 0.35 * exp(-worldH * 0.022)) * f;
  float farHaze = smoothstep(2600.0, 21000.0, dist) * 0.42;
  float tau = uFogDensity * effDist + valleyMist + farHaze;
  vec3 T = max(exp(-tau * vec3(0.84, 0.96, 1.18)), vec3(0.09, 0.11, 0.15));
  float sd = max(dot(dir, uSunDir), 0.0);
  float horizonUp = smoothstep(-0.10, 0.12, uSunDir.y);
  float sunsetK = smoothstep(0.38, 0.04, uSunDir.y) * smoothstep(-0.12, 0.0, uSunDir.y);
  vec3 mieTint = mix(uSunColor, vec3(1.0, 0.56, 0.18), sunsetK * 0.50);
  // Espalhamento Mie concentrado perto do sol — fora do eixo solar mantém contraste azul-ardósia sem lavar tudo em bege/amarelo
  float miePhase = pow(sd, 10.0) * (0.09 + 0.16 * sunsetK) + pow(sd, 36.0) * (0.30 + 0.34 * sunsetK);
  vec3 coolScatter = mix(uFogColor, mix(uFogColor, vec3(0.46, 0.56, 0.72), 0.36), (1.0 - pow(sd, 2.0)) * horizonUp);
  vec3 fogC = coolScatter + mieTint * miePhase * horizonUp;
  vec3 outC = col * T + fogC * (1.0 - T);
  float nearAir = smoothstep(140.0, 1200.0, dist) * exp(-max(0.0, dir.y) * 4.0);
  outC += mieTint * pow(sd, 14.0) * nearAir * 0.08 * horizonUp;
  return outC;
}
`;
export const ATMOS_FRAG_CHUNK = ATMOS_FRAG;

/** Injeta perspectiva aérea, sombras de nuvens sincronizadas, iluminação difusa Burley + GI do céu/solo em materiais PBR com CSM. */
export function patchAtmos(shader: { uniforms: Record<string, { value: unknown }>; vertexShader: string; fragmentShader: string }, _cloudShadow = true) {
  shader.uniforms.uSunDir = ATM.uSunDir;
  shader.uniforms.uSunColor = ATM.uSunColor;
  shader.uniforms.uFogColor = ATM.uFogColor;
  shader.uniforms.uFogDensity = ATM.uFogDensity;
  shader.uniforms.uGroundFog = ATM.uGroundFog;
  shader.uniforms.uFogK = ATM.uFogK;
  shader.uniforms.uGiZenith = ATM.uZenith;
  shader.uniforms.uGiHorizon = ATM.uHorizon;
  shader.uniforms.uGiCloud = ATM.uCloudCover;
  shader.uniforms.uGiNight = ATM.uNight;
  shader.uniforms.uGiMul = ATM.uGiMul;
  shader.uniforms.uCloudCover = ATM.uCloudCover;
  shader.uniforms.uCloudTime = ATM.uCloudTime;
  shader.uniforms.uCloudShadowStr = ATM.uCloudShadowStr;
  shader.vertexShader = shader.vertexShader
    .replace('#include <fog_pars_vertex>', '#include <fog_pars_vertex>\nvarying vec3 vFogRay;')
    .replace('#include <fog_vertex>', '#include <fog_vertex>\nvFogRay = transpose(mat3(viewMatrix)) * mvPosition.xyz;');
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <fog_pars_fragment>',
      '#include <fog_pars_fragment>\nuniform vec3 uGiZenith, uGiHorizon;\nuniform float uGiCloud, uGiNight, uGiMul, uCloudShadowStr;\n' +
        ATMOS_FRAG +
        '\n' +
        DIFFUSE_GI_PARS +
        '\n' +
        CLOUD_SHADOW_GLSL
    )
    .replace(
      '#include <lights_fragment_end>',
      `applyRealisticDiffuseAndGI(geometryNormal, geometryViewDir, material.roughness, material.metalness, uSunDir, uSunColor, uGiZenith, uGiHorizon, uGiCloud, uGiNight, 0.88 * uGiMul, reflectedLight.directDiffuse, irradiance);
#include <lights_fragment_end>
{
  float _csW = texasCloudShadow(cameraPosition + vFogRay) * uCloudShadowStr;
  reflectedLight.directDiffuse *= 1.0 - _csW * 0.48;
  reflectedLight.directSpecular *= 1.0 - _csW * 0.78;
}`
    )
    .replace('#include <tonemapping_fragment>', 'gl_FragColor.rgb = applyAtmos(gl_FragColor.rgb);\n#include <tonemapping_fragment>');
}

export const SKY_FN = /* glsl */ `
uniform vec3 uSunDir; uniform vec3 uSunColor; uniform vec3 uZenith; uniform vec3 uHorizon;
uniform float uTime; uniform float uCloudCover; uniform float uNight;
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
float fbm4(vec2 p){ float a = 0.5, s = 0.0; for(int i=0;i<4;i++){ s += a*vn(p); p = p*2.03 + vec2(17.1, 9.3); a *= 0.5; } return s; }
float cloudD(vec2 p, float scale, float cov, float t){
  vec2 q = p * scale + vec2(t * 0.006, t * 0.002);
  float base = fbm4(q + 1.7 * fbm4(q * 0.5));
  float det = fbm4(q * 4.0 + vec2(5.0, t * 0.01));
  float d = smoothstep(0.64 - cov * 0.34, 0.92 - cov * 0.2, base);
  return clamp(d - det * 0.32 * (1.0 - d * 0.6), 0.0, 1.0);
}
vec3 cloudLayer(vec3 col, vec3 d, float alt, float scale, float cov, float sunStep, float strength){
  if (d.y < 0.012) return col;
  float t = alt / d.y;
  vec2 p = cameraPosition.xz + d.xz * t;
  float dens = cloudD(p, scale, cov, uTime);
  if (dens < 0.003) return col;
  vec2 sdir = normalize(uSunDir.xz + 1e-4) * sunStep;
  float dl = cloudD(p + sdir, scale, cov, uTime);
  float light = clamp(1.0 - (dl - dens * 0.4) * 1.5, 0.0, 1.0);
  float sd = max(dot(d, uSunDir), 0.0);
  float sunUp = smoothstep(-0.15, 0.1, uSunDir.y);
  float sunsetK = smoothstep(0.36, 0.04, uSunDir.y) * smoothstep(-0.10, 0.01, uSunDir.y);
  vec3 shadeBase = mix(uZenith, uHorizon, 0.42) * 0.58 + vec3(0.02);
  vec3 shadeSunset = vec3(0.11, 0.13, 0.22) + uHorizon * 0.16;
  vec3 shadeC = mix(shadeBase, shadeSunset, sunsetK * 0.85);
  vec3 litC = uSunColor * (1.12 + sunsetK * 0.28) * sunUp + mix(uZenith, uHorizon, 0.50) * 0.32;
  vec3 cc = mix(shadeC, litC, light);
  cc += uSunColor * pow(sd, 4.8) * (1.0 - dens * 0.50) * (0.62 + 0.48 * sunsetK) * sunUp;
  float fade = smoothstep(0.012, 0.15, d.y);
  col = mix(col, cc, clamp(dens * strength, 0.0, 1.0) * fade);
  return col;
}
vec3 skyColor(vec3 d, bool clouds){
  float y = d.y;
  float h = clamp(y, 0.0, 1.0);
  float sunsetK = smoothstep(0.38, 0.04, uSunDir.y) * smoothstep(-0.12, 0.0, uSunDir.y);
  vec3 col = mix(uZenith, uHorizon, pow(max(1.0 - h, 1e-4), mix(3.2, 2.15, sunsetK)));
  float sd = max(dot(d, uSunDir), 0.0);
  float sunVis = smoothstep(-0.12, 0.02, uSunDir.y);
  // Halo atmosférico alaranjado cinematográfico no atardecer (sem estourar branco)
  vec3 mieTint = mix(uSunColor, vec3(1.0, 0.46, 0.10), sunsetK * 0.65);
  col += mieTint * (pow(max(sd, 1e-4), 4.0) * (0.09 + 0.26 * sunsetK) + pow(max(sd, 1e-4), 24.0) * (0.30 + 0.35 * sunsetK)) * sunVis;
  // Disco solar definido e quente (maior próximo ao horizonte como na fotografia real, sem bloom branco)
  float discCos = mix(0.99982, 0.99885, sunsetK);
  float discMask = smoothstep(discCos - 0.00022, discCos + 0.00016, sd) * sunVis;
  float discCore = smoothstep(discCos, 1.0, sd);
  vec3 discCol = mix(vec3(1.0, 0.55, 0.14), vec3(1.0, 0.92, 0.52), discCore);
  col = mix(col, discCol * (1.65 + 0.45 * discCore), clamp(discMask, 0.0, 1.0));
  if (uNight > 0.01 && y > 0.0) {
    vec2 sp = d.xz / (y + 0.35) * 380.0;
    float s = step(0.9965, h21(floor(sp))) * (0.3 + 0.7 * h21(floor(sp) + 3.0)) * 0.7;
    col += vec3(s) * uNight * smoothstep(0.0, 0.25, y) * 0.8;
  }
  if (clouds) {
    col = cloudLayer(col, d, 2400.0, 0.00022, uCloudCover, 380.0, 1.25);
    col = cloudLayer(col, d, 4300.0, 0.00012, uCloudCover * 0.8, 600.0, 0.8);
    // cirros altos dourados/alaranjados
    if (y > 0.01) {
      float t2 = 9000.0 / y;
      vec2 p2 = (cameraPosition.xz + d.xz * t2) * vec2(0.00006, 0.00022);
      float c2 = smoothstep(0.5, 0.85, fbm4(p2 + vec2(uTime * 0.003, 0.0))) * 0.45 * smoothstep(0.01, 0.2, y);
      col = mix(col, mix(uHorizon, uSunColor, 0.55) * 0.95 + 0.04, c2 * smoothstep(-0.15, 0.1, uSunDir.y));
    }
  }
  col = mix(col, uHorizon * 0.62, smoothstep(0.0, -0.06, y));
  return clamp(col, vec3(0.0), vec3(3.2));
}
`;

export const CLOUD_SHADOW_GLSL = /* glsl */ `
uniform float uCloudCover;
uniform float uCloudTime;
float txH21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float txVn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(txH21(i), txH21(i+vec2(1,0)), f.x), mix(txH21(i+vec2(0,1)), txH21(i+vec2(1,1)), f.x), f.y); }
float texasCloudShadow(vec3 wpos){
  if (uCloudCover < 0.03) return 0.0;
  float sunVis = smoothstep(0.04, 0.22, uSunDir.y);
  if (sunVis <= 0.001) return 0.0;
  vec2 p = wpos.xz + uSunDir.xz * ((2400.0 - wpos.y) / max(0.18, uSunDir.y));
  vec2 q = p * 0.00022 + vec2(uCloudTime * 0.006, uCloudTime * 0.002);
  float base = txVn(q) * 0.64 + txVn(q * 2.15 + vec2(4.7, 9.2)) * 0.36;
  float d = smoothstep(0.56 - uCloudCover * 0.34, 0.86 - uCloudCover * 0.2, base);
  return d * sunVis;
}
`;

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main(){ vDir = position; vec4 p = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * p; gl_Position.z = gl_Position.w * 0.99999; }
`;
function makeSkyMesh(clouds = true) {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: ATM.uSunDir, uSunColor: ATM.uSunColor, uZenith: ATM.uZenith, uHorizon: ATM.uHorizon,
      uTime: ATM.uTime, uCloudCover: ATM.uCloudCover, uNight: ATM.uNight,
    },
    vertexShader: SKY_VERT,
    fragmentShader: `varying vec3 vDir;\n${SKY_FN}\nvoid main(){\n  vec3 col = skyColor(normalize(vDir), ${clouds ? 'true' : 'false'});\n  gl_FragColor = vec4(col, 1.0);\n  #include <tonemapping_fragment>\n  #include <colorspace_fragment>\n}`,
    side: THREE.BackSide, depthWrite: false, depthTest: false,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(1, clouds ? 40 : 20, clouds ? 20 : 12), mat);
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}

type Key = { e: number; z: number[]; h: number[]; s: number[] };
const KEYS: Key[] = [
  { e: -0.30, z: [0.004, 0.008, 0.024], h: [0.012, 0.018, 0.036], s: [0.0, 0.0, 0.0] },
  { e: -0.09, z: [0.020, 0.035, 0.092], h: [0.22, 0.095, 0.088], s: [0.0, 0.0, 0.0] },
  { e: 0.00,  z: [0.08, 0.12, 0.28],    h: [0.84, 0.36, 0.16],   s: [1.0, 0.45, 0.16] },
  { e: 0.07,  z: [0.10, 0.18, 0.38],    h: [0.90, 0.48, 0.24],   s: [1.0, 0.58, 0.26] },
  { e: 0.19,  z: [0.09, 0.21, 0.49],    h: [0.84, 0.55, 0.35],   s: [1.0, 0.72, 0.42] },
  { e: 0.32,  z: [0.08, 0.25, 0.58],    h: [0.76, 0.62, 0.48],   s: [1.0, 0.84, 0.60] },
  { e: 0.58,  z: [0.07, 0.27, 0.68],    h: [0.54, 0.70, 0.88],   s: [1.0, 0.96, 0.89] },
  { e: 1.00,  z: [0.07, 0.27, 0.68],    h: [0.54, 0.70, 0.88],   s: [1.0, 0.96, 0.89] },
];

export class Atmosphere {
  time = 16.6;
  speed = 0.012; // horas de jogo por segundo
  sky = makeSkyMesh(true);
  envSky = makeSkyMesh(false);
  envScene = new THREE.Scene();
  sun = new THREE.DirectionalLight(0xffffff, 3);
  hemi = new THREE.HemisphereLight(0x88aad0, 0x6b5a45, 0.3);
  csm: CSM | null = null;
  private csmSplits = [0.045, 0.22, 1.0];
  private csmLastFov = -1;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private lastEnvT = -999;
  private envAccum = 0;
  scene: THREE.Scene;
  shadowSize = 2048;
  shadowQuality = 2;
  elevation = 0.3;
  cloudyTint = 0;
  sunMul = 1.15;
  sunTemp = 0.2;
  private shadowSoftness = 1;

  constructor(private renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    this.scene = scene;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.sky.scale.setScalar(80000);
    this.envSky.scale.setScalar(50000);
    this.envScene.add(this.envSky);
    scene.add(this.sky);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(this.shadowSize, this.shadowSize);
    const sc = this.sun.shadow.camera;
    sc.left = -230; sc.right = 230; sc.top = 230; sc.bottom = -230; sc.near = 10; sc.far = 1400;
    this.sun.shadow.bias = -0.0002;
    this.sun.shadow.normalBias = 0.06;
    this.sun.shadow.radius = 2.2;
    scene.add(this.sun, this.sun.target, this.hemi);
    this.apply(true);
  }

  /** Ativa Cascaded Shadow Maps (CSM) estabilizado para sombras próximas ultra-nítidas (carros/guias/árvores) e de longo alcance (prédios/montanhas). */
  initCSM(cam: THREE.PerspectiveCamera, shadows: number) {
    this.shadowQuality = shadows;
    if (this.csm) {
      this.csm.remove();
      this.csm.dispose();
      this.csm = null;
    }
    if (shadows <= 0) {
      this.sun.castShadow = false;
      if (!this.sun.parent) this.scene.add(this.sun, this.sun.target);
      return;
    }
    if (this.sun.parent) {
      this.scene.remove(this.sun, this.sun.target);
    }
    const cascades = shadows >= 3 ? 4 : shadows === 2 ? 3 : 2;
    const mapSize = shadows >= 3 ? 1024 : shadows === 2 ? 896 : 640;
    const maxFar = shadows >= 3 ? 460 : shadows === 2 ? 300 : 210;
    this.csmSplits = cascades === 4 ? [0.05, 0.20, 0.50, 1.0] : cascades === 3 ? [0.06, 0.28, 1.0] : [0.16, 1.0];
    this.shadowSize = mapSize;
    this.csmLastFov = cam.fov;
    this.csm = new CSM({
      camera: cam,
      parent: this.scene,
      cascades,
      maxFar,
      mode: 'custom',
      customSplitsCallback: (_n, _near, _far, target) => {
        target.push(...this.csmSplits);
      },
      shadowMapSize: mapSize,
      shadowBias: -0.00014,
      lightNear: 1,
      lightFar: 1800,
      lightMargin: 155,
      lightDirection: ATM.uSunDir.value.clone().negate(),
      lightIntensity: this.sun.intensity,
    });
    this.csm.fade = true;
    const biasArr = [-0.00014, -0.00028, -0.00055, -0.00095];
    const nBiasArr = [0.008, 0.045, 0.14, 0.30];
    const radArr = [1.4, 1.8, 2.2, 2.6];
    this.csm.lights.forEach((l, idx) => {
      l.shadow.bias = biasArr[idx] ?? -0.0006;
      l.shadow.normalBias = nBiasArr[idx] ?? 0.22;
      l.shadow.radius = radArr[idx] ?? 2.2;
    });
    this.bindScene(this.scene);
    this.syncCSMLights();
    this.csm.updateFrustums();
  }

  /** Vincula CSM a qualquer material sem sobrescrever hooks pré-existentes (patchAtmos, terreno, asfalto, vegetação, carros). */
  bindMaterial(mat: THREE.Material) {
    const csm = this.csm;
    if (!csm || !mat) return;
    if (!(mat as any).isMeshStandardMaterial && !(mat as any).isMeshPhysicalMaterial && !(mat as any).isMeshLambertMaterial && !(mat as any).isMeshPhongMaterial) return;
    if ((mat as any)._csmBound === csm) return;
    (mat as any)._csmBound = csm;
    mat.defines = mat.defines || {};
    mat.defines.USE_CSM = 1;
    mat.defines.CSM_CASCADES = csm.cascades;
    const prevCompile = (mat as any)._origOnBeforeCompile ?? mat.onBeforeCompile;
    (mat as any)._origOnBeforeCompile = prevCompile;
    const prevKey = (mat as any)._origCacheKey ?? mat.customProgramCacheKey;
    (mat as any)._origCacheKey = prevKey;
    const breaksVec2: THREE.Vector2[] = [];
    mat.onBeforeCompile = function (shader, renderer) {
      if (prevCompile) prevCompile.call(mat, shader, renderer);
      const cam = csm.camera as THREE.PerspectiveCamera;
      const far = Math.min(cam.far, csm.maxFar);
      (csm as any)._getExtendedBreaks(breaksVec2);
      shader.uniforms.CSM_cascades = { value: breaksVec2 };
      shader.uniforms.cameraNear = { value: cam.near };
      shader.uniforms.shadowFar = { value: far };
      (csm.shaders as Map<any, any>).set(mat, shader);
    };
    mat.customProgramCacheKey = function () {
      const k = prevKey ? prevKey.call(mat) : '';
      return `${k}_csm${csm.cascades}`;
    };
    (csm.shaders as Map<any, any>).set(mat, null);
    mat.needsUpdate = true;
  }

  bindScene(root: THREE.Object3D) {
    if (!this.csm) return;
    root.traverse((o: any) => {
      if (!o.isMesh || !o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) if (m) this.bindMaterial(m);
    });
  }

  setShadowSize(s: number) {
    this.shadowSize = s;
    this.sun.shadow.mapSize.set(s, s);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
  }

  sunDirection(t: number, out = new THREE.Vector3()) {
    const a = ((t - 6) / 12) * Math.PI;
    return out.set(Math.cos(a), Math.sin(a) * 0.92, 0.35).normalize();
  }

  private interp(e: number) {
    let i = 0;
    while (i < KEYS.length - 2 && e > KEYS[i + 1].e) i++;
    const a = KEYS[i], b = KEYS[i + 1];
    const t = Math.min(1, Math.max(0, (e - a.e) / (b.e - a.e)));
    const m = (x: number[], y: number[]) => x.map((v, k) => v + (y[k] - v) * t);
    return { z: m(a.z, b.z), h: m(a.h, b.h), s: m(a.s, b.s) };
  }

  setSoftness(s: number) {
    const k = Math.max(0.3, Math.min(1.8, s));
    if (Math.abs(k - this.shadowSoftness) < 0.02) return;
    this.shadowSoftness = k;
    this.sun.shadow.radius = 2.2 * k;
    if (this.csm) {
      this.csm.lights.forEach((l, idx) => {
        l.shadow.radius = (idx === 0 ? 1.85 : idx === 1 ? 2.2 : 2.6) * k;
      });
    }
  }

  private syncCSMLights(atten = 1) {
    if (!this.csm) return;
    for (const l of this.csm.lights) {
      l.color.copy(this.sun.color);
      l.intensity = this.sun.intensity * atten;
    }
  }

  apply(force = false) {
    const dir = this.sunDirection(this.time, ATM.uSunDir.value);
    const e = dir.y;
    this.elevation = e;
    const k = this.interp(e);
    const day = Math.min(1, Math.max(0, (e + 0.03) / 0.30));
    const sunsetW = Math.min(1, Math.max(0, (0.36 - e) / 0.24)) * Math.min(1, Math.max(0, (e + 0.06) / 0.08));
    const cloud = ATM.uCloudCover.value;
    const ct = this.cloudyTint * day * (0.45 + 0.55 * cloud);
    const lMix = (c: number[], t: number[], a: number) => [c[0] + (t[0] - c[0]) * a, c[1] + (t[1] - c[1]) * a, c[2] + (t[2] - c[2]) * a];
    const zk = lMix(k.z, [0.22, 0.27, 0.33], ct * 0.65);
    const hk = lMix(k.h, [0.46, 0.50, 0.55], ct * 0.68);
    const sRaw = lMix(k.s, [0.80, 0.84, 0.88], ct * 0.48);
    // Temperatura Kelvin solar ajustável (-1 frio crisp -> +1 dourado quente)
    const tK = Math.max(-1, Math.min(1, this.sunTemp));
    const sk = [
      Math.max(0.1, sRaw[0] * (1 + tK * 0.10)),
      Math.max(0.1, sRaw[1] * (1 + (tK > 0 ? tK * 0.03 : -tK * 0.01))),
      Math.max(0.1, sRaw[2] * (1 - tK * 0.12)),
    ];
    ATM.uZenith.value.setRGB(zk[0], zk[1], zk[2]);
    ATM.uHorizon.value.setRGB(hk[0], hk[1], hk[2]);
    ATM.uSunColor.value.setRGB(sk[0], sk[1], sk[2]);
    ATM.uFogColor.value.setRGB(hk[0] * 0.88 + zk[0] * 0.12, hk[1] * 0.86 + zk[1] * 0.14, hk[2] * 0.78 + zk[2] * 0.26);
    ATM.uNight.value = 1 - Math.min(1, Math.max(0, (e + 0.2) / 0.2));
    this.sun.color.setRGB(sk[0], sk[1], sk[2]);
    // Luz solar física com maior separação luz/sombra e céu azul preservando profundidade e sombras ricas
    this.sun.intensity = (2.58 + 0.26 * (1 - cloud)) * Math.pow(day, 0.68) * (1 - cloud * 0.34) * (1 - ct * 0.14) * Math.max(0.25, Math.min(2.2, this.sunMul));
    // Separação cromática física de GI: sombras com azul celeste limpo vs solo quente sem lavar o contraste
    this.hemi.color.setRGB(
      zk[0] * 0.92 + hk[0] * 0.14 * sunsetW + 0.08 + cloud * 0.08,
      zk[1] * 1.02 + hk[1] * 0.12 * sunsetW + 0.11 + cloud * 0.09,
      zk[2] * 1.24 + hk[2] * 0.10 * sunsetW + 0.16 + cloud * 0.08
    );
    this.hemi.groundColor.setRGB(
      (0.28 + 0.14 * sunsetW * (1 - ct * 0.4)) * (0.24 + 0.76 * day),
      (0.22 + 0.07 * sunsetW * (1 - ct * 0.4)) * (0.24 + 0.76 * day),
      (0.18 - 0.01 * sunsetW * (1 - ct * 0.4)) * (0.24 + 0.76 * day)
    );
    this.hemi.intensity = (0.48 + 0.22 * day) * (1 + cloud * 0.28 + ct * 0.20);
    this.scene.environmentIntensity = (0.52 + 0.48 * day) * (1 - cloud * 0.10);
    this.renderer.toneMappingExposure = Math.max(0.90, Math.min(1.08, 0.98 + 0.08 * (1 - day) - 0.02 * sunsetW));
    if (e < -0.02) {
      this.sun.color.setRGB(0.42, 0.54, 0.90);
      this.sun.intensity = 0.24 * Math.min(1, -e * 6);
      this.sunDirNight();
    }
    this.syncCSMLights();
    if (force || Math.abs(this.time - this.lastEnvT) > 0.12 || this.envAccum > 6) this.updateEnv();
  }

  private sunDirNight() {
    const d = ATM.uSunDir.value;
    this.moonDir.set(-d.x, Math.abs(d.y) + 0.2, -d.z).normalize();
  }
  moonDir = new THREE.Vector3(0, 1, 0);

  private updateEnv() {
    this.lastEnvT = this.time; this.envAccum = 0;
    const rt = this.pmrem.fromScene(this.envScene, 0, 1, 100000);
    if (this.envRT) this.envRT.dispose();
    this.envRT = rt;
    this.scene.environment = rt.texture;
  }

  update(dt: number, center: THREE.Vector3, cam: THREE.Camera, tunnelAtten = 1, updateCsm = true) {
    this.time = (this.time + dt * this.speed) % 24;
    ATM.uTime.value += dt;
    ATM.uCloudTime.value = ATM.uTime.value;
    this.envAccum += dt;
    this.apply();
    this.sky.position.copy(cam.position);
    const e = this.elevation;
    const dir = e < -0.02 ? this.moonDir : ATM.uSunDir.value;
    if (this.csm) {
      this.csm.lightDirection.copy(dir).negate();
      this.syncCSMLights(tunnelAtten);
      if (updateCsm) {
        if ((cam as THREE.PerspectiveCamera).isPerspectiveCamera) {
          const pc = cam as THREE.PerspectiveCamera;
          if (Math.abs(pc.fov - this.csmLastFov) > 4.5) {
            this.csmLastFov = pc.fov;
            this.csm.updateFrustums();
          }
        }
        this.csm.update();
      }
    } else {
      const sx = Math.round(center.x / 4) * 4, sy = Math.round(center.y / 4) * 4, sz = Math.round(center.z / 4) * 4;
      this.sun.intensity *= tunnelAtten;
      this.sun.target.position.set(sx, sy, sz);
      this.sun.position.set(sx + dir.x * 500, sy + dir.y * 500, sz + dir.z * 500);
      this.sun.target.updateMatrixWorld();
    }
  }

  syncShadowCamera(cam: THREE.Camera) {
    if (!this.csm) return;
    if ((cam as THREE.PerspectiveCamera).isPerspectiveCamera) {
      const pc = cam as THREE.PerspectiveCamera;
      if (Math.abs(pc.fov - this.csmLastFov) > 4.5) {
        this.csmLastFov = pc.fov;
        this.csm.updateFrustums();
      }
    }
    this.csm.update();
  }

  updateFrustums() {
    if (this.csm) {
      this.csmLastFov = (this.csm.camera as THREE.PerspectiveCamera).fov ?? this.csmLastFov;
      this.csm.updateFrustums();
    }
  }

  dispose() {
    if (this.csm) { this.csm.remove(); this.csm.dispose(); this.csm = null; }
    this.envRT?.dispose();
    this.pmrem.dispose();
    this.sky.geometry.dispose();
    (this.sky.material as THREE.Material).dispose();
    this.envSky.geometry.dispose();
    (this.envSky.material as THREE.Material).dispose();
  }
}
