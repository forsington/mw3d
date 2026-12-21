// PROTOTYPE (branch prototype/sun-today): today's real Sun on the star up close. Throwaway, not for main as it stands.
// ?sun=A|B|C|off, a pill at the top and the [ ] keys to switch; v swaps 304 and 171 angstrom.
//   A  SDO's picture of today's Sun on the side facing Earth; the made-up surface (star.ts) on the far side
//   B  SDO's picture only; where no spacecraft sees, the Sun is dark
//   C  SDO and STEREO-A together (STEREO-A is 70 degrees ahead of Earth, its picture a few days old and turned with the
//      Sun's rotation); the made-up surface only where neither sees
//   off  the 1.2 look
// The pictures come from viewer/sun_today_prototype.py (Helioviewer), wrapped onto the whole Sun in longitude and latitude.
// Tuning: the T key (or the Tune button on the pill) opens sliders for every value below; they take effect at once and
// are kept in the URL, so a link carries them. Reset puts the defaults back.
import { radecToIcrs, icrsToGal, PLANETS, planetPc, julian, type V3 } from "./ephem";

const TAKES = [
  { key: "off", mode: 0, file: "" },
  { key: "A", mode: 1, file: "sdo" },
  { key: "B", mode: 2, file: "sdo" },
  { key: "C", mode: 1, file: "all" },
] as const;
const CH = ["304", "171"];
type Info = { time: string; pictures: { spacecraft: string; channel: number; time: string; lon: number; lat: number }[]; credit: string };

const p = new URLSearchParams(location.search);
// the hand-over between the picture and the made-up surface, each value a URL parameter and a slider
const KNOBS = [
  { k: "sungain", label: "Picture brightness", d: 3.2, min: 0.5, max: 8, step: 0.05 },
  { k: "sungamma", label: "Picture contrast (gamma)", d: 1.9, min: 0.8, max: 3.5, step: 0.05 },
  { k: "fixed", label: "Hand over by the spacecraft's view only", d: 0, min: 0, max: 1, step: 1 },
  { k: "lo", label: "Hand-over starts", d: 0.25, min: 0, max: 1.5, step: 0.01 },
  { k: "hi", label: "Hand-over ends", d: 0.85, min: 0.05, max: 2.5, step: 0.01 },
  { k: "jit", label: "Noise on the hand-over's edge", d: 0.35, min: 0, max: 1.2, step: 0.01 },
  { k: "mean", label: "Blend middle (brightness)", d: 0.15, min: 0, max: 0.6, step: 0.005 },
  { k: "mg", label: "Made-up brightness", d: 1.0, min: 0.1, max: 2, step: 0.01 },
  { k: "mc", label: "Made-up contrast", d: 1.0, min: 0.2, max: 2.5, step: 0.01 },
  { k: "ar", label: "Made-up active regions", d: 0.4, min: 0, max: 1.5, step: 0.01 },
  { k: "style", label: "Made-up surface: 1.2 fibrils (else 304 network)", d: 0, min: 0, max: 1, step: 1 },
  { k: "net", label: "Network cells a radian", d: 16, min: 8, max: 60, step: 0.5 },
] as const;
type Knob = (typeof KNOBS)[number]["k"];
const num = (k: string, d: number) => (p.has(k) ? Number(p.get(k)) : d);
export const BLEND = Object.fromEntries(KNOBS.map((x) => [x.k, x.k === "fixed" ? (p.get("blend") === "fixed" ? 1 : num("fixed", 0)) : num(x.k, x.d)])) as Record<Knob, number>;
// for the shader's uniform: lo, hi, jit, mean / mg, mc, fixed, gain / gamma
export const blendUniform = () => new Float32Array([BLEND.lo, BLEND.hi, BLEND.jit, BLEND.mean, BLEND.mg, BLEND.mc, BLEND.fixed, BLEND.sungain, BLEND.sungamma, BLEND.style, BLEND.net, 0]);
let take = Math.max(0, TAKES.findIndex((t) => t.key === (p.get("sun") ?? "A")));
let ch = p.get("ch") === "171" ? 1 : 0;

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

let device: GPUDevice | null = null, info: Info | null = null, version = 0;
const tex = new Map<string, GPUTexture>(), weights = new Map<string, Uint8ClampedArray>(), sides = new Map<string, Uint8ClampedArray>();
let blank: GPUTexture | null = null, axes: { X: V3; Y: V3; Z: V3 } | null = null;
const WW = 512, WH = 256;

async function load(file: string) {
  if (!device || tex.has(file)) return;
  const blob = await (await fetch(`/sun-today/${file}.png`)).blob();
  const full = await createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const levels = Math.floor(Math.log2(Math.max(full.width, full.height))) + 1;
  const t = device.createTexture({ size: [full.width, full.height], format: "rgba8unorm", mipLevelCount: levels,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
  for (let k = 0; k < levels; k++) {
    const w = Math.max(1, full.width >> k), h = Math.max(1, full.height >> k);
    const bm = k ? await createImageBitmap(blob, { resizeWidth: w, resizeHeight: h, resizeQuality: "high", premultiplyAlpha: "none", colorSpaceConversion: "none" }) : full;
    device.queue.copyExternalImageToTexture({ source: bm }, { texture: t, mipLevel: k, premultipliedAlpha: false }, [w, h]);
  }
  const small = await createImageBitmap(blob, { resizeWidth: WW, resizeHeight: WH, resizeQuality: "high", premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const c = new OffscreenCanvas(WW, WH).getContext("2d")!; c.drawImage(small, 0, 0);
  weights.set(file, c.getImageData(0, 0, WW, WH).data);
  const sb = await createImageBitmap(await (await fetch(`/sun-today/${file}-side.png`)).blob());
  c.clearRect(0, 0, WW, WH); c.drawImage(sb, 0, 0, WW, WH);
  sides.set(file, c.getImageData(0, 0, WW, WH).data);
  tex.set(file, t); version++;
}

export function initSunToday(d: GPUDevice) {
  if (device) return;
  device = d;
  blank = d.createTexture({ size: [1, 1], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  void (async () => {
    info = await (await fetch("/sun-today/today.json")).json();
    // the Sun's frame at the picture's time (Stonyhurst): Z its north pole (IAU: RA 286.13, Dec 63.87), X toward the Earth
    // across the Sun's equator, Y west. In the atlas's frame, parsecs from the Sun
    const Z = norm(icrsToGal(radecToIcrs(286.13, 63.87)));
    const E = planetPc(PLANETS.find((q) => q.name === "Earth")!, julian(Date.parse(info!.time + "Z")));
    const X = norm(E.map((v, i) => v - dot(E, Z) * Z[i]) as V3);
    axes = { X, Y: cross(Z, X), Z };
    await Promise.all(["sdo", "all"].map(load));
    pill();
  })().catch((e) => console.error("sun-today prototype:", e));
}

export const sunToday = {
  // 0 off, 1 the picture with the made-up surface where it has none, 2 the picture only
  mode: () => (axes && tex.has(TAKES[take].file) ? TAKES[take].mode : 0),
  channel: () => ch,
  version: () => version * 10 + take,
  axes: () => axes,   // for headless checks
  texture: (): GPUTexture => tex.get(TAKES[take].file) ?? blank!,
  // the atlas's frame to the star's own (x toward Earth, y north, z east), as star.ts wants it
  toStar: (v: V3): V3 => [dot(v, axes!.X), dot(v, axes!.Z), -dot(v, axes!.Y)],
  // how much of the picture covers a point, a direction in the star's frame
  weightAt(n: V3): number {
    const w = weights.get(TAKES[take].file); if (!w) return 0;
    const lon = Math.atan2(-n[2], n[0]), lat = Math.asin(Math.max(-1, Math.min(1, n[1])));
    const x = Math.min(WW - 1, Math.floor((lon / (2 * Math.PI) + 0.5) * WW)), y = Math.min(WH - 1, Math.floor((0.5 - lat / Math.PI) * WH));
    const a = w[(y * WW + x) * 4 + 3] / 255;
    return Math.min(1, Math.max(0, (a - 0.05) / 0.2));
  },
  // 1 well round the far side of every spacecraft's view (25 degrees past its limb and more), 0 on the picture
  awayAt(n: V3): number {
    const w = sides.get(TAKES[take].file); if (!w) return 1;
    const lon = Math.atan2(-n[2], n[0]), lat = Math.asin(Math.max(-1, Math.min(1, n[1])));
    const x = Math.min(WW - 1, Math.floor((lon / (2 * Math.PI) + 0.5) * WW)), y = Math.min(WH - 1, Math.floor((0.5 - lat / Math.PI) * WH));
    const side = w[(y * WW + x) * 4] / 255 * 2 - 1, t = Math.min(1, Math.max(0, (0.0 - side) / 0.42));
    return t * t * (3 - 2 * t);
  },
};

function pill() {
  const css = document.createElement("style");
  css.textContent = `
  #sunpill { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); z-index: 50; display: flex; gap: 4px; align-items: center;
    background: rgba(8,8,8,0.92); border: 1px solid rgba(255,255,255,0.25); border-radius: 999px; padding: 4px 6px;
    font: 12px Oxanium, system-ui, sans-serif; color: #ddd; }
  #sunpill button { border-radius: 999px; padding: 2px 10px; border: 1px solid transparent; background: none; color: #bbb; cursor: pointer; font: inherit; }
  #sunpill button.on { border-color: rgba(255,255,255,0.5); color: #fff; background: rgba(255,255,255,0.08); }
  #sunpill span { padding: 0 8px; color: #999; }
  #suntune { position: fixed; top: 76px; left: 16px; z-index: 50; width: 400px; padding: 10px 14px;
    background: rgba(8,8,8,0.92); border: 1px solid rgba(255,255,255,0.25); border-radius: 14px; font: 12px Oxanium, system-ui, sans-serif; color: #ddd; }
  #suntune[hidden] { display: none; }
  #suntune label { display: grid; grid-template-columns: 190px 1fr 44px; align-items: center; gap: 8px; margin: 3px 0; }
  #suntune input[type=range] { width: 100%; accent-color: #fff; }
  #suntune b { font-weight: 400; text-align: right; color: #fff; font-variant-numeric: tabular-nums; }
  #suntune .row { display: flex; gap: 6px; justify-content: flex-end; margin-top: 8px; }
  #suntune button { border-radius: 999px; padding: 2px 10px; border: 1px solid rgba(255,255,255,0.3); background: none; color: #ddd; cursor: pointer; font: inherit; }
  @media (max-width: 700px) { #suntune { top: 96px; width: calc(100vw - 24px); } #suntune label { grid-template-columns: 130px 1fr 40px; } }
  @media (max-width: 700px) { #sunpill { top: 52px; } }`;
  document.head.append(css);
  const el = document.createElement("div"); el.id = "sunpill"; document.body.append(el);
  // the tuning panel: one slider a value, its number beside it
  const tune = document.createElement("div"); tune.id = "suntune"; tune.hidden = !p.has("tune"); document.body.append(tune);
  const fmt = (x: number) => (Math.abs(x) >= 10 ? x.toFixed(1) : x.toFixed(3).replace(/0+$/, "").replace(/\.$/, ""));
  const fill = () => {
    tune.innerHTML = KNOBS.map((x) => `<label><span>${x.label}</span>` + (x.k === "fixed" || x.k === "style"
      ? `<input type="checkbox" data-k="${x.k}" ${BLEND[x.k] ? "checked" : ""}><b></b>`
      : `<input type="range" data-k="${x.k}" min="${x.min}" max="${x.max}" step="${x.step}" value="${BLEND[x.k]}"><b>${fmt(BLEND[x.k])}</b>`) + `</label>`).join("")
      + `<div class="row"><button data-reset>Reset</button><button data-copy>Copy values</button></div>`;
    tune.querySelectorAll<HTMLInputElement>("input").forEach((inp) => {
      const k = inp.dataset.k as Knob;
      inp.oninput = () => {
        BLEND[k] = inp.type === "checkbox" ? (inp.checked ? 1 : 0) : Number(inp.value);
        if (inp.type === "range") inp.nextElementSibling!.textContent = fmt(BLEND[k]);
        render();
      };
    });
    tune.querySelector<HTMLButtonElement>("[data-reset]")!.onclick = () => { for (const x of KNOBS) BLEND[x.k] = x.d; fill(); render(); };
    tune.querySelector<HTMLButtonElement>("[data-copy]")!.onclick = () => { void navigator.clipboard?.writeText(KNOBS.map((x) => `${x.k}=${BLEND[x.k]}`).join("&")); };
  };
  fill();
  const sdo = info!.pictures.find((q) => q.spacecraft === "SDO" && q.channel === 304)!;
  const render = () => {
    el.innerHTML = TAKES.map((t, i) => `<button data-i="${i}" class="${i === take ? "on" : ""}">${t.key}</button>`).join("")
      + `<button data-c="1">${CH[ch]} Å</button><button data-t="1" class="${tune.hidden ? "" : "on"}">Tune</button><span>SDO ${sdo.time.slice(0, 16).replace("T", " ")} UTC</span>`;
    el.querySelectorAll<HTMLButtonElement>("button[data-i]").forEach((b) => b.onclick = () => { take = Number(b.dataset.i); render(); });
    el.querySelector<HTMLButtonElement>("button[data-c]")!.onclick = () => { ch = 1 - ch; render(); };
    el.querySelector<HTMLButtonElement>("button[data-t]")!.onclick = () => { tune.hidden = !tune.hidden; render(); };
    const q = new URLSearchParams(location.search);
    q.set("sun", TAKES[take].key); if (ch) q.set("ch", "171"); else q.delete("ch");
    q.delete("blend");
    for (const x of KNOBS) { if (BLEND[x.k] === x.d) q.delete(x.k); else q.set(x.k, String(BLEND[x.k])); }
    history.replaceState(null, "", "?" + q.toString());
  };
  addEventListener("keydown", (e) => {
    if ((e.target as HTMLElement)?.tagName === "INPUT") return;
    if (e.key === "[" || e.key === "]") { take = (take + (e.key === "]" ? 1 : TAKES.length - 1)) % TAKES.length; render(); }
    if (e.key === "v") { ch = 1 - ch; render(); }
    if (e.key === "T") { tune.hidden = !tune.hidden; render(); }
  });
  render();
}
(window as unknown as { sunToday: typeof sunToday }).sunToday = sunToday;   // for headless checks
