import * as THREE from "three";
import { World, buildWorld, SURF } from "./world";
import { buildScenery, Scenery } from "./scenery";
import { Atmosphere, phaseName, TIME_U } from "./atmosphere";
import { Vehicle, Inputs, makeAI, aiDrive, AIState, noInput } from "./vehicle";
import { CATALOG, CarModel, CarSpec, drawCluster } from "./cars";
import { loadCar, releaseUnusedGlbs } from "./importer";
import { Particles, WindTrails, Skids, PostFX, AtmosphericDust } from "./fx";
import { VehicleDamage, stepPanels } from "./damage";
import { getTrack } from "./tracks";
import { getState, Mode, Settings, WeatherId, TimeId, defaultCustom, setState, Custom } from "./store";
import { U, patchCarWet } from "./shaders";
import { clamp, lerp, smoothstep, damp } from "./noise";
import * as A from "./audio";
import type { NetSession, EntityState } from "./net";
import type { ShowMode, ShowView, ShowCar } from "./showroom";

export interface GameConfig { mode: Mode; trackId: string; weather: WeatherId; time: TimeId; laps: number; aiCount: number; carId: string; mp?: NetSession | null; teams?: boolean; seed?: number; champIndex?: number; menuPreview?: boolean }
export interface ScoreRow { id: string; name: string; team: number; pos: number; lap: number; progress: number; gap: number; isPlayer: boolean; finished: boolean; time: number; best: number; speed: number }
export interface FloatingHudSample {
  visible: boolean;
  x: number;
  y: number;
  scale: number;
  tiltY: number;
  tiltZ: number;
  side: number;
  firstPerson: boolean;
  speed: number;
  rpm01: number;
  rpm: number;
  gear: string;
  ignition: "off" | "cranking" | "on";
  nitro: number;
  nitroOn: boolean;
  longG: number;
  drift: boolean;
}
export interface HudState {
  state: "loading" | "countdown" | "racing" | "finished" | "replay" | "paused"; speed: number; unit: string; gear: string; rpm: number; rpm01: number; redline: number; fuel: number; temp: number; abs: boolean; tcs: boolean; esc: boolean; drift: boolean; boost: number;
  tires: { temp: number; wear: number; grip: number }[]; lap: number; laps: number; pos: number; total: number; time: number; lapTime: number; best: number; last: number; countdown: string; message: string; weather: string; phase: string; clock: string;
  wet: number; puddle: number; dry: number; camName: string; fps: number; throttle: number; brake: number; steer: number; driftScore: number; driftCombo: number; board: ScoreRow[]; mode: Mode; loadP: number; loadLabel: string;
  curve: { dist: number; dir: number; sev: number }; mapIdx: number; mapPlayers: { x: number; z: number; team: number; me: boolean; yaw: number }[]; surface: string; region?: string; progress: number; showRace: boolean; replayT: number; replayLen: number; slip: number; ghost: boolean; tunnel: number; latG: number; lights: boolean; speedLimitWarn: boolean; damage?: number; onFoot?: boolean; nitro?: number; nitroOn?: boolean; ignition?: "off" | "cranking" | "on"; keyHint?: boolean; nearStation?: { id: number; name: string; dist: number }; carId?: string; carColor?: string;
}
export const CAM_NAMES = ["Terceira pessoa próxima", "Terceira pessoa distante", "Câmera baixa cinematográfica", "Câmera lateral", "Câmera frontal", "Câmera de capô", "Primeira pessoa (cabine)", "Câmera livre", "Cinematográfica dinâmica", "Replay automático"];
const SURF_LABEL = ["Asfalto", "Cascalho", "Grama", "Areia", "Terra", "Neve", "Rocha", "Lama"];
const PAINTS = ["#b3121d", "#1f4fa8", "#e8e8ea", "#111418", "#f2c200", "#2d5a3d", "#e86a10", "#7a1020", "#2fb6c8", "#6a4fd0", "#9aa0a8", "#e84a8a"];
const wrapA = (a: number) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

interface Entity { v: Vehicle; model: CarModel; damage?: VehicleDamage; ai?: AIState; remote?: RemoteBuf; voice?: A.EngineVoice; name: string; team: number; id: string; isPlayer: boolean; lights: THREE.SpotLight[]; best: number; finishTime: number; finished: boolean; place: number; lastLapT: number; spawnT: number; lastGear?: number; }
interface RemoteBuf { snaps: { t: number; s: EntityState }[]; ghostPos: THREE.Vector3; ghostQuat: THREE.Quaternion; lastRecv: number }

export class Game {
  canvas: HTMLCanvasElement; cfg: GameConfig; st: Settings; renderer!: THREE.WebGLRenderer; scene = new THREE.Scene(); camera = new THREE.PerspectiveCamera(65, 1.7, 0.15, 90000);
  world!: World; scenery!: Scenery; atm!: Atmosphere; post!: PostFX; particles!: Particles; windTrails!: WindTrails; dust!: AtmosphericDust; skids!: Skids; ambient = new A.Ambient();
  ents: Entity[] = []; player!: Entity; hud: HudState; running = false; raf = 0; last = 0; simT = 0; raceT = 0; countdown = 3.6; state: HudState["state"] = "loading"; paused = false;
  keys: Record<string, boolean> = {}; kbThr = 0; kbBrk = 0; touch = { steer: 0, throttle: 0, brake: 0, handbrake: false, nitro: false, active: false }; tiltSteer = 0; steerSmooth = 0; pendingUp = false; pendingDown = false; manualLights: boolean | null = null;
  camMode = 0; camPos = new THREE.Vector3(); camVel = new THREE.Vector3(); camLook = new THREE.Vector3(); camYaw = 0; camRoll = 0; camFov = 56; camLagLong = 0; camSwayLat = 0; camBobY = 0; prevCamPos = new THREE.Vector3(); shake = 0; freeYaw = 0; freeDist = 7; freePitch = 0.25; orbitYaw = 0; orbitPitch = 0.06; camZoom = 1; cabinYaw = 0; cabinPitch = 0; lastViewYaw = 0; camTurnVel = 0; pointerLocked = false; dragging = false; shotT = 0; shotId = 0; shotPos = new THREE.Vector3();
  tunnelF = 0; headlight = false; spotLights: THREE.SpotLight[] = []; fillLight!: THREE.PointLight; frame = 0; fpsAcc = 0; fpsN = 0; fps = 60; dynScale = 1; dynLodScale = 1; dynT = 0; lastLapIdxCheck = 0; driftScore = 0; driftCombo = 1; driftT = 0; wiperT = 0;
  replay: { t: number; data: Float32Array[] }[] = []; replayRec = 0; replayPlay = 0; replaySpeed = 1; replaying = false; clusterT = 0; onFinish?: (r: ScoreRow[]) => void; onProgress?: (p: number, l: string) => void; onReady?: () => void; padVib = 0;
  lapBest = 0; startIdx = 0; sunVis = 0; sunDot = 0; sunScreen: [number, number] = [9, 9]; netT = 0; gamepadPrev: boolean[] = []; resultsSent = false; started = false; disposed = false; ghostBest = 0; camBlend = 0; scoreboard: ScoreRow[] = [];
  onFoot = false; footPos = new THREE.Vector3(); footYaw = 0; footPitch = 0; doorsCycle = 0; keyHintT = 0; pitStopOpen = false;
  menuActive = false; menuUiMode: ShowMode = "menu"; menuView: ShowView = "orbit"; menuDoors = false;
  private menuCamBlend = 0; private menuWetBoost = 0; private menuCarSig = ""; private menuCarBusy = false; private pendingCarReq: { id: string; custom?: Custom } | null = null; private _lastMenuTime = ""; private _lastMenuWeather = "";
  private liveCubeRT?: THREE.WebGLCubeRenderTarget; private liveCubeCam?: THREE.CubeCamera; private livePmrem?: THREE.PMREMGenerator; private liveEnvRT: THREE.WebGLRenderTarget | null = null; private lastEnvPos = new THREE.Vector3(1e9, 0, 1e9);
  private mirrorRT?: THREE.WebGLRenderTarget; private mirrorCam?: THREE.PerspectiveCamera; private mirrorGroup?: THREE.Group;
  private frustum = new THREE.Frustum(); private projMat = new THREE.Matrix4(); private camFwdTmp = new THREE.Vector3();
  private hudAnchorTmp = new THREE.Vector3(); private vanishTmp = new THREE.Vector3();
  private floatHudX = 0.66; private floatHudY = 0.56; private floatHudSide = 1; private camCornerLead = 0; private camSlopePitch = 0; private camSpringVel = new THREE.Vector3();
  private camRel = new THREE.Vector3(); private camLookRel = new THREE.Vector3(); private camTmp = new THREE.Vector3(); private camRelMode = -1;
  private _vTmp1 = new THREE.Vector3(); private _vTmp2 = new THREE.Vector3(); private _vTmp5 = new THREE.Vector3(); private _vTmp6 = new THREE.Vector3();
  private _cTmp1 = new THREE.Vector3(); private _cTmp2 = new THREE.Vector3(); private _cTmp3 = new THREE.Vector3(); private _cTmp4 = new THREE.Vector3(); private _cTmp5 = new THREE.Vector3();
  private _skidRv = new THREE.Vector3(); private _othersBuf: Vehicle[] = []; private _fillOff = new THREE.Vector3(0, 4, 0);
  private resizeObs?: ResizeObserver; private handlers: [any, string, any][] = []; private tmpQ: any = { d: 0, lat: 0, idx: 0, i: -1, t: 0, y: 0 };

  constructor(canvas: HTMLCanvasElement, cfg: GameConfig) {
    this.canvas = canvas; this.cfg = cfg; this.st = getState().settings;
    this.hud = {
      state: "loading", speed: 0, unit: "km/h", gear: "N", rpm: 0, rpm01: 0, redline: 8000, fuel: 1, temp: 80, abs: false, tcs: false, esc: false, drift: false, boost: 0, tires: [0, 1, 2, 3].map(() => ({ temp: 40, wear: 0, grip: 1 })), lap: 1, laps: cfg.laps, pos: 1, total: 1, time: 0, lapTime: 0, best: 0, last: 0, countdown: "", message: "",
      weather: "", phase: "", clock: "", wet: 0, puddle: 0, dry: 0, camName: CAM_NAMES[0], fps: 60, throttle: 0, brake: 0, steer: 0, driftScore: 0, driftCombo: 1, board: [], mode: cfg.mode, loadP: 0, loadLabel: "Iniciando", curve: { dist: 0, dir: 0, sev: 0 }, mapIdx: 0, mapPlayers: [], surface: "Asfalto", progress: 0,
      showRace: cfg.mode === "quick" || cfg.mode === "championship" || cfg.mode === "timetrial", replayT: 0, replayLen: 0, slip: 0, ghost: false, tunnel: 0, latG: 0, lights: false, speedLimitWarn: false,
    };
  }

  // ------------------------------------------------------------------ inicialização
  async init() {
    const st = this.st, def = getTrack(this.cfg.trackId); const prog = (p: number, l: string) => { this.hud.loadP = p; this.hud.loadLabel = l; this.onProgress?.(p, l); };
    const r = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: false, powerPreference: "high-performance", stencil: false });
    this.renderer = r; r.outputColorSpace = THREE.SRGBColorSpace; r.shadowMap.enabled = st.shadows > 0; r.shadowMap.autoUpdate = false; r.shadowMap.needsUpdate = st.shadows > 0; r.shadowMap.type = THREE.PCFSoftShadowMap; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 0.85;
    this.scene.background = new THREE.Color(0x000000);
    prog(0.01, "Carregando mundo");
    const bo = { texQ: st.texQ, viewDist: st.viewDist, veg: st.veg, shadows: st.shadows, menuPreview: this.cfg.menuPreview, onProgress: (p: number, l: string) => prog(0.05 + p * 0.55, l) };
    this.world = await buildWorld(def, bo);
    if (this.disposed) { this.world.dispose(); r.dispose(); return; }
    this.scene.add(this.world.group);
    prog(0.6, "Plantando vegetação"); this.scenery = await buildScenery(this.world, { ...bo, onProgress: (p, l) => prog(0.6 + p * 0.2, l) });
    if (this.disposed) { this.scenery.dispose(); this.world.dispose(); r.dispose(); return; }
    prog(0.82, "Configurando atmosfera");
    this.atm = new Atmosphere(this.scene, r, def, this.world, { shadows: st.shadows, reflections: st.reflections, veg: st.veg });
    this.atm.setWeather(this.cfg.weather === "random" && this.cfg.mp ? "cloudy" : this.cfg.weather);
    this.atm.setTime(this.cfg.menuPreview && this.cfg.time === "cycle" ? "golden" : this.cfg.time);
    this.atm.snap();
    this.menuActive = !!this.cfg.menuPreview;
    this.menuCamBlend = this.menuActive ? 1 : 0;
    this.menuWetBoost = 0;
    this.atm.onThunder = (d, p) => A.sfxThunder(d, p);
    this.particles = new Particles(this.scene, [1100, 2000, 3200, 4400, 5600][st.quality === "low" ? 0 : st.quality === "medium" ? 1 : st.quality === "high" ? 2 : st.quality === "ultra" ? 3 : 4]);
    this.windTrails = new WindTrails(this.scene, 110);
    this.dust = new AtmosphericDust(this.scene, st.quality === "low" ? 0 : st.quality === "medium" ? 500 : st.quality === "high" ? 900 : 1400);
    this.skids = new Skids(this.scene, 2600 + st.shadows * 700, 40);
    this.fillLight = new THREE.PointLight(0xffd9a0, 0, 36, 1.6); this.scene.add(this.fillLight);
    // veículos
    prog(0.86, "Preparando carros");
    await this.spawnVehicles();
    if (this.disposed) { this.atm.dispose(); this.scenery.dispose(); this.world.dispose(); r.dispose(); return; }
    for (const e of this.ents) this.scene.add(e.model.root);
    prog(0.95, "Pós-processamento");
    const w = this.canvas.clientWidth || 1280, h = this.canvas.clientHeight || 720;
    const msaaN = st.quality === "ultra" || st.quality === "cinematic" ? 2 : 0;
    const vfx = st.visualFx;
    this.post = new PostFX(r, this.scene, this.camera, w, h, {
      bloom: st.bloom,
      motionBlur: st.motionBlur,
      dof: st.dof,
      msaa: msaaN,
      ao: st.quality === "ultra" || st.quality === "cinematic",
      aoIntensity: vfx?.aoIntensity ?? 0.62,
      aoSamples: st.quality === "cinematic" ? 6 : 4,
      volSamples: st.quality === "low" ? 0 : st.quality === "medium" ? 5 : st.quality === "high" ? 6 : 8,
      fx: vfx,
    });
    // Reflexo dinâmico otimizado em tempo real do cenário ao redor do veículo (POT seguro 64px/128px para zero engasgo de GPU)
    this.atm.externalEnv = false;
    const cubeRes = st.quality === "cinematic" ? 128 : 64;
    this.liveCubeRT = new THREE.WebGLCubeRenderTarget(cubeRes, {
      type: THREE.UnsignedByteType,
      generateMipmaps: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.liveCubeCam = new THREE.CubeCamera(0.42, 95000, this.liveCubeRT);
    this.livePmrem = new THREE.PMREMGenerator(r);
    this.livePmrem.compileCubemapShader();
    // Retrovisor interno funcional para visão em primeira pessoa
    this.mirrorRT = new THREE.WebGLRenderTarget(160, 52, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.mirrorRT.texture.wrapS = THREE.RepeatWrapping;
    this.mirrorRT.texture.repeat.x = -1;
    this.mirrorRT.texture.offset.x = 1;
    this.mirrorCam = new THREE.PerspectiveCamera(44, 160 / 52, 0.35, 160);
    const mGrp = new THREE.Group();
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.072, 0.014), new THREE.MeshStandardMaterial({ color: 0x111318, roughness: 0.4, metalness: 0.6 }));
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.222, 0.058), new THREE.MeshBasicMaterial({ map: this.mirrorRT.texture, toneMapped: false }));
    glass.position.z = 0.008;
    mGrp.add(frame, glass); mGrp.visible = false;
    this.scene.add(mGrp);
    this.mirrorGroup = mGrp;
    this.resize(); this.bind();
    this.initCamera(); this.started = true;
    this.world.update(0, this.camera.position);
    this.scenery.update(0, this.camera.position);
    this.atm.setVisualFx(st.visualFx);
    this.initCamera();
    if (this.menuActive) {
      U.uWet.value = Math.max(U.uWet.value, this.menuWetBoost);
      U.uPud.value = Math.max(U.uPud.value, this.menuWetBoost * 0.85);
    }
    this.atm.initShadows(this.camera, this.scene);
    this.atm.update(0, this.camera, this.player.v.pos, this.camVel, { sunVisible: 1 });
    if (this.scene.environment) this.applyCarEnvMap(this.scene.environment);
    // warm-up
    prog(1, "Pronto");
    if (!this.menuActive) {
      A.ensureAudio(); A.applyVolumes(); this.ambient.start(); A.startMusic("race");
    }
    const mode = this.cfg.mode;
    this.state = this.menuActive || mode === "free" || mode === "explore" || mode === "drift" ? "racing" : "countdown";
    this.countdown = 3.6;
    this.camMode = clamp(st.camera, 0, 8);
    this.running = true; this.last = performance.now(); this.raf = requestAnimationFrame(this.loop);
    this.onReady?.();
  }

  private async spawnVehicles() {
    const cfg = this.cfg, w = this.world, N = w.road.n; const hw = w.road.hw; const rnd = (cfg.seed ? (() => { let a = cfg.seed!; return () => ((a = (a * 1664525 + 1013904223) >>> 0) / 4294967296); })() : Math.random);
    const cust = getState().customs[cfg.carId]; const me = await loadCar(cfg.carId, cust);
    this.menuCarSig = cfg.carId + JSON.stringify(cust || 0);
    const list: { spec: CarSpec; model: CarModel; name: string; team: number; id: string; isPlayer: boolean; ai: boolean; remote: boolean }[] = [];
    list.push({ spec: me.spec, model: me.model, name: getState().profile.name, team: 0, id: "me", isPlayer: true, ai: false, remote: false });
    const mp = cfg.mp; const hasAI = !cfg.menuPreview && (cfg.mode === "quick" || cfg.mode === "championship" || (mp && mp.isHost));
    // jogadores remotos
    if (mp) for (const p of mp.players) if (p.id !== mp.myId) {
      const sp = CATALOG.find((c) => c.id === p.car) || CATALOG[0];
      const custR = !sp.livery && p.paint ? { ...defaultCustom(sp.color), paint: p.paint } : undefined;
      const loadedR = await loadCar(sp.id, custR);
      list.push({ spec: loadedR.spec, model: loadedR.model, name: p.name, team: p.team, id: p.id, isPlayer: false, ai: false, remote: true });
    }
    if (hasAI) {
      const want = mp ? Math.max(0, 4 - (mp.players.length)) : cfg.aiCount;
      const rawPool = CATALOG.filter((c) => c.id !== cfg.carId); const pool = rawPool.length ? rawPool : CATALOG; const names = ["Kenji", "Marta", "Lukas", "Ayrton", "Sofia", "Dmitri", "Chen", "Elena"];
      for (let i = 0; i < want; i++) {
        const sp = pool[i % pool.length];
        const aiCust = sp.livery
          ? undefined
          : { ...defaultCustom(PAINTS[Math.floor(rnd() * PAINTS.length)]), finish: rnd() < 0.5 ? "metallic" as const : "gloss" as const };
        const loadedAI = await loadCar(sp.id, aiCust);
        list.push({ spec: loadedAI.spec, model: loadedAI.model, name: `${sp.name.split(" ")[0]} (${names[i % names.length]})`, team: mp ? (i % 2 === 0 ? 2 : 1) : 0, id: mp ? "bot" + i : "ai" + i, isPlayer: false, ai: true, remote: false });
      }
    }
    const diff = getState().settings.difficulty; const skillBase = [0.82, 0.9, 0.98][diff];
    const order = list.map((_, i) => i); if (!mp) { for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; } }
    const free = this.cfg.mode === "free" || this.cfg.mode === "explore" || this.cfg.mode === "drift" || this.cfg.mode === "timetrial";
    const home = w.texas?.home;
    const menuSpot = w.texas?.menuSpot;
    list.forEach((it, k) => {
      const v = new Vehicle(it.spec, it.isPlayer ? (cust?.ride ?? 0) : 0); v.name = it.name; v.team = it.team; v.isPlayer = it.isPlayer;
      v.tireType = it.isPlayer ? (cust?.tire ?? "sport") : "sport";
      v.attachModel(it.model);
      const damage = new VehicleDamage(it.model, it.spec, this.scene);
      it.model.damageCtrl = damage;
      const row = free ? 0 : order[k]; const idx = (N - (4 + row * 0.85 + (free ? 0 : 0)) + N) % N; const i = Math.floor(idx), f = idx - i;
      const x = lerp(w.road.x[i], w.road.x[i + 1], f), z = lerp(w.road.z[i], w.road.z[i + 1], f), y = lerp(w.road.y[i], w.road.y[i + 1], f);
      const tx = w.road.tx[i], tz = w.road.tz[i]; const side = row % 2 === 0 ? -1 : 1; const lat = free ? 0 : side * hw * 0.32;
      if (it.isPlayer && this.cfg.menuPreview && menuSpot && !mp) {
        v.place(menuSpot.x, menuSpot.y, menuSpot.z, menuSpot.yaw);
        v.setEngineOff();
        v.lastIdx = menuSpot.roadIdx; v.idx = menuSpot.roadIdx;
      } else if (it.isPlayer && home && !mp) {
        // Carro do jogador nasce estacionado no pátio externo bem em frente à garagem aberta com motor desligado aguardando girar a chave
        v.place(home.spawnX, home.spawnY, home.spawnZ, home.spawnYaw);
        if (free) v.setEngineOff();
        v.lastIdx = 0; v.idx = 0;
      } else {
        v.place(x - tz * lat, y, z + tx * lat, Math.atan2(-tx, -tz));
        v.lastIdx = idx; v.idx = idx;
      }
      const patchedMats = new Set<THREE.Material>();
      it.model.root.traverse((o: any) => {
        if (!o.isMesh || !o.material) return;
        const arr = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of arr) {
          if (m && (m as any).isMeshPhysicalMaterial && !m.transparent && !patchedMats.has(m)) {
            patchedMats.add(m);
            const isTire = !!(m as any)._isTireMat || /tire|tyre|tread|pneu|rubber/i.test((o.name || "") + "|" + (m.name || ""));
            patchCarWet(m, 1.0, isTire);
          }
        }
      });
      const ent: Entity = { v, model: it.model, damage, name: it.name, team: it.team, id: it.id, isPlayer: it.isPlayer, lights: [], best: 0, finishTime: 0, finished: false, place: k + 1, lastLapT: 0, spawnT: 0 };
      if (it.ai) ent.ai = makeAI(clamp(skillBase * (0.93 + Math.random() * 0.1), 0.6, 1), side, it.name);
      if (it.remote) ent.remote = { snaps: [], ghostPos: new THREE.Vector3(x, y, z), ghostQuat: new THREE.Quaternion(), lastRecv: 0 };
      this.ents.push(ent); if (it.isPlayer) this.player = ent;
    });
    // faróis do jogador
    for (let i = 0; i < 2; i++) { const s = new THREE.SpotLight(0xfff2d8, 0, 140, 0.5, 0.7, 1.6); s.castShadow = false; this.scene.add(s); this.scene.add(s.target); this.spotLights.push(s); }
    this.ents.forEach((e) => { e.model.root.traverse((o: any) => { if (o.isMesh) { o.castShadow = this.st.shadows > 0; o.receiveShadow = true; } }); });
    // mp bots / remote ids
    void SURF;
  }

  private bind() {
    const on = (t: any, ev: string, fn: any, opt?: any) => { t.addEventListener(ev, fn, opt); this.handlers.push([t, ev, fn]); };
    on(window, "keydown", (e: KeyboardEvent) => {
      if (this.menuActive) return;
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(e.key)) e.preventDefault();
      if (e.repeat) return; this.keys[e.code] = true;
      if (e.code === "KeyC") this.cycleCam(1);
      if (e.code === "KeyV") { this.orbitYaw = 0; this.orbitPitch = 0.06; this.cabinYaw = 0; this.cabinPitch = 0; this.camZoom = 1; }
      if (e.code === "KeyE" || (!this.st.auto && (e.code === "ShiftLeft" || e.code === "ShiftRight"))) this.pendingUp = true;
      if (e.code === "KeyQ" || e.code === "ControlLeft") this.pendingDown = true;
      if (e.code === "KeyR") this.resetCar();
      if (e.code === "KeyL") { this.manualLights = this.manualLights === null ? !this.headlight : !this.manualLights; }
      if (e.code === "KeyH") A.sfxHorn();
      if (e.code === "KeyF") this.toggleEnterExit();
      if (e.code === "KeyI" || e.code === "KeyK") this.toggleIgnition();
      if (e.code === "KeyG") this.togglePanels();
      if (e.code === "Digit1" || e.code === "Digit2" || e.code === "Digit3" || e.code === "Digit4" || e.code === "Digit5" || e.code === "Digit6") {
        this.togglePanelByIndex(Number(e.code.replace("Digit", "")) - 1);
      }
      if (e.code === "KeyP" || e.code === "Escape") this.togglePause();
      if (e.code === "KeyT") { this.camMode = 8; this.orbitYaw = 0; }
      if (e.code === "KeyB" && this.state === "finished") this.startReplay();
    });
    on(window, "keyup", (e: KeyboardEvent) => { this.keys[e.code] = false; });
    on(window, "blur", () => { this.keys = {}; this.dragging = false; if (document.pointerLockElement === this.canvas) document.exitPointerLock?.(); this.canvas.style.cursor = ""; });
    on(this.canvas, "contextmenu", (e: MouseEvent) => e.preventDefault());
    on(document, "pointerlockchange", () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      this.canvas.style.cursor = this.pointerLocked ? "none" : "";
      if (!this.pointerLocked) this.dragging = false;
    });
    on(this.canvas, "pointerdown", (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      if (this.menuActive) {
        if (this.menuUiMode === "menu") return;
        this.dragging = true;
        this.canvas.style.cursor = "grabbing";
        return;
      }
      if (e.button === 2) { this.orbitYaw = 0; this.orbitPitch = 0.06; this.freeYaw = 0; this.cabinYaw = 0; this.cabinPitch = 0; return; }
      this.dragging = true;
      this.canvas.style.cursor = this.pitStopOpen ? "grabbing" : "none";
      if (!this.paused && !this.pitStopOpen && this.state !== "finished" && this.state !== "loading") {
        try { (this.canvas.requestPointerLock?.() as any)?.catch?.(() => {}); } catch { /* */ }
      }
    });
    on(window, "pointerup", () => { this.dragging = false; if (!this.pointerLocked) this.canvas.style.cursor = this.pitStopOpen || (this.menuActive && this.menuUiMode !== "menu") ? "grab" : ""; });
    on(window, "pointermove", (e: PointerEvent) => {
      if (this.menuActive) {
        if (this.menuUiMode === "menu" || !this.dragging) return;
        if (this.menuView === "interior") {
          this.cabinYaw = clamp(this.cabinYaw - e.movementX * 0.0045, -1.65, 1.65);
          this.cabinPitch = clamp(this.cabinPitch - e.movementY * 0.003, -0.35, 0.45);
        } else {
          this.orbitYaw = wrapA(this.orbitYaw - e.movementX * 0.0055);
          this.orbitPitch = clamp(this.orbitPitch + e.movementY * 0.0038, -0.05, 0.56);
        }
        return;
      }
      if (!this.pointerLocked && !this.dragging) return;
      if (this.pitStopOpen) {
        this.orbitYaw = wrapA(this.orbitYaw - e.movementX * 0.0055);
        this.orbitPitch = clamp(this.orbitPitch + e.movementY * 0.0038, -0.04, 0.52);
      } else if (this.onFoot) {
        this.footYaw -= e.movementX * 0.0042;
        this.footPitch = clamp(this.footPitch - e.movementY * 0.003, -0.75, 0.75);
      } else if (this.camMode === 6) {
        this.cabinYaw = clamp(this.cabinYaw - e.movementX * 0.0045, -1.95, 1.95);
        this.cabinPitch = clamp(this.cabinPitch - e.movementY * 0.003, -0.45, 0.55);
      } else if (this.camMode === 7) {
        this.freeYaw -= e.movementX * 0.0055;
        this.freePitch = clamp(this.freePitch + e.movementY * 0.004, -0.1, 1.3);
      } else if (this.camMode <= 4) {
        this.orbitYaw -= e.movementX * 0.0045;
        this.orbitPitch = clamp(this.orbitPitch + e.movementY * 0.003, -0.14, 0.65);
      }
    });
    on(this.canvas, "wheel", (e: WheelEvent) => {
      if (this.menuActive && this.menuUiMode === "menu") return;
      if (this.camMode === 7) this.freeDist = clamp(this.freeDist + e.deltaY * 0.01, 3, 20);
      else this.camZoom = clamp(this.camZoom + e.deltaY * 0.0008, 0.52, 1.85);
    }, { passive: true });
    on(window, "deviceorientation", (e: DeviceOrientationEvent) => { if (!this.st.tilt) return; const land = window.innerWidth > window.innerHeight; const ang = (screen.orientation?.angle ?? (window as any).orientation ?? 90); const g = land ? (ang === 270 || ang === -90 ? -(e.beta ?? 0) : (e.beta ?? 0)) : (e.gamma ?? 0); this.tiltSteer = clamp(g / (38 - this.st.tiltSens * 22), -1, 1); });
    this.resizeObs = new ResizeObserver(() => this.resize()); this.resizeObs.observe(this.canvas);
    on(document, "visibilitychange", () => { if (document.hidden && !this.paused && this.state === "racing" && !this.cfg.mp) this.togglePause(); });
    if (this.cfg.mp) { this.cfg.mp.onState = (id: string, s: EntityState) => this.recvState(id, s); }
  }
  resize() {
    const maxDpr = this.st.quality === "cinematic" ? 1.2 : 1.0;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr) * this.st.res * this.dynScale; this.renderer.setPixelRatio(dpr);
    const w = this.canvas.clientWidth || 1280, h = this.canvas.clientHeight || 720; this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    this.atm?.updateFrustums();
    if (this.post) { this.post.composer.setPixelRatio(dpr); this.post.setSize(w, h); }
  }
  cycleCam(d: number) { let m = this.camMode + d; if (m > 8) m = 0; if (m < 0) m = 8; if ((m === 6) && !this.player.model.hasInterior) m = 5; this.camMode = m; this.freeYaw = 0; this.orbitYaw = 0; this.orbitPitch = 0.06; this.cabinYaw = 0; this.cabinPitch = 0; this.shotT = 0; A.uiClick(600, 0.04); }
  togglePause() { if (this.menuActive || this.state === "loading" || this.state === "finished" || this.state === "replay") return; this.paused = !this.paused; this.hud.state = this.paused ? "paused" : this.state; A.setPaused(this.paused); if (this.paused) { if (document.pointerLockElement === this.canvas) document.exitPointerLock?.(); this.canvas.style.cursor = ""; this.dragging = false; A.ensureAudio(); } }
  resetCar() {
    if (this.state !== "racing" && this.cfg.mode !== "free" && this.cfg.mode !== "explore") return;
    const v = this.player.v;
    const txW = this.world.texas?.world;
    const home = this.world.texas?.home;
    if (home && Math.hypot(v.pos.x - home.x, v.pos.z - home.z) < 90) {
      this.teleportHome();
      return;
    }
    if (txW) {
      const nr = txW.nearestRoadPoint(v.pos.x, v.pos.z, 3);
      if (nr) {
        const yaw = Math.atan2(-Math.sin(nr.heading), -Math.cos(nr.heading));
        v.place(nr.x, nr.y + 0.08, nr.z, yaw);
        this.initCamera();
        return;
      }
    }
    const q = this.world.query(v.pos.x, v.pos.z); v.respawn(this.world, q.i >= 0 ? q.idx : 0); this.camPos.copy(v.pos);
  }
  teleportHome() {
    const home = this.world.texas?.home; if (!home) return;
    this.onFoot = false;
    if (this.paused) { this.paused = false; A.setPaused(false); }
    this.hud.state = this.state;
    this.player.v.place(home.spawnX, home.spawnY, home.spawnZ, home.spawnYaw);
    this.initCamera();
    this.world.texas?.terrain.update(this.camera.position, performance.now() / 1000, true);
    this.world.texas?.veg?.snapTo(this.camera.position);
    this.hudT = 1; this.updateHud(0);
    this.updateLiveEnv(true);
  }
  teleportTo(x: number, z: number) {
    const txW = this.world.texas?.world; if (!txW) return;
    const nr = txW.nearestRoadPoint(x, z, 3);
    this.onFoot = false;
    if (this.paused) { this.paused = false; A.setPaused(false); }
    this.hud.state = this.state;
    if (nr && Math.hypot(nr.x - x, nr.z - z) <= 280) {
      const yaw = Math.atan2(-Math.sin(nr.heading), -Math.cos(nr.heading));
      this.player.v.place(nr.x, nr.y + 0.08, nr.z, yaw);
    } else {
      const yaw = nr ? Math.atan2(-Math.sin(nr.heading), -Math.cos(nr.heading)) : 0;
      const gy = this.world.heightAt(x, z) + 0.14;
      this.player.v.place(x, gy, z, yaw);
    }
    this.initCamera();
    this.world.texas?.terrain.update(this.camera.position, performance.now() / 1000, true);
    this.world.texas?.veg?.snapTo(this.camera.position);
    this.hudT = 1; this.updateHud(0);
    this.updateLiveEnv(true);
  }
  findNearestStation(): { id: number; name: string; dist: number; x: number; z: number } | undefined {
    const stations = this.world?.texas?.gasStations;
    if (!stations?.length || !this.player) return undefined;
    const px = this.player.v.pos.x, pz = this.player.v.pos.z;
    for (let i = 0; i < stations.length; i++) {
      const gs = stations[i];
      const d = Math.hypot(px - gs.x, pz - gs.z);
      if (d <= gs.radius + 4) return { id: gs.id, name: gs.name, dist: d, x: gs.x, z: gs.z };
    }
    return undefined;
  }
  async swapPlayerCar(carId: string) {
    if (!this.player || this.disposed || this.replaying) return;
    const oldEnt = this.player, oldV = oldEnt.v;
    const cust = getState().customs[carId];
    const loaded = await loadCar(carId, cust);
    if (this.disposed) { loaded.model.dispose(); return; }
    const patchedMats = new Set<THREE.Material>();
    loaded.model.root.traverse((o: any) => {
      if (!o.isMesh || !o.material) return;
      o.castShadow = this.st.shadows > 0;
      o.receiveShadow = true;
      const arr = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of arr) {
        if (m && (m as any).isMeshPhysicalMaterial && !m.transparent && !patchedMats.has(m)) {
          patchedMats.add(m);
          const isTire = !!(m as any)._isTireMat || /tire|tyre|tread|pneu|rubber/i.test((o.name || "") + "|" + (m.name || ""));
          patchCarWet(m, 1.0, isTire);
        }
      }
    });
    const yaw = Math.atan2(-oldV.fwd.x, -oldV.fwd.z);
    const wasOn = oldV.engineOn;
    this.scene.remove(oldEnt.model.root);
    oldEnt.model.dispose();
    oldEnt.voice?.stop();

    const newV = new Vehicle(loaded.spec, cust?.ride ?? 0);
    newV.name = oldEnt.name; newV.team = oldEnt.team; newV.isPlayer = true;
    newV.tireType = cust?.tire ?? "sport";
    newV.attachModel(loaded.model);
    newV.place(oldV.pos.x, oldV.pos.y + 0.08, oldV.pos.z, yaw);
    newV.fuel = 1; newV.nitro = 1;
    if (!wasOn) newV.setEngineOff();

    this.scene.add(loaded.model.root);
    oldEnt.v = newV;
    oldEnt.model = loaded.model;
    oldEnt.damage = new VehicleDamage(loaded.model, loaded.spec, this.scene);
    loaded.model.damageCtrl = oldEnt.damage;
    oldEnt.voice = undefined;
    oldEnt.lastGear = newV.gear;
    this.cfg.carId = carId;
    setState({ selectedCar: carId });
    this.hud.carId = carId;
    this.hud.carColor = cust?.paint || loaded.spec.color;
    this.hud.message = `CARRO ATUAL: ${loaded.spec.name.toUpperCase()}`;
    setTimeout(() => { if (this.hud.message.startsWith("CARRO ATUAL:")) this.hud.message = ""; }, 2200);
    this.updateLiveEnv(true);
    A.uiClick(760, 0.07);
  }
  repaintPlayerCar(paint: string, finish?: Custom["finish"]) {
    if (!this.player || this.disposed) return;
    const spec = this.player.v.spec;
    const prev = getState().customs[spec.id] || defaultCustom(spec.color);
    const fin = finish || prev.finish || "metallic";
    const finMap: Record<string, { r: number; m: number; cc: number; ccr: number; em: number }> = {
      gloss: { r: 0.065, m: 0.18, cc: 1.0, ccr: 0.010, em: 1.28 },
      metallic: { r: 0.12, m: 0.68, cc: 1.0, ccr: 0.011, em: 1.26 },
      pearl: { r: 0.105, m: 0.52, cc: 1.0, ccr: 0.010, em: 1.26 },
      satin: { r: 0.28, m: 0.38, cc: 0.54, ccr: 0.11, em: 1.05 },
      matte: { r: 0.64, m: 0.15, cc: 0.06, ccr: 0.34, em: 0.72 },
    };
    const cfgP = finMap[fin] || finMap.metallic;
    for (const m of this.player.model.paintMats) {
      const mp = m as THREE.MeshPhysicalMaterial;
      mp.color?.set(paint);
      if ("roughness" in mp) mp.roughness = cfgP.r;
      if ("metalness" in mp) mp.metalness = cfgP.m;
      if ("clearcoat" in mp) mp.clearcoat = cfgP.cc;
      if ("clearcoatRoughness" in mp) mp.clearcoatRoughness = cfgP.ccr;
      if ("envMapIntensity" in mp) mp.envMapIntensity = cfgP.em;
      mp.needsUpdate = true;
    }
    (this.player.model as any)._reflMats = undefined;
    setState((s) => ({
      customs: { ...s.customs, [spec.id]: { ...(s.customs[spec.id] || defaultCustom(spec.color)), paint, finish: fin } },
    }));
    this.hud.carColor = paint;
    this.updateLiveEnv(true);
    A.uiClick(880, 0.05);
  }
  setPitStopOpen(open: boolean) {
    if (open && !this.pitStopOpen) {
      this.pitStopOpen = true;
      if (document.pointerLockElement === this.canvas) document.exitPointerLock?.();
      this.dragging = false;
      this.canvas.style.cursor = "grab";
      this.orbitYaw = 0.68;
      this.orbitPitch = 0.08;
      this.camZoom = 1;
      this.updateLiveEnv(true);
    } else if (!open && this.pitStopOpen) {
      this.pitStopOpen = false;
      this.canvas.style.cursor = "";
    }
  }
  setMode(mode: ShowMode) {
    this.menuUiMode = mode;
    if (mode === "menu") {
      this.orbitYaw = 0; this.orbitPitch = 0; this.camZoom = 1; this.menuView = "orbit";
      this.setDoors(false);
    } else if (mode === "garage" || mode === "custom") {
      this.orbitYaw = 0.72; this.orbitPitch = 0.08; this.camZoom = 1;
    }
    this.canvas.style.cursor = mode === "menu" ? "" : "grab";
  }
  setView(view: ShowView) {
    this.menuView = view;
    this.cabinYaw = 0; this.cabinPitch = 0;
    switch (view) {
      case "front": this.orbitYaw = Math.PI; this.orbitPitch = 0.05; this.camZoom = 0.92; break;
      case "rear": this.orbitYaw = 0; this.orbitPitch = 0.05; this.camZoom = 0.92; break;
      case "side": this.orbitYaw = Math.PI * 0.5; this.orbitPitch = 0.04; this.camZoom = 1.06; break;
      case "wheel": this.orbitYaw = 1.18; this.orbitPitch = 0.02; this.camZoom = 0.65; break;
      case "top": this.orbitYaw = 0.1; this.orbitPitch = 0.56; this.camZoom = 1.15; break;
      case "interior": this.orbitYaw = 0; this.orbitPitch = 0; this.camZoom = 1; break;
      default: this.orbitYaw = 0.72; this.orbitPitch = 0.08; this.camZoom = 1; break;
    }
  }
  setDoors(open: boolean) {
    this.menuDoors = open;
    this.player?.model.panels?.forEach((p) => (p.open = open));
  }
  setCars(cars: ShowCar[], focus = 0) {
    const target = cars[focus] || cars[0];
    if (!target || !target.id || this.disposed) return;
    const cust = target.custom ?? getState().customs[target.id];
    const sig = target.id + JSON.stringify(cust || 0);
    if (sig === this.menuCarSig && !this.pendingCarReq) return;
    this.pendingCarReq = { id: target.id, custom: cust };
    if (this.menuCarBusy) return;
    void (async () => {
      this.menuCarBusy = true;
      try {
        while (this.pendingCarReq && !this.disposed) {
          const req = this.pendingCarReq;
          this.pendingCarReq = null;
          const nextSig = req.id + JSON.stringify(req.custom || 0);
          if (nextSig === this.menuCarSig) continue;
          const keepYaw = this.menuUiMode !== "menu" ? this.orbitYaw : 0;
          const keepPitch = this.menuUiMode !== "menu" ? this.orbitPitch : 0;
          const keepZoom = this.menuUiMode !== "menu" ? this.camZoom : 1;
          await this.swapPlayerCarWithCustom(req.id, req.custom);
          this.menuCarSig = nextSig;
          this.orbitYaw = keepYaw; this.orbitPitch = keepPitch; this.camZoom = keepZoom;
          if (this.menuDoors) this.setDoors(true);
        }
      } finally {
        this.menuCarBusy = false;
      }
    })();
  }
  private async swapPlayerCarWithCustom(carId: string, custOverride?: Custom) {
    if (!this.player || this.disposed || this.replaying) return;
    const oldEnt = this.player, oldV = oldEnt.v;
    const cust = custOverride ?? getState().customs[carId];
    const loaded = await loadCar(carId, cust);
    if (this.disposed) { loaded.model.dispose(); return; }
    const patchedMats = new Set<THREE.Material>();
    loaded.model.root.traverse((o: any) => {
      if (!o.isMesh || !o.material) return;
      o.castShadow = this.st.shadows > 0;
      o.receiveShadow = true;
      const arr = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of arr) {
        if (m && (m as any).isMeshPhysicalMaterial && !m.transparent && !patchedMats.has(m)) {
          patchedMats.add(m);
          const isTire = !!(m as any)._isTireMat || /tire|tyre|tread|pneu|rubber/i.test((o.name || "") + "|" + (m.name || ""));
          patchCarWet(m, 1.0, isTire);
        }
      }
    });
    const yaw = Math.atan2(-oldV.fwd.x, -oldV.fwd.z);
    const wasOn = oldV.engineOn;
    this.scene.remove(oldEnt.model.root);
    oldEnt.model.dispose();
    oldEnt.voice?.stop();

    const newV = new Vehicle(loaded.spec, cust?.ride ?? 0);
    newV.name = oldEnt.name; newV.team = oldEnt.team; newV.isPlayer = true;
    newV.tireType = cust?.tire ?? "sport";
    newV.attachModel(loaded.model);
    newV.place(oldV.pos.x, oldV.pos.y + 0.04, oldV.pos.z, yaw);
    newV.fuel = 1; newV.nitro = 1;
    if (!wasOn || this.menuActive) newV.setEngineOff();

    this.scene.add(loaded.model.root);
    oldEnt.v = newV;
    oldEnt.model = loaded.model;
    oldEnt.damage = new VehicleDamage(loaded.model, loaded.spec, this.scene);
    loaded.model.damageCtrl = oldEnt.damage;
    oldEnt.voice = undefined;
    oldEnt.lastGear = newV.gear;
    this.cfg.carId = carId;
    this.hud.carId = carId;
    this.hud.carColor = cust?.paint || loaded.spec.color;
    this.updateLiveEnv(true);
  }
  async beginGameplay(patch: Partial<GameConfig>) {
    if (this.disposed) return;
    this.cfg = { ...this.cfg, ...patch, menuPreview: false };
    this.st = getState().settings;
    if (patch.carId && this.player && this.player.v.spec.id !== patch.carId) {
      await this.swapPlayerCarWithCustom(patch.carId);
      this.menuCarSig = patch.carId + JSON.stringify(getState().customs[patch.carId] || 0);
    }
    this.setDoors(false);
    this.menuActive = false;
    this.menuUiMode = "menu";
    this.menuCamBlend = 1.0;
    this.paused = false;
    this.onFoot = false;
    this.dragging = false;
    this.orbitYaw = 0; this.orbitPitch = 0; this.camZoom = 1;
    this.canvas.style.cursor = "";
    this.raceT = 0;
    this.driftScore = 0; this.driftCombo = 1;
    this.camMode = clamp(this.st.camera, 0, 8);
    this.atm.setWeather(this.cfg.weather === "random" && this.cfg.mp ? "cloudy" : this.cfg.weather);
    this.atm.setTime(this.cfg.time);
    this.atm.snap();
    this.hud.mode = this.cfg.mode;
    this.hud.laps = this.cfg.laps;
    this.hud.showRace = this.cfg.mode === "quick" || this.cfg.mode === "championship" || this.cfg.mode === "timetrial";
    // Limpa eventuais oponentes anteriores e gera IA na pista sem qualquer tela de carregamento se o modo exigir
    for (const ent of this.ents) {
      if (!ent.isPlayer) { this.scene.remove(ent.model.root); ent.voice?.stop(); ent.model.dispose(); }
    }
    this.ents = [this.player];
    const pv = this.player.v;
    pv.progress = 0; pv.lap = 1; pv.lapStart = 0; pv.lapTimes = []; pv.finished = false;
    pv.fuel = 1; pv.nitro = 1;
    this.player.finished = false; this.player.finishTime = 0; this.player.best = 0;
    const needAI = (this.cfg.mode === "quick" || this.cfg.mode === "championship") && !this.cfg.mp && this.cfg.aiCount > 0;
    if (needAI) {
      const rawPool = CATALOG.filter((c) => c.id !== this.cfg.carId);
      const pool = rawPool.length ? rawPool : CATALOG;
      const names = ["Kenji", "Marta", "Lukas", "Ayrton", "Sofia", "Dmitri", "Chen", "Elena"];
      const diff = this.st.difficulty;
      const skillBase = [0.82, 0.9, 0.98][diff];
      const baseFwd = pv.fwd.clone(); baseFwd.y = 0; baseFwd.normalize();
      const right = new THREE.Vector3(-baseFwd.z, 0, baseFwd.x);
      const baseYaw = Math.atan2(-baseFwd.x, -baseFwd.z);
      for (let i = 0; i < this.cfg.aiCount; i++) {
        const sp = pool[i % pool.length];
        const aiCust = sp.livery ? undefined : { ...defaultCustom(PAINTS[(i * 3 + 1) % PAINTS.length]), finish: i % 2 === 0 ? "metallic" as const : "gloss" as const };
        const loadedAI = await loadCar(sp.id, aiCust);
        if (this.disposed) { loadedAI.model.dispose(); break; }
        loadedAI.model.root.traverse((o: any) => { if (o.isMesh) { o.castShadow = this.st.shadows > 0; o.receiveShadow = true; } });
        this.scene.add(loadedAI.model.root);
        const av = new Vehicle(loadedAI.spec, 0);
        av.name = `${sp.name.split(" ")[0]} (${names[i % names.length]})`;
        av.team = 0; av.isPlayer = false; av.tireType = "sport";
        av.attachModel(loadedAI.model);
        const sideShift = i % 2 === 0 ? -3.4 : 0.4;
        const fwdShift = 6.5 + Math.floor(i / 2) * 6.5;
        const ax = pv.pos.x + baseFwd.x * fwdShift + right.x * sideShift;
        const az = pv.pos.z + baseFwd.z * fwdShift + right.z * sideShift;
        const ay = this.world.heightAt(ax, az) + 0.06;
        av.place(ax, ay, az, baseYaw);
        const dmg = new VehicleDamage(loadedAI.model, loadedAI.spec, this.scene);
        loadedAI.model.damageCtrl = dmg;
        this.ents.push({
          v: av, model: loadedAI.model, damage: dmg, ai: makeAI(clamp(skillBase * (0.93 + Math.random() * 0.1), 0.6, 1), sideShift < 0 ? -1 : 1, av.name),
          name: av.name, team: 0, id: "ai" + i, isPlayer: false, lights: [], best: 0, finishTime: 0, finished: false, place: i + 2, lastLapT: 0, spawnT: 0,
        });
      }
      this.state = "countdown"; this.countdown = 3.2;
    } else {
      this.state = "racing";
      if (!pv.engineOn) { pv.engineOn = true; pv.rpm = pv.spec.idle; pv.startFlare = 0.65; }
    }
    this.hud.state = this.state;
    A.ensureAudio(); A.applyVolumes(); this.ambient.start(); A.startMusic("race");
    this.updateLiveEnv(true);
  }
  async returnToMenu() {
    if (this.disposed) return;
    if (document.pointerLockElement === this.canvas) document.exitPointerLock?.();
    for (const ent of this.ents) {
      if (!ent.isPlayer) { this.scene.remove(ent.model.root); ent.voice?.stop(); ent.model.dispose(); }
    }
    this.ents = [this.player];
    if (this.player.damage && this.player.damage.totalDamage > 0.01) {
      await this.swapPlayerCarWithCustom(this.player.v.spec.id);
    }
    const ms = this.world.texas?.menuSpot;
    if (ms) {
      this.player.v.place(ms.x, ms.y, ms.z, ms.yaw);
    }
    this.player.v.setEngineOff();
    this.player.voice?.stop();
    this.player.voice = undefined;
    this.paused = false; this.pitStopOpen = false; this.replaying = false; this.onFoot = false; this.dragging = false;
    this.menuActive = true; this.menuUiMode = "menu"; this.menuView = "orbit";
    this.menuCamBlend = 1.0; this.menuWetBoost = 0;
    this.orbitYaw = 0; this.orbitPitch = 0; this.camZoom = 1;
    this.canvas.style.cursor = "";
    this.state = "racing"; this.hud.state = "racing";
    const st = getState();
    this.atm.setTime(st.time === "cycle" ? "golden" : st.time);
    this.atm.snap();
    this.initCamera();
    U.uWet.value = Math.max(U.uWet.value, this.menuWetBoost);
    U.uPud.value = Math.max(U.uPud.value, this.menuWetBoost * 0.85);
    this.ambient.stop();
    A.startMusic("menu");
    this.updateLiveEnv(true);
  }
  toggleEnterExit() {
    if (this.state !== "racing" && this.cfg.mode !== "free" && this.cfg.mode !== "explore") return;
    const v = this.player.v;
    const panels = this.player.model.panels;
    const fl = panels?.find((p) => p.name === "fl");
    if (!this.onFoot) {
      if (v.speedKmh > 18) { this.hud.message = "REDUZA PARA SAIR DO CARRO"; setTimeout(() => (this.hud.message = ""), 1400); return; }
      if (fl?.jammed && !panels?.some((p) => (p.name === "fr" || p.name === "rl" || p.name === "rr") && !p.jammed)) {
        this.hud.message = "PORTAS EMPERRADAS PELO DANO"; setTimeout(() => (this.hud.message = ""), 1600);
      }
      if (fl) fl.open = true;
      this.onFoot = true;
      this.footPos.copy(v.pos).addScaledVector(v.right, -(this.player.model.width * 0.72 + 0.35));
      this.footPos.y = this.world.heightAt(this.footPos.x, this.footPos.z) + 1.58;
      this.footYaw = Math.atan2(-v.fwd.x, -v.fwd.z);
      A.uiClick(540, 0.05);
    } else {
      const d = Math.hypot(this.footPos.x - v.pos.x, this.footPos.z - v.pos.z);
      if (d < 5.5) {
        this.onFoot = false;
        if (fl) fl.open = false;
        A.uiClick(640, 0.05);
      } else {
        this.hud.message = "APROXIME-SE DO CARRO (F)"; setTimeout(() => (this.hud.message = ""), 1200);
      }
    }
  }
  toggleIgnition() {
    if (!this.player || this.onFoot || this.state === "loading" || this.state === "replay") return;
    const v = this.player.v;
    A.ensureAudio();
    if (!this.player.voice) {
      this.player.voice = new A.EngineVoice(v.spec.sound, false, v.spec.soundPack, v.spec.id, v.spec.soundProfile);
      this.player.lastGear = v.gear;
    }
    if (!v.engineOn && v.cranking <= 0) {
      v.startEngine();
      this.player.voice.playStart();
      this.keyHintT = 0;
    } else if (v.engineOn) {
      if (v.speedKmh < 3.5) {
        v.setEngineOff();
        this.player.voice.playStop();
      } else {
        this.hud.message = "PARE O CARRO PARA DESLIGAR A CHAVE";
        setTimeout(() => { if (this.hud.message === "PARE O CARRO PARA DESLIGAR A CHAVE") this.hud.message = ""; }, 1300);
      }
    }
  }
  togglePanels() {
    const panels = this.player?.model.panels; if (!panels?.length) return;
    if (this.onFoot) {
      const anyOpen = panels.some((p) => p.open);
      panels.forEach((p) => (p.open = !anyOpen));
    } else {
      const modes = ["all", "hood", "trunk", "closed"] as const;
      this.doorsCycle = (this.doorsCycle + 1) % modes.length;
      const m = modes[this.doorsCycle];
      panels.forEach((p) => { p.open = m === "all" ? (p.name !== "hood" && p.name !== "trunk") : m === "hood" ? p.name === "hood" : m === "trunk" ? p.name === "trunk" : false; });
    }
    A.uiClick(580, 0.04);
  }
  togglePanelByIndex(i: number) {
    const panels = this.player?.model.panels; if (!panels || !panels[i]) return;
    panels[i].open = !panels[i].open;
    A.uiClick(580, 0.04);
  }
  setInputs(p: Partial<typeof this.touch>) { Object.assign(this.touch, p); }

  // ------------------------------------------------------------------ entrada
  readInputs(dt: number): Inputs {
    const k = this.keys, st = this.st; const i = noInput();
    let steerT = 0, thr = 0, brk = 0;
    if (k.ArrowLeft || k.KeyA) steerT -= 1; if (k.ArrowRight || k.KeyD) steerT += 1;
    const kt = k.ArrowUp || k.KeyW ? 1 : 0; this.kbThr += clamp(kt - this.kbThr, -12 * dt, 7.4 * dt); thr = this.kbThr;
    const kb = k.ArrowDown || k.KeyS ? 1 : 0; this.kbBrk += clamp(kb - this.kbBrk, -14 * dt, 9.5 * dt); brk = this.kbBrk;
    i.handbrake = !!k.Space;
    i.nitro = !!(k.ShiftLeft || k.ShiftRight || k.KeyN);
    // teclado progressivo e preciso: micro-ajustes suaves em reta de alta velocidade e retorno ágil no contra-esterço
    const ret = steerT === 0 || Math.sign(steerT) !== Math.sign(this.steerSmooth);
    const spdNow = this.player?.v ? Math.abs(this.player.v.speed) : 0;
    const turnRate = (ret ? 14.5 : (6.6 + st.sens * 5.2) * lerp(1.0, 0.76, smoothstep(18, 85, spdNow))) * dt;
    this.steerSmooth += clamp(steerT - this.steerSmooth, -turnRate, turnRate);
    let steer = this.steerSmooth;
    // gamepad / volante
    const pads = navigator.getGamepads ? navigator.getGamepads() : []; const pad = pads && Array.from(pads).find((p) => p && p.connected);
    if (pad && (st.input !== "keyboard" || true)) {
      const dz = st.deadzone; let ax = pad.axes[0] || 0; ax = Math.abs(ax) < dz ? 0 : (ax - Math.sign(ax) * dz) / (1 - dz);
      if (Math.abs(ax) > 0.02) steer = clamp(ax * (0.6 + st.sens * 0.8), -1, 1);
      if (st.input === "wheel") { const a2 = pad.axes[2], a1 = pad.axes[1]; if (a2 !== undefined && a2 !== 0) thr = Math.max(thr, clamp((1 - a2) / 2, 0, 1)); if (a1 !== undefined && pad.axes.length > 2 && a1 !== 0) brk = Math.max(brk, clamp((1 - a1) / 2, 0, 1)); }
      const rt = pad.buttons[7]?.value || 0, lt = pad.buttons[6]?.value || 0; thr = Math.max(thr, rt); brk = Math.max(brk, lt);
      if (pad.buttons[0]?.pressed) i.handbrake = true;
      if (pad.buttons[1]?.pressed) i.nitro = true;
      const edge = (n: number) => { const p = !!pad.buttons[n]?.pressed; const r = p && !this.gamepadPrev[n]; this.gamepadPrev[n] = p; return r; };
      if (edge(5)) this.pendingUp = true; if (edge(4)) this.pendingDown = true; if (edge(3)) this.cycleCam(1); if (edge(9)) this.togglePause(); if (edge(2)) this.resetCar();
    }
    // toque
    if (this.touch.active) { if (Math.abs(this.touch.steer) > 0.01) steer = this.touch.steer; thr = Math.max(thr, this.touch.throttle); brk = Math.max(brk, this.touch.brake); if (this.touch.handbrake) i.handbrake = true; if (this.touch.nitro) i.nitro = true; }
    if (st.tilt && Math.abs(this.tiltSteer) > 0.03) steer = this.tiltSteer;
    i.steer = clamp(steer, -1, 1); i.throttle = thr; i.brake = brk;
    i.shiftUp = this.pendingUp; i.shiftDown = this.pendingDown; this.pendingUp = false; this.pendingDown = false;
    return i;
  }

  // ------------------------------------------------------------------ loop
  loop = (now: number) => {
    if (this.disposed) return; this.raf = requestAnimationFrame(this.loop);
    const target = this.st.fps > 0 && this.st.fps < 58 ? 1000 / this.st.fps : 0; const rawDt = now - this.last;
    if (target && rawDt < target - 2) return;
    this.last = now; const dt = Math.min(0.035, Math.max(0.001, rawDt / 1000));
    this.fpsAcc += rawDt; this.fpsN++; if (this.fpsAcc > 500) { this.fps = Math.round((this.fpsN * 1000) / this.fpsAcc); this.fpsAcc = 0; this.fpsN = 0; this.adaptRes(); }
    this.frame++; U.uTime.value += dt;
    if (!this.paused) this.update(dt);
    else this.renderOnly(dt);
  };
  private adaptRes() {
    const tf = this.st.fps > 0 ? this.st.fps : 60; this.dynT++;
    const baseVol = this.st.quality === "low" ? 0 : this.st.quality === "medium" ? 5 : this.st.quality === "high" ? 6 : 8;
    if (this.fps < 44 && this.dynT > 1) {
      this.post?.setAoEnabled(false);
      if (this.post && baseVol > 0) this.post.volSamples = this.fps < 34 ? 0 : Math.min(baseVol, 4);
      this.dynLodScale = Math.max(0.55, this.dynLodScale - 0.12);
    } else if (this.fps > 52 && this.dynT > 5) {
      this.post?.setAoEnabled((this.st.quality === "ultra" || this.st.quality === "cinematic") && (this.st.visualFx?.aoIntensity ?? 0) > 0.02);
      if (this.post) this.post.volSamples = baseVol;
      this.dynLodScale = Math.min(1, this.dynLodScale + 0.06);
    }
    if (!this.st.dynRes) return;
    if (this.fps < tf * 0.80 && this.dynT > 1) {
      const step = this.fps < 32 ? 0.10 : 0.07;
      if (this.dynScale > 0.62) { this.dynScale = Math.max(0.62, this.dynScale - step); this.resize(); }
      this.dynT = 0;
    } else if (this.fps > tf * 0.94 && this.dynT > 5) {
      if (this.dynScale < 1) { this.dynScale = Math.min(1, this.dynScale + 0.05); this.resize(); }
      this.dynT = 0;
    }
  }

  update(dt: number) {
    this.st = getState().settings;
    const st = this.st, w = this.world, atm = this.atm; const p = this.player; const mp = this.cfg.mp;
    const replaying = this.state === "replay";
    // estado da corrida
    if (this.state === "countdown") { this.countdown -= dt; if (this.countdown <= 0) { this.state = "racing"; this.raceT = 0; this.hud.countdown = "GO"; setTimeout(() => (this.hud.countdown = ""), 900); this.ents.forEach((e) => { e.v.lapStart = 0; }); } else this.hud.countdown = String(Math.ceil(this.countdown - 0.6) > 0 ? Math.ceil(this.countdown - 0.6) : "");
      if (mp && mp.startAt) { const rem = (mp.startAt - Date.now()) / 1000; if (rem > 0) this.countdown = Math.max(0.0, rem) + 0.6; } }
    if (!replaying) {
      const inp = this.readInputs(dt); const assists = { abs: st.abs, tcs: st.tcs, esc: st.esc, assist: st.assist * (this.cfg.mode === "drift" ? 0.9 : 0.6), auto: st.auto };
      const env = { world: w, wet: atm.wet, pud: atm.pud, temp: w.def.temp };
      const go = this.state === "racing" || this.state === "finished";
      if (go && this.state === "racing") this.raceT += dt;
      if (this._othersBuf.length !== this.ents.length) this._othersBuf = this.ents.map((e) => e.v);
      else for (let oi = 0; oi < this.ents.length; oi++) this._othersBuf[oi] = this.ents[oi].v;
      const others = this._othersBuf;
      for (const e of this.ents) {
        if (e.remote) { this.updateRemote(e, dt); continue; }
        let i: Inputs;
        if (e.isPlayer) {
          if (this.menuActive) {
            i = { ...noInput(), brake: 0.35 };
          } else if (this.onFoot) {
            i = { ...noInput(), brake: 0.7, handbrake: true };
            const turn = (this.keys.ArrowLeft || this.keys.KeyA ? 1 : 0) - (this.keys.ArrowRight || this.keys.KeyD ? 1 : 0);
            const walk = (this.keys.ArrowUp || this.keys.KeyW ? 1 : 0) - (this.keys.ArrowDown || this.keys.KeyS ? 1 : 0);
            this.footYaw += turn * 2.2 * dt;
            const wf = new THREE.Vector3(-Math.sin(this.footYaw), 0, -Math.cos(this.footYaw));
            this.footPos.addScaledVector(wf, walk * (this.keys.ShiftLeft ? 5.8 : 3.2) * dt);
            this.footPos.y = w.heightAt(this.footPos.x, this.footPos.z) + 1.58;
          } else if (this.pitStopOpen && inp.throttle < 0.35) {
            i = { ...noInput(), brake: 0.9, handbrake: true };
          } else {
            i = this.state === "countdown" ? { ...noInput(), steer: inp.steer, throttle: 0, brake: 1, handbrake: true } : this.state === "finished" ? { ...noInput(), brake: 0.3 } : inp; if (this.state === "finished") { const a = aiDrive(e.v, (e as any)._ap || ((e as any)._ap = makeAI(0.85, 0, "auto")), w, others, dt, atm.wet, atm.pud, true, 0); i = a; }
            if (!e.v.engineOn && e.v.cranking <= 0 && inp.throttle > 0.22 && this.state === "racing") {
              this.toggleIgnition();
            } else {
              this.keyHintT = Math.max(0, this.keyHintT - dt);
            }
          }
        }
        else i = aiDrive(e.v, e.ai!, w, others, dt, atm.wet, atm.pud, go, 0);
        // LOD físico para IA distante (>160m): 1 passo simplificado alternado
        const distSqP = e.isPlayer ? 0 : e.v.pos.distanceToSquared(p.v.pos);
        if (e.isPlayer || distSqP < 25600 || ((this.frame + this.ents.indexOf(e)) & 1) === 0) {
          e.v.step(e.isPlayer || distSqP < 25600 ? dt : dt * 2, i, env, e.isPlayer ? assists : { abs: true, tcs: true, esc: true, assist: 0.5, auto: true });
        }
        if (this.state === "countdown" && e.isPlayer) e.v.rpm = lerp(e.v.rpm, e.v.spec.idle + inp.throttle * (e.v.spec.redline * 0.7), 0.1);
        if (e.isPlayer || distSqP < 48400) this.collide(e, dt);
        this.track(e);
      }
      this.vehicleCollisions();
      if (mp) this.netSend(dt);
      this.recordReplay(dt);
      if (this.cfg.mode === "drift") this.driftLogic(dt);
    } else this.updateReplay(dt);
    this.simT += dt;
    // atmosfera e sombras de nuvens sincronizadas
    U.uCloudFlow.value.set(U.uTime.value * 0.012, U.uTime.value * 0.004);
    const camv = this.camVel;
    const pidx = w.query(p.v.pos.x, p.v.pos.z, this.tmpQ);
    const tn = pidx.i >= 0 && pidx.d < w.road.hw + 3 ? w.tunnelAt(pidx.idx) : 0; this.tunnelF = damp(this.tunnelF, tn, 6, dt);
    if (this.menuActive) {
      const gst = getState();
      const wantTime = gst.time === "cycle" ? "golden" : gst.time;
      if (this._lastMenuTime && this._lastMenuTime !== wantTime) { this.atm.setTime(wantTime); this.atm.snap(); }
      this._lastMenuTime = wantTime;
      if (this._lastMenuWeather && this._lastMenuWeather !== gst.weather) { this.atm.setWeather(gst.weather); }
      this._lastMenuWeather = gst.weather;
    }
    if (!this.menuActive && this.menuWetBoost > 0) this.menuWetBoost = Math.max(0, this.menuWetBoost - dt * 0.14);
    const shadowDue = st.shadows > 0 && (
      !this.menuActive || this.frame <= 4 || this.dragging || (this.frame & 7) === 0
    );
    this.renderer.shadowMap.needsUpdate = shadowDue;
    atm.setVisualFx(st.visualFx);
    atm.update(dt, this.camera, p.v.pos, camv, { sunVisible: 1, tunnel: this.tunnelF, updateCsm: false });
    if (this.menuWetBoost > 0.004) {
      U.uWet.value = Math.max(U.uWet.value, this.menuWetBoost);
      U.uPud.value = Math.max(U.uPud.value, this.menuWetBoost * 0.85);
    }
    const tf = this.tunnelF; this.scene.environmentIntensity *= 1 - 0.86 * tf; atm.hemi.intensity *= 1 - 0.7 * tf; atm.giBounce.intensity *= 1 - 0.85 * tf; if (this.scene.fog) (this.scene.fog as THREE.FogExp2).density *= 1 + tf * 0.4;
    if (tf > 0.02) {
      this.fillLight.color.setHex(0xffd9a0);
      this.fillLight.distance = 36;
      this.fillLight.intensity = tf * 40;
      this.fillLight.position.copy(p.v.pos).add(this._fillOff);
    } else if ((this.menuActive && (this.menuView === "interior" || this.menuDoors)) || (!this.menuActive && this.camMode === 6)) {
      this.fillLight.color.setHex(0xebf2fa);
      this.fillLight.distance = 3.6;
      this.fillLight.intensity = this.menuActive ? 3.2 : 1.5;
      p.model.root.updateMatrixWorld(true);
      this._vTmp1.set(0, p.model.eye.y + 0.14, p.model.eye.z - 0.10).applyMatrix4(p.model.root.matrixWorld);
      this.fillLight.position.copy(this._vTmp1);
    } else {
      this.fillLight.intensity = 0;
    }
    this.camera.updateMatrixWorld();
    this.camera.getWorldDirection(this.camFwdTmp);
    // Só captura cubemap ao vivo após os mapas de sombra/render inicial terem rodado (evita texturas não inicializadas no frame 0)
    if (this.frame === 2) this.updateLiveEnv(true);
    const effCloudU = clamp(Math.max(atm.cur.cloud, lerp(atm.cur.cloud, 0.88, st.visualFx?.cloudyDiffuse ?? 0)), 0, 1);
    this.dust?.update(this.simT, this.camera.position, atm.sunDir, atm.sunColor, effCloudU, (st.visualFx?.volumetricDensity ?? 0.65) * (1 - tf), atm.night, atm.cur.wind);
    this.projMat.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projMat);
    const optArgs = {
      frustum: this.frustum, fov: this.camera.fov, aspect: this.camera.aspect, speed: Math.abs(p.v.speed),
      lodScale: this.dynLodScale, viewDistMul: clamp(st.viewDist * this.dynLodScale, 0.45, 1.4), sunDir: atm.sunDir,
      carPos: p.v.pos, carFwd: p.v.fwd, carHalfW: Math.max(0.95, p.model.width * 0.54), carHalfL: Math.max(2.1, p.model.length * 0.54),
    };
    this.particles.groundY = w.heightAt(p.v.pos.x, p.v.pos.z);
    this.world.update(dt, this.camera.position, this.camFwdTmp, optArgs);
    this.scenery.update(dt, this.camera.position, this.frustum, this.tunnelF, this.camFwdTmp, optArgs);
    this.scenery.setNight(clamp(atm.night * 1.2 + atm.cur.rain * 0.2 * atm.daylight * 0, 0, 1), atm.wet);
    // Sincroniza acúmulo sutil de areia/poeira nas laterais, baixo e rodas + tremor/faíscas em aterrissagens de lugar alto
    for (const e of this.ents) {
      let dmList = (e.model as any)._dirtMats as any[] | undefined;
      if (!dmList) {
        dmList = [];
        const seen = new Set<any>();
        e.model.root.traverse((o: any) => {
          if (!o.isMesh || !o.material) return;
          const ms = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of ms) { if (m && m._carDirtU && !seen.has(m)) { seen.add(m); dmList!.push(m); } }
        });
        (e.model as any)._dirtMats = dmList;
      }
      const baseY = e.isPlayer
        ? w.heightAt(e.v.pos.x, e.v.pos.z)
        : (e.v.wheels[0].hg + e.v.wheels[1].hg + e.v.wheels[2].hg + e.v.wheels[3].hg) * 0.25;
      if (e.isPlayer || e.v.pos.distanceToSquared(this.camera.position) < 40000) {
        for (let di = 0; di < dmList.length; di++) {
          dmList[di]._carDirtU.value = e.v.dirt;
          dmList[di]._carBaseYU.value = baseY;
        }
      }
      const prevLp = (e as any)._prevLp || 0;
      if (e.v.landingPower > 0.16 && prevLp <= 0.16) {
        const lp = e.v.landingPower;
        if (e.isPlayer) {
          this.shake = Math.max(this.shake, clamp(lp * 1.15, 0.28, 1.0));
          A.sfxCollision(clamp(lp * 0.85, 0.15, 1.0));
        }
        const spCnt = Math.round(10 + lp * 24);
        for (let si = 0; si < spCnt; si++) {
          this.particles.spawn(
            "spark",
            e.v.pos.x + (Math.random() - 0.5) * e.v.spec.body.W * 0.7,
            baseY + 0.08 + Math.random() * 0.10,
            e.v.pos.z + (Math.random() - 0.5) * e.v.spec.body.L * 0.7,
            e.v.vel.x * 0.45 + (Math.random() - 0.5) * 9,
            1.4 + Math.random() * 3.8 * lp,
            e.v.vel.z * 0.45 + (Math.random() - 0.5) * 9,
            0.95 + Math.random() * 0.5, 1.0
          );
        }
      }
      (e as any)._prevLp = e.v.landingPower;
    }
    // faróis + frustum culling & LOD de veículos distantes (só renderiza quem está à frente ou próximo)
    const wantLights = this.manualLights ?? (atm.night > 0.25 || tf > 0.3 || atm.cur.rain > 0.5 || atm.cur.fog > 2.8 || atm.daylight < 0.6); this.headlight = wantLights;
    for (const e of this.ents) {
      if (!e.isPlayer) {
        const dSq = e.v.pos.distanceToSquared(this.camera.position);
        const vis = dSq < 384400 && (dSq < 1800 || this.frustum.containsPoint(e.v.pos));
        e.model.root.visible = vis;
        const wantCast = vis && dSq < 7225 && this.st.shadows > 0;
        if ((e as any)._castSh !== wantCast) {
          (e as any)._castSh = wantCast;
          e.model.root.traverse((o: any) => { if (o.isMesh && !e.model.glassMats.includes(Array.isArray(o.material) ? o.material[0] : o.material)) o.castShadow = wantCast; });
        }
      }
      const on = e.isPlayer ? wantLights : wantLights; const hm = e.model.headMats; const b = on ? (e.isPlayer || e.ai || e.remote ? 1 : 0) : 0;
      hm.forEach((m, k) => {
        const dmgBroken = e.damage?.brokenHead[k % 2];
        const blink = dmgBroken ? (Math.sin(U.uTime.value * 31 + k) > 0.9 ? 0.35 : 0) : 1;
        m.emissiveIntensity = lerp(m.emissiveIntensity, (0.15 + b * (1.3 + atm.night * 1.6)) * blink, 0.2);
      });
      const braking = e.v.brake > 0.2 || (e.v.gear < 0 && e.v.throttle > 0.1) ? 1 : 0;
      const parkTail = this.menuActive && e.isPlayer ? 0.95 : 0;
      e.model.tailMats.forEach((m, k) => {
        const dmgBroken = e.damage?.brokenTail[k % 2];
        m.emissiveIntensity = lerp(m.emissiveIntensity, dmgBroken ? 0.02 : (0.25 + (on ? 0.8 : 0) + parkTail + braking * (1.5 + atm.night * 1.8)), 0.3);
      });
      stepPanels(e.model.panels, dt, w.colliders, e.model.root);
      e.damage?.updateDebris(dt, w.heightAt);
    }
    // modelo 3D sincronizado antes dos faróis para eliminar tremedeira em alta velocidade
    for (const e of this.ents) { if (!e.remote && !replaying) e.v.sync(e.model); this.animateCar(e, dt); }
    for (const e of this.ents) e.model.root.updateMatrixWorld(true);
    this.updateSpots(wantLights);
    this.effects(dt);
    this.updateCamera(dt); this.updateSunScreen();
    if (shadowDue) atm.syncShadowCamera(this.camera);
    this.updateLiveEnv();
    this.updateMirror();
    if (!this.menuActive) this.updateAudio(dt);
    this.render(dt);
    this.updateHud(dt);
  }
  private renderOnly(dt: number) {
    this.st = getState().settings;
    if (this.player && this.atm) {
      const vfx = this.st.visualFx;
      const sig = `${this.st.visualPreset}:${this.atm.u.toFixed(3)}:${vfx.cloudyDiffuse.toFixed(2)}:${vfx.coldGrading.toFixed(2)}:${vfx.wetReflections.toFixed(2)}:${vfx.sunIntensity.toFixed(2)}:${vfx.sunTemp.toFixed(0)}:${vfx.giIntensity.toFixed(2)}:${vfx.cloudShadows.toFixed(2)}`;
      const fxChanged = !!(this as any)._fxSig && (this as any)._fxSig !== sig;
      const pauseShadow = this.st.shadows > 0 && (fxChanged || this.frame <= 4 || (this.frame & 7) === 0);
      this.renderer.shadowMap.needsUpdate = pauseShadow;
      this.atm.setVisualFx(vfx);
      this.atm.update(0, this.camera, this.player.v.pos, this.camVel, { sunVisible: 1, tunnel: this.tunnelF, updateCsm: pauseShadow });
      const tf = this.tunnelF;
      this.scene.environmentIntensity *= 1 - 0.86 * tf;
      this.atm.hemi.intensity *= 1 - 0.7 * tf;
      this.atm.giBounce.intensity *= 1 - 0.85 * tf;
      const effCloudP = clamp(Math.max(this.atm.cur.cloud, lerp(this.atm.cur.cloud, 0.88, vfx?.cloudyDiffuse ?? 0)), 0, 1);
      this.dust?.update(this.simT, this.camera.position, this.atm.sunDir, this.atm.sunColor, effCloudP, (vfx?.volumetricDensity ?? 0.65) * (1 - tf), this.atm.night, 0);
      this.updateSunScreen();
      if (fxChanged) this.updateLiveEnv(true);
      (this as any)._fxSig = sig;
    }
    this.render(dt * 0);
  }

  // ------------------------------------------------------------------ corrida: progresso
  private track(e: Entity) {
    const w = this.world, N = w.road.n; const q = w.query(e.v.pos.x, e.v.pos.z, this.tmpQ); if (q.i < 0) { return; }
    const idx = q.idx; const v = e.v; const prev = v.idx;
    if (this.state === "racing" || this.state === "finished") {
      let d = idx - prev; if (d > N / 2) d -= N; if (d < -N / 2) d += N;
      if (prev > N * 0.85 && idx < N * 0.15 && d > 0) { // cruzou a linha
        if (v.progress > N * 0.5 || v.lap === 0) {
          const lt = this.raceT - v.lapStart; if (v.lap > 0 || true) { v.lapTimes.push(lt); }
          if (v.lap >= 1) { if (e.best === 0 || lt < e.best) e.best = lt; if (e.isPlayer) { this.hud.last = lt; const bl = getState().profile.bestLaps[this.cfg.trackId]; if (!bl || lt < bl) { setState((s) => ({ profile: { ...s.profile, bestLaps: { ...s.profile.bestLaps, [this.cfg.trackId]: lt } } })); this.hud.message = "NOVO RECORDE DE VOLTA"; setTimeout(() => (this.hud.message = ""), 2400); } } }
          v.lap++; v.lapStart = this.raceT; v.progress = 0;
          if (this.cfg.mode !== "free" && this.cfg.mode !== "explore" && this.cfg.mode !== "drift" && v.lap > this.cfg.laps && !e.finished) { e.finished = true; e.finishTime = this.raceT; v.finished = true; if (e.isPlayer) this.onPlayerFinish(); }
        }
      }
      if (d > 0) v.progress += d;
    }
    v.idx = idx; v.lastIdx = prev;
  }
  private onPlayerFinish() {
    this.state = "finished"; this.hud.state = "finished"; this.hud.message = "CORRIDA FINALIZADA";
    if (this.cfg.mode === "timetrial") { if (document.pointerLockElement === this.canvas) document.exitPointerLock?.(); this.canvas.style.cursor = ""; setTimeout(() => this.finishRace(), 1500); return; }
    if (document.pointerLockElement === this.canvas) document.exitPointerLock?.(); this.canvas.style.cursor = "";
    setTimeout(() => this.finishRace(), 7000);
  }
  finishRace() {
    if (this.resultsSent) return; this.resultsSent = true; this.board();
    const rows = this.scoreboard.slice().sort((a, b) => a.pos - b.pos);
    const prof = getState().profile; const myPos = rows.find((r) => r.isPlayer)?.pos || 1;
    const xp = Math.round(120 + (rows.length - myPos) * 80); const nx = prof.xp + xp; setState({ profile: { ...prof, xp: nx % 1000, level: prof.level + Math.floor(nx / 1000), credits: prof.credits + xp * 12, races: prof.races + 1, wins: prof.wins + (myPos === 1 ? 1 : 0), bestLaps: getState().profile.bestLaps, champ: getState().profile.champ } });
    this.onFinish?.(rows);
  }
  private board(): ScoreRow[] {
    const N = this.world.road.n; const rows: ScoreRow[] = this.ents.map((e) => ({ id: e.id, name: e.name, team: e.team, pos: 0, lap: Math.min(this.cfg.laps, Math.max(1, e.v.lap)), progress: e.finished ? 1e9 - e.finishTime : e.v.lap * N + e.v.idx, gap: 0, isPlayer: e.isPlayer, finished: e.finished, time: e.finishTime, best: e.best, speed: e.v.speedKmh }));
    rows.sort((a, b) => b.progress - a.progress); rows.forEach((r, i) => (r.pos = i + 1));
    if (rows.length) { const lead = rows[0]; rows.forEach((r) => { r.gap = r.finished ? 0 : (lead.progress - r.progress) * this.world.road.ds / Math.max(20, lead.speed / 3.6 + 20); }); }
    this.scoreboard = rows; this.ents.forEach((e) => { e.place = rows.find((r) => r.id === e.id)!.pos; }); return rows;
  }

  // ------------------------------------------------------------------ drift
  private driftLogic(dt: number) {
    const v = this.player.v; const sl = Math.abs(v.slipDeg);
    if (v.speedKmh > 35 && sl > 12 && v.offroad < 0.3) { this.driftT = 0; this.driftScore += (sl * 0.06 + v.speedKmh * 0.015) * this.driftCombo * dt * 10; this.driftCombo = Math.min(8, this.driftCombo + dt * 0.35); }
    else { this.driftT += dt; if (this.driftT > 1.6) { this.driftCombo = 1; } }
    if (v.collisionPower > 0.4) { this.driftScore *= 0.7; this.driftCombo = 1; }
  }

  // ------------------------------------------------------------------ colisões
  private collide(e: Entity, dt: number) {
    const v = e.v, w = this.world; const L = v.spec.body.L, W = v.spec.body.W;
    const r = W * 0.43;
    const spd = Math.hypot(v.vel.x, v.vel.z);
    const steps = Math.min(4, Math.max(1, Math.ceil((spd * dt) / 0.42)));
    const endPos = this._cTmp1.copy(v.pos);
    const startPos = this._cTmp2.copy(endPos).addScaledVector(v.vel, -dt);
    const baseP = this._cTmp3;
    const c = this._cTmp4;
    const hitPt = this._cTmp5;
    const offsets = [-0.35, -0.11, 0.11, 0.35];
    let bestImpPen = 0;
    const bestImpN = this._vTmp5.set(0, 0, 0);
    const bestHitPos = this._vTmp6.set(0, 0, 0);
    for (let st = 1; st <= steps; st++) {
      const f = st / steps;
      if (st < steps) baseP.copy(startPos).lerp(endPos, f);
      let hitStep = false;
      for (let pass = 0; pass < 4; pass++) {
        let moved = false;
        for (const s of offsets) {
          const base = st < steps ? baseP : v.pos;
          c.copy(base).addScaledVector(v.fwd, s * L);
          w.colliders.test(c.x, c.z, r, (cx, cz, cr, kind = 0) => {
            if (kind === 1) {
              // Pedra pequena: gera solavanco realista na suspensão da roda próxima sem lançar o carro
              hitPt.set(cx, v.pos.y, cz);
              let bestW = 0, bestD = 1e9;
              for (let wi = 0; wi < 4; wi++) {
                const wd = v.wheels[wi].center.distanceToSquared(hitPt);
                if (wd < bestD) { bestD = wd; bestW = wi; }
              }
              v.wheelBump[bestW] = Math.max(v.wheelBump[bestW], clamp(cr * 0.16, 0.04, 0.11));
              if (e.isPlayer && spd > 5 && Math.random() < 0.35) this.shake = Math.max(this.shake, clamp(spd / 75, 0.05, 0.22));
              return;
            }
            c.copy(base).addScaledVector(v.fwd, s * L);
            let dx = c.x - cx, dz = c.z - cz;
            let d = Math.hypot(dx, dz);
            if (d < 0.05) {
              dx = -v.vel.x; dz = -v.vel.z;
              d = Math.hypot(dx, dz) || 1;
            }
            const nx = dx / d, nz = dz / d;
            const pen = cr + r - d;
            if (pen <= 0) return;
            const pushAmt = Math.min(pen + 0.015, 1.8);
            base.x += nx * pushAmt; base.z += nz * pushAmt;
            if (st < steps) { endPos.x += nx * pushAmt; endPos.z += nz * pushAmt; }
            moved = true; hitStep = true;
            if (pen > bestImpPen) {
              bestImpPen = pen;
              bestImpN.set(nx, 0, nz);
              bestHitPos.set(c.x - nx * r, v.pos.y, c.z - nz * r);
            }
          });
        }
        if (!moved) break;
      }
      if (hitStep) {
        if (st < steps) v.pos.copy(endPos);
        break;
      }
    }
    if (bestImpPen > 0) {
      const imp = v.bump(bestHitPos, bestImpN, 0.0);
      v.vel.y = Math.min(v.vel.y, 0.04);
      v.visPitch = clamp(v.visPitch - bestImpN.dot(v.fwd) * clamp(imp / 36, 0, 0.085), -0.095, 0.095);
      if (imp > 2.2) {
        this.hit(e, imp, bestHitPos);
        e.damage?.applyImpact(bestHitPos, bestImpN, imp);
        if (e.damage) e.v.wheelBent = [...e.damage.wheelBend];
      } else if (spd > 7) {
        for (let k = 0; k < 4; k++) {
          this.particles.spawn("spark", bestHitPos.x, bestHitPos.y + 0.1, bestHitPos.z, v.vel.x * 0.4 + (Math.random() - 0.5) * 6, 1.2 + Math.random() * 2.5, v.vel.z * 0.4 + (Math.random() - 0.5) * 6, 0.9, 1);
        }
      }
    }
    {
      const g = w.heightAt(v.pos.x, v.pos.z);
      const minY = g + v.spec.cgH * 0.42;
      if (v.pos.y < minY) { v.pos.y = minY; if (v.vel.y < 0) v.vel.y = 0; }
      if (!isFinite(v.pos.x + v.pos.y + v.pos.z + v.vel.x)) v.respawn(w, v.idx);
    }
    // muretas laterais e paredes de túneis (sem atravessar nem quicar para longe)
    const q = w.query(v.pos.x, v.pos.z, this.tmpQ); if (q.i >= 0) {
      const hw = w.road.hw; const tun = w.road.tunRaw[q.i] > 0;
      const lim = hw + (tun ? 1.05 : 0.7) - W * 0.45;
      const side = q.lat > 0 ? 1 : -1; const rail = w.road.rail[q.i] & (side > 0 ? 1 : 2);
      if ((rail || tun) && Math.abs(q.lat) > lim && Math.abs(q.lat) < hw + 6.5) {
        const tx = w.road.tx[q.i], tz = w.road.tz[q.i]; const nx = -tz * side, nz = tx * side; const n = new THREE.Vector3(-nx, 0, -nz);
        const over = Math.min(Math.abs(q.lat) - lim + 0.015, 0.45);
        v.pos.x += n.x * over; v.pos.z += n.z * over;
        const hitAt = new THREE.Vector3(v.pos.x + nx * W * 0.5, v.pos.y, v.pos.z + nz * W * 0.5);
        const imp = v.bump(hitAt, n, 0.0);
        v.vel.y = Math.min(v.vel.y, 0.04);
        if (imp > 1.2) { this.hit(e, imp, hitAt); v.vel.multiplyScalar(0.96); e.damage?.applyImpact(hitAt, n, imp); if (e.damage) v.wheelBent = [...e.damage.wheelBend]; }
        else if (spd > 7) {
          for (let sk = 0; sk < 3; sk++) this.particles.spawn("spark", hitAt.x, hitAt.y, hitAt.z, v.vel.x * 0.45 + (Math.random() - 0.5) * 6, 1.0 + Math.random() * 2.5, v.vel.z * 0.45 + (Math.random() - 0.5) * 6, 0.9, 1);
        }
      }
      // quedas e limites do mapa aberto 24 x 14 km (permite explorar dunas, vales e estradas livremente)
      const gHere = w.heightAt(v.pos.x, v.pos.z); const b = w.bounds;
      if (v.pos.y < gHere - 8 || v.pos.x < b.x0 + 25 || v.pos.x > b.x1 - 25 || v.pos.z < b.z0 + 25 || v.pos.z > b.z1 - 25) { if (e.isPlayer) this.resetCar(); else v.respawn(w, q.idx); }
    } else {
      const g = w.terrainAt(v.pos.x, v.pos.z); const b = w.bounds;
      if (v.pos.y < g - 8 || v.pos.x < b.x0 + 25 || v.pos.x > b.x1 - 25 || v.pos.z < b.z0 + 25 || v.pos.z > b.z1 - 25) { if (e.isPlayer) this.resetCar(); else v.respawn(w, v.idx); }
    }
    if (w.waterY != null && v.pos.y < w.waterY + 0.1) { const gd = w.waterY - w.heightAt(v.pos.x, v.pos.z); if (gd > 0.3) { v.vel.multiplyScalar(1 - 1.8 * dt); if (e.isPlayer && Math.random() < 0.3) this.particles.spawn("spray", v.pos.x, w.waterY + 0.2, v.pos.z, (Math.random() - 0.5) * 3, 2 + Math.random() * 3, (Math.random() - 0.5) * 3, 1.5); } if (gd > 2.6) { if (e.isPlayer) this.resetCar(); else v.respawn(w, v.idx); } }
    // capotamento: recupera automaticamente se capotar devagar
    if (v.upv.y < 0.35 && v.speedKmh < 30) { v.flipped += dt; if (v.flipped > 1.4) { v.respawn(w, q.i >= 0 ? q.idx : v.idx); } } else v.flipped = 0;
    if (e.isPlayer) { if (v.collisionPower > 0.5 && this.padVib <= 0) { this.vibrate(v.collisionPower); this.padVib = 0.3; } this.padVib -= dt; }
  }
  private hit(e: Entity, imp: number, at: THREE.Vector3) {
    const pw = clamp(imp / 14, 0.08, 1); if (e.isPlayer || e.v.pos.distanceTo(this.player.v.pos) < 40) { A.sfxCollision(pw * (e.isPlayer ? 1 : 0.5)); }
    const count = Math.round(12 + pw * 32);
    for (let i = 0; i < count; i++) {
      const sp = 5 + pw * 12;
      this.particles.spawn("spark", at.x + (Math.random() - 0.5) * 0.3, at.y + Math.random() * 0.25, at.z + (Math.random() - 0.5) * 0.3, e.v.vel.x * 0.25 + (Math.random() - 0.5) * sp, 1.4 + Math.random() * sp * 0.55, e.v.vel.z * 0.25 + (Math.random() - 0.5) * sp, 0.95 + Math.random() * 0.45, 1);
    }
    if (e.isPlayer) this.shake = Math.max(this.shake, clamp(pw * 1.15, 0.22, 1.0));
  }
  private vibrate(p: number) { if (!this.st.vibration) return; const pads = navigator.getGamepads ? navigator.getGamepads() : []; const pad = Array.from(pads).find((x) => x && x.connected) as any; try { pad?.vibrationActuator?.playEffect("dual-rumble", { duration: 200, strongMagnitude: p, weakMagnitude: p * 0.6 }); } catch { /* */ } if (navigator.vibrate && "ontouchstart" in window) navigator.vibrate(Math.round(60 * p)); }
  private vehicleCollisions() {
    const es = this.ents; for (let a = 0; a < es.length; a++) for (let b = a + 1; b < es.length; b++) {
      const A_ = es[a], B_ = es[b]; if (A_.v.pos.distanceToSquared(B_.v.pos) > 36) continue;
      if (A_.remote && B_.remote) continue;
      const ca = [-1, 1].map((s) => A_.v.pos.clone().addScaledVector(A_.v.fwd, s * A_.v.spec.body.L * 0.27)), cb = [-1, 1].map((s) => B_.v.pos.clone().addScaledVector(B_.v.fwd, s * B_.v.spec.body.L * 0.27));
      const ra = A_.v.spec.body.W * 0.5, rb = B_.v.spec.body.W * 0.5, rr = ra + rb;
      let bestPen = 0;
      let bestN: THREE.Vector3 | null = null;
      let bestMid: THREE.Vector3 | null = null;
      for (const pa of ca) for (const pb of cb) {
        const n = new THREE.Vector3(pa.x - pb.x, 0, pa.z - pb.z); const d = n.length();
        if (d >= rr || d < 0.001) continue;
        const pen = rr - d;
        if (pen > bestPen) {
          bestPen = pen;
          bestN = n.divideScalar(d);
          bestMid = pa.clone().lerp(pb, 0.5);
        }
      }
      if (bestN && bestMid && bestPen > 0) {
        const ma = A_.v.mass, mb = B_.v.mass;
        const wa = A_.remote ? 0 : mb / (ma + mb), wb = B_.remote ? 0 : ma / (ma + mb);
        const sep = Math.min(bestPen + 0.015, 0.45);
        if (!A_.remote) A_.v.pos.addScaledVector(bestN, sep * (B_.remote ? 1 : wa));
        if (!B_.remote) B_.v.pos.addScaledVector(bestN, -sep * (A_.remote ? 1 : wb));
        const velA0 = A_.v.vel.clone(), velB0 = B_.v.vel.clone();
        let ia = 0;
        if (!A_.remote) ia = A_.v.bump(bestMid, bestN, 0.04, 1 / mb, velB0);
        if (!B_.remote) B_.v.bump(bestMid, bestN.clone().negate(), 0.04, 1 / ma, velA0);
        if (ia > 2.2) {
          this.hit(A_.isPlayer ? A_ : B_, ia, bestMid);
          A_.damage?.applyImpact(bestMid, bestN, ia);
          B_.damage?.applyImpact(bestMid, bestN.clone().negate(), ia);
          if (A_.damage) A_.v.wheelBent = [...A_.damage.wheelBend];
          if (B_.damage) B_.v.wheelBent = [...B_.damage.wheelBend];
        }
      }
    }
  }

  // ------------------------------------------------------------------ multiplayer
  private netSend(dt: number) {
    const mp = this.cfg.mp!; this.netT += dt; if (this.netT < 1 / 15) return; this.netT = 0;
    const out: EntityState[] = []; const mk = (e: Entity, id: string): EntityState => ({ id, p: [e.v.pos.x, e.v.pos.y, e.v.pos.z], q: [e.v.quat.x, e.v.quat.y, e.v.quat.z, e.v.quat.w], v: [e.v.vel.x, e.v.vel.y, e.v.vel.z], s: e.v.steerAngle, r: e.v.wheels[0].rot, th: e.v.throttle, br: e.v.brake, lap: e.v.lap, idx: e.v.idx, fin: e.finished ? e.finishTime : 0, t: this.raceT, rpm: e.v.rpm, g: e.v.gear, best: e.best });
    for (const e of this.ents) { if (e.isPlayer) out.push(mk(e, mp.myId)); else if (e.ai && mp.isHost) out.push(mk(e, e.id)); }
    mp.sendStates(out);
  }
  private recvState(id: string, s: EntityState) {
    const e = this.ents.find((x) => x.id === id); if (!e || !e.remote) return; e.remote.snaps.push({ t: performance.now(), s }); if (e.remote.snaps.length > 12) e.remote.snaps.shift(); e.remote.lastRecv = performance.now();
  }
  private updateRemote(e: Entity, dt: number) {
    const rb = e.remote!; const now = performance.now() - 110; const sn = rb.snaps; const v = e.v;
    if (!sn.length) return;
    let a = sn[0], b = sn[0]; for (let i = 0; i < sn.length; i++) { if (sn[i].t <= now) a = sn[i]; if (sn[i].t > now) { b = sn[i]; break; } b = sn[i]; }
    const sa = a.s, sb = b.s; let t = b.t > a.t ? clamp((now - a.t) / (b.t - a.t), 0, 1.5) : 1;
    const pa = new THREE.Vector3(...sa.p), pb = new THREE.Vector3(...sb.p), vb = new THREE.Vector3(...sb.v);
    const target = pa.clone().lerp(pb, Math.min(t, 1)); if (t > 1 || (b === a && sn.length)) { const ex = clamp((now - b.t) / 1000, 0, 0.3); target.copy(pb).addScaledVector(vb, ex); }
    rb.ghostPos.lerp(target, 1 - Math.exp(-18 * dt)); const qa = new THREE.Quaternion(...sa.q), qb = new THREE.Quaternion(...sb.q); rb.ghostQuat.slerp(qa.slerp(qb, Math.min(t, 1)), 1 - Math.exp(-18 * dt));
    v.vel.copy(vb); v.pos.copy(rb.ghostPos); v.quat.copy(rb.ghostQuat); v.updateAxes();
    v.wheels.forEach((w) => {
      const dir = v.vel.dot(v.fwd) >= -0.2 ? 1 : -1;
      const step = dir * (v.vel.length() / v.spec.wheelR) * dt;
      w.rot += step;
      w.visRot += Math.sign(step) * 0.205 * Math.tanh(Math.abs(step) / 0.205);
      w.steer = sb.s; w.L = v.restL;
    }); v.steerAngle = sb.s; v.throttle = sb.th; v.brake = sb.br; v.rpm = sb.rpm; v.gear = sb.g; v.lap = sb.lap; v.idx = sb.idx; v.speed = v.vel.length(); v.speedKmh = v.speed * 3.6; v.progress = sb.lap * this.world.road.n + sb.idx;
    if (sb.fin && !e.finished) { e.finished = true; e.finishTime = sb.fin; } e.best = sb.best || e.best;
    e.model.root.position.copy(v.pos).add(new THREE.Vector3(0, -(v.spec.cgH + v.ride), -v.zcom).applyQuaternion(v.quat)); e.model.root.quaternion.copy(v.quat);
    e.model.wheels.forEach((wn, i) => { wn.steer.rotation.y = -v.wheels[i].steer; wn.spin.rotation.x = -v.wheels[i].visRot; });
  }

  // ------------------------------------------------------------------ replay
  private recordReplay(dt: number) {
    this.replayRec += dt; if (this.replayRec < 0.05) return; this.replayRec = 0;
    const fr = new Float32Array(this.ents.length * 20);
    this.ents.forEach((e, i) => { const v = e.v, o = i * 20; fr.set([v.pos.x, v.pos.y, v.pos.z, v.quat.x, v.quat.y, v.quat.z, v.quat.w, v.steerAngle, v.wheels[0].rot, v.wheels[1].rot, v.wheels[2].rot, v.wheels[3].rot, v.wheels[0].L, v.wheels[1].L, v.wheels[2].L, v.wheels[3].L, v.brake, v.throttle, v.wheels[0].steer, v.wheels[1].steer], o); });
    this.replay.push({ t: this.simT, data: [fr] }); if (this.replay.length > 20 * 150) this.replay.shift();
  }
  startReplay() { if (this.replay.length < 20) return; this.state = "replay"; this.hud.state = "replay"; this.replayPlay = 0; this.camMode = 9; this.hud.message = ""; this.replayLenS = this.replay.length * 0.05; }
  replayLenS = 0;
  exitReplay() { this.state = "finished"; this.hud.state = "finished"; this.camMode = clamp(this.st.camera, 0, 8); this.finishRace(); }
  private updateReplay(dt: number) {
    this.replayPlay += dt * this.replaySpeed; const idx = clamp(this.replayPlay / 0.05, 0, this.replay.length - 1); const i0 = Math.floor(idx), f = idx - i0; const a = this.replay[i0].data[0], b = this.replay[Math.min(this.replay.length - 1, i0 + 1)].data[0];
    if (this.replayPlay > this.replayLenS) { this.replayPlay = 0; }
    this.ents.forEach((e, i) => {
      const o = i * 20; const g = (k: number) => lerp(a[o + k], b[o + k], f); const v = e.v;
      v.pos.set(g(0), g(1), g(2)); v.quat.set(a[o + 3], a[o + 4], a[o + 5], a[o + 6]).slerp(new THREE.Quaternion(b[o + 3], b[o + 4], b[o + 5], b[o + 6]), f); v.updateAxes(); v.steerAngle = g(7);
      for (let k = 0; k < 4; k++) {
        const nextRot = g(8 + k);
        const dr = nextRot - v.wheels[k].rot;
        v.wheels[k].rot = nextRot;
        v.wheels[k].visRot += Math.sign(dr) * 0.205 * Math.tanh(Math.abs(dr) / 0.205);
        v.wheels[k].L = g(12 + k);
      } v.wheels[0].steer = g(18); v.wheels[1].steer = g(19); v.brake = g(16); v.throttle = g(17);
      v.speed = v.pos.distanceTo(new THREE.Vector3(b[o], b[o + 1], b[o + 2])) / 0.05 * 0.0 + v.speed;
      v.sync(e.model);
    });
  }

  // ------------------------------------------------------------------ animação do carro
  private animateCar(e: Entity, dt: number) {
    const m = e.model, v = e.v; const atm = this.atm;
    if (m.steerWheel) m.steerWheel.quaternion.setFromAxisAngle(m.steerAxis, -v.steerAngle * 6.5 - v.selfAlign * 0.12 * 0);
    // limpadores
    const rain = atm.cur.rain; if (m.wipers.length) {
      const Pw = this.wiperPeriod(); const t = U.uTime.value; const on = rain > 0.08 && (rain > 0.3 || Math.floor(t / Pw) % 2 === 0 || true); const ph = (t / Pw) % 1; const a = on ? (ph < 0.5 ? ph * 2 : (1 - ph) * 2) : 0; const sm = a * a * (3 - 2 * a);
      m.wipers.forEach((w, i) => { w.rotation.y = -sm * (1.55 - i * 0.1); });
    }
    if (e.isPlayer && m.cluster && this.camMode === 6) { this.clusterT += dt; if (this.clusterT > 0.05) { this.clusterT = 0; const conv = this.st.unit === "mph" ? 0.621 : 1; drawCluster(m, v.speedKmh * conv, v.rpm / v.spec.redline, v.gearLabel(), this.st.unit === "mph" ? "mph" : "km/h", v.fuel); } }
    m.root.visible = !(e.isPlayer && this.camMode === 6 && false);
    if (m.underglow) (m.underglow.material as THREE.MeshBasicMaterial).opacity = 0.25 + 0.35 * atm.night;
  }
  wiperPeriod() { const r = this.atm.cur.rain; return r > 0.50 ? 0.85 : r > 0.25 ? 1.25 : 2.3; }

  // ------------------------------------------------------------------ efeitos
  private effects(dt: number) {
    const atm = this.atm, P = this.particles, cam = this.camera.position; const q = this.st.quality; const pr = q === "low" ? 0.4 : q === "medium" ? 0.65 : 1;
    const day = atm.daylight; P.light.setScalar(0.18 + 0.82 * day * (1 - atm.cur.cloud * 0.3)).add(new THREE.Vector3(0.0, 0, 0.03 * atm.night)); P.mat.uniforms.uScale.value = (this.canvas.height * 0.9) / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
    for (const e of this.ents) {
      const v = e.v; if (v.pos.distanceToSquared(cam) > 120 * 120) continue; const near = e.isPlayer ? 1 : 0.5;
      const spd = Math.abs(v.speed); const wet = atm.wet;
      v.wheels.forEach((w, i) => {
        const id = this.ents.indexOf(e) * 4 + i; if (!w.contact) { this.skids.lift(id); return; }
        const loadK = clamp(w.fz / Math.max(2200, v.mass * 2.45), 0.35, 1.45);
        const spdK = clamp(spd / 26, 0.18, 1.35);
        // Burnout: roda patinando com o carro quase parado acumula calor -> fumaça cada vez mais densa, escura e volumosa
        {
          const along = v.vel.x * v.fwd.x + v.vel.z * v.fwd.z;
          const spinSlip = Math.abs(Math.abs(w.omega) * v.spec.wheelR - Math.abs(along));
          const burn = w.surf === SURF.asphalt ? smoothstep(3.2, 11, spinSlip) * (1 - smoothstep(34, 62, spd) * 0.7) : 0;
          const hk = "_bh" + i;
          const heat = clamp(((e as any)[hk] || 0) + (burn > 0.12 ? (burn * dt) / 5.2 : -dt / 2.6), 0, 1);
          (e as any)[hk] = heat;
          if (burn > 0.12 && v.engineOn) {
            const dens = burn * (0.3 + 0.7 * heat);
            const rate = (14 + 150 * heat) * dens * pr * near * (wet > 0.5 ? 0.6 : 1) * (w.skid > 0.22 ? 0.7 : 1);
            let cnt = Math.floor(rate * dt) + (Math.random() < (rate * dt) % 1 ? 1 : 0);
            const dk = Math.pow(heat, 0.8);
            const tint: [number, number, number] = [lerp(0.84, 0.07, dk), lerp(0.85, 0.07, dk), lerp(0.87, 0.075, dk)];
            const spread = 1.2 + heat * 1.8;
            while (cnt-- > 0) {
              P.spawn("smoke", w.cp.x + (Math.random() - 0.5) * 0.22, w.cp.y + 0.1, w.cp.z + (Math.random() - 0.5) * 0.22,
                v.vel.x * 0.25 - v.fwd.x * (0.5 + heat * 1.1) + (Math.random() - 0.5) * spread,
                0.7 + Math.random() * (0.9 + heat * 2.2),
                v.vel.z * 0.25 - v.fwd.z * (0.5 + heat * 1.1) + (Math.random() - 0.5) * spread,
                0.9 + heat * 2.3, (0.42 + heat * 0.58) * (wet > 0.5 ? 0.6 : 1), tint);
            }
            // brasas e faíscas de borracha superaquecida
            if (heat > 0.55 && Math.random() < (heat - 0.55) * 38 * pr * near * dt) {
              P.spawn("spark", w.cp.x, w.cp.y + 0.12, w.cp.z, v.vel.x * 0.3 - v.fwd.x * (2 + Math.random() * 3) + (Math.random() - 0.5) * 2.5, 0.6 + Math.random() * 1.6, v.vel.z * 0.3 - v.fwd.z * (2 + Math.random() * 3) + (Math.random() - 0.5) * 2.5, 0.8, 0.9);
            }
            if (heat > 0.3) {
              this._skidRv.set(1, 0, 0).applyQuaternion(v.quat);
              this.skids.add(id, w.cp, this._skidRv, 0.24 + 0.05 * loadK, clamp(burn * (0.35 + heat * 0.65) * loadK * 0.95, 0, 0.9), [0.02, 0.02, 0.022]);
            }
          }
        }
        if (w.skid > 0.22) {
          const skidInt = clamp((w.skid - 0.22) / 0.78, 0, 1);
          if (w.surf === SURF.asphalt) {
            // Fumaça volumétrica FBM proporcional à intensidade real da derrapagem, velocidade e carga vertical na roda
            const smokeRate = Math.pow(skidInt, 1.35) * spdK * loadK * pr * near * 54;
            let cnt = Math.floor(smokeRate * dt) + (Math.random() < (smokeRate * dt) % 1 ? 1 : 0);
            const smokeTint: [number, number, number] = w.temp > 95 ? [0.88, 0.90, 0.94] : [0.83, 0.84, 0.86];
            while (cnt-- > 0) {
              P.spawn(
                "smoke",
                w.cp.x + (Math.random() - 0.5) * 0.16,
                w.cp.y + 0.08,
                w.cp.z + (Math.random() - 0.5) * 0.16,
                v.vel.x * 0.22 - v.fwd.x * (0.6 + spdK * 1.4) + (Math.random() - 0.5) * 1.1,
                0.32 + Math.random() * 0.75 * (0.5 + skidInt),
                v.vel.z * 0.22 - v.fwd.z * (0.6 + spdK * 1.4) + (Math.random() - 0.5) * 1.1,
                (0.62 + skidInt * 0.95) * (0.75 + 0.25 * loadK),
                (0.28 + skidInt * 0.68) * (wet > 0.5 ? 0.52 : 1),
                smokeTint
              );
            }
            // Fragmentos escuros de borracha soltando do pneu sob forte atrito no seco
            if (skidInt > 0.38 && spd > 13 && wet < 0.35 && Math.random() < skidInt * loadK * pr * near * 26 * dt) {
              P.spawn("rubber", w.cp.x, w.cp.y + 0.06, w.cp.z, v.vel.x * 0.30 - v.fwd.x * (2.5 + Math.random() * 3.5) + (Math.random() - 0.5) * 2.2, 0.9 + Math.random() * 1.9, v.vel.z * 0.30 - v.fwd.z * (2.5 + Math.random() * 3.5) + (Math.random() - 0.5) * 2.2, 0.85 + Math.random() * 0.5, 0.95);
            }
            this._skidRv.set(1, 0, 0).applyQuaternion(v.quat); const col: [number, number, number] = wet > 0.4 ? [0.09, 0.09, 0.10] : [0.025, 0.025, 0.028];
            this.skids.add(id, w.cp, this._skidRv, 0.21 + 0.06 * loadK, clamp(skidInt * loadK * 0.92, 0, 0.82) * (wet > 0.4 ? 0.48 : 1), col);
          } else if (w.surf !== SURF.rock) {
            const c: [number, number, number] = w.surf === SURF.snow ? [0.95, 0.97, 1] : w.surf === SURF.sand ? [0.82, 0.62, 0.4] : w.surf === SURF.grass ? [0.45, 0.5, 0.3] : [0.6, 0.48, 0.34];
            if (Math.random() < skidInt * spdK * pr * near * 68 * dt) P.spawn("dust", w.cp.x, w.cp.y + 0.1, w.cp.z, v.vel.x * 0.22 + (Math.random() - 0.5) * 1.8, 0.8 + Math.random() * 1.6, v.vel.z * 0.22 + (Math.random() - 0.5) * 1.8, 0.85 + skidInt * 0.65, 0.75 + skidInt * 0.35, c);
            this._skidRv.set(1, 0, 0).applyQuaternion(v.quat); this.skids.add(id, w.cp, this._skidRv, 0.23, clamp(skidInt * 0.7, 0, 0.52), w.surf === SURF.snow ? [0.7, 0.75, 0.8] : [0.25, 0.18, 0.1]);
          } else this.skids.lift(id);
        } else { this.skids.lift(id);
          if (w.surf !== SURF.asphalt && w.surf !== SURF.rock && spd > 9 && Math.random() < pr * near * 24 * dt * clamp(spd / 38, 0, 1)) { const c: [number, number, number] = w.surf === SURF.snow ? [0.95, 0.97, 1] : w.surf === SURF.sand ? [0.82, 0.62, 0.4] : w.surf === SURF.grass ? [0.4, 0.5, 0.3] : [0.6, 0.48, 0.34]; P.spawn("dust", w.cp.x, w.cp.y + 0.08, w.cp.z, v.vel.x * 0.18 + (Math.random() - 0.5) * 1.1, 0.6 + Math.random() * 0.9, v.vel.z * 0.18 + (Math.random() - 0.5) * 1.1, 0.78 + spdK * 0.35, 0.65, c); }
        }
        // Faíscas incandescentes de pastilha/disco sob frenagem extrema em alta velocidade
        if (w.front && v.brake > 0.84 && spd > 36 && Math.random() < pr * near * 14 * dt) {
          P.spawn("spark", w.cp.x, w.cp.y + 0.18, w.cp.z, v.vel.x * 0.4 - v.fwd.x * (3 + Math.random() * 3) + (Math.random() - 0.5), 0.4 + Math.random() * 0.8, v.vel.z * 0.4 - v.fwd.z * (3 + Math.random() * 3) + (Math.random() - 0.5), 0.75, 0.85);
        }
        // Leque cinematográfico de gotículas cristalinas de água saindo sob o pneu para trás e lados:
        // Camada 1 ("splash"): centenas de gotículas esféricas em arco parabólico saindo da banda de rodagem
        // Camada 2 ("spray"): cortina de microgotas discretas de chuva (rain_splatter, zero névoa/mancha)
        // Só gera spray/gotículas de água nas rodas quando estiver REALMENTE chovendo!
        if (atm.cur.rain > 0.06 && w.sprayK > 0.04 && spd > 4) {
          const isMudSpray = w.surf === SURF.mud || w.surf === SURF.dirt;
          const spTint: [number, number, number] | undefined = isMudSpray ? [0.58, 0.48, 0.36] : undefined;
          const wrOff = (w.r || v.spec.wheelR);
          const dirSign = v.vel.dot(v.fwd) >= -0.5 ? 1 : -1;
          const sideSign = w.left ? -1 : 1;
          const pudMul = w.pm > 0.25 ? 1.55 : 1.0;

          // Camada 1: jato denso de gotículas finas arqueando pra cima, pra trás e pros lados em leque cônico
          const dropN = w.sprayK * pr * near * (0.45 + spd / 13) * (w.front ? 140 : 195) * pudMul * dt;
          let dropCnt = Math.min(36, Math.floor(dropN) + (Math.random() < dropN % 1 ? 1 : 0));
          while (dropCnt-- > 0) {
            const backDrop = spd * (0.18 + Math.random() * 0.28) * dirSign;
            const treadLat = sideSign * (0.06 + Math.random() * 0.16) + (Math.random() - 0.5) * 0.12;
            const sideDrop = sideSign * (0.42 + Math.random() * (w.front ? 1.35 : 1.75)) + (Math.random() - 0.5) * 0.65;
            const upDrop = (w.front ? 2.15 : 2.55) + Math.random() * (w.pm > 0.25 ? 4.45 : 3.45);
            const treadBack = wrOff * (0.18 + Math.random() * 0.48) * dirSign;
            const dx = w.cp.x - v.fwd.x * treadBack + v.right.x * treadLat;
            const dz = w.cp.z - v.fwd.z * treadBack + v.right.z * treadLat;
            P.spawn("splash", dx, w.cp.y + 0.03 + Math.random() * 0.20, dz,
              -v.fwd.x * backDrop + v.right.x * sideDrop, upDrop, -v.fwd.z * backDrop + v.right.z * sideDrop,
              (0.75 + Math.random() * 0.65) * (0.90 + spdK * 0.30), 1.0, spTint);
          }

          // Camada 2: enxame contínuo de microgotas cristalinas discretas atrás e ao lado dos pneus
          const mistN = w.sprayK * pr * near * (0.40 + spd / 15) * (w.front ? 68 : 96) * pudMul * dt;
          let mistCnt = Math.min(16, Math.floor(mistN) + (Math.random() < mistN % 1 ? 1 : 0));
          while (mistCnt-- > 0) {
            const backStr = spd * (0.18 + Math.random() * 0.26) * dirSign;
            const sideStr = sideSign * (0.48 + Math.random() * (w.front ? 1.05 : 1.45)) + (Math.random() - 0.5) * 0.52;
            const upStr = (w.front ? 1.80 : 2.15) + Math.random() * (w.pm > 0.25 ? 3.25 : 2.45);
            const sx = w.cp.x - v.fwd.x * (wrOff * (0.34 + Math.random() * 0.42) * dirSign) + v.right.x * (sideSign * (0.08 + Math.random() * 0.14));
            const sz = w.cp.z - v.fwd.z * (wrOff * (0.34 + Math.random() * 0.42) * dirSign) + v.right.z * (sideSign * (0.08 + Math.random() * 0.14));
            const vx = -v.fwd.x * backStr + v.right.x * sideStr;
            const vz = -v.fwd.z * backStr + v.right.z * sideStr;
            P.spawn("spray", sx, w.cp.y + 0.12 + Math.random() * 0.24, sz, vx, upStr, vz,
              (w.front ? 0.90 : 1.15) * (0.92 + spdK * 0.28), (w.pm > 0.25 ? 1.0 : 0.92) * (isMudSpray ? 1.05 : 1.0), spTint);
          }

          // Camada 3: coroa lateral de gotas ao cortar poças d'água em velocidade
          if (w.pm > 0.25 && spd > 8) {
            const crownN = pr * near * (spd / 16) * 28 * dt;
            let crownCnt = Math.min(8, Math.floor(crownN) + (Math.random() < crownN % 1 ? 1 : 0));
            while (crownCnt-- > 0) {
              const sideJ = sideSign * (1.45 + Math.random() * 1.55);
              const backJ = spd * (0.20 + Math.random() * 0.22) * dirSign;
              P.spawn("splash",
                w.cp.x - v.fwd.x * (wrOff * (0.30 + Math.random() * 0.32) * dirSign) + v.right.x * sideSign * (0.08 + Math.random() * 0.06),
                w.cp.y + 0.03 + Math.random() * 0.08,
                w.cp.z - v.fwd.z * (wrOff * (0.30 + Math.random() * 0.32) * dirSign) + v.right.z * sideSign * (0.08 + Math.random() * 0.06),
                -v.fwd.x * backJ + v.right.x * sideJ, 1.45 + Math.random() * 2.65, -v.fwd.z * backJ + v.right.z * sideJ,
                0.95 + Math.random() * 0.5, 1.0, spTint);
            }
          }
        }
      });
      // escapamento com estralos/fogos ocasionais ao aliviar acelerador em alta velocidade, corte em alta ou Nitro
      if (e.model.exhaust.length && v.spec.sound !== "ev") {
        const revLimPop = v.revLimiter && Math.abs(v.speed) > 16 && Math.sin(U.uTime.value * 46) > 0.78;
        const popOn = v.engineOn && (v.popping || revLimPop);
        const flameOn = v.engineOn && (v.nitroActive || popOn);
        if (popOn && !(e as any)._wasPop && near > 0.25) e.voice?.pop(this.tunnelF);
        (e as any)._wasPop = popOn;
        const nSpec = v.spec.nitro;
        if (e.model.exhaustMat) {
          const u = e.model.exhaustMat.uniforms;
          u.uTime.value = U.uTime.value;
          u.uNitro.value = v.nitroActive ? 1 : 0;
          u.uSurge.value = v.nitroSurge;
          u.uPop.value = popOn && !v.nitroActive ? 1 : 0;
          u.uThrottle.value = v.throttle;
          if (v.nitroActive) {
            u.uColOuter.value.setHex(nSpec.flameColor);
            u.uColCore.value.setRGB(0.84, 0.96, 1.0);
          } else {
            u.uColOuter.value.setHex(0xff5e12);
            u.uColCore.value.setRGB(1.0, 0.94, 0.68);
          }
        }
        if (e.model.exhaustFlames?.length) {
          for (const fm of e.model.exhaustFlames) {
            fm.visible = flameOn;
            if (flameOn) {
              // Corrige eixos da chama (+X é o comprimento saindo do escape; Y/Z são o diâmetro da língua de fogo)
              const pulseLen = v.nitroActive
                ? (1.12 + v.nitroSurge * 0.48 + 0.22 * Math.sin(U.uTime.value * 58 + fm.position.x * 11))
                : (0.62 + Math.random() * 0.65);
              const lenScale = pulseLen * nSpec.flameLen;
              const widScale = (v.nitroActive ? 0.96 + v.nitroSurge * 0.18 + Math.random() * 0.14 : 0.72 + Math.random() * 0.35) * Math.max(0.75, nSpec.flameWidth);
              fm.scale.set(lenScale, widScale, widScale);
            }
          }
        }
        if (e.model.exhaustGlow?.length) {
          for (const sp of e.model.exhaustGlow) {
            sp.visible = flameOn;
            if (flameOn) {
              const sm = sp.material as THREE.SpriteMaterial;
              sm.color.setHex(v.nitroActive ? nSpec.flameColor : 0xff942e);
              sm.opacity = v.nitroActive ? clamp(0.72 + v.nitroSurge * 0.28 + Math.random() * 0.12, 0, 1) : clamp(0.48 + Math.random() * 0.35, 0, 0.9);
            }
          }
        }
        if (e.model.exhaustLight) {
          e.model.exhaustLight.color.setHex(v.nitroActive ? nSpec.lightColor : 0xff7a18);
          e.model.exhaustLight.intensity = flameOn ? (v.nitroActive ? 6.2 + v.nitroSurge * 2.8 : 3.2) * near : 0;
        }
        if (v.engineOn) {
          const flareBoost = v.startFlare > 0 ? 2.0 : 1.0;
          const rate = (0.18 + v.throttle * 1.0) * (1 + (v.engTemp < 80 ? 0.5 : 0)) * 10 * pr * near * flareBoost;
          const nfc = new THREE.Color(nSpec.flameColor); const nitroTint: [number, number, number] = [nfc.r, nfc.g, nfc.b];
          for (const ex of e.model.exhaust) {
            const doSpark = flameOn && Math.random() < (v.nitroActive ? 74 : 34) * pr * near * dt;
            const doNitroFire = v.nitroActive && Math.random() < (86 + v.nitroSurge * 54) * pr * near * dt;
            const doPopFire = popOn && !v.nitroActive && Math.random() < 64 * pr * near * dt;
            const doSmoke = Math.random() < rate * dt;
            if (!doSpark && !doSmoke && !doNitroFire && !doPopFire) continue;
            const wp = ex.clone().applyMatrix4(e.model.root.matrixWorld);
            if (doNitroFire) {
              const jet = v.fwd.clone().multiplyScalar(-(5.8 + v.throttle * 6.2));
              P.spawn("fire", wp.x, wp.y, wp.z, jet.x + v.vel.x * 0.32 + (Math.random() - 0.5) * 0.55, (Math.random() - 0.38) * 0.35, jet.z + v.vel.z * 0.32 + (Math.random() - 0.5) * 0.55, 0.88 + v.nitroSurge * 0.42, 1.0, nitroTint);
            }
            if (doPopFire) {
              const jetP = v.fwd.clone().multiplyScalar(-(2.8 + Math.random() * 3.0));
              P.spawn("fire", wp.x, wp.y, wp.z, jetP.x + v.vel.x * 0.38 + (Math.random() - 0.5) * 0.7, (Math.random() - 0.3) * 0.55, jetP.z + v.vel.z * 0.38 + (Math.random() - 0.5) * 0.7, 0.78 + Math.random() * 0.72, 1.0);
            }
            if (doSpark) {
              const backS = v.fwd.clone().multiplyScalar(-(5.0 + v.throttle * 6.5));
              const spTint: [number, number, number] = v.nitroActive ? [0.68, 0.90, 1.0] : [1.0, 0.72, 0.28];
              P.spawn("spark", wp.x, wp.y, wp.z, backS.x + v.vel.x * 0.38 + (Math.random() - 0.5) * 1.3, (Math.random() - 0.25) * 1.1, backS.z + v.vel.z * 0.38 + (Math.random() - 0.5) * 1.3, v.nitroActive ? 1.15 : 0.75, 0.98, spTint);
            }
            if (doSmoke) {
              const back = v.fwd.clone().multiplyScalar(-(1.0 + v.throttle * 2));
              P.spawn("exhaust", wp.x, wp.y, wp.z, back.x + v.vel.x * 0.5 + (Math.random() - 0.5) * 0.4, 0.2 + Math.random() * 0.4, back.z + v.vel.z * 0.5 + (Math.random() - 0.5) * 0.4, 0.8 + v.throttle * 0.6, 0.38 + v.throttle * 0.45);
            }
          }
        }
      }
      // filetes aerodinâmicos discretos em altas velocidades ou sob descarga de Nitro
      if ((spd > 37.5 || (v.nitroActive && spd > 22)) && pr > 0.3) {
        const str = clamp((spd - (v.nitroActive ? 22 : 37.5)) / 38, 0, 1) * (v.nitroActive ? 1.35 : 1);
        const wRate = str * 18 * pr * near;
        const backDir = v.fwd.clone().negate().normalize();
        const cnt = Math.floor(wRate * dt) + (Math.random() < (wRate * dt) % 1 ? 1 : 0);
        for (let t = 0; t < cnt; t++) {
          const side = Math.random() < 0.5 ? -1 : 1;
          const loc = new THREE.Vector3(side * e.model.width * 0.46, e.model.height * (0.45 + Math.random() * 0.35), e.model.length * 0.42);
          const wp = loc.applyMatrix4(e.model.root.matrixWorld);
          this.windTrails.spawn(wp, backDir, v.upv, 1.0 + str * 1.4, 0.018, v.vel.x * 0.45 - v.fwd.x * 4, (Math.random() - 0.5) * 0.15, v.vel.z * 0.45 - v.fwd.z * 4, 0.08 + str * 0.08);
        }
      }
    }
    // folhas de cerejeira / pétalas ao vento
    if (this.world.def.theme === "sakura" && Math.random() < dt * 25 * pr) { const pv = this.player.v.pos; const a = Math.random() * 6.28, r = 6 + Math.random() * 30; const x = pv.x + Math.cos(a) * r, z = pv.z + Math.sin(a) * r; P.spawn("leaf", x, this.world.heightAt(x, z) + 3 + Math.random() * 8, z, atm.windDir.x * 3, -0.3, atm.windDir.y * 3, 1, 1); }
    this.windTrails.update(dt);
    P.update(dt);
  }
  private updateSpots(on: boolean) {
    const m = this.player.model, v = this.player.v;
    const camPos = this.camera.position;
    m.root.updateMatrixWorld(true);
    const dmgHead = this.player.damage?.brokenHead;
    this.spotLights.forEach((s, k) => {
      const broken = dmgHead ? dmgHead[k % 2] : false;
      const hp = (m.headPos[k] || m.headPos[0] || new THREE.Vector3(k ? 0.6 : -0.6, 0.5, -2)).clone();
      const wp = hp.applyMatrix4(m.root.matrixWorld);
      s.position.copy(wp);
      s.target.position.copy(wp).addScaledVector(v.fwd, 44).addScaledVector(v.upv, -1.5);
      s.target.updateMatrixWorld(true);
      const wantI = on && !broken ? (160 + 240 * this.atm.night) : 0;
      s.intensity = wantI;
      s.angle = 0.52; s.penumbra = 0.85; s.distance = 135;
      // Brilho ótico realista ao aproximar ou olhar de frente para os faróis
      const flare = m.headFlares?.[k];
      if (flare) {
        if (!on || broken) { flare.visible = false; }
        else {
          const toCam = wp.clone().sub(camPos).multiplyScalar(-1);
          const dist = Math.max(0.5, toCam.length());
          const facing = clamp(toCam.divideScalar(dist).dot(v.fwd), 0, 1);
          const prox = smoothstep(28, 2.2, dist);
          const op = facing * (0.22 + 0.72 * prox) * (0.55 + 0.45 * this.atm.night);
          flare.visible = op > 0.03;
          const sz = (0.48 + 1.65 * prox) * (0.8 + 0.35 * facing);
          flare.scale.set(sz, sz * 0.78, 1);
          (flare.material as THREE.SpriteMaterial).opacity = clamp(op, 0, 0.95);
        }
      }
    });
  }
  private applyCarEnvMap(tex: THREE.Texture) {
    for (const e of this.ents) {
      let cached = (e.model as any)._reflMats as any[] | undefined;
      if (!cached) {
        const set = new Set<any>([...e.model.paintMats, ...e.model.glassMats]);
        e.model.root.traverse((o: any) => {
          if (!o.isMesh) return;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) {
            if (!m || (!m.isMeshStandardMaterial && !m.isMeshPhysicalMaterial)) continue;
            if ((m.roughness ?? 1) < 0.78 || (m.metalness ?? 0) > 0.22 || (m.clearcoat ?? 0) > 0.1) set.add(m);
          }
        });
        cached = Array.from(set);
        (e.model as any)._reflMats = cached;
      }
      for (let i = 0; i < cached.length; i++) {
        const m = cached[i];
        const had = !!m.envMap;
        m.envMap = tex;
        if (!had) m.needsUpdate = true;
      }
    }
  }
  private updateLiveEnv(force = false) {
    if (!this.liveCubeCam || !this.liveCubeRT || !this.livePmrem || !this.player) return;
    if (this.st.reflections <= 0) return;
    const moving = this.player.v.speedKmh > 2.0;
    const baseFreq = this.st.quality === "low" ? 96 : this.st.quality === "medium" ? 72 : this.st.quality === "cinematic" ? 36 : 56;
    const freq = moving ? baseFreq : 150;
    const p = this.player;
    if (!force && this.frame > 2 && (this.frame % freq !== 0 || p.v.pos.distanceToSquared(this.lastEnvPos) < 196)) return;
    const wasVis = p.model.root.visible;
    const wasMir = this.mirrorGroup?.visible;
    const wasPart = this.particles.mesh.visible;
    const wasWind = this.windTrails.mesh.visible;
    const wasRain = this.atm.rain.visible;
    const wasDust = this.dust?.mesh.visible;
    const prevAutoShad = this.renderer.shadowMap.autoUpdate;
    const prevNeedsShad = this.renderer.shadowMap.needsUpdate;
    const prevRT = this.renderer.getRenderTarget();
    // Oculta camadas pesadas de vegetação/partículas/chuva no cubemap preservando reflexo fluido de céu, montanhas, prédios e vias
    const vegLayers = this.world.texas?.veg?.layers;
    const hiddenVeg: THREE.Object3D[] = [];
    if (vegLayers) {
      for (let li = 0; li < vegLayers.length; li++) {
        for (const m of vegLayers[li].meshHi) if (m.visible) { m.visible = false; hiddenVeg.push(m); }
        for (const m of vegLayers[li].meshLo) if (m && m.visible) { m.visible = false; hiddenVeg.push(m); }
      }
    }
    p.model.root.visible = false;
    this.particles.mesh.visible = false;
    this.windTrails.mesh.visible = false;
    this.atm.rain.visible = false;
    if (this.dust) this.dust.mesh.visible = false;
    if (this.mirrorGroup) this.mirrorGroup.visible = false;
    const prevSkyPos = this._vTmp1.copy(this.atm.skyMesh.position);
    const prevTM = this.renderer.toneMapping;
    this.atm.skyMesh.position.set(p.v.pos.x, p.v.pos.y + 0.78, p.v.pos.z);
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = false;
    this.liveCubeCam.position.set(p.v.pos.x, p.v.pos.y + 0.78, p.v.pos.z);
    this.liveCubeCam.update(this.renderer, this.scene);
    this.atm.skyMesh.position.copy(prevSkyPos);
    this.renderer.toneMapping = prevTM;
    this.renderer.setRenderTarget(prevRT);
    this.renderer.shadowMap.autoUpdate = prevAutoShad;
    this.renderer.shadowMap.needsUpdate = prevNeedsShad;
    p.model.root.visible = wasVis;
    this.particles.mesh.visible = wasPart;
    this.windTrails.mesh.visible = wasWind;
    this.atm.rain.visible = wasRain;
    if (this.dust && wasDust !== undefined) this.dust.mesh.visible = wasDust;
    for (let i = 0; i < hiddenVeg.length; i++) hiddenVeg[i].visible = true;
    if (this.mirrorGroup && wasMir !== undefined) this.mirrorGroup.visible = wasMir;
    this.lastEnvPos.copy(p.v.pos);
    const rt = this.livePmrem.fromCubemap(this.liveCubeRT.texture, this.liveEnvRT as any);
    if (this.liveEnvRT !== rt) {
      this.liveEnvRT?.dispose();
      this.liveEnvRT = rt;
      this.applyCarEnvMap(rt.texture);
    }
  }
  private updateMirror() {
    if (!this.mirrorGroup || !this.mirrorCam || !this.mirrorRT) return;
    const active = this.camMode === 6 && !this.onFoot && this.player.model.hasInterior && this.state !== "replay";
    this.mirrorGroup.visible = active;
    if (!active) return;
    const m = this.player.model, v = this.player.v;
    m.root.updateMatrixWorld(true);
    // Posiciona espelho interno real no topo do para-brisa apontado para o motorista
    const localPos = new THREE.Vector3(
      m.eye.x + 0.18,
      Math.min(m.height - 0.11, m.eye.y + 0.14),
      Math.min(-0.14, m.eye.z - 0.34),
    );
    this.mirrorGroup.position.copy(localPos).applyMatrix4(m.root.matrixWorld);
    this.mirrorGroup.quaternion.copy(v.quat).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0.06, -0.14, 0)));
    // Re-renderiza espelho interno leve (160x52, sem shadowMap/partículas, a cada 8 frames) -> Primeira Pessoa fluida a 60 FPS!
    if ((this.frame & 7) === 0) {
      const mPos = v.pos.clone().addScaledVector(v.upv, m.height * 0.86).addScaledVector(v.fwd, -m.length * 0.12);
      this.mirrorCam.position.copy(mPos);
      this.mirrorCam.up.copy(v.upv);
      this.mirrorCam.lookAt(mPos.clone().addScaledVector(v.fwd, -32).addScaledVector(v.upv, 0.25));
      const oldRT = this.renderer.getRenderTarget();
      const prevShad = this.renderer.shadowMap.autoUpdate;
      const wasPart = this.particles.mesh.visible;
      const wasSkid = this.skids.mesh.visible;
      this.renderer.shadowMap.autoUpdate = false;
      this.particles.mesh.visible = false;
      this.skids.mesh.visible = false;
      this.mirrorGroup.visible = false;
      this.renderer.setRenderTarget(this.mirrorRT);
      this.renderer.render(this.scene, this.mirrorCam);
      this.renderer.setRenderTarget(oldRT);
      this.renderer.shadowMap.autoUpdate = prevShad;
      this.particles.mesh.visible = wasPart;
      this.skids.mesh.visible = wasSkid;
      this.mirrorGroup.visible = true;
    }
  }

  // ------------------------------------------------------------------ câmera
  private computeMenuPose(e: Entity, v: Vehicle, tClock: number) {
    const fwd = v.fwd.clone(); fwd.y = 0; fwd.normalize();
    const carYaw = Math.atan2(-fwd.x, -fwd.z);
    const carRight = new THREE.Vector3(-fwd.z, 0, fwd.x);
    if (this.menuActive && (this.menuUiMode === "garage" || this.menuUiMode === "custom")) {
      if (this.menuView === "interior" && e.model.hasInterior) {
        const hp = e.model.eye.clone().applyMatrix4(e.model.root.matrixWorld);
        const dirv = v.fwd.clone().applyAxisAngle(v.upv, this.cabinYaw);
        dirv.multiplyScalar(Math.cos(this.cabinPitch)).addScaledVector(v.upv, Math.sin(this.cabinPitch)).normalize();
        return { des: hp, look: hp.clone().addScaledVector(dirv, 14), fov: 68 };
      }
      const orbYaw = carYaw + this.orbitYaw;
      const oDir = new THREE.Vector3(-Math.sin(orbYaw), 0, -Math.cos(orbYaw));
      const dist = clamp(e.model.length * 1.18, 4.45, 5.45) * this.camZoom;
      const h = 0.86 + clamp(this.orbitPitch, -0.04, 0.56) * 2.25;
      const des = v.pos.clone().addScaledVector(oDir, -dist).add(new THREE.Vector3(0, h, 0));
      const gOrb = this.world.heightAt(des.x, des.z) + 0.32; if (des.y < gOrb) des.y = gOrb;
      const shiftRight = this.menuUiMode === "custom" ? 0.85 : 0;
      const camRight = new THREE.Vector3(-oDir.z, 0, oDir.x);
      const look = v.pos.clone().addScaledVector(camRight, shiftRight).add(new THREE.Vector3(0, 0.56, 0));
      return { des, look, fov: 42 };
    }
    const distB = clamp(e.model.length * 0.96, 4.15, 4.90);
    const swayX = Math.sin(tClock * 0.34) * 0.045;
    const swayY = Math.cos(tClock * 0.45) * 0.024;
    const des = v.pos.clone().addScaledVector(fwd, -distB).addScaledVector(carRight, -1.78 + swayX).add(new THREE.Vector3(0, 0.88 + swayY, 0));
    const gMenu = this.world.heightAt(des.x, des.z) + 0.32; if (des.y < gMenu) des.y = gMenu;
    const look = v.pos.clone().addScaledVector(fwd, 15.0).addScaledVector(carRight, -4.35 + swayX * 0.45).add(new THREE.Vector3(0, 2.35, 0));
    return { des, look, fov: 45 };
  }
  initCamera() {
    const e = this.player, v = e.v;
    v.sync(e.model); e.model.root.updateMatrixWorld(true);
    if (this.menuActive) {
      const m = this.computeMenuPose(e, v, 0);
      this.camPos.copy(m.des); this.camLook.copy(m.look); this.camYaw = Math.atan2(-v.fwd.x, -v.fwd.z);
      this.camSpringVel.set(0, 0, 0); this.camSlopePitch = 0; this.camFov = m.fov;
      this.camera.position.copy(m.des); this.camera.fov = m.fov; this.camera.up.set(0, 1, 0); this.camera.lookAt(m.look); this.camera.updateProjectionMatrix();
      this.prevCamPos.copy(this.camPos);
      this.camRel.copy(this.camPos).sub(v.pos); this.camLookRel.copy(this.camLook).sub(v.pos);
      return;
    }
    this.camPos.copy(v.pos).addScaledVector(v.fwd, -6).add(new THREE.Vector3(0, 2, 0)); this.camYaw = Math.atan2(-v.fwd.x, -v.fwd.z); this.camSpringVel.set(0, 0, 0); this.camSlopePitch = 0; this.camera.position.copy(this.camPos); this.prevCamPos.copy(this.camPos);
  }
  private updateCamera(dt: number) {
    const e = this.player, v = e.v, cam = this.camera; let mode = this.camMode; if (mode === 6 && !e.model.hasInterior) mode = 5; if (this.state === "replay") mode = 9;
    this.menuCamBlend = damp(this.menuCamBlend, this.menuActive ? 1 : 0, 5.2, dt);
    if (this.menuActive) {
      const m = this.computeMenuPose(e, v, performance.now() / 1000);
      const sm = 1 - Math.exp(-8.5 * dt);
      this.camPos.lerp(m.des, sm);
      this.camLook.lerp(m.look, sm);
      this.camRoll = damp(this.camRoll, 0, 6, dt);
      this.camFov = damp(this.camFov, m.fov, 6, dt);
      cam.position.copy(this.camPos); cam.up.set(0, 1, 0); cam.lookAt(this.camLook);
      cam.fov = this.camFov; cam.near = this.menuView === "interior" ? 0.04 : 0.12; cam.far = 75000; cam.updateProjectionMatrix();
      this.camVel.set(0, 0, 0); this.prevCamPos.copy(cam.position);
      this.camRel.copy(this.camPos).sub(v.pos); this.camLookRel.copy(this.camLook).sub(v.pos); this.camRelMode = 0;
      this.camYaw = Math.atan2(-v.fwd.x, -v.fwd.z);
      e.model.interiorObjs.forEach((o) => (o.visible = true));
      return;
    }
    if (this.onFoot) {
      const cp = Math.cos(this.footPitch);
      const fd = new THREE.Vector3(-Math.sin(this.footYaw) * cp, Math.sin(this.footPitch), -Math.cos(this.footYaw) * cp);
      this.camPos.lerp(this.footPos, 1 - Math.exp(-16 * dt));
      this.camLook.lerp(this.footPos.clone().addScaledVector(fd, 6), 1 - Math.exp(-16 * dt));
      cam.position.copy(this.camPos); cam.up.set(0, 1, 0); cam.lookAt(this.camLook);
      this.camFov = damp(this.camFov, 64, 6, dt); cam.fov = this.camFov; cam.near = 0.08; cam.updateProjectionMatrix();
      A.setListener(cam.position, fd);
      this.hud.camName = "A pé (inspeção)";
      this.camRelMode = -1;
      return;
    }
    const spd = Math.abs(v.speed), sp01 = clamp(spd / 70, 0, 1); const fwd = v.fwd.clone(); fwd.y = 0; fwd.normalize();
    const carYaw = Math.atan2(-fwd.x, -fwd.z);
    const pitCamA = carYaw + this.orbitYaw;
    if (this.pitStopOpen && !this.onFoot && mode !== 9) {
      const pitDir = new THREE.Vector3(-Math.sin(pitCamA), 0, -Math.cos(pitCamA));
      const pitCamRight = new THREE.Vector3(pitDir.z, 0, -pitDir.x);
      const dist = clamp(e.model.length * 1.18, 4.75, 5.55) * this.camZoom;
      const h = 1.06 + clamp(this.orbitPitch, -0.04, 0.52) * 2.15;
      const des = v.pos.clone().addScaledVector(pitDir, dist).add(new THREE.Vector3(0, h, 0));
      const gPit = this.world.heightAt(des.x, des.z) + 0.35; if (des.y < gPit) des.y = gPit;
      // Desloca o foco à direita na tela para o carro ficar inteiro visível ao lado do painel flutuante
      const lk = v.pos.clone().addScaledVector(pitCamRight, 0.92).add(new THREE.Vector3(0, 0.54, 0));
      this.camPos.lerp(des, 1 - Math.exp(-8.5 * dt));
      this.camLook.lerp(lk, 1 - Math.exp(-9.5 * dt));
      cam.position.copy(this.camPos); cam.up.set(0, 1, 0); cam.lookAt(this.camLook);
      this.camRoll = damp(this.camRoll, 0, 6, dt);
      this.camFov = damp(this.camFov, 44, 6, dt);
      cam.fov = this.camFov; cam.near = 0.12; cam.far = 75000; cam.updateProjectionMatrix();
      A.setListener(cam.position, cam.getWorldDirection(new THREE.Vector3()));
      this.hud.camName = "Box · Pit-Stop";
      this.camRelMode = -1;
      e.model.interiorObjs.forEach((o) => (o.visible = true));
      return;
    }
    const velYaw = spd > 4 ? Math.atan2(-v.vel.x, -v.vel.z) : carYaw;
    const velW = spd > 6 ? clamp((spd - 6) / 14, 0, 1) * 0.36 : 0;
    const targetYaw = carYaw + wrapA(velYaw - carYaw) * velW;
    const yawStiff = mode <= 2 ? (3.8 + sp01 * 2.8) : 6.8;
    this.camYaw += wrapA(targetYaw - this.camYaw) * (1 - Math.exp(-yawStiff * dt));
    const activeYaw = mode <= 4 ? this.camYaw + this.orbitYaw : this.camYaw;
    const dYawCam = wrapA(activeYaw - this.lastViewYaw) / Math.max(dt, 1e-3);
    this.lastViewYaw = activeYaw;
    this.camTurnVel = damp(this.camTurnVel, clamp(dYawCam * 0.35, -1, 1), 8, dt);
    const yawDir = new THREE.Vector3(-Math.sin(activeYaw), 0, -Math.cos(activeYaw));
    const sideDir = new THREE.Vector3(-yawDir.z, 0, yawDir.x);
    const slopeTarget = Math.asin(clamp(v.fwd.y, -0.45, 0.45)) * 0.65;
    this.camSlopePitch = damp(this.camSlopePitch, Math.abs(this.orbitYaw) < 0.15 ? slopeTarget : 0, 5.2, dt);
    const slopeLiftY = -Math.sin(this.camSlopePitch) * 1.45;
    const slopeLookY = Math.sin(this.camSlopePitch) * 7.8;

    const desired = new THREE.Vector3(), look = new THREE.Vector3(); let fov = 56; let roll = 0; let rate = 10; const pos = v.pos; const longG = v.longG, latG = v.lateralG;
    const bumpY = clamp(v.vel.y * 0.02, -0.10, 0.10) + (v.airborne ? 0.06 : 0);
    const pitchH = mode <= 4 ? Math.sin(this.orbitPitch) * 2.2 * this.camZoom : 0;
    const zMul = this.camZoom;
    const nitroFov = v.nitroActive ? (8.6 + v.nitroSurge * 3.8) : 0;
    switch (mode) {
      case 0: { const dist = (clamp(e.model.length * 1.24, 5.15, 6.05) + sp01 * 0.48) * zMul; const h = 1.62 * (0.4 + 0.6 * zMul) + clamp(e.model.height * 0.14, 0.14, 0.24) + pitchH + slopeLiftY * 0.55; desired.copy(pos).addScaledVector(yawDir, -dist).add(new THREE.Vector3(0, h + bumpY * 0.50, 0)); look.copy(pos).addScaledVector(yawDir, Math.abs(this.orbitYaw) > 0.12 || zMul < 0.85 ? 1.5 : 28).add(new THREE.Vector3(0, (Math.abs(this.orbitYaw) > 0.12 || zMul < 0.85 ? 0.52 : 1.08) + slopeLookY, 0)); roll = Math.abs(this.orbitYaw) < 0.15 ? clamp(-latG * 0.044, -0.09, 0.09) : 0; fov = 50 + sp01 * 11.5 + nitroFov; rate = 12; break; }
      case 1: { const dist = (clamp(e.model.length * 1.56, 6.4, 7.5) + sp01 * 0.54) * zMul; desired.copy(pos).addScaledVector(yawDir, -dist).add(new THREE.Vector3(0, 2.28 * (0.4 + 0.6 * zMul) + pitchH + bumpY * 0.50 + slopeLiftY * 0.65, 0)); look.copy(pos).addScaledVector(yawDir, Math.abs(this.orbitYaw) > 0.12 ? 1.5 : 34).add(new THREE.Vector3(0, (Math.abs(this.orbitYaw) > 0.12 ? 0.65 : 1.28) + slopeLookY, 0)); roll = Math.abs(this.orbitYaw) < 0.15 ? clamp(-latG * 0.034, -0.075, 0.075) : 0; fov = 47 + sp01 * 10.5 + nitroFov * 0.90; rate = 9; break; }
      case 2: { const dist = clamp(e.model.length * 0.82, 3.3, 3.9) * zMul; desired.copy(pos).addScaledVector(yawDir, -dist).add(new THREE.Vector3(0, 0.68 * (0.5 + 0.5 * zMul) + pitchH + bumpY * 0.4 + slopeLiftY * 0.35, 0)); look.copy(pos).addScaledVector(yawDir, Math.abs(this.orbitYaw) > 0.12 || zMul < 0.85 ? 1.5 : 12).add(new THREE.Vector3(0, 0.52 + slopeLookY * 0.6, 0)); roll = Math.abs(this.orbitYaw) < 0.15 ? clamp(-latG * 0.052, -0.10, 0.10) : 0; fov = 64 + sp01 * 7.5 + nitroFov; rate = 14; break; }
      case 3: { desired.copy(pos).addScaledVector(sideDir, 5.0 * zMul).addScaledVector(yawDir, 0.9 * zMul).add(new THREE.Vector3(0, 1.05 + pitchH, 0)); look.copy(pos).addScaledVector(yawDir, 1.2).add(new THREE.Vector3(0, 0.6, 0)); fov = 52; rate = 12; break; }
      case 4: { desired.copy(pos).addScaledVector(yawDir, 5.8 * zMul).add(new THREE.Vector3(0, 1.35 + pitchH, 0)); look.copy(pos).add(new THREE.Vector3(0, 0.7, 0)); fov = 56; rate = 10; break; }
      case 5: { const hp = e.model.hood.clone().applyMatrix4(e.model.root.matrixWorld); desired.copy(hp); look.copy(hp).addScaledVector(v.fwd, 20); roll = -latG * 0.02; fov = clamp(68 * zMul + sp01 * 5.5 + nitroFov * 0.60, 42, 92); rate = 40; break; }
      case 6: {
        e.model.root.updateMatrixWorld(true);
        const ey = e.model.eye.clone(); ey.x += clamp(latG * 0.014, -0.025, 0.025); ey.z += clamp(longG * 0.012, -0.02, 0.02);
        const hp = ey.applyMatrix4(e.model.root.matrixWorld); desired.copy(hp);
        const yawOff = -this.steerSmooth * 0.05 + this.cabinYaw + (this.keys.KeyZ ? 2.4 : 0);
        const cp = Math.cos(this.cabinPitch);
        const dirv = v.fwd.clone().applyAxisAngle(v.upv, yawOff);
        dirv.multiplyScalar(cp).addScaledVector(v.upv, Math.sin(this.cabinPitch)).normalize();
        look.copy(hp).addScaledVector(dirv, 20); roll = -latG * 0.012; fov = clamp(72 * (0.4 + 0.6 * zMul) + sp01 * 4.5 + nitroFov * 0.50, 44, 92); rate = 99; break;
      }
      case 7: { const a = this.camYaw + this.freeYaw + (this.dragging ? 0 : 0.0); const d = this.freeDist; desired.copy(pos).add(new THREE.Vector3(Math.sin(a) * d * Math.cos(this.freePitch), 0.6 + Math.sin(this.freePitch) * d, Math.cos(a) * d * Math.cos(this.freePitch))); if (!this.dragging) this.freeYaw += dt * 0.12; look.copy(pos).add(new THREE.Vector3(0, 0.6, 0)); fov = 50; rate = 8; break; }
      default: { // cinematográfica dinâmica / replay
        this.shotT -= dt; if (this.shotT <= 0) { this.shotId = (this.shotId + 1 + Math.floor(Math.random() * 2)) % 5; this.shotT = 5 + Math.random() * 4; this.newShot(); }
        switch (this.shotId) {
          case 0: desired.copy(this.shotPos); look.copy(pos).addScaledVector(v.vel, 0.12).add(new THREE.Vector3(0, 0.6, 0)); fov = 34 + sp01 * 4; rate = 50; break;
          case 1: desired.copy(pos).addScaledVector(yawDir, 5.5).addScaledVector(sideDir, 2.0).add(new THREE.Vector3(0, 0.55, 0)); look.copy(pos).add(new THREE.Vector3(0, 0.5, 0)); fov = 60; rate = 12; break;
          case 2: desired.copy(pos).addScaledVector(yawDir, -10).add(new THREE.Vector3(0, 5.5, 0)).addScaledVector(sideDir, 2.8); look.copy(pos); fov = 48; rate = 6; break;
          case 3: { const t = performance.now() / 4000; desired.copy(pos).add(new THREE.Vector3(Math.cos(t) * 6.0, 1.5, Math.sin(t) * 6.0)); look.copy(pos).add(new THREE.Vector3(0, 0.6, 0)); fov = 55; rate = 10; break; }
          default: desired.copy(pos).addScaledVector(sideDir, -2.4).addScaledVector(yawDir, 1.2).add(new THREE.Vector3(0, 0.35, 0)); look.copy(pos).addScaledVector(yawDir, 6).add(new THREE.Vector3(0, 0.3, 0)); fov = 64; rate = 12;
        }
      }
    }
    // Mola criticamente amortecida + puxada elástica de troca de marcha/nitro e leitura natural do ápice das curvas
    const nitroPull = v.nitroActive ? (0.34 + v.nitroSurge * 0.20) : 0;
    this.camLagLong = damp(this.camLagLong, clamp(-longG * 0.14 - v.shiftImpulse * 0.05 + nitroPull, -0.45, 0.62), 3.6, dt);
    this.camSwayLat = damp(this.camSwayLat, clamp(-latG * 0.24 - this.steerSmooth * 0.16, -0.56, 0.56), 5.6, dt);
    this.camCornerLead = damp(this.camCornerLead, Math.abs(this.orbitYaw) < 0.15 ? clamp(this.steerSmooth * (1.35 + sp01 * 2.6), -3.5, 3.5) : 0, 4.4, dt);
    this.camBobY = damp(this.camBobY, clamp(v.vel.y * 0.018, -0.10, 0.10), 5.0, dt);
    const tClock = performance.now() / 1000;
    const relMode = mode <= 4 || mode === 7;
    if (relMode && this.camRelMode !== mode) {
      // continuidade ao trocar de câmera / sair do Pit-Stop: parte do offset real atual em relação ao carro
      this.camRel.copy(this.camPos).sub(pos);
      this.camLookRel.copy(this.camLook).sub(pos);
      this.camRelMode = mode;
    } else if (!relMode) this.camRelMode = -1;
    if (this.frame < 3) {
      this.camPos.copy(desired);
      this.camLook.copy(look);
      this.camSpringVel.set(0, 0, 0);
      this.camRel.copy(desired).sub(pos); this.camLookRel.copy(look).sub(pos); this.camRelMode = relMode ? mode : -1;
    } else if (mode <= 2) {
      const swayMicroX = Math.sin(tClock * 1.65) * 0.022 * (0.25 + sp01 * 0.75);
      const swayMicroY = Math.cos(tClock * 2.05) * 0.014 * (0.25 + sp01 * 0.75);
      const springTarget = this._vTmp1.copy(desired)
        .addScaledVector(yawDir, -this.camLagLong)
        .addScaledVector(sideDir, this.camSwayLat + swayMicroX);
      springTarget.y += this.camBobY + swayMicroY;
      // Mola no espaço RELATIVO ao carro: só o offset suaviza, então a câmera acompanha sem atraso proporcional à velocidade (sem "ir pra trás" nem pulos)
      this.camRel.lerp(this.camTmp.copy(springTarget).sub(pos), 1 - Math.exp(-9.5 * dt));
      this.camPos.copy(pos).add(this.camRel);
    } else if (relMode) {
      this.camRel.lerp(this.camTmp.copy(desired).sub(pos), 1 - Math.exp(-rate * dt));
      this.camPos.copy(pos).add(this.camRel);
    } else if (mode === 5 || mode === 6) {
      // Primeira pessoa / Capô travados direto no chassi atual (ZERO atraso ou tremor em alta velocidade!)
      this.camPos.copy(desired);
    } else {
      this.camPos.lerp(desired, 1 - Math.exp(-rate * dt));
    }
    const ground = this.world.heightAt(this.camPos.x, this.camPos.z) + 0.35; if (this.camPos.y < ground && mode !== 6 && mode !== 5) this.camPos.y = ground;
    // tremor forte em colisões/quedas de lugar alto + vibração discreta de velocidade/nitro/offroad
    const shAmt = this.shake * 0.22;
    const vib = (Math.pow(sp01, 2) * 0.0055 + (v.nitroActive ? 0.008 + v.nitroSurge * 0.012 : 0) + v.offroad * sp01 * 0.022 + shAmt) * (mode >= 5 && mode <= 6 ? 0.55 : 1);
    const shakeRoll = Math.sin(tClock * 59 + 0.7) * this.shake * 0.026 * (mode >= 5 && mode <= 6 ? 0.5 : 1);
    this.shake = Math.max(0, this.shake - dt * 2.2);
    cam.position.set(
      this.camPos.x + Math.sin(tClock * 61) * vib,
      this.camPos.y + Math.sin(tClock * 47 + 1) * vib,
      this.camPos.z + Math.sin(tClock * 53 + 2) * vib
    );
    if (relMode) {
      const lookGoal = mode <= 2 ? this._vTmp2.copy(look).addScaledVector(sideDir, this.camSwayLat * 0.48 + this.camCornerLead) : look;
      if (this.frame < 3) this.camLookRel.copy(lookGoal).sub(pos);
      else this.camLookRel.lerp(this.camTmp.copy(lookGoal).sub(pos), 1 - Math.exp(-(mode <= 2 ? 12 : 18) * dt));
      this.camLook.copy(pos).add(this.camLookRel);
    } else {
      this.camLook.lerp(look, mode === 5 || mode === 6 ? 1 : 1 - Math.exp(-18 * dt));
    }
    cam.up.set(0, 1, 0);
    cam.lookAt(this.camLook); this.camRoll = damp(this.camRoll, roll, 5.2, dt); cam.rotateZ(this.camRoll + shakeRoll);
    this.camFov = damp(this.camFov, fov, v.nitroActive ? 4.8 : 3.0, dt); cam.fov = this.camFov; cam.near = mode === 6 ? 0.04 : 0.12; cam.far = 75000; cam.updateProjectionMatrix();
    this.camVel.copy(cam.position).sub(this.prevCamPos).divideScalar(Math.max(dt, 1e-3)); this.prevCamPos.copy(cam.position); if (this.camVel.length() > 150) this.camVel.setLength(0);
    A.setListener(cam.position, cam.getWorldDirection(this.camFwdTmp));
    this.hud.camName = CAM_NAMES[mode === 5 && this.camMode === 6 ? 5 : mode];
    // esconder o carro do jogador no modo capô/cabine não é necessário; mostrar interior
    e.model.interiorObjs.forEach((o) => (o.visible = true));
  }
  private newShot() {
    const v = this.player.v, w = this.world; const q = w.query(v.pos.x, v.pos.z, this.tmpQ); if (q.i < 0) { this.shotPos.copy(v.pos).add(new THREE.Vector3(10, 3, 10)); return; }
    const ahead = (q.idx + (60 + Math.abs(v.speed) * 2) / w.road.ds) % w.road.n; const i = Math.floor(ahead); const side = Math.random() < 0.5 ? -1 : 1; const off = w.road.hw + 4 + Math.random() * 6;
    const x = w.road.x[i] - w.road.tz[i] * side * off, z = w.road.z[i] + w.road.tx[i] * side * off; this.shotPos.set(x, Math.max(w.terrainAt(x, z), w.road.y[i] - 1) + 1.2 + Math.random() * 2, z);
  }
  private updateSunScreen() {
    const atm = this.atm, cam = this.camera; const d = atm.sunDir;
    const dotFwd = new THREE.Vector3().copy(d).dot(cam.getWorldDirection(this.camFwdTmp));
    this.sunDot = dotFwd;
    const behind = dotFwd < 0.16;
    const p = this.vanishTmp.copy(cam.position).addScaledVector(d, 5000).project(cam);
    let vis = behind || atm.sunEl < -2 ? 0 : 1;
    if (vis && Math.abs(p.x) < 2.2 && Math.abs(p.y) < 2.2) {
      const w = this.world;
      for (let s = 1; s <= 9; s++) {
        const dist = s * 340;
        const x = cam.position.x + d.x * dist, z = cam.position.z + d.z * dist, y = cam.position.y + d.y * dist;
        if (w.terrainAt(x, z) > y) { vis = 0; break; }
      }
    }
    const vfx = this.st.visualFx;
    const effCloud = clamp(Math.max(atm.cur.cloud, lerp(atm.cur.cloud, 0.88, vfx?.cloudyDiffuse ?? 0)), 0, 1);
    vis *= (1 - effCloud * 0.72) * (1 - this.tunnelF) * clamp(1 - atm.cur.fog / 6.5, 0.12, 1) * smoothstep(-2, 5, atm.sunEl);
    this.sunVis = damp(this.sunVis, vis, 7, 1 / 60);
    this.sunScreen = behind ? [9, 9] : [p.x, p.y];
  }

  // ------------------------------------------------------------------ áudio
  private updateAudio(dt: number) {
    void dt; if (!this.running) return;
    const cabin = this.camMode === 6 && this.player.model.hasInterior;
    const panelsOpen = this.player.model.panels?.some((p) => p.open || p.detached) ? 1 : 0;
    const winDmg = clamp((this.player.damage?.zoneDamage.front || 0) * 0.8, 0, 1);
    const camDist = this.camera.position.distanceTo(this.player.v.pos);
    A.setCabin(cabin, Math.max(panelsOpen * 0.85, winDmg), camDist);
    A.setTunnel(this.tunnelF);
    for (const e of this.ents) {
      const v = e.v; const dist = v.pos.distanceTo(this.camera.position);
      if (!e.isPlayer && dist > 85) { if (e.voice) { e.voice.update(0, 1, 0, 0, 0, 0, 0, 0, v.pos, 0, dist); } continue; }
      if (!e.voice) { e.voice = new A.EngineVoice(v.spec.sound, !e.isPlayer, v.spec.soundPack, v.spec.id, v.spec.soundProfile); e.lastGear = v.gear; }
      if (e.isPlayer) {
        if (e.lastGear !== undefined && e.lastGear !== v.gear && e.lastGear > 0 && v.gear > 0) {
          const isUp = v.gear > e.lastGear;
          A.sfxShift(isUp, v.spec.turbo, clamp(v.rpm / v.spec.redline, 0.2, 1));
        }
        e.lastGear = v.gear;
        e.voice.updateNitro(v.nitroActive, v.nitro, v.speedKmh);
      }
      const slide = Math.max(...v.wheels.map((w) => w.skid));
      const brakeSlip = clamp(v.brake * slide * 1.25, 0, 1);
      const vol = e.isPlayer ? (cabin ? 0.72 : 1.0) : clamp(1 - dist / 80, 0, 1) * 0.28;
      e.voice.update(v.rpm, v.spec.redline, v.throttle, v.boost, slide, v.surface, this.atm.wet, v.speedKmh, v.pos, vol, dist, v.revLimiter, brakeSlip, v.engineOn, v.cranking > 0);
    }
    const p = this.player.v; const brakeSq = p.brake > 0.7 && p.speedKmh < 40 && p.speedKmh > 3 ? 1 : 0;
    this.ambient.update(p.speedKmh / 3.6, this.atm.cur.rain, brakeSq, cabin, this.atm.cur.wind, p.surface === SURF.asphalt ? 1 : 0.35);
  }

  // ------------------------------------------------------------------ render
  private render(dt: number) {
    const atm = this.atm; const v = this.player.v;
    const mode = this.camMode === 6 && !this.player.model.hasInterior ? 5 : this.camMode; const firstP = (mode === 5 || mode === 6) && this.state !== "replay";
    const rain = atm.cur.rain;
    const rainOut = clamp(rain * (1 - this.tunnelF * 0.88), 0, 1);
    // Tela úmida + gotas escorregando: completo em 1ª pessoa (com limpadores) e efeito realista de lente úmida em 3ª pessoa na chuva
    const glass = this.menuActive
      ? 0
      : firstP
        ? clamp((rainOut - 0.03) * 1.05 + (rainOut > 0.03 ? atm.wet * 0.12 : 0), 0, 0.88)
        : clamp((rainOut - 0.04) * 0.72 + (rainOut > 0.04 ? atm.wet * 0.10 : 0), 0, 0.58);
    const glassWiper = firstP ? 1 : 0;
    const proj = this.hudAnchorTmp.copy(v.pos).add(new THREE.Vector3(0, 0.68, 0)).project(this.camera);
    const flowDir = v.vel.lengthSq() > 9 ? this.camFwdTmp.copy(v.vel).normalize() : this.camFwdTmp.copy(v.fwd);
    const vanP = this.vanishTmp.copy(this.camera.position).addScaledVector(flowDir, 120).project(this.camera);
    const vanishX = clamp(vanP.x * 0.5 + 0.5, 0.16, 0.84);
    const vanishY = clamp(vanP.y * 0.5 + 0.5, 0.28, 0.72);
    const vfx = this.st.visualFx;
    this.post.bloomOn = this.st.bloom && this.fps >= 34;
    this.post.mbOn = this.st.motionBlur;
    const effCloud = clamp(Math.max(atm.cur.cloud, lerp(atm.cur.cloud, 0.88, vfx?.cloudyDiffuse ?? 0)), 0, 1);
    const lowSunBoost = 0.58 + 0.42 * (1 - smoothstep(2, 34, atm.sunEl));
    const sunFlare = this.sunVis * smoothstep(-1.5, 4.5, atm.sunEl) * lowSunBoost * (1 - effCloud * 0.72);
    const sunUp = clamp((atm.sunEl + 4) / 20, 0, 1);
    this.camera.getWorldDirection(this.camFwdTmp);
    const sunAlign = clamp(this.camFwdTmp.dot(atm.sunDir), 0, 1);
    const sunGlare = Math.pow(sunAlign, 4) * (1 - effCloud * 0.72) * atm.daylight * (1 - this.tunnelF);
    const darkScene = (1 - atm.daylight * 0.65) * 0.14 + this.tunnelF * 0.24 + effCloud * 0.06;
    const adaptScale = vfx?.adaptiveExposure ?? 0.65;
    const exposure = clamp(1.02 + (darkScene - sunGlare * 0.12) * adaptScale, 0.88, 1.24);
    const heat = 0;
    const autoDof = this.onFoot || mode === 8 || mode === 9 ? 0.30 : this.st.dof ? (this.st.quality === "cinematic" ? 0.35 : 0.20) : 0;
    this.post.render(dt, {
      speed: clamp(v.speedKmh / 235, 0, 1) * (this.menuActive || this.state === "countdown" || this.onFoot ? 0 : 1),
      turnVel: this.camTurnVel,
      nitro: v.nitroActive ? 1 : 0,
      nitroPulse: v.nitroSurge,
      exposure,
      carScreen: firstP ? [9, 9] : [proj.x * 0.5 + 0.5, proj.y * 0.5 + 0.5],
      vanishScreen: [vanishX, vanishY],
      glass,
      glassWiper,
      wiperPeriod: this.wiperPeriod(),
      heat,
      sunScreen: this.sunScreen,
      flare: sunFlare,
      flash: atm.flash,
      key: 0.1,
      maxExp: 1.05,
      time: U.uTime.value,
      dof: autoDof,
      dim: 0,
      sunDir: atm.sunDir,
      sunColor: atm.sunColor,
      fogColor: atm.fogColor,
      sunDot: this.sunDot,
      sunUp,
      cloudCover: effCloud,
      night: atm.night,
      fx: vfx,
    });
  }

  sampleFloatingHud(out: FloatingHudSample, dt = 1 / 60): FloatingHudSample {
    if (!this.started || !this.player || this.onFoot || this.pitStopOpen || this.state === "loading" || this.state === "replay") {
      out.visible = false;
      return out;
    }
    const v = this.player.v, m = this.player.model, cam = this.camera;
    const mph = this.st.unit === "mph";
    const mode = this.camMode === 6 && !m.hasInterior ? 5 : this.camMode;
    const firstP = mode === 5 || mode === 6;
    out.visible = true;
    out.firstPerson = firstP;
    out.speed = v.speedKmh * (mph ? 0.621 : 1);
    out.rpm = v.rpm;
    out.rpm01 = clamp(v.rpm / v.spec.redline, 0, 1.05);
    out.gear = v.gearLabel();
    out.ignition = v.cranking > 0 ? "cranking" : v.engineOn ? "on" : "off";
    out.nitro = v.nitro;
    out.nitroOn = v.nitroActive;
    out.longG = v.longG;
    out.drift = v.drifting;
    if (firstP) {
      this.floatHudX = damp(this.floatHudX, 0.78, 12, dt);
      this.floatHudY = damp(this.floatHudY, 0.76, 12, dt);
      out.x = this.floatHudX;
      out.y = this.floatHudY;
      out.scale = 0.96;
      out.side = 1;
      out.tiltY = -10;
      out.tiltZ = 0;
      return out;
    }
    // Escolhe o flanco mais visível do carro conforme o ângulo da câmera para nunca cruzar por cima do capô/teto
    this.camFwdTmp.copy(v.pos).sub(cam.position).normalize();
    const camRight = this.vanishTmp.crossVectors(this.camFwdTmp, cam.up).normalize();
    const rightDot = v.right.dot(camRight);
    const wantSide = rightDot < -0.22 ? -1 : 1;
    this.floatHudSide = damp(this.floatHudSide, wantSide, 7, dt);
    const latOff = (m.width * 0.56 + 0.56) * this.floatHudSide;
    const liftY = 0.66 + clamp(v.speedKmh / 340, 0, 0.12) + clamp(v.longG * 0.04, -0.04, 0.06);
    const anchor = this.hudAnchorTmp.copy(v.pos)
      .addScaledVector(v.right, latOff)
      .addScaledVector(v.upv, liftY)
      .addScaledVector(v.fwd, -0.22);
    const dist = cam.position.distanceTo(anchor);
    anchor.project(cam);
    const behind = anchor.z > 1.0;
    const rawX = behind ? 0.68 : clamp(anchor.x * 0.5 + 0.5, 0.16, 0.84);
    const rawY = behind ? 0.58 : clamp(0.5 - anchor.y * 0.5, 0.24, 0.78);
    this.floatHudX = damp(this.floatHudX, rawX, 14, dt);
    this.floatHudY = damp(this.floatHudY, rawY, 14, dt);
    out.x = this.floatHudX;
    out.y = this.floatHudY;
    out.side = this.floatHudSide >= 0 ? 1 : -1;
    out.scale = clamp(6.0 / Math.max(3.6, dist), 0.82, 1.12);
    out.tiltY = clamp(-16 * this.floatHudSide - v.lateralG * 4.5, -26, 26);
    out.tiltZ = clamp(-this.camRoll * 42 - v.lateralG * 1.6, -7, 7);
    return out;
  }

  // ------------------------------------------------------------------ HUD
  private hudT = 0;
  private updateHud(dt: number) {
    this.hudT += dt; if (this.hudT < 0.05) return; this.hudT = 0;
    const h = this.hud, v = this.player.v, atm = this.atm, w = this.world; const mph = this.st.unit === "mph";
    h.state = this.paused ? "paused" : this.state; h.speed = v.speedKmh * (mph ? 0.621 : 1); h.unit = mph ? "mph" : "km/h"; h.gear = v.gearLabel(); h.rpm = v.rpm; h.rpm01 = clamp(v.rpm / v.spec.redline, 0, 1.05); h.redline = v.spec.redline; h.fuel = v.fuel; h.temp = v.engTemp; h.abs = v.absActive; h.tcs = v.tcsActive; h.esc = v.escActive; h.drift = v.drifting; h.boost = v.boost;
    h.tires = v.wheels.map((x) => ({ temp: x.temp, wear: x.wear, grip: clamp(1 - 0.16 * Math.pow((x.temp - 88) / 55, 2) - 0.16 * x.wear, 0.5, 1) }));
    h.throttle = v.throttle; h.brake = v.brake; h.steer = clamp(v.steerAngle / 0.6, -1, 1); h.time = this.raceT; h.lap = Math.min(this.cfg.laps, Math.max(1, v.lap)); h.lapTime = this.raceT - v.lapStart; h.best = this.player.best; h.driftScore = this.driftScore; h.driftCombo = this.driftCombo;
    const totMin = Math.floor(atm.u * 1440) % 1440;
    h.weather = atm.label; h.phase = phaseName(atm.u); h.clock = `${String(Math.floor(totMin / 60)).padStart(2, "0")}:${String(totMin % 60).padStart(2, "0")}`; h.wet = atm.wet; h.puddle = atm.pud; h.dry = atm.dryEstimate; h.fps = this.fps; h.slip = v.slipDeg; h.latG = v.lateralG; h.lights = this.headlight; h.tunnel = this.tunnelF;
    h.surface = SURF_LABEL[v.surface] || "Asfalto";
    h.region = w.regionAt?.(v.pos.x, v.pos.z) || "Deserto do Texas";
    const rows = this.board(); h.board = rows; h.pos = rows.find((r) => r.isPlayer)?.pos || 1; h.total = rows.length;
    const q = w.query(v.pos.x, v.pos.z, this.tmpQ); h.mapIdx = q.i >= 0 ? q.idx : h.mapIdx; h.progress = q.i >= 0 ? q.idx / w.road.n : h.progress;
    h.mapPlayers = this.ents.map((e) => ({ x: e.v.pos.x, z: e.v.pos.z, team: e.team, me: e.isPlayer, yaw: Math.atan2(-e.v.fwd.x, -e.v.fwd.z) }));
    // próxima curva
    if (q.i >= 0) { let best = 0, bd = 0; const r = w.road; for (let k = 3; k < 40; k++) { const ii = (Math.floor(q.idx) + k) % r.n; const c = r.curv[ii]; if (Math.abs(c) > Math.abs(best)) { best = c; bd = k * r.ds; } } const sev = clamp(Math.abs(best) * 160, 0, 1); h.curve = { dist: bd, dir: Math.sign(best) * -1, sev }; }
    h.replayT = this.replayPlay; h.replayLen = this.replayLenS; h.tires = h.tires;
    h.damage = this.player.damage?.totalDamage || 0; h.onFoot = this.onFoot; h.nitro = v.nitro; h.nitroOn = v.nitroActive;
    h.ignition = v.cranking > 0 ? "cranking" : v.engineOn ? "on" : "off";
    h.keyHint = this.keyHintT > 0;
    const ns = this.findNearestStation();
    h.nearStation = ns ? { id: ns.id, name: ns.name, dist: ns.dist } : undefined;
    h.carId = v.spec.id;
    h.carColor = getState().customs[v.spec.id]?.paint || v.spec.color;
    if (ns && v.speedKmh < 24) {
      v.fuel = Math.min(1, v.fuel + 0.03);
      v.nitro = Math.min(1, v.nitro + 0.04);
      v.engTemp = Math.max(82, v.engTemp - 0.8);
    }
    if (this.pitStopOpen && (!ns || v.speedKmh > 14 || this.onFoot)) {
      this.setPitStopOpen(false);
    }
    if (this.state === "racing" && this.cfg.mode === "timetrial") h.ghost = false;
  }

  dispose() {
    this.disposed = true; this.running = false; cancelAnimationFrame(this.raf); this.handlers.forEach(([t, e, f]) => t.removeEventListener(e, f)); this.resizeObs?.disconnect();
    if (document.pointerLockElement === this.canvas) document.exitPointerLock?.(); this.canvas.style.cursor = "";
    this.ents.forEach((e) => { e.voice?.stop(); e.model.dispose(); }); this.ambient.stop(); A.stopMusic();
    releaseUnusedGlbs([]);
    try { this.liveEnvRT?.dispose(); this.liveCubeRT?.dispose(); this.livePmrem?.dispose(); this.mirrorRT?.dispose(); } catch { /* */ }
    try { this.post?.dispose(); this.dust?.dispose(); this.atm?.dispose(); this.world?.dispose(); this.scenery?.dispose(); this.renderer?.dispose(); } catch { /* */ }
  }
}
export { TIME_U };
