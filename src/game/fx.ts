import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { clamp, lerp } from "./noise";
import type { VisualFxConfig } from "./store";

const DEFAULT_FX: VisualFxConfig = {
  filmGrain: 0.14, coldGrading: 0.18, saturation: 1.05, contrast: 1.08,
  bloomStrength: 0.92, cloudyDiffuse: 0.0, aoIntensity: 0.72, motionBlurStrength: 0.80,
  fogDensity: 1.05, wetReflections: 0.18, softShadows: 1.05, adaptiveExposure: 0.75,
  sunIntensity: 1.18, sunTemp: 0.24, godRays: 1.0, volumetricDensity: 0.85,
  lensFlare: 0.95, cloudShadows: 0.85, giIntensity: 1.08,
};

/** Partículas atmosféricas 3D suspensas (poeira dourada e névoa iluminada pelo sol sem travamento de CPU). */
export class AtmosphericDust {
  mesh: THREE.Points;
  private mat: THREE.ShaderMaterial;
  private count: number;
  constructor(scene: THREE.Scene, count = 1400) {
    this.count = count;
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = Math.random();
      pos[i * 3 + 1] = Math.random();
      pos[i * 3 + 2] = Math.random();
      seed[i] = Math.random();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uCam: { value: new THREE.Vector3() },
        uTime: { value: 0 },
        uBox: { value: new THREE.Vector3(44, 16, 44) },
        uSunDir: { value: new THREE.Vector3(0.3, 0.7, 0.2) },
        uSunColor: { value: new THREE.Color(1, 0.85, 0.65) },
        uWind: { value: new THREE.Vector2(0.8, 0.4) },
        uDens: { value: 0.78 },
        uCloud: { value: 0.34 },
        uNight: { value: 0 },
      },
      vertexShader: `
        attribute float aSeed;
        uniform vec3 uCam, uBox;
        uniform vec2 uWind;
        uniform float uTime, uDens;
        varying float vAlpha;
        varying vec3 vWorld;
        void main(){
          vec3 c0 = uCam - vec3(uBox.x * 0.5, uBox.y * 0.28, uBox.z * 0.5);
          vec3 drift = vec3(uWind.x * uTime * (0.4 + 0.5 * aSeed), sin(uTime * 0.55 + aSeed * 19.0) * 0.35 - uTime * 0.08, uWind.y * uTime * (0.4 + 0.5 * aSeed));
          vec3 p = mod(position * uBox + drift - c0, uBox) + c0;
          vWorld = p;
          vec3 dVec = p - cameraPosition;
          float dist = length(dVec);
          float edgeFade = smoothstep(1.6, 4.8, dist) * (1.0 - smoothstep(13.0, 21.5, dist));
          float hFade = smoothstep(0.15, 1.4, p.y - (uCam.y - 2.6));
          float sz = (0.045 + 0.075 * aSeed) * (0.7 + 0.5 * uDens);
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp((sz * 540.0) / max(-mv.z, 0.6), 1.0, 11.0);
          vAlpha = edgeFade * hFade * (0.28 + 0.52 * fract(aSeed * 7.3));
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform vec3 uSunDir, uSunColor;
        uniform float uDens, uCloud, uNight;
        varying float vAlpha;
        varying vec3 vWorld;
        void main(){
          vec2 c = gl_PointCoord - 0.5;
          float r2 = dot(c, c) * 4.0;
          if (r2 > 1.0) discard;
          float soft = exp(-r2 * 4.2) * (1.0 - r2);
          vec3 viewDir = normalize(vWorld - cameraPosition);
          float cosT = max(dot(viewDir, normalize(uSunDir)), 0.0);
          float mie = pow(cosT, 4.5) * 1.15 + 0.14;
          vec3 col = mix(vec3(0.75, 0.80, 0.86), uSunColor * vec3(1.15, 0.96, 0.72), clamp(pow(cosT, 2.0), 0.0, 1.0));
          float vis = (1.0 - 0.45 * uCloud) * (1.0 - 0.85 * uNight) * uDens;
          gl_FragColor = vec4(col * mie * vis * 0.45, vAlpha * soft * clamp(uDens, 0.0, 1.4));
        }`,
    });
    this.mesh = new THREE.Points(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 8;
    scene.add(this.mesh);
  }
  update(time: number, camPos: THREE.Vector3, sunDir: THREE.Vector3, sunColor: THREE.Color, cloudCov: number, volDens: number, night: number, wind = 2) {
    this.mesh.visible = this.count > 0 && volDens > 0.02;
    if (!this.mesh.visible) return;
    const u = this.mat.uniforms;
    u.uTime.value = time;
    u.uCam.value.copy(camPos);
    u.uSunDir.value.copy(sunDir);
    u.uSunColor.value.copy(sunColor);
    u.uCloud.value = cloudCov;
    u.uDens.value = volDens;
    u.uNight.value = night;
    u.uWind.value.set(0.55 + wind * 0.14, 0.25 + wind * 0.08);
  }
  dispose() {
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}

class SceneGTAOPass extends GTAOPass {
  _overrideVisibility() {
    const cache = (this as any)._visibilityCache as THREE.Object3D[];
    this.scene.traverse((object: any) => {
      if (!object.visible) return;
      const mat = object.material && !Array.isArray(object.material) ? object.material : null;
      const isSky = object.isMesh && object.scale && object.scale.x > 4000;
      const isCutout = !!(mat && mat.alphaTest > 0);
      const isNoAo = !!(mat && (mat.userData?.noAo || (mat.transparent && mat.depthWrite === false)));
      if (object.isPoints || object.isLine || object.isLine2 || object.isSprite || isSky || isCutout || isNoAo) {
        object.visible = false;
        cache.push(object);
      }
    });
  }
}

// ------------------------------------------------------------------ fitas 3D de vento em alta velocidade
export class WindTrails {
  mesh: THREE.Mesh; max: number; ptr = 0;
  pos: Float32Array; col: Float32Array; life: Float32Array; maxL: Float32Array; vel: Float32Array;
  constructor(scene: THREE.Scene, max = 96) {
    this.max = max;
    this.pos = new Float32Array(max * 4 * 3);
    this.col = new Float32Array(max * 4 * 4);
    this.life = new Float32Array(max);
    this.maxL = new Float32Array(max).fill(1);
    this.vel = new Float32Array(max * 3);
    const idx = new Uint32Array(max * 6);
    for (let i = 0; i < max; i++) {
      const b = i * 4;
      idx.set([b, b + 1, b + 2, b + 1, b + 3, b + 2], i * 6);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.BufferAttribute(this.col, 4));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    scene.add(this.mesh);
    g.setDrawRange(0, max * 6);
  }
  spawn(p0: THREE.Vector3, dir: THREE.Vector3, up: THREE.Vector3, len: number, width: number, vx: number, vy: number, vz: number, alpha: number) {
    const k = this.ptr; this.ptr = (this.ptr + 1) % this.max;
    const o = k * 12, co = k * 16;
    const halfW = width * 0.5;
    const side = new THREE.Vector3().crossVectors(dir, up).normalize();
    const p1 = p0.clone().addScaledVector(dir, len);
    const pts = [
      p0.x - side.x * halfW, p0.y - side.y * halfW, p0.z - side.z * halfW,
      p0.x + side.x * halfW, p0.y + side.y * halfW, p0.z + side.z * halfW,
      p1.x - side.x * halfW * 0.25, p1.y - side.y * halfW * 0.25, p1.z - side.z * halfW * 0.25,
      p1.x + side.x * halfW * 0.25, p1.y + side.y * halfW * 0.25, p1.z + side.z * halfW * 0.25,
    ];
    this.pos.set(pts, o);
    this.vel[k * 3] = vx; this.vel[k * 3 + 1] = vy; this.vel[k * 3 + 2] = vz;
    this.life[k] = 0.22; this.maxL[k] = 0.22;
    for (let j = 0; j < 4; j++) {
      this.col[co + j * 4] = 0.85; this.col[co + j * 4 + 1] = 0.94; this.col[co + j * 4 + 2] = 1.0;
      this.col[co + j * 4 + 3] = alpha * (j < 2 ? 0.55 : 0.05);
    }
  }
  update(dt: number) {
    for (let k = 0; k < this.max; k++) {
      const co = k * 16;
      if (this.life[k] <= 0) {
        this.col[co + 3] = this.col[co + 7] = this.col[co + 11] = this.col[co + 15] = 0;
        continue;
      }
      this.life[k] -= dt;
      const a = Math.max(0, this.life[k] / this.maxL[k]);
      const o = k * 12;
      const vx = this.vel[k * 3] * dt, vy = this.vel[k * 3 + 1] * dt, vz = this.vel[k * 3 + 2] * dt;
      for (let j = 0; j < 4; j++) {
        this.pos[o + j * 3] += vx; this.pos[o + j * 3 + 1] += vy; this.pos[o + j * 3 + 2] += vz;
        this.col[co + j * 4 + 3] *= Math.pow(a, 0.35);
      }
    }
    const g = this.mesh.geometry;
    g.attributes.position.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
  }
}

// ------------------------------------------------------------------ partículas
export type PType = "smoke" | "dust" | "spray" | "exhaust" | "spark" | "leaf" | "wind" | "fire" | "rubber" | "splash";
const PT: Record<PType, { color: [number, number, number]; size: number; grow: number; life: number; drag: number; g: number; alpha: number }> = {
  smoke: { color: [0.85, 0.86, 0.88], size: 0.8, grow: 5.2, life: 3.2, drag: 1.35, g: -0.36, alpha: 0.32 },
  dust: { color: [0.72, 0.58, 0.42], size: 1.05, grow: 3.6, life: 2.6, drag: 1.55, g: 0.12, alpha: 0.34 },
  spray: { color: [0.97, 0.995, 1.0], size: 0.42, grow: 0.95, life: 0.44, drag: 1.45, g: 5.8, alpha: 0.94 },
  exhaust: { color: [0.55, 0.55, 0.58], size: 0.25, grow: 3.0, life: 1.2, drag: 1.6, g: -0.3, alpha: 0.16 },
  spark: { color: [1.0, 0.72, 0.28], size: 0.17, grow: -0.25, life: 0.56, drag: 0.35, g: 11.5, alpha: 1 },
  leaf: { color: [0.95, 0.65, 0.75], size: 0.22, grow: 0, life: 6, drag: 0.1, g: 0.25, alpha: 0.9 },
  wind: { color: [0.88, 0.96, 1.0], size: 0.34, grow: 1.8, life: 0.22, drag: 1.6, g: -0.04, alpha: 0.42 },
  fire: { color: [1.0, 0.62, 0.16], size: 0.58, grow: 1.65, life: 0.36, drag: 2.2, g: -1.4, alpha: 1.0 },
  rubber: { color: [0.09, 0.09, 0.10], size: 0.09, grow: 0.08, life: 0.95, drag: 0.55, g: 9.4, alpha: 0.96 },
  splash: { color: [0.98, 0.998, 1.0], size: 0.034, grow: 0.06, life: 0.44, drag: 0.72, g: 11.2, alpha: 0.98 },
};
function loadVfxTex(path: string, repeat = false): THREE.Texture {
  if (typeof Image === "undefined") {
    const dt = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    dt.wrapS = dt.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    dt.needsUpdate = true;
    return dt;
  }
  const t = new THREE.TextureLoader().load(path);
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  return t;
}
export class Particles {
  mesh: THREE.Points; max: number; i = 0;
  pos: Float32Array; col: Float32Array; size: Float32Array; alpha: Float32Array; vel: Float32Array; life: Float32Array; maxLife: Float32Array; kind: Uint8Array; s0: Float32Array; a0: Float32Array;
  seed: Float32Array; age: Float32Array; pKind: Float32Array;
  light = new THREE.Vector3(1, 1, 1); groundY = -1e9;
  private wasAlive = false; private staticDirty = false;
  mat: THREE.ShaderMaterial; types = Object.keys(PT) as PType[];
  constructor(scene: THREE.Scene, max: number) {
    this.max = max; this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 3); this.size = new Float32Array(max); this.alpha = new Float32Array(max); this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max); this.maxLife = new Float32Array(max).fill(1); this.kind = new Uint8Array(max); this.s0 = new Float32Array(max); this.a0 = new Float32Array(max);
    this.seed = new Float32Array(max); this.age = new Float32Array(max); this.pKind = new Float32Array(max);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3)); g.setAttribute("color", new THREE.BufferAttribute(this.col, 3)); g.setAttribute("aSize", new THREE.BufferAttribute(this.size, 1)); g.setAttribute("aAlpha", new THREE.BufferAttribute(this.alpha, 1));
    g.setAttribute("aSeed", new THREE.BufferAttribute(this.seed, 1)); g.setAttribute("aAge", new THREE.BufferAttribute(this.age, 1)); g.setAttribute("aKind", new THREE.BufferAttribute(this.pKind, 1));
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
      uniforms: {
        uScale: { value: 700 },
        uLight: { value: this.light },
        tFire: { value: loadVfxTex("/textures/vfx/fire_02.png") },
        tSmoke: { value: loadVfxTex("/textures/vfx/smoke_soft.png") },
        tSpray: { value: loadVfxTex("/textures/vfx/spray_drops.png") },
        tSplash: { value: loadVfxTex("/textures/vfx/rain_splatter.png", true) },
      },
      fog: false, vertexColors: true,
      vertexShader: `attribute float aSize, aAlpha, aSeed, aAge, aKind;
        varying float vA, vSeed, vAge, vKind; varying vec3 vC; uniform float uScale;
        void main(){ vA=aAlpha; vC=color; vSeed=aSeed; vAge=aAge; vKind=aKind;
          vec4 mv=viewMatrix*modelMatrix*vec4(position,1.);
          float maxPx = aKind > 8.5 ? 6.8 : (aKind > 1.5 && aKind < 2.5 ? 96.0 : 155.0);
          float minPx = aKind > 8.5 ? 1.6 : 0.0;
          gl_PointSize = aAlpha <= 0.004 ? 0.0 : clamp(aSize*uScale/max(-mv.z,0.1), minPx, maxPx);
          gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `varying float vA, vSeed, vAge, vKind; varying vec3 vC; uniform vec3 uLight; uniform sampler2D tFire, tSmoke, tSpray, tSplash;
        float h21(vec2 p){ p=fract(p*vec2(127.1,311.7)); p+=dot(p,p+34.23); return fract(p.x*p.y); }
        float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
          return mix(mix(h21(i),h21(i+vec2(1.,0.)),f.x), mix(h21(i+vec2(0.,1.)),h21(i+vec2(1.,1.)),f.x), f.y); }
        void main(){
          vec2 uv = gl_PointCoord - 0.5;
          float r = length(uv) * 2.0;
          if (r > 1.02) discard;
          if (vKind > 8.5) {
            // Gotículas finas esféricas e cintilantes em arco sobre a pista
            float radFade = smoothstep(0.92, 0.30, r);
            float fresnel = smoothstep(0.16, 0.86, r);
            float spec = smoothstep(0.42, 0.0, length(uv - vec2(-0.16, -0.20)));
            float a = clamp(radFade * (0.78 + 0.22 * fresnel), 0.0, 1.0) * vA;
            if (a < 0.08) discard;
            vec3 brightLit = mix(uLight, vec3(1.0), 0.60);
            vec3 waterCol = vC * brightLit + vec3(spec * 0.45);
            gl_FragColor = vec4(waterCol * a, a);
          } else if (vKind > 1.5 && vKind < 2.5) {
            // Leque denso de microgotas cristalinas discretas em multi-escala (rain_splatter sem manchas/borrões)
            float ang = vSeed * 6.28318 + vAge * (vSeed > 0.5 ? 0.55 : -0.55);
            float cs = cos(ang), sn = sin(ang);
            vec2 ruv = vec2(uv.x * cs - uv.y * sn, uv.x * sn + uv.y * cs);
            vec2 tileOff = vec2(fract(vSeed * 7.13), fract(vSeed * 13.79));
            vec2 suv1 = fract(tileOff + ruv * 0.88 + 0.06);
            vec2 suv2 = fract(tileOff.yx + ruv * 1.32 + vec2(0.31, 0.67));
            float s1 = texture2D(tSplash, suv1).r;
            float s2 = texture2D(tSplash, suv2).r;
            float crisp = max(smoothstep(0.16, 0.44, s1), smoothstep(0.18, 0.46, s2) * 0.92);
            float mask = smoothstep(0.95, 0.24, r) * crisp;
            float a = clamp(mask * (1.0 - vAge * 0.28), 0.0, 1.0) * vA;
            if (a < 0.07) discard;
            vec3 brightSp = mix(uLight, vec3(1.0), 0.58);
            vec3 spCol = vC * brightSp + vec3(pow(crisp, 2.0) * 0.26);
            gl_FragColor = vec4(spCol * a, a);
          } else if (vKind < 3.5) {
            // Fumaça, poeira de sujeira e escape com textura CC0 real (Kenney smoke_07) + turbulência FBM
            float ang = vSeed * 6.28318 + vAge * (vSeed > 0.5 ? 1.05 : -1.05);
            float cs = cos(ang), sn = sin(ang);
            vec2 ruv = clamp(vec2(uv.x * cs - uv.y * sn, uv.x * sn + uv.y * cs) + 0.5, vec2(0.01), vec2(0.99));
            float smokeTex = texture2D(tSmoke, ruv).a;
            vec2 np = (ruv - 0.5) * 3.2 + vec2(vSeed * 19.3, -vAge * 0.95);
            float n = vnoise(np) * 0.65 + vnoise(np * 2.3 + 4.7) * 0.35;
            float radialA = smoothstep(1.0, 0.14 + vAge * 0.38, r - (n - 0.48) * (0.28 + vAge * 0.25));
            float a = radialA * mix(0.42, 1.15, smokeTex) * vA;
            a = clamp(a, 0.0, 1.0);
            if (a < 0.003) discard;
            float shade = 0.80 + 0.24 * (0.5 - uv.y) + 0.16 * n;
            gl_FragColor = vec4(vC * uLight * shade * a, a);
          } else if (vKind > 7.5) {
            // Fragmentos sólidos de borracha dos pneus
            float n = vnoise((uv + vSeed) * 6.0);
            float a = smoothstep(0.85, 0.55, r + (n - 0.5) * 0.38) * vA;
            if (a < 0.02) discard;
            gl_FragColor = vec4(vC * (0.5 + 0.5 * uLight) * a, a);
          } else if (vKind > 6.5 && vKind < 7.5) {
            // Língua de fogo orgânica com textura CC0 fire_02 rotacionada + rampa de temperatura para Nitro / estalo
            float ang = vSeed * 6.28318 + vAge * (vSeed > 0.5 ? 2.4 : -2.4);
            float cs = cos(ang), sn = sin(ang);
            vec2 ruv = vec2(uv.x * cs - uv.y * sn, uv.x * sn + uv.y * cs) + 0.5;
            float fMask = texture2D(tFire, clamp(ruv, vec2(0.01), vec2(0.99))).a;
            vec2 fp = uv * vec2(3.6, 4.4) + vec2(vSeed * 17.0, -vAge * 5.8);
            float fn = vnoise(fp) * 0.62 + vnoise(fp * 2.1 + 3.3) * 0.38;
            float body = smoothstep(1.0, 0.06, r + (fn - 0.5) * 0.52) * (0.42 + 0.78 * fMask);
            float a = clamp(body * body, 0.0, 1.0) * vA;
            if (a < 0.004) discard;
            float T = clamp(body * (1.0 - vAge * 0.68), 0.0, 1.0);
            vec3 coolC = mix(vC * vec3(0.75, 0.14, 0.03), vC * vec3(0.25, 0.45, 0.95), step(vC.r, vC.b));
            vec3 flame = mix(coolC, vC, smoothstep(0.08, 0.48, T));
            flame = mix(flame, vec3(1.0, 0.97, 0.90), smoothstep(0.46, 0.90, T));
            gl_FragColor = vec4(flame * a * 2.8, a * 0.14);
          } else if (vKind > 3.5 && vKind < 4.5) {
            float hotCore = exp(-r * r * 5.2);
            float halo = smoothstep(1.0, 0.0, r);
            float a = clamp((hotCore * 0.9 + halo * 0.45) * vA, 0.0, 1.0);
            if (a < 0.004) discard;
            vec3 spCol = mix(mix(vC * vec3(1.0, 0.68, 0.22), vec3(1.0, 0.32, 0.04), clamp(vAge * 1.1, 0.0, 1.0)), vec3(1.0, 0.97, 0.85), hotCore);
            gl_FragColor = vec4(spCol * a * 2.6, a * 0.12);
          } else {
            float a = smoothstep(1.0, 0.0, r); a *= a * vA;
            if (a < 0.004) discard;
            gl_FragColor = vec4(vC * uLight * a, a);
          }
        }`
    });
    this.mesh = new THREE.Points(g, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 5; scene.add(this.mesh);
    for (let k = 0; k < max; k++) { this.pos[k * 3 + 1] = -9999; }
  }
  spawn(t: PType, x: number, y: number, z: number, vx: number, vy: number, vz: number, scale = 1, alpha = 1, tint?: [number, number, number]) {
    const k = this.i; this.i = (this.i + 1) % this.max; const p = PT[t];
    this.pos[k * 3] = x; this.pos[k * 3 + 1] = y; this.pos[k * 3 + 2] = z; this.vel[k * 3] = vx; this.vel[k * 3 + 1] = vy; this.vel[k * 3 + 2] = vz;
    const c = tint || p.color; this.col[k * 3] = c[0]; this.col[k * 3 + 1] = c[1]; this.col[k * 3 + 2] = c[2];
    this.life[k] = p.life * (0.7 + Math.random() * 0.6); this.maxLife[k] = this.life[k];
    const ki = this.types.indexOf(t); this.kind[k] = ki; this.pKind[k] = ki; this.seed[k] = Math.random(); this.age[k] = 0;
    this.s0[k] = p.size * scale * (0.8 + Math.random() * 0.5); this.a0[k] = p.alpha * alpha;
    this.staticDirty = true;
  }
  update(dt: number) {
    let anyAlive = false;
    for (let k = 0; k < this.max; k++) {
      if (this.life[k] <= 0) { this.alpha[k] = 0; continue; }
      this.life[k] -= dt;
      if (this.life[k] <= 0) { this.alpha[k] = 0; continue; }
      anyAlive = true;
      const p = PT[this.types[this.kind[k]]]; const t = clamp(1 - this.life[k] / Math.max(1e-4, this.maxLife[k]), 0, 1);
      this.age[k] = t;
      const d = Math.exp(-p.drag * dt); this.vel[k * 3] *= d; this.vel[k * 3 + 1] = this.vel[k * 3 + 1] * d - p.g * dt; this.vel[k * 3 + 2] *= d;
      this.pos[k * 3] += this.vel[k * 3] * dt; this.pos[k * 3 + 1] += this.vel[k * 3 + 1] * dt; this.pos[k * 3 + 2] += this.vel[k * 3 + 2] * dt;
      if ((this.kind[k] === 4 || this.kind[k] === 9) && this.groundY > -1e8 && this.pos[k * 3 + 1] < this.groundY + 0.03 && Math.abs(this.pos[k * 3 + 1] - this.groundY) < 4.0) {
        this.pos[k * 3 + 1] = this.groundY + 0.03;
        if (this.vel[k * 3 + 1] < 0) this.vel[k * 3 + 1] = -this.vel[k * 3 + 1] * (this.kind[k] === 9 ? 0.14 : 0.35 + Math.random() * 0.22);
        this.vel[k * 3] *= 0.84; this.vel[k * 3 + 2] *= 0.84;
      }
      this.size[k] = Math.max(0.01, this.s0[k] * (1 + p.grow * Math.pow(t, 0.82)));
      this.alpha[k] = this.a0[k] * Math.min(1, t * 7.5) * Math.pow(Math.max(0, 1 - t), 1.55);
    }
    if (!anyAlive && !this.wasAlive && !this.staticDirty) return;
    this.wasAlive = anyAlive;
    const a = this.mesh.geometry.attributes; a.position.needsUpdate = true; a.aSize.needsUpdate = true; a.aAlpha.needsUpdate = true; a.aAge.needsUpdate = true;
    if (this.staticDirty) { a.color.needsUpdate = true; a.aSeed.needsUpdate = true; a.aKind.needsUpdate = true; this.staticDirty = false; }
  }
}

// ------------------------------------------------------------------ marcas de pneu
export class Skids {
  mesh: THREE.Mesh; max: number; n = 0; pos: Float32Array; col: Float32Array; last: (THREE.Vector3 | null)[] = [];
  constructor(scene: THREE.Scene, max: number, wheels = 24) {
    this.max = max; this.pos = new Float32Array(max * 4 * 3); this.col = new Float32Array(max * 4 * 4);
    const idx = new Uint32Array(max * 6); for (let i = 0; i < max; i++) { const b = i * 4; idx.set([b, b + 1, b + 2, b + 1, b + 3, b + 2], i * 6); }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3)); g.setAttribute("color", new THREE.BufferAttribute(this.col, 4)); g.setIndex(new THREE.BufferAttribute(idx, 1));
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6, fog: true }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 2; scene.add(this.mesh); for (let i = 0; i < wheels; i++) this.last.push(null);
    this.pos.fill(0); g.setDrawRange(0, 0);
  }
  add(id: number, p: THREE.Vector3, right: THREE.Vector3, width: number, alpha: number, color: [number, number, number]) {
    const l = this.last[id];
    if (alpha < 0.03) { this.last[id] = null; return; }
    if (l && l.distanceTo(p) < 4 && l.distanceTo(p) > 0.12) {
      const k = this.n % this.max; const o = k * 12; const co = k * 16; const hw = width / 2;
      const pts = [[l.x - right.x * hw, l.y, l.z - right.z * hw], [l.x + right.x * hw, l.y, l.z + right.z * hw], [p.x - right.x * hw, p.y, p.z - right.z * hw], [p.x + right.x * hw, p.y, p.z + right.z * hw]];
      pts.forEach((q, j) => { this.pos[o + j * 3] = q[0]; this.pos[o + j * 3 + 1] = q[1] + 0.03; this.pos[o + j * 3 + 2] = q[2]; this.col[co + j * 4] = color[0]; this.col[co + j * 4 + 1] = color[1]; this.col[co + j * 4 + 2] = color[2]; this.col[co + j * 4 + 3] = alpha * (j < 2 ? 0.8 : 1); });
      this.n++; const g = this.mesh.geometry; g.setDrawRange(0, Math.min(this.n, this.max) * 6); g.attributes.position.needsUpdate = true; g.attributes.color.needsUpdate = true;
      this.last[id] = p.clone();
    } else if (!l || l.distanceTo(p) >= 4) this.last[id] = p.clone();
  }
  lift(id: number) { this.last[id] = null; }
}

// ------------------------------------------------------------------ pós-processamento (sem readPixels bloqueante na GPU e sem estouro branco no céu)
export interface FxParams { speed: number; carScreen: [number, number]; vanishScreen?: [number, number]; glass: number; glassWiper?: number; wiperPeriod: number; heat: number; sunScreen: [number, number]; flare: number; flash: number; key: number; maxExp: number; time: number; dof: number; dim: number; turnVel?: number; nitro?: number; nitroPulse?: number; exposure?: number; adaptSpeed?: number; sunDir?: THREE.Vector3; sunColor?: THREE.Color; fogColor?: THREE.Color; sunDot?: number; sunUp?: number; cloudCover?: number; night?: number; fx?: VisualFxConfig }

const VOLSUN = {
  uniforms: {
    tDiffuse: { value: null as any },
    tDepth: { value: null as any },
    uHasDepth: { value: 0 },
    uSamples: { value: 20 },
    uAsp: { value: 1.7 },
    uTime: { value: 0 },
    uSun: { value: new THREE.Vector2(0.5, 0.6) },
    uSunDirV: { value: new THREE.Vector3(0, 0.4, -0.9) },
    uSunDot: { value: 0 },
    uSunUp: { value: 1 },
    uCloud: { value: 0.34 },
    uSunColor: { value: new THREE.Color(1, 0.85, 0.65) },
    uHorizon: { value: new THREE.Color(0.85, 0.65, 0.45) },
    uGodRays: { value: 1.0 },
    uVolDens: { value: 0.85 },
    uContact: { value: 0.44 },
    uNear: { value: 0.12 },
    uFar: { value: 75000.0 },
    uNight: { value: 0 },
  },
  vertexShader: "varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
  fragmentShader: `varying vec2 vUv;
    uniform sampler2D tDiffuse, tDepth;
    uniform float uHasDepth, uAsp, uTime, uSunDot, uSunUp, uCloud, uGodRays, uVolDens, uContact, uNear, uFar, uNight;
    uniform int uSamples;
    uniform vec2 uSun;
    uniform vec3 uSunDirV, uSunColor, uHorizon;
    float linZ(float d){ return (uNear * uFar) / max(uFar - d * (uFar - uNear), 1e-4); }
    void main(){
      vec3 col = texture2D(tDiffuse, vUv).rgb;
      float d0 = uHasDepth > 0.5 ? texture2D(tDepth, vUv).r : 1.0;
      float z0 = linZ(d0);
      float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy + fract(uTime) * 47.0, vec2(0.06711056, 0.00583715))));

      // 1. Screen-Space Contact Shadows: ancora pneus, rochas, guias, troncos e fachadas ao chão sem halos
      if (uHasDepth > 0.5 && uSamples > 0 && d0 < 0.9994 && z0 < 48.0 && uSunUp > 0.02) {
        vec2 sd2 = vec2(uSunDirV.x / max(uAsp, 0.5), uSunDirV.y);
        float sdL = length(sd2);
        if (sdL > 0.02) {
          vec2 stepUv = (sd2 / sdL) * 0.0038;
          float occl = 0.0;
          for (int k = 1; k <= 4; k++) {
            float t = (float(k) - 0.35 + ign * 0.5) / 4.0;
            vec2 cuv = clamp(vUv + stepUv * t * 6.0, vec2(0.002), vec2(0.998));
            float zS = linZ(texture2D(tDepth, cuv).r);
            float diff = z0 - zS;
            float hit = smoothstep(0.025, 0.14, diff) * (1.0 - smoothstep(0.65, 1.35, diff));
            occl = max(occl, hit * (1.0 - t * 0.45));
          }
          col *= 1.0 - occl * uContact * smoothstep(48.0, 12.0, z0) * uSunUp * (1.0 - 0.45 * uCloud);
        }
      }

      // 2. Raios Solares Volumétricos 3D (God Rays) ocluídos por profundidade de prédios/montanhas/carros E vazios de folhagem/janelas
      if (uGodRays * uVolDens > 0.01 && uSamples > 0 && uSunUp > 0.01 && uSunDot > 0.22) {
        vec2 sunC = clamp(uSun, vec2(-0.55), vec2(1.55));
        float radial = length((vUv - sunC) * vec2(uAsp, 1.0));
        vec2 toSun = sunC - vUv;
        float rLen = length(toSun);
        if (rLen > 0.001 && radial < 1.32) {
          vec2 marchVec = toSun * min(1.0, 0.92 / max(rLen, 0.92));
          vec2 delta = marchVec / float(uSamples);
          float beam = 0.0;
          float decay = 1.0;
          for (int i = 0; i < 18; i++) {
            if (i >= uSamples) break;
            vec2 suv = vUv + delta * (float(i) + ign);
            if (suv.x < 0.001 || suv.x > 0.999 || suv.y < 0.001 || suv.y > 0.999) break;
            float sDepth = uHasDepth > 0.5 ? texture2D(tDepth, suv).r : 1.0;
            float openGeo = smoothstep(0.9984, 0.9996, sDepth);
            vec3 sCol = texture2D(tDiffuse, suv).rgb;
            float skyLum = dot(sCol, vec3(0.28, 0.48, 0.24));
            float openSky = openGeo * smoothstep(0.24, 0.88, skyLum);
            float turb = 0.72 + 0.28 * sin(suv.x * 13.0 + uTime * 0.16) * cos(suv.y * 10.0 - uTime * 0.12);
            beam += openSky * turb * decay;
            decay *= 0.945;
          }
          beam /= float(uSamples);
          float mieCone = exp(-radial * 1.45) * 0.85 + exp(-radial * 0.45) * 0.38;
          float fwd = smoothstep(0.22, 0.65, uSunDot) * pow(clamp(uSunDot, 0.0, 1.0), 1.35);
          // Somente o volume de ar ENTRE a câmera e a superfície (impede raios atravessando carros ou paredes próximas!)
          float airCol = (uHasDepth > 0.5 && d0 < 0.9994) ? smoothstep(2.8, 46.0, z0) : 1.0;
          float sunsetK = 1.0 - smoothstep(0.15, 0.85, uSunUp);
          vec3 rayTint = mix(uHorizon, uSunColor * vec3(1.22, 0.94, 0.62), 0.72 + sunsetK * 0.22);
          float dMod = (0.34 + 0.66 * uVolDens) * (1.0 - 0.38 * uCloud) * (1.0 - uNight);
          col += rayTint * beam * mieCone * fwd * airCol * dMod * uGodRays * 0.95;
        }
      }
      gl_FragColor = vec4(col, 1.0);
    }`,
};

const FX1 = {
  uniforms: {
    tDiffuse: { value: null as any },
    tRainDrops: { value: loadVfxTex("/textures/vfx/rain_droplets.png", true) },
    tRainNorm: { value: loadVfxTex("/textures/vfx/rain_glass_nrm.jpg", true) },
    tRainHumid: { value: loadVfxTex("/textures/vfx/rain_glass_humid.jpg", true) },
    uRainLight: { value: new THREE.Color(0.84, 0.90, 0.98) },
    uExp: { value: 1 }, uTime: { value: 0 }, uSpeed: { value: 0 }, uTurn: { value: 0 },
    uNitro: { value: 0 }, uNitroPulse: { value: 0 },
    uCar: { value: new THREE.Vector2(0.5, 0.4) }, uVanish: { value: new THREE.Vector2(0.5, 0.48) },
    uGlass: { value: 0 }, uGlassWiper: { value: 1 }, uWP: { value: 2 }, uHeat: { value: 0 },
    uAsp: { value: 1.7 }, uDof: { value: 0 }, uMB: { value: 1 }, uDim: { value: 0 },
  },
  vertexShader: "varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
  fragmentShader: `varying vec2 vUv;
    uniform sampler2D tDiffuse, tRainDrops, tRainNorm, tRainHumid;
    uniform vec3 uRainLight;
    uniform float uExp,uTime,uSpeed,uTurn,uNitro,uNitroPulse,uGlass,uGlassWiper,uWP,uHeat,uAsp,uDof,uMB,uDim;
    uniform vec2 uCar,uVanish;
    float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
    float n2(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
    // Gotas líquidas fotorrealistas esféricas em lágrima que crescem e escorregam limpando o vidro embaçado
    // Retorna: xy = refração convexa UV, z = micro-highlight direcional (sem anel branco artificial), w = trilha úmida limpa
    vec4 drops(vec2 uv, float scale, float seedOff, float speedMul){
      vec2 asp=vec2(uAsp,1.);
      vec2 p=uv*asp*scale;
      vec2 id=floor(p); vec2 f=fract(p)-0.5;
      float h =h21(id+seedOff);
      float h2=h21(id*1.7+seedOff+3.1);
      float h3=h21(id*0.9+seedOff+8.6);
      float tScaled=uTime*0.64*speedMul;
      float Pd = uGlassWiper > 0.5 ? (5.2 + h * 4.5) : (8.5 + h * 9.0);
      float age=fract((tScaled-h*Pd)/Pd)*Pd;
      float ts=tScaled-age;
      float wiperClr=1.0;
      if(uGlassWiper > 0.5){
        vec2 q=(uv-vec2(0.5,0.28))*asp; float th=atan(q.y,q.x);
        float wiperArc=step(length(q), 0.68);
        float sf=clamp((th-0.24)/2.64,0.,1.); float Pw=max(uWP*2.2, 3.2);
        float pf=0.5*sf, pb=0.5+0.5*(1.-sf);
        float tf=(floor(tScaled/Pw-pf)+pf)*Pw;
        float tb=(floor(tScaled/Pw-pb)+pb)*Pw;
        float tw=max(tf,tb);
        wiperClr=mix(1.0, step(tw,ts), wiperArc);
      }
      float vis=wiperClr*step(h2, clamp(0.16 + uGlass*0.78, 0.0, 0.88));
      float slideStart=(uGlassWiper > 0.5 ? 0.55 : 1.45) + h3*1.15;
      float sl=clamp((age-slideStart)/(Pd-slideStart-0.65),0.,1.);
      float slide=sl*sl*(3.-2.*sl)*(0.50+0.44*h)*h2;
      float wobble=sin((f.y+slide)*20.0 + h*14.0)*0.020*smoothstep(0.02,0.22,slide);
      vec2 c=vec2((h-0.5)*0.44 + wobble, (h2-0.5)*0.26 - slide);
      float growth=smoothstep(0.0, slideStart*0.65, age);
      float r=(0.052+0.048*h2)*growth;
      vec2 d=f-c;
      // Forma de lágrima orgânica: base mais cheia e topo mais afinado
      float tearSqueeze = clamp(1.0 - 0.16 * (d.y / max(r, 0.008)), 0.72, 1.28);
      vec2 norm = vec2(d.x * tearSqueeze, d.y / (1.0 + sl * 0.78)) / max(r, 0.008);
      float r2 = dot(norm, norm);
      float inside = smoothstep(1.0, 0.72, r2) * vis;
      float zN = sqrt(max(0.0, 1.0 - min(1.0, r2)));
      // Iluminação física de gota 3D: micro-reflexo do céu no topo + suave fresnel na base (zero contorno branco O)
      vec3 gN = normalize(vec3(norm.x, norm.y, max(zN, 0.12)));
      float specTop = pow(clamp(dot(gN, normalize(vec3(-0.22, 0.62, 0.75))), 0.0, 1.0), 14.0);
      float edgeFres = pow(1.0 - zN, 2.2) * smoothstep(1.05, 0.68, r2);
      float spec = (specTop * 0.65 + edgeFres * clamp(-norm.y, 0.0, 1.0) * 0.28) * inside;
      // Rastro de escorrimento limpa a película de condensação
      float trailW=0.016+0.008*h3;
      float trail=smoothstep(trailW,0.,abs(f.x-c.x))*step(c.y,f.y)*step(f.y,c.y+slide+0.003)*vis*step(0.02,slide);
      float clearM=clamp(inside + trail*0.90, 0.0, 1.0);
      vec2 refr=-norm * inside * 0.036 + vec2(0., trail*0.0016);
      return vec4(refr, spec, clearM);
    }
    void main(){
      vec2 uv=vUv; vec2 off=vec2(0.); float blurK=0.;
      float band=smoothstep(0.30,0.48,uv.y)*(1.-smoothstep(0.48,0.62,uv.y)); uv.x+=uHeat*band*(n2(vec2(uv.y*180.,uTime*2.5))-0.5)*0.003; uv.y+=uHeat*band*(n2(vec2(uv.x*60.+uTime,uTime*3.))-0.5)*0.0012;
      // Distorção térmica sutil e confinada estritamente atrás das saídas de escapamento durante o uso do Nitro
      if(uNitro>0.01){
        vec2 exD=(uv-(uCar+vec2(0.0,-0.105)))*vec2(uAsp*1.3,1.8);
        float belowEx=smoothstep(uCar.y-0.045, uCar.y-0.135, uv.y);
        float exM=exp(-dot(exD,exD)*145.0)*belowEx*uNitro*(1.0 + uNitroPulse*0.45);
        uv+=vec2(n2(uv*72.0+vec2(0.0,uTime*31.0))-0.5, n2(uv*58.0-vec2(uTime*18.0,uTime*34.0))-0.5)*0.0022*exM;
      }
      float dropSpec = 0.0;
      float dropEdgeDepth = 0.0;
      float humidFogMask = 0.0;
      float glassAreaMask = 1.0;
      if(uGlass>0.01){
        // Em 1ª pessoa (cockpit), limita o efeito à janela do para-brisa (evita respingos sobre o painel escuro e teto)
        if(uGlassWiper > 0.5){
          float curveDash = 0.40 + 0.04 * cos((vUv.x - 0.5) * 3.14159);
          float curveRoof = 0.90 - 0.05 * pow(abs(vUv.x - 0.5) * 2.0, 2.0);
          glassAreaMask = smoothstep(curveDash - 0.05, curveDash + 0.06, vUv.y) * smoothstep(curveRoof + 0.05, curveRoof - 0.06, vUv.y);
        }
        // Em 3ª pessoa, mantém centro mais livre e bordas/terços laterais mais úmidos como lente real
        vec2 lensD=(vUv-vec2(0.5,0.46))*vec2(uAsp,1.0);
        float carSafe = uGlassWiper > 0.5 ? 1.0 : mix(0.25, 1.0, smoothstep(0.14, 0.36, length((vUv - uCar) * vec2(uAsp * 0.78, 1.12))));
        float lensZone=(uGlassWiper > 0.5 ? 1.0 : mix(0.38, 1.0, smoothstep(0.18, 0.58, length(lensD)))) * glassAreaMask;

        // 1. Gotas e filetes reais CC0 (WaterDroplets01) escorregando com refração suave (diferenças centrais sem serrilhado)
        vec2 aspUv = vUv * vec2(uAsp, 1.0);
        float spdFlow = 0.065 + uSpeed * 0.024;
        vec2 texUv1 = aspUv * 0.88 + vec2(sin(uTime*0.24 + vUv.y*6.0)*0.007, uTime * spdFlow);
        vec2 texUv2 = aspUv * 1.44 + vec2(0.37, uTime * (0.030 + uSpeed * 0.012));
        float eps = 0.0044;
        float h1L = texture2D(tRainDrops, texUv1 - vec2(eps, 0.0)).r;
        float h1R = texture2D(tRainDrops, texUv1 + vec2(eps, 0.0)).r;
        float h1D = texture2D(tRainDrops, texUv1 - vec2(0.0, eps)).r;
        float h1U = texture2D(tRainDrops, texUv1 + vec2(0.0, eps)).r;
        float h1C = (h1L + h1R + h1D + h1U) * 0.25;
        float h2L = texture2D(tRainDrops, texUv2 - vec2(eps, 0.0)).r;
        float h2R = texture2D(tRainDrops, texUv2 + vec2(eps, 0.0)).r;
        float h2D = texture2D(tRainDrops, texUv2 - vec2(0.0, eps)).r;
        float h2U = texture2D(tRainDrops, texUv2 + vec2(0.0, eps)).r;
        float h2C = (h2L + h2R + h2D + h2U) * 0.25;
        vec2 g1 = vec2(h1R - h1L, h1U - h1D) * 0.5;
        vec2 g2 = vec2(h2R - h2L, h2U - h2D) * 0.5;
        float texDropMask = smoothstep(0.06, 0.30, h1C * 0.72 + h2C * 0.48);
        float texDropH = clamp((h1C * 0.72 + h2C * 0.48) * (0.45 + uGlass * 0.80) * lensZone, 0.0, 1.0);
        off += -(g1 * 0.012 + g2 * 0.007) * texDropMask * clamp(0.45 + uGlass * 0.65, 0.0, 1.05) * lensZone * carSafe;

        // 2. Película úmida & micro-condensação CC0 (SurfaceImperfections011) — difusão macia sem distorcer bordas 3D
        vec2 nrmTex = texture2D(tRainNorm, aspUv * 0.92 + vec2(0.0, uTime * 0.005)).xy * 2.0 - 1.0;
        float humidRaw = texture2D(tRainHumid, aspUv * 0.96 + vec2(0.0, uTime * 0.003)).r;
        float humidTex = smoothstep(0.16, 0.76, humidRaw);
        off += nrmTex * 0.0011 * humidTex * clamp(uGlass, 0.15, 0.90) * lensZone * carSafe;

        // 3. Gotas grandes dinâmicas em forma de lágrima escorregando devagar e limpando o vidro
        vec4 dr1 = drops(vUv, 3.2, 0.0, 1.05);
        vec4 dr2 = drops(vUv, 5.8, 7.3, 0.85);
        vec4 dr3 = drops(vUv, 9.6, 4.1, 0.62);
        off += (dr1.xy * 0.72 + dr2.xy * 0.56 + dr3.xy * 0.36) * lensZone;

        float dynClear = clamp(dr1.w + dr2.w * 0.75 + texDropH * 0.65, 0.0, 1.0);
        dropEdgeDepth = clamp(max(length(dr1.xy) * 18.0, length(dr2.xy) * 12.0), 0.0, 1.0);
        float texSpec = pow(clamp(dot(normalize(vec2(-0.30, 0.75)), normalize(g1 * 8.0 + vec2(1e-4))), 0.0, 1.0), 2.5) * texDropH;
        dropSpec = clamp((dr1.z * 0.85 + dr2.z * 0.58 + dr3.z * 0.32 + texSpec * 0.68) * lensZone, 0.0, 0.94);

        // Umidade / condensação orgânica real que desaparece nas trilhas escorridas
        float edgeWet = smoothstep(0.24, 0.84, length(lensD));
        humidFogMask = clamp((0.58 * humidTex + 0.36 * edgeWet) * clamp(0.28 + uGlass * 0.86, 0.0, 1.0) * (1.0 - dynClear * 0.92) * lensZone * mix(0.45, 1.0, carSafe), 0.0, 0.70);
        blurK = humidFogMask * 0.66 + uGlass * 0.10 * (1.0 - dynClear * 0.85);
      }
      uv+=off;
      // Efeito óptico de velocidade e Nitro: centro do carro nítido com leve motion blur cinético nas bordas do carro e forte no chão/objetos
      vec2 flow=uv-uVanish;
      float r=length(flow*vec2(uAsp,1.0));
      vec2 carD=(uv-(uCar+vec2(0.0,-0.01)))*vec2(uAsp*0.76,1.18);
      float carCore=smoothstep(0.22,0.50,length(carD));
      float carM=mix(0.12, 1.0, carCore);
      float stretchK=(smoothstep(0.16,1.0,uSpeed)*0.018 + uNitro*0.016 + uNitroPulse*0.012)*uMB;
      uv=clamp(uv - flow*(stretchK*smoothstep(0.18,0.92,r)*carCore), vec2(0.001), vec2(0.999));
      flow=uv-uVanish; r=length(flow*vec2(uAsp,1.0));
      float belowH=clamp((uVanish.y - uv.y) * 2.20, 0.0, 1.0);
      float sideEdge=smoothstep(0.18, 0.58, abs(flow.x) * uAsp) * smoothstep(uVanish.y + 0.44, uVanish.y - 0.14, uv.y);
      float groundPersp=mix(0.04, 2.25, clamp(max(pow(max(belowH, 1e-4), 1.05), sideEdge * 0.90), 0.0, 1.0));
      float sideTreePass=sideEdge * (1.0 - smoothstep(0.28, 0.72, uv.y - uVanish.y));
      float skyKeep=max(mix(1.0, 0.04, smoothstep(uVanish.y - 0.02, uVanish.y + 0.22, uv.y)), sideTreePass * 0.92);
      float farGuard=smoothstep(0.14, 0.42, r);
      float smSpd=smoothstep(0.08, 0.88, uSpeed);
      float spdCurve=smSpd * (0.72 + 0.38 * smSpd) * (1.0 + uNitro * 0.38 + uNitroPulse * 0.24);
      float fwdK=spdCurve * farGuard * groundPersp * skyKeep * carM;
      float turnGate=clamp(smoothstep(0.03, 0.14, uSpeed) + uNitro, 0.0, 1.0);
      vec2 panVec=vec2(uTurn * (0.25 + 0.75 * carM) * mix(1.0, 0.28, 1.0 - skyKeep), 0.0) * (0.008 * turnGate);
      vec2 blurVec=(flow * fwdK * 0.036 + panVec) * uMB;
      float bLen=length(blurVec);
      if (bLen > 0.036) blurVec *= 0.036 / bLen;
      vec3 col;
      if (dot(blurVec, blurVec) > 1.8e-7) {
        float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy + fract(uTime) * 67.0, vec2(0.06711056, 0.00583715)))) - 0.5;
        col = vec3(0.); float tw = 0.;
        const int S = 7;
        for (int i = 0; i < S; i++) {
          float t = ((float(i) + 0.5 + ign * 0.85) / float(S)) - 0.45;
          float w = exp(-t * t * 2.8);
          vec2 u = clamp(uv + blurVec * t, vec2(0.001), vec2(0.999));
          col += texture2D(tDiffuse, u).rgb * w;
          tw += w;
        }
        col /= tw;
      } else {
        col = texture2D(tDiffuse, clamp(uv, vec2(0.001), vec2(0.999))).rgb;
      }
      if (uSpeed > 0.14 || uNitro > 0.04) {
        float ca=0.00010*r*r*(0.1+uSpeed*0.35 + uNitro*0.24 + uNitroPulse*0.30)*mix(0.12, 1.0, carCore); col.r=mix(col.r,texture2D(tDiffuse,uv-flow*ca*2.2).r,0.16); col.b=mix(col.b,texture2D(tDiffuse,uv+flow*ca*2.2).b,0.16);
      }
      float edge=(uDof*smoothstep(0.38,0.96,r)+blurK)*0.55;
      if(edge>0.01){ vec3 b=vec3(0.); for(int i=0;i<6;i++){ float a=float(i)*1.0472; b+=texture2D(tDiffuse,uv+vec2(cos(a),sin(a))*vec2(1./uAsp,1.)*0.004*(0.6+edge*2.)).rgb; } b/=6.; col=mix(col,b,clamp(edge,0.,0.75)); }
      // Lente/vidro úmido fotorrealista: brilho especular líquido suave proporcional à luz ambiente e condensação sutil
      if(uGlass > 0.01){
        float bgLuma = clamp(dot(col, vec3(0.28, 0.52, 0.20)), 0.04, 1.2);
        col = mix(col, col * vec3(0.91, 0.96, 1.02) + uRainLight * 0.13, humidFogMask * 0.58);
        col *= 1.0 - clamp(dropEdgeDepth * 0.045, 0.0, 0.055);
        col += uRainLight * dropSpec * (0.12 + 0.18 * bgLuma);
      }
      col*=uExp*(1.-uDim);
      if(!(col.r >= 0. && col.r < 65500.)) col.r = 0.;
      if(!(col.g >= 0. && col.g < 65500.)) col.g = 0.;
      if(!(col.b >= 0. && col.b < 65500.)) col.b = 0.;
      gl_FragColor=vec4(col,1.);
    }`,
};
const FX2 = {
  uniforms: { tDiffuse: { value: null as any }, tDepth: { value: null as any }, uHasDepth: { value: 0 }, uSun: { value: new THREE.Vector2(9, 9) }, uFlare: { value: 0 }, uSunDot: { value: 0 }, uSunColor: { value: new THREE.Color(1, 0.86, 0.64) }, uAsp: { value: 1.7 }, uTime: { value: 0 }, uFlash: { value: 0 }, uVig: { value: 0.22 }, uGrain: { value: 0.14 }, uCold: { value: 0.18 }, uSat: { value: 1.05 }, uContrast: { value: 1.08 }, uAdapt: { value: 0.75 } },
  vertexShader: "varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
  fragmentShader: `varying vec2 vUv; uniform sampler2D tDiffuse, tDepth; uniform float uHasDepth,uFlare,uSunDot,uAsp,uTime,uFlash,uVig,uGrain,uCold,uSat,uContrast,uAdapt; uniform vec2 uSun; uniform vec3 uSunColor;
    float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
    vec3 filmTone(vec3 x){
      // Rolloff suave estilo película 35mm (sem estouro digital nem achatamento)
      vec3 a = x * (x + 0.0245786) - 0.000090537;
      vec3 b = x * (0.983729 * x + 0.4329510) + 0.238081;
      return clamp(a / b, vec3(0.0), vec3(1.0));
    }
    vec3 lensGhost(vec2 uv, vec2 pos, float rad, float ringMix, vec3 tint){
      vec2 d = (uv - pos) * vec2(uAsp, 1.0);
      float r = length(d);
      float disc = smoothstep(rad, rad * 0.28, r);
      float ring = exp(-pow((r - rad * 0.84) / max(rad * 0.14, 0.003), 2.0));
      return tint * mix(disc * 0.34, ring * 0.85 + disc * 0.18, ringMix);
    }
    void main(){
      vec2 px = vec2(1.0 / max(uAsp * 900.0, 640.0), 1.0 / 900.0);
      vec3 center = texture2D(tDiffuse, vUv).rgb;
      // Nitidez fina preservando texturas PBR e geometria próxima mesmo sob estética cinza/nublada
      vec3 s1 = texture2D(tDiffuse, vUv + vec2(px.x * 1.35, px.y * 1.15)).rgb;
      vec3 s2 = texture2D(tDiffuse, vUv + vec2(-px.x * 1.35, px.y * 1.15)).rgb;
      vec3 s3 = texture2D(tDiffuse, vUv + vec2(0.0, -px.y * 1.55)).rgb;
      vec3 blur3 = (s1 + s2 + s3) * 0.333333;
      vec3 sharpDiff = clamp(center - blur3, vec3(-0.026), vec3(0.026));
      vec3 col = max(center + sharpDiff * (0.14 + uCold * 0.06), vec3(0.0));
      float haloLum = max(0.0, dot(blur3, vec3(0.2126, 0.7152, 0.0722)) - 0.78);
      vec3 haloTint = mix(vec3(1.0, 0.76, 0.52), vec3(0.84, 0.89, 0.96), uCold * 0.75);
      col += blur3 * haloTint * min(0.14, haloLum * (0.18 + uCold * 0.06));
      col += vec3(0.75, 0.82, 1.0) * uFlash * 0.22;

      // Compressão HDR reversível + role de película apenas nas altas luzes (evita esmagar sombras para preto absoluto!)
      float maxCh = max(col.r, max(col.g, col.b));
      vec3 ldr = col / (vec3(1.0) + col * 0.45);
      vec3 ft = filmTone(col * 1.12);
      ldr = mix(ldr, ft, smoothstep(0.65, 2.80, maxCh) * 0.32);

      // Grading, contraste e film grain no espaço perceptual (zero distorção de cor ou preto chapado antes do OutputPass)
      vec3 pCol = pow(clamp(ldr, vec3(1e-5), vec3(0.995)), vec3(1.0 / 2.2));
      float lum = dot(pCol, vec3(0.2126, 0.7152, 0.0722));
      float adaptComp = mix(1.10, 0.94, smoothstep(0.16, 0.86, lum));
      pCol = clamp(pCol * mix(1.0, adaptComp, uAdapt * 0.55), vec3(0.0), vec3(0.995));

      vec3 sCurve = pCol * pCol * (3.0 - 2.0 * pCol);
      pCol = mix(pCol, sCurve, 0.08 * uContrast);
      pCol = clamp(max(pCol * 0.74, (pCol - 0.48) * mix(1.0, uContrast, 0.44) + 0.48), vec3(0.0), vec3(0.995));
      lum = dot(pCol, vec3(0.2126, 0.7152, 0.0722));

      // Color Grading GTA IV (2008) calibrado no domínio perceptual
      vec3 shTint = mix(vec3(0.94, 0.98, 1.05), vec3(0.87, 0.93, 1.03), uCold);
      vec3 midTint = mix(vec3(1.0, 1.0, 1.0), vec3(0.97, 0.98, 0.94), uCold);
      vec3 hiTint = mix(vec3(1.04, 1.00, 0.95), vec3(0.94, 0.98, 1.02), uCold);
      vec3 gradeTint = mix(mix(shTint, midTint, smoothstep(0.08, 0.44, lum)), hiTint, smoothstep(0.44, 0.86, lum));
      pCol *= gradeTint;

      float maxC = max(pCol.r, max(pCol.g, pCol.b)), minC = min(pCol.r, min(pCol.g, pCol.b));
      float sat = maxC - minC;
      float warmHold = smoothstep(0.04, 0.25, pCol.r - pCol.b) * uCold * 0.12;
      float targetSat = clamp(uSat + warmHold + (1.0 - smoothstep(0.12, 0.80, sat)) * 0.10 * (1.0 - uCold * 0.65) - smoothstep(0.75, 1.0, lum) * 0.08, 0.28, 1.45);
      lum = dot(pCol, vec3(0.2126, 0.7152, 0.0722));
      pCol = mix(vec3(lum), pCol, targetSat);

      // Lens Flare óptico cinematográfico ("bolas coloridas" cromáticas ao olhar para o sol, ocluído por prédios/árvores/montanhas)
      if (uFlare > 0.005 && uSunDot > 0.38 && uSun.x > -0.3 && uSun.x < 1.3 && uSun.y > -0.3 && uSun.y < 1.3) {
        float sunOcc = 1.0;
        if (uHasDepth > 0.5) {
          float occSum = 0.0;
          occSum += step(0.9985, texture2D(tDepth, clamp(uSun, vec2(0.002), vec2(0.998))).r);
          occSum += step(0.9985, texture2D(tDepth, clamp(uSun + vec2(0.012, 0.0), vec2(0.002), vec2(0.998))).r);
          occSum += step(0.9985, texture2D(tDepth, clamp(uSun - vec2(0.012, 0.0), vec2(0.002), vec2(0.998))).r);
          occSum += step(0.9985, texture2D(tDepth, clamp(uSun + vec2(0.0, 0.018), vec2(0.002), vec2(0.998))).r);
          occSum += step(0.9985, texture2D(tDepth, clamp(uSun - vec2(0.0, 0.018), vec2(0.002), vec2(0.998))).r);
          sunOcc = occSum * 0.2;
        }
        float visFl = uFlare * sunOcc * smoothstep(0.38, 0.75, uSunDot);
        if (visFl > 0.004) {
          vec2 axis = vec2(0.5) - uSun;
          vec2 sdUv = (vUv - uSun) * vec2(uAsp, 1.0);
          float dSun = length(sdUv);
          float anam = exp(-abs(sdUv.y) * 54.0) * exp(-abs(sdUv.x) * 2.4);
          vec3 flareAcc = uSunColor * exp(-dSun * 3.8) * 0.26 + mix(vec3(0.45, 0.80, 1.0), uSunColor, 0.45) * anam * 0.24;
          flareAcc += lensGhost(vUv, uSun + axis * -0.36, 0.036, 0.8, vec3(0.42, 0.88, 1.0));
          flareAcc += lensGhost(vUv, uSun + axis * 0.28, 0.022, 0.35, vec3(1.0, 0.72, 0.30));
          flareAcc += lensGhost(vUv, uSun + axis * 0.56, 0.058, 0.85, vec3(1.0, 0.42, 0.76));
          flareAcc += lensGhost(vUv, uSun + axis * 0.84, 0.030, 0.25, vec3(0.38, 0.96, 0.72));
          flareAcc += lensGhost(vUv, uSun + axis * 1.16, 0.072, 0.90, vec3(0.35, 0.68, 1.0));
          flareAcc += lensGhost(vUv, uSun + axis * 1.48, 0.044, 0.60, vec3(1.0, 0.62, 0.24));
          flareAcc += lensGhost(vUv, uSun + axis * 1.78, 0.088, 0.88, vec3(0.84, 0.48, 1.0));
          pCol = clamp(pCol + flareAcc * visFl * 0.46, vec3(0.0), vec3(0.985));
        }
      }

      float v = length((vUv - 0.5) * vec2(1.0, 0.82));
      pCol *= 1.0 - (uVig * 0.68 + uCold * 0.04) * smoothstep(0.45, 1.06, v);
      float midMask = clamp(4.0 * lum * (1.0 - lum), 0.0, 1.0);
      float fT = floor(uTime * 24.0) * 0.37;
      float gFine = h21(floor(vUv * vec2(1600.0, 900.0)) + fT) - 0.5;
      float gCoarse = h21(floor(vUv * vec2(520.0, 290.0)) + fT * 1.7) - 0.5;
      pCol += (gFine * 0.62 + gCoarse * 0.38) * (0.028 * uGrain * (0.25 + 0.75 * midMask));

      vec3 outLdr = pow(clamp(pCol, vec3(1e-5), vec3(0.985)), vec3(2.2));
      vec3 hdrOut = outLdr / max(vec3(0.18), vec3(1.0) - outLdr * 0.45);
      gl_FragColor = vec4(hdrOut, 1.0);
    }`,
};

export class PostFX {
  composer: EffectComposer; ao?: SceneGTAOPass; volPass: ShaderPass; bloom: UnrealBloomPass; fx1: ShaderPass; fx2: ShaderPass; exposure = 0.98; enabled = true;
  renderer: THREE.WebGLRenderer; camera: THREE.Camera; bloomOn = false; mbOn = true; volSamples = 10; private aoScale = 0.34; private aoUserWanted = false; private aoAllowed = true; private sceneDepth = false; private renderPass: RenderPass; private sunDirVTmp = new THREE.Vector3();
  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, w: number, h: number, o: { bloom: boolean; motionBlur: boolean; dof: boolean; msaa: number; strength?: number; ao?: boolean; aoIntensity?: number; aoSamples?: number; volSamples?: number; fx?: VisualFxConfig }) {
    this.renderer = renderer; this.camera = camera; this.bloomOn = o.bloom; this.mbOn = o.motionBlur; this.aoUserWanted = o.ao === true; this.volSamples = o.volSamples ?? 10;
    this.aoScale = (o.aoSamples ?? 4) >= 6 ? 0.38 : 0.34;
    this.sceneDepth = o.msaa === 0;
    const rtOpts: THREE.RenderTargetOptions = { type: THREE.HalfFloatType, samples: o.msaa };
    if (this.sceneDepth) rtOpts.depthTexture = new THREE.DepthTexture(w, h);
    const rt = new THREE.WebGLRenderTarget(w, h, rtOpts);
    this.composer = new EffectComposer(renderer, rt); this.composer.setSize(w, h);
    this.renderPass = new RenderPass(scene, camera);
    const origRender = this.renderPass.render.bind(this.renderPass);
    this.renderPass.render = (ren, writeBuf, readBuf, dtPass, maskActive) => {
      origRender(ren, writeBuf, readBuf, dtPass, maskActive);
      if (this.sceneDepth && !(this.ao && this.ao.enabled)) {
        const dtTex = readBuf?.depthTexture || null;
        this.volPass.uniforms.tDepth.value = dtTex;
        this.volPass.uniforms.uHasDepth.value = dtTex ? 1 : 0;
        this.fx2.uniforms.tDepth.value = dtTex;
        this.fx2.uniforms.uHasDepth.value = dtTex ? 1 : 0;
      }
    };
    this.composer.addPass(this.renderPass);
    if (this.aoUserWanted) {
      const dpr = Math.min(this.renderer.getPixelRatio(), 1.25);
      const aoW = Math.max(200, Math.floor(w * dpr * this.aoScale)), aoH = Math.max(112, Math.floor(h * dpr * this.aoScale));
      const ao = new SceneGTAOPass(scene, camera, aoW, aoH);
      ao.output = GTAOPass.OUTPUT.Default;
      ao.blendIntensity = clamp((o.aoIntensity ?? 0.68) * 0.64, 0.15, 0.66);
      ao.updateGtaoMaterial({
        radius: 0.72,
        distanceExponent: 1.55,
        thickness: 1.15,
        distanceFallOff: 0.85,
        scale: 1.05,
        samples: o.aoSamples ?? 4,
      });
      ao.updatePdMaterial({
        lumaPhi: 10,
        depthPhi: 2.0,
        normalPhi: 3.0,
        radius: 4.0,
        rings: 1,
        samples: 4,
      });
      this.ao = ao;
      this.composer.addPass(ao);
    }
    this.volPass = new ShaderPass(VOLSUN);
    this.volPass.uniforms.uSamples.value = this.volSamples;
    this.volPass.uniforms.uAsp.value = w / h;
    if (this.ao?.depthTexture) {
      this.volPass.uniforms.tDepth.value = this.ao.depthTexture;
      this.volPass.uniforms.uHasDepth.value = 1;
    } else if (rtOpts.depthTexture) {
      this.volPass.uniforms.tDepth.value = rtOpts.depthTexture;
      this.volPass.uniforms.uHasDepth.value = 1;
    }
    this.composer.addPass(this.volPass);
    this.fx1 = new ShaderPass(FX1); this.composer.addPass(this.fx1);
    // Limiar HDR seletivo e força controlada para destacar o sol e reflexos metálicos sem estourar brancos
    const fx0 = o.fx ?? DEFAULT_FX;
    this.bloom = new UnrealBloomPass(new THREE.Vector2(Math.max(128, Math.floor(w * 0.25)), Math.max(72, Math.floor(h * 0.25))), 0.08 * fx0.bloomStrength, 0.42 + fx0.coldGrading * 0.10, 1.32 - fx0.coldGrading * 0.12);
    const origBloomSetSize = this.bloom.setSize.bind(this.bloom);
    this.bloom.setSize = (bw: number, bh: number) => origBloomSetSize(Math.max(128, Math.floor(bw * 0.25)), Math.max(72, Math.floor(bh * 0.25)));
    this.composer.addPass(this.bloom); this.bloom.enabled = o.bloom && fx0.bloomStrength > 0.01;
    this.fx2 = new ShaderPass(FX2);
    if (this.ao?.depthTexture) {
      this.fx2.uniforms.tDepth.value = this.ao.depthTexture;
      this.fx2.uniforms.uHasDepth.value = 1;
    } else if (rtOpts.depthTexture) {
      this.fx2.uniforms.tDepth.value = rtOpts.depthTexture;
      this.fx2.uniforms.uHasDepth.value = 1;
    }
    this.composer.addPass(this.fx2); this.composer.addPass(new OutputPass());
    this.fx1.uniforms.uDof.value = o.dof ? 0.35 : 0; this.fx1.uniforms.uMB.value = (o.motionBlur ? 1 : 0) * fx0.motionBlurStrength;
  }
  setAoEnabled(on: boolean) {
    this.aoAllowed = on;
    if (this.ao && this.aoUserWanted) this.ao.enabled = on;
  }
  setSize(w: number, h: number) {
    this.composer.setSize(w, h);
    if (this.ao) {
      const dpr = Math.min(this.renderer.getPixelRatio(), 1.25);
      this.ao.setSize(Math.max(200, Math.floor(w * dpr * this.aoScale)), Math.max(112, Math.floor(h * dpr * this.aoScale)));
      this.volPass.uniforms.tDepth.value = this.ao.depthTexture;
      this.fx2.uniforms.tDepth.value = this.ao.depthTexture;
    }
    this.volPass.uniforms.uAsp.value = w / h;
    this.fx1.uniforms.uAsp.value = w / h; this.fx2.uniforms.uAsp.value = w / h;
  }
  render(dt: number, p: FxParams) {
    const vfx = p.fx ?? DEFAULT_FX;
    const target = clamp(p.exposure ?? 1.0, 0.55, 1.32);
    const adaptRate = p.adaptSpeed ?? (1.1 + vfx.adaptiveExposure * 1.5);
    const kExp = dt <= 0 ? 1 : 1 - Math.exp(-adaptRate * dt);
    this.exposure = lerp(this.exposure, target, kExp);
    const sunUx = p.sunScreen[0] * 0.5 + 0.5;
    const sunUy = p.sunScreen[1] * 0.5 + 0.5;
    const vp = this.volPass.uniforms;
    vp.uTime.value = p.time;
    vp.uSun.value.set(sunUx, sunUy);
    vp.uSamples.value = this.volSamples;
    vp.uSunDot.value = p.sunDot ?? 0;
    vp.uSunUp.value = p.sunUp ?? 1;
    vp.uCloud.value = p.cloudCover ?? 0.34;
    vp.uNight.value = p.night ?? 0;
    vp.uGodRays.value = vfx.godRays ?? 0.95;
    vp.uVolDens.value = vfx.volumetricDensity ?? 0.85;
    if (p.sunColor) vp.uSunColor.value.copy(p.sunColor);
    if (p.fogColor) vp.uHorizon.value.copy(p.fogColor);
    if (p.sunDir) {
      this.sunDirVTmp.copy(p.sunDir).transformDirection(this.camera.matrixWorldInverse);
      vp.uSunDirV.value.copy(this.sunDirVTmp);
    }
    const pc = this.camera as THREE.PerspectiveCamera;
    if (pc.near) { vp.uNear.value = pc.near; vp.uFar.value = pc.far; }
    if (this.ao) {
      const aoOn = this.aoUserWanted && this.aoAllowed && vfx.aoIntensity > 0.02;
      this.ao.enabled = aoOn;
      this.ao.output = GTAOPass.OUTPUT.Default;
      this.ao.blendIntensity = clamp(vfx.aoIntensity * 0.64, 0, 0.68);
      if (aoOn) {
        vp.tDepth.value = this.ao.depthTexture;
        vp.uHasDepth.value = this.ao.depthTexture ? 1 : 0;
      } else if (!this.sceneDepth) {
        vp.uHasDepth.value = 0;
      }
    }
    const u = this.fx1.uniforms; u.uExp.value = this.exposure; u.uTime.value = p.time; u.uSpeed.value = p.speed; u.uTurn.value = p.turnVel ?? 0; u.uNitro.value = p.nitro ?? 0; u.uNitroPulse.value = p.nitroPulse ?? 0; u.uCar.value.set(p.carScreen[0], p.carScreen[1]); if (p.vanishScreen) u.uVanish.value.set(p.vanishScreen[0], p.vanishScreen[1]); else u.uVanish.value.set(0.5, 0.48); u.uGlass.value = p.glass; u.uGlassWiper.value = p.glassWiper ?? 1; u.uWP.value = p.wiperPeriod; u.uHeat.value = p.heat; u.uDim.value = p.dim;
    if (p.fogColor || p.sunColor) {
      const rl = u.uRainLight.value as THREE.Color;
      rl.setRGB(0.65, 0.72, 0.82);
      if (p.fogColor) rl.lerp(p.fogColor, 0.65);
      if (p.sunColor) rl.lerp(p.sunColor, 0.25);
    }
    u.uMB.value = (this.mbOn ? 1 : 0) * vfx.motionBlurStrength;
    if (p.dof >= 0) u.uDof.value = p.dof;
    this.bloom.enabled = this.bloomOn && vfx.bloomStrength > 0.01;
    this.bloom.strength = 0.08 * vfx.bloomStrength;
    this.bloom.radius = 0.42 + vfx.coldGrading * 0.10;
    this.bloom.threshold = 1.32 - vfx.coldGrading * 0.12;
    const v = this.fx2.uniforms;
    v.uSun.value.set(sunUx, sunUy);
    v.uFlare.value = p.flare * (vfx.lensFlare ?? 0.95);
    v.uSunDot.value = p.sunDot ?? 0;
    if (p.sunColor) v.uSunColor.value.copy(p.sunColor);
    v.uTime.value = p.time; v.uFlash.value = p.flash;
    if (this.ao && this.ao.enabled && this.ao.depthTexture) { v.tDepth.value = this.ao.depthTexture; v.uHasDepth.value = 1; }
    else if (!this.sceneDepth) { v.uHasDepth.value = 0; }
    v.uGrain.value = vfx.filmGrain; v.uCold.value = vfx.coldGrading; v.uSat.value = vfx.saturation; v.uContrast.value = vfx.contrast; v.uAdapt.value = vfx.adaptiveExposure;
    this.composer.render(dt);
  }
  dispose() { this.ao?.dispose(); this.composer.dispose(); }
}
