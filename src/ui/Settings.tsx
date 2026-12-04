import { useEffect } from "react";
import { useStore, setSettings, setQuality, Quality, VISUAL_PRESET_LABEL, VisualPresetId, VisualFxConfig, setVisualPreset, setVisualFx } from "../game/store";
import { applyVolumes } from "../game/audio";
import { Btn, BackBtn, Chip, Row, Select, Slider, Title, Toggle, getShowroom } from "./kit";
import { CAM_NAMES } from "../game/engine";
import type { Nav } from "./nav";

const TABS = ["Gráficos", "Estética", "Controles", "Áudio", "Jogabilidade"];
const Q: [Quality, string][] = [["low", "Baixo"], ["medium", "Médio"], ["high", "Alto"], ["ultra", "Ultra"], ["cinematic", "Cinematográfico"]];
const LV = ["Baixa", "Média", "Alta", "Máxima"];
const PRESET_IDS: Exclude<VisualPresetId, "custom">[] = ["solar", "gta4", "cinematic", "natural", "noir"];
const FX_FIELDS: { key: keyof VisualFxConfig; label: string; hint: string; min: number; max: number; step: number; fmt?: (v: number) => string }[] = [
  { key: "sunIntensity", label: "Intensidade solar", hint: "Força física direta da luz solar, sombras e especular PBR", min: 0.3, max: 2.0, step: 0.05 },
  { key: "sunTemp", label: "Temperatura do sol", hint: "Temperatura Kelvin entre pôr do sol dourado e sol de meio-dia", min: 2800, max: 7500, step: 100, fmt: (v) => Math.round(v) + "K" },
  { key: "godRays", label: "God Rays 3D", hint: "Raios solares volumétricos através de árvores, rochas e prédios", min: 0, max: 1.8, step: 0.05 },
  { key: "volumetricDensity", label: "Iluminação volumétrica", hint: "Poeira iluminada e dispersão atmosférica no ar", min: 0, max: 1.5, step: 0.05 },
  { key: "lensFlare", label: "Lens Flare óptico", hint: "Bolas coloridas de refração e brilho anamórfico ao olhar para o sol", min: 0, max: 1.8, step: 0.05 },
  { key: "cloudShadows", label: "Sombras de nuvens", hint: "Projeção dinâmica das nuvens no terreno, asfalto e carros", min: 0, max: 1.5, step: 0.05 },
  { key: "giIntensity", label: "Iluminação indireta (GI)", hint: "Rebatimento luminoso de solo, fachadas, rochas e carrocerias", min: 0.2, max: 1.8, step: 0.05 },
  { key: "filmGrain", label: "Film Grain", hint: "Granulação sutil e orgânica (24fps nos tons médios)", min: 0, max: 1.5, step: 0.02 },
  { key: "coldGrading", label: "Color Grading frio", hint: "Predominância de tons frios, concreto e cinzentos", min: 0, max: 1.5, step: 0.02 },
  { key: "saturation", label: "Saturação", hint: "Equilíbrio cromático entre realista e saturado", min: 0.3, max: 1.4, step: 0.02 },
  { key: "contrast", label: "Contraste cinematográfico", hint: "Curva tonal equilibrada sem esmagar sombras", min: 0.75, max: 1.45, step: 0.02 },
  { key: "bloomStrength", label: "Bloom suave", hint: "Brilho discreto em faróis, lâmpadas e fontes de luz", min: 0, max: 1.8, step: 0.05 },
  { key: "cloudyDiffuse", label: "Iluminação nublada difusa", hint: "Céu encoberto com luz natural difusa", min: 0, max: 1, step: 0.02 },
  { key: "aoIntensity", label: "Ambient Occlusion", hint: "Sombras de contato e profundidade urbana", min: 0, max: 1.2, step: 0.02 },
  { key: "motionBlurStrength", label: "Motion Blur discreto", hint: "Preserva nitidez de objetos próximos em alta velocidade", min: 0, max: 1.5, step: 0.05 },
  { key: "fogDensity", label: "Neblina atmosférica distante", hint: "Profundidade nas regiões distantes sem embaçar perto", min: 0.2, max: 2.4, step: 0.05, fmt: (v) => Math.round(v * 100) + "%" },
  { key: "wetReflections", label: "Reflexos em asfalto molhado", hint: "Pavimento úmido e poças refletivas na rua", min: 0, max: 1, step: 0.02 },
  { key: "softShadows", label: "Sombras suaves e naturais", hint: "Suavidade e penumbra natural das sombras", min: 0.3, max: 2, step: 0.05 },
  { key: "adaptiveExposure", label: "Exposição adaptativa controlada", hint: "Compensação entre zonas escuras e brilho solar", min: 0, max: 1.4, step: 0.05 },
];

export function Settings({ nav }: { nav: Nav }) {
  const s = useStore((x) => x.settings); const tab = nav.settingsTab || "Gráficos"; const set = setSettings;
  useEffect(() => { getShowroom()?.setMode("menu"); }, []);
  const vol = (k: "vEngine" | "vMusic" | "vAmbient" | "vFx" | "vUi") => <Slider value={s[k]} onChange={(v) => { set({ [k]: v } as any); setTimeout(applyVolumes, 0); }} />;
  return (
    <div className="absolute inset-0 fade-in bg-black/55 backdrop-blur-sm"><BackBtn onClick={() => nav.go("menu")} />
      <div className="absolute left-1/2 -translate-x-1/2 top-16 bottom-8 w-[min(860px,94vw)] glass rounded-sm p-7 overflow-auto slide-in">
        <Title sub="Preferências salvas automaticamente">Configurações</Title>
        <div className="flex gap-2 mb-4">{TABS.map((t) => <Chip key={t} active={tab === t} onClick={() => nav.setSettingsTab(t)}>{t}</Chip>)}</div>
        {tab === "Gráficos" && <div>
          <div className="flex flex-wrap gap-2 mb-3">{Q.map(([q, l]) => <Chip key={q} active={s.quality === q} onClick={() => setQuality(q)}>{l}</Chip>)}</div>
          <Row label="Resolução de renderização" hint="Escala sobre a resolução nativa da tela"><Slider value={s.res} min={0.5} max={1.5} step={0.05} onChange={(v) => set({ res: v })} fmt={(v) => Math.round(v * 100) + "%"} /></Row>
          <Row label="Resolução dinâmica" hint="Reduz a resolução automaticamente se o FPS cair"><Toggle value={s.dynRes} onChange={(v) => set({ dynRes: v })} /></Row>
          <Row label="Qualidade de texturas" hint="Asfalto PBR e terreno (próxima corrida)"><Select value={s.texQ} options={LV.map((l, i) => [i, l] as [number, string])} onChange={(v) => set({ texQ: v })} /></Row>
          <Row label="Sombras" hint="Resolução e alcance do mapa de sombras"><Select value={s.shadows} options={[[0, "Desligadas"], [1, "Baixas"], [2, "Médias"], [3, "Altas"]] as [number, string][]} onChange={(v) => set({ shadows: v })} /></Row>
          <Row label="Reflexos" hint="Probes de ambiente dinâmicos nos carros e poças"><Select value={s.reflections} options={LV.map((l, i) => [i, l] as [number, string])} onChange={(v) => set({ reflections: v })} /></Row>
          <Row label="Ray Tracing" hint="Modo híbrido: probes + reflexos de ambiente atualizados em tempo real"><Toggle value={s.rt} onChange={(v) => set({ rt: v })} /></Row>
          <Row label="Iluminação global" hint="Luz indireta por IBL do céu"><Toggle value={s.gi} onChange={(v) => set({ gi: v })} /></Row>
          <Row label="Vegetação" hint="Densidade de árvores, grama e plantas"><Slider value={s.veg} min={0.1} max={1} onChange={(v) => set({ veg: v })} /></Row>
          <Row label="Distância de renderização"><Slider value={s.viewDist} min={0.3} max={1.5} onChange={(v) => set({ viewDist: v })} fmt={(v) => Math.round(v * 100) + "%"} /></Row>
          <Row label="Bloom"><Toggle value={s.bloom} onChange={(v) => set({ bloom: v })} /></Row>
          <Row label="Motion blur"><Toggle value={s.motionBlur} onChange={(v) => set({ motionBlur: v })} /></Row>
          <Row label="Profundidade de campo"><Toggle value={s.dof} onChange={(v) => set({ dof: v })} /></Row>
          <Row label="Limite de FPS"><Select value={s.fps} options={[[30, "30"], [60, "60"], [90, "90"], [120, "120"], [0, "Sem limite"]] as [number, string][]} onChange={(v) => set({ fps: v })} /></Row>
          <div className="text-[11px] text-white/40 mt-3">A física roda sempre com a mesma precisão, independente da qualidade gráfica.</div>
        </div>}
        {tab === "Estética" && <div>
          <div className="flex flex-wrap items-center gap-2 mb-3">
            {PRESET_IDS.map((p) => <Chip key={p} active={s.visualPreset === p} onClick={() => setVisualPreset(p)}>{VISUAL_PRESET_LABEL[p]}</Chip>)}
            {s.visualPreset === "custom" && <Chip active>{VISUAL_PRESET_LABEL.custom}</Chip>}
          </div>
          {FX_FIELDS.map((f) => (
            <Row key={f.key} label={f.label} hint={f.hint}>
              <Slider
                value={s.visualFx[f.key]}
                min={f.min}
                max={f.max}
                step={f.step}
                fmt={f.fmt}
                onChange={(v) => {
                  if (f.key === "bloomStrength" && v > 0.01 && !s.bloom) set({ bloom: true });
                  if (f.key === "motionBlurStrength" && v > 0.01 && !s.motionBlur) set({ motionBlur: true });
                  setVisualFx({ [f.key]: v });
                }}
              />
            </Row>
          ))}
          <div className="flex items-center justify-between text-[11px] text-white/45 mt-3">
            <span>Preserva texturas PBR de alta resolução, geometria nítida e detalhes próximos.</span>
            <Btn onClick={() => setVisualPreset("solar")}>Restaurar Solar Padrão</Btn>
          </div>
        </div>}
        {tab === "Controles" && <div>
          <Row label="Dispositivo de entrada"><Select value={s.input} options={[["keyboard", "Teclado"], ["gamepad", "Controle"], ["wheel", "Volante físico"]] as any} onChange={(v) => set({ input: v })} /></Row>
          <Row label="Controle móvel" hint="Estilo dos controles de toque"><Select value={s.mobileStyle} options={[["wheel", "Volante virtual"], ["arrows", "Setas"]] as any} onChange={(v) => set({ mobileStyle: v })} /></Row>
          <Row label="Controle por inclinação" hint="Incline o celular para esterçar"><Toggle value={s.tilt} onChange={async (v) => { if (v && (DeviceOrientationEvent as any)?.requestPermission) { try { await (DeviceOrientationEvent as any).requestPermission(); } catch { /* */ } } set({ tilt: v }); }} /></Row>
          <Row label="Sensibilidade da inclinação"><Slider value={s.tiltSens} onChange={(v) => set({ tiltSens: v })} /></Row>
          <Row label="Sensibilidade da direção"><Slider value={s.sens} onChange={(v) => set({ sens: v })} /></Row>
          <Row label="Zona morta"><Slider value={s.deadzone} max={0.4} onChange={(v) => set({ deadzone: v })} /></Row>
          <Row label="Vibração"><Toggle value={s.vibration} onChange={(v) => set({ vibration: v })} /></Row>
          <Row label="Opacidade dos controles de toque"><Slider value={s.ctrlOpacity} min={0.2} max={1} onChange={(v) => set({ ctrlOpacity: v })} /></Row>
          <div className="mt-4 grid grid-cols-2 gap-x-8 gap-y-1 text-sm text-white/70">{[["W / ↑", "Acelerar"], ["S / ↓", "Frear / Ré"], ["A D / ← →", "Esterçar"], ["Espaço", "Freio de mão"], ["N / Shift (Auto)", "Nitro boost"], ["Clique + Mouse", "Câmera 360° (cursor oculto)"], ["Shift (Manual) / E", "Marcha acima"], ["Ctrl / Q", "Marcha abaixo"], ["C / V", "Trocar câmera / Resetar 360°"], ["T", "Câmera cinematográfica"], ["F", "Entrar / Sair do carro"], ["G / 1-6", "Portas / Capô / Mala"], ["R", "Reposicionar"], ["L", "Faróis"], ["H", "Buzina"], ["P / Esc", "Pausar"], ["B", "Replay (ao final)"], ["Controle", "RT/LT, B nitro, RB/LB, Y câmera"]].map(([a, b]) => <div key={a} className="flex justify-between border-b border-white/5 py-1"><b className="text-sky-300">{a}</b><span>{b}</span></div>)}</div>
        </div>}
        {tab === "Áudio" && <div>
          <Row label="Motor">{vol("vEngine")}</Row><Row label="Música">{vol("vMusic")}</Row><Row label="Ambiente">{vol("vAmbient")}</Row><Row label="Efeitos">{vol("vFx")}</Row><Row label="Interface">{vol("vUi")}</Row>
        </div>}
        {tab === "Jogabilidade" && <div>
          <Row label="Dificuldade da IA"><Select value={s.difficulty} options={[[0, "Fácil"], [1, "Normal"], [2, "Difícil"]] as [number, string][]} onChange={(v) => set({ difficulty: v as 0 | 1 | 2 })} /></Row>
          <Row label="Assistência de direção" hint="Auxilia no contra-esterço em derrapagens"><Slider value={s.assist} onChange={(v) => set({ assist: v })} /></Row>
          <Row label="ABS"><Toggle value={s.abs} onChange={(v) => set({ abs: v })} /></Row>
          <Row label="Controle de tração"><Toggle value={s.tcs} onChange={(v) => set({ tcs: v })} /></Row>
          <Row label="Controle de estabilidade"><Toggle value={s.esc} onChange={(v) => set({ esc: v })} /></Row>
          <Row label="Câmera padrão"><Select value={s.camera} options={CAM_NAMES.slice(0, 9).map((n, i) => [i, n] as [number, string])} onChange={(v) => set({ camera: v })} /></Row>
          <Row label="Transmissão"><div className="flex gap-2"><Chip active={s.auto} onClick={() => set({ auto: true })}>Automática</Chip><Chip active={!s.auto} onClick={() => set({ auto: false })}>Manual</Chip></div></Row>
          <Row label="Unidade de velocidade"><div className="flex gap-2"><Chip active={s.unit === "kmh"} onClick={() => set({ unit: "kmh" })}>km/h</Chip><Chip active={s.unit === "mph"} onClick={() => set({ unit: "mph" })}>mph</Chip></div></Row>
        </div>}
        <div className="mt-6 flex justify-end"><Btn kind="primary" onClick={() => nav.go("menu")}>Concluir</Btn></div>
      </div>
    </div>
  );
}
