import * as THREE from "three";
import { World } from "./world";
import { TrackDef } from "./tracks";
import { WeatherId, TimeId, type VisualFxConfig } from "./store";
import { clamp, lerp, smoothstep, mulberry } from "./noise";
import { U } from "./shaders";
import { Atmosphere as TexasAtmosphere, ATM } from "./texas/atmosphere";

interface WP { cloud: number; rain: number; wind: number; fog: number; thunder?: boolean }
export const WEATHER_PRESETS: Record<string, WP> = {
  clear:   { cloud: 0.34, rain: 0,    wind: 2,  fog: 0.65 },
  cloudy:  { cloud: 0.76, rain: 0,    wind: 4,  fog: 1.0  },
  drizzle: { cloud: 0.84, rain: 0.14, wind: 3,  fog: 1.2  }, // garoa muito suave
  rain:    { cloud: 0.90, rain: 0.38, wind: 5,  fog: 1.5  }, // chuva moderada realista
  heavy:   { cloud: 0.96, rain: 0.65, wind: 8,  fog: 1.9  }, // chuva forte
  storm:   { cloud: 1.0,  rain: 0.88, wind: 12, fog: 2.3  }, // tempestade
  thunder: { cloud: 1.0,  rain: 0.88, wind: 14, fog: 2.3, thunder: true },
  fog:     { cloud: 0.68, rain: 0,    wind: 1,  fog: 3.8  },
};

export const WEATHER_LABEL: Record<string, string> = {
  clear: "Céu limpo", cloudy: "Nublado", drizzle: "Garoinha", rain: "Chuva moderada",
  heavy: "Chuva forte", storm: "Tempestade", thunder: "Tempestade com raios", fog: "Neblina",
  passing: "Chuva passageira", random: "Aleatório",
};

// Hora do dia normalizada u in [0..1) -> horas = u * 24 (inicia em Golden Hour cinematográfica e percorre todo o ciclo solar)
export const TIME_U: Record<TimeId, number> = {
  cycle: 17.15 / 24,
  dawn: 6.24 / 24,
  morning: 9.45 / 24,
  noon: 12.35 / 24,
  afternoon: 15.35 / 24,
  golden: 17.15 / 24,
  sunset: 17.78 / 24,
  twilight: 18.28 / 24,
  night: 22.2 / 24,
};
export const TIME_LABEL: Record<TimeId, string> = {
  cycle: "Ciclo solar dinâmico",
  dawn: "Amanhecer",
  morning: "Manhã",
  noon: "Meio-dia",
  afternoon: "Tarde",
  golden: "Golden Hour",
  sunset: "Pôr do sol",
  twilight: "Crepúsculo",
  night: "Noite",
};

export function sunElevation(u: number) {
  const hr = (((u % 1) + 1) % 1) * 24;
  const a = ((hr - 6) / 12) * Math.PI;
  const dirY = Math.sin(a) * 0.92;
  const len = Math.hypot(Math.cos(a), dirY, 0.35) || 1;
  return THREE.MathUtils.radToDeg(Math.asin(clamp(dirY / len, -1, 1)));
}

export function phaseName(u: number) {
  const hr = (((u % 1) + 1) % 1) * 24;
  if (hr < 5.5 || hr >= 19.25) return "Noite";
  if (hr < 7.2) return "Amanhecer";
  if (hr < 11.4) return "Manhã";
  if (hr < 13.8) return "Meio-dia";
  if (hr < 16.35) return "Tarde";
  if (hr < 17.55) return "Golden Hour";
  if (hr < 18.08) return "Pôr do sol";
  return "Crepúsculo";
}

const fract = (x: number) => x - Math.floor(x);
function h21(px: number, py: number) { px = fract(px * 123.34); py = fract(py * 456.21); const d = px * (px + 45.32) + py * (py + 45.32); px += d; py += d; return fract(px * py); }
const sm = (t: number) => t * t * (3 - 2 * t);
function vn(x: number, y: number) { const ix = Math.floor(x), iy = Math.floor(y); const fx = sm(x - ix), fy = sm(y - iy); const a = h21(ix, iy), b = h21(ix + 1, iy), c = h21(ix, iy + 1), d = h21(ix + 1, iy + 1); return lerp(lerp(a, b, fx), lerp(c, d, fx), fy); }
export function puddleMask(x: number, z: number, pool: number, uPud: number, lat01: number) {
  if (uPud < 0.02) return 0;
  const pn = vn(x * 0.21, z * 0.21) * 0.5 + vn(x * 0.83, z * 0.83) * 0.28 + vn(x * 3.1, z * 3.1) * 0.22;
  const edge = smoothstep(0.7, 1, Math.abs(lat01 * 2 - 1)) * 0.3;
  const pot = pool * 0.5 + pn * 0.7 + edge; const thr = 1 - uPud * 1.2;
  return smoothstep(thr, thr + 0.07, pot);
}

export class Atmosphere {
  scene: THREE.Scene; renderer: THREE.WebGLRenderer; def: TrackDef; world: World;
  u = TIME_U.afternoon; cycle = true; sunDir = new THREE.Vector3(0, 1, 0); sunEl = 25; daylight = 1; night = 0;
  sunColor = new THREE.Color(); fogColor = new THREE.Color(0.56, 0.70, 0.87); externalEnv = false;
  weatherId: WeatherId = "clear"; cur = { cloud: 0.44, rain: 0, wind: 2, fog: 0.7 }; target: WP = WEATHER_PRESETS.clear; thunderOn = false;
  wet = 0; pud = 0; flash = 0; windDir = new THREE.Vector2(0.7, 0.3); script: { t: number; steps: [number, string][] } | null = null; randomT = 0;
  onThunder?: (delay: number, power: number) => void; lightningT = 8;
  sun: THREE.DirectionalLight; moon = new THREE.DirectionalLight(0x8fa8ff, 0); hemi: THREE.HemisphereLight; giBounce = new THREE.DirectionalLight(0xd4a373, 0.12);
  private txAtm: TexasAtmosphere;
  get skyMesh() { return this.txAtm.sky; }
  private shadowsQ = 2;
  private vfx?: VisualFxConfig;
  private lastSliderWr = -1;
  rain: THREE.LineSegments; private rainMat: THREE.ShaderMaterial; private rainMax: number;
  private bolt: THREE.Line; private rng = mulberry(5);

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, def: TrackDef, world: World, q: { shadows: number; reflections: number; veg: number }) {
    this.scene = scene; this.renderer = renderer; this.def = def; this.world = world;
    this.shadowsQ = q.shadows;
    // Perspectiva aérea gerenciada nativamente pelo shader patchAtmos do mapa Texas (sem FogExp2 branco estourado!)
    scene.fog = null;
    this.txAtm = new TexasAtmosphere(renderer, scene);
    this.txAtm.speed = 0; // controlado por this.u (ciclo lento de 24 min)
    const shMap = [1024, 2048, 2048, 4096, 4096][q.shadows] || 2048;
    this.txAtm.setShadowSize(shMap);
    this.txAtm.sun.castShadow = q.shadows > 0;
    this.sun = this.txAtm.sun;
    this.hemi = this.txAtm.hemi;
    this.giBounce.castShadow = false;
    scene.add(this.giBounce, this.giBounce.target);

    // Chuva leve com gotas espaçadas e fade próximo à lente para nunca poluir a tela
    this.rainMax = Math.floor(2400 + 3400 * q.veg);
    const rp = new Float32Array(this.rainMax * 2 * 3), re = new Float32Array(this.rainMax * 2);
    for (let i = 0; i < this.rainMax; i++) { const a = this.rng(), b = this.rng(), c = this.rng(); for (let k = 0; k < 2; k++) { rp.set([a, b, c], (i * 2 + k) * 3); re[i * 2 + k] = k; } }
    const rg = new THREE.BufferGeometry(); rg.setAttribute("position", new THREE.BufferAttribute(rp, 3)); rg.setAttribute("aEnd", new THREE.BufferAttribute(re, 1));
    this.rainMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, fog: false,
      uniforms: {
        uCam: { value: new THREE.Vector3() }, uTime: U.uTime,
        uVel: { value: new THREE.Vector3(0, -8, 0) },
        uRel: { value: new THREE.Vector3(0, -8, 0) },
        uBox: { value: new THREE.Vector3(34, 22, 34) },
        uAlpha: { value: 0.12 }, uColor: { value: new THREE.Color(0.76, 0.82, 0.90) },
      },
      vertexShader: `attribute float aEnd; uniform vec3 uCam,uVel,uRel,uBox; uniform float uTime; varying float vE,vDist;
        void main(){ vec3 c0=uCam-uBox*0.5; vec3 p=mod(position*uBox+uVel*uTime-c0,uBox)+c0; float rlen=length(uRel); float len=clamp(0.06+rlen*0.008,0.06,0.34); vec3 dir=rlen>0.001?uRel/rlen:vec3(0.,-1.,0.); p-=dir*len*aEnd; vE=aEnd; vec4 mv=viewMatrix*vec4(p,1.); vDist=-mv.z; gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `uniform float uAlpha; uniform vec3 uColor; varying float vE,vDist;
        void main(){ float nearFade=smoothstep(1.8,4.2,vDist); float dFade=smoothstep(22.,5.,vDist); float endFade=1.0-vE*0.92; gl_FragColor=vec4(uColor,uAlpha*endFade*nearFade*dFade); }`,
    });
    this.rain = new THREE.LineSegments(rg, this.rainMat); this.rain.frustumCulled = false; this.rain.renderOrder = 10; this.rain.visible = false; scene.add(this.rain);

    const bg = new THREE.BufferGeometry(); bg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(30 * 3), 3));
    this.bolt = new THREE.Line(bg, new THREE.LineBasicMaterial({ color: 0xcfe0ff, fog: false, transparent: true, opacity: 0 })); this.bolt.frustumCulled = false; scene.add(this.bolt);
  }

  initShadows(cam: THREE.PerspectiveCamera, scene = this.scene) {
    this.txAtm.initCSM(cam, this.shadowsQ);
    this.sun = this.txAtm.csm?.lights[0] ?? this.txAtm.sun;
    this.txAtm.bindScene(scene);
  }

  bindMaterial(mat: THREE.Material) {
    this.txAtm.bindMaterial(mat);
  }

  bindScene(root: THREE.Object3D) {
    this.txAtm.bindScene(root);
  }

  updateFrustums() {
    this.txAtm.csm?.updateFrustums();
  }

  setWeather(id: WeatherId) {
    this.weatherId = id; this.script = null; this.randomT = 0;
    if (id === "random") { const ids = ["clear", "cloudy", "drizzle", "rain"]; const pick = ids[Math.floor(Math.random() * ids.length)]; this.target = WEATHER_PRESETS[pick]; this.randomT = 180 + Math.random() * 120; }
    else if (id === "passing") { this.target = WEATHER_PRESETS.rain; this.script = { t: 0, steps: [[95, "cloudy"], [35, "clear"]] }; }
    else this.target = WEATHER_PRESETS[id] || WEATHER_PRESETS.clear;
  }

  setVisualFx(vfx?: VisualFxConfig) {
    const wr = vfx?.wetReflections ?? 0;
    if (this.cur.rain <= 0.03) {
      if (this.lastSliderWr < 0) {
        this.wet = Math.max(this.wet, wr * 0.78);
        this.pud = Math.max(this.pud, wr * 0.36);
      } else if (Math.abs(wr - this.lastSliderWr) > 0.001) {
        this.wet = wr * 0.78;
        this.pud = wr * 0.36;
        U.uWet.value = this.wet;
        U.uPud.value = this.pud;
      }
    }
    this.lastSliderWr = wr;
    this.vfx = vfx;
  }

  setTime(t: TimeId) {
    this.cycle = true;
    this.u = TIME_U[t] ?? TIME_U.afternoon;
    this.txAtm.time = this.u * 24;
    this.txAtm.apply(true);
  }

  snap() {
    this.cur = { cloud: this.target.cloud, rain: this.target.rain, wind: this.target.wind, fog: this.target.fog };
    if (this.cur.rain > 0.25) { this.wet = Math.min(1, 0.55 + this.cur.rain * 0.6); this.pud = Math.min(1, this.cur.rain * 1.1); }
    ATM.uCloudCover.value = this.cur.cloud;
    this.txAtm.time = this.u * 24;
    this.txAtm.apply(true);
  }

  get label() {
    return this.thunderOn ? WEATHER_LABEL.thunder : this.cur.rain > 0.50 ? WEATHER_LABEL.heavy : this.cur.rain > 0.25 ? WEATHER_LABEL.rain : this.cur.rain > 0.06 ? WEATHER_LABEL.drizzle : this.cur.fog > 2.8 ? WEATHER_LABEL.fog : this.cur.cloud > 0.68 ? WEATHER_LABEL.cloudy : WEATHER_LABEL.clear;
  }

  get dryEstimate() {
    if (this.cur.rain > 0.05) return 0;
    const rate = 0.014;
    return Math.round(Math.max(this.wet / rate, this.pud / (rate * 0.55)));
  }

  update(dt: number, cam: THREE.PerspectiveCamera, focus: THREE.Vector3, camVel: THREE.Vector3, _flashFx: { sunVisible: number; tunnel?: number; updateCsm?: boolean }) {
    if (this.cycle) {
      // Do início no atardecer dourado (17:09) até cair a noite (~19:06, Δu ≈ 0.08125) leva ~30 minutos reais (1800s -> dt / 22150)
      const hrNow = (((this.u % 1) + 1) % 1) * 24;
      const nightFast = hrNow >= 19.6 || hrNow < 5.5;
      this.u = (this.u + dt / (nightFast ? 7200 : 22150)) % 1;
    }
    if (this.weatherId === "random") { this.randomT -= dt; if (this.randomT <= 0) this.setWeather("random"); }
    const k = 1 - Math.exp(-dt * 0.08);
    this.cur.cloud = lerp(this.cur.cloud, this.target.cloud, k);
    this.cur.rain = lerp(this.cur.rain, this.target.rain, 1 - Math.exp(-dt * 0.08));
    this.cur.wind = lerp(this.cur.wind, this.target.wind, k);
    this.cur.fog = lerp(this.cur.fog, this.target.fog, k);
    this.thunderOn = !!this.target.thunder && this.cur.rain > 0.6;

    const cd = this.vfx?.cloudyDiffuse ?? 0;
    const fd = this.vfx?.fogDensity ?? 1;
    const wr = this.vfx?.wetReflections ?? 0;
    const ss = this.vfx?.softShadows ?? 1;
    const cg = this.vfx?.coldGrading ?? 0;
    const csStr = this.vfx?.cloudShadows ?? 0.85;
    const giStr = this.vfx?.giIntensity ?? 1.05;
    const volDens = this.vfx?.volumetricDensity ?? 0.78;
    const effCloud = clamp(Math.max(this.cur.cloud, lerp(this.cur.cloud, 0.88, cd)), 0, 1);

    const duskK = smoothstep(0.32, 0.02, this.txAtm.elevation) * smoothstep(-0.08, 0.02, this.txAtm.elevation);
    ATM.uCloudCover.value = effCloud;
    ATM.uCloudShadowStr.value = csStr * (1 - 0.55 * this.cur.rain);
    ATM.uGiMul.value = giStr;
    ATM.uVolDens.value = volDens;
    U.uCloudShadow.value = csStr * 0.55;
    // Névoa distante limpa sem névoa amarelada lavando o primeiro plano e montanhas
    ATM.uFogDensity.value = (2.0e-5 + 0.9e-5 * duskK + 1.8e-5 * cd) * this.cur.fog * fd * (0.72 + 0.28 * volDens);
    ATM.uGroundFog.value = (3.4e-5 + 1.8e-5 * duskK + 2.2e-5 * cd) * this.cur.fog * fd * (0.68 + 0.35 * volDens);
    const tunnelAtten = 1 - 0.97 * clamp(_flashFx?.tunnel ?? 0, 0, 1);
    this.txAtm.cloudyTint = clamp(cd * 0.72 + cg * 0.18, 0, 1);
    this.txAtm.sunMul = this.vfx?.sunIntensity ?? 1.15;
    this.txAtm.sunTemp = this.vfx?.sunTemp ?? 0.2;
    this.txAtm.setSoftness(ss);
    this.txAtm.time = this.u * 24;
    this.txAtm.update(dt, focus, cam, tunnelAtten, _flashFx?.updateCsm !== false);

    this.sunDir.copy(ATM.uSunDir.value);
    this.sunEl = THREE.MathUtils.radToDeg(Math.asin(clamp(this.txAtm.elevation, -1, 1)));
    this.daylight = clamp((this.txAtm.elevation + 0.04) / 0.28, 0, 1);
    this.night = ATM.uNight.value;
    this.sunColor.copy(ATM.uSunColor.value);
    this.fogColor.copy(ATM.uFogColor.value);

    // Luz indireta quente rebatida em ângulo baixo do terreno sem lavar as sombras horizontais
    const sunsetBoost = smoothstep(22, 4, this.sunEl) * smoothstep(-5, 1, this.sunEl);
    const giMul = this.vfx?.giIntensity ?? 1.05;
    this.giBounce.color.setRGB(lerp(0.84, 0.98, sunsetBoost), lerp(0.65, 0.45, sunsetBoost), lerp(0.46, 0.16, sunsetBoost)).lerp(this.sunColor, 0.36);
    this.giBounce.intensity = (0.14 + 0.16 * sunsetBoost) * this.daylight * (1 - 0.35 * this.cur.rain) * (1 - cd * 0.45) * tunnelAtten * giMul;
    this.giBounce.position.copy(focus).add(new THREE.Vector3(-this.sunDir.x * 28, 4.5, -this.sunDir.z * 28));
    this.giBounce.target.position.copy(focus);

    // Chuva e pista molhada (asfalto úmido e reflexos reais mesmo após garoa/dia nublado)
    const rain = this.cur.rain;
    if (rain > 0.03) {
      this.wet = Math.min(1, this.wet + rain * dt * 0.28);
      this.pud = Math.min(clamp(rain * 1.1, 0, 1), this.pud + rain * dt * 0.025);
    } else {
      const baseWet = wr * 0.78;
      const basePud = wr * 0.36;
      this.wet = Math.max(baseWet, this.wet - dt * 0.018);
      this.pud = Math.max(basePud, this.pud - dt * 0.010);
    }
    U.uWet.value = this.wet; U.uPud.value = this.pud; U.uRain.value = rain; U.uNight.value = this.night; U.uSunDir.value.copy(this.sunDir);
    U.uCloud.value = effCloud; U.uSunColor.value.copy(this.sunColor);
    U.uZenith.value.copy(ATM.uZenith.value); U.uHorizon.value.copy(ATM.uHorizon.value);

    this.rain.visible = rain > 0.05;
    if (this.rain.visible) {
      // Velocidade de queda suave — 6 m/s base + vento lateral leve
      const rainVel = new THREE.Vector3(this.windDir.x * this.cur.wind * 0.28, -(6.0 + 1.8 * rain), this.windDir.y * this.cur.wind * 0.28);
      // Volume: exponencial suave — garoa (0.2) usa ~20% das partículas, tempestade usa ~75%
      const fraction = Math.pow(clamp(rain, 0, 1), 1.1) * 0.75;
      this.rain.geometry.setDrawRange(0, Math.floor(this.rainMax * fraction) * 2);
      // Alpha bem suave: garoa=0.07, chuva normal=0.12, tempestade=0.19
      const u = this.rainMat.uniforms;
      u.uCam.value.copy(cam.position); u.uVel.value.copy(rainVel);
      u.uRel.value.copy(rainVel).sub(camVel);
      u.uAlpha.value = 0.06 + 0.13 * rain;
    }

    this.flash = Math.max(0, this.flash - dt * 3.2);
    const bm = this.bolt.material as THREE.LineBasicMaterial; bm.opacity = Math.max(0, bm.opacity - dt * 5);
    if (this.thunderOn) {
      this.lightningT -= dt;
      if (this.lightningT <= 0) {
        this.lightningT = 5 + Math.random() * 11; this.flash = 0.5 + Math.random() * 0.35;
        const a = Math.random() * 6.283, r = 1200 + Math.random() * 2400;
        const bx = cam.position.x + Math.cos(a) * r, bz = cam.position.z + Math.sin(a) * r;
        const pos = this.bolt.geometry.attributes.position as THREE.BufferAttribute;
        let x = bx, y = 2000, z = bz;
        for (let i = 0; i < 30; i++) { pos.setXYZ(i, x, y, z); x += (Math.random() - 0.5) * 120; z += (Math.random() - 0.5) * 120; y -= 2100 / 29; }
        pos.needsUpdate = true; bm.opacity = 1; this.onThunder?.(r / 343, clamp(1 - r / 4200, 0.2, 1));
      }
    }
  }

  syncShadowCamera(cam: THREE.PerspectiveCamera) {
    this.txAtm.syncShadowCamera(cam);
  }

  dispose() {
    this.txAtm.dispose();
    this.rain.geometry.dispose();
    this.rainMat.dispose();
    this.bolt.geometry.dispose();
  }
}
