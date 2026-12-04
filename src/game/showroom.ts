import * as THREE from "three";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import { CarModel, emptyModel } from "./cars";
import { loadCar, releaseUnusedGlbs } from "./importer";
import { stepPanels } from "./damage";
import { patchCarWet } from "./shaders";
import { Custom, getState } from "./store";
import { clamp, damp, lerp } from "./noise";

export type ShowMode = "menu" | "garage" | "custom" | "lobby";
export type ShowView = "orbit" | "front" | "rear" | "side" | "interior" | "top" | "wheel";
export interface ShowCar { id: string; custom?: Custom; team?: number; label?: string }

// ---------------------------------------------------------------- piloto 3D
function buildPilot() {
  const root = new THREE.Group();
  const suit = new THREE.MeshStandardMaterial({ color: "#c2171f", roughness: 0.55, metalness: 0.05 });
  const white = new THREE.MeshStandardMaterial({ color: "#f1f1f1", roughness: 0.6 });
  const black = new THREE.MeshStandardMaterial({ color: "#121214", roughness: 0.6 });
  const glove = new THREE.MeshStandardMaterial({ color: "#1b1b1f", roughness: 0.5 });
  const skin = new THREE.MeshStandardMaterial({ color: "#c58c6a", roughness: 0.7 });
  const helmet = new THREE.MeshPhysicalMaterial({ color: "#f5f5f5", roughness: 0.2, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.05 });
  const visor = new THREE.MeshPhysicalMaterial({ color: "#10161d", roughness: 0.05, metalness: 0.9, clearcoat: 1 });
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, p: [number, number, number], parent: THREE.Object3D) => { const o = new THREE.Mesh(g, m); o.position.set(...p); o.castShadow = true; parent.add(o); return o; };
  const cap = (r: number, l: number) => new THREE.CapsuleGeometry(r, l, 6, 12);
  // pernas
  const hips = new THREE.Group(); hips.position.y = 0.95; root.add(hips);
  const legs: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const thigh = new THREE.Group(); thigh.position.set(s * 0.1, 0, 0); hips.add(thigh); mesh(cap(0.085, 0.36), suit, [0, -0.22, 0], thigh);
    const knee = new THREE.Group(); knee.position.y = -0.45; thigh.add(knee); mesh(cap(0.07, 0.34), suit, [0, -0.2, 0], knee);
    mesh(new THREE.BoxGeometry(0.11, 0.1, 0.27), black, [0, -0.43, 0.05], knee); legs.push(thigh);
  }
  mesh(cap(0.16, 0.12), suit, [0, 0.05, 0], hips);
  // tronco
  const torso = new THREE.Group(); torso.position.y = 0.12; hips.add(torso);
  mesh(new THREE.CapsuleGeometry(0.17, 0.3, 8, 16), suit, [0, 0.27, 0], torso).scale.set(1.1, 1, 0.75);
  mesh(new THREE.BoxGeometry(0.34, 0.06, 0.02), white, [0, 0.38, 0.13], torso); mesh(new THREE.BoxGeometry(0.34, 0.04, 0.02), black, [0, 0.3, 0.13], torso);
  mesh(new THREE.BoxGeometry(0.1, 0.07, 0.01), white, [0.09, 0.2, 0.135], torso);
  // pescoço e cabeça
  const neck = new THREE.Group(); neck.position.y = 0.58; torso.add(neck); mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.1, 12), skin, [0, 0.02, 0], neck);
  const head = new THREE.Group(); head.position.y = 0.14; neck.add(head);
  mesh(new THREE.SphereGeometry(0.135, 28, 20), helmet, [0, 0.07, 0], head).scale.set(1, 1.08, 1.12);
  mesh(new THREE.SphereGeometry(0.12, 24, 12, 0, Math.PI, 0.9, 0.7), visor, [0, 0.07, 0.035], head).rotation.y = Math.PI * 0.5 + Math.PI * 0.5;
  const stripe = mesh(new THREE.BoxGeometry(0.03, 0.01, 0.26), suit, [0, 0.2, 0], head); stripe.rotation.x = 0.0;
  // braços
  const arms: { sh: THREE.Group; el: THREE.Group; wr: THREE.Group }[] = [];
  for (const s of [-1, 1]) {
    const sh = new THREE.Group(); sh.position.set(s * 0.22, 0.5, 0); torso.add(sh); mesh(new THREE.SphereGeometry(0.075, 12, 10), suit, [0, 0, 0], sh); mesh(cap(0.058, 0.22), suit, [0, -0.17, 0], sh);
    const el = new THREE.Group(); el.position.y = -0.33; sh.add(el); mesh(cap(0.05, 0.2), suit, [0, -0.15, 0], el);
    const wr = new THREE.Group(); wr.position.y = -0.3; el.add(wr); mesh(new THREE.BoxGeometry(0.09, 0.1, 0.06), glove, [0, -0.05, 0], wr); mesh(new THREE.BoxGeometry(0.075, 0.07, 0.05), glove, [0, -0.12, 0.005], wr);
    mesh(new THREE.BoxGeometry(0.11, 0.025, 0.07), white, [0, 0.0, 0], wr);
    arms.push({ sh, el, wr });
  }
  root.traverse((o: any) => { if (o.isMesh) o.castShadow = true; });
  const clock = { t: 0 };
  const update = (dt: number, lookAt: THREE.Vector3) => {
    clock.t += dt; const t = clock.t;
    const cyc = (t % 14) / 14; // ciclo de gestos
    const glove1 = smooth(cyc, 0.12, 0.2) * (1 - smooth(cyc, 0.42, 0.5));
    const look = smooth(cyc, 0.55, 0.62) * (1 - smooth(cyc, 0.9, 0.97));
    const breathe = Math.sin(t * 1.6) * 0.012;
    torso.rotation.x = breathe * 2; torso.position.y = 0.12 + breathe * 0.4;
    // olhar para o carro
    const wp = new THREE.Vector3(); head.getWorldPosition(wp); const loc = root.worldToLocal(lookAt.clone()); const dx = loc.x, dz = loc.z; const targetYaw = clamp(Math.atan2(dx, dz), -1.1, 1.1);
    head.rotation.y = damp(head.rotation.y, targetYaw * 0.9 + Math.sin(t * 0.5) * 0.04, 3, dt); head.rotation.x = damp(head.rotation.x, 0.05 + glove1 * 0.38 + Math.sin(t * 0.7) * 0.02, 3, dt);
    torso.rotation.y = damp(torso.rotation.y, targetYaw * 0.25, 2, dt);
    // braço direito: ajusta a luva
    const R = arms[1], L = arms[0];
    R.sh.rotation.set(lerp(Math.sin(t * 0.9) * 0.04, -0.75, glove1), 0, lerp(-0.1, -0.2, glove1) + look * -0.35); R.el.rotation.x = lerp(-0.18, -1.75, glove1) + look * -0.6; R.wr.rotation.z = glove1 * Math.sin(t * 7) * 0.25; R.wr.rotation.x = glove1 * 0.2;
    L.sh.rotation.set(lerp(Math.sin(t * 0.9 + 1) * 0.04, -0.62, glove1) + look * -0.9, 0, lerp(0.1, 0.25, glove1) + look * 0.5); L.el.rotation.x = lerp(-0.18, -1.55, glove1) + look * -0.9; L.wr.rotation.x = glove1 * Math.sin(t * 7 + 1) * 0.3;
    legs.forEach((l, i) => { l.rotation.x = Math.sin(t * 0.6 + i * 3) * 0.01; });
  };
  return { root, update };
}
const smooth = (x: number, a: number, b: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------- showroom
interface Slot { id: string; custom?: Custom; model: CarModel | null; group: THREE.Group; ring: THREE.Mesh; mirror?: THREE.Object3D; loading: boolean; key: string; team?: number; label?: string }

export class Showroom {
  renderer: THREE.WebGLRenderer; scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(36, 1.7, 0.1, 200); canvas: HTMLCanvasElement; raf = 0; last = 0; t = 0;
  mode: ShowMode = "menu"; view: ShowView = "orbit"; slots: Slot[] = []; focus = 0; yaw = 0.7; yawT = 0.7; pitch = 0.12; zoom = 1; drag = false; lastX = 0; lastY = 0; pilot = buildPilot(); doorsOpen = 0; doorsWant = false; interiorLook = { yaw: 0, pitch: 0 };
  camPos = new THREE.Vector3(0.5, 1.25, 8.5); camLook = new THREE.Vector3(0.8, 0.7, 0); camInit = false; spot!: THREE.SpotLight; rim1!: THREE.PointLight; rim2!: THREE.PointLight; sunSpill!: THREE.SpotLight; cabinLight!: THREE.PointLight; floor!: Reflector; auto = true; idle = 0; disposed = false; pointers = new Map<number, { x: number; y: number }>(); pinch = 0; wheelSpin = 0; onStats?: (m: CarModel | null) => void; private token = 0; private stripMats: THREE.MeshBasicMaterial[] = []; private crimsonMats: THREE.MeshBasicMaterial[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" }); this.renderer = r;
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2)); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 0.94;
    this.buildStudioEnv(r);
    this.scene.background = new THREE.Color("#06070a"); this.scene.fog = new THREE.Fog("#06070a", 24, 65);
    this.buildRoom(); this.scene.add(this.pilot.root); this.bind(); this.resize();
    this.last = performance.now(); this.raf = requestAnimationFrame(this.loop);
  }

  private buildStudioEnv(r: THREE.WebGLRenderer) {
    const es = new THREE.Scene();
    es.background = new THREE.Color("#020305");
    const box = new THREE.Mesh(new THREE.BoxGeometry(36, 16, 36), new THREE.MeshBasicMaterial({ color: "#030407", side: THREE.BackSide }));
    es.add(box);
    // Softboxes largos e nítidos no teto do estúdio p/ reflexo espelhado líquido na lataria e vidro
    for (const [x, w, col] of [[-4.8, 1.45, [5.4, 5.2, 4.9]], [0, 1.85, [6.2, 6.0, 5.8]], [4.8, 1.45, [5.4, 5.2, 4.9]]] as [number, number, number[]][]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color(col[0], col[1], col[2]), side: THREE.DoubleSide }));
      m.rotation.x = Math.PI / 2; m.position.set(x, 6.6, 0); es.add(m);
    }
    // Faixas horizontais finas de linha do horizonte (cria o recorte fotográfico automotivo nas laterais e capô)
    const rimFront = new THREE.Mesh(new THREE.PlaneGeometry(30, 0.34), new THREE.MeshBasicMaterial({ color: new THREE.Color(4.2, 4.3, 4.6), side: THREE.DoubleSide }));
    rimFront.position.set(0, 1.75, 17.5); es.add(rimFront);
    const rimBack = new THREE.Mesh(new THREE.PlaneGeometry(30, 0.32), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.8, 3.2, 2.6), side: THREE.DoubleSide }));
    rimBack.position.set(0, 1.85, -17.5); es.add(rimBack);
    const rimLeft = new THREE.Mesh(new THREE.PlaneGeometry(26, 0.30), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 3.1, 4.2), side: THREE.DoubleSide }));
    rimLeft.rotation.y = Math.PI / 2; rimLeft.position.set(-17.5, 1.72, 0); es.add(rimLeft);
    const rimRight = new THREE.Mesh(new THREE.PlaneGeometry(26, 0.30), new THREE.MeshBasicMaterial({ color: new THREE.Color(3.6, 2.5, 1.7), side: THREE.DoubleSide }));
    rimRight.rotation.y = -Math.PI / 2; rimRight.position.set(17.5, 1.72, 0); es.add(rimRight);
    // Acento vertical quente/carmesim sutil apenas nas colunas
    const warmEdge = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 6.5), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.05, 0.45), side: THREE.DoubleSide }));
    warmEdge.position.set(8.2, 3.2, -17.4); es.add(warmEdge);
    const crimsonStrip = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 6.8), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.1, 0.16, 0.20), side: THREE.DoubleSide }));
    crimsonStrip.position.set(-5.2, 3.4, -17.4); es.add(crimsonStrip);
    const pm = new THREE.PMREMGenerator(r);
    this.scene.environment = pm.fromScene(es, 0.0).texture;
    pm.dispose();
    this.scene.environmentIntensity = 1.45;
  }

  private makeConcreteTex(dark = false) {
    const cv = document.createElement("canvas"); cv.width = cv.height = 512; const c = cv.getContext("2d")!;
    c.fillStyle = dark ? "#0e1015" : "#161920"; c.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 14000; i++) {
      const v = (dark ? 10 : 18) + Math.random() * 20;
      c.fillStyle = `rgba(${v},${v + 1},${v + 3},${0.22 + Math.random() * 0.25})`;
      c.fillRect(Math.random() * 512, Math.random() * 512, 1 + Math.random() * 3, 1 + Math.random() * 3);
    }
    c.strokeStyle = "rgba(255,255,255,0.035)"; c.lineWidth = 2;
    for (let i = 0; i <= 512; i += 128) {
      c.beginPath(); c.moveTo(i, 0); c.lineTo(i, 512); c.stroke();
      c.beginPath(); c.moveTo(0, i); c.lineTo(512, i); c.stroke();
    }
    const tx = new THREE.CanvasTexture(cv); tx.wrapS = tx.wrapT = THREE.RepeatWrapping; tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 8;
    return tx;
  }

  private makeEmblemTex() {
    const cv = document.createElement("canvas"); cv.width = 256; cv.height = 256; const c = cv.getContext("2d")!;
    c.clearRect(0, 0, 256, 256);
    c.beginPath(); c.moveTo(46, 212); c.lineTo(128, 36); c.lineTo(192, 36); c.lineTo(140, 140); c.lineTo(208, 212); c.lineTo(156, 212); c.lineTo(106, 154); c.lineTo(82, 212); c.closePath();
    c.fillStyle = "#e5e9f0"; c.fill();
    c.beginPath(); c.moveTo(32, 212); c.lineTo(86, 98); c.lineTo(116, 98); c.lineTo(66, 212); c.closePath();
    c.fillStyle = "#dc2626"; c.fill();
    const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace;
    return tx;
  }

  private buildRoom() {
    const s = this.scene;
    // Piso espelhado real + concreto epóxi polido escuro (deixa o reflexo do carro e luzes nítido no piso)
    this.floor = new Reflector(new THREE.PlaneGeometry(80, 80), { color: 0xbdc6d4, textureWidth: 1024, textureHeight: 1024, clipBias: 0.003 });
    this.floor.rotation.x = -Math.PI / 2; this.floor.position.y = -0.002; s.add(this.floor);
    const ft = this.makeConcreteTex(true); ft.repeat.set(16, 16);
    const fl = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ map: ft, transparent: true, opacity: 0.48, roughness: 0.28, metalness: 0.30, depthWrite: false }));
    fl.rotation.x = -Math.PI / 2; s.add(fl);
    // Receptor dedicado de sombras suaves sobre o reflexo
    const shCatcher = new THREE.Mesh(new THREE.PlaneGeometry(60, 60), new THREE.ShadowMaterial({ opacity: 0.65 }));
    shCatcher.rotation.x = -Math.PI / 2; shCatcher.position.y = 0.0015; shCatcher.receiveShadow = true; s.add(shCatcher);

    // Arquitetura completa do estúdio/garagem (paredes concreto texturizado + vigas + colunas luminosas)
    const wallTex = this.makeConcreteTex(false); wallTex.repeat.set(6, 2);
    const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, color: "#1d2129", roughness: 0.86, metalness: 0.14 });
    const steelMat = new THREE.MeshStandardMaterial({ color: "#0f1116", roughness: 0.48, metalness: 0.72 });

    // Parede traseira contínua do estúdio arquitetônico escuro (sem prédios ao fundo!)
    const backFull = new THREE.Mesh(new THREE.BoxGeometry(36, 9.6, 0.5), wallMat); backFull.position.set(0, 4.8, -14.8); backFull.receiveShadow = true; s.add(backFull);
    // Filete de iluminação indireta âmbar/frio embutido no painel direito do estúdio
    const bayBack = new THREE.Mesh(new THREE.PlaneGeometry(12.0, 0.14), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.35, 0.72, 0.28) }));
    bayBack.position.set(7.6, 1.55, -14.50); s.add(bayBack);
    const bayTop = new THREE.Mesh(new THREE.PlaneGeometry(12.0, 0.12), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.85, 0.92, 1.15) }));
    bayTop.position.set(7.6, 6.20, -14.50); s.add(bayTop);
    // Paredes laterais e fundo fechado 360° (sem vazio em nenhum ângulo da garagem)
    for (const sx of [-1, 1]) {
      const sideW = new THREE.Mesh(new THREE.PlaneGeometry(36, 9.6), wallMat);
      sideW.position.set(sx * 17.5, 4.8, 1); sideW.rotation.y = -sx * Math.PI / 2; sideW.receiveShadow = true; s.add(sideW);
    }
    const frontWall = new THREE.Mesh(new THREE.PlaneGeometry(36, 9.6), wallMat); frontWall.position.set(0, 4.8, 18.5); frontWall.rotation.y = Math.PI; s.add(frontWall);
    const ceil = new THREE.Mesh(new THREE.PlaneGeometry(38, 36), new THREE.MeshStandardMaterial({ color: "#090b0f", roughness: 0.9 }));
    ceil.position.set(0, 9.4, 1); ceil.rotation.x = Math.PI / 2; s.add(ceil);

    // Vigas metálicas estruturais + 5 softboxes LED de estúdio no teto
    for (const z of [-10, -4.5, 1.0, 6.5]) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(34, 0.35, 0.35), steelMat);
      beam.position.set(0, 9.0, z); s.add(beam);
    }
    for (const [lx, lz, w, l] of [[-2.2, -3.5, 0.24, 14], [2.2, -3.5, 0.24, 14], [-6.5, -2.0, 0.20, 11], [6.5, -2.0, 0.20, 11], [0, -8.5, 7.5, 0.22]] as [number, number, number, number][]) {
      const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.96, 0.90), toneMapped: true });
      const housing = new THREE.Mesh(new THREE.BoxGeometry(w + 0.14, 0.08, l + 0.14), steelMat);
      housing.position.set(lx, 8.75, lz); s.add(housing);
      const diff = new THREE.Mesh(new THREE.BoxGeometry(w, 0.05, l), m);
      diff.position.set(lx, 8.69, lz); s.add(diff); this.stripMats.push(m);
    }

    // Colunas arquitetônicas com iluminação vertical carmesim (identidade esportiva do menu e estúdio)
    for (const cx of [-6.8, -3.4, -0.4, 1.35]) {
      const pil = new THREE.Mesh(new THREE.BoxGeometry(0.55, 9.2, 0.65), steelMat);
      pil.position.set(cx, 4.6, -14.4); s.add(pil);
      if (cx === -3.4 || cx === 1.35) {
        const cm = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.95, 0.10, 0.12), toneMapped: true });
        this.crimsonMats.push(cm);
        const led = new THREE.Mesh(new THREE.BoxGeometry(0.14, 7.8, 0.12), cm);
        led.position.set(cx, 3.9, -14.04); s.add(led);
      }
    }
    // Emblema metálico iluminado na parede de concreto atrás do carro
    const logo = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 1.75), new THREE.MeshBasicMaterial({ map: this.makeEmblemTex(), transparent: true, opacity: 0.92 }));
    logo.position.set(-1.55, 3.3, -14.52); s.add(logo);

    // Mobiliário real de garagem esportiva encostado ao fundo (nunca cobre o carro)
    const cabMat = new THREE.MeshStandardMaterial({ color: "#9e1418", roughness: 0.38, metalness: 0.55 });
    const cab = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.05, 0.8), cabMat); cab.position.set(-5.2, 0.53, -13.9); cab.castShadow = true; s.add(cab);
    const cabTop = new THREE.Mesh(new THREE.BoxGeometry(2.48, 0.06, 0.86), steelMat); cabTop.position.set(-5.2, 1.07, -13.9); s.add(cabTop);
    // Suporte com pneus de pista empilhados
    const tireM = new THREE.MeshStandardMaterial({ color: "#15171b", roughness: 0.88, metalness: 0.05 });
    for (let k = 0; k < 4; k++) {
      const tr = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.11, 10, 22), tireM);
      tr.position.set(-8.8 + k * 0.25, 1.9, -14.15); tr.rotation.y = Math.PI / 2; s.add(tr);
    }
    // Vaso moderno iluminado ao lado da coluna
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.22, 0.55, 14), steelMat); pot.position.set(-3.95, 0.28, -13.8); s.add(pot);
    const leafM = new THREE.MeshStandardMaterial({ color: "#1f3d28", roughness: 0.72 });
    for (let k = 0; k < 6; k++) {
      const lf = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.85, 5), leafM);
      lf.position.set(-3.95 + Math.cos(k * 1.05) * 0.14, 0.88, -13.8 + Math.sin(k * 1.05) * 0.14);
      lf.rotation.set(Math.sin(k) * 0.25, k, Math.cos(k) * 0.25); s.add(lf);
    }

    // Iluminação fotográfica automotiva contrastada (evita efeito difuso "massinha" e valoriza reflexos nítidos)
    this.spot = new THREE.SpotLight(0xfff6eb, 210, 42, 0.58, 0.72, 1.45);
    this.spot.position.set(-3.2, 8.8, 4.2); this.spot.castShadow = true;
    this.spot.shadow.mapSize.set(2048, 2048); this.spot.shadow.bias = -0.00025; this.spot.shadow.normalBias = 0.022; this.spot.shadow.radius = 3.5;
    s.add(this.spot); s.add(this.spot.target);
    this.sunSpill = new THREE.SpotLight(0xff9c52, 75, 36, 0.68, 0.85, 1.4);
    this.sunSpill.position.set(10.5, 4.2, -16.5);
    s.add(this.sunSpill); s.add(this.sunSpill.target);
    this.rim1 = new THREE.PointLight(0xd8e8ff, 22, 22, 1.5); this.rim1.position.set(6.5, 2.8, -6); s.add(this.rim1);
    this.rim2 = new THREE.PointLight(0xdc2626, 18, 16, 1.6); this.rim2.position.set(-3.2, 2.2, -11.5); s.add(this.rim2);
    this.cabinLight = new THREE.PointLight(0xebf2fa, 0, 3.6, 1.3); s.add(this.cabinLight);
    const fill = new THREE.DirectionalLight(0xcddbf0, 0.24); fill.position.set(-7, 4, 8); s.add(fill);
    s.add(new THREE.HemisphereLight(0x8fa6c8, 0x0c0e13, 0.18));
    this.pilot.root.visible = false;
  }

  private bind() {
    const c = this.canvas;
    c.addEventListener("pointerdown", (e) => { c.setPointerCapture(e.pointerId); this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); this.drag = true; this.lastX = e.clientX; this.lastY = e.clientY; this.auto = false; this.idle = 0; });
    c.addEventListener("pointermove", (e) => {
      const p = this.pointers.get(e.pointerId); if (!p) return;
      if (this.pointers.size === 2) { p.x = e.clientX; p.y = e.clientY; const [a, b] = [...this.pointers.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); if (this.pinch) this.zoom = clamp(this.zoom * (this.pinch / d), 0.45, 1.8); this.pinch = d; return; }
      const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; this.idle = 0;
      if (this.view === "interior") { this.interiorLook.yaw = clamp(this.interiorLook.yaw - dx * 0.006, -2.4, 2.4); this.interiorLook.pitch = clamp(this.interiorLook.pitch - dy * 0.004, -0.6, 0.6); }
      else { this.yawT -= dx * 0.008; this.yaw = this.yawT; this.pitch = clamp(this.pitch + dy * 0.004, 0.04, 0.48); }
    });
    const up = (e: PointerEvent) => { this.pointers.delete(e.pointerId); this.pinch = 0; if (!this.pointers.size) this.drag = false; };
    c.addEventListener("pointerup", up); c.addEventListener("pointercancel", up);
    c.addEventListener("wheel", (e) => { this.zoom = clamp(this.zoom * (1 + e.deltaY * 0.001), 0.65, 1.48); }, { passive: true });
    new ResizeObserver(() => this.resize()).observe(c);
  }
  resize() { const w = this.canvas.clientWidth || 800, h = this.canvas.clientHeight || 600; this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }

  setMode(m: ShowMode) {
    this.mode = m; this.auto = true; this.view = "orbit"; this.pilot.root.visible = false;
    this.pitch = clamp(this.pitch, 0.06, 0.42); this.zoom = clamp(this.zoom, 0.75, 1.35);
    this.sunSpill.intensity = m === "menu" ? 75 : 24;
    if (m === "menu") { this.yaw = this.yawT = 0.55; }
    if (m !== "garage" && m !== "custom") {
      this.doorsWant = false; this.doorsOpen = 0;
      for (const s of this.slots) {
        s.model?.panels?.forEach((p) => { p.open = false; p.angle = 0; p.target = 0; p.pivot.rotation.set(0, 0, 0); });
      }
    }
  }
  setView(v: ShowView) { this.view = v; this.auto = v === "orbit"; if (v === "front") this.yawT = Math.PI; if (v === "rear") this.yawT = 0; if (v === "side") this.yawT = Math.PI / 2; if (v === "interior") this.interiorLook = { yaw: 0, pitch: 0 }; }
  setDoors(o: boolean) {
    this.doorsWant = o;
    const panels = this.focused?.panels;
    if (panels) panels.forEach((p) => (p.open = o));
  }

  setCars(list: ShowCar[], focus = 0) {
    this.focus = focus; const tok = ++this.token; void tok;
    const keyOf = (c: ShowCar) => c.id + "|" + JSON.stringify(c.custom ?? getState().customs[c.id] ?? null) + "|" + JSON.stringify(getState().imported.find((i) => i.id === c.id)?.manual ?? "") + (getState().imported.find((i) => i.id === c.id)?.flip ? "f" : "");
    const next: Slot[] = [];
    list.forEach((c) => {
      const k = keyOf(c); const old = this.slots.find((s) => s.key === k && !next.includes(s));
      if (old) { old.team = c.team; old.label = c.label; this.updateRing(old); next.push(old); return; }
      const group = new THREE.Group(); this.scene.add(group);
      const ring = new THREE.Mesh(new THREE.RingGeometry(2.85, 2.91, 64), new THREE.MeshBasicMaterial({ color: "#e11d48", transparent: true, opacity: 0.24, toneMapped: false, side: THREE.DoubleSide })); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.004; group.add(ring);
      const slot: Slot = { id: c.id, custom: c.custom, model: null, group, ring, loading: true, key: k, team: c.team, label: c.label }; this.updateRing(slot); next.push(slot);
      this.load(slot);
    });
    this.slots.filter((s) => !next.includes(s)).forEach((s) => { this.scene.remove(s.group); s.model?.dispose(); });
    this.slots = next;
    // Libera imediatamente modelos GLB que não estão em exibição (garagem sob demanda)
    releaseUnusedGlbs(list.map((c) => `/cars/${c.id}.glb`));
    if (this.slots[this.focus]?.model) this.onStats?.(this.slots[this.focus].model);
  }
  private updateRing(s: Slot) { (s.ring.material as THREE.MeshBasicMaterial).color.set(s.team === 1 ? "#3b82f6" : s.team === 2 ? "#ef4444" : "#94a3b8"); }
  private async load(slot: Slot) {
    try {
      const { model } = await loadCar(slot.id, slot.custom); if (!this.slots.includes(slot)) { model.dispose(); return; }
      slot.model = model; slot.loading = false;
      const patched = new Set<THREE.Material>();
      model.root.traverse((o: any) => {
        if (!o.isMesh) return;
        const arr = Array.isArray(o.material) ? o.material : [o.material];
        const isTransparent = arr.some((x: any) => x?.transparent);
        o.castShadow = !isTransparent; o.receiveShadow = !isTransparent;
        for (const m of arr) {
          if (m && (m as any).isMeshPhysicalMaterial && !m.transparent && !patched.has(m)) {
            patched.add(m);
            const isTire = !!(m as any)._isTireMat || /tire|tyre|tread|pneu|rubber/i.test((o.name || "") + "|" + (m.name || ""));
            patchCarWet(m, 0.0, isTire);
          }
        }
      });
      slot.group.add(model.root);
      model.root.position.set(0, 0.0, 0); model.wheels.forEach((w) => { w.spin.rotation.x = 0; });
      if (this.slots[this.focus] === slot) this.onStats?.(model);
    } catch (e) { console.error(e); slot.loading = false; const m = emptyModel(new THREE.Group()); slot.model = m; slot.group.add(m.root); }
  }
  get focused(): CarModel | null { return this.slots[this.focus]?.model || null; }

  loop = (now: number) => {
    if (this.disposed) return; this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.05, (now - this.last) / 1000); this.last = now; this.t += dt; this.idle += dt; if (this.idle > 4 && this.view === "orbit") this.auto = true;
    const n = this.slots.length; const spacing = this.mode === "lobby" ? 6.6 : 0;
    this.slots.forEach((s, i) => { s.group.position.x = (i - (n - 1) / 2) * spacing; s.group.visible = true; if (s.model) { s.ring.visible = this.mode === "lobby"; (s.ring.material as THREE.MeshBasicMaterial).opacity = this.mode === "lobby" ? 0.55 : 0.0; } });
    // orbit
    if (this.auto && this.view === "orbit") { this.yawT += dt * (this.mode === "menu" ? 0.0 : 0.22); }
    this.yaw = damp(this.yaw, this.yawT, 6, dt);
    const f = this.slots[this.focus]; const fx = f ? f.group.position.x : 0; const model = f?.model;
    const len = model ? model.length : 4.5, hgt = model ? model.height : 1.3;
    // cena menu: carro enquadrado à direita livre de texto por cima
    if (this.mode === "menu") {
      const sway = Math.sin(this.t * 0.16) * 0.10; if (f) f.group.rotation.y = Math.PI - 0.56 + sway + (this.yaw - 0.55);
    } else if (f) f.group.rotation.y = this.yaw + Math.PI / 2 * 0;
    // portas, capô e porta-malas reais com dobradiças suaves
    this.doorsOpen = damp(this.doorsOpen, this.doorsWant ? 1 : 0, 4, dt);
    if (model?.panels && model.panels.length) {
      model.panels.forEach((p) => (p.open = this.doorsWant));
      stepPanels(model.panels, dt);
    } else {
      model?.doors.forEach((d) => { d.rotation.y = (d.userData.side || 1) * 0.95 * this.doorsOpen; });
    }
    // rodas giram devagar
    if (model) { this.wheelSpin += dt * 0.5; if (this.mode !== "custom") model.wheels.forEach((w) => (w.spin.rotation.x = -this.wheelSpin * 0.0)); }
    // câmera enquadrando o carro livre dos painéis laterais e barra inferior
    const d = (len * 1.65 + 1.4) * this.zoom;
    const target = new THREE.Vector3(); const camP = new THREE.Vector3(); let fov = 35;
    if (this.view === "interior" && model) {
      const e = model.eye.clone(); const wp = new THREE.Vector3(); f!.group.updateMatrixWorld(); e.applyMatrix4(model.root.matrixWorld); wp.copy(e);
      const yaw = f!.group.rotation.y + this.interiorLook.yaw; const dir = new THREE.Vector3(-Math.sin(yaw) * 0, 0, 0);
      const fw = new THREE.Vector3(0, 0, -1).applyAxisAngle(new THREE.Vector3(0, 1, 0), f!.group.rotation.y + this.interiorLook.yaw); fw.y = this.interiorLook.pitch; camP.copy(wp); target.copy(wp).add(fw); fov = 75; void dir;
    } else if (this.mode === "menu") {
      const t = this.t * 0.14; camP.set(fx - 0.7 + Math.sin(t) * 0.35, 1.15 + Math.sin(t * 0.6) * 0.05, len * 1.14 * this.zoom + 2.35); target.set(fx - len * 0.30, hgt * 0.44, 0); fov = 34;
    } else if (this.view === "wheel" && model) {
      const w = model.wheels[0]; const wp = w.pos.clone().applyMatrix4(model.root.matrixWorld); camP.copy(wp).add(new THREE.Vector3(-1.6 * this.zoom, 0.35, -1.0)); target.copy(wp); fov = 40;
    } else if (this.view === "top") { camP.set(fx, d * 1.1, 0.01); target.set(fx, 0, 0); fov = 40; }
    else {
      const a = this.mode === "lobby" ? 0.0 : this.yaw; const lobbyBack = this.mode === "lobby" ? 5 : 0; const dd = this.mode === "lobby" ? d * 1.9 : d;
      camP.set(fx + Math.sin(a) * dd * Math.cos(this.pitch) * (this.mode === "lobby" ? 0 : 1), hgt * 0.5 + Math.sin(this.pitch) * dd + (this.mode === "lobby" ? 1.6 : 0), Math.cos(a) * dd * Math.cos(this.pitch) * (this.mode === "lobby" ? 1 : 1) + lobbyBack);
      if (this.mode !== "lobby") { camP.x = fx + Math.sin(this.yaw) * d * Math.cos(this.pitch); camP.z = Math.cos(this.yaw) * d * Math.cos(this.pitch); }
      const xBias = this.mode === "garage" ? -0.58 : this.mode === "custom" ? 0.68 : 0;
      const yBias = this.mode === "garage" ? hgt * 0.30 : hgt * 0.44;
      target.set(fx + xBias, yBias, 0);
    }
    // em modos orbit o carro fica parado e a câmera orbita; usamos rotação do grupo p/ menu
    if (this.mode !== "menu" && f && this.view !== "interior") f.group.rotation.y = 0;
    if (!this.camInit) { this.camPos.copy(camP); this.camLook.copy(target); this.camInit = true; }
    this.camera.near = this.view === "interior" ? 0.03 : 0.1;
    this.camPos.lerp(camP, 1 - Math.exp(-4 * dt)); this.camLook.lerp(target, 1 - Math.exp(-5 * dt)); this.camera.position.copy(this.camPos); this.camera.lookAt(this.camLook); this.camera.fov = damp(this.camera.fov, fov, 4, dt); this.camera.updateProjectionMatrix();
    this.spot.target.position.set(fx, 0.3, 0); this.spot.position.set(fx - 3.2, 8.6, 4.2);
    this.sunSpill.target.position.set(fx + 0.4, 0.2, 0.8);
    this.rim1.position.set(fx + 6.5, 2.6, -6); this.rim2.position.set(fx - 3.2, 2.2, -11.5);
    if (model && (this.view === "interior" || this.doorsOpen > 0.08)) {
      f!.group.updateMatrixWorld(true);
      this.cabinLight.position.set(0, model.eye.y + 0.14, model.eye.z - 0.10).applyMatrix4(model.root.matrixWorld);
      this.cabinLight.intensity = this.view === "interior" ? 3.2 : 1.6 * this.doorsOpen;
    } else {
      this.cabinLight.intensity = 0;
    }
    const pulse = this.mode === "menu" ? 0.88 + 0.12 * Math.sin(this.t * 1.2) : 0.56; this.crimsonMats.forEach((m) => m.color.setRGB(0.92 * pulse, 0.09 * pulse, 0.11 * pulse));
    this.renderer.render(this.scene, this.camera);
  };
  dispose() { this.disposed = true; cancelAnimationFrame(this.raf); this.slots.forEach((s) => s.model?.dispose()); releaseUnusedGlbs([]); this.scene.environment?.dispose(); this.renderer.dispose(); }
}
