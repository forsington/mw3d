// PROTOTYPE (ticket #9, throwaway): how should the stars and the sky look?
// Three looks on one page, switched with ?variant=A|B|C and the floating bar (← → keys).
// One WebGPU engine (the compute splat from ticket #7); the looks differ in exposure policy, tone curve,
// what colour means, how certainty is drawn, which markers exist, and the slider's form.
// Hacks are fine here. Nothing in this file is meant to survive into the build.

type Meta = {
  count: number;
  colours: number[][];
  sunColour: number[];
  named: Record<string, { row: number; pos: [number, number, number] }>;
  lines: Record<string, [string, string][]>;
};

type Look = {
  key: "A" | "B" | "C" | "D";
  name: string;
  tone: 0 | 1 | 2;            // 0 Reinhard on luminance, 1 filmic with lifted glow, 2 logarithmic
  certainty: 0 | 1 | 2 | 3;   // 0 light smeared along the line of sight, 1 star drifts through its range, 2 hue, 3 not drawn
  colourStrength: number;     // 1 = true star colours
  sunWhite: boolean;          // white point at the Sun's colour instead of D65
  glowStart: number;          // display units where a star stops brightening and grows a glow
  glowSize: number;           // pixels
  exposureMode: "camera" | "control" | "meter" | "camera+slider"; // follows distance from the Sun, a visible control, or metered from the image
  ev: number;                 // exposure offset in stops
  background: [number, number, number];
  markers: Record<MarkerKey, boolean>;
  slider: "line" | "vertical" | "steps";
};

type MarkerKey = "sun" | "centre" | "rings" | "constellations" | "labels" | "grid";
const MARKER_NAMES: Record<MarkerKey, string> = {
  sun: "Sun", centre: "Galactic centre", rings: "Distance rings", constellations: "Orion, Big Dipper",
  labels: "Star names", grid: "Longitude lines",
};

const LOOKS: Look[] = [
  {
    key: "A", name: "Photograph", tone: 0, certainty: 0, colourStrength: 1.0, sunWhite: false,
    glowStart: 0.9, glowSize: 2.2, exposureMode: "camera", ev: 0, background: [0, 0, 0],
    markers: { sun: false, centre: false, rings: false, constellations: false, labels: false, grid: false },
    slider: "line",
  },
  {
    key: "B", name: "Vivid", tone: 1, certainty: 1, colourStrength: 2.6, sunWhite: true,
    glowStart: 0.5, glowSize: 5.0, exposureMode: "control", ev: 0, background: [0.004, 0.005, 0.012],
    markers: { sun: true, centre: true, rings: true, constellations: true, labels: false, grid: false },
    slider: "vertical",
  },
  {
    key: "C", name: "Chart", tone: 2, certainty: 2, colourStrength: 1.0, sunWhite: true,
    glowStart: 2.0, glowSize: 1.2, exposureMode: "meter", ev: 0, background: [0.043, 0.063, 0.125],
    markers: { sun: true, centre: true, rings: true, constellations: true, labels: true, grid: true },
    slider: "steps",
  },
  {
    // the owner's pick (2026-12-19): A's colours and slider, C's tone curve, exposure follows the camera with a
    // slider to override it, a toggle between true colour and certainty colour, every marker off at the start
    key: "D", name: "Chosen", tone: 2, certainty: 3, colourStrength: 1.0, sunWhite: false,
    glowStart: 2.0, glowSize: 1.2, exposureMode: "camera+slider", ev: 0, background: [0, 0, 0],
    markers: { sun: false, centre: false, rings: false, constellations: false, labels: false, grid: false },
    slider: "line",
  },
];

const PC_IN_LY = 3.2615637771674333;
const R0 = 8122.0, ZSUN = 20.8;
const SCALE = 4096; // integer units per display unit

// ---------- small math (f64 on the CPU) ----------
type V3 = [number, number, number];
const add3 = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul3 = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const len3 = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm3 = (a: V3): V3 => mul3(a, 1 / (len3(a) || 1));
const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const f32 = Math.fround;

// ---------- camera ----------
const cam = { pos: [0, 0, 0] as V3, yaw: 0, pitch: 0, fov: 60 * Math.PI / 180, speed: 1 };
function forward(): V3 {
  return [Math.cos(cam.pitch) * Math.cos(cam.yaw), Math.cos(cam.pitch) * Math.sin(cam.yaw), Math.sin(cam.pitch)];
}
function basis() {
  const f = forward();
  const r = norm3(cross3(f, [0, 0, 1]));
  const u = cross3(r, f);
  return { f, r, u };
}
function lookAt(target: V3) {
  const d = norm3(sub3(target, cam.pos));
  cam.yaw = Math.atan2(d[1], d[0]);
  cam.pitch = Math.asin(Math.max(-1, Math.min(1, d[2])));
}

// view-projection for vectors relative to `origin`, column-major for WGSL
function viewProj(origin: V3, aspect: number): Float64Array {
  const { f, r, u } = basis();
  const t = sub3(origin, cam.pos); // origin - camera (small when origin = rounded camera)
  // view: rows r, u, -f; translation by t
  const v = [
    r[0], u[0], -f[0], 0,
    r[1], u[1], -f[1], 0,
    r[2], u[2], -f[2], 0,
    dot3(r, t), dot3(u, t), -dot3(f, t), 1,
  ];
  const fy = 1 / Math.tan(cam.fov / 2), fx = fy / aspect, n = 1e-6;
  const p = [fx, 0, 0, 0, 0, fy, 0, 0, 0, 0, 0, -1, 0, 0, n, 0];
  const m = new Float64Array(16);
  for (let c = 0; c < 4; c++) for (let rr = 0; rr < 4; rr++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += p[k * 4 + rr] * v[c * 4 + k];
    m[c * 4 + rr] = s;
  }
  return m;
}

// ---------- WGSL ----------
const COMMON = /* wgsl */`
struct Frame {
  viewProj: mat4x4f,
  camHigh: vec3f, exposure: f32,
  screen: vec2f, count: u32, row: u32,
  maxQ: u32, certainty: u32, glowStart: f32, glowSize: f32,
  time: f32, tone: u32, seed: u32, pad0: u32,
  background: vec4f,
};
@group(0) @binding(0) var<uniform> frame: Frame;
`;

const SPLAT = COMMON + /* wgsl */`
struct Star { pos: vec3f, packed: u32 };
@group(0) @binding(1) var<storage, read> stars: array<Star>;
@group(0) @binding(2) var<storage, read_write> light: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read> colours: array<vec4f, 256>;   // by temperature, luminance 1
@group(0) @binding(4) var<storage, read> hues: array<vec4f, 256>;      // by certainty, luminance 1

fn pcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
fn rnd(v: u32) -> f32 { return f32(pcg(v)) / 4294967296.0; }

fn addPx(x: i32, y: i32, rgb: vec3f, salt: u32) {
  if (x < 0 || y < 0 || x >= i32(frame.screen.x) || y >= i32(frame.screen.y)) { return; }
  let k = (u32(y) * u32(frame.screen.x) + u32(x)) * 3u;
  // round at random in proportion, so crowds of faint stars still add up
  let v = min(rgb * ${SCALE}.0, vec3f(2.0e7)) + vec3f(rnd(salt), rnd(salt + 1u), rnd(salt + 2u));
  let u = vec3u(v);
  if (u.r > 0u) { atomicAdd(&light[k], u.r); }
  if (u.g > 0u) { atomicAdd(&light[k + 1u], u.g); }
  if (u.b > 0u) { atomicAdd(&light[k + 2u], u.b); }
}

fn project(p: vec3f) -> vec3f {   // pixel x, y and w (w <= 0: behind)
  let clip = frame.viewProj * vec4f(p - frame.camHigh, 1.0);
  if (clip.w <= 0.0) { return vec3f(0.0, 0.0, -1.0); }
  let ndc = clip.xy / clip.w;
  let px = vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5) * frame.screen - 0.5;
  return vec3f(px, clip.w);
}

// one star's light at one place; b in display units
fn splat(p: vec3f, b: f32, rgb: vec3f, glow: bool, salt: u32) {
  let s = project(p);
  if (s.z <= 0.0) { return; }
  let margin = 70.0;
  if (s.x < -margin || s.y < -margin || s.x > frame.screen.x + margin || s.y > frame.screen.y + margin) { return; }
  var core = b;
  if (glow && b > frame.glowStart) {
    core = frame.glowStart;
    let surplus = b - frame.glowStart;
    let r = min(frame.glowSize * log2(1.0 + surplus / frame.glowStart) + 1.0, 64.0);
    if (r >= 1.0) {
      let a = 5.0;
      let norm = 3.14159265 * r * r / a * (1.0 - exp(-a));
      let ri = i32(ceil(r));
      let cx = i32(round(s.x)); let cy = i32(round(s.y));
      for (var dy = -ri; dy <= ri; dy++) {
        for (var dx = -ri; dx <= ri; dx++) {
          let d2 = f32(dx * dx + dy * dy) / (r * r);
          if (d2 > 1.0) { continue; }
          addPx(cx + dx, cy + dy, rgb * (surplus * exp(-a * d2) / norm), salt + u32((dy + 64) * 131 + dx) * 3u);
        }
      }
    } else { core = b; }
  }
  if (s.x < -1.0 || s.y < -1.0 || s.x > frame.screen.x || s.y > frame.screen.y) { return; }
  let cell = floor(s.xy); let f = s.xy - cell;
  let x = i32(cell.x); let y = i32(cell.y);
  let c = rgb * core;
  addPx(x, y, c * (1.0 - f.x) * (1.0 - f.y), salt);
  addPx(x + 1, y, c * f.x * (1.0 - f.y), salt + 7u);
  addPx(x, y + 1, c * (1.0 - f.x) * f.y, salt + 13u);
  addPx(x + 1, y + 1, c * f.x * f.y, salt + 19u);
}

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x + id.y * frame.row;
  if (i >= frame.count) { return; }
  let st = stars[i];
  let q = st.packed >> 24u;
  if (q > frame.maxQ) { return; }
  let M = f32(st.packed & 0xffffu) / 1000.0 - 15.0;
  let ci = (st.packed >> 16u) & 0xffu;
  let rel = pow(10.0, f32(q) / 255.0 * 3.5 - 3.0);
  var rgb = colours[ci].rgb;
  if (frame.certainty == 2u) { rgb = hues[q].rgb; }
  let d = max(length(st.pos), 1e-6);
  let fsun = pow(10.0, -0.4 * M) * 100.0 / (d * d);   // flux at the Sun, 1 = magnitude 0
  let salt = pcg(i ^ frame.seed) ;

  if (frame.certainty == 0u && rel > 0.002) {
    // light spread over the distance range, uniform in parallax: d' = d / (1 + t rel), t in [-1, 1]
    let dn = d / (1.0 + rel);
    let df = select(min(d / (1.0 - rel), 30000.0), 30000.0, rel >= 0.97);
    let a = project(st.pos * (dn / d)); let b = project(st.pos * (df / d));
    var k = 1u;
    if (a.z > 0.0 && b.z > 0.0) { k = clamp(u32(length(a.xy - b.xy) / 1.5) + 1u, 1u, 48u); }
    else if (a.z > 0.0 || b.z > 0.0) { k = 24u; }
    k = min(k, 4u);
    if (k > 1u) {
      let j = rnd((i * 9781u) ^ frame.seed);
      for (var s = 0u; s < k; s++) {
        let t = -1.0 + 2.0 * (f32(s) + j) / f32(k);
        let dd = min(d / max(1.0 + t * rel, 1e-4), 30000.0);
        let p = st.pos * (dd / d);
        let rc = p - frame.camHigh;
        let flux = fsun * dd * dd / max(dot(rc, rc), 1e-12);
        splat(p, flux * frame.exposure / f32(k), rgb, false, salt + s * 101u);
      }
      return;
    }
  }
  var p = st.pos;
  if (frame.certainty == 1u && rel > 0.002) {
    // the star drifts slowly through its distance range and back
    let t = sin(frame.time * 0.7 + rnd(i * 31u) * 6.2831853);
    let dd = min(d / max(1.0 + t * rel, 1e-4), 30000.0);
    p = st.pos * (dd / d);
  }
  let rc = p - frame.camHigh;
  let dp = length(p);
  let flux = fsun * dp * dp / max(dot(rc, rc), 1e-12);
  splat(p, flux * frame.exposure, rgb, true, salt);
}
`;

const METER = COMMON + /* wgsl */`
@group(0) @binding(1) var<storage, read> light: array<u32>;
@group(0) @binding(2) var<storage, read_write> hist: array<atomic<u32>, 65>;
@compute @workgroup_size(16, 16)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= 192u || id.y >= 120u) { return; }
  let x = u32((f32(id.x) + 0.5) / 192.0 * frame.screen.x);
  let y = u32((f32(id.y) + 0.5) / 120.0 * frame.screen.y);
  let k = (y * u32(frame.screen.x) + x) * 3u;
  let L = (0.2126 * f32(light[k]) + 0.7152 * f32(light[k + 1u]) + 0.0722 * f32(light[k + 2u])) / ${SCALE}.0;
  if (L <= 0.0) { atomicAdd(&hist[64], 1u); return; }
  let bin = u32(clamp(floor((log2(L) + 20.0) * 2.5), 0.0, 63.0));
  atomicAdd(&hist[bin], 1u);
}
`;

const TONE = COMMON + /* wgsl */`
@group(0) @binding(1) var<storage, read> light: array<u32>;
struct VOut { @builtin(position) pos: vec4f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VOut {
  var p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  var o: VOut; o.pos = vec4f(p[i], 0.0, 1.0); return o;
}
fn srgb(c: vec3f) -> vec3f {
  return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, 12.92 * c, c <= vec3f(0.0031308));
}
@fragment fn fs(v: VOut) -> @location(0) vec4f {
  let x = u32(v.pos.x); let y = u32(v.pos.y);
  let k = (y * u32(frame.screen.x) + x) * 3u;
  let c = vec3f(f32(light[k]), f32(light[k + 1u]), f32(light[k + 2u])) / ${SCALE}.0;
  let L = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  var o = vec3f(0.0);
  if (frame.tone == 0u) {
    // Reinhard on luminance: colour kept, highlights roll off to white
    if (L > 0.0) { let Ld = L / (1.0 + L); o = c * (Ld / L); }
    o = o + max(vec3f(Ld0(L)) - o, vec3f(0.0)) * 0.0;
  } else if (frame.tone == 1u) {
    // filmic curve per channel, faint light lifted
    let e = c * 1.4;
    o = (e * (2.51 * e + 0.03)) / (e * (2.43 * e + 0.59) + 0.14);
    o = pow(max(o, vec3f(0.0)), vec3f(0.85));
  } else {
    // logarithmic: every star readable, dense regions do not burn out
    if (L > 0.0) { let Ld = log2(1.0 + 25.0 * L) / log2(26.0); o = c * (min(Ld, 1.4) / L); }
  }
  // overflowing channels bleed into the others, towards white
  let m = max(o.r, max(o.g, o.b));
  if (m > 1.0) { o = mix(o / m, vec3f(1.0), clamp((m - 1.0) * 0.5, 0.0, 1.0)); }
  o = clamp(o + frame.background.rgb * (1.0 - min(L * 4.0, 1.0)), vec3f(0.0), vec3f(1.0));
  return vec4f(srgb(o), 1.0);
}
fn Ld0(L: f32) -> f32 { return 0.0; }
`;

// ---------- page state ----------
const params = new URLSearchParams(location.search);
let look = LOOKS.find((l) => l.key === (params.get("variant") ?? "A")) ?? LOOKS[0];
let sliderPos = 90; // 0..100, 90 = 10 %
let meta: Meta;
let qHist = new Uint32Array(256);
let loaded = 0;
let exposure = 2500;
let controlExposure = 2500; // variant B's slider
let overrideExposure: number | null = null; // variant D: set by dragging its slider, null = follow the camera
let certaintyColour = false; // variant D's toggle
let markersOpen = false;
const cameraExposure = () => 2500 * Math.pow(1 + len3(cam.pos) / 500, 0.75);
const cameraExposureD = () => 2000 * Math.pow(1 + len3(cam.pos) / 500, 1.0); // for the log curve: metered C gave 2,000 at the Sun, 5,200 in flight, 170,000 pulled out
let markersOn: Record<MarkerKey, boolean> = { ...look.markers };
let showDials = false;

function relFromSlider(s: number) {
  return s <= 90 ? 0.01 * Math.pow(10, s / 90) : 0.1 * Math.pow(31, (s - 90) / 10);
}
function qFromRel(rel: number) {
  return Math.max(0, Math.min(255, Math.round((Math.log10(rel) + 3) / 3.5 * 255)));
}
const STEPS = [1, 2, 5, 10, Infinity];

async function main() {
  const canvas = document.getElementById("gpu") as HTMLCanvasElement;
  const loading = document.getElementById("loading")!;
  if (!navigator.gpu) { loading.textContent = "WebGPU is not available in this browser."; return; }
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) { loading.textContent = "No WebGPU adapter."; return; }
  const hasTs = adapter.features.has("timestamp-query");
  const device = await adapter.requestDevice({
    requiredLimits: {
      maxBufferSize: adapter.limits.maxBufferSize,
      maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
    },
    requiredFeatures: hasTs ? ["timestamp-query"] : [],
  });
  const ctx = canvas.getContext("webgpu")!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: "opaque" });

  meta = await (await fetch("/meta.json")).json();
  const N = meta.count;
  const starBuf = device.createBuffer({ size: N * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const colourBuf = device.createBuffer({ size: 256 * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const hueBuf = device.createBuffer({ size: 256 * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const frameBuf = device.createBuffer({ size: 160, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const histBuf = device.createBuffer({ size: 65 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  const histRead = [0, 1, 2].map(() => ({ buf: device.createBuffer({ size: 65 * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }), busy: false }));
  let tsQuery: GPUQuerySet | null = null, tsResolve: GPUBuffer | null = null, tsRead: GPUBuffer | null = null, tsBusy = false;
  if (hasTs) {
    tsQuery = device.createQuerySet({ type: "timestamp", count: 2 });
    tsResolve = device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    tsRead = device.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  }

  const splatPipe = device.createComputePipeline({ layout: "auto", compute: { module: device.createShaderModule({ code: SPLAT }), entryPoint: "main" } });
  const meterPipe = device.createComputePipeline({ layout: "auto", compute: { module: device.createShaderModule({ code: METER }), entryPoint: "main" } });
  const toneMod = device.createShaderModule({ code: TONE });
  const tonePipe = device.createRenderPipeline({
    layout: "auto",
    vertex: { module: toneMod, entryPoint: "vs" },
    fragment: { module: toneMod, entryPoint: "fs", targets: [{ format }] },
    primitive: { topology: "triangle-list" },
  });

  let lightBuf: GPUBuffer | null = null;
  let splatBG: GPUBindGroup, meterBG: GPUBindGroup, toneBG: GPUBindGroup;
  let W = 0, H = 0;
  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.floor(canvas.clientWidth * dpr), h = Math.floor(canvas.clientHeight * dpr);
    if (w === W && h === H && lightBuf) return;
    W = w; H = h; canvas.width = w; canvas.height = h;
    lightBuf?.destroy();
    lightBuf = device.createBuffer({ size: w * h * 12, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    splatBG = device.createBindGroup({ layout: splatPipe.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: frameBuf } }, { binding: 1, resource: { buffer: starBuf } },
      { binding: 2, resource: { buffer: lightBuf } }, { binding: 3, resource: { buffer: colourBuf } },
      { binding: 4, resource: { buffer: hueBuf } }] });
    meterBG = device.createBindGroup({ layout: meterPipe.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: frameBuf } }, { binding: 1, resource: { buffer: lightBuf } },
      { binding: 2, resource: { buffer: histBuf } }] });
    toneBG = device.createBindGroup({ layout: tonePipe.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: frameBuf } }, { binding: 1, resource: { buffer: lightBuf } }] });
  }

  function uploadColours() {
    const white = look.sunWhite ? meta.sunColour : [1, 1, 1];
    const lumOf = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const t = new Float32Array(256 * 4);
    meta.colours.forEach((c0, i) => {
      let c = [c0[0] / white[0], c0[1] / white[1], c0[2] / white[2]];
      const L = lumOf(c);
      c = c.map((v) => Math.max(0, L + (v - L) * look.colourStrength));
      const L2 = lumOf(c) || 1;
      t.set([c[0] / L2, c[1] / L2, c[2] / L2, 1], i * 4);
    });
    device.queue.writeBuffer(colourBuf, 0, t);
    // certainty hues: sure = cool blue-white, 10 % = amber, beyond = red
    const h = new Float32Array(256 * 4);
    for (let q = 0; q < 256; q++) {
      const rel = Math.pow(10, q / 255 * 3.5 - 3);
      const k = Math.max(0, Math.min(1, (Math.log10(rel) + 3) / 2)); // 0.1 % .. 10 %
      const k2 = Math.max(0, Math.min(1, (Math.log10(rel) + 1) / 1.5)); // 10 % .. 300 %
      let c = [0.55 + 0.45 * k, 0.75 + 0.05 * k, 1.0 - 0.75 * k];
      c = [c[0], c[1] * (1 - 0.7 * k2), c[2] * (1 - k2)];
      const L = lumOf(c);
      h.set([c[0] / L, c[1] / L, c[2] / L, 1], q * 4);
    }
    device.queue.writeBuffer(hueBuf, 0, h);
  }

  // ---------- load the stars, brightest first, drawn as they arrive ----------
  const qArr = new Uint8Array(N);
  (async () => {
    const res = await fetch("/stars.bin");
    const reader = res.body!.getReader();
    let off = 0;
    let carry = new Uint8Array(0);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      let chunk = value;
      if (carry.length) { const c = new Uint8Array(carry.length + chunk.length); c.set(carry); c.set(chunk, carry.length); chunk = c; }
      const usable = chunk.length - (chunk.length % 16);
      if (usable) {
        device.queue.writeBuffer(starBuf, off, chunk, 0, usable);
        const dv = new DataView(chunk.buffer, chunk.byteOffset, usable);
        const base = off / 16;
        for (let i = 0; i < usable / 16; i++) { const q = dv.getUint8(i * 16 + 15); qArr[base + i] = q; qHist[q]++; }
        off += usable;
        loaded = off / 16;
      }
      carry = chunk.slice(usable);
      loading.textContent = `Loading stars… ${(loaded / 1e6).toFixed(1)} of ${(N / 1e6).toFixed(1)} million`;
      updateCertaintyCount();
    }
    loading.classList.add("hidden");
  })();

  // ---------- views ----------
  let anim: null | { t0: number; dur: number; from: V3; to: V3; lookFrom: V3; lookTo: V3; centre: V3 } = null;
  function go(view: string) {
    const from = [...cam.pos] as V3;
    const lookFrom = add3(cam.pos, mul3(forward(), Math.max(len3(sub3(cam.pos, [0, 0, 0])), 50)));
    let to: V3, lookTo: V3;
    if (view === "sun") {
      to = [0, 0, 0];
      lookTo = meta.named.Betelgeuse ? mul3(norm3(add3(meta.named.Betelgeuse.pos, meta.named.Rigel?.pos ?? [0, 0, 0])), 100) : [-100, -60, -20];
    } else if (view === "flight") {
      to = [900, -1400, 260]; lookTo = [1800, 1200, -40];
    } else {
      to = [1500, -26000, 15000]; lookTo = [1500, 0, 0];
    }
    anim = { t0: performance.now(), dur: view === "out" || cam.pos[1] < -10000 ? 3200 : 2200, from, to, lookFrom, lookTo, centre: [0, 0, 0] };
  }
  function stepAnim(now: number) {
    if (!anim) return;
    let t = Math.min(1, (now - anim.t0) / anim.dur);
    const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    // position: radius from the Sun interpolated in log, direction interpolated linearly
    const r0 = len3(anim.from) + 1, r1 = len3(anim.to) + 1;
    const r = Math.exp(Math.log(r0) + (Math.log(r1) - Math.log(r0)) * e) - 1;
    const dir = norm3(add3(mul3(norm3(anim.from.some((v) => v) ? anim.from : anim.to), 1 - e), mul3(norm3(anim.to.some((v) => v) ? anim.to : anim.from), e)));
    cam.pos = mul3(dir, r);
    const L = add3(mul3(anim.lookFrom, 1 - e), mul3(anim.lookTo, e));
    if (len3(sub3(L, cam.pos)) > 1e-9) lookAt(L);
    if (t >= 1) { cam.pos = [...anim.to] as V3; lookAt(anim.lookTo); anim = null; }
  }

  // ---------- input ----------
  const keys = new Set<string>();
  addEventListener("keydown", (e) => {
    const tgt = e.target as HTMLElement;
    if (tgt && (tgt.tagName === "INPUT" || tgt.tagName === "TEXTAREA" || tgt.isContentEditable)) return;
    if (e.key === "ArrowLeft") { switchLook(-1); return; }
    if (e.key === "ArrowRight") { switchLook(1); return; }
    if (e.key === "1") go("sun");
    if (e.key === "2") go("flight");
    if (e.key === "3") go("out");
    if (e.key === "d" && e.altKey) {}
    if (e.key === "t") { showDials = !showDials; buildDials(); }
    if (e.key === "c" && look.key === "D") { certaintyColour = !certaintyColour; buildCertainty(); buildLegend(); }
    if (e.key === "m" && look.key === "D") { toggleAllMarkers(); }
    keys.add(e.key.toLowerCase());
    if (e.shiftKey) keys.add("shift");
  });
  addEventListener("keyup", (e) => { keys.delete(e.key.toLowerCase()); if (!e.shiftKey) keys.delete("shift"); });
  addEventListener("blur", () => keys.clear());
  let dragging = false, lx = 0, ly = 0;
  canvas.addEventListener("pointerdown", (e) => { dragging = true; lx = e.clientX; ly = e.clientY; canvas.setPointerCapture(e.pointerId); anim = null; });
  canvas.addEventListener("pointerup", () => { dragging = false; });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const k = cam.fov / canvas.clientHeight;
    cam.yaw += (e.clientX - lx) * k; cam.pitch = Math.max(-1.5705, Math.min(1.5705, cam.pitch + (e.clientY - ly) * k));
    lx = e.clientX; ly = e.clientY;
  });
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (e.altKey) cam.fov = Math.max(2 * Math.PI / 180, Math.min(110 * Math.PI / 180, cam.fov * Math.exp(e.deltaY * 0.001)));
    else cam.speed = Math.max(0.01, Math.min(1000, cam.speed * Math.exp(-e.deltaY * 0.002)));
  }, { passive: false });
  document.querySelectorAll<HTMLButtonElement>("#views button").forEach((b) => b.addEventListener("click", () => go(b.dataset.view!)));

  // ---------- chrome ----------
  function switchLook(dir: number) {
    const i = (LOOKS.indexOf(look) + dir + LOOKS.length) % LOOKS.length;
    setLook(LOOKS[i]);
  }
  function setLook(l: Look) {
    look = l;
    markersOn = { ...l.markers };
    const p = new URLSearchParams(location.search); p.set("variant", l.key);
    history.replaceState(null, "", "?" + p.toString());
    document.body.className = l.key;
    document.getElementById("vlabel")!.textContent = `${l.key} (${l.name})`;
    uploadColours();
    buildCertainty(); buildMarkers(); buildLegend(); buildDials(); buildExposure();
  }
  document.getElementById("prev")!.onclick = () => switchLook(-1);
  document.getElementById("next")!.onclick = () => switchLook(1);

  function certaintyLabel() {
    if (look.slider === "steps") return "";
    if (sliderPos >= 100) return "Every star with a positive parallax";
    const pct = relFromSlider(sliderPos) * 100;
    return `Distance error up to ${pct < 2 ? pct.toFixed(1) : Math.round(pct)}%`;
  }
  function drawnCount() {
    const mq = qFromRel(relFromSlider(sliderPos));
    let n = 0; for (let q = 0; q <= mq; q++) n += qHist[q];
    return n;
  }
  function updateCertaintyCount() {
    const el = document.querySelector("#certainty .count");
    const lab = document.querySelector("#certainty .lab");
    if (lab) lab.textContent = certaintyLabel();
    if (el) el.textContent = `${(drawnCount() / 1e6).toFixed(2)} million stars`;
  }
  function buildCertainty() {
    const box = document.getElementById("certainty")!;
    box.innerHTML = "";
    if (look.slider === "steps") {
      for (const s of STEPS) {
        const b = document.createElement("button");
        b.textContent = s === Infinity ? "All" : `${s}%`;
        const pos = s === Infinity ? 100 : 90 * Math.log10(s);
        if (Math.abs(pos - sliderPos) < 0.5) b.classList.add("on");
        b.onclick = () => { sliderPos = pos; buildCertainty(); };
        box.append(b);
      }
      const c = document.createElement("span"); c.className = "count"; box.append(c);
      const lab = document.createElement("span"); lab.className = "lab"; lab.style.display = "none"; box.prepend(lab);
    } else {
      const lab = document.createElement("span"); lab.className = "lab";
      const inp = document.createElement("input"); inp.type = "range"; inp.min = "0"; inp.max = "100"; inp.step = "0.5";
      inp.value = String(sliderPos);
      inp.oninput = () => { sliderPos = Number(inp.value); updateCertaintyCount(); };
      const c = document.createElement("span"); c.className = "count";
      if (look.slider === "vertical") box.append(lab, inp, c); else box.append(inp, lab, c);
      if (look.key === "D") {
        const t = document.createElement("button");
        t.textContent = certaintyColour ? "Colour: certainty" : "Colour: true";
        t.title = "Switch between true colour and how sure the distance is (C)";
        t.onclick = () => { certaintyColour = !certaintyColour; buildCertainty(); buildLegend(); };
        box.append(t);
      }
    }
    updateCertaintyCount();
  }
  function toggleAllMarkers() {
    const anyOn = Object.values(markersOn).some((v) => v);
    for (const k of Object.keys(markersOn) as MarkerKey[]) markersOn[k] = !anyOn;
    buildMarkers();
  }
  function buildMarkers() {
    const box = document.getElementById("markers")!;
    box.innerHTML = "";
    if (look.key === "D") {
      const row = document.createElement("div"); row.style.display = "flex"; row.style.gap = "6px";
      const all = document.createElement("button"); all.textContent = "Markers";
      if (Object.values(markersOn).some((v) => v)) all.classList.add("on");
      all.title = "All markers on or off (M)";
      all.onclick = toggleAllMarkers;
      const more = document.createElement("button"); more.textContent = markersOpen ? "▾" : "▸";
      more.onclick = () => { markersOpen = !markersOpen; buildMarkers(); };
      row.append(all, more); box.append(row);
      if (!markersOpen) return;
      for (const k of ["sun", "centre", "rings", "grid", "constellations", "labels"] as MarkerKey[]) {
        const l = document.createElement("label");
        const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = markersOn[k];
        cb.onchange = () => { markersOn[k] = cb.checked; buildMarkers(); };
        l.append(cb, " " + MARKER_NAMES[k]);
        box.append(l);
      }
      return;
    }
    const keysShown: MarkerKey[] = look.key === "C" ? ["sun", "centre", "rings", "grid", "constellations", "labels"] : ["sun", "centre", "rings", "constellations", "labels"];
    for (const k of keysShown) {
      const l = document.createElement("label");
      const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = markersOn[k];
      cb.onchange = () => { markersOn[k] = cb.checked; };
      l.append(cb, " " + MARKER_NAMES[k]);
      box.append(l);
    }
  }
  let expInput: HTMLInputElement | null = null, expAuto: HTMLButtonElement | null = null;
  function syncExposureSlider() {
    // touching the DOM every frame halves the frame rate: only when the value moved
    const v = Math.log10(exposure);
    if (expInput && overrideExposure === null && document.activeElement !== expInput && Math.abs(Number(expInput.value) - v) > 0.02) expInput.value = String(v);
    const hide = overrideExposure === null;
    if (expAuto && expAuto.classList.contains("hidden") !== hide) expAuto.classList.toggle("hidden", hide);
  }
  function buildExposure() {
    const el = document.getElementById("exposure")!;
    expInput = null; expAuto = null;
    if (look.exposureMode === "camera+slider") {
      el.classList.remove("hidden");
      el.innerHTML = "";
      const lab = document.createElement("span"); lab.textContent = "Exposure";
      const inp = document.createElement("input"); inp.type = "range"; inp.min = "2"; inp.max = "6"; inp.step = "0.01";
      inp.oninput = () => { overrideExposure = Math.pow(10, Number(inp.value)); };
      const auto = document.createElement("button"); auto.textContent = "Follow camera";
      auto.onclick = () => { overrideExposure = null; };
      el.append(lab, inp, auto);
      expInput = inp; expAuto = auto;
      syncExposureSlider();
      return;
    }
    el.classList.toggle("hidden", look.exposureMode !== "control");
    if (look.exposureMode !== "control") return;
    el.innerHTML = "";
    const lab = document.createElement("span"); lab.textContent = "Exposure";
    const inp = document.createElement("input"); inp.type = "range"; inp.min = "1"; inp.max = "5"; inp.step = "0.01";
    inp.value = String(Math.log10(controlExposure));
    inp.oninput = () => { controlExposure = Math.pow(10, Number(inp.value)); };
    el.append(lab, inp);
  }
  function buildLegend() {
    const el = document.getElementById("legend")!;
    if (look.key === "D") {
      el.classList.toggle("hidden", !certaintyColour);
      el.innerHTML = `How sure the distance is<div class="bar" style="background:linear-gradient(90deg,#8cbfff,#fff0c0,#ffb040,#ff4020)"></div>` +
        `<div style="display:flex;justify-content:space-between;width:180px"><span>0.1%</span><span>10%</span><span>300%</span></div>`;
      return;
    }
    if (look.key !== "C") { el.classList.add("hidden"); return; }
    el.classList.remove("hidden");
    el.innerHTML = `Colour: how sure the distance is<div class="bar" style="background:linear-gradient(90deg,#8cbfff,#fff0c0,#ffb040,#ff4020)"></div>` +
      `<div style="display:flex;justify-content:space-between;width:180px"><span>0.1%</span><span>10%</span><span>300%</span></div>` +
      `<div style="margin-top:8px">Stars keep the dust dimming seen from the Sun.</div>`;
  }
  function buildDials() {
    const el = document.getElementById("dials")!;
    el.classList.toggle("hidden", !showDials);
    if (!showDials) return;
    el.innerHTML = "";
    const row = (name: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void) => {
      const r = document.createElement("div"); r.className = "row";
      const lab = document.createElement("span"); lab.textContent = name;
      const inp = document.createElement("input"); inp.type = "range"; inp.min = String(min); inp.max = String(max); inp.step = String(step); inp.value = String(get());
      const val = document.createElement("span"); val.className = "val"; val.textContent = get().toFixed(2);
      inp.oninput = () => { set(Number(inp.value)); val.textContent = get().toFixed(2); };
      r.append(lab, inp, val); el.append(r);
    };
    row("Exposure (stops)", -6, 6, 0.1, () => look.ev, (v) => { look.ev = v; });
    row("Glow starts", 0.1, 4, 0.05, () => look.glowStart, (v) => { look.glowStart = v; });
    row("Glow size", 0.5, 10, 0.1, () => look.glowSize, (v) => { look.glowSize = v; });
    row("Colour strength", 0, 4, 0.05, () => look.colourStrength, (v) => { look.colourStrength = v; uploadColours(); });
    const chk = (name: string, get: () => boolean, set: (v: boolean) => void) => {
      const l = document.createElement("label"); const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = get();
      cb.onchange = () => set(cb.checked); l.append(cb, " " + name); el.append(l);
    };
    chk("Sun is white", () => look.sunWhite, (v) => { look.sunWhite = v; uploadColours(); });
    const sel = document.createElement("div"); sel.className = "row";
    sel.innerHTML = `<span>Certainty</span>`;
    const s = document.createElement("select");
    ["Smear along sight line", "Drift through range", "Colour"].forEach((n, i) => { const o = document.createElement("option"); o.value = String(i); o.textContent = n; s.append(o); });
    s.value = String(look.certainty); s.onchange = () => { look.certainty = Number(s.value) as 0 | 1 | 2; };
    sel.append(s); el.append(sel);
    const t = document.createElement("div"); t.className = "row"; t.innerHTML = `<span>Tone curve</span>`;
    const s2 = document.createElement("select");
    ["Photographic", "Filmic", "Logarithmic"].forEach((n, i) => { const o = document.createElement("option"); o.value = String(i); o.textContent = n; s2.append(o); });
    s2.value = String(look.tone); s2.onchange = () => { look.tone = Number(s2.value) as 0 | 1 | 2; };
    t.append(s2); el.append(t);
  }

  // ---------- markers (SVG, projected on the CPU) ----------
  const svg = document.getElementById("overlay") as unknown as SVGSVGElement;
  function project(p: V3, m: Float64Array): [number, number] | null {
    const x = p[0] - cam.pos[0], y = p[1] - cam.pos[1], z = p[2] - cam.pos[2];
    const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
    const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
    const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (cw <= 1e-9) return null;
    return [(cx / cw * 0.5 + 0.5) * canvas.clientWidth, (0.5 - cy / cw * 0.5) * canvas.clientHeight];
  }
  function polyline(pts: V3[], m: Float64Array) {
    let d = "", pen = false;
    for (const p of pts) {
      const s = project(p, m);
      if (!s || Math.abs(s[0]) > 1e5 || Math.abs(s[1]) > 1e5) { pen = false; continue; }
      d += (pen ? "L" : "M") + s[0].toFixed(1) + " " + s[1].toFixed(1);
      pen = true;
    }
    return d;
  }
  const circle = (c: V3, r: number, n = 128): V3[] => Array.from({ length: n + 1 }, (_, i) => {
    const a = i / n * 2 * Math.PI; return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a), c[2]] as V3;
  });
  function drawMarkers() {
    const m = viewProj(cam.pos, canvas.clientWidth / canvas.clientHeight);
    const C = look.key === "C";
    const stroke = C ? "rgba(150,180,255,0.35)" : "rgba(200,210,230,0.22)";
    const text = C ? "rgba(190,205,240,0.85)" : "rgba(210,215,225,0.6)";
    let out = "";
    const label = (p: V3, s: string, dx = 8, dy = -6) => {
      const q = project(p, m); if (!q) return;
      out += `<text x="${q[0] + dx}" y="${q[1] + dy}" fill="${text}" font-size="12">${s}</text>`;
    };
    const centre: V3 = [R0, 0, -ZSUN];
    if (markersOn.rings) {
      const radii = C ? [1000, 2000, 5000, 10000] : [1000, 5000, 10000];
      for (const r of radii) {
        out += `<path d="${polyline(circle([0, 0, 0], r), m)}" stroke="${stroke}" fill="none" stroke-dasharray="${C ? "" : "3 5"}"/>`;
        const ly = Math.round(r * PC_IN_LY / 1000) * 1000;
        label([0, -r, 0], `${ly.toLocaleString("en")} ly`, 4, 14);
      }
    }
    if (markersOn.grid) {
      for (let l = 0; l < 360; l += 30) {
        const a = l * Math.PI / 180;
        out += `<path d="${polyline(Array.from({ length: 41 }, (_, i) => [Math.cos(a) * i * 250, Math.sin(a) * i * 250, 0] as V3), m)}" stroke="${stroke}" stroke-width="0.7" fill="none"/>`;
        label([Math.cos(a) * 10300, Math.sin(a) * 10300, 0], `l ${l}°`, 0, 0);
      }
    }
    if (markersOn.centre) {
      const q = project(centre, m);
      if (q) out += `<path d="M${q[0] - 9} ${q[1]}h18M${q[0]} ${q[1] - 9}v18" stroke="${C ? "rgba(255,190,120,0.8)" : "rgba(255,200,150,0.55)"}"/>`;
      label(centre, "Galactic centre", 10, -8);
    }
    if (markersOn.sun) {
      const q = project([0, 0, 0], m);
      if (q && len3(cam.pos) > 0.05) {
        out += `<circle cx="${q[0]}" cy="${q[1]}" r="6" stroke="rgba(255,220,140,0.8)" fill="none"/>`;
        if (C) out += `<circle cx="${q[0]}" cy="${q[1]}" r="1.5" fill="rgba(255,220,140,0.9)"/>`;
        label([0, 0, 0], "Sun", 9, -8);
      }
    }
    if (markersOn.constellations) {
      for (const pairs of Object.values(meta.lines)) for (const [a, b] of pairs) {
        const pa = meta.named[a], pb = meta.named[b];
        if (!pa || !pb) continue;
        const A = project(pa.pos, m), B = project(pb.pos, m);
        if (!A || !B) continue;
        // keep a gap round each star so the line does not cover it
        const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy);
        if (L < 20 || L > 4000) continue;
        const g = 7 / L;
        out += `<line x1="${A[0] + dx * g}" y1="${A[1] + dy * g}" x2="${B[0] - dx * g}" y2="${B[1] - dy * g}" stroke="${C ? "rgba(150,180,255,0.45)" : "rgba(160,180,220,0.3)"}"/>`;
      }
    }
    if (markersOn.labels) for (const [name, s] of Object.entries(meta.named)) label(s.pos, name);
    svg.innerHTML = out;
  }

  // ---------- frame ----------
  const fdata = new ArrayBuffer(160);
  const ff = new Float32Array(fdata), fu = new Uint32Array(fdata);
  let lastT = performance.now(), frameN = 0, gpuMs = 0, intervals: number[] = [];
  const t0 = performance.now();
  const perf = document.getElementById("perf")!, where = document.getElementById("where")!;

  function frame(now: number) {
    resize();
    const dt = Math.min(0.1, (now - lastT) / 1000);
    intervals.push(now - lastT); if (intervals.length > 60) intervals.shift();
    lastT = now;
    stepAnim(now);
    // flight: speed grows with distance from the Sun so the cloud is crossable
    const { f, r, u } = basis();
    let v = (keys.has("shift") ? 6 : 1) * cam.speed * Math.max(2, len3(cam.pos)) * 0.25 * dt;
    const mv: V3 = [0, 0, 0];
    const addv = (d: V3, s: number) => { mv[0] += d[0] * s; mv[1] += d[1] * s; mv[2] += d[2] * s; };
    if (keys.has("w")) addv(f, v); if (keys.has("s")) addv(f, -v);
    if (keys.has("d")) addv(r, v); if (keys.has("a")) addv(r, -v);
    if (keys.has("e") || keys.has("r")) addv(u, v); if (keys.has("q") || keys.has("f")) addv(u, -v);
    if (mv.some((x) => x)) { anim = null; cam.pos = add3(cam.pos, mv); }

    const high: V3 = [f32(cam.pos[0]), f32(cam.pos[1]), f32(cam.pos[2])];
    const m = viewProj(high, W / H);
    ff.set(Array.from(m), 0);
    ff[16] = high[0]; ff[17] = high[1]; ff[18] = high[2];
    if (look.exposureMode === "camera") exposure = cameraExposure();
    if (look.exposureMode === "control") exposure = controlExposure;
    if (look.exposureMode === "camera+slider") { exposure = overrideExposure ?? cameraExposureD(); syncExposureSlider(); }
    ff[19] = (params.get('exp') ? Number(params.get('exp')) : exposure) * Math.pow(2, look.ev);
    ff[20] = W; ff[21] = H;
    fu[22] = loaded;
    const groups = Math.ceil(Math.max(loaded, 1) / 256);
    const gx = Math.min(groups, 65535), gy = Math.ceil(groups / gx);
    fu[23] = gx * 256;
    fu[24] = qFromRel(relFromSlider(sliderPos));
    fu[25] = look.key === "D" ? (certaintyColour ? 2 : 3) : look.certainty;
    ff[26] = look.glowStart; ff[27] = look.glowSize;
    ff[28] = (now - t0) / 1000; fu[29] = look.tone; fu[30] = (frameN * 2654435761) >>> 0; fu[31] = 0;
    ff[32] = look.background[0]; ff[33] = look.background[1]; ff[34] = look.background[2]; ff[35] = 1;
    device.queue.writeBuffer(frameBuf, 0, fdata);

    const enc = device.createCommandEncoder();
    enc.clearBuffer(lightBuf!);
    enc.clearBuffer(histBuf);
    const cp = enc.beginComputePass(tsQuery ? { timestampWrites: { querySet: tsQuery, beginningOfPassWriteIndex: 0 } } : {});
    cp.setPipeline(splatPipe); cp.setBindGroup(0, splatBG); cp.dispatchWorkgroups(gx, gy);
    cp.setPipeline(meterPipe); cp.setBindGroup(0, meterBG); cp.dispatchWorkgroups(12, 8);
    cp.end();
    const rp = enc.beginRenderPass({
      colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
      ...(tsQuery ? { timestampWrites: { querySet: tsQuery, endOfPassWriteIndex: 1 } } : {}),
    });
    rp.setPipeline(tonePipe); rp.setBindGroup(0, toneBG); rp.draw(3); rp.end();
    const hr = histRead.find((h) => !h.busy);
    if (hr) enc.copyBufferToBuffer(histBuf, 0, hr.buf, 0, 65 * 4);
    const doTs = tsQuery && !tsBusy;
    if (doTs) { enc.resolveQuerySet(tsQuery!, 0, 2, tsResolve!, 0); enc.copyBufferToBuffer(tsResolve!, 0, tsRead!, 0, 16); }
    device.queue.submit([enc.finish()]);

    if (hr) {
      hr.busy = true;
      hr.buf.mapAsync(GPUMapMode.READ).then(() => {
        const h = new Uint32Array(hr.buf.getMappedRange().slice(0));
        hr.buf.unmap(); hr.busy = false;
        autoExpose(h);
      });
    }
    if (doTs) {
      tsBusy = true;
      tsRead!.mapAsync(GPUMapMode.READ).then(() => {
        const t = new BigUint64Array(tsRead!.getMappedRange().slice(0));
        tsRead!.unmap(); tsBusy = false;
        const ms = Number(t[1] - t[0]) / 1e6;
        if (ms > 0 && ms < 1000) gpuMs = gpuMs * 0.9 + ms * 0.1;
      });
    }

    if (frameN % 2 === 0) drawMarkers();
    if (frameN % 15 === 0) {
      const avg = intervals.reduce((a, b) => a + b, 0) / intervals.length;
      const worst = Math.max(...intervals);
      perf.textContent = `${(1000 / avg).toFixed(0)} fps, worst frame ${worst.toFixed(0)} ms` + (hasTs ? `, GPU ${gpuMs.toFixed(1)} ms` : "") + `  ${(loaded / 1e6).toFixed(1)}M loaded, exposure ${(params.get("exp") ? Number(params.get("exp")) : exposure).toPrecision(3)}`;
      const dly = len3(cam.pos) * PC_IN_LY;
      where.textContent = dly < 0.01 ? "At the Sun" : `${dly < 100 ? dly.toFixed(1) : Math.round(dly).toLocaleString("en")} light-years from the Sun`;
    }
    frameN++;
    requestAnimationFrame(frame);
  }

  // exposure that follows the camera: the brightest 0.2 % of the screen lands near white
  function autoExpose(h: Uint32Array) {
    if (look.exposureMode !== "meter") return;
    const total = h.reduce((a, b) => a + b, 0);
    if (!total) return;
    const target = total * (look.tone === 2 ? 0.01 : 0.0004);
    let acc = 0, bin = -1;
    for (let b = 63; b >= 0; b--) { acc += h[b]; if (acc >= target) { bin = b; break; } }
    let Lp = bin < 0 ? 1e-6 : Math.pow(2, (bin + 0.5) / 2.5 - 20);
    const key = look.tone === 2 ? 0.25 : 1.2;
    const ratio = Math.max(0.5, Math.min(2, Math.pow(key / Lp, 0.12)));
    exposure = Math.max(1e-6, Math.min(1e9, exposure * ratio));
  }

  setLook(look);
  go("sun"); anim!.dur = 1; // start at the Sun looking at Orion
  requestAnimationFrame(frame);
}

main().catch((e) => { document.getElementById("loading")!.textContent = String(e); console.error(e); });
