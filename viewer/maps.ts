// 1.2 (#67): maps, the owner's pick B from the prototype (#66). The Maps button in the dock opens a panel with what the
// stars are coloured by (Temperature, how the atlas always looks, or Star type), the types' colours, and the
// colour-brightness chart. Clicking a type, or dragging a box on the chart, singles those stars out in the view.
//
// Why Star type does not blend to pink and white: the atlas adds up the light of every star on a pixel, and light added
// from two colours makes a third. The Star type map adds up each type's light on its own instead, four sums per pixel,
// and only then picks one colour for the pixel, by which type has the largest share. Where stars are packed the share is
// taken over the pixels around too, so a region reads as one colour, not as confetti. Brightness is evened out: a star
// a hundred times brighter than another weighs a few times more, so the giants do not bury the dwarfs.
//
// With the map off nothing here runs: the atlas draws with its own shaders. The files come from star_types.py:
// star-types.json (small, read once the atlas is up; without it the Maps button is not there) and star-types.bin (one
// byte per star, 16.7 MB), read when Star type or the chart is first used.

import { dataUrl, local } from "./data";
import { perSlab, slotted, type Pool, type Slab } from "./tiles";
type Chart = { nx: number; ny: number; c0: number; c1: number; m0: number; m1: number; d: Uint8Array; t: Uint8Array };
type Box = [number, number, number, number];   // colour from, to; absolute V from, to
type Info = { count: number; types: Record<string, number>; reddest: number; dimPerRed: number; chart: Chart };

// not the star colours (blue to orange), not the distance error's green to red, and none of the layers' colours
const TYPES = [
  { key: "main", name: "Main sequence", colour: "#0fd6b4", M: 4 },
  { key: "subgiant", name: "Subgiants", colour: "#ffe03a", M: 3 },
  { key: "giant", name: "Giants", colour: "#ee2fae", M: 1 },
  { key: "white", name: "White dwarfs", colour: "#ffffff", M: 12 },
];
const linear = (hex: string) => [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
const shown = (v: number) => Math.round(255 * Math.min(1, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));   // light to screen, 0 to 255

const SET = /* wgsl */`
struct MapSet {
  box: vec4f,                                        // colour from, to; absolute V from, to
  mask: u32, boxOn: u32, reddest: f32, dimPerRed: f32,
  lift: f32, rest: f32, even: f32, pivot: f32,       // singled out: times this; the others: times this. Evening out: see star
  reach: f32, region: f32, sharp: f32, gain: f32,    // the pixels around: how far, how much; how clearly the largest share wins; all light times this
  hues: array<vec4f, 4>,                             // luminance 1
};
`;
const STAR = SET + /* wgsl */`
@group(0) @binding(6) var<storage, read> mapOf: array<u32>;   // four stars to a word, see star_types.py
@group(0) @binding(7) var<uniform> mapSet: MapSet;
struct MapStar { kind: u32, on: bool, M: f32 };
fn mapStar(i: u32, M: f32, ci: u32) -> MapStar {
  let b = (mapOf[i >> 2u] >> ((i & 3u) * 8u)) & 0xffu;
  let k = f32(b >> 2u) / 63.0;
  let red = mapSet.reddest * k * k;
  let m = M - mapSet.dimPerRed * red;
  let c = f32(ci) / 255.0 * 5.6 - 0.6 - red;
  let kind = b & 3u;
  let inBox = mapSet.boxOn == 0u || (c >= mapSet.box.x && c <= mapSet.box.y && m >= mapSet.box.z && m <= mapSet.box.w);
  return MapStar(kind, inBox && ((mapSet.mask >> kind) & 1u) == 1u, m);
}
`;
// what goes into main.ts's shaders at their /*map:...*/ marks. The light buffer holds four sums per pixel for Star type
// (one per type) and the usual red, green and blue otherwise
const TYPE_HOOKS = {
  bindings: STAR + /* wgsl */`
var<private> mapKind: u32;
fn mapWrite(x: i32, y: i32, rgb: vec3f, salt: u32) -> bool {
  let u = u32(min(dot(rgb, vec3f(0.2126, 0.7152, 0.0722)) * 4096.0, 2.0e7) + rnd(salt));
  if (u > 0u) { atomicAdd(&light[(u32(y) * u32(frame.screen.x) + u32(x)) * 4u + mapKind], u); }
  return true;
}
`,
  star: /* wgsl */`
  let ms = mapStar(i, M, ci);
  mapKind = ms.kind;
  rgb = mapSet.hues[ms.kind].rgb * select(mapSet.rest, 1.0, ms.on);
  fsun *= pow(10.0, 0.4 * mapSet.even * clamp(ms.M - mapSet.pivot, -8.0, 14.0)) * mapSet.gain * select(1.0, mapSet.lift, ms.on);
`,
  add: /* wgsl */`if (mapWrite(x, y, rgb, salt)) { return; }`,
};
const BOX_HOOKS = {
  bindings: STAR,
  star: /* wgsl */`
  let ms = mapStar(i, M, ci);
  if (ms.on) { fsun *= mapSet.lift * pow(10.0, 0.4 * mapSet.even * clamp(ms.M - mapSet.pivot, 0.0, 14.0)); } else { rgb *= mapSet.rest; }
`,
  add: "",
};
const PICK_HOOKS = {
  bindings: STAR,
  star: /* wgsl */`if (!mapStar(i, M, (st.packed >> 16u) & 0xffu).on) { return 0.0; }`,
};
function hook(code: string, parts: Record<string, string>) {
  for (const [k, v] of Object.entries(parts)) {
    const mark = `/*map:${k}*/`;
    if (!code.includes(mark)) throw new Error(`maps: no ${mark} in the shader`);
    code = code.replace(mark, () => v);
  }
  return code;
}

// the pixel's colour from its four sums. The share is taken over the pixels around as well, more so the more light there
// is around, so a single star in a dark sky keeps its own colour
const TONE_TYPES = SET + /* wgsl */`
@group(0) @binding(1) var<storage, read> light: array<u32>;
@group(0) @binding(2) var<uniform> mapSet: MapSet;
// #100: the atlas's own light buffer, which with the tiles holds the light maps' light (lightmap.ts): drawn neutral
@group(0) @binding(3) var<storage, read> atlas: array<u32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(p[i], 0.0, 1.0);
}
fn srgb(c: vec3f) -> vec3f {
  return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, 12.92 * c, c <= vec3f(0.0031308));
}
fn sums(p: vec2i) -> vec4f {
  let q = clamp(p, vec2i(0), vec2i(frame.screen) - 1);
  let k = (u32(q.y) * u32(frame.screen.x) + u32(q.x)) * 4u;
  return vec4f(f32(light[k]), f32(light[k + 1u]), f32(light[k + 2u]), f32(light[k + 3u])) / 4096.0;
}
fn total(v: vec4f) -> f32 { return dot(v, vec4f(1.0)); }
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let at = vec2i(pos.xy);
  let here = sums(at);
  let ka = (u32(at.y) * u32(frame.screen.x) + u32(at.x)) * 3u;
  let grey = dot(vec3f(f32(atlas[ka]), f32(atlas[ka + 1u]), f32(atlas[ka + 2u])), vec3f(0.2126, 0.7152, 0.0722)) / 4096.0 * mapSet.gain;
  let L = total(here);
  if (L <= 0.0) {
    let g = log2(1.0 + 25.0 * grey) / log2(26.0);
    return vec4f(srgb(clamp(vec3f(g), vec3f(0.0), vec3f(1.0))), 1.0);
  }
  // the light around, each pixel counting about the same however bright, so one star does not speak for a region
  let px = max(1.0, frame.screen.y / 1000.0) * mapSet.reach;
  var near = vec4f(0.0);
  for (var i = 0; i < 24; i++) {
    let a = f32(i) * 2.399963;
    let v = sums(at + vec2i(round(vec2f(cos(a), sin(a)) * sqrt((f32(i) + 0.5) / 24.0) * px)));
    near += v / (total(v) + 0.05);
  }
  near /= 24.0;
  let crowd = smoothstep(0.3, 0.8, total(near));
  var share = mix(here / L, near / max(total(near), 1e-6), crowd * mapSet.region);
  share = pow(share, vec4f(mapSet.sharp));
  share /= total(share);
  var c = mapSet.hues[0].rgb * share.x + mapSet.hues[1].rgb * share.y + mapSet.hues[2].rgb * share.z + mapSet.hues[3].rgb * share.w;
  c -= vec3f(0.75 * min(c.r, min(c.g, c.b)));          // where two types are even their mix would be grey: keep it a colour
  c /= max(c.r, max(c.g, c.b));                        // full strength whatever the mix
  let b = log2(1.0 + 25.0 * (L + grey)) / log2(26.0);  // the atlas's own tone curve
  var o = mix(c * min(b, 1.0), vec3f(1.0), 0.35 * smoothstep(1.0, 1.8, b));   // only the brightest lean to white
  o = mix(o, vec3f(min(b, 1.0)), grey / (L + grey));    // the maps' share of the light, without colour
  return vec4f(srgb(clamp(o, vec3f(0.0), vec3f(1.0))), 1.0);
}
`;

type Host = {
  device: GPUDevice; format: GPUTextureFormat;
  common: string; splat: string; pick: string;          // main.ts's shaders, with their marks
  frame: GPUBuffer; stars: GPUBuffer; sprites: GPUBuffer; colours: GPUBuffer; hues: GPUBuffer; pickAt: GPUBuffer; pickOut: GPUBuffer;
  pool: Pool | null;                                   // #100: the tiles; splat and pick then read through its page lists
  held: number; inFile: number;                        // how many stars this device holds, and the file has
  temperature: number[][];                             // meta.json's colours over BP-RP -0.6 to 5
  starsColoured(): void;                               // Temperature or Star type was picked: the distance error's colours give way
  errorColours(): boolean;                             // are the stars coloured by distance error now?
  toast(text: string): void;
};

export function createMaps(h: Host) {
  const { device } = h;
  const button = document.getElementById("mapsbtn")!, panel = document.getElementById("maps")!;
  let info: Info | null = null, on = false, only: number | null = null, box: Box | null = null;
  let loading: number | null = null;                    // the share of star-types.bin that is in, while it downloads
  const tune = { even: 0.5, pivot: 2, rest: 0.03, reach: 7, region: 0.85, sharp: 6, gain: 3 };

  // ---------- on the GPU ----------
  const setBuf = device.createBuffer({ size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  let ofBuf: GPUBuffer | null = null, light: GPUBuffer | null = null, atlasLight: GPUBuffer | null = null;
  let typeSplat: GPUComputePipeline | null = null, typeTone: GPURenderPipeline | null = null, boxSplat: GPUComputePipeline | null = null;
  // a pass's bind group, or with the tiles one a slab (#100)
  type Groups = GPUBindGroup | ((s: Slab) => GPUBindGroup);
  let typeBG: Groups | null = null, toneBG: GPUBindGroup | null = null, boxBG: Groups | null = null;
  let picks: { pipe: GPUComputePipeline; bg: Groups }[] | null = null;
  const singled = () => box !== null || only !== null;
  const compute = (code: string, entryPoint = "main") =>
    device.createComputePipeline({ layout: "auto", compute: { module: device.createShaderModule({ code }), entryPoint } });
  const group = (p: GPUPipelineBase, buffers: Record<number, GPUBuffer>) => device.createBindGroup({ layout: p.getBindGroupLayout(0),
    entries: Object.entries(buffers).map(([binding, buffer]) => ({ binding: Number(binding), resource: { buffer } })) });
  const splatGroup = (p: GPUComputePipeline, to: GPUBuffer, frame = h.frame, sprites = h.sprites): Groups => h.pool
    ? perSlab((s) => group(p, { 0: frame, 1: s.stars, 2: to, 3: h.colours, 4: h.hues, 5: sprites, 6: s.types!, 7: setBuf, 8: s.list }))
    : group(p, { 0: frame, 1: h.stars, 2: to, 3: h.colours, 4: h.hues, 5: sprites, 6: ofBuf!, 7: setBuf });
  // set a pass up; with the tiles, also dispatch it over the slabs
  const run = (cp: GPUComputePassEncoder, p: GPUComputePipeline, g: Groups) => {
    if (typeof g === "function") h.pool!.dispatch(cp, p, g);
    else { cp.setPipeline(p); cp.setBindGroup(0, g); }
  };
  const hooked = (code: string, parts: Record<string, string>) =>
    hook(code, h.pool ? Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, slotted(v)])) : parts);
  // #76: the pictures of the sky all round that a black hole bends: the same map, drawn for another frame
  let side: null | { light: GPUBuffer | null; splat: Groups; tone: GPUBindGroup | null; by: GPUComputePipeline } = null;

  function send() {
    const b = new ArrayBuffer(128), f = new Float32Array(b), u = new Uint32Array(b);
    if (box) f.set(box, 0);
    u[4] = only === null ? 15 : 1 << only; u[5] = box ? 1 : 0; f[6] = info!.reddest; f[7] = info!.dimPerRed;
    // what is singled out is drawn brighter, the more so the fainter it is, or white dwarfs would stay lost in the dark
    const M = box ? Math.min(Math.max((box[2] + box[3]) / 2, 0), 14) : only === null ? 0 : TYPES[only].M;
    f[8] = singled() ? 1.5 * 10 ** (0.24 * Math.max(0, M - 4)) : 1;
    f.set([tune.rest, tune.even, tune.pivot, tune.reach, tune.region, tune.sharp, tune.gain * Math.max(1, devicePixelRatio)], 9);   // a star's light spreads thinner on a phone's finer pixels
    TYPES.forEach((t, i) => { const c = linear(t.colour), L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; f.set(c.map((v) => v / L), 16 + i * 4); });
    device.queue.writeBuffer(setBuf, 0, b);
  }

  // star-types.bin: the bytes of the stars this device holds. One download, whoever asks first; a failed one can be retried
  let getting: Promise<boolean> | null = null;
  const need = () => getting ??= download().then((ok) => { if (!ok) getting = null; return ok; });
  async function download() {
    loading = 0; progress();
    if (h.pool) {
      // #100: a file of types a tile, at the same places as the stars in the slabs
      try { await h.pool.loadTypes((share) => { loading = share; progress(); }); ofBuf = h.pool.slabs[0].types; return true; }
      catch (e) { console.error(e); h.toast("The map did not download. Try again."); return false; }
      finally { loading = null; progress(); }
    }
    try {
      const part = h.held < h.inFile;
      const range = part ? { headers: { Range: `bytes=0-${h.held - 1}` } } : undefined;
      const res = await fetch(dataUrl("star-types.bin"), range).catch(() => fetch(local("star-types.bin"), range)); // the CDN failed: this site's copy
      if (!res.ok || !res.body) throw new Error(`star-types.bin: HTTP ${res.status}`);
      const all = new Uint8Array(Math.ceil((h.held + 1) / 4) * 4);   // the Sun comes after them: 0, main sequence without dust
      const reader = res.body.getReader();
      let at = 0;
      while (at < h.held) {
        const { done, value } = await reader.read();
        if (done) throw new Error(`star-types.bin: ended at ${at} of ${h.held} bytes`);
        all.set(value.subarray(0, h.held - at), at);
        at = Math.min(h.held, at + value.length);
        loading = at / h.held; progress();
      }
      reader.cancel().catch(() => {});
      ofBuf = device.createBuffer({ size: all.length, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(ofBuf, 0, all);
      return true;
    } catch (e) {
      console.error(e); h.toast("The map did not download. Try again.");
      return false;
    } finally { loading = null; progress(); }
  }

  // ---------- what can be picked ----------
  async function colourBy(types: boolean) {
    if (types && !(await need())) return;
    on = types;
    if (!types) only = null;
    h.starsColoured(); changed();
  }
  async function single(b: Box | null, i: number | null) {
    box = b; only = i;
    if (singled() && !(await need())) { box = null; only = null; }
    changed();
  }
  function changed() { if (ofBuf) send(); render(); }

  // ---------- the panel ----------
  const el = (tag: string, cls = "", text = "") => { const e = document.createElement(tag); e.className = cls; e.textContent = text; return e; };
  const click = (e: HTMLElement, f: () => void) => { e.onclick = (ev) => { ev.stopPropagation(); f(); }; return e; };
  const said = (n: number) => n < 1e5 ? n.toLocaleString("en-US") : `${(n / 1e6).toFixed(1)}M`;
  let bar: HTMLElement | null = null;
  // written into the panel as it stands: building it anew would drop a box that is being dragged
  function progress() { if (bar) bar.textContent = loading === null ? "" : `Loading ${Math.round(loading * 100)}%`; }
  function render() {
    button.classList.toggle("set", on || singled());
    panel.textContent = ""; bar = null;
    if (!info) return;
    panel.append(el("h3", "", "Colour stars by"));
    const choice = el("div", "mchoice"); panel.append(choice);
    for (const [name, types] of [["Temperature", false], ["Star type", true]] as const) {
      const b = click(el("button", "mrow" + (on === types && !h.errorColours() ? " on" : "")), () => { void colourBy(types); });
      b.append(el("span", "radio"), el("span", "", name));
      if (types) { bar = el("span", "mn"); b.append(bar); progress(); }
      choice.append(b);
    }
    if (on) {
      const list = el("div", "mtypes");
      TYPES.forEach((t, i) => {
        const b = click(el("button", "mtype" + (only === i ? " on" : only !== null || box ? " off" : "")), () => { void single(null, only === i ? null : i); });
        const dot = el("i"); dot.style.background = t.colour;
        b.append(dot, el("span", "", t.name), el("span", "mn", said(info!.types[t.key])));
        b.title = only === i ? "Show every type" : `Only ${t.name.toLowerCase()}`;
        list.append(b);
      });
      panel.append(list);
    }
    panel.append(chart(info.chart));
  }

  // every star by its colour (hotter left) and its true brightness (brighter up), without the dust in front of it
  function chart(q: Chart) {
    const wrap = el("div", "mchart"), cv = document.createElement("canvas"), foot = el("div", "mfoot");
    const w = 336, hh = matchMedia("(max-width: 700px)").matches ? 150 : 240; cv.width = w * 2; cv.height = hh * 2;
    const g = cv.getContext("2d")!; g.scale(2, 2);
    const X = (c: number) => (c - q.c0) / (q.c1 - q.c0) * w, Y = (m: number) => (m - q.m0) / (q.m1 - q.m0) * hh;
    // the same colours as in the view: the types', or a star's own by its temperature
    const warm = Array.from({ length: q.nx }, (_, x) => {
      const i = (q.c0 + (x + 0.5) / q.nx * (q.c1 - q.c0) + 0.6) / 5.6 * 255, c = h.temperature[Math.max(0, Math.min(255, Math.round(i)))];
      const top = Math.max(...c); return c.map((v) => shown(Math.max(0, v) / top));
    });
    const inks = TYPES.map((t) => linear(t.colour).map(shown));
    const cells = document.createElement("canvas"); cells.width = q.nx; cells.height = q.ny;
    const cg = cells.getContext("2d")!, img = cg.createImageData(q.nx, q.ny);
    const draw = () => {
      for (let y = 0, k = 0; y < q.ny; y++) for (let x = 0; x < q.nx; x++, k++) {
        const c = q.c0 + (x + 0.5) / q.nx * (q.c1 - q.c0), m = q.m0 + (y + 0.5) / q.ny * (q.m1 - q.m0);
        const lit = box ? c >= box[0] && c <= box[1] && m >= box[2] && m <= box[3] : only === null || q.t[k] === only;
        img.data.set(on ? inks[q.t[k]] : warm[x], k * 4);
        img.data[k * 4 + 3] = q.d[k] ? 255 * (0.3 + 0.7 * (q.d[k] / 255) ** 1.3) * (lit ? 1 : 0.2) : 0;
      }
      cg.putImageData(img, 0, 0);
      g.fillStyle = "#000"; g.fillRect(0, 0, w, hh);
      g.imageSmoothingQuality = "high"; g.drawImage(cells, 0, 0, w, hh);
      g.font = "11px Oxanium, sans-serif"; g.fillStyle = "#c8c8c8";
      g.fillText("Main sequence", X(2.75), Y(8.4)); g.fillText("Giants", X(2.2), Y(-3)); g.fillText("White dwarfs", X(0.45), Y(14.3));
      if (box) { g.strokeStyle = "#fff"; g.lineWidth = 1; g.strokeRect(X(box[0]), Y(box[2]), X(box[1]) - X(box[0]), Y(box[3]) - Y(box[2])); }
    };
    draw();
    const at = (e: PointerEvent): [number, number] => {
      const r = cv.getBoundingClientRect(), k = (v: number) => Math.max(0, Math.min(1, v));
      return [q.c0 + k((e.clientX - r.left) / r.width) * (q.c1 - q.c0), q.m0 + k((e.clientY - r.top) / r.height) * (q.m1 - q.m0)];
    };
    let from: [number, number] | null = null;
    cv.onpointerdown = (e) => { e.stopPropagation(); cv.setPointerCapture(e.pointerId); from = at(e); void need(); };
    cv.onpointermove = (e) => {
      if (!from) return;
      const p = at(e);
      box = [Math.min(from[0], p[0]), Math.max(from[0], p[0]), Math.min(from[1], p[1]), Math.max(from[1], p[1])]; only = null;
      if (ofBuf) send();
      draw();
    };
    cv.onpointerup = cv.onpointercancel = () => {
      if (!from) return;
      from = null;
      const small = box && (box[1] - box[0] < 0.05 || box[3] - box[2] < 0.25);   // a click lets go of it
      void single(small ? null : box, small ? null : only);
    };
    foot.append(el("span", "", "Hotter"));
    if (box) foot.append(click(el("button", "", "Show every star"), () => { void single(null, null); }));
    else foot.append(el("span", "", "Drag a box to single stars out"));
    foot.append(el("span", "", "Cooler"));
    const side = el("div", "mside"); side.append(el("span", "", "Brighter"), el("span", "", "Fainter"));
    wrap.append(cv, side, foot);
    return wrap;
  }

  // the small file says whether the maps are there at all, and whether they are for this stars.bin
  async function offer() {
    try {
      const j = await (await fetch("/star-types.json")).json();
      if (j.count !== h.inFile) throw new Error(`star-types.json is for ${j.count} stars, stars.bin has ${h.inFile}`);
      const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      info = { ...j, chart: { ...j.chart, d: bytes(j.chart.d), t: bytes(j.chart.t) } };
      button.classList.remove("hidden"); render();
    } catch (e) { console.info("no maps:", e); }
  }
  void offer();

  return {
    render,
    /** Coloured by distance error now, so not by type. */
    off() { on = false; only = null; changed(); },
    /** Before a frame's passes. atlas: the light buffer the atlas's own shaders use. */
    begin(enc: GPUCommandEncoder, w: number, hh: number, atlas: GPUBuffer) {
      if (!ofBuf) return;
      if (on) {
        typeSplat ??= compute(hooked(h.splat, TYPE_HOOKS));
        if (!typeTone) {
          const module = device.createShaderModule({ code: h.common + TONE_TYPES });
          typeTone = device.createRenderPipeline({ layout: "auto", vertex: { module, entryPoint: "vs" },
            fragment: { module, entryPoint: "fs", targets: [{ format: h.format }] }, primitive: { topology: "triangle-list" } });
        }
        if (light?.size !== w * hh * 16) {
          light?.destroy();
          light = device.createBuffer({ size: w * hh * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
          typeBG = splatGroup(typeSplat, light); toneBG = group(typeTone, { 0: h.frame, 1: light, 2: setBuf, 3: atlas });
        }
        enc.clearBuffer(light);
      } else {
        light?.destroy(); light = null;
        if (box) {
          boxSplat ??= compute(hooked(h.splat, BOX_HOOKS));
          if (atlasLight !== atlas) { atlasLight = atlas; boxBG = splatGroup(boxSplat, atlas); }
        }
      }
    },
    /** Set up the pass that adds up the stars' light. False: the atlas uses its own. */
    splat(cp: GPUComputePassEncoder) {
      if (!ofBuf || !(on || box)) return false;
      run(cp, on ? typeSplat! : boxSplat!, on ? typeBG! : boxBG!);
      return true;
    },
    tone(rp: GPURenderPassEncoder) {
      if (!ofBuf || !on) return false;
      rp.setPipeline(typeTone!); rp.setBindGroup(0, toneBG!); rp.draw(3);
      return true;
    },
    /** What the map shows now, as a word that changes when it does. */
    shows: () => !ofBuf || !(on || box) ? "" : [on, only, box, tune.reach].join(),
    /** #76: the map for a picture of the sky all round, or null when the atlas's own shaders draw it. */
    round(enc: GPUCommandEncoder, to: { N: number; frame: GPUBuffer; light: GPUBuffer; sprites: GPUBuffer }) {
      const by = !ofBuf ? null : on ? typeSplat : box ? boxSplat : null;
      if (!by) { side?.light?.destroy(); side = null; return null; }
      if (side?.by !== by) {
        side?.light?.destroy();
        const light = on ? device.createBuffer({ size: to.N * to.N * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }) : null;
        side = { light, by, splat: splatGroup(by, light ?? to.light, to.frame, to.sprites), tone: light ? group(typeTone!, { 0: to.frame, 1: light, 2: setBuf, 3: to.light }) : null };
      }
      const S = side!;
      if (S.light) enc.clearBuffer(S.light);
      return {
        splat(cp: GPUComputePassEncoder) { run(cp, S.by, S.splat); },
        tone(rp: GPURenderPassEncoder) { if (!S.tone) return false; rp.setPipeline(typeTone!); rp.setBindGroup(0, S.tone); rp.draw(3); return true; },
      };
    },
    /** With some stars singled out a click finds only those. */
    pick(cp: GPUComputePassEncoder, gx: number, gy: number) {
      if (!ofBuf || !singled()) return false;
      if (!picks) {
        const code = hooked(h.pick, PICK_HOOKS);
        picks = ["best", "which"].map((e) => { const pipe = compute(code, e);
          return { pipe, bg: h.pool ? perSlab((s) => group(pipe, { 0: h.frame, 1: s.stars, 2: h.pickAt, 3: h.pickOut, 6: s.types!, 7: setBuf, 8: s.list }))
            : group(pipe, { 0: h.frame, 1: h.stars, 2: h.pickAt, 3: h.pickOut, 6: ofBuf!, 7: setBuf }) }; });
      }
      for (const p of picks) { run(cp, p.pipe, p.bg); if (!h.pool) cp.dispatchWorkgroups(gx, gy); }
      return true;
    },
    // for headless checks
    colourBy, single, get state() { return { on, only, box, ready: !!ofBuf }; },
  };
}
