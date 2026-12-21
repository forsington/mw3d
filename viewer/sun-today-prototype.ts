// PROTOTYPE (branch prototype/sun-today): today's real Sun on the star up close. Throwaway, not for main as it stands.
// ?sun=A|B|C|off, a pill at the top and the [ ] keys to switch; v swaps 304 and 171 angstrom.
//   A  SDO's picture of today's Sun on the side facing Earth; the made-up surface (star.ts) on the far side
//   B  SDO's picture only; where no spacecraft sees, the Sun is dark
//   C  SDO and STEREO-A together (STEREO-A is 70 degrees ahead of Earth, its picture a few days old and turned with the
//      Sun's rotation); the made-up surface only where neither sees
//   off  the 1.2 look
// The pictures come from viewer/sun_today_prototype.py (Helioviewer), wrapped onto the whole Sun in longitude and latitude.
// Tuning: ?sungain= (default 3.2) and ?sungamma= (default 1.9) map the picture's brightness onto the shader's.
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
export const SUN_GAIN = Number(p.get("sungain") ?? 3.2), SUN_GAMMA = Number(p.get("sungamma") ?? 1.9);
// the hand-over between the picture and the made-up surface. Each one a URL parameter for tuning:
//   blend=fixed  hand over by the spacecraft's view alone (default: by its view against ours)
//   lo, hi  where the hand-over starts and ends; jit  how much noise breaks its edge up
//   mean, mg, mc  the made-up surface's brightness scaled by mg, its contrast about mean by mc; ar  its regions' strength
const num = (k: string, d: number) => (p.has(k) ? Number(p.get(k)) : d);
export const BLEND = { fixed: p.get("blend") === "fixed", lo: num("lo", 0.25), hi: num("hi", 0.85), jit: num("jit", 0.35),
  mean: num("mean", 0.15), mg: num("mg", 0.9), mc: num("mc", 1.0), ar: num("ar", 0.4) };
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
  @media (max-width: 700px) { #sunpill { top: 52px; } }`;
  document.head.append(css);
  const el = document.createElement("div"); el.id = "sunpill"; document.body.append(el);
  const sdo = info!.pictures.find((q) => q.spacecraft === "SDO" && q.channel === 304)!;
  const render = () => {
    el.innerHTML = TAKES.map((t, i) => `<button data-i="${i}" class="${i === take ? "on" : ""}">${t.key}</button>`).join("")
      + `<button data-c="1">${CH[ch]} Å</button><span>SDO ${sdo.time.slice(0, 16).replace("T", " ")} UTC</span>`;
    el.querySelectorAll<HTMLButtonElement>("button[data-i]").forEach((b) => b.onclick = () => { take = Number(b.dataset.i); render(); });
    el.querySelector<HTMLButtonElement>("button[data-c]")!.onclick = () => { ch = 1 - ch; render(); };
    const q = new URLSearchParams(location.search);
    q.set("sun", TAKES[take].key); if (ch) q.set("ch", "171"); else q.delete("ch");
    history.replaceState(null, "", "?" + q.toString());
  };
  addEventListener("keydown", (e) => {
    if ((e.target as HTMLElement)?.tagName === "INPUT") return;
    if (e.key === "[" || e.key === "]") { take = (take + (e.key === "]" ? 1 : TAKES.length - 1)) % TAKES.length; render(); }
    if (e.key === "v") { ch = 1 - ch; render(); }
  });
  render();
}
(window as unknown as { sunToday: typeof sunToday }).sunToday = sunToday;   // for headless checks
