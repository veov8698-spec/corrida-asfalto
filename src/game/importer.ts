import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { MTLLoader } from "three/examples/jsm/loaders/MTLLoader.js";
import { CarModel, CarSpec, emptyModel, finishSpec, makePaint, glassMaterial, glowTex, carbonTex, drawCluster, CATALOG, BodyParams } from "./cars";
import { setupVehiclePanels, smoothBodyNormals } from "./damage";
import { Custom, ImportedMeta, getState, idbGet, idbPut, setState, defaultCustom } from "./store";

const RX = {
  steer: /steer|volante/, glass: /glass|window|windshield|windscreen|vidro|parabrisa|windo/,
  head: /head.?light|head.?lamp|farol|headl|drl|front.?light/, tail: /tail.?light|rear.?light|brake.?light|lanterna|taillamp|stop.?light|tail.?lamp/,
  tire: /tire|tyre|tread|pneu|rubber/, brake: /brake|caliper|rotor|disc|disk/, rim: /rim|jante|hub|alloy|spoke/, wheel: /wheel|roda/,
  interior: /interior|seat|dash|cabin|cockpit|banco|painel|console|carpet|leather|alcantara|suede|upholster|pedal|gauge|guage|cluster/,
  carbon: /carbon|fibra/,
  chrome: /chrome|steel|exhaust|silver|alumin|metal/, body: /bodypaint|body|paint|carpaint|car_paint|chassis|carroceria|bodywork|hood|door|bumper|fender|roof|trunk|capo|bonnet|panel|shell|spoiler|skirt/,
  plate: /plate|license|placa|logo|badge/, door: /door|porta/,
  light: /light|glow|lamp|farol|lantern|brightwhite|lightbar/,
};

type Cls = "steer" | "glass" | "head" | "tail" | "tire" | "brake" | "rim" | "wheel" | "interior" | "carbon" | "chrome" | "body" | "plate" | "other";

let _rubberSet: { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap: THREE.Texture } | null = null;
function tireRubberTex() {
  if (_rubberSet) return _rubberSet;
  const load = (path: string, srgb: boolean) => {
    if (typeof Image === "undefined") {
      const dt = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
      dt.wrapS = dt.wrapT = THREE.RepeatWrapping;
      dt.needsUpdate = true;
      return dt;
    }
    const t = new THREE.TextureLoader().load(path);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(6, 6);
    t.anisotropy = 16;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  _rubberSet = {
    map: load("/textures/car/rubber_col.jpg", true),
    normalMap: load("/textures/car/rubber_nrm.jpg", false),
    roughnessMap: load("/textures/car/rubber_rgh.jpg", false),
  };
  return _rubberSet;
}

function ensureTireUVs(mesh: THREE.Mesh) {
  const geo = mesh.geometry;
  if (!geo || geo.attributes.uv || !geo.attributes.position) return;
  const g = geo.clone();
  const pos = g.attributes.position as THREE.BufferAttribute;
  let cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < pos.count; i++) {
    cx += pos.getX(i); cy += pos.getY(i); cz += pos.getZ(i);
  }
  const n = Math.max(1, pos.count);
  cx /= n; cy /= n; cz /= n;
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) - cx, y = pos.getY(i) - cy, z = pos.getZ(i) - cz;
    const ang = Math.atan2(y, z) / (Math.PI * 2) + 0.5;
    uvs[i * 2] = ang * 4.0;
    uvs[i * 2 + 1] = x * 3.5 + 0.5;
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  mesh.geometry = g;
}
const chainName = (o: THREE.Object3D, m?: THREE.Material | null) => {
  let s = (m?.name || "").toLowerCase(); let p: THREE.Object3D | null = o;
  while (p) { s += "|" + (p.name || "").toLowerCase(); p = p.parent; }
  return s;
};

function classify(mesh: THREE.Mesh, mat: THREE.Material | undefined): Cls {
  const n = chainName(mesh, mat);
  const own = ((mesh.name || "") + "|" + (mat?.name || "")).toLowerCase();
  for (const src of [own, n]) {
    if (RX.steer.test(src)) return "steer";
    if (RX.glass.test(src)) return "glass";
    if (RX.head.test(src)) return "head";
    if (RX.tail.test(src)) return "tail";
    if (RX.tire.test(src)) return "tire";
    if (RX.brake.test(src)) return "brake";
    if (RX.rim.test(src)) return "rim";
    if (RX.wheel.test(src)) return "wheel";
    if (RX.interior.test(src)) return "interior";
    if (RX.carbon.test(src)) return "carbon";
    if (RX.plate.test(src)) return "plate";
    if (RX.chrome.test(src)) return "chrome";
    if (RX.body.test(src)) return "body";
  }
  const m = mat as any;
  if (m) {
    if (m.transparent && m.opacity < 0.9) return "glass";
    if (m.emissive && m.emissive.getHex() !== 0 && (m.emissiveIntensity ?? 1) > 0.3) return "head";
    if (m.metalness > 0.8 && m.roughness < 0.5) return "chrome";
    if (m.color) { const c = m.color as THREE.Color; if (c.r + c.g + c.b < 0.2 && m.roughness > 0.6) return "other"; }
  }
  return "other";
}

function upgrade(old: THREE.Material, cls: Cls, instCache?: Map<string, THREE.Material>): THREE.Material {
  const key = cls + ":" + old.uuid;
  const cached = instCache?.get(key);
  if (cached) return cached;
  const o = old as any;
  let res: THREE.Material;
  if (cls === "glass") {
    const g = glassMaterial();
    if (o.opacity && o.opacity <= 0.24) {
      g.color.set("#080e16");
      g.opacity = 0.13;
    } else {
      g.color.set("#080e16");
      g.opacity = o.opacity && o.opacity < 0.95 ? THREE.MathUtils.clamp(o.opacity, 0.16, 0.26) : 0.21;
    }
    res = g;
  } else {
    const m = new THREE.MeshPhysicalMaterial({
      color: o.color ? o.color.clone() : 0x888888,
      map: o.map || null, normalMap: o.normalMap || null, roughnessMap: o.roughnessMap || null,
      metalnessMap: o.metalnessMap || null, aoMap: o.aoMap || null, emissiveMap: o.emissiveMap || null,
      side: o.side ?? THREE.FrontSide, transparent: !!o.transparent, opacity: o.opacity ?? 1, alphaTest: o.alphaTest ?? 0,
    });
    m.name = old.name; m.roughness = o.roughness ?? 0.6; m.metalness = o.metalness ?? 0;
    if (o.emissive) { m.emissive = o.emissive.clone(); m.emissiveIntensity = o.emissiveIntensity ?? 1; }
    for (const tx of [o.map, o.normalMap, o.roughnessMap, o.metalnessMap, o.aoMap, o.emissiveMap]) {
      if (tx) tx.anisotropy = 16;
    }
    if (m.alphaTest > 0) {
      m.transparent = false;
      m.depthWrite = true;
    }
    switch (cls) {
      case "body":
        m.normalMap = null;
        m.metalness = m.map ? Math.min(0.32, Math.max(0.14, m.metalness * 0.5)) : Math.min(0.38, Math.max(0.18, m.metalness * 0.55));
        m.roughness = THREE.MathUtils.clamp(m.roughness, 0.10, 0.15);
        m.diffuseRoughness = 0.16;
        m.clearcoat = 1.0; m.clearcoatRoughness = 0.011; m.reflectivity = 1.0; m.specularIntensity = 1.0; m.ior = 1.52; m.envMapIntensity = 1.28;
        break;
      case "carbon": {
        if (!m.map) {
          const ct = carbonTex().clone();
          ct.wrapS = ct.wrapT = THREE.RepeatWrapping;
          ct.repeat.set(22, 22);
          ct.needsUpdate = true;
          m.map = ct;
          m.color.set("#b8bec6");
        }
        m.metalness = 0.34; m.roughness = 0.17; m.diffuseRoughness = 0.22;
        m.clearcoat = 0.96; m.clearcoatRoughness = 0.014; m.reflectivity = 1.0;
        m.ior = 1.52; m.envMapIntensity = 1.25;
        if (m.normalMap) m.normalScale.set(0.20, 0.20);
        break;
      }
      case "chrome":
        m.metalness = 0.94; m.roughness = 0.09; m.diffuseRoughness = 0.12; m.envMapIntensity = 1.28;
        break;
      case "tire": {
        const rt = tireRubberTex();
        if (!m.map) {
          m.map = rt.map;
          m.color.set("#d8dbe0");
          if (!m.roughnessMap) m.roughnessMap = rt.roughnessMap;
          if (!m.normalMap) m.normalMap = rt.normalMap;
          m.normalScale.set(0.85, 0.85);
        } else if (!m.normalMap) {
          m.normalMap = rt.normalMap;
          m.normalScale.set(0.40, 0.40);
        } else {
          m.normalScale.set(0.65, 0.65);
        }
        m.metalness = 0; m.roughness = 0.86; m.diffuseRoughness = 0.88; m.envMapIntensity = 0.26;
        (m as any)._isTireMat = true;
        break;
      }
      case "rim": case "wheel":
        m.metalness = Math.max(0.78, m.metalness); m.roughness = THREE.MathUtils.clamp(m.roughness, 0.20, 0.30); m.diffuseRoughness = 0.32; m.envMapIntensity = 0.78;
        break;
      case "interior": case "steer":
        m.metalness = Math.min(0.18, m.metalness); m.roughness = Math.max(0.54, m.roughness); m.diffuseRoughness = 0.60; m.envMapIntensity = 0.56;
        if (m.color.r + m.color.g + m.color.b < 0.08) m.color.setRGB(0.09, 0.095, 0.105);
        if (m.normalMap) m.normalScale.set(0.5, 0.5);
        break;
      case "head":
        m.emissive = new THREE.Color("#fff3d6"); m.emissiveIntensity = 0.18; m.roughness = 0.07; m.envMapIntensity = 1.48;
        break;
      case "tail":
        m.emissive = new THREE.Color("#ff1a14"); m.emissiveIntensity = 0.28; m.roughness = 0.11; m.envMapIntensity = 1.38;
        break;
      default:
        m.roughness = THREE.MathUtils.clamp(m.roughness, 0.32, 0.82); m.diffuseRoughness = 0.56; m.envMapIntensity = 0.52;
        if (m.normalMap) m.normalScale.set(0.55, 0.55);
    }
    res = m;
  }
  instCache?.set(key, res);
  return res;
}

// ---------------------------------------------------------------- Loader & cache LRU para carros nativos (.glb)
const glbCache = new Map<string, Promise<THREE.Object3D>>();
const glbScenes = new Map<string, THREE.Object3D>();
const MAX_GLB_CACHE = 12;

export function releaseUnusedGlbs(keepUrls: string[] = []) {
  const keep = new Set(keepUrls);
  for (const url of [...glbScenes.keys()]) {
    if (keep.has(url)) continue;
    // Remove apenas a referência LRU sem destruir texturas/geometrias compartilhadas por veículos ativos
    glbScenes.delete(url);
    glbCache.delete(url);
  }
}

function loadGlbScene(url: string): Promise<THREE.Object3D> {
  let p = glbCache.get(url);
  if (p) {
    // atualiza ordem LRU
    glbCache.delete(url); glbCache.set(url, p);
    return p;
  }
  const loader = new GLTFLoader();
  p = loader.loadAsync(url).then((g) => {
    // Suaviza normais de lataria por ângulo de vinco (0.5mm) eliminando facetas/quadrados de modelos low/mid-poly
    g.scene.traverse((o: any) => {
      if (!o.isMesh || !o.geometry) return;
      const n = (o.name || "").toLowerCase();
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      const mn = (m?.name || "").toLowerCase();
      if (/wheel|tire|rim|brake|caliper|interior|seat|steer|badge/.test(n + "|" + mn)) return;
      if (/bodypaint|body|paint|main|skin|hood|door|fender|spoiler|wing|bumper|glass|chrome/.test(n + "|" + mn)) {
        const old = o.geometry;
        const sm = smoothBodyNormals(old, 52);
        if (sm !== old) { o.geometry = sm; old.dispose(); }
      }
    });
    glbScenes.set(url, g.scene);
    if (glbScenes.size > MAX_GLB_CACHE) {
      const oldest = glbScenes.keys().next().value;
      if (oldest && oldest !== url) releaseUnusedGlbs([...glbScenes.keys()].filter((u) => u !== oldest));
    }
    return g.scene;
  });
  glbCache.set(url, p);
  return p;
}

const HEADLIGHT_COLORS: Record<Custom["lights"], string> = {
  white: "#fff4dd",
  xenon: "#dff2ff",
  amber: "#ffaa33",
  ice: "#99e6ff",
};

let _wheelBlurTex: THREE.Texture | null = null;
function wheelBlurTex() {
  if (_wheelBlurTex) return _wheelBlurTex;
  const cv = document.createElement("canvas");
  cv.width = 256; cv.height = 256;
  const c = cv.getContext("2d")!;
  c.clearRect(0, 0, 256, 256);
  const cx = 128, cy = 128;
  for (let i = 0; i < 14; i++) {
    const a0 = (i / 14) * Math.PI * 2;
    c.beginPath();
    c.arc(cx, cy, 88, a0, a0 + 0.30);
    c.strokeStyle = i % 2 === 0 ? "rgba(215,222,232,0.34)" : "rgba(130,138,150,0.22)";
    c.lineWidth = 34;
    c.stroke();
  }
  const g = c.createRadialGradient(cx, cy, 24, cx, cy, 118);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(0.28, "rgba(180,190,205,0.24)");
  g.addColorStop(0.76, "rgba(160,170,185,0.28)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  c.fillStyle = g;
  c.beginPath();
  c.arc(cx, cy, 118, 0, Math.PI * 2);
  c.fill();
  _wheelBlurTex = new THREE.CanvasTexture(cv);
  _wheelBlurTex.colorSpace = THREE.SRGBColorSpace;
  return _wheelBlurTex;
}

function attachWheelBlurDisc(steer: THREE.Group, r: number, w: number, left: boolean) {
  const geo = new THREE.RingGeometry(r * 0.16, r * 0.67, 28);
  geo.rotateY(Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: wheelBlurTex(),
    color: 0xd0d6e0,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const m = new THREE.Mesh(geo, mat);
  m.position.x = (left ? -1 : 1) * (w * 0.34);
  m.castShadow = false;
  m.receiveShadow = false;
  m.visible = false;
  steer.add(m);
  return m;
}

function createUnderCarShadow(root: THREE.Group, model: CarModel, W: number, L: number, minY = 0) {
  const w4 = [0, 1, 2, 3].map((i) => {
    const w = model.wheels[i];
    return w
      ? new THREE.Vector4(w.pos.x, w.pos.z, w.r, w.w)
      : new THREE.Vector4(i % 2 === 0 ? -W * 0.41 : W * 0.41, i < 2 ? -L * 0.29 : L * 0.29, 0.34, 0.26);
  });
  const planeW = W * 1.42, planeL = L * 1.28;
  const minWheelY = model.wheels.length ? model.wheels.reduce((m, w) => Math.min(m, w.pos.y - w.r), minY) : minY;
  const csMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    uniforms: {
      uHalf: { value: new THREE.Vector2(W * 0.5, L * 0.5) },
      uPlaneHalf: { value: new THREE.Vector2(planeW * 0.5, planeL * 0.5) },
      uWheels: { value: w4 },
      uOpacity: { value: 0.92 },
    },
    vertexShader: `varying vec2 vLP;
      void main(){
        vLP = vec2(position.x, -position.y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `varying vec2 vLP;
      uniform vec2 uHalf, uPlaneHalf;
      uniform vec4 uWheels[4];
      uniform float uOpacity;
      void main(){
        // 1. Oclusão natural suave sob assoalho, difusor e saias sem borda dura na geometria
        vec2 coreExt = uHalf * vec2(0.84, 0.90);
        vec2 qC = abs(vLP) - coreExt + vec2(0.28);
        float sdCore = length(max(qC, 0.0)) + min(max(qC.x, qC.y), 0.0) - 0.28;
        float coreAO = 1.0 - smoothstep(-0.12, 0.36, sdCore);

        vec2 penExt = uHalf * vec2(0.98, 1.00);
        vec2 qP = abs(vLP) - penExt + vec2(0.36);
        float sdPen = length(max(qP, 0.0)) + min(max(qP.x, qP.y), 0.0) - 0.36;
        float penAO = (1.0 - smoothstep(-0.08, 0.46, sdPen)) * 0.56;

        // 2. Contato firme e escuro sob e junto de cada pneu (ancora carro ao asfalto em qualquer ângulo)
        float tirePool = 0.0;
        for (int i = 0; i < 4; i++) {
          vec4 w = uWheels[i];
          vec2 d = vLP - vec2(w.x * 0.96, w.y);
          float rx = max(w.w * 1.05, 0.27);
          float rz = max(w.z * 1.24, 0.42);
          float rr = length(d / vec2(rx, rz));
          tirePool = max(tirePool, (1.0 - smoothstep(0.24, 1.18, rr)) * 0.94);
        }

        // Apaga suavemente antes dos limites externos do quad para jamais exibir corte reto no asfalto
        vec2 edgeDist = clamp((uPlaneHalf - abs(vLP)) / vec2(0.22, 0.26), 0.0, 1.0);
        float edgeMask = edgeDist.x * edgeDist.y;
        float alpha = clamp(max(max(coreAO * 0.92, penAO), tirePool), 0.0, 1.0) * edgeMask * uOpacity;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(0.0, 0.0, 0.0, alpha);
      }`,
  });
  const cs = new THREE.Mesh(new THREE.PlaneGeometry(planeW, planeL), csMat);
  cs.rotation.x = -Math.PI / 2;
  cs.position.y = minWheelY + 0.004;
  cs.renderOrder = 4;
  root.add(cs);
  model.contactShadow = cs;
}

const _vfxCache = new Map<string, THREE.Texture>();
function vfxTex(name: string, repeat = false): THREE.Texture {
  const key = `${name}:${repeat ? 1 : 0}`;
  const hit = _vfxCache.get(key);
  if (hit) return hit;
  if (typeof Image === "undefined") {
    const dt = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    dt.wrapS = dt.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    dt.needsUpdate = true;
    _vfxCache.set(key, dt);
    return dt;
  }
  const t = new THREE.TextureLoader().load(`/textures/vfx/${name}.png`, (tx) => {
    tx.wrapS = tx.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
    tx.needsUpdate = true;
  });
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  _vfxCache.set(key, t);
  return t;
}

function makeExhaustFlameMat(nColorHex: number) {
  const colO = new THREE.Color(nColorHex);
  const colC = new THREE.Color(0xe6f8ff);
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    uniforms: {
      uTime: { value: 0 },
      uNitro: { value: 0 },
      uSurge: { value: 0 },
      uPop: { value: 0 },
      uThrottle: { value: 1 },
      uColOuter: { value: colO },
      uColCore: { value: colC },
      tJet: { value: vfxTex("muzzle_04_rotated") },
      tPop: { value: vfxTex("muzzle_05_rotated") },
      tTurb: { value: vfxTex("fire_01", true) },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `varying vec2 vUv;
      uniform float uTime, uNitro, uSurge, uPop, uThrottle;
      uniform vec3 uColOuter, uColCore;
      uniform sampler2D tJet, tPop, tTurb;
      void main(){
        float u = vUv.x;
        float v = vUv.y;
        float spd = 7.5 + uNitro * 15.0 + uSurge * 6.0;
        vec2 turbUv = vec2(u * 1.45 - uTime * (spd * 0.24), v * 1.15 + sin(u * 6.0 - uTime * 9.0) * 0.04);
        float turb = texture2D(tTurb, turbUv).a;
        vec2 warpUv = vec2(u, v + (turb - 0.35) * (0.14 + 0.16 * u) * mix(0.65, 1.15, uPop));
        float mJet = texture2D(tJet, clamp(warpUv, vec2(0.01), vec2(0.99))).a;
        float mPop = texture2D(tPop, clamp(warpUv, vec2(0.01), vec2(0.99))).a;
        float jetShape = mix(mPop, mJet, clamp(uNitro * 1.2, 0.0, 1.0));
        float radial = 1.0 - smoothstep(0.18, 0.49, abs(v - 0.5));
        float axial = smoothstep(0.0, 0.055, u) * (1.0 - smoothstep(0.74, 1.0, u));
        float flicker = 0.84 + 0.22 * sin(uTime * 54.0 + u * 9.0) + 0.18 * turb;
        float mask = clamp(jetShape * radial * axial * flicker * (1.25 + uNitro * 0.45 + uSurge * 0.35), 0.0, 1.0);
        if (mask < 0.006) discard;
        // Ondas de choque supersônicas (Mach shock diamonds) durante descarga de Nitro
        float machWave = pow(max(0.0, cos((u * 15.5 - fract(uTime * 14.0) * 0.32) * 3.14159)), 6.0);
        float machCenter = smoothstep(0.24, 0.0, abs(v - 0.5));
        float mach = machWave * machCenter * exp(-u * 1.85) * uNitro;
        float nozzleHot = exp(-u * 3.2) * machCenter;
        float heat = clamp(mask * 0.72 + nozzleHot * 0.85 + mach * 1.15, 0.0, 1.0);
        vec3 col = mix(uColOuter, mix(uColOuter * 1.35, uColCore, 0.65), smoothstep(0.22, 0.72, heat));
        col = mix(col, vec3(1.0, 0.99, 0.96), smoothstep(0.64, 0.98, heat));
        float hdr = (1.85 + uNitro * 1.55 + uSurge * 0.95) * (0.75 + 0.25 * uThrottle);
        gl_FragColor = vec4(col * mask * hdr, 1.0);
      }`,
  });
}

function buildCatalogCarModel(spec: CarSpec, srcScene: THREE.Object3D, custom?: Custom, skipPanels = false): Loaded {
  const obj = srcScene.clone(true);
  const root = new THREE.Group();
  root.add(obj);
  root.updateMatrixWorld(true);

  const eyeObj = obj.getObjectByName("eye_pos");
  const eyePos = eyeObj ? eyeObj.getWorldPosition(new THREE.Vector3()) : null;
  if (eyeObj) eyeObj.visible = false;

  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  const L = Math.max(2.5, size.z), W = Math.max(1.2, size.x), H = Math.max(0.6, size.y);

  const meshes: THREE.Mesh[] = [];
  obj.traverse((o: any) => { if (o.isMesh) meshes.push(o); });

  const instCache = new Map<string, THREE.Material>();
  const headMats: THREE.MeshStandardMaterial[] = [];
  const tailMats: THREE.MeshStandardMaterial[] = [];
  const paintMats: THREE.Material[] = [];
  const glassMats: THREE.Material[] = [];
  const headBoxes: THREE.Box3[] = [];
  const tailBoxes: THREE.Box3[] = [];

  const cornerMeshes: Record<"FL" | "FR" | "RL" | "RR", THREE.Mesh[]> = { FL: [], FR: [], RL: [], RR: [] };
  const cornerCalipers: Record<"FL" | "FR" | "RL" | "RR", THREE.Mesh[]> = { FL: [], FR: [], RL: [], RR: [] };
  const steerMeshes: THREE.Mesh[] = [];

  const hasPaintCust = !!(custom && (custom.paint.toLowerCase() !== spec.color.toLowerCase() || custom.finish !== "metallic" || custom.clearcoat < 0.99));
  const hasRimCust = !!(custom && custom.wheelColor.toLowerCase() !== "#c9ccd1");
  const hasCalCust = !!(custom && custom.caliper.toLowerCase() !== "#d11" && custom.caliper.toLowerCase() !== "#dd1111");

  for (const m of meshes) {
    const nm = (m.name || "").toLowerCase();
    const pnm = (m.parent?.name || "").toLowerCase();
    const mchain = `${nm}|${pnm}`;
    const mb = new THREE.Box3().setFromObject(m);
    const mc = mb.getCenter(new THREE.Vector3());

    const wm = mchain.match(/(?:^|\|)wheel_(fl|fr|rl|rr)(?:__|_|$)/i);
    if (wm) cornerMeshes[wm[1].toUpperCase() as "FL" | "FR" | "RL" | "RR"].push(m);
    const cm = mchain.match(/(?:^|\|)caliper_(fl|fr|rl|rr)(?:__|_|$)/i);
    if (cm) cornerCalipers[cm[1].toUpperCase() as "FL" | "FR" | "RL" | "RR"].push(m);
    if (RX.steer.test(nm) || RX.steer.test(pnm)) steerMeshes.push(m);

    const isWheelNode = !!(wm || cm);
    const isFrontLight = mc.z < -L * 0.20;
    const isRearLight = mc.z > L * 0.20;
    const isForceGlass =
      (spec.id === "nissan_gtr_nismo" && (nm === "gtr039" || nm === "gtr066")) ||
      (spec.id === "mclaren_p1" && (nm.startsWith("p1_part_39") || nm.startsWith("p1_part_51")));

    const processMat = (raw: THREE.Material): THREE.Material => {
      const mn = (raw.name || "").toLowerCase();
      if (isForceGlass) {
        const op = nm === "gtr066" ? 0.12 : 0.28;
        const gKey = `glass_forced:${op}`;
        let g = instCache.get(gKey) as THREE.MeshPhysicalMaterial | undefined;
        if (!g) {
          g = glassMaterial();
          g.opacity = op;
          instCache.set(gKey, g);
        }
        if (!glassMats.includes(g)) glassMats.push(g);
        return g;
      }
      if (mn.startsWith("bodypaint_")) {
        if (custom && (hasPaintCust || !(raw as any).map)) {
          const mp = makePaint(custom, (raw as any).map || null);
          mp.aoMap = (raw as any).aoMap || null;
          if ((raw as any).map) {
            (raw as any).map.anisotropy = 16;
            mp.color.set(custom.paint);
          }
          if (!paintMats.includes(mp)) paintMats.push(mp);
          return mp;
        }
        const u = upgrade(raw, "body", instCache);
        if (!paintMats.includes(u)) paintMats.push(u);
        return u;
      }
      if (mn.startsWith("glass_tail")) {
        const g = upgrade(raw, "glass", instCache) as THREE.MeshPhysicalMaterial;
        g.color.set("#4a0608"); g.opacity = 0.5;
        g.emissive = new THREE.Color("#ff1810"); g.emissiveIntensity = 0.25;
        if (!glassMats.includes(g)) glassMats.push(g);
        if (!tailMats.includes(g)) { tailMats.push(g); tailBoxes.push(mb); }
        return g;
      }
      if (mn.startsWith("glass_yellow")) {
        const g = upgrade(raw, "glass", instCache) as THREE.MeshPhysicalMaterial;
        const xenon = spec.vclass === "hyper" || spec.vclass === "gt" || spec.id !== "unknown";
        g.color.set(xenon ? "#c4d4ea" : "#b88a08"); g.opacity = xenon ? 0.38 : 0.45;
        g.emissive = new THREE.Color(xenon ? HEADLIGHT_COLORS[custom?.lights || "white"] : "#ffdd77"); g.emissiveIntensity = 0.22;
        if (!glassMats.includes(g)) glassMats.push(g);
        if (!headMats.includes(g)) { headMats.push(g); headBoxes.push(mb); }
        return g;
      }
      if (mn.startsWith("glass_") || mn.includes("clear_lens")) {
        const g = upgrade(raw, "glass", instCache);
        if (!glassMats.includes(g)) glassMats.push(g);
        return g;
      }
      if (mn.startsWith("chrome_")) {
        return upgrade(raw, "chrome", instCache);
      }

      if (RX.tire.test(mn)) { ensureTireUVs(m); return upgrade(raw, "tire", instCache); }
      if (RX.brake.test(mn) || cm) {
        const u = upgrade(raw, "brake", instCache) as THREE.MeshPhysicalMaterial;
        if (hasCalCust && cm) u.color.set(custom!.caliper);
        return u;
      }
      if (wm && (RX.rim.test(mn) || RX.wheel.test(mn))) {
        const u = upgrade(raw, "rim", instCache) as THREE.MeshPhysicalMaterial;
        if (hasRimCust) u.color.set(custom!.wheelColor);
        return u;
      }
      if (RX.light.test(mn) && (isFrontLight || isRearLight)) {
        const cls: Cls = isFrontLight ? "head" : "tail";
        const key = `${cls}:${raw.uuid}`;
        const u = upgrade(raw, cls, instCache) as THREE.MeshPhysicalMaterial;
        instCache.set(key, u);
        if (cls === "head") {
          u.emissive.set(HEADLIGHT_COLORS[custom?.lights || "white"]);
          u.emissiveIntensity = 0.15;
          if (!headMats.includes(u)) headMats.push(u);
          headBoxes.push(mb);
        } else {
          u.emissive.set("#ff1a14");
          u.emissiveIntensity = 0.25;
          if (!tailMats.includes(u)) tailMats.push(u);
          tailBoxes.push(mb);
        }
        return u;
      }
      if (!isWheelNode && (mn === "main" || mn === "skin" || mn === "skin0")) {
        const u = upgrade(raw, "body", instCache);
        if (!paintMats.includes(u)) paintMats.push(u);
        return u;
      }
      if (mn.startsWith("nodamage") && !mn.includes("badge") && !mn.includes("transparent")) {
        return upgrade(raw, "other", instCache);
      }
      if (RX.interior.test(mn) || steerMeshes.includes(m)) return upgrade(raw, "interior", instCache);
      return upgrade(raw, classify(m, raw), instCache);
    };

    if (Array.isArray(m.material)) {
      m.material = m.material.map(processMat);
    } else if (m.material) {
      m.material = processMat(m.material);
    }

    const firstMat = Array.isArray(m.material) ? m.material[0] : m.material;
    const isGlass = glassMats.includes(firstMat);
    m.castShadow = !isGlass;
    m.receiveShadow = !isGlass;
    if (isGlass) m.renderOrder = 2;
  }

  const model = emptyModel(root, true);
  model.length = L; model.width = W; model.height = H;

  // Rigging das 4 rodas na ordem exata [FL, FR, RL, RR] com extração de pinças embutidas, correção de ovalização e centragem L/R simétrica
  const corners: ("FL" | "FR" | "RL" | "RR")[] = ["FL", "FR", "RL", "RR"];
  const hasAllWheels = corners.every((k) => cornerMeshes[k].length > 0);
  if (hasAllWheels) {
    const builtW: { steer: THREE.Group; spin: THREE.Group; c: THREE.Vector3; r: number; w: number; left: boolean; front: boolean }[] = [];
    for (const k of corners) {
      const spinMeshes: THREE.Mesh[] = [];
      const extraCalipers: THREE.Mesh[] = [];
      for (const m of cornerMeshes[k]) {
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        const hasCal = mats.some((mt: any) => /caliper|pin[cç]a/i.test(mt?.name || ""));
        const hasTire = mats.some((mt: any) => RX.tire.test(mt?.name || "") || /rim|wheel|vaz_rat/i.test(mt?.name || ""));
        if (hasCal && !hasTire) extraCalipers.push(m);
        else spinMeshes.push(m);
      }
      const wMs = spinMeshes.length ? spinMeshes : cornerMeshes[k];
      const allCal = [...cornerCalipers[k], ...extraCalipers];

      const ub = new THREE.Box3();
      const tireBox = new THREE.Box3();
      wMs.forEach((m) => {
        const b = new THREE.Box3().setFromObject(m);
        ub.union(b);
        const mats = Array.isArray(m.material) ? m.material : [m.material];
        const isTireMat = mats.some((mt: any) => RX.tire.test(mt?.name || ""));
        const isBrake = mats.some((mt: any) => /caliper|brake|logo|badge/i.test(mt?.name || ""));
        if (isTireMat || (!isBrake && RX.tire.test(m.name))) tireBox.union(b);
      });
      const refBox = tireBox.isEmpty() ? ub : tireBox;
      const c = refBox.getCenter(new THREE.Vector3());
      const sz = refBox.getSize(new THREE.Vector3());
      const radY = sz.y * 0.5, radZ = sz.z * 0.5;
      const r = Math.max(0.20, Math.max(radY, radZ));
      const w = Math.max(0.14, sz.x);

      const steer = new THREE.Group();
      const spin = new THREE.Group();
      steer.position.copy(c);
      root.add(steer);
      steer.add(spin);
      root.updateMatrixWorld(true);

      wMs.forEach((m) => spin.attach(m));
      allCal.forEach((m) => steer.attach(m));
      // Corrige pneus ovais exportados em modelos externos (ex: Bugatti Chiron dianteiro radY < radZ) para girar redondo sem bambolear
      if (radY > 0.12 && Math.abs(radY - radZ) > 0.004) {
        spin.scale.y *= radZ / radY;
      }
      const left = k === "FL" || k === "RL";
      builtW.push({ steer, spin, c, r, w, left, front: k === "FL" || k === "FR" });
    }
    // Alinha simetria esquerda/direita (FL<->FR e RL<->RR) mantendo eixos paralelos e centrados nos para-lamas
    for (const pair of [[0, 1], [2, 3]] as [number, number][]) {
      const a = builtW[pair[0]], b = builtW[pair[1]];
      const midY = Math.max(Math.max(a.r, b.r), (a.c.y + b.c.y) * 0.5);
      const midZ = (a.c.z + b.c.z) * 0.5;
      a.c.y = midY; b.c.y = midY;
      if (Math.abs(a.c.z - b.c.z) > 0.004) { a.c.z = midZ; b.c.z = midZ; }
      if (Math.abs(a.c.x + b.c.x) > 0.012) {
        const ax = (Math.abs(a.c.x) + Math.abs(b.c.x)) * 0.5;
        a.c.x = a.left ? -ax : ax;
        b.c.x = b.left ? -ax : ax;
      }
      a.steer.position.copy(a.c);
      b.steer.position.copy(b.c);
    }
    for (const bw of builtW) {
      const blurDisc = attachWheelBlurDisc(bw.steer, bw.r, bw.w, bw.left);
      model.wheels.push({
        pos: bw.c.clone(),
        steer: bw.steer,
        spin: bw.spin,
        blurDisc,
        r: bw.r,
        front: bw.front,
        left: bw.left,
        w: bw.w,
      });
    }
    const wf = model.wheels.filter((w) => w.front), wr = model.wheels.filter((w) => !w.front);
    const zf = wf.reduce((s, w) => s + w.pos.z, 0) / 2, zr = wr.reduce((s, w) => s + w.pos.z, 0) / 2;
    model.wheelbase = Math.max(1.8, zr - zf);
    model.track = Math.max(1.2, (Math.abs(model.wheels[0].pos.x) + Math.abs(model.wheels[1].pos.x)));
    model.wheelR = model.wheels.reduce((s, w) => s + w.r, 0) / 4;
  } else {
    model.wheelbase = spec.wheelbase; model.track = spec.track; model.wheelR = spec.wheelR;
  }

  // Volante
  if (steerMeshes.length) {
    const sb = new THREE.Box3();
    steerMeshes.forEach((m) => sb.union(new THREE.Box3().setFromObject(m)));
    const sc = sb.getCenter(new THREE.Vector3());
    const pivot = new THREE.Group();
    pivot.position.copy(sc);
    root.add(pivot);
    root.updateMatrixWorld(true);
    steerMeshes.forEach((m) => pivot.attach(m));
    model.steerWheel = pivot;
    model.steerAxis.set(0, 0.35, 1).normalize();
  }

  // Câmeras cabine & capô + restauração de interior 3D completo em GLBs ocos ou sem painel/volante
  const BESPOKE_COCKPIT: Record<string, { dashZ: number; dashY: number; steerX: number; steerY: number; steerZ: number; eye: [number, number, number]; cabW: number; floorY: number; accent: string; style: "hyper" | "sport" | "classic" }> = {
    bugatti_chiron: { dashZ: -0.56, dashY: 0.66, steerX: -0.34, steerY: 0.70, steerZ: -0.32, eye: [-0.34, 0.91, 0.01], cabW: 1.18, floorY: 0.22, accent: "#1e66ff", style: "hyper" },
    koenigsegg_agera: { dashZ: -0.54, dashY: 0.64, steerX: -0.32, steerY: 0.68, steerZ: -0.30, eye: [-0.32, 0.87, 0.02], cabW: 1.14, floorY: 0.22, accent: "#ff4422", style: "hyper" },
    mclaren_p1: { dashZ: -0.54, dashY: 0.64, steerX: -0.32, steerY: 0.68, steerZ: -0.30, eye: [-0.32, 0.87, 0.02], cabW: 1.10, floorY: 0.20, accent: "#ff7b1c", style: "hyper" },
    nissan_gtr_nismo: { dashZ: -0.56, dashY: 0.78, steerX: -0.34, steerY: 0.82, steerZ: -0.32, eye: [-0.34, 1.03, 0.02], cabW: 1.20, floorY: 0.26, accent: "#e11d48", style: "sport" },
    vaz_2101_rat: { dashZ: -0.46, dashY: 0.72, steerX: -0.34, steerY: 0.76, steerZ: -0.22, eye: [-0.34, 0.96, 0.08], cabW: 1.10, floorY: 0.24, accent: "#d97706", style: "classic" },
  };
  const CABIN_EYE: Record<string, [number, number, number]> = {
    corvette_zr1: [-0.38, 0.94, 0.22],
    corvette_c7: [-0.38, 0.91, 0.14],
    corvette_z06_c7r: [-0.34, 0.91, 0.14],
    peugeot_504: [-0.34, 1.03, 0.05],
  };

  const bCfg = BESPOKE_COCKPIT[spec.id];
  if (bCfg && !model.steerWheel) {
    buildCockpitInterior(root, model, bCfg, custom);
  }

  if (CABIN_EYE[spec.id]) {
    model.eye.set(...CABIN_EYE[spec.id]);
  } else if (bCfg) {
    model.eye.set(...bCfg.eye);
  } else if (eyePos) {
    model.eye.copy(eyePos);
  } else if (model.steerWheel) {
    const wp = new THREE.Vector3();
    model.steerWheel.getWorldPosition(wp);
    root.worldToLocal(wp);
    model.eye.set(wp.x, wp.y + 0.17, wp.z + 0.36);
  } else {
    model.eye.set(-W * 0.19, H * 0.72, 0.02);
  }
  const ray = new THREE.Raycaster(new THREE.Vector3(0, H + 1, -L * 0.25), new THREE.Vector3(0, -1, 0));
  const hits = ray.intersectObject(obj, true);
  model.hood.set(0, (hits.length ? hits[0].point.y : H * 0.65) + 0.20, -L * 0.20);
  model.hasInterior = true;
  model.hoodCam = false;

  model.headMats = headMats;
  model.tailMats = tailMats;
  model.paintMats = paintMats;
  model.glassMats = glassMats;
  // Separa faróis esquerdo e direito reais mesmo quando o GLB mesclou ambos em uma única malha simétrica
  let hLeft = new THREE.Vector3(-W * 0.34, H * 0.43, box.min.z + 0.14);
  let hRight = new THREE.Vector3(W * 0.34, H * 0.43, box.min.z + 0.14);
  if (headBoxes.length >= 2) {
    const sorted = [...headBoxes].sort((a, b) => a.getCenter(new THREE.Vector3()).x - b.getCenter(new THREE.Vector3()).x);
    const bl = sorted[0], br = sorted[sorted.length - 1];
    const cl = bl.getCenter(new THREE.Vector3()), cr = br.getCenter(new THREE.Vector3());
    if (Math.abs(cr.x - cl.x) > W * 0.28) {
      hLeft.set(cl.x, cl.y, Math.min(box.min.z + 0.28, bl.min.z + 0.08));
      hRight.set(cr.x, cr.y, Math.min(box.min.z + 0.28, br.min.z + 0.08));
    }
  } else if (headBoxes.length === 1) {
    const b0 = headBoxes[0]; const sz0 = b0.getSize(new THREE.Vector3()); const c0 = b0.getCenter(new THREE.Vector3());
    const hx = sz0.x > W * 0.42 ? Math.max(W * 0.32, sz0.x * 0.41) : W * 0.34;
    const hz = Math.min(box.min.z + 0.26, b0.min.z + 0.08);
    hLeft.set(-hx, c0.y, hz);
    hRight.set(hx, c0.y, hz);
  }
  model.headPos = [hLeft, hRight];
  const lCol = HEADLIGHT_COLORS[custom?.lights || "white"];
  const fTexH = glowTex();
  model.headFlares = model.headPos.map((hp) => {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: fTexH, color: lCol, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthTest: true, depthWrite: false, toneMapped: false,
    }));
    sp.position.set(hp.x, hp.y, hp.z - 0.04);
    sp.scale.set(0.7, 0.7, 1);
    sp.renderOrder = 7;
    sp.visible = false;
    root.add(sp);
    return sp;
  });
  model.tailPos = tailBoxes.length ? tailBoxes.map((b) => b.getCenter(new THREE.Vector3())).slice(0, 2) : [new THREE.Vector3(-W * 0.32, H * 0.5, L * 0.48), new THREE.Vector3(W * 0.32, H * 0.5, L * 0.48)];
const CAR_EXHAUSTS: Record<string, [number, number, number][]> = {
  koenigsegg_agera: [[-0.08, 0.27, 2.08], [0.08, 0.27, 2.08]],
  corvette_c7: [[-0.20, 0.34, 2.14], [-0.07, 0.34, 2.14], [0.07, 0.34, 2.14], [0.20, 0.34, 2.14]],
  nissan_gtr_nismo: [[-0.44, 0.30, 2.28], [-0.30, 0.30, 2.28], [0.30, 0.30, 2.28], [0.44, 0.30, 2.28]],
  mclaren_p1: [[-0.12, 0.71, 2.28], [0.12, 0.71, 2.28]],
  corvette_z06_c7r: [[-0.21, 0.29, 2.23], [-0.07, 0.29, 2.23], [0.07, 0.29, 2.23], [0.21, 0.29, 2.23]],
  bugatti_chiron: [[-0.22, 0.28, 2.24], [-0.08, 0.28, 2.24], [0.08, 0.28, 2.24], [0.22, 0.28, 2.24]],
  corvette_zr1: [[-0.22, 0.28, 2.25], [-0.08, 0.28, 2.25], [0.08, 0.28, 2.25], [0.22, 0.28, 2.25]],
  vaz_2101_rat: [[-0.42, 0.23, 1.98]],
  peugeot_504: [[-0.50, 0.24, 2.20], [0.50, 0.24, 2.20]],
};

  model.exhaust = (CAR_EXHAUSTS[spec.id] || [[-W * 0.20, 0.28, box.max.z - 0.01], [W * 0.20, 0.28, box.max.z - 0.01]])
    .map(([x, y, z]) => new THREE.Vector3(x, y, z));
  // Chamas volumétricas 3D multi-asa com texturas CC0 + shock diamonds supersônicos + brilho incandescente na ponteira
  if (spec.sound !== "ev") {
    const fMat = makeExhaustFlameMat(spec.nitro.flameColor);
    const pipeW = model.exhaust.length >= 4 ? 0.24 : model.exhaust.length === 1 ? 0.46 : 0.34;
    const pipeL = model.exhaust.length >= 4 ? 1.18 : 1.48;
    const fGeo = new THREE.PlaneGeometry(pipeL, pipeW).translate(pipeL * 0.46, 0, 0);
    const cGeo = new THREE.PlaneGeometry(pipeL * 0.62, pipeW * 0.46).translate(pipeL * 0.28, 0, 0);
    const flareTex = vfxTex("flare_01");
    const flames: THREE.Mesh[] = [];
    const glows: THREE.Sprite[] = [];
    for (const ep of model.exhaust) {
      const grp = new THREE.Mesh(fGeo, fMat);
      grp.position.copy(ep);
      grp.rotation.y = -Math.PI / 2;
      const w60 = new THREE.Mesh(fGeo, fMat); w60.rotation.x = Math.PI / 3;
      const w120 = new THREE.Mesh(fGeo, fMat); w120.rotation.x = (Math.PI * 2) / 3;
      const coreA = new THREE.Mesh(cGeo, fMat); coreA.rotation.x = Math.PI / 6;
      const coreB = new THREE.Mesh(cGeo, fMat); coreB.rotation.x = -Math.PI / 6;
      grp.add(w60, w120, coreA, coreB);
      grp.visible = false;
      grp.renderOrder = 6;
      root.add(grp);
      flames.push(grp);
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: flareTex, color: 0xffffff, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
      }));
      sp.position.set(ep.x, ep.y, ep.z + 0.04);
      sp.scale.set(pipeW * 1.45, pipeW * 1.45, 1);
      sp.visible = false;
      sp.renderOrder = 6;
      root.add(sp);
      glows.push(sp);
    }
    model.exhaustFlames = flames;
    model.exhaustGlow = glows;
    model.exhaustMat = fMat;
    const maxExZ = Math.max(...model.exhaust.map((e) => e.z), box.max.z);
    const avgExY = model.exhaust.reduce((s, e) => s + e.y, 0) / Math.max(1, model.exhaust.length);
    const flLight = new THREE.PointLight(0xff7a18, 0, 7.5, 1.7);
    flLight.position.set(0, avgExY, maxExZ + 0.72);
    root.add(flLight);
    model.exhaustLight = flLight;
  }

  if (custom?.underglow) {
    const uMat = new THREE.MeshBasicMaterial({ color: custom.underglow, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, map: glowTex() });
    const ug = new THREE.Mesh(new THREE.PlaneGeometry(W * 1.5, L * 1.15), uMat);
    ug.rotation.x = -Math.PI / 2; ug.position.y = 0.03; root.add(ug); model.underglow = ug;
  }
  // Sombra de contato / oclusão sob o assoalho (recorta área exata das rodas para nunca atravessar pneus)
  createUnderCarShadow(root, model, W, L, box.min.y);

  // Calcula folga real no para-lama para limitar suspensão sem clipping
  const wheelY = model.wheels.length ? model.wheels[0].pos.y + model.wheelR : H * 0.45;
  const vc = spec.vclass || "super";
  model.archTravel = vc === "offroad" ? 0.135 : vc === "sedan" || vc === "classic" ? 0.075 : THREE.MathUtils.clamp((H - wheelY) * 0.10, 0.045, 0.072);

  // Painéis e portas articuladas com dobradiças reais (pula fatiamento quando é thumbnail leve)
  setupVehiclePanels(model, spec, obj, skipPanels);

  const syncedSpec: CarSpec = {
    ...spec,
    wheelbase: model.wheelbase,
    track: model.track,
    wheelR: model.wheelR,
    body: { ...spec.body, L, W, H },
  };
  return { model, spec: syncedSpec };
}

interface CockpitCfg {
  dashZ: number;
  dashY: number;
  steerX: number;
  steerY: number;
  steerZ: number;
  eye: [number, number, number];
  cabW: number;
  floorY: number;
  accent: string;
  style: "hyper" | "sport" | "classic";
}

function buildCockpitInterior(root: THREE.Group, model: CarModel, cfg: CockpitCfg, custom?: Custom) {
  const grp = new THREE.Group();
  grp.name = "cockpit_interior";
  const intHex = custom?.interior || "#2d303a";
  const leather = new THREE.MeshStandardMaterial({ color: intHex, roughness: 0.56, metalness: 0.08 });
  const dashMat = new THREE.MeshStandardMaterial({ color: cfg.style === "classic" ? "#2e2a26" : "#1d2027", roughness: 0.66, metalness: 0.10 });
  const bulkheadMat = new THREE.MeshStandardMaterial({ color: "#12141a", roughness: 0.88, metalness: 0.05, side: THREE.DoubleSide });
  const cTex = typeof document !== "undefined" ? carbonTex() : null;
  const trimMat = cfg.style === "classic"
    ? new THREE.MeshStandardMaterial({ color: "#8c6239", roughness: 0.38, metalness: 0.12 })
    : new THREE.MeshStandardMaterial({ color: "#b8bec8", map: cTex, roughness: 0.24, metalness: 0.36 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: "#c9d0da", roughness: 0.18, metalness: 0.88 });
  const accentCol = custom?.interior && custom.interior !== "#1b1b1f" ? custom.interior : cfg.accent;
  const accentMat = new THREE.MeshStandardMaterial({ color: accentCol, roughness: 0.38, metalness: 0.25 });

  const addBox = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, rx = 0, ry = 0, rz = 0, parent: THREE.Object3D = grp) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  const wIn = cfg.cabW;
  const fwW = wIn * 1.24;
  const fwH = Math.max(0.40, cfg.dashY - cfg.floorY + 0.16);
  // Painel corta-fogo alto, caixas de roda internas e assoalho selado (zero fresta para o para-choque ou solo)
  addBox(fwW, fwH, 0.08, 0, cfg.floorY + fwH * 0.5, cfg.dashZ - 0.19, bulkheadMat);
  addBox(wIn * 1.16, 0.08, 0.34, 0, cfg.dashY + 0.055, cfg.dashZ - 0.09, dashMat, -0.05);
  addBox(wIn * 1.04, 0.03, 1.04, 0, cfg.floorY, cfg.dashZ + 0.34, bulkheadMat);
  // Painel traseiro atrás dos bancos
  addBox(wIn * 0.96, 0.46, 0.05, 0, cfg.floorY + 0.36, cfg.steerZ + 0.82, bulkheadMat);
  // Paredes internas laterais das caixas de roda dianteiras + revestimento interno das portas
  for (const s of [-1, 1]) {
    addBox(0.06, fwH, 0.75, s * wIn * 0.56, cfg.floorY + fwH * 0.48, cfg.dashZ + 0.12, bulkheadMat);
    addBox(0.05, 0.38, 0.90, s * wIn * 0.50, cfg.floorY + 0.28, cfg.dashZ + 0.44, leather);
    addBox(0.03, 0.055, 0.74, s * wIn * 0.48, cfg.floorY + 0.45, cfg.dashZ + 0.42, trimMat);
  }

  // Painel principal em dois níveis + friso decorativo + saídas de ar
  addBox(wIn * 1.02, 0.15, 0.32, 0, cfg.dashY + 0.02, cfg.dashZ, dashMat, -0.08);
  addBox(wIn * 0.98, 0.14, 0.22, 0, cfg.dashY - 0.09, cfg.dashZ + 0.03, leather);
  addBox(wIn * 0.94, 0.024, 0.03, 0, cfg.dashY - 0.015, cfg.dashZ + 0.155, trimMat);
  for (const vx of [-wIn * 0.38, -0.06, 0.06, wIn * 0.38]) {
    addBox(0.075, 0.042, 0.022, vx, cfg.dashY + 0.01, cfg.dashZ + 0.15, chromeMat);
  }

  // Cobertura (binnacle) arredondada sobre os mostradores
  const binX = cfg.steerX;
  const binZ = cfg.dashZ + 0.12;
  addBox(0.29, 0.025, 0.14, binX, cfg.dashY + 0.11, binZ, dashMat, -0.06);
  addBox(0.025, 0.11, 0.13, binX - 0.14, cfg.dashY + 0.055, binZ, dashMat);
  addBox(0.025, 0.11, 0.13, binX + 0.14, cfg.dashY + 0.055, binZ, dashMat);

  // Painel de instrumentos vivo atualizado por drawCluster(model, speed, rpm, gear...)
  if (typeof document !== "undefined") {
    const cv = document.createElement("canvas");
    cv.width = 256; cv.height = 128;
    const ctx = cv.getContext("2d")!;
    const cTexLive = new THREE.CanvasTexture(cv);
    cTexLive.colorSpace = THREE.SRGBColorSpace;
    model.cluster = { ctx, tex: cTexLive };
    drawCluster(model, 0, 0.10, "N", "km/h", 1);
    const scr = new THREE.Mesh(
      new THREE.PlaneGeometry(0.21, 0.092),
      new THREE.MeshBasicMaterial({ map: cTexLive, toneMapped: false })
    );
    scr.position.set(binX, cfg.dashY + 0.056, cfg.dashZ + 0.16);
    scr.rotation.x = -0.18;
    grp.add(scr);
  }

  // Console central + multimídia / tela + alavanca de câmbio esportiva
  addBox(0.24, 0.19, 0.88, 0, cfg.floorY + 0.10, cfg.dashZ + 0.44, leather);
  addBox(0.18, 0.02, 0.78, 0, cfg.floorY + 0.20, cfg.dashZ + 0.46, trimMat);
  addBox(0.22, 0.26, 0.16, 0, cfg.dashY - 0.12, cfg.dashZ + 0.18, dashMat, -0.35);
  if (cfg.style !== "classic") {
    const navScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(0.15, 0.10),
      new THREE.MeshBasicMaterial({ color: cfg.style === "hyper" ? "#0d2538" : "#182436", toneMapped: false })
    );
    navScreen.position.set(0, cfg.dashY - 0.06, cfg.dashZ + 0.24);
    navScreen.rotation.x = -0.35;
    grp.add(navScreen);
  }
  const shiftStick = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.014, 0.12, 10), chromeMat);
  shiftStick.position.set(0, cfg.floorY + 0.26, cfg.steerZ + 0.06);
  shiftStick.rotation.x = -0.14;
  grp.add(shiftStick);
  const shiftKnob = new THREE.Mesh(new THREE.SphereGeometry(0.023, 12, 10), accentMat);
  shiftKnob.position.set(0, cfg.floorY + 0.32, cfg.steerZ + 0.05);
  grp.add(shiftKnob);

  // Coluna e volante 3D animado (monte estacionário inclinado + aro giratório no eixo Z local)
  const colMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.036, 0.22, 12), dashMat);
  colMesh.rotation.x = Math.PI / 2 - 0.34;
  colMesh.position.set(cfg.steerX, cfg.steerY - 0.03, cfg.steerZ - 0.10);
  grp.add(colMesh);

  const steerMount = new THREE.Group();
  steerMount.position.set(cfg.steerX, cfg.steerY, cfg.steerZ);
  steerMount.rotation.x = -0.34;
  grp.add(steerMount);

  const steerWheel = new THREE.Group();
  steerMount.add(steerWheel);
  const wRad = cfg.style === "classic" ? 0.175 : 0.155;
  const tubeR = cfg.style === "classic" ? 0.014 : 0.019;
  const rimMesh = new THREE.Mesh(new THREE.TorusGeometry(wRad, tubeR, 12, 32), dashMat);
  steerWheel.add(rimMesh);
  // Marcação 12h no topo do aro
  const topStripe = new THREE.Mesh(new THREE.TorusGeometry(wRad, tubeR * 1.06, 8, 8, 0.24), accentMat);
  topStripe.rotation.z = Math.PI * 0.5 - 0.12;
  steerWheel.add(topStripe);
  // Raios e cubo central
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.048, 0.036, 16), dashMat);
  hub.rotation.x = Math.PI / 2;
  steerWheel.add(hub);
  const badgeRing = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.040, 14), chromeMat);
  badgeRing.rotation.x = Math.PI / 2;
  steerWheel.add(badgeRing);
  for (const ang of [Math.PI, 0, -Math.PI / 2]) {
    const spLen = wRad * 0.88;
    const sp = new THREE.Mesh(new THREE.BoxGeometry(spLen, 0.024, 0.014), cfg.style === "classic" ? chromeMat : trimMat);
    sp.position.set(Math.cos(ang) * spLen * 0.5, Math.sin(ang) * spLen * 0.5, -0.004);
    sp.rotation.z = ang;
    steerWheel.add(sp);
  }
  if (cfg.style !== "classic") {
    for (const s of [-1, 1]) {
      const pad = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.072, 0.008), chromeMat);
      pad.position.set(s * 0.095, 0.015, -0.024);
      pad.rotation.z = s * 0.12;
      steerWheel.add(pad);
    }
  }
  model.steerWheel = steerWheel;
  model.steerAxis.set(0, 0, 1);

  // Bancos concha / esportivos (motorista e passageiro, posicionados atrás do volante e longe da câmera eye)
  const seatZ = Math.max(cfg.eye[2] + 0.18, cfg.steerZ + 0.50);
  for (const sx of [cfg.steerX, -cfg.steerX]) {
    addBox(0.42, 0.08, 0.44, sx, cfg.floorY + 0.07, seatZ - 0.18, leather);
    addBox(0.42, 0.52, 0.09, sx, cfg.floorY + 0.34, seatZ + 0.05, leather, -0.22);
    for (const bs of [-1, 1]) {
      addBox(0.07, 0.42, 0.13, sx + bs * 0.19, cfg.floorY + 0.31, seatZ + 0.01, accentMat, -0.22);
    }
    addBox(0.22, 0.17, 0.08, sx, cfg.floorY + 0.65, seatZ + 0.11, leather, -0.14);
  }

  root.add(grp);
  model.interiorObjs.push(grp);
}

// ---------------------------------------------------------------- Importação externa pelo usuário (GLB/FBX/OBJ)
async function parseFiles(files: { name: string; buf: ArrayBuffer }[]): Promise<THREE.Object3D> {
  const urls: Record<string, string> = {};
  for (const f of files) urls[f.name.toLowerCase()] = URL.createObjectURL(new Blob([f.buf]));
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((u) => { const b = decodeURIComponent(u.split(/[\\/]/).pop() || "").split("?")[0].toLowerCase(); return urls[b] || u; });
  const main = files.find((f) => /\.(glb|gltf)$/i.test(f.name)) || files.find((f) => /\.fbx$/i.test(f.name)) || files.find((f) => /\.obj$/i.test(f.name));
  if (!main) throw new Error("Formato não suportado");
  const ext = main.name.split(".").pop()!.toLowerCase();
  let obj: THREE.Object3D;
  if (ext === "glb" || ext === "gltf") {
    const loader = new GLTFLoader(manager);
    const data: ArrayBuffer | string = ext === "glb" ? main.buf : new TextDecoder().decode(main.buf);
    const gltf: any = await new Promise((res, rej) => loader.parse(data, "", res, rej));
    obj = gltf.scene;
  } else if (ext === "fbx") {
    obj = new FBXLoader(manager).parse(main.buf, "");
  } else {
    const ol = new OBJLoader(manager);
    const mtl = files.find((f) => /\.mtl$/i.test(f.name));
    if (mtl) { const mats = new MTLLoader(manager).parse(new TextDecoder().decode(mtl.buf), ""); mats.preload(); ol.setMaterials(mats); }
    obj = ol.parse(new TextDecoder().decode(main.buf));
  }
  return obj;
}

export interface Loaded { model: CarModel; spec: CarSpec }

function analyze(obj: THREE.Object3D, meta: ImportedMeta, custom: Custom | undefined): Loaded {
  const notes: string[] = [];
  const root = new THREE.Group();
  const fit = new THREE.Group(), orient = new THREE.Group(), scaler = new THREE.Group();
  root.add(fit); fit.add(orient); orient.add(scaler); scaler.add(obj);
  const box = new THREE.Box3();
  const upd = () => { root.updateMatrixWorld(true); box.setFromObject(root); };
  upd();
  let size = box.getSize(new THREE.Vector3());
  if (size.x > size.z * 1.12) { scaler.rotation.y = Math.PI / 2; upd(); size = box.getSize(new THREE.Vector3()); notes.push("Carro girado para alinhar eixo longitudinal."); }
  let sc = meta.manual.scale ?? 1;
  if (!meta.manual.scale) { const L = size.z; if (L < 2.5 || L > 8) { sc = 4.5 / L; notes.push(`Escala automática ×${sc.toFixed(3)}`); } }
  scaler.scale.setScalar(sc);
  orient.rotation.y = Math.PI; upd();
  const recenter = () => { upd(); const c = box.getCenter(new THREE.Vector3()); fit.position.set(-c.x + fit.position.x, -box.min.y + fit.position.y, -c.z + fit.position.z); upd(); };
  recenter();

  const meshes: THREE.Mesh[] = [];
  obj.traverse((o: any) => { if (o.isMesh) meshes.push(o); });
  const info = meshes.map((m) => {
    const mats = Array.isArray(m.material) ? m.material : [m.material];
    const cls = classify(m, mats[0]);
    return { m, cls, box: new THREE.Box3().setFromObject(m) };
  });
  const heads = info.filter((i) => i.cls === "head"), tails = info.filter((i) => i.cls === "tail");
  if (heads.length && tails.length) {
    const hz = heads.reduce((s, i) => s + i.box.getCenter(new THREE.Vector3()).z, 0) / heads.length;
    const tz = tails.reduce((s, i) => s + i.box.getCenter(new THREE.Vector3()).z, 0) / tails.length;
    if (hz > tz) { orient.rotation.y += Math.PI; recenter(); notes.push("Frente do carro invertida automaticamente (faróis)."); }
  }
  if (meta.flip) { orient.rotation.y += Math.PI; recenter(); }
  upd();
  size = box.getSize(new THREE.Vector3());
  const H = size.y, W = size.x, L = size.z;
  info.forEach((i) => i.box.setFromObject(i.m));

  const parts: Record<string, number> = {};
  const headMats: THREE.MeshStandardMaterial[] = [], tailMats: THREE.MeshStandardMaterial[] = [], paintMats: THREE.Material[] = [], glassMats: THREE.Material[] = [];
  const instCache = new Map<string, THREE.Material>();
  const hasCustom = !!custom;
  const paintShared = hasCustom ? makePaint(custom!) : null;
  if (paintShared) paintMats.push(paintShared);
  for (const i of info) {
    parts[i.cls] = (parts[i.cls] || 0) + 1;
    const apply = (mat: THREE.Material) => {
      let cls = i.cls;
      if (cls === "other" && (mat as any).color && i.box.getSize(new THREE.Vector3()).length() > L * 0.4) cls = "body";
      if (cls === "body" && paintShared) return paintShared;
      const u = upgrade(mat, cls, instCache);
      if (cls === "head" && !headMats.includes(u as any)) headMats.push(u as any);
      if (cls === "tail" && !tailMats.includes(u as any)) tailMats.push(u as any);
      if (cls === "body" && !paintMats.includes(u)) paintMats.push(u);
      if (cls === "glass" && !glassMats.includes(u)) glassMats.push(u);
      if ((cls === "rim" || cls === "wheel") && hasCustom) (u as any).color?.set(custom!.wheelColor);
      return u;
    };
    i.m.material = Array.isArray(i.m.material) ? i.m.material.map(apply) : apply(i.m.material);
    i.m.castShadow = i.cls !== "glass"; i.m.receiveShadow = i.cls !== "glass";
    if (i.cls === "glass") i.m.renderOrder = 2;
  }

  const wcand = info.filter((i) => ["tire", "rim", "wheel", "brake"].includes(i.cls) && i.box.getCenter(new THREE.Vector3()).y < H * 0.5);
  const quad = (b: THREE.Box3) => { const c = b.getCenter(new THREE.Vector3()); return (c.x < 0 ? 0 : 1) + (c.z < 0 ? 0 : 2); };
  let groups: Record<number, typeof wcand> = { 0: [], 1: [], 2: [], 3: [] };
  wcand.forEach((i) => { const s = i.box.getSize(new THREE.Vector3()); if (Math.abs(i.box.getCenter(new THREE.Vector3()).x) > W * 0.2 && s.y < H * 0.8 && Math.max(s.y, s.z) < 1.1) groups[quad(i.box)].push(i); });
  if (Object.values(groups).some((g) => g.length === 0)) {
    groups = { 0: [], 1: [], 2: [], 3: [] };
    info.forEach((i) => {
      const s = i.box.getSize(new THREE.Vector3()), c = i.box.getCenter(new THREE.Vector3());
      if (i.cls === "glass" || i.cls === "body") return;
      if (Math.abs(s.y - s.z) < Math.max(s.y, s.z) * 0.25 && s.x < s.y * 0.85 && s.y > 0.4 && s.y < 1.0 && c.y < 0.65 && Math.abs(c.x) > W * 0.28 && Math.abs(c.z) > L * 0.12) groups[quad(i.box)].push(i);
    });
    if (Object.values(groups).every((g) => g.length)) notes.push("Rodas detectadas por geometria.");
  }
  const model = emptyModel(root);
  const ok = Object.values(groups).every((g) => g.length > 0);
  let wheelR = meta.manual.wheelRadius || 0.34;
  if (ok) {
    const ws: any[] = [];
    for (const q of [0, 1, 2, 3]) {
      const g = groups[q]; const ub = new THREE.Box3(); g.forEach((i) => ub.union(i.box));
      const tires = g.filter((i) => i.cls === "tire"); const tb = new THREE.Box3(); (tires.length ? tires : g).forEach((i) => tb.union(i.box));
      const c = ub.getCenter(new THREE.Vector3()); const s = tb.getSize(new THREE.Vector3());
      ws.push({ q, g, c, r: Math.max(s.y, s.z) / 2, w: s.x });
    }
    const avgR = ws.reduce((s, w) => s + w.r, 0) / 4; wheelR = meta.manual.wheelRadius || avgR;
    for (const w of ws) {
      const steer = new THREE.Group(), spin = new THREE.Group();
      const centre = new THREE.Vector3(w.c.x, Math.max(w.c.y, w.r), w.c.z);
      steer.position.copy(centre); root.add(steer); steer.add(spin); root.updateMatrixWorld(true);
      for (const i of w.g) { if (i.cls === "tire") ensureTireUVs(i.m); (/caliper/.test(chainName(i.m)) ? steer : spin).attach(i.m); }
      model.wheels.push({ pos: new THREE.Vector3(centre.x, centre.y, centre.z), steer, spin, r: w.r, front: w.q < 2, left: w.q % 2 === 0, w: w.w });
    }
    model.wheels.forEach((w) => { w.front = w.pos.z < 0; w.left = w.pos.x < 0; });
  } else {
    notes.push("Rodas não separáveis na malha — usando rodas virtuais.");
    const wb = L * 0.6, tr = W * 0.82;
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const steer = new THREE.Group(), spin = new THREE.Group(); steer.add(spin);
      const pos = new THREE.Vector3(sx * tr / 2, wheelR, sz * wb / 2); steer.position.copy(pos); root.add(steer);
      model.wheels.push({ pos, steer, spin, r: wheelR, front: sz < 0, left: sx < 0, w: 0.25 });
    }
  }
  const steerM = info.filter((i) => i.cls === "steer" && !wcand.includes(i));
  let steerCenter: THREE.Vector3 | null = null;
  if (steerM.length) {
    const sb = new THREE.Box3(); steerM.forEach((i) => sb.union(i.box));
    const c = sb.getCenter(new THREE.Vector3()), s = sb.getSize(new THREE.Vector3());
    if (Math.max(s.x, s.y, s.z) < 1) {
      const pivot = new THREE.Group(); pivot.position.copy(c); root.add(pivot); root.updateMatrixWorld(true);
      steerM.forEach((i) => pivot.attach(i.m));
      model.steerWheel = pivot; model.steerAxis.set(0, 0.35, 1).normalize(); steerCenter = c;
    }
  }
  const interior = info.filter((i) => i.cls === "interior" || i.cls === "steer");
  const hasRealCab = !!steerCenter || interior.length > 0;
  if (!hasRealCab) {
    buildCockpitInterior(root, model, {
      dashZ: -L * 0.13,
      dashY: H * 0.56,
      steerX: -W * 0.18,
      steerY: H * 0.59,
      steerZ: -L * 0.07,
      eye: [-W * 0.18, H * 0.77, 0.02],
      cabW: W * 0.56,
      floorY: H * 0.18,
      accent: "#3b82f6",
      style: "sport",
    }, custom);
  }
  model.hasInterior = true;
  if (steerCenter) model.eye.set(steerCenter.x, steerCenter.y + 0.2, steerCenter.z + 0.44);
  else if (interior.length) {
    const ib = new THREE.Box3(); interior.forEach((i) => ib.union(i.box));
    model.eye.set(-W * 0.2, Math.min(H * 0.82, ib.max.y + 0.1), ib.getCenter(new THREE.Vector3()).z + L * 0.02);
    notes.push("Posição do motorista estimada pelo interior.");
  } else { model.eye.set(-W * 0.18, H * 0.77, 0.02); notes.push("Interior 3D acoplado automaticamente."); }
  if (meta.manual.eyeY) model.eye.y = meta.manual.eyeY;
  model.hoodCam = false;
  const ray = new THREE.Raycaster(new THREE.Vector3(0, H + 1, -L * 0.28), new THREE.Vector3(0, -1, 0));
  const hits = ray.intersectObject(obj, true);
  model.hood.set(0, (hits.length ? hits[0].point.y : H * 0.7) + 0.22, -L * 0.2);
  const mid = (arr: typeof info, z: number) => arr.length ? arr.map((i) => i.box.getCenter(new THREE.Vector3())) : [new THREE.Vector3(-W * 0.3, H * 0.5, z), new THREE.Vector3(W * 0.3, H * 0.5, z)];
  model.headPos = mid(heads, -L / 2 + 0.1).slice(0, 4); model.tailPos = mid(tails, L / 2 - 0.1).slice(0, 4);
  model.headMats = headMats; model.tailMats = tailMats; model.paintMats = paintMats; model.glassMats = glassMats;
  model.exhaust = [new THREE.Vector3(-0.35, 0.3, L / 2), new THREE.Vector3(0.35, 0.3, L / 2)];
  const g = info.filter((i) => i.cls === "glass");
  const front = model.wheels.filter((w) => w.front), rear = model.wheels.filter((w) => !w.front);
  const zf = front.reduce((s, w) => s + w.pos.z, 0) / Math.max(1, front.length), zr = rear.reduce((s, w) => s + w.pos.z, 0) / Math.max(1, rear.length);
  model.wheelbase = Math.max(1.8, zr - zf);
  model.track = Math.max(1.2, Math.abs(model.wheels[0].pos.x) * 2);
  model.wheelR = wheelR; model.length = L; model.width = W; model.height = H;
  createUnderCarShadow(root, model, W, L, 0);
  meta.report = { parts, wheels: ok ? 4 : 0, hasInterior: model.hasInterior, hasSteering: !!model.steerWheel, glass: g.length, lights: heads.length + tails.length, notes };
  const vol = L * W * H;
  const mass = meta.mass || Math.round(THREE.MathUtils.clamp(vol * 120, 900, 2400));
  const hp = meta.hp || 320;
  const body: BodyParams = { L, W, H, clr: 0.14, noseH: 0.6, beltH: H * 0.6, tailH: H * 0.6, hoodEnd: 0.3, roofStart: 0.45, roofEnd: 0.7, glassEnd: 0.85, roofH: H, headlight: "slit", tail: "bar" };
  const spec = finishSpec({ id: meta.id, name: meta.name, maker: meta.maker, cat: meta.cat, hp, mass, drive: meta.drive, rpmP: hp > 500 ? 7500 : 6200, red: hp > 500 ? 8500 : 7000, sound: hp > 700 ? "v12" : hp > 450 ? "v8" : hp > 250 ? "v6" : "i4", turbo: hp < 600 && hp > 250, cd: 0.33, area: W * H * 0.82, down: hp > 600 ? 0.8 : 0.2, wb: model.wheelbase, track: model.track, wr: wheelR, ww: 0.26, cg: H * 0.38, fr: 0.5, color: "#888888", body, pop: hp > 350 });
  spec.imported = true;
  return { model, spec };
}

export async function loadCar(id: string, custom?: Custom, opts?: { skipPanels?: boolean }): Promise<Loaded> {
  const st = getState();
  const cat = CATALOG.find((c) => c.id === id);
  const cust = custom ?? st.customs[id];
  if (cat) {
    const src = await loadGlbScene(cat.glb || `/cars/${cat.id}.glb`);
    return buildCatalogCarModel(cat, src, cust, !!opts?.skipPanels);
  }
  const meta = st.imported.find((m) => m.id === id);
  if (!meta) {
    const c0 = CATALOG[0];
    const src = await loadGlbScene(c0.glb || `/cars/${c0.id}.glb`);
    return buildCatalogCarModel(c0, src, custom ?? st.customs[c0.id], !!opts?.skipPanels);
  }
  const files = await idbGet("car:" + id);
  const obj = await parseFiles(files);
  return analyze(obj, meta, cust);
}

export async function importCar(fileList: File[]): Promise<ImportedMeta> {
  const files = await Promise.all(fileList.map(async (f) => ({ name: f.name, buf: await f.arrayBuffer() })));
  const main = files.find((f) => /\.(glb|gltf)$/i.test(f.name)) || files.find((f) => /\.(fbx|obj)$/i.test(f.name));
  if (!main) throw new Error("Selecione um arquivo .glb, .gltf, .fbx ou .obj");
  const id = "imp_" + Date.now().toString(36);
  const base = main.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
  const meta: ImportedMeta = { id, name: base.slice(0, 28), maker: "Importado", files: files.map((f) => f.name), ext: main.name.split(".").pop()!.toLowerCase(), flip: false, mass: 0, hp: 0, drive: "RWD", cat: "Carros importados", report: { parts: {}, wheels: 0, hasInterior: false, hasSteering: false, glass: 0, lights: 0, notes: [] }, manual: {} };
  const obj = await parseFiles(files);
  const r = analyze(obj, meta, undefined);
  meta.mass = r.spec.mass; meta.hp = r.spec.hp;
  await idbPut("car:" + id, files);
  setState((s) => ({ imported: [...s.imported, meta], selectedCar: id }));
  return meta;
}

export function updateImported(id: string, p: Partial<ImportedMeta>) {
  setState((s) => ({ imported: s.imported.map((m) => (m.id === id ? { ...m, ...p, manual: { ...m.manual, ...(p.manual || {}) } } : m)) }));
}
void defaultCustom;
