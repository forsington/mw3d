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
//
// 1.4 (#99): two more, Metallicity and Age, each a value on a scale rather than a kind. Their pass adds up, per pixel,
// the light of the stars with a value and that light times the star's place on the scale, so the pixel's colour is the
// light-weighted mean place, taken over the pixels around as Star type does. Stars without a value go into a third sum
// and are drawn grey and dimmed. Dragging along the scale singles out a stretch of it; a box on the chart singles stars
// out as it does for Star type, whose dust it uses, so Star type's file comes too. The files come from
// pipeline/value_maps.py, a byte a star, 0 for no value: with stars.bin /values/values.json, mh.bin and age.bin; with
// the tiles the build's maps.json and each tile's side files, .m and .a, beside its .t.

import { dataUrl, local } from "./data";
import { openBuild, perSlab, slotted, type Pool, type Slab } from "./tiles";
type Chart = { nx: number; ny: number; c0: number; c1: number; m0: number; m1: number; d: Uint8Array; t: Uint8Array };
type Box = [number, number, number, number];   // colour from, to; absolute V from, to
type Info = { count: number; types: Record<string, number>; reddest: number; dimPerRed: number; chart: Chart };
type Kind = "temp" | "type" | "mh" | "age";
type ValKey = "mh" | "age";
type ValInfo = { count: number; scale: { kind: "linear" | "log"; lo: number; hi: number }; hist: number[]; cells: Uint8Array; median: number };
type Vals = { count: number; chart: { d: Uint8Array }; mh: ValInfo; age: ValInfo };

// not the star colours (blue to orange), not the distance error's green to red, and none of the layers' colours
const TYPES = [
  { key: "main", name: "Main sequence", colour: "#0fd6b4", M: 4 },
  { key: "subgiant", name: "Subgiants", colour: "#ffe03a", M: 3 },
  { key: "giant", name: "Giants", colour: "#ee2fae", M: 1 },
  { key: "white", name: "White dwarfs", colour: "#ffffff", M: 12 },
];
// the two value maps, low on the left. Neither runs blue to white to orange as Temperature does, and they differ from
// each other: Metallicity runs from rose through white (the median, about the Sun's) to green; Age from gold through
// rose and magenta to violet, colour all the way. Neither is Star type's teal. The colours change where most stars are. The stops are places on the scale, 0 to 1
const VALUES: Record<ValKey, { name: string; tip: string; unit: string; ticks: number[]; sun: number; stops: [number, string][] }> = {
  mh: {
    name: "Metallicity",
    tip: "How much of a star is made of elements heavier than helium, against the Sun: [M/H] in dex. 0 is the Sun's share, -1 a tenth of it, +0.3 twice it. Old stars of the halo are poor in metals; young stars of the disc are rich. From Gaia DR4: GSP-Phot, from the star's BP/RP spectrum, and for 1.3 million bright stars GSP-Spec, from its RVS spectrum. Hot stars have none here: their spectra say too little about it.",
    unit: "dex", ticks: [-1, -0.5, 0, 0.5], sun: 0,
    stops: [[0, "#ff2f86"], [0.533, "#ff4f9c"], [0.633, "#f4eef4"], [0.747, "#2fe87a"]],   // -1, -0.2, -0.05 (the median), +0.12
  },
  age: {
    name: "Age",
    tip: "How long ago the star formed, in billions of years. From Gaia DR4's FLAME, which fits stellar models to the star's temperature, luminosity and metallicity. Red dwarfs of under half the Sun's mass have none here: they change too slowly for their age to show.",
    unit: "Gyr", ticks: [0.1, 0.3, 1, 3, 10], sun: 4.6,
    stops: [[0.326, "#ffd23a"], [0.548, "#ff4f6a"], [0.72, "#d84dff"], [0.887, "#6a4dff"]],   // 0.5, 1.5, 3.5 and 8 Gyr
  },
};
const place = (s: ValInfo["scale"], v: number) => Math.max(0, Math.min(1, s.kind === "log" ? Math.log(v / s.lo) / Math.log(s.hi / s.lo) : (v - s.lo) / (s.hi - s.lo)));
const valueAt = (s: ValInfo["scale"], t: number) => s.kind === "log" ? s.lo * (s.hi / s.lo) ** t : s.lo + t * (s.hi - s.lo);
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

// ---------- the value maps (1.4 prototype) ----------
const VSET = /* wgsl */`
struct ValSet {
  range: vec4f,                                      // from, to on the scale; z: 1 while a stretch is singled out; w: 1 while anything is
  lift: f32, rest: f32, even: f32, pivot: f32,       // singled out: times this; out of the stretch: times this. Evening out
  reach: f32, region: f32, gain: f32, none: f32,     // the pixels around: how far, how much; all light times this; no value: times this
  stops: array<vec4f, 4>,                            // linear colour, and its place on the scale
};
`;
// the value's bytes and settings beside Star type's (6, 7), whose box and dust a box on the chart uses
const VSTAR = STAR + VSET + /* wgsl */`
@group(0) @binding(9) var<storage, read> valOf: array<u32>;   // four stars to a word, see pipeline/value_maps.py
@group(0) @binding(10) var<uniform> valSet: ValSet;
struct ValStar { has: bool, t: f32, on: bool };
fn valStar(j: u32, M: f32, ci: u32) -> ValStar {
  let b = (valOf[j >> 2u] >> ((j & 3u) * 8u)) & 0xffu;
  let t = f32(max(b, 1u) - 1u) / 254.0;
  let inRange = valSet.range.z == 0.0 || (t >= valSet.range.x && t <= valSet.range.y);
  return ValStar(b > 0u, t, b > 0u && inRange && mapStar(j, M, ci).on);
}
`;
// three sums per pixel: the light of stars with a value, that light times the place on the scale, and the light of the rest
const VALUE_HOOKS = {
  bindings: VSTAR + /* wgsl */`
var<private> valT: f32;
var<private> valOn: bool;
fn mapWrite(x: i32, y: i32, rgb: vec3f, salt: u32) -> bool {
  let u = u32(min(dot(rgb, vec3f(0.2126, 0.7152, 0.0722)) * 4096.0, 2.0e7) + rnd(salt));
  if (u == 0u) { return true; }
  let k = (u32(y) * u32(frame.screen.x) + u32(x)) * 4u;
  if (valOn) {
    atomicAdd(&light[k], u);
    let ut = u32(f32(u) * valT + rnd(salt + 3u));
    if (ut > 0u) { atomicAdd(&light[k + 1u], ut); }
  } else { atomicAdd(&light[k + 2u], u); }
  return true;
}
`,
  star: /* wgsl */`
  let vs = valStar(i, M, ci);
  valT = vs.t; valOn = vs.on;
  rgb = vec3f(select(select(valSet.none, valSet.rest, vs.has), 1.0, vs.on));
  fsun *= pow(10.0, 0.4 * valSet.even * clamp(M - valSet.pivot, -8.0, 14.0)) * valSet.gain * select(1.0, valSet.lift, vs.on && valSet.range.w > 0.0);
`,
  add: /* wgsl */`if (mapWrite(x, y, rgb, salt)) { return; }`,
};
const VALUE_PICK_HOOKS = { bindings: VSTAR, star: /* wgsl */`if (!valStar(i, M, (st.packed >> 16u) & 0xffu).on) { return 0.0; }` };
const TONE_VALUES = VSET + /* wgsl */`
@group(0) @binding(1) var<storage, read> light: array<u32>;
@group(0) @binding(2) var<uniform> valSet: ValSet;
@group(0) @binding(3) var<storage, read> atlas: array<u32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(p[i], 0.0, 1.0);
}
fn srgb(c: vec3f) -> vec3f {
  return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, 12.92 * c, c <= vec3f(0.0031308));
}
fn sums(p: vec2i) -> vec3f {
  let q = clamp(p, vec2i(0), vec2i(frame.screen) - 1);
  let k = (u32(q.y) * u32(frame.screen.x) + u32(q.x)) * 4u;
  return vec3f(f32(light[k]), f32(light[k + 1u]), f32(light[k + 2u])) / 4096.0;
}
fn ramp(t: f32) -> vec3f {
  var c = valSet.stops[0].rgb;
  for (var i = 1; i < 4; i++) {
    let a = valSet.stops[i - 1]; let b = valSet.stops[i];
    if (t > a.w) { c = mix(a.rgb, b.rgb, clamp((t - a.w) / max(b.w - a.w, 1e-6), 0.0, 1.0)); }
  }
  return c / max(c.r, max(c.g, c.b));
}
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let at = vec2i(pos.xy);
  let here = sums(at);
  let ka = (u32(at.y) * u32(frame.screen.x) + u32(at.x)) * 3u;
  let grey = dot(vec3f(f32(atlas[ka]), f32(atlas[ka + 1u]), f32(atlas[ka + 2u])), vec3f(0.2126, 0.7152, 0.0722)) / 4096.0 * valSet.gain;
  let L = here.x + here.z;
  let b = log2(1.0 + 25.0 * (L + grey)) / log2(26.0);   // the atlas's own tone curve
  if (here.x <= 0.0) { return vec4f(srgb(clamp(vec3f(b), vec3f(0.0), vec3f(1.0))), 1.0); }
  // the mean place around, each pixel with a value counting about the same however bright
  let px = max(1.0, frame.screen.y / 1000.0) * valSet.reach;
  var w = 0.0; var tw = 0.0;
  for (var i = 0; i < 24; i++) {
    let a = f32(i) * 2.399963;
    let v = sums(at + vec2i(round(vec2f(cos(a), sin(a)) * sqrt((f32(i) + 0.5) / 24.0) * px)));
    let k = 1.0 / (v.x + 0.05);
    w += v.x * k; tw += v.y * k;
  }
  let crowd = smoothstep(0.3, 0.8, w / 24.0);
  let t = mix(here.y / here.x, tw / max(w, 1e-6), crowd * valSet.region);
  var o = mix(ramp(t) * min(b, 1.0), vec3f(1.0), 0.35 * smoothstep(1.0, 1.8, b));   // only the brightest lean to white
  o = mix(o, vec3f(min(b, 1.0)), (here.z + grey) / (L + grey));   // stars without a value, and the light maps: no colour
  return vec4f(srgb(clamp(o, vec3f(0.0), vec3f(1.0))), 1.0);
}
`;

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
  // 1.4 prototype: which map colours the stars (on: any but Temperature), the value maps' files, and a stretch singled out
  let kind: Kind = "temp", vals: Vals | null = null, range: [number, number] | null = null;
  const valBufs: Partial<Record<ValKey, GPUBuffer>> = {};
  const valOf = () => (kind === "mh" || kind === "age" ? kind : null);
  let loading: number | null = null;                    // the share of star-types.bin that is in, while it downloads
  const tune = { even: 0.5, pivot: 2, rest: 0.03, reach: 7, region: 0.85, sharp: 6, gain: 3 };
  const vtune = { even: 0.5, pivot: 2, rest: 0.03, none: 0.35, reach: 7, region: 0.85, gain: 3 };

  // ---------- on the GPU ----------
  const setBuf = device.createBuffer({ label: "value maps", size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const valBuf = device.createBuffer({ label: "value maps", size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  let valSplat: GPUComputePipeline | null = null, valTone: GPURenderPipeline | null = null;
  let valBG: { key: ValKey; g: Groups } | null = null, valToneBG: GPUBindGroup | null = null, valAtlas: GPUBuffer | null = null;
  let valPicks: { key: ValKey; ps: { pipe: GPUComputePipeline; bg: Groups }[] } | null = null;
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
  // the value maps read their own bytes and settings (stars.bin only)
  const EXT: Record<ValKey, string> = { mh: ".m", age: ".a" };   // the tiles' side files
  const valGroup = (p: GPUComputePipeline, key: ValKey, to: GPUBuffer, frame = h.frame, sprites = h.sprites): Groups => h.pool
    ? perSlab((s) => group(p, { 0: frame, 1: s.stars, 2: to, 3: h.colours, 4: h.hues, 5: sprites, 6: s.types!, 7: setBuf, 8: s.list, 9: s.side[EXT[key]], 10: valBuf }))
    : group(p, { 0: frame, 1: h.stars, 2: to, 3: h.colours, 4: h.hues, 5: sprites, 6: ofBuf!, 7: setBuf, 9: valBufs[key]!, 10: valBuf });
  // set a pass up; with the tiles, also dispatch it over the slabs
  const run = (cp: GPUComputePassEncoder, p: GPUComputePipeline, g: Groups) => {
    if (typeof g === "function") h.pool!.dispatch(cp, p, g);
    else { cp.setPipeline(p); cp.setBindGroup(0, g); }
  };
  const hooked = (code: string, parts: Record<string, string>) =>
    hook(code, h.pool ? Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, slotted(v).split("valStar(i,").join("valStar(slot,")])) : parts);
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

  function sendVal() {
    const key = valOf();
    if (!key) return;
    const b = new ArrayBuffer(128), f = new Float32Array(b);
    f.set([range?.[0] ?? 0, range?.[1] ?? 1, range ? 1 : 0, range || box ? 1 : 0], 0);
    f.set([range || box ? 1.5 : 1, vtune.rest, vtune.even, vtune.pivot, vtune.reach, vtune.region, vtune.gain * Math.max(1, devicePixelRatio), vtune.none], 4);
    VALUES[key].stops.forEach(([at, hex], i) => f.set([...linear(hex), at], 12 + i * 4));
    device.queue.writeBuffer(valBuf, 0, b);
  }

  // a value map's bytes, the stars this device holds; one download each, whoever asks first
  const valGetting: Partial<Record<ValKey, Promise<boolean>>> = {};
  const needVal = (key: ValKey) => valGetting[key] ??= downloadVal(key).then((ok) => { if (!ok) delete valGetting[key]; return ok; });
  async function downloadVal(key: ValKey) {
    fetching = key; render();
    loading = 0; progress();
    if (h.pool) {
      try { await h.pool.loadSide(EXT[key], (share) => { loading = share; progress(); }); valBufs[key] = h.pool.slabs[0].side[EXT[key]]; return true; }
      catch (e) { console.error(e); h.toast("The map did not download. Try again."); return false; }
      finally { loading = null; progress(); fetching = "type"; }
    }
    try {
      const res = await fetch(`/values/${key}.bin`);
      if (!res.ok || !res.body) throw new Error(`${key}.bin: HTTP ${res.status}`);
      const all = new Uint8Array(Math.ceil((h.held + 1) / 4) * 4);   // the Sun after them: 0, no value
      const reader = res.body.getReader();
      let at = 0;
      while (at < h.held) {
        const { done, value } = await reader.read();
        if (done) throw new Error(`${key}.bin: ended at ${at} of ${h.held} bytes`);
        all.set(value.subarray(0, h.held - at), at);
        at = Math.min(h.held, at + value.length);
        loading = at / h.held; progress();
      }
      reader.cancel().catch(() => {});
      const buf = device.createBuffer({ label: "value maps", size: all.length, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(buf, 0, all);
      valBufs[key] = buf;
      return true;
    } catch (e) {
      console.error(e); h.toast("The map did not download. Try again.");
      return false;
    } finally { loading = null; progress(); fetching = "type"; }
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
      ofBuf = device.createBuffer({ label: "value maps", size: all.length, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(ofBuf, 0, all);
      return true;
    } catch (e) {
      console.error(e); h.toast("The map did not download. Try again.");
      return false;
    } finally { loading = null; progress(); }
  }

  // ---------- what can be picked ----------
  async function colourBy(to: boolean | Kind) {
    const k: Kind = to === true ? "type" : to === false ? "temp" : to;
    if (k === "type" && !(await need())) return;
    // a value map needs Star type's file as well, for a box on the chart
    if ((k === "mh" || k === "age") && !((await need()) && (await needVal(k)))) return;
    kind = k; on = k !== "temp"; range = null;
    if (k !== "type") only = null;
    box = null;
    h.starsColoured(); changed();
  }
  function singleRange(r: [number, number] | null) { range = r; changed(); }
  async function single(b: Box | null, i: number | null) {
    box = b; only = i;
    if (singled() && !(await need())) { box = null; only = null; }
    changed();
  }
  function changed() { if (ofBuf) send(); sendVal(); render(); }

  // ---------- the panel ----------
  const el = (tag: string, cls = "", text = "") => { const e = document.createElement(tag); e.className = cls; e.textContent = text; return e; };
  const click = (e: HTMLElement, f: () => void) => { e.onclick = (ev) => { ev.stopPropagation(); f(); }; return e; };
  const said = (n: number) => n < 1e5 ? n.toLocaleString("en-US") : `${(n / 1e6).toFixed(1)}M`;
  let bar: HTMLElement | null = null;
  let fetching: Kind = "type";   // the map whose file is downloading, whose row shows how far it is
  // written into the panel as it stands: building it anew would drop a box that is being dragged
  function progress() { if (bar) bar.textContent = loading === null ? "" : `Loading ${Math.round(loading * 100)}%`; }
  function render() {
    button.classList.toggle("set", on || singled());
    panel.textContent = ""; bar = null;
    if (!info) return;
    panel.append(el("h3", "", "Colour stars by"));
    const choice = el("div", "mchoice"); panel.append(choice);
    const kinds: [string, Kind, string][] = [["Temperature", "temp", ""], ["Star type", "type", ""]];
    if (vals) kinds.push([VALUES.mh.name, "mh", VALUES.mh.tip], [VALUES.age.name, "age", VALUES.age.tip]);
    for (const [name, k, tip] of kinds) {
      const b = click(el("button", "mrow" + (kind === k && !h.errorColours() ? " on" : "")), () => { void colourBy(k); });
      b.append(el("span", "radio"), el("span", "", name));
      if (tip) b.title = tip;
      if (k === fetching) { bar = el("span", "mn"); b.append(bar); progress(); }
      choice.append(b);
    }
    const vk = valOf();
    if (vk && vals) { panel.append(valueKey(vk, vals[vk]), chart(info.chart)); return; }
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
    // a value map (#99): each cell in the colour of its stars' mean place on the scale, grey where none has a value
    const vk = valOf(), V = vk && vals ? vals[vk] : null, vink = vk ? inkOf(vk) : null, dens = V ? vals!.chart.d : q.d;
    const cells = document.createElement("canvas"); cells.width = q.nx; cells.height = q.ny;
    const cg = cells.getContext("2d")!, img = cg.createImageData(q.nx, q.ny);
    const draw = () => {
      for (let y = 0, k = 0; y < q.ny; y++) for (let x = 0; x < q.nx; x++, k++) {
        const c = q.c0 + (x + 0.5) / q.nx * (q.c1 - q.c0), m = q.m0 + (y + 0.5) / q.ny * (q.m1 - q.m0);
        const vb = V ? V.cells[k] : 0, vt = (vb - 1) / 254;
        const lit = (box ? c >= box[0] && c <= box[1] && m >= box[2] && m <= box[3] : V ? true : only === null || q.t[k] === only)
          && (!V || !range || (vb > 0 && vt >= range[0] && vt <= range[1]));
        img.data.set(V ? (vb ? vink!(vt) : [110, 110, 110]) : on ? inks[q.t[k]] : warm[x], k * 4);
        img.data[k * 4 + 3] = dens[k] ? 255 * (0.3 + 0.7 * (dens[k] / 255) ** 1.3) * (lit ? 1 : 0.2) * (V && !vb ? 0.5 : 1) : 0;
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
      sendVal();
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

  // ---------- a value map's key and chart (1.4 prototype) ----------
  const inkOf = (key: ValKey) => {
    const stops = VALUES[key].stops.map(([at, hex]) => [at, linear(hex)] as const);
    return (t: number) => {
      let c = stops[0][1];
      for (let i = 1; i < stops.length; i++) if (t > stops[i - 1][0]) {
        const [a, ca] = stops[i - 1], [b, cb] = stops[i], f = Math.min(1, (t - a) / Math.max(b - a, 1e-6));
        c = ca.map((v, j) => v + (cb[j] - v) * f);
      }
      const top = Math.max(...c); return c.map((v) => shown(v / top));
    };
  };
  const tick = (key: ValKey, v: number) => key === "mh" ? (v > 0 ? `+${v}` : v < 0 ? `\u2212${-v}` : "0") : `${v}`;
  // the scale, low on the left: how many stars are at each place on it, in the map's colours; drag along it to single a stretch out
  function valueKey(key: ValKey, I: ValInfo) {
    const V = VALUES[key], ink = inkOf(key);
    const wrap = el("div", "mkey"), cv = document.createElement("canvas"), foot = el("div", "mfoot");
    const w = 336, hh = 74, top = 6, bars = 40, strip = 52, labels = 70;
    cv.width = w * 2; cv.height = hh * 2;
    const g = cv.getContext("2d")!; g.scale(2, 2);
    const max = Math.max(...I.hist), n = I.hist.length, bw = w / n;
    const draw = () => {
      g.clearRect(0, 0, w, hh);
      I.hist.forEach((c, i) => {
        const t = (i + 0.5) / n, lit = !range || (t >= range[0] && t <= range[1]);
        const [r, gg, b] = ink(t); g.fillStyle = `rgba(${r},${gg},${b},${lit ? 1 : 0.22})`;
        const y = top + bars * (1 - c / max); g.fillRect(i * bw, y, Math.max(1, bw - 0.6), top + bars - y);
      });
      for (let x = 0; x < w; x++) { const [r, gg, b] = ink((x + 0.5) / w); g.fillStyle = `rgb(${r},${gg},${b})`; g.fillRect(x, strip - 5, 1, 5); }
      if (range) { g.strokeStyle = "#fff"; g.lineWidth = 1; g.strokeRect(range[0] * w + 0.5, top - 3, (range[1] - range[0]) * w - 1, strip - top + 3); }
      g.font = "11px Oxanium, sans-serif"; g.fillStyle = "#c8c8c8"; g.textBaseline = "alphabetic";
      V.ticks.forEach((v, i) => {
        const x = place(I.scale, v) * w;
        g.fillRect(Math.round(x) - 0.5, strip + 1, 1, 4);
        g.textAlign = i === 0 && x < 8 ? "left" : i === V.ticks.length - 1 && x > w - 12 ? "right" : "center";
        g.fillText(i === V.ticks.length - 1 ? `${tick(key, v)} ${V.unit}` : tick(key, v), x, labels);
      });
      const sx = place(I.scale, V.sun) * w;
      g.fillStyle = "rgba(255,255,255,0.75)"; g.fillRect(Math.round(sx) - 0.5, top + 4, 1, strip - top - 4);
      g.textAlign = "left"; g.fillText("Sun", sx + 4, top + 9);
    };
    draw();
    const at = (e: PointerEvent) => { const r = cv.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
    let from: number | null = null;
    cv.onpointerdown = (e) => { e.stopPropagation(); cv.setPointerCapture(e.pointerId); from = at(e); };
    cv.onpointermove = (e) => {
      if (from === null) return;
      const t = at(e); range = [Math.min(from, t), Math.max(from, t)];
      sendVal(); draw();
    };
    cv.onpointerup = cv.onpointercancel = () => {
      if (from === null) return;
      from = null;
      singleRange(range && range[1] - range[0] >= 0.01 ? range : null);   // a click lets go of it
    };
    cv.title = range ? `${fmt(key, I, range[0])} to ${fmt(key, I, range[1])} ${V.unit}` : `Median ${fmt(key, I, place(I.scale, I.median))} ${V.unit}`;
    const none = el("div", "mnone"), sw = el("i");
    none.append(sw, el("span", "", "No value, dimmed"), el("span", "mn", said(vals!.count - I.count)));
    none.title = `${said(I.count)} of ${said(vals!.count)} stars have a ${V.name.toLowerCase()}`;
    if (range) foot.append(el("span", "", `${fmt(key, I, range[0])} to ${fmt(key, I, range[1])} ${V.unit}`), click(el("button", "", "Show every star"), () => singleRange(null)));
    else foot.append(el("span", "", "Drag along the scale to single stars out"));
    wrap.append(cv, foot, none);
    return wrap;
  }
  const fmt = (key: ValKey, I: ValInfo, t: number) => {
    const v = valueAt(I.scale, t);
    return key === "mh" ? (v >= 0 ? "+" : "\u2212") + Math.abs(v).toFixed(2) : v < 1 ? v.toFixed(2) : v.toFixed(1);
  };
  // the small file says whether the maps are there at all, and whether they are for this stars.bin
  async function offer() {
    try {
      const j = await (await fetch("/star-types.json")).json();
      if (j.count !== h.inFile) throw new Error(`star-types.json is for ${j.count} stars, stars.bin has ${h.inFile}`);
      const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      info = { ...j, chart: { ...j.chart, d: bytes(j.chart.d), t: bytes(j.chart.t) } };
      button.classList.remove("hidden"); render();
    } catch (e) { console.info("no maps:", e); }
    // 1.4 (#99): the value maps, for stars.bin or for the tiles' build
    if (!info) return;
    try {
      const b = h.pool ? await openBuild() : null;
      const res = await fetch(b ? b.base + "maps.json" : "/values/values.json");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      const want = b ? b.trees.reduce((n, t) => n + t.index.stars, 0) : h.inFile;
      if (j.count !== want) throw new Error(`the value maps are for ${j.count} stars, the atlas has ${want}`);
      const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      vals = { count: j.count, chart: { d: bytes(j.chart.d) }, mh: { ...j.mh, cells: bytes(j.mh.cells) }, age: { ...j.age, cells: bytes(j.age.cells) } };
      render();
    } catch (e) { console.info("no 1.4 maps:", e); }
  }
  void offer();

  return {
    render,
    /** Coloured by distance error now, so not by type. */
    off() { on = false; kind = "temp"; only = null; range = null; changed(); },
    /** Before a frame's passes. atlas: the light buffer the atlas's own shaders use. */
    begin(enc: GPUCommandEncoder, w: number, hh: number, atlas: GPUBuffer) {
      const vk = valOf();
      if (vk && valBufs[vk]) {
        valSplat ??= compute(hooked(h.splat, VALUE_HOOKS));
        if (!valTone) {
          const module = device.createShaderModule({ code: h.common + TONE_VALUES });
          valTone = device.createRenderPipeline({ layout: "auto", vertex: { module, entryPoint: "vs" },
            fragment: { module, entryPoint: "fs", targets: [{ format: h.format }] }, primitive: { topology: "triangle-list" } });
        }
        if (light?.size !== w * hh * 16 || valBG?.key !== vk || valAtlas !== atlas) {
          if (light?.size !== w * hh * 16) {
            light?.destroy();
            light = device.createBuffer({ label: "value maps", size: w * hh * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
            typeBG = toneBG = null;
          }
          valAtlas = atlas;
          valBG = { key: vk, g: valGroup(valSplat, vk, light) }; valToneBG = group(valTone, { 0: h.frame, 1: light, 2: valBuf, 3: atlas });
        }
        enc.clearBuffer(light);
        return;
      }
      if (!ofBuf) return;
      if (on) {
        typeSplat ??= compute(hooked(h.splat, TYPE_HOOKS));
        if (!typeTone) {
          const module = device.createShaderModule({ code: h.common + TONE_TYPES });
          typeTone = device.createRenderPipeline({ layout: "auto", vertex: { module, entryPoint: "vs" },
            fragment: { module, entryPoint: "fs", targets: [{ format: h.format }] }, primitive: { topology: "triangle-list" } });
        }
        if (light?.size !== w * hh * 16 || !typeBG || !toneBG) {
          if (light?.size !== w * hh * 16) {
            light?.destroy();
            light = device.createBuffer({ label: "value maps", size: w * hh * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
            valBG = null;
          }
          typeBG = splatGroup(typeSplat, light); toneBG = group(typeTone, { 0: h.frame, 1: light, 2: setBuf, 3: atlas });
        }
        enc.clearBuffer(light);
      } else {
        light?.destroy(); light = null; typeBG = toneBG = null; valBG = null;
        if (box) {
          boxSplat ??= compute(hooked(h.splat, BOX_HOOKS));
          if (atlasLight !== atlas) { atlasLight = atlas; boxBG = splatGroup(boxSplat, atlas); }
        }
      }
    },
    /** Set up the pass that adds up the stars' light. False: the atlas uses its own. */
    splat(cp: GPUComputePassEncoder) {
      const vk = valOf();
      if (vk) { if (!valBufs[vk] || !valBG) return false; run(cp, valSplat!, valBG.g); return true; }
      if (!ofBuf || !(on || box)) return false;
      run(cp, on ? typeSplat! : boxSplat!, on ? typeBG! : boxBG!);
      return true;
    },
    tone(rp: GPURenderPassEncoder) {
      if (valOf()) { if (!valToneBG) return false; rp.setPipeline(valTone!); rp.setBindGroup(0, valToneBG); rp.draw(3); return true; }
      if (!ofBuf || !on) return false;
      rp.setPipeline(typeTone!); rp.setBindGroup(0, toneBG!); rp.draw(3);
      return true;
    },
    /** What the map shows now, as a word that changes when it does. */
    shows: () => valOf() ? [kind, range, box, !!valBufs[valOf()!]].join() : !ofBuf || !(on || box) ? "" : [on, only, box, tune.reach].join(),
    /** #76: the map for a picture of the sky all round, or null when the atlas's own shaders draw it. */
    round(enc: GPUCommandEncoder, to: { N: number; frame: GPUBuffer; light: GPUBuffer; sprites: GPUBuffer }) {
      const vk = valOf();
      if (vk) {
        // the value maps' own pass and tone, for the other frame
        if (!valSplat || !valTone || !valBufs[vk]) return null;
        if (side?.by !== valSplat || (side as any).key !== vk) {
          side?.light?.destroy();
          const light = device.createBuffer({ label: "value maps", size: to.N * to.N * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
          side = Object.assign({ light, by: valSplat, splat: valGroup(valSplat, vk, light, to.frame, to.sprites) as Groups,
            tone: group(valTone, { 0: to.frame, 1: light, 2: valBuf, 3: to.light }) }, { key: vk });
        }
        const V = side!;
        enc.clearBuffer(V.light!);
        return {
          splat(cp: GPUComputePassEncoder) { run(cp, V.by, V.splat); },
          tone(rp: GPURenderPassEncoder) { rp.setPipeline(valTone!); rp.setBindGroup(0, V.tone!); rp.draw(3); return true; },
        };
      }
      const by = !ofBuf ? null : on ? typeSplat : box ? boxSplat : null;
      if (!by) { side?.light?.destroy(); side = null; return null; }
      if (side?.by !== by) {
        side?.light?.destroy();
        const light = on ? device.createBuffer({ label: "value maps", size: to.N * to.N * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }) : null;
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
      const vk = valOf();
      if (vk) {
        if (!(range || box) || !valBufs[vk] || !ofBuf) return false;
        if (valPicks?.key !== vk) {
          const code = hooked(h.pick, VALUE_PICK_HOOKS);
          valPicks = { key: vk, ps: ["best", "which"].map((e) => { const pipe = compute(code, e);
            return { pipe, bg: h.pool ? perSlab((s) => group(pipe, { 0: h.frame, 1: s.stars, 2: h.pickAt, 3: h.pickOut, 6: s.types!, 7: setBuf, 8: s.list, 9: s.side[EXT[vk]], 10: valBuf }))
              : group(pipe, { 0: h.frame, 1: h.stars, 2: h.pickAt, 3: h.pickOut, 6: ofBuf!, 7: setBuf, 9: valBufs[vk]!, 10: valBuf }) }; }) };
        }
        for (const p of valPicks.ps) { run(cp, p.pipe, p.bg); if (!h.pool) cp.dispatchWorkgroups(gx, gy); }
        return true;
      }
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
    colourBy, single, singleRange, get state() { return { on, only, box, kind, range, ready: valOf() ? !!valBufs[valOf()!] : !!ofBuf }; },
  };
}
