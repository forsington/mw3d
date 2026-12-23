// PROTOTYPE (ticket #9, throwaway): how should the stars and the sky look?
// Three looks on one page (?variant=), and since ticket #10 three star cards on the floating bar (?card=A|B|C, ← → keys).
// One WebGPU engine (the compute splat from ticket #7); the looks differ in exposure policy, tone curve,
// what colour means, how certainty is drawn, which markers exist, and the slider's form.
// Hacks are fine here. Nothing in this file is meant to survive into the build.
// Ticket #19: structure markers live in structures.ts; the floating bar now cycles their zone variants (?zones=A|B|C).
import { createStructures, KIND_COLOUR, type Kind, type MarkerLabel } from "./structures";
import { enter, MESSAGE } from "./landing";
import { createSheet, drawnSize, pubReady, starSize, SIZE_T, SUN, sunLightMinutes } from "./sheet";
import { loadStars, starsThatFit, tilesBar } from "./loading";
import { createDrawBudget } from "./budget";
import { clippedPath } from "./clip";
import { createOverlay, type Op } from "./overlay";
import { createSpeed } from "./speed";
import { createCount, TILES_TIP } from "./count";
// The atlas switch's data use (the owner, 2026-12-23), measured on layers-1.4/all in Edge with an empty cache, 1440 x 900:
// what came in over the first 20 s, by which the view has filled in (Measured 0.59 to 0.65 GB, Full 0.60), and what
// each move brought in 20 s: flights to Betelgeuse, Deneb, Antares and Polaris, then the Galaxy, Sun and Neighbourhood
// views (Measured 0.06 to 0.21 GB, Full 0.04 to 0.50, the views the most). The bad case, rounded up: a scripted heavy
// 10 minutes, a move every 30 s (views, far stars, the Galaxy, flying by hand, maps on for part of it), took 2.1 GB
// over the wire in Measured and 3.6 GB in Full; the owner's own 24 minutes, 7.1 GB. DATA on the switch's tooltips;
// NOTE said once, before a first pick
const DATA = {
  measured: "About 0.6 GB as it opens, then 0.1 to 0.2 GB a flight.",
  full: "About 0.6 GB as it opens, then 0.1 to 0.5 GB a flight.",
};
const NOTE = {
  measured: "streams about 0.6 GB as it opens, then 0.1 to 0.2 GB for each flight. A long session of flying around can use 3 GB or more.",
  full: "streams about 0.6 GB as it opens, then 0.1 to 0.5 GB for each flight. A long session of flying around can use 5 GB or more.",
};
// #99: the layers in a sentence each, on a star's card
const CARD_TIP = {
  m: "Measured: placed by its own parallax. The band is the range its distance lies in with about two chances in three.",
  e: "Estimated: its parallax alone is too unsure, so its distance is Bailer-Jones et al. 2021's estimate. The band is the range it lies in with about two chances in three.",
  u: "Uncertain: placed by its own parallax, which misses the atlas's bar of ten times its allowed error. The band is the range its distance lies in with about two chances in three.",
};
const KIND_TIP = { Measured: CARD_TIP.m, Estimated: CARD_TIP.e, Uncertain: CARD_TIP.u };
// #99 far stars: a star of a cluster or galaxy is drawn at the object's distance (pipeline/clusters.py)
const MEMBER_TIP = {
  globular: "In a globular cluster: its proper motion and parallax agree with the cluster's, so it is drawn at the cluster's distance, known far better than its own. The band is the cluster's distance and depth.",
  open: "In an open cluster: its proper motion and parallax agree with the cluster's, so it is drawn at the cluster's distance, known far better than its own. The band is the cluster's distance and depth.",
  galaxy: "In a galaxy beyond the Milky Way's disc: its proper motion and parallax agree with the galaxy's, so it is drawn at the galaxy's distance, which its own parallax is far too small to give. The band is the galaxy's distance and depth.",
} as Record<string, string>;
type Cluster = { name: string; kind: string; u: number[]; cone: number; d: number; near: number; far: number };
let clusters: Promise<Cluster[]> | null = null;
/** The cluster or galaxy a star of the trees was drawn in, or null: its direction within the object's cone and its card's
 *  range the object's (the build gives every member exactly that range; rounded to 1/65535 of the distance on the card). */
async function memberOf(x: number, y: number, z: number, near: number, far: number): Promise<Cluster | null> {
  if (!(near > 0) || !Number.isFinite(far)) return null;
  clusters ??= import("./clusters.json").then((m) => m.default as Cluster[]);
  const list = await clusters, d = Math.hypot(x, y, z);
  for (const c of list) {
    const cos = (x * c.u[0] + y * c.u[1] + z * c.u[2]) / d;
    if (cos < Math.cos(c.cone * Math.PI / 180)) continue;
    if (Math.abs(near / c.near - 1) < 1e-3 && Math.abs(far / c.far - 1) < 1e-3) return c;
  }
  return null;
}
import { createSolar } from "./solar";
import { createStar, TAKE } from "./star";
import { createMaps } from "./maps";
import { createBlackHoles } from "./blackhole";
import { AU_PC, LIGHT_HOUR_AU } from "./ephem";
import { dataUrl } from "./data";
import { type Atlas, keepAtlas, TILES, ROWS, TREE_NAMES, openBuild, createPool, pagedSplat, pagedPick, perSlab, starCard, type Slab } from "./tiles";
import { createLightMap } from "./lightmap";
import { createStill, type Rest } from "./still";
import { kindOf, rangeOf, rangeSvg } from "./range";
import { startNetlog } from "./netlog";
import { trackGpu } from "./gpumem";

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
    exposureMode: "camera", ev: 0, background: [0, 0, 0],
    markers: { sun: false, centre: false, rings: false, constellations: false, labels: false, grid: false },
    slider: "line",
  },
  {
    key: "B", name: "Vivid", tone: 1, certainty: 1, colourStrength: 2.6, sunWhite: true,
    exposureMode: "control", ev: 0, background: [0.004, 0.005, 0.012],
    markers: { sun: true, centre: true, rings: true, constellations: true, labels: false, grid: false },
    slider: "vertical",
  },
  {
    key: "C", name: "Chart", tone: 2, certainty: 2, colourStrength: 1.0, sunWhite: true,
    exposureMode: "meter", ev: 0, background: [0.043, 0.063, 0.125],
    markers: { sun: true, centre: true, rings: true, constellations: true, labels: true, grid: true },
    slider: "steps",
  },
  {
    // the owner's pick (2026-12-19): A's colours and slider, C's tone curve, exposure follows the camera with a
    // slider to override it, a toggle between true colour and certainty colour, every marker off at the start
    key: "D", name: "Chosen", tone: 2, certainty: 3, colourStrength: 1.0, sunWhite: false,
    exposureMode: "camera+slider", ev: 0, background: [0, 0, 0],
    // markers on at the start (owner, 2026-12-20): the Sun, the galactic centre, distance rings and star names
    markers: { sun: true, centre: true, rings: true, constellations: false, labels: true, grid: false },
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
// from one direction to another along the shorter way round, evenly; straight back, round any side
function slerp3(a: V3, b: V3, t: number): V3 {
  const w = Math.acos(Math.max(-1, Math.min(1, dot3(a, b))));
  if (w < 1e-6) return b;
  if (Math.PI - w < 1e-3) { const p = norm3(cross3(a, Math.abs(a[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])); return add3(mul3(a, Math.cos(Math.PI * t)), mul3(p, Math.sin(Math.PI * t))); }
  const s = Math.sin(w);
  return add3(mul3(a, Math.sin((1 - t) * w) / s), mul3(b, Math.sin(t * w) / s));
}
const f32 = Math.fround;

// ---------- camera ----------
const cam = { pos: [0, 0, 0] as V3, yaw: 0, pitch: 0, fov: 60 * Math.PI / 180, speed: 1 };
function forward(): V3 {
  return [Math.cos(cam.pitch) * Math.cos(cam.yaw), Math.cos(cam.pitch) * Math.sin(cam.yaw), Math.sin(cam.pitch)];
}
// where a point is on the screen, in CSS pixels, from its offset: exact close to a black hole, where the overlay's own
// numbers from the Sun are kilometres coarse
function screenAt(p: V3): [number, number] | null {
  const { f, r, u } = basis(), d = mul3(off(p), -1), z = dot3(d, f);
  if (z <= 1e-16) return null;
  const el = document.getElementById("gpu") as HTMLCanvasElement, k = el.clientHeight / 2 / Math.tan(cam.fov / 2);
  return [el.clientWidth / 2 + dot3(d, r) / z * k, el.clientHeight / 2 - dot3(d, u) / z * k];
}
// is a point inside the view (in front of the camera and within the frame)?
// size: the tangent of the angle it spans from its centre, so a body whose centre is just outside still counts
function onScreen(p: V3, aspect: number, size = 0): boolean {
  const { f, r, u } = basis(), d = mul3(off(p), -1), z = dot3(d, f);
  if (z <= 1e-16) return false;
  const t = Math.tan(cam.fov / 2);
  return Math.abs(dot3(d, u) / z) <= t + size && Math.abs(dot3(d, r) / z) <= t * aspect + size;
}
// a setting goes into the address only when it differs from the default, so the public address stays clean
function urlSetting(k: string, v: string, def: string) {
  const p = new URLSearchParams(location.search);
  if (v === def) p.delete(k); else p.set(k, v);
  const q = p.toString().replace(/=(&|$)/g, "$1");   // ?enter, not ?enter=
  history.replaceState(null, "", q ? "?" + q : location.pathname);
}
function basis() {
  const f = forward();
  const r = norm3(cross3(f, [0, 0, 1]));
  const u = cross3(r, f);
  return { f, r, u };
}
function lookAt(target: V3) { lookAlong(sub3(target, cam.pos)); }
function lookAlong(v: V3) {
  const d = norm3(v);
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
  maxQ: u32, certainty: u32, pointR: f32, cssPx: f32,   // a star's point: its radius in the screen's pixels (STAR_LOOK); the screen's pixels in a CSS pixel
  time: f32, tone: u32, seed: u32, pad0: u32,
  background: vec4f,
  camRight: vec4f, camUp: vec4f, camFwd: vec4f,   // the camera's axes in world space, so a globe stays put as the view turns; .w: camera low part
  drawn: u32, extra: u32, sun: u32, close: u32,     // close: the star drawn by star.ts (#69), or none. issue #28: count = drawn + 2, see starRow
  looks: u32, lp0: u32, lp1: u32, lp2: u32,         // the far looks' toggles (&looks, FAR_LOOKS): 1 hide behind the centre, 2 dim
};
// a point relative to the camera, exact near the camera: (p - high) is exact there, then the low part comes off
// (p - high) is exact near the camera; the low part then comes off. The compiler must not regroup this as
// p - (high + low): high + low rounds back to high and the low part is lost (2.7 kpc out a float32 step is about
// 50 AU, more than the distance to a star seen close). Fast math does regroup, through a select too, so the exact
// difference goes through an integer OR with a zero the compiler cannot see (tone is a small number).
fn exact(v: vec3f) -> vec3f { return bitcast<vec3f>(bitcast<vec3u>(v) | vec3u(frame.tone >> 31u)); }
fn fromCam(p: vec3f) -> vec3f { return exact(p - frame.camHigh) - vec3f(frame.camRight.w, frame.camUp.w, frame.camFwd.w); }
@group(0) @binding(0) var<uniform> frame: Frame;
// issue #28: a thread's star row. The first frame.drawn rows of the file (brightest first; fewer on a slow computer),
// then one extra star (a selected star past the drawn rows, or none), then the Sun
const NO_ROW = 0xffffffffu;
fn starRow(t: u32) -> u32 {
  if (t < frame.drawn) { return t; }
  if (t == frame.drawn) { return frame.extra; }
  return frame.sun;
}
`;

// ---------- how a star is drawn (#80, take B "Glare", picked by the owner 2026-12-22) ----------
// A star faint enough to be lost in the crowd (fainter than about magnitude 7 as seen from the camera, at the Sun's
// exposure) puts its light on the four pixels round it. A brighter one is a point of one small, fixed size, whose
// brightness follows the star's magnitude on a long scale, and round stars brighter than about magnitude 3 a faint glow
// as bright lights have to the eye. The two are blended over two magnitudes. The scale is applied to each star before
// its light is added to the picture, so the faint stars, the crowds that make the Milky Way, the exposure and the maps'
// tone step are untouched, and the maps and the black holes' sky (the same passes) draw stars the same way.
// Brightness here is flux times exposure: 0.16 is magnitude 7 from the Sun, 1 magnitude 5, 16 magnitude 2, 380 Sirius.
const POINT_R = 1.6;      // the point's radius in CSS pixels: its light falls to nothing there
const POINT_POW = 8;      // the point is (1 - (r / R)^2)^8: about 0.9 CSS pixels wide at half its height, with a long faint foot
const POINT_FLOOR = 1.9;  // the point is never narrower at half height than this many of the screen's own pixels, or it flickers as it moves
const STAR_LOOK = /* wgsl */`
const POINT_POW: f32 = ${POINT_POW};
const KNEE: f32 = 0.16;        // brightness above which a star is a point on the scale (magnitude 7 from the Sun)
const WHITE: f32 = 25.0;       // brightness whose point is full white in the middle (about magnitude 1.5)
const CAP: f32 = 2.0;          // the most light the point's middle pixel gets, 1 being white
const GLARE: f32 = 1.5;        // the glow's strength at Sirius's brightness
const GLARE_CORE: f32 = 1.0;   // the glow's core, CSS pixels
// the light on the pixel under a star's centre: in proportion below the knee, on the magnitude scale above it, white at WHITE
fn pointPeak(b: f32) -> f32 {
  let area = 3.14159265 * frame.pointR * frame.pointR / (POINT_POW + 1.0);   // the point's light over its peak
  if (b <= KNEE) { return b / area; }
  let slope = log(area / KNEE) / log(WHITE / KNEE);
  return min(KNEE / area * pow(b / KNEE, slope), CAP);
}
// the light in the glow. Nothing to see below about magnitude 3; from there it follows the brightness to the power 0.6,
// so its reach (the cube root of this) doubles every 6 magnitudes. It levels off at a reach of about 33 CSS pixels (near
// magnitude -9), the size of the glare the star up close (star.ts) starts with, so the one grows into the other
fn glareOf(b: f32) -> f32 {
  let g = GLARE * pow(b / 380.0, 0.6) * b / (b + 10.0);
  return g / sqrt(1.0 + g * g / (90.0 * 90.0));
}
// how far out a glow of this light can be seen, in pixels (to where it adds less than a display step)
fn glareReach(glare: f32) -> f32 {
  return pow(glare * GLARE_CORE / (6.2831853 * 0.0004), 0.3333333) * frame.cssPx;
}
// a star's light at r pixels from its centre, from its pointPeak and glareOf (worked out once a star, not once a pixel).
// The glow falls off with the cube of the distance
fn starLight(peak: f32, glare: f32, r: f32) -> f32 {
  let q = clamp(r / frame.pointR, 0.0, 1.0);
  let rho = r / frame.cssPx;
  return peak * pow(1.0 - q * q, POINT_POW)
       + glare * GLARE_CORE / (6.2831853 * pow(rho * rho + GLARE_CORE * GLARE_CORE, 1.5));
}
`;

// /*map:...*/ marks where maps.ts (#67) puts its lines when stars are coloured by type or singled out; else they are comments
const SPLAT = COMMON + STAR_LOOK + /* wgsl */`
struct Star { pos: vec3f, packed: u32 };
@group(0) @binding(1) var<storage, read> stars: array<Star>;
@group(0) @binding(2) var<storage, read_write> light: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read> colours: array<vec4f, 256>;   // by temperature, luminance 1
@group(0) @binding(4) var<storage, read> hues: array<vec4f, 256>;      // by certainty, luminance 1
// close stars (look follow-up): the brightest few are drawn by the sprite pass instead
struct Sprite { px: vec2f, flux: f32, rpx: f32, rgb: vec3f, dist: f32, w: f32, id: u32, p0: f32, p1: f32 };
struct Sprites { count: atomic<u32>, p0: u32, p1: u32, inView: atomic<u32>, items: array<Sprite, 64> };   // inView: #119's counter
@group(0) @binding(5) var<storage, read_write> sprites: Sprites;
/*map:bindings*/
const SPRITE_FADE = 10.0;  // brighter than magnitude -2.5, brighter than any star in the Sun's sky: the dot starts handing over to the sprite
const SPRITE_FLUX = 100.0; // by magnitude -5 the sprite has it all, so there is no pop

fn pcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
fn rnd(v: u32) -> f32 { return f32(pcg(v)) / 4294967296.0; }

fn addPx(x: i32, y: i32, rgb: vec3f, salt: u32) {
  if (x < 0 || y < 0 || x >= i32(frame.screen.x) || y >= i32(frame.screen.y)) { return; }
  /*map:add*/
  let k = (u32(y) * u32(frame.screen.x) + u32(x)) * 3u;
  // round at random in proportion, so crowds of faint stars still add up
  let v = min(rgb * ${SCALE}.0, vec3f(2.0e7)) + vec3f(rnd(salt), rnd(salt + 1u), rnd(salt + 2u));
  let u = vec3u(v);
  if (u.r > 0u) { atomicAdd(&light[k], u.r); }
  if (u.g > 0u) { atomicAdd(&light[k + 1u], u.g); }
  if (u.b > 0u) { atomicAdd(&light[k + 2u], u.b); }
}

fn project(p: vec3f) -> vec3f {   // pixel x, y and w (w <= 0: behind)
  let clip = frame.viewProj * vec4f(exact(p - frame.camHigh), 1.0);
  if (clip.w <= 0.0) { return vec3f(0.0, 0.0, -1.0); }
  let ndc = clip.xy / clip.w;
  let px = vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5) * frame.screen - 0.5;
  return vec3f(px, clip.w);
}

// one star's light at one place (see STAR_LOOK). b: its brightness; keep: the share of it still drawn here, the sprite
// pass draws the rest. Faint stars go to the four pixels round them; a star bright enough to be seen by itself is the
// point and its glow, wide enough not to flicker as it crosses the pixels
fn splat(p: vec3f, b: f32, keep: f32, rgb: vec3f, salt: u32) {
  let s = project(p);
  if (s.z <= 0.0) { return; }
  let margin = 70.0;
  if (s.x < -margin || s.y < -margin || s.x > frame.screen.x + margin || s.y > frame.screen.y + margin) { return; }
  let point = smoothstep(-0.7, 0.7, log(b / KNEE));   // from four pixels to the point, over two magnitudes
  if (point < 1.0 && s.x >= -1.0 && s.y >= -1.0 && s.x <= frame.screen.x && s.y <= frame.screen.y) {
    let cell = floor(s.xy); let f = s.xy - cell;
    let x = i32(cell.x); let y = i32(cell.y);
    let c = rgb * (min(b, KNEE * 2.1) * keep * (1.0 - point));
    addPx(x, y, c * (1.0 - f.x) * (1.0 - f.y), salt);
    addPx(x + 1, y, c * f.x * (1.0 - f.y), salt + 7u);
    addPx(x, y + 1, c * (1.0 - f.x) * f.y, salt + 13u);
    addPx(x + 1, y + 1, c * f.x * f.y, salt + 19u);
  }
  if (point <= 0.0) { return; }
  // the glow is drawn out to where it can no longer be seen, and fades to nothing there, so its edge never shows
  let peak = pointPeak(b); let light = glareOf(b);
  let glare = min(glareReach(light) * pow(keep, 0.3333333), 64.0);
  let reach = max(frame.pointR, glare);
  let lo = vec2i(ceil(s.xy - reach)); let hi = vec2i(floor(s.xy + reach));
  for (var y = lo.y; y <= hi.y; y++) {
    for (var x = lo.x; x <= hi.x; x++) {
      let r = length(vec2f(f32(x), f32(y)) - s.xy);
      if (r >= reach) { continue; }
      var L = starLight(peak, light, r) * keep * point;
      if (r > frame.pointR) { L *= 1.0 - smoothstep(0.6, 1.0, r / glare); }
      addPx(x, y, rgb * L, salt + u32((y - lo.y) * 131 + (x - lo.x)) * 3u);
    }
  }
}

// #119: the stars in view, counted in the workgroup's memory and added up once a workgroup, not once a star
var<workgroup> inViewHere: atomic<u32>;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) li: u32) {
  draw(id.x + id.y * frame.row);
  workgroupBarrier();
  if (li == 0u) { let n = atomicLoad(&inViewHere); if (n > 0u) { atomicAdd(&sprites.inView, n); } }
}

fn draw(t: u32) {
  if (t >= frame.count) { return; }
  let i = starRow(t);
  if (i == NO_ROW) { return; }
  let st = stars[i];
  let q = st.packed >> 24u;
  if (q > frame.maxQ) { return; }
  // in view (#119): a star of the drawn run, at its catalogue place, with its centre on the screen. Faint ones count:
  // together they are the Milky Way's glow
  if (t < frame.drawn) {
    let s = project(st.pos);
    if (s.z > 0.0 && s.x >= -0.5 && s.y >= -0.5 && s.x < frame.screen.x - 0.5 && s.y < frame.screen.y - 0.5) { atomicAdd(&inViewHere, 1u); }
  }
  let M = f32(st.packed & 0xffffu) / 1000.0 - 15.0;
  let ci = (st.packed >> 16u) & 0xffu;
  let rel = pow(10.0, f32(q) / 255.0 * 3.5 - 3.0);
  var rgb = colours[ci].rgb;
  if (frame.certainty == 2u) { rgb = hues[q].rgb; }
  let d = max(length(st.pos), 1e-6);
  var fsun = pow(10.0, -0.4 * M) * 100.0 / (d * d);   // flux at the Sun, 1 = magnitude 0
  /*map:star*/
  let salt = pcg(i ^ frame.seed) ;
  var keep = 1.0;   // the share of a close star's light still drawn as a dot

  if (frame.pad0 != 0u) {
    // a star the camera is close to: the sprite pass draws it, or it is skipped when we are inside it.
    // Checked before the distance smear: close up, a smear of tens of AU would scatter the star round the camera.
    let rc0 = fromCam(st.pos);
    let r2 = max(dot(rc0, rc0), 1e-30);
    let flux0 = pow(10.0, -0.4 * M) * 100.0 / r2;
    if (flux0 > SPRITE_FADE) {
      let w = smoothstep(0.0, 1.0, log(flux0 / SPRITE_FADE) / log(SPRITE_FLUX / SPRITE_FADE));
      let bprp = f32(ci) / 255.0 * 5.6 - 0.6;
      let T = 5040.0 / (0.4929 + 0.5092 * bprp - 0.0353 * bprp * bprp);
      let L = pow(10.0, -0.4 * (M - 4.83));
      let Rpc = sqrt(L) * (5772.0 / T) * (5772.0 / T) * 2.2546e-8;   // solar radii to parsecs
      if (r2 < Rpc * Rpc && i != frame.close) { return; }   // inside the star; star.ts knows the size of its own better
      let s = project(st.pos);
      if (s.z <= 0.0 || s.x < -900.0 || s.y < -900.0 || s.x > frame.screen.x + 900.0 || s.y > frame.screen.y + 900.0) { return; }
      let sn = min(Rpc / sqrt(r2), 0.999);
      let rpx = sn / sqrt(1.0 - sn * sn) * frame.background.w * frame.screen.y * 0.5;   // background.w carries 1 / tan(fov / 2)
      let k = atomicAdd(&sprites.count, 1u);
      if (k < 64u) {
        sprites.items[k] = Sprite(s.xy, flux0, rpx, rgb, sqrt(r2), w, i, 0.0, 0.0);
        if (w >= 0.999) { return; }
        keep = 1.0 - w;
      }
    }
  }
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
        let rc = fromCam(p);
        let flux = fsun * dd * dd / max(dot(rc, rc), 1e-12);
        splat(p, flux * frame.exposure / f32(k), keep, rgb, salt + s * 101u);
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
  let rc = fromCam(p);
  let dp = length(p);
  if (d < 1e-5 && dot(rc, rc) < 1e-14) { return; }   // standing on the Sun
  let flux = select(fsun * dp * dp, pow(10.0, -0.4 * M) * 100.0, d < 1e-5) / max(dot(rc, rc), 1e-12);
  splat(p, flux * frame.exposure, keep, rgb, salt);
}
`;

// ---------- picking (ticket #10): the star that looks brightest near the pointer ----------
const PICK = COMMON + /* wgsl */`
struct Star { pos: vec3f, packed: u32 };
struct Pick { at: vec2f, radius: f32, pad: f32 };
@group(0) @binding(1) var<storage, read> stars: array<Star>;
@group(0) @binding(2) var<uniform> pick: Pick;
@group(0) @binding(3) var<storage, read_write> result: array<atomic<u32>, 2>;
/*map:bindings*/

fn score(i: u32) -> f32 {
  let st = stars[i];
  if ((st.packed >> 24u) > frame.maxQ) { return 0.0; }
  let clip = frame.viewProj * vec4f(exact(st.pos - frame.camHigh), 1.0);
  if (clip.w <= 0.0) { return 0.0; }
  let ndc = clip.xy / clip.w;
  let px = vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5) * frame.screen - 0.5;
  let dpx = length(px - pick.at);
  if (dpx > pick.radius) { return 0.0; }
  let M = f32(st.packed & 0xffffu) / 1000.0 - 15.0;
  /*map:star*/
  let d = max(length(st.pos), 1e-6);
  let rc = fromCam(st.pos);
  let flux = pow(10.0, -0.4 * M) * 100.0 / max(dot(rc, rc), 1e-12);
  // a star right under the pointer wins over a slightly brighter one a few pixels off
  return flux / (1.0 + dpx * dpx / (pick.radius * pick.radius * 0.15));
}

@compute @workgroup_size(256)
fn best(@builtin(global_invocation_id) id: vec3u) {
  let t = id.x + id.y * frame.row;
  if (t >= frame.count) { return; }
  let i = starRow(t);
  if (i == NO_ROW) { return; }
  let s = score(i);
  if (s > 0.0) { atomicMax(&result[0], bitcast<u32>(s)); }   // positive floats order like their bits
}

@compute @workgroup_size(256)
fn which(@builtin(global_invocation_id) id: vec3u) {
  let t = id.x + id.y * frame.row;
  if (t >= frame.count) { return; }
  let i = starRow(t);
  if (i == NO_ROW) { return; }
  let s = score(i);
  if (s > 0.0 && bitcast<u32>(s) == atomicLoad(&result[0])) { atomicMin(&result[1], i); }
}
`;

// ---------- close stars (look follow-up to ticket #9): the point and its glow as the splat pass draws them, a resolved disc ----------
const SPRITE = COMMON + STAR_LOOK + /* wgsl */`
struct Sprite { px: vec2f, flux: f32, rpx: f32, rgb: vec3f, dist: f32, w: f32, id: u32, p0: f32, p1: f32 };
struct Sprites { count: u32, share: f32, seen: f32, p2: u32, items: array<Sprite, 64> };   // share, seen: star.ts, for the star it draws
@group(0) @binding(1) var<storage, read> sprites: Sprites;
struct VO { @builtin(position) pos: vec4f, @location(0) off: vec2f, @location(1) @interpolate(flat) i: u32 };

// room for the point and its glow (STAR_LOOK), and for the disc
fn halfSize(sp: Sprite) -> f32 {
  let b = sp.flux * frame.exposure;
  return max(max(frame.pointR, glareReach(glareOf(b))) * 1.9, 6.0 * frame.cssPx) + sp.rpx * 2.5;
}
// what the tone pass (the atlas's curve) makes of this light by itself, as it goes to the screen
fn shown(c: vec3f) -> vec3f {
  let L = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  if (L <= 0.0) { return vec3f(0.0); }
  var o = c * (min(log2(1.0 + 25.0 * L) / log2(26.0), 1.4) / L);
  let m = max(o.r, max(o.g, o.b));
  if (m > 1.0) { o = mix(o / m, vec3f(1.0), clamp((m - 1.0) * 0.5, 0.0, 1.0)); }
  o = clamp(o, vec3f(0.0), vec3f(1.0));
  return select(1.055 * pow(o, vec3f(1.0 / 2.4)) - 0.055, 12.92 * o, o <= vec3f(0.0031308));
}
@vertex fn vs(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> VO {
  var o: VO;
  if (i >= min(sprites.count, 64u)) { o.pos = vec4f(2.0, 2.0, 2.0, 1.0); return o; }
  let sp = sprites.items[i];
  let c = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1))[v];
  let off = c * halfSize(sp);
  let px = sp.px + 0.5 + off;
  o.pos = vec4f(px.x / frame.screen.x * 2.0 - 1.0, 1.0 - px.y / frame.screen.y * 2.0, 0.0, 1.0);
  o.off = off; o.i = i;
  return o;
}
// 3D value noise and cells, sampled on the star's rotating surface so the texture wraps a sphere
fn h3(p: vec3f) -> f32 { return fract(sin(dot(p, vec3f(127.1, 311.7, 74.7))) * 43758.5453); }
fn h33(p: vec3f) -> vec3f {
  return fract(sin(vec3f(dot(p, vec3f(127.1, 311.7, 74.7)), dot(p, vec3f(269.5, 183.3, 246.1)), dot(p, vec3f(113.5, 271.9, 124.6)))) * 43758.5453);
}
fn noise3(p: vec3f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h3(i), h3(i + vec3f(1, 0, 0)), u.x), mix(h3(i + vec3f(0, 1, 0)), h3(i + vec3f(1, 1, 0)), u.x), u.y),
             mix(mix(h3(i + vec3f(0, 0, 1)), h3(i + vec3f(1, 0, 1)), u.x), mix(h3(i + vec3f(0, 1, 1)), h3(i + vec3f(1, 1, 1)), u.x), u.y), u.z);
}
fn fbm3(p: vec3f) -> f32 { return 0.5 * noise3(p) + 0.25 * noise3(p * 2.03) + 0.125 * noise3(p * 4.01) + 0.0625 * noise3(p * 8.1); }
// granulation: hot rising cells with dark lanes between them (distance to the nearest and second-nearest cell centre)
fn cells(p: vec3f, t: f32) -> f32 {
  let i = floor(p); let f = fract(p);
  var d1 = 9.0; var d2 = 9.0;
  for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let g = vec3f(f32(x), f32(y), f32(z));
    let o = h33(i + g);
    let c = g + 0.5 + 0.4 * sin(t * (0.3 + o) + 6.2831853 * o) - f;   // cell centres wander, so the cells churn
    let d = dot(c, c);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
  } } }
  return clamp((sqrt(d2) - sqrt(d1)) * 2.2, 0.0, 1.0);
}
fn rotX(v: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(v.x, c * v.y - s * v.z, s * v.y + c * v.z); }
fn rotY(v: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(c * v.x + s * v.z, v.y, -s * v.x + c * v.z); }

@fragment fn fs(inp: VO) -> @location(0) vec4f {
  let sp = sprites.items[inp.i];
  let dpr = frame.screen.y / 1000.0;
  let r = length(inp.off);
  let hs = halfSize(sp);
  let fade = 1.0 - smoothstep(0.55, 1.0, r / hs);          // nothing reaches the quad's edge
  let resolved = smoothstep(0.7, 6.0, sp.rpx);             // the disc and the glare cross over gradually
  // #69: the star drawn up close takes over here, and star.ts carries its glare
  var give = 0.0;
  if (sp.id == frame.close) {
    let R = log(max(sp.rpx * sprites.seen / dpr, 1e-9));
    give = smoothstep(log(${TAKE.from}), log(${TAKE.to}), R) * sprites.share;
  }
  if (give >= 1.0) { return vec4f(0.0); }
  // the star is the same shape here as in the splat pass, which still draws its share (1 - w) of the star's light;
  // this pass adds what is missing from the whole, so the two always make one star
  let b = sp.flux * frame.exposure;
  let L = starLight(pointPeak(b), glareOf(b), r);
  let base = (shown(sp.rgb * L) - shown(sp.rgb * (L * (1.0 - sp.w)))) * fade * (1.0 - resolved);
  var out = vec4f(base, 0.0);
  if (resolved > 0.0) {
    let R = max(sp.rpx, 0.5);
    let t = frame.time;
    let o = h33(vec3f(f32(sp.id % 9973u), f32(sp.id / 9973u), 7.0));
    // a direction on the star's own turning frame, from a screen offset (mu: how far it faces the camera)
    let spin = t * (0.004 + 0.004 * o.y) + o.z * 6.2831853;   // one turn in about 13 to 26 minutes
    let q = inp.off / R;
    let x2 = min(dot(q, q), 1.0);
    let mu = sqrt(1.0 - x2);
    let qn = q / max(length(q), 1e-6);
    var n = q.x * frame.camRight.xyz - q.y * frame.camUp.xyz - mu * frame.camFwd.xyz;
    if (r >= R) { n = qn.x * frame.camRight.xyz - qn.y * frame.camUp.xyz; }   // past the limb: the rim direction
    n = rotY(rotX(n, (o.x - 0.5) * 1.4), spin);
    let detail = smoothstep(8.0, 60.0, R);   // small discs stay plain, so they do not shimmer
    let cool = smoothstep(0.0, 0.25, sp.rgb.r - sp.rgb.b);   // spots on stars cooler than about 6,500 K only

    // active regions: belts either side of the equator where bright plage, loops and spots gather
    let bl = (abs(n.y) - 0.3) / 0.16;
    let belt = exp(-bl * bl);
    let act = smoothstep(0.5, 0.72, fbm3(n * 2.6 + 7.0)) * (0.35 + 0.65 * belt);

    // past the limb: a fringe of spicules, flame-like prominences over active regions, and the corona
    let h = (r - R) / R;
    if (r >= R) {
      let ring = vec3f(n.x, n.y, n.z);
      let hair = pow(fbm3(ring * 60.0 + vec3f(0.0, t * 0.02, 0.0)), 2.0);
      let spic = exp(-h / (0.012 + 0.02 * hair)) * (0.6 + 0.8 * hair);
      let flameN = fbm3(ring * 9.0 + vec3f(h * 6.0, -t * 0.01, h * 3.0));
      let prom = smoothstep(0.55, 0.8, flameN) * act * exp(-h / 0.06) * smoothstep(0.0, 0.01, h) * 1.6;
      let rays = 0.6 + 0.4 * fbm3(ring * 3.0 + vec3f(0.0, 0.0, h * 0.8 - t * 0.03));
      let corona = exp(-h / 0.35) * rays * 0.5;
      let warm = mix(sp.rgb, vec3f(1.0, 0.55, 0.3) * length(sp.rgb), 0.35);   // emission past the edge runs warmer
      let glow = (warm * (spic + prom) * detail + mix(sp.rgb, vec3f(1.0), 0.4) * corona) * resolved;
      out = vec4f(base + 1.0 - exp(-glow * fade), 0.0);
    }

    if (r < R + 1.0) {
      // the surface: swirling fibres drawn by a warped field, bright plage and loops in the active belts,
      // dark filaments, spots on cool stars, and a bright rim
      let w = vec3f(fbm3(n * 3.0 + vec3f(0.0, 0.0, t * 0.004)), fbm3(n * 3.0 + vec3f(5.2, 1.3, 2.8)), fbm3(n * 3.0 + vec3f(1.7, 9.2, 4.1)));
      let field = fbm3(n * 7.0 + w * 2.8);
      let rid = 1.0 - abs(2.0 * noise3(n * 26.0 + w * 4.0) - 1.0);
      let fibres = pow(rid, 4.0);
      let rid2 = 1.0 - abs(2.0 * noise3(n * 55.0 + w * 6.0 + 3.0) - 1.0);
      let fine = pow(rid2, 6.0);
      let filN = 1.0 - abs(2.0 * noise3(n * 8.0 + w * 2.0 + 11.0) - 1.0);
      let filament = pow(filN, 14.0) * smoothstep(0.45, 0.6, fbm3(n * 4.0 + 3.0));
      let loopN = 1.0 - abs(2.0 * noise3(n * 18.0 + w * 3.0 + 21.0) - 1.0);
      let loops = pow(loopN, 10.0) * act;
      let spotF = fbm3(n * 7.0 + 13.0);
      let spot = smoothstep(0.6, 0.68, spotF) * act * cool;
      let umbra = smoothstep(0.66, 0.72, spotF) * act * cool;

      var v = 0.55 + 0.35 * (field - 0.5) * 2.0;
      v += detail * (0.28 * fibres + 0.18 * fine - 0.1);
      v += act * (0.35 + 0.25 * field) * detail + loops * 1.4 * detail;
      v -= filament * 0.55 * detail;
      v *= 1.0 - 0.55 * spot - 0.4 * umbra;
      v *= 0.62 + 0.38 * pow(mu, 0.4);                         // limb darkening, gentle
      v += exp(-mu * 9.0) * 0.55;                                // and the bright rim of the edge
      // colour: shadows deepen toward a saturated version of the star's colour, highlights run to white
      // like a filtered photograph: the star's colour pushed to full saturation, shadows a deep version of it
      let lum = dot(sp.rgb, vec3f(0.2126, 0.7152, 0.0722));
      let sat = clamp(mix(vec3f(lum), sp.rgb, 2.6), vec3f(0.0), vec3f(1.3));
      let deep = sat * sat * sat * 0.35;
      var c = mix(deep, sat, smoothstep(0.15, 0.75, v));
      c = mix(c, vec3f(1.0, 0.97, 0.9), smoothstep(1.05, 1.8, v) * 0.8);
      let disc = 1.0 - exp(-c * max(v, 0.0) * 2.6);
      let edge = clamp(R + 0.5 - r, 0.0, 1.0) * resolved;
      out = vec4f(disc * edge + out.rgb * (1.0 - edge), edge);
    }
  }
  return out * (1.0 - give);   // the share is in base already; a disc is only ever drawn at w = 1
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
// #100, dev only: the far looks' toggles, shown with &looks (&looks=hide,dim starts with them on). FAR_SHARE: of tree
// e's stars, the share Hide leaves out of those behind the bulge, and the share whose parallax error is over 100 %,
// by count over layers-1.4/all (3,992,489 of 5,245,947; 362,563,120 of 983,524,718)
const FAR_SHARE = { centre: 0.761, prior: 0.369 };
const FAR_DIM = 0.35;
const looks = (() => { const v = (params.get("looks") ?? "").split(","); return { on: params.has("looks"), hide: v.includes("hide"), dim: v.includes("dim") }; })();
// ?record, for record-video.mjs: the seed of each star's random rounding is held, so the rounding goes with the star and
// not with the frame. On screen the grain it leaves changes sixty times a second and the eye averages it out; in the film
// it was noise in every pixel of every frame, which no bitrate a page can load keeps sharp
const HELD_SEED = params.has("record");
// &netlog (dev only, no UI): counts the tile host's requests and marks the moves, for pricing a visitor (netlog.ts)
const netlog = params.has("netlog") ? startNetlog() : null;
let look = LOOKS.find((l) => l.key === (params.get("variant") ?? "D")) ?? LOOKS[3]; // ticket #10: the chosen look
let sliderPos = 90; // 0..100, 90 = 10 %
let meta: Meta;
let qHist = new Uint32Array(256);
let loaded = 0;
let exposure = 2500;
const SPEED_MIN = 1e-7, SPEED_MAX = 3000;   // parsecs a second: about 0.02 AU/s to 10,000 ly/s
let speedScaled = true, absSpeed = 1;
let controlExposure = 2500; // variant B's slider
let overrideExposure: number | null = null; // variant D: set by dragging its slider, null = follow the camera
let certaintyColour = false; // variant D's toggle
let markersOpen = false;
const cameraExposure = () => 2500 * Math.pow(1 + len3(cam.pos) / 500, 0.75);
const EXP_TOP = 3.44; // the owner, twice: the slider stops at 60 % of 60 % of the first range (10^2 to 10^6)
// following the camera, by distance from the Sun: at the Sun the bottom of the range (10^2) looks best. It keeps
// rising as the camera pulls out and reaches the slider's top 100,000 ly from the Sun, then stays there (the owner,
// 2026-12-23; it used to stop at 10^2.96). The Galaxy, Top and Side views, 50,000 ly out, sit near 10^3.20
const EXP_TOP_AT = 100000 / 3.2616; // parsecs
const cameraExposureD = () =>
  Math.min(Math.pow(10, EXP_TOP), 100 * Math.pow(1 + len3(cam.pos) / 500, (EXP_TOP - 2) / Math.log10(1 + EXP_TOP_AT / 500)));
let markersOn: Record<MarkerKey, boolean> = { ...look.markers };
let showDials = false;
let structs: ReturnType<typeof createStructures> | undefined;
let solar: ReturnType<typeof createSolar> | undefined;
let maps: ReturnType<typeof createMaps> | undefined;
let star: ReturnType<typeof createStar> | undefined;
let bh: ReturnType<typeof createBlackHoles> | undefined;
// #76: from a point to the camera, exact when the point is a black hole the camera is near; and the camera moved
const off = (T: V3): V3 => bh ? bh.off(T) : sub3(cam.pos, T);
const placeCam = (T: V3, d: V3) => { if (bh) bh.place(T, d); else cam.pos = add3(T, d); };
const moveCam = (d: V3) => { if (bh) bh.move(d); else cam.pos = add3(cam.pos, d); };

function relFromSlider(s: number) {
  return s <= 90 ? 0.01 * Math.pow(10, s / 90) : 0.1 * Math.pow(31, (s - 90) / 10);
}
function qFromRel(rel: number) {
  return Math.max(0, Math.min(255, Math.round((Math.log10(rel) + 3) / 3.5 * 255)));
}
const STEPS = [1, 2, 5, 10, Infinity];
// the Neighbourhood view (1.1): where the camera goes and what it looks at, in parsecs from the Sun
const NEAR_FROM: V3 = [1221, -662, 576], NEAR_AT: V3 = [-250, 150, -40];
// how far out the camera may go, in parsecs: 1,000,000 light-years from the Sun, past Leo I (830,000 light-years, the
// farthest galaxy the trees draw, #99 far stars), so it can be seen from outside. It was 200,000. The Galaxy, Top and
// Side views sit at 50,000 light-years, well inside it
const MAX_FROM_SUN = 1000000 / PC_IN_LY;

async function main() {
  const canvas = document.getElementById("gpu") as HTMLCanvasElement;
  const loading = document.getElementById("loading")!;
  if (!navigator.gpu) { loading.textContent = MESSAGE; return; }
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) { loading.textContent = MESSAGE; return; }
  const hasTs = adapter.features.has("timestamp-query");
  const device = await adapter.requestDevice({
    requiredLimits: {
      maxBufferSize: adapter.limits.maxBufferSize,
      maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
    },
    requiredFeatures: hasTs ? ["timestamp-query"] : [],
  });
  const gpuMem = trackGpu(device);
  // #100: a device the browser lost, or a GPU error no code caught, leaves the last picture of the stars on the screen
  // while the rest of the page goes on moving (the owner's smoke run on Firefox, 2026-12-23: "the stars are frozen":
  // a buffer the GPU could not make, then every pass bound to it refused). Big buffers are made in error scopes now
  // (gpumem.ts) and never bound when refused; should one still get through, the page says so and offers a reload, or
  // Light in place of streaming (a lost device while streaming reopens on Light, below). Each error goes to the console
  // and the netlog. One stray error is said only there: running out of memory, a lost device or errors that go on show
  let gpuErrors = 0;
  const gpuFailed = (why: string) => {
    if (document.getElementById("gpulost")) return;
    const box = document.createElement("div"); box.id = "gpulost"; box.className = "ui";
    box.append(`${why} `);
    const b = document.createElement("button"); b.textContent = "Reload"; b.onclick = () => location.reload();
    box.append(b);
    if (TILES) {
      const t = document.createElement("button"); t.textContent = "Light";
      t.onclick = () => {
        keepAtlas("light");
        let to = `${location.pathname}?enter`;
        try { to = addressFor("light"); } catch { /* before the view was set up */ }
        location.assign(to);
      };
      box.append(" ", t);
    }
    document.body.append(box);
  };
  device.addEventListener("uncapturederror", (e) => {
    const err = (e as GPUUncapturedErrorEvent).error, m = err.message;
    if (gpuErrors++ < 10) console.error(`WebGPU error: ${m}`);
    if (gpuErrors <= 20) netlog?.error("gpu", { n: gpuErrors, kind: err.constructor.name, message: m.slice(0, 300), gpuMB: Math.round(gpuMem.bytes / 1048576) });
    if (err instanceof GPUOutOfMemoryError) gpuFailed("The graphics card ran out of memory.");
    else if (gpuErrors >= 3) gpuFailed("The graphics card stopped drawing the stars.");
  });
  void device.lost.then((info) => {
    console.error(`WebGPU device lost (${info.reason}): ${info.message}`);
    netlog?.error("gpu-lost", { reason: info.reason, message: info.message.slice(0, 300), gpuMB: Math.round(gpuMem.bytes / 1048576) });
    if (info.reason !== "destroyed") gpuFailed("The graphics card stopped drawing the stars.");
  });
  // issue #28: a slow computer draws a shorter brightest-first run of the file. ?budget=<ms> forces a lower budget
  // to check it on a fast one; ?timing=frames measures frame intervals even where GPU timestamps exist
  const budgetParam = Number(params.get("budget"));
  const ctx = canvas.getContext("webgpu")!;
  const format = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: "opaque" });

  meta = await (await fetch("/meta.json")).json();
  // #100: ?stars=tiles reads the tiles of the current build, as the cut wants them (tiles.ts)
  const tileBuild = TILES ? await openBuild().catch((e) => { console.error(e); return null; }) : null;
  // the tiles are for today's stars.bin: a build of today's stars has the same count; one of 1.4's two layers says it (#99)
  // streaming that cannot start falls back to Light, and Light is what opens next time
  if (TILES && (tileBuild?.todayStars ?? tileBuild?.trees[0].index.stars) !== meta.count) {
    keepAtlas("light");
    loading.textContent = "The stars to stream could not be read. Opening Light…";
    const q = new URLSearchParams(location.search); q.delete("atlas"); q.delete("stars"); q.delete("trees"); q.set("enter", "");
    location.replace(`${location.pathname}?${q.toString().replace(/=(&|$)/g, "$1")}`); return;
  }
  if (TILES) {
    // a GPU lost while streaming reopens on Light; out of memory keeps Light for next time (the page itself goes on)
    void device.lost.then((info) => {
      if (info.reason === "destroyed") return;
      keepAtlas("light");
      let to = `${location.pathname}?enter`;
      try { to = addressFor("light"); } catch { /* lost before the view was set up */ }
      location.replace(to);
    });
    device.addEventListener("uncapturederror", (e) => { if ((e as GPUUncapturedErrorEvent).error instanceof GPUOutOfMemoryError) keepAtlas("light"); });
  }
  // #42: N is what this device holds, the whole file or its brightest prefix (128 MiB-per-binding phones). The tiles'
  // slabs are 128 MiB at most, so every device binds them
  const IN_FILE = meta.count, N = tileBuild ? IN_FILE : starsThatFit(device.limits, IN_FILE);
  // #100: with the tiles the budget steers the cut; without a GPU clock, frames that come at the screen's own pace
  // (30 a second on some) are not taken for late ones (see budget.ts). ?cap=<stars> caps it, for the checks
  // with tiles, one budget for every tree's stars (#99)
  const budget = createDrawBudget(tileBuild ? tileBuild.trees.reduce((n, t) => n + t.index.stars, 0) : N, hasTs && params.get("timing") !== "frames", budgetParam > 0 ? budgetParam : undefined, { screen: !!tileBuild });
  let starCap = tileBuild && Number(params.get("cap")) > 0 ? Number(params.get("cap")) : Infinity;
  const starBuf = device.createBuffer({ size: tileBuild ? 16 : (N + 1) * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  // the Sun, last: not catalogued, drawn so it can be seen and clicked (absolute V 4.83, BP-RP 0.82, sure)
  // the Sun's row is the one after the last star's: with tiles, after every tree's (#99: e's rows follow v's)
  const SUN_ROW = tileBuild ? Math.max(...tileBuild.trees.map((t) => t.index.firstRow + t.index.stars)) : N;
  const sunRec = new ArrayBuffer(16); new Float32Array(sunRec, 0, 3).set([0, 0, 0]); new Uint32Array(sunRec, 12, 1)[0] = 19830 | (65 << 16);
  if (!tileBuild) device.queue.writeBuffer(starBuf, N * 16, sunRec);
  const pool = tileBuild ? createPool(device, tileBuild, sunRec, SUN_ROW) : null;
  // &netlog: what the GPU allows and what the page will hold at most (the slabs, the maps' cells), once
  netlog?.mark("gpu", { maxBufferSize: device.limits.maxBufferSize, maxStorageBufferBindingSize: device.limits.maxStorageBufferBindingSize,
    ...(pool ? { slabs: pool.slots.max / 1024, slabMB: 128, cellMax: pool.cells.max, cellsMB: Math.round(pool.cells.max * 128 / 1048576) } : {}) });
  const spriteBuf = device.createBuffer({ size: 16 + 64 * 48, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  const colourBuf = device.createBuffer({ size: 256 * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const hueBuf = device.createBuffer({ size: 256 * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  // #100: the light of the stars the tiles do not draw, from their light maps (lightmap.ts)
  // #100, dev only (&looks): two looks for the far Estimated stars, for the owner to try live and choose between.
  // Hide: tree e's stars behind the bulge (|l| < 20 deg, |b| < 15 deg, beyond 10 kpc) whose parallax error is over
  // 100 % are not drawn. Dim: tree e's stars whose parallax error is over 100 %, placed by the model alone, at 0.35 of
  // their light. Both reach the drawn stars and the maps' glow; a map cannot tell one star from another, so the share
  // of its light those stars make up (by count, FAR_SHARE) comes off the cells concerned. Without &looks the shaders
  // are as they were
  const eTree = tileBuild?.trees.find((t) => t.name === "e");
  const farOn = !!pool && !!eTree && looks.on;
  const farCell = (code: string) => !farOn ? code : farWgsl() + code.replace("/*far:cell*/", `
  if (frame.looks != 0u && cell.tile >= FAR_VT) {
    var fk = 1.0;
    if ((frame.looks & 1u) != 0u && farBox(cell.pos)) { fk *= ${(1 - FAR_SHARE.centre).toFixed(4)}; }
    if ((frame.looks & 2u) != 0u) { fk *= ${(1 - FAR_SHARE.prior * (1 - FAR_DIM)).toFixed(4)}; }
    total *= fk; for (var k = 0u; k < 8u; k++) { R[k] *= fk; }
  }`);
  function farWgsl() {
    const E0 = eTree!.index.firstRow, E1 = E0 + eTree!.index.stars, vTiles = tileBuild!.trees[0].index.tiles.length;
    return `
const FAR_E0 = ${E0}u; const FAR_E1 = ${E1}u; const FAR_VT = ${vTiles}u;
fn farBox(p: vec3f) -> bool {
  let d = length(p);
  if (d <= 10000.0) { return false; }
  return abs(atan2(p.y, p.x)) < 0.34906585 && abs(asin(clamp(p.z / d, -1.0, 1.0))) < 0.26179939;
}
`;
  }
  const lightMap = pool ? createLightMap(device, COMMON, pool, colourBuf, farCell) : null;
  const frameBuf = device.createBuffer({ size: 224, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const histBuf = device.createBuffer({ size: 65 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  const histRead = [0, 1, 2].map(() => ({ buf: device.createBuffer({ size: 65 * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }), busy: false }));
  let tsQuery: GPUQuerySet | null = null, tsResolve: GPUBuffer | null = null, tsRead: GPUBuffer | null = null, tsBusy = false;
  if (hasTs) {
    // the frame; the maps' pass; the kept picture's pass (#100); the end of the stars' pass and the start of the tone
    // pass, so the checks can tell the passes' own time from time between them
    tsQuery = device.createQuerySet({ type: "timestamp", count: 8 });
    tsResolve = device.createBuffer({ size: 64, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
    tsRead = device.createBuffer({ size: 64, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  }

  const splatPipe = device.createComputePipeline({ layout: "auto", compute: { module: device.createShaderModule({ code: SPLAT }), entryPoint: "main" } });
  // the same pass through the tiles' page lists
  const SPLAT_T = pool ? farStars(pagedSplat(SPLAT)) : "", PICK_T = pool ? pagedPick(PICK) : "";
  function farStars(code: string) {
    if (!farOn) return code;
    const dM = Math.round(-2500 * Math.log10(FAR_DIM));   // M codes are thousandths of a magnitude
    const from = "\n  let st = stars[slot];";
    if (code.split(from).length !== 2) throw new Error("The far looks no longer fit the star shader (main.ts)");
    return farWgsl() + code.replace(from, `
  var st = stars[slot];
  if (frame.looks != 0u && i >= FAR_E0 && i < FAR_E1 && (st.packed >> 24u) >= 219u) {   // tree e, parallax error over 100 % (q 219: 10^0.0)
    if ((frame.looks & 1u) != 0u && farBox(st.pos)) { return; }
    if ((frame.looks & 2u) != 0u) { st.packed = (st.packed & 0xffff0000u) | min((st.packed & 0xffffu) + ${dM}u, 65535u); }
  }`);
  }
  const splatPipeT = pool ? device.createComputePipeline({ layout: "auto", compute: { module: device.createShaderModule({ code: SPLAT_T }), entryPoint: "main" } }) : null;
  let splatGroupT: (s: Slab) => GPUBindGroup = () => { throw new Error("no tiles"); };
  // #100: the kept picture (still.ts): the staged pages drawn into the frame's light, the baked ones into a picture
  const still = pool && params.get("keep") !== "0" ? createStill(device, pool, hasTs && params.get("timing") !== "frames") : null;
  let stageGroupT: (s: Slab) => GPUBindGroup = splatGroupT;
  const bakeGroups = new Map<GPUBuffer, (s: Slab) => GPUBindGroup>();
  const keptTimes: number[] = [];   // the kept picture's pass of recent frames
  const meterPipe = device.createComputePipeline({ layout: "auto", compute: { module: device.createShaderModule({ code: METER }), entryPoint: "main" } });
  const toneMod = device.createShaderModule({ code: TONE });
  const tonePipe = device.createRenderPipeline({
    layout: "auto",
    vertex: { module: toneMod, entryPoint: "vs" },
    fragment: { module: toneMod, entryPoint: "fs", targets: [{ format }] },
    primitive: { topology: "triangle-list" },
  });

  const spriteMod = device.createShaderModule({ code: SPRITE });
  const spritePipe = device.createRenderPipeline({
    layout: "auto",
    vertex: { module: spriteMod, entryPoint: "vs" },
    fragment: { module: spriteMod, entryPoint: "fs", targets: [{ format, blend: {
      color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
      alpha: { srcFactor: "one", dstFactor: "one", operation: "add" } } }] },
    primitive: { topology: "triangle-list" },
  });
  const spriteBG = device.createBindGroup({ layout: spritePipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: frameBuf } }, { binding: 1, resource: { buffer: spriteBuf } }] });
  let closeMode = Number(params.get("close") ?? 2); // 0: the close stars' pass is off; 1 (1.2's lens) and 2 draw them as #80's look does
  let lightBuf: GPUBuffer | null = null;
  let splatBG: GPUBindGroup, meterBG: GPUBindGroup, toneBG: GPUBindGroup;
  let W = 0, H = 0;
  function resize() {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.floor(canvas.clientWidth * dpr), h = Math.floor(canvas.clientHeight * dpr);
    if (w === W && h === H && lightBuf) return;
    W = w; H = h; canvas.width = w; canvas.height = h;
    lightBuf?.destroy();
    lightBuf = device.createBuffer({ label: "light", size: w * h * 12, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });   // COPY_SRC: mw.lightSum
    splatBG = device.createBindGroup({ layout: splatPipe.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: frameBuf } }, { binding: 1, resource: { buffer: starBuf } },
      { binding: 2, resource: { buffer: lightBuf } }, { binding: 3, resource: { buffer: colourBuf } },
      { binding: 4, resource: { buffer: hueBuf } }, { binding: 5, resource: { buffer: spriteBuf } }] });
    meterBG = device.createBindGroup({ layout: meterPipe.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: frameBuf } }, { binding: 1, resource: { buffer: lightBuf } },
      { binding: 2, resource: { buffer: histBuf } }] });
    toneBG = device.createBindGroup({ layout: tonePipe.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: frameBuf } }, { binding: 1, resource: { buffer: lightBuf } }] });
    const paged = (frame: GPUBuffer, light: GPUBuffer, list: (s: Slab) => GPUBuffer) => perSlab((s) => device.createBindGroup({ layout: splatPipeT!.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: frame } }, { binding: 1, resource: { buffer: s.stars } },
      { binding: 2, resource: { buffer: light } }, { binding: 3, resource: { buffer: colourBuf } },
      { binding: 4, resource: { buffer: hueBuf } }, { binding: 5, resource: { buffer: spriteBuf } }, { binding: 8, resource: { buffer: list(s) } }] }));
    if (splatPipeT) {
      splatGroupT = paged(frameBuf, lightBuf, (s) => s.list);
      stageGroupT = paged(frameBuf, lightBuf, (s) => s.stage);
      bakeGroups.clear();
    }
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
    // certainty hues: sure = green, 10 % = yellow, beyond = red. Never the star-colour blues and oranges, which read as
    // temperature (owner, 2026-12-20)
    const h = new Float32Array(256 * 4);
    for (let q = 0; q < 256; q++) {
      const rel = Math.pow(10, q / 255 * 3.5 - 3);
      const k = Math.max(0, Math.min(1, (Math.log10(rel) + 3) / 2)); // 0.1 % .. 10 %
      const k2 = Math.max(0, Math.min(1, (Math.log10(rel) + 1) / 1.5)); // 10 % .. 300 %
      const G = [0.25, 0.81, 0.44], Y = [0.89, 0.85, 0.29], R = [1.0, 0.29, 0.23];   // #3fcf6f, #e3d94a, #ff4a3a
      let c = G.map((g, i) => g + (Y[i] - g) * k);
      c = c.map((y, i) => y + (R[i] - y) * k2);
      const L = lumOf(c);
      h.set([c[0] / L, c[1] / L, c[2] / L, 1], q * 4);
    }
    device.queue.writeBuffer(hueBuf, 0, h);
  }

  // ---------- load the stars, brightest first, drawn as they arrive ----------
  let openedWith: { ms: number; bytes: number; requests: number } | null = null;   // #100: what the tiles took to open
  const qArr = new Uint8Array(N);
  // #44: the info panel's charts come from the stars themselves, counted as they arrive: a top-down map
  // (MAP_R pc each way from the Sun) and stars by distance (log10 of light-years, DIST_STEP wide bins)
  const MAP_N = 384, MAP_R = 4000, DIST_LO = 0, DIST_STEP = 0.1, DIST_N = 47;
  const mapBins = new Uint32Array(MAP_N * MAP_N), distBins = new Uint32Array(DIST_N);
  // #32: the loading bar streams the file, shows progress and retries; records arrive whole and in order
  // the stars of one stretch of rows, for the counts and charts
  function took(rec: Uint8Array, base: number) {
    const dv = new DataView(rec.buffer, rec.byteOffset, rec.byteLength);
    for (let i = 0; i < rec.length / 16; i++) {
      const q = rec[i * 16 + 15]; qArr[base + i] = q; qHist[q]++;
      const x = dv.getFloat32(i * 16, true), y = dv.getFloat32(i * 16 + 4, true), z = dv.getFloat32(i * 16 + 8, true);
      const mx = Math.floor((x / MAP_R + 1) * 0.5 * MAP_N), my = Math.floor((1 - y / MAP_R) * 0.5 * MAP_N);
      if (mx >= 0 && mx < MAP_N && my >= 0 && my < MAP_N) mapBins[my * MAP_N + mx]++;
      const db = Math.floor((Math.log10(Math.hypot(x, y, z) * PC_IN_LY) - DIST_LO) / DIST_STEP);
      if (db >= 0 && db < DIST_N) distBins[db]++;
    }
  }
  if (pool) {
    // #100: the pages come as the cut wants them (pool.update, each frame); the atlas opens once the first 4 million
    // stars of the cut are in
    const bar = tilesBar(layersShown());
    pool.hooks({ took: (rec, row) => took(rec, row), progress: bar.progress, ask: bar.ask, open: () => {
      openedWith = { ms: Math.round(performance.now()), bytes: pool.stats.bytes, requests: pool.stats.requests };
      bar.open(); updateCertaintyCount();
    } });
  } else loadStars("stars.bin", dataUrl("stars.bin"), N * 16, (rec, off) => {
    device.queue.writeBuffer(starBuf, off, rec);
    took(rec, off / 16);
    loaded = (off + rec.length) / 16;
    updateCertaintyCount();
  }, IN_FILE * 16);

  // ---------- views ----------
  // aim: the view turns by direction, not by sliding a look point (the solar system view, where the look point would
  // sit parsecs ahead of a camera a few dozen AU from the Sun); k: the radius is interpolated in log of r + k
  let anim: null | { t0: number; dur: number; from: V3; to: V3; lookFrom: V3; lookTo: V3; centre: V3; aim?: V3; k?: number } = null;
  function go(view: string) {
    netlog?.mark("view", { view });
    document.querySelectorAll<HTMLButtonElement>("#views button[data-view]").forEach((b) => b.classList.toggle("on", b.dataset.view === view));
    const from = [...cam.pos] as V3;
    const lookFrom = add3(cam.pos, mul3(forward(), Math.max(len3(sub3(cam.pos, [0, 0, 0])), 50)));
    let to: V3, lookTo: V3;
    if (view === "sun") {
      // behind the Sun, as far off as a flight to it lands (0.18 AU; owner, 2026-12-21)
      lookTo = meta.named.Betelgeuse ? mul3(norm3(add3(meta.named.Betelgeuse.pos, meta.named.Rigel?.pos ?? [0, 0, 0])), 100) : [-100, -60, -20];
      const ahead = norm3(lookTo);
      to = mul3(ahead, -(landing(SUN_REC) ?? 0.01));   // the Sun dead centre
    } else if (view === "near") {
      // 1.1 (#38): the neighbourhood, NEAR_FROM looking at NEAR_AT: the Local Bubble, the Radcliffe Wave and the
      // nearby clusters around the Sun
      to = [...NEAR_FROM] as V3; lookTo = [...NEAR_AT] as V3;
    } else if (view === "top") {
      // issue #27: 50,000 ly above the Sun toward galactic north (+z), looking down at it, the galactic centre (+x)
      // up on screen. A hair toward the anticentre: straight down has no heading, and the camera needs one
      to = [-150, 0, 15330]; lookTo = [0, 0, 0];
    } else if (view === "side") {
      // issue #27: 50,000 ly from the Sun on the anticentre side, in the plane, looking past the Sun at the galactic
      // centre, north up: the disc reads as a thin band
      to = [-15330, 0, 0]; lookTo = [0, 0, 0];
    } else if (view === "solar") {
      // 1.2 (#58): above the planets' plane, out far enough to frame Neptune's orbit; the probes show on zooming out
      const v = solar!.view(canvas.clientWidth / Math.max(1, canvas.clientHeight));
      to = v.to; lookTo = v.lookTo;
      flight = null; cam.fov = 60 * Math.PI / 180;
      anim = { t0: performance.now(), dur: len3(cam.pos) > 10000 ? 3600 : 2600, from, to, lookFrom, lookTo, centre: [0, 0, 0], aim: forward(), k: 1e-5 };
      return;
    } else {
      // owner 2026-12-19: about 50,000 ly from the Sun (was 98,000), same viewing angle
      to = [1500, -13215, 7624]; lookTo = [1500, 0, 0];
    }
    flight = null; cam.fov = 60 * Math.PI / 180; // ticket #10: a view resets the telescope zoom of "turn to it"
    anim = { t0: performance.now(), dur: view === "out" || view === "top" || view === "side" || len3(cam.pos) > 10000 ? 3200 : 2200, from, to, lookFrom, lookTo, centre: [0, 0, 0], k: view === "sun" ? 1e-7 : 1 };
  }
  function stepAnim(now: number) {
    if (!anim) return;
    let t = Math.min(1, (now - anim.t0) / anim.dur);
    const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    // position: radius from the Sun interpolated in log, direction interpolated linearly
    const k = anim.k ?? 1, r0 = len3(anim.from) + k, r1 = len3(anim.to) + k;
    const r = Math.exp(Math.log(r0) + (Math.log(r1) - Math.log(r0)) * e) - k;
    const dir = norm3(add3(mul3(norm3(anim.from.some((v) => v) ? anim.from : anim.to), 1 - e), mul3(norm3(anim.to.some((v) => v) ? anim.to : anim.from), e)));
    cam.pos = mul3(dir, r);
    const L = anim.aim ? add3(cam.pos, add3(mul3(anim.aim, 1 - e), mul3(norm3(sub3(anim.lookTo, cam.pos)), e)))
      : add3(mul3(anim.lookFrom, 1 - e), mul3(anim.lookTo, e));
    if (len3(sub3(L, cam.pos)) > 1e-12) lookAt(L);
    if (t >= 1) { cam.pos = [...anim.to] as V3; lookAt(anim.lookTo); anim = null; }
  }

  // ---------- input ----------
  const keys = new Set<string>();
  addEventListener("keydown", (e) => {
    const tgt = e.target as HTMLElement;
    if (tgt && (tgt.tagName === "INPUT" || tgt.tagName === "TEXTAREA" || tgt.isContentEditable)) return;
    // ticket #11: the variants are chosen, so the arrow keys and L no longer switch them
    if (e.key === "i") { toggleInfo(); return; }
    if (e.key === "k") { structs!.toggleAll(); return; }
    if (e.key === "g") { approachSelected(); return; }
    if (e.key === "/") { e.preventDefault(); (document.querySelector("#search input") as HTMLInputElement).focus(); return; }
    if (e.key === "Escape") { if (infoOpen()) toggleInfo(); else if (unplacedOpen()) hideUnplaced(); else if (!solar?.escape() && !structs!.escape()) closeCard(); return; }
    // the dock's order (owner, 2026-12-21: the solar system next to the sky)
    if (e.key === "1") go("sun");
    if (e.key === "2") go("solar");
    if (e.key === "3") go("near");
    if (e.key === "4") go("out");
    if (e.key === "5") go("top");
    if (e.key === "6") go("side");
    if (e.key === "d" && e.altKey) {}
    if (e.key === "t") { showDials = !showDials; buildDials(); }
    if (e.key === "c" && look.key === "D") setErrorColours(!certaintyColour);
    if (e.key === "m" && look.key === "D") { toggleAllMarkers(); }
    keys.add(e.key.toLowerCase());
    if (e.shiftKey) keys.add("shift");
  });
  addEventListener("keyup", (e) => { keys.delete(e.key.toLowerCase()); if (!e.shiftKey) keys.delete("shift"); });
  addEventListener("blur", () => keys.clear());
  let dragging = false, lx = 0, ly = 0;
  // #41: touch. One finger turns, like the mouse drag. Two fingers pinch to move forward and back, like the wheel,
  // and slide together to move sideways. Once a second finger lands the gesture stays two-finger until every finger
  // is up, so lifting one finger never turns the view.
  const touches = new Map<number, { x: number; y: number }>();
  // Safari zooms the page on a pinch whatever touch-action says, unless its own gesture event is refused
  document.addEventListener("gesturestart", (e) => e.preventDefault());
  let pinch: null | { d: number; mx: number; my: number } = null, multi = false;
  const pinchState = () => {
    const [a, b] = [...touches.values()];
    return { d: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  };
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId); anim = null;
    if (e.pointerType === "touch") {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size >= 2) { multi = true; dragging = false; pinch = touches.size === 2 ? pinchState() : null; return; }
      if (multi) return;
    }
    dragging = true; lx = e.clientX; ly = e.clientY;
  });
  const lift = (e: PointerEvent) => {
    dragging = false;
    if (e.pointerType !== "touch") return;
    touches.delete(e.pointerId);
    pinch = touches.size === 2 ? pinchState() : null;
    if (!touches.size) multi = false;
  };
  canvas.addEventListener("pointerup", lift);
  canvas.addEventListener("pointercancel", lift);
  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch" && touches.has(e.pointerId)) {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && touches.size === 2) {
        const p = pinchState();
        if (p.d > 0 && pinch.d > 0) moveStep(Math.log(p.d / pinch.d) * 2.5);
        slide(p.mx - pinch.mx, p.my - pinch.my);
        pinch = p;
        return;
      }
      if (multi) return;
    }
    if (!dragging) return;
    // a single jump of hundreds of pixels is a bogus event (seen on the click that focuses the window): skip it,
    // and the step back that follows it, or the view flicks away and back
    if (Math.abs(e.clientX - lx) > 200 || Math.abs(e.clientY - ly) > 200) { lx = e.clientX; ly = e.clientY; return; }
    const k = cam.fov / canvas.clientHeight;
    const P = pivotNow();
    if (P) {
      // dragging circles what is selected, keeping the distance and its place on the screen
      orbit(P.at, -(e.clientX - lx) * k * 2, (e.clientY - ly) * k * 2);
    } else {
      cam.yaw += (e.clientX - lx) * k; cam.pitch = Math.max(-1.5705, Math.min(1.5705, cam.pitch + (e.clientY - ly) * k));
    }
    lx = e.clientX; ly = e.clientY;
  });
  // What is selected, while it is on screen: a drag circles it, the wheel goes toward it. After a view change it can sit
  // behind the camera or far outside the frame, and orbiting round it then swung the view about an unseen point (owner,
  // 2026-12-20). least: how near the camera may come. body: something solid (a black hole, a star, a planet), not a
  // cluster or a cloud
  function pivotNow(): null | { at: V3; d: number; least: number; body: boolean } {
    const so = solar?.pivot() ?? null, sp = so ?? structs?.pivot() ?? null;
    const at = sp ?? (selected && Number.isFinite(selected.pos[0]) ? selected.pos : bh?.pivot() ?? null);
    if (!at) return null;
    const d = len3(off(at)), hole = bh?.closest(at) ?? null;
    if (!(d > (hole !== null ? 1e-14 : 1e-13))) return null;
    // never into a star: stop at 1.5 radii
    const R = !sp && selected?.rec ? radiusPc(selected.rec) : NaN;
    const least = so ? solar!.stopDist() : hole ?? (sp ? structs!.stopDist() : Number.isFinite(R) ? 1.5 * R : 0);
    const body = least > 0 && (!!so || hole !== null || !sp);
    return onScreen(at, canvas.clientWidth / Math.max(1, canvas.clientHeight), body ? 0.7 * least / d : 0) ? { at, d, least, body } : null;
  }
  // Round a point by an angle about the galaxy's north and an angle up: the camera turns by both, then goes to where the
  // point is as far right, up and ahead of it as before. So the point keeps its place on the screen, wherever that is.
  // Moving by the two angles and then turning by them is the same only for a point in the middle of the screen: off
  // centre it slid 50 to 100 px (owner, 2026-12-21)
  function orbit(T: V3, across: number, up: number) {
    const v = off(T), a = basis(), x = dot3(v, a.r), y = dot3(v, a.u), z = dot3(v, a.f);
    cam.yaw += across; cam.pitch = Math.max(-1.5705, Math.min(1.5705, cam.pitch - up));
    const b = basis(), to = add3(add3(mul3(b.r, x), mul3(b.u, y)), mul3(b.f, z));
    placeCam(T, mul3(to, len3(v) / len3(to)));   // the same distance to the last digit, however long the drag
  }
  // the wheel comes in notches and a trackpad in bursts: each step is spread over the next tenth of a second or so, and
  // adds up to the same reach
  function eased() {
    let a = 0, b = 0;
    return {
      add(v: number) { a += v; }, stop() { a = b = 0; },
      take(dt: number) {
        if (!a && !b) return 0;
        const k = 1 - Math.exp(-dt / 0.045), m = a * k, out = b * k;
        a -= m; b += m - out;
        if (Math.abs(a) + Math.abs(b) < 1e-5) { const rest = a + b; a = b = 0; return out + rest; }
        return out;
      },
    };
  }
  const wheelMove = eased(), wheelZoom = eased();
  const setFov = (f: number) => { cam.fov = Math.max(2 * Math.PI / 180, Math.min(110 * Math.PI / 180, f)); };
  function stepWheel(dt: number) {
    if (anim || flight) { wheelMove.stop(); wheelZoom.stop(); return; }
    const z = wheelZoom.take(dt), m = wheelMove.take(dt);
    if (z) setFov(cam.fov * Math.exp(z));
    if (m) moveStep(m);
  }
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (!e.altKey) { anim = null; flight = null; }
    if (e.altKey) wheelZoom.add(e.deltaY * 0.001);
    else wheelMove.add(Math.max(-1, Math.min(1, -e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025))));
  }, { passive: false });
  // nearer to the pivot (by > 0) or farther, by a share of the distance. Over the last third before the nearest it may come
  // it slows, so the end is a soft stop and not a wall
  function nearer(P: { at: V3; d: number; least: number }, by: number) {
    const soft = by > 0 && P.least > 0 ? Math.max(0, Math.min(1, Math.log(P.d / P.least) / 0.35)) : 1;
    placeCam(P.at, mul3(off(P.at), Math.max(by > 0 ? Math.min(1, P.least / P.d) : 0, Math.exp(-by * soft))));
  }
  // a step of the wheel or a pinch: forward (step > 0) or back. Toward what is selected, by a share of the distance left,
  // so a fast scroll can never carry the camera past it (moving straight ahead at flight speed did); with nothing
  // selected in view, straight ahead
  function moveStep(step: number) {
    anim = null; flight = null;
    const P = pivotNow();
    if (P) nearer(P, step * 0.5); else moveCam(mul3(forward(), moveSpeed() * step * 0.5));
  }
  // two fingers sliding together move the camera sideways: the plane at the selection's distance (else the nearest
  // body's: the Sun's, a planet's, at least 1 pc once past 1 pc) follows the fingers
  function slide(dx: number, dy: number) {
    if (!dx && !dy) return;
    anim = null; flight = null;
    const { r, u } = basis();
    const T = solar?.pivot() ?? structs?.pivot() ?? (selected && Number.isFinite(selected.pos[0]) ? selected.pos : null);
    const ref = T ? len3(off(T)) : bh?.near() ? bh.nearest() : len3(cam.pos) >= 1 ? len3(cam.pos) : Math.max(nearestBody(), 1e-12);
    const s = ref * cam.fov / canvas.clientHeight;
    moveCam(add3(mul3(r, -dx * s), mul3(u, dy * s)));
  }
  document.querySelectorAll<HTMLButtonElement>("#views button[data-view]").forEach((b) => b.addEventListener("click", () => go(b.dataset.view!)));

  // ---------- chrome ----------
  function switchLook(dir: number) {
    const i = (LOOKS.indexOf(look) + dir + LOOKS.length) % LOOKS.length;
    setLook(LOOKS[i]);
  }
  function setLook(l: Look) {
    look = l;
    markersOn = { ...l.markers };
    urlSetting("variant", l.key, "D");
    document.body.className = l.key + (params.has("debug") ? " debug" : "");
    uploadColours();
    buildCertainty(); buildMarkers(); buildLegend(); buildDials(); buildExposure();
  }
  // colouring by distance error and by star type (#67) exclude each other
  function setErrorColours(on: boolean) {
    certaintyColour = on; buildCertainty(); buildLegend();
    if (on) maps?.off(); else maps?.render();
  }
  // ticket #16: the switcher now cycles the close-star looks; the card stays D
  const CLOSE = [{ mode: 2, name: "Soft" }, { mode: 1, name: "Lens" }, { mode: 0, name: "Off" }];
  function setClose(mode: number) {
    closeMode = mode;
    urlSetting("close", String(mode), "2");
    // ticket #19: the bar shows the zone variant now; L still cycles the close-star looks
  }
  function switchClose(dir: number) { const i = CLOSE.findIndex((c) => c.mode === closeMode); setClose(CLOSE[(i + dir + CLOSE.length) % CLOSE.length].mode); }

  // ticket #11: the info panel, the one place for explanations; minimal text everywhere else
  const infoEl = document.getElementById("info")!;
  const infoOpen = () => !infoEl.classList.contains("hidden");
  function toggleInfo() { infoEl.classList.toggle("hidden"); if (infoOpen()) { closePanels(); drawInfoCharts(); } updateCertaintyCount(); }
  // #44: one chart per section, all from the atlas's own data
  function drawInfoCharts() {
    const W = 384, fmt = (n: number) => n.toLocaleString("en-US");
    // the map: log density, white on black, the Sun ringed
    {
      const cv = document.getElementById("fig-map") as HTMLCanvasElement, g = cv.getContext("2d")!;
      const img = g.createImageData(MAP_N, MAP_N);
      // scaled to the 99.5th percentile, so the crowd near the Sun does not wash the rest out
      const nz = [...mapBins].filter((v) => v > 0).sort((a, b) => a - b);
      const lm = Math.log1p(nz[Math.floor(nz.length * 0.995)] ?? 1);
      for (let i = 0; i < mapBins.length; i++) {
        const v = mapBins[i] ? Math.round(255 * Math.min(1, Math.pow(Math.log1p(mapBins[i]) / lm, 2.2))) : 0;
        img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
      }
      g.putImageData(img, 0, 0);
      g.strokeStyle = "#fff"; g.lineWidth = 1.2; g.beginPath(); g.arc(MAP_N / 2, MAP_N / 2, 5, 0, Math.PI * 2); g.stroke();
      g.font = "11px Oxanium, sans-serif"; g.lineWidth = 3; g.strokeStyle = "#000"; g.fillStyle = "#ddd"; g.lineJoin = "round";
      const label = (t: string, x: number, y: number) => { g.strokeText(t, x, y); g.fillText(t, x, y); };
      label("Sun", MAP_N / 2 + 8, MAP_N / 2 - 7);
      g.textAlign = "right"; label("to the galactic centre \u2192", MAP_N - 8, MAP_N - 10); g.textAlign = "left";
      document.getElementById("fig-map-span")!.textContent = fmt(Math.round(2 * MAP_R * PC_IN_LY / 1000) * 1000);
    }
    const bars = (id: string, vals: number[], labels: (i: number) => string, fill: (i: number) => string, H = 150) => {
      const el = document.getElementById(id)!, n = vals.length, top = 8, bot = 22, bw = W / n;
      const max = Math.max(1, ...vals);
      let out = "";
      vals.forEach((v, i) => {
        const h = (H - top - bot) * v / max;
        out += `<rect x="${(i * bw + 1).toFixed(1)}" y="${(H - bot - h).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${h.toFixed(1)}" rx="1.5" fill="${fill(i)}"/>`;
        const l = labels(i); if (l) out += `<text x="${(i * bw + bw / 2).toFixed(1)}" y="${H - 7}" text-anchor="middle">${l}</text>`;
      });
      el.innerHTML = out;
    };
    // stars by distance, 1 to 50,000 light-years on a log axis: ticks at 10, 100, 1,000 and 10,000 at the bin edges
    bars("fig-dist", [...distBins], () => "", () => "#e8e8e8");
    {
      const el = document.getElementById("fig-dist")!, bw = W / DIST_N;
      for (let k = 1; k <= 4; k++) {
        const x = ((k - DIST_LO) / DIST_STEP * bw).toFixed(1);
        el.insertAdjacentHTML("beforeend", `<line x1="${x}" y1="128" x2="${x}" y2="132" stroke="#555"/><text x="${x}" y="143" text-anchor="middle">${fmt(10 ** k)} ly</text>`);
      }
    }
    // stars by distance error, white where the slider draws them now
    {
      const edges = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, Infinity], names = ["1%", "2%", "5%", "10%", "20%", "50%", "100%", "more"];
      const v = new Array(edges.length).fill(0);
      for (let q = 0; q < 256; q++) { const rel = Math.pow(10, q / 255 * 3.5 - 3); v[edges.findIndex((e) => rel <= e)] += qHist[q]; }
      const relCut = relFromSlider(sliderPos), all = sliderPos >= 100;
      bars("fig-err", v, (i) => (i < 7 ? "≤ " : "") + names[i], (i) => all || edges[i] <= relCut * 1.001 ? "#e8e8e8" : "#444");
    }
    // the layers, in their own colours
    {
      const c = structs?.counts(); const el = document.getElementById("fig-layers")!;
      if (c) {
        const rows: [Kind, string][] = [["const", "Constellations"], ["glob", "Globular clusters"], ["open", "Open clusters"], ["assoc", "Young associations"], ["cloud", "Star-forming clouds"],
          ["planet", "Stars with planets"], ["wd", "White dwarfs"], ["bh", "Black holes"], ["pn", "Planetary nebulae"]];
        const max = Math.max(...rows.map(([k]) => c[k])), x0 = 130, rh = 26;
        el.innerHTML = rows.map(([k, name], i) => {
          const y = 10 + i * rh, w = (W - x0 - 50) * c[k] / max;
          return `<text x="0" y="${y + 12}" style="fill:#ccc;font-size:12px">${name}</text>` +
            `<rect x="${x0}" y="${y + 2}" width="${w.toFixed(1)}" height="13" rx="2" fill="rgb(${KIND_COLOUR[k]})"/>` +
            `<text x="${(x0 + w + 6).toFixed(1)}" y="${y + 12}" style="fill:#ccc;font-size:12px">${c[k]}</text>`;
        }).join("");
      }
    }
    // the two missions on a time line
    {
      const x = (yr: number) => 10 + (yr - 1985) / (2030 - 1985) * (W - 20);
      let out = `<line x1="${x(1985)}" y1="86" x2="${x(2030)}" y2="86" stroke="#555"/>`;
      for (const yr of [1990, 2000, 2010, 2020]) out += `<line x1="${x(yr)}" y1="83" x2="${x(yr)}" y2="89" stroke="#555"/><text x="${x(yr)}" y="103" text-anchor="middle">${yr}</text>`;
      const span = (a: number, b: number, y: number, label: string, sub: string, anchor: "start" | "end") =>
        `<rect x="${x(a)}" y="${y}" width="${x(b) - x(a)}" height="10" rx="3" fill="#e8e8e8"/>` +
        `<text x="${anchor === "start" ? x(a) : x(b)}" y="${y - 18}" text-anchor="${anchor}" style="fill:#eee;font-size:12px">${label}</text>` +
        `<text x="${anchor === "start" ? x(a) : x(b)}" y="${y - 5}" text-anchor="${anchor}">${sub}</text>`;
      out += span(1989.6, 1993.6, 60, "Hipparcos, 1989 to 1993", "792 stars here", "start");
      out += span(2013.97, 2025.04, 60, "Gaia, 2013 to 2025", "16,711,976 stars here", "end");
      document.getElementById("fig-time")!.innerHTML = out;
    }
  }
  document.getElementById("infobtn")!.onclick = () => { if (!infoOpen()) toggleInfo(); else closePanels(); };
  (infoEl.querySelector(".x") as HTMLButtonElement).onclick = toggleInfo;

  function certaintyLabel() {
    if (look.slider === "steps") return "";
    if (sliderPos >= 100) return "Every star with a positive parallax";
    if (Math.abs(sliderPos - 90) < 0.25) return "Measured only: error up to 10%"; // owner's call 2026-12-19; the % since 1.1
    const pct = relFromSlider(sliderPos) * 100;
    return `Distance error up to ${pct < 2 ? pct.toFixed(1) : Math.round(pct)}%`;
  }
  // issue #28: certainty counts over the drawn run of the file only, when a slow computer draws fewer
  let prefixHist: { n: number; h: Uint32Array } | null = null;
  function drawnHist() {
    const n = budget.limit;
    if (n >= loaded) return qHist;
    if (prefixHist?.n !== n) { const h = new Uint32Array(256); for (let i = 0; i < n; i++) h[qArr[i]]++; prefixHist = { n, h }; }
    return prefixHist.h;
  }
  // #119 with the tiles: in all is every star of the layers shown, from the build's index (tiles.json and each tree's
  // index.bin), not only the tiles loaded. The index keeps no count by distance error, so the slider does not change it
  function layersShown() {
    const on = pool!.treesOn;
    return pool!.trees.reduce((n, t) => n + (on.includes(t.name) ? t.index.stars : 0), 0);
  }
  function drawnCount() {
    const mq = qFromRel(relFromSlider(sliderPos)), h = drawnHist();
    let n = 0; for (let q = 0; q <= mq; q++) n += h[q];
    return n;
  }
  function updateCertaintyCount() {
    const el = document.querySelector("#certainty .count");
    const lab = document.querySelector("#certainty .lab");
    if (lab) lab.textContent = certaintyLabel();
    if (el) el.textContent = `${(drawnCount() / 1e6).toFixed(2)} million stars`;
    const infoDrawn = document.getElementById("info-drawn");
    if (infoDrawn) infoDrawn.textContent = drawnCount().toLocaleString("en-US");
    const infoLimit = document.getElementById("info-limit");
    if (infoLimit) infoLimit.textContent = budget.limit >= N
      ? (N < IN_FILE ? `the brightest ${N.toLocaleString("en-US")}, all it can hold` : `all ${N.toLocaleString("en-US")}`)
      : `the brightest ${budget.limit.toLocaleString("en-US")}`;
    structs?.refreshInfo();
  }
  function buildCertainty() {
    const box = document.getElementById("certainty")!;
    box.innerHTML = "";
    // #99: with the tiles the slider is gone. Measured holds the stars the atlas vouches for, the toggle by the counts adds
    // Estimated, and nothing hides the less sure stars of either
    box.classList.toggle("hidden", !!pool);
    if (pool) { updateCertaintyCount(); return; }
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
      // 1.1: what the slider keeps and how many, the slider, then its two ends
      const e0 = document.createElement("span"); e0.className = "end"; e0.textContent = "Surest distances";
      const e1 = document.createElement("span"); e1.className = "end"; e1.textContent = "Every star";
      box.append(lab, c, inp, e0, e1);
      // #42: a device that holds only the brightest part of the file says so on the landing page and when a search
      // finds a star past it; the menu keeps no note (owner, 2026-12-20: no small print)
    }
    document.getElementById("colourbtn")!.classList.toggle("on", certaintyColour);
    updateCertaintyCount();
  }
  function toggleAllMarkers() {
    const anyOn = Object.values(markersOn).some((v) => v);
    for (const k of Object.keys(markersOn) as MarkerKey[]) markersOn[k] = !anyOn && k !== "constellations"; // retired: Orion and Big Dipper
    buildMarkers();
  }
  // 1.1 (#38): one Show list in the menu for the markers and the structure kinds; each carries a dot in the colour it
  // is drawn in (markers are white). The everyday layers first, the rest under More.
  type Layer = [kind: "m", key: MarkerKey, name: string] | [kind: "s", key: Kind, name: string];
  const SHOW_MAIN: Layer[] = [["s", "const", "Constellations"], ["m", "labels", "Star names"], ["m", "rings", "Distance rings"],
    ["s", "arms", "Spiral arms"], ["s", "bubble", "Local Bubble"], ["m", "centre", "Galactic centre"], ["m", "sun", "Sun"]];
  const SHOW_MORE: Layer[] = [["s", "glob", "Globular clusters"], ["s", "open", "Open clusters"], ["s", "assoc", "Young associations"],
    ["s", "cloud", "Star-forming clouds"], ["s", "wave", "Radcliffe Wave"], ["s", "planet", "Stars with planets"],
    ["s", "wd", "White dwarfs"], ["s", "bh", "Black holes"], ["s", "pn", "Planetary nebulae"], ["m", "grid", "Longitude lines"]];
  function buildMarkers() {
    for (const [id, list] of [["show", SHOW_MAIN], ["showmore", SHOW_MORE]] as const) {
      const box = document.getElementById(id)!;
      box.innerHTML = "";
      for (const [kind, key, name] of list) {
        const l = document.createElement("label");
        const cb = document.createElement("input"); cb.type = "checkbox";
        cb.checked = kind === "m" ? markersOn[key as MarkerKey] : !!structs?.layerOn(key as Kind);
        cb.onchange = () => { if (kind === "m") markersOn[key as MarkerKey] = cb.checked; else structs?.setLayer(key as Kind, cb.checked); };
        const dot = document.createElement("span"); dot.className = "dot" + (kind === "s" ? " k" : "");
        dot.style.background = kind === "s" ? `rgb(${KIND_COLOUR[key as Kind]})` : "#fff";
        l.append(cb, dot, name);
        box.append(l);
      }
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
  // ---------- speed: a slider, and a toggle for the distance-based behaviour ----------
  function moveSpeed() {
    // parsecs a second: a multiplier on the distance-based speed, or a fixed speed
    if (!speedScaled) return absSpeed;
    // 1.2 (#58): no floor at 2 pc any more. Near the Sun the speed follows the nearest body (the Sun, a planet's
    // surface, a probe), so one wheel notch or a second of W is the same share of the way from 1 AU to 1 kpc
    let near = nearestBody();
    if (selected && Number.isFinite(selected.pos[0])) { const ds = len3(sub3(cam.pos, selected.pos)); if (ds < 2) near = Math.min(near, Math.max(ds, 1e-8)); }
    if (bh) near = Math.min(near, bh.nearest());
    return cam.speed * near * 0.25;
  }
  function nearestBody() { return solar ? solar.nearest(cam.pos) : len3(cam.pos); }
  function speedText() {
    if (speedScaled) return `× ${sig(cam.speed, 2)}`;
    const pc = absSpeed, au = pc / 4.8481e-6;
    return au < 1000 ? `${sig(au, 2)} AU/s` : `${sig(pc * PC_IN_LY, 2)} ly/s`;
  }
  let speedInput: HTMLInputElement | null = null, speedLabel: HTMLSpanElement | null = null, speedToggle: HTMLButtonElement | null = null;
  function syncSpeed() {
    if (!speedInput) return;
    const v = speedScaled ? Math.log10(cam.speed) : Math.log10(absSpeed);
    speedInput.min = String(speedScaled ? -3 : Math.log10(SPEED_MIN)); speedInput.max = String(speedScaled ? 1 : Math.log10(SPEED_MAX));   // scaled: 0.001x to 10x
    if (document.activeElement !== speedInput) speedInput.value = String(v);
    speedLabel!.textContent = speedText();
    speedToggle!.classList.toggle("on", speedScaled);
  }
  function buildSpeed() {
    const el = document.getElementById("speed")!;
    el.innerHTML = "";
    const lab = document.createElement("span"); lab.textContent = "Speed";
    const inp = document.createElement("input"); inp.type = "range"; inp.step = "0.01";
    inp.oninput = () => { const x = Math.pow(10, Number(inp.value)); if (speedScaled) cam.speed = x; else absSpeed = x; syncSpeed(); };
    const val = document.createElement("span"); val.className = "val";
    const tog = document.createElement("button"); tog.textContent = "Scale with distance";
    tog.dataset.tip = "On: speed grows with distance from the Sun, and shrinks near the selected star. Off: the slider sets a fixed speed.";
    tog.onclick = () => { speedScaled = !speedScaled; syncSpeed(); };
    el.append(lab, inp, val, tog);
    speedInput = inp; speedLabel = val; speedToggle = tog;
    syncSpeed();
  }
  function buildExposure() {
    const el = document.getElementById("exposure")!;
    expInput = null; expAuto = null;
    if (look.exposureMode === "camera+slider") {
      el.classList.remove("hidden");
      el.innerHTML = "";
      const lab = document.createElement("span"); lab.textContent = "Exposure";
      const inp = document.createElement("input"); inp.type = "range"; inp.min = "2"; inp.max = String(EXP_TOP); inp.step = "0.01";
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
      el.innerHTML = `Distance error<div class="bar"></div><div class="ends"><span>0.1%</span><span>10%</span><span>300%</span></div>`;
      return;
    }
    if (look.key !== "C") { el.classList.add("hidden"); return; }
    el.classList.remove("hidden");
    el.innerHTML = `Colour: how sure the distance is<div class="bar" style="background:linear-gradient(90deg,#3fcf6f,#e3d94a 57%,#ff4a3a)"></div>` +
      `<div style="display:flex;justify-content:space-between;width:180px"><span>0.1%</span><span>10%</span><span>300%</span></div>`;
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

  // ---------- markers (drawn on the overlay canvas, projected on the CPU; issue #43) ----------
  const overlay = createOverlay(document.getElementById("overlay") as HTMLCanvasElement);
  structs = createStructures({
    camPos: () => cam.pos, fov: () => cam.fov, width: () => canvas.clientWidth, height: () => canvas.clientHeight,
    maxQ: () => qFromRel(relFromSlider(sliderPos)), loaded: () => Math.min(loaded, budget.limit), starCount: () => IN_FILE, forward,
    flyToHole, jump: (t, at) => { const c = cardLook; cardLook = { ...c, jump: "fly" }; jumpTo(t, at); cardLook = c; }, frameSky, canvas, holeDrawn: (name) => bh?.drawn(name) ?? "", holeWide: (name) => bh?.width(name) ?? "", holeMark: (name) => bh?.mark(name) ?? 1, holeReach: (name) => bh?.reach(name) ?? 0, tag: document.getElementById("tag")!, nudge: (t) => nudgeIntoView(t),
    onLayers: () => buildMarkers(),
    over: (x, y) => solar?.over(x, y) ?? false, blocks: (b) => solar?.blocks(b) ?? false,
  });
  bh = createBlackHoles({
    device, format, cam, basis, width: () => canvas.clientWidth, height: () => canvas.clientHeight,
    starAt: (row) => pool ? pool.locate(row) : row < loaded ? [starBuf, row * 16] : null, pool,
    splat: splatPipeT ?? splatPipe, tone: tonePipe, sprite: spritePipe, stars: starBuf, colours: colourBuf, hues: hueBuf, timed: hasTs, map: () => maps ?? null,
    // a face is a square 90 degree view: its focal length is half its side
    lightMap: lightMap ? (enc, to) => lightMap.encode(enc, { frame: to.frame, light: to.light, w: to.N, h: to.N, fpx: to.N / 2 }, true, mapNeutral) : null,
  });
  star = createStar({
    device, format, timed: hasTs, sprites: spriteBuf, camPos: () => cam.pos, basis, fov: () => cam.fov, selected: () => selected?.row ?? -1,
    look: async (row) => {
      await pubReady;
      const r: Rec = row === SUN_ROW ? SUN_REC : selected?.row === row && selected.rec ? selected.rec : await (await fetch(`/api/card?row=${row}${ROWS}`)).json();
      if (r.error) throw new Error(r.error);
      const s = drawnSize(r, T_of, r.sun ? 0 : facts(r).rel);
      // what the splat pass makes of its brightness and colour. A known size keeps the hand-over it was tuned with
      const plain = Math.sqrt(lumOf(r.abs_mag_v ?? 5)) * (5772 / T_of(r.colour_index ?? 0.8)) ** 2;
      return { pos: r.sun ? [0, 0, 0] : [r.x, r.y, r.z], R: s.R, T: s.T, seen: s.known ? 1 : s.R / plain };
    },
  });
  solar = createSolar({
    star: () => star!.disc(),
    device, format, camPos: () => cam.pos, basis, fov: () => cam.fov, width: () => canvas.clientWidth, height: () => canvas.clientHeight,
    pixels: () => [W, H],
    fly: (t, at) => { const c = cardLook; cardLook = { ...c, jump: "fly" }; jumpTo(t, at); cardLook = c; },
    face: (t) => { faceTo(t); nudgeIntoView(t); }, nudge: (t) => nudgeIntoView(t), tag: document.getElementById("tag")!,
    onPick: () => { structs?.escape(); hideUnplaced(); closeCard(); tagSide = "R"; },
  });
  function project(p: V3, m: Float64Array): [number, number] | null {
    const x = p[0] - cam.pos[0], y = p[1] - cam.pos[1], z = p[2] - cam.pos[2];
    const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
    const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
    const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (cw <= 1e-14) return null;   // behind the camera. The floor is below a kilometre: beside a planet everything is that near
    return [(cx / cw * 0.5 + 0.5) * canvas.clientWidth, (0.5 - cy / cw * 0.5) * canvas.clientHeight];
  }
  function polyline(pts: V3[], m: Float64Array) {
    return clippedPath(pts.map((p) => project(p, m)), canvas.clientWidth, canvas.clientHeight);
  }
  const circle = (c: V3, r: number, n = 128): V3[] => Array.from({ length: n + 1 }, (_, i) => {
    const a = i / n * 2 * Math.PI; return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a), c[2]] as V3;
  });
  // ?debug, beside a black hole: how sharply it is traced and whether the GPU has a clock to set that by (without one
  // the time between frames stands in), how long its trace takes, how often the six pictures of the sky round it are
  // taken, and what working out the table's line for the camera's distance costs
  const holeReadout = () => {
    const n = bh?.near(); if (!n) return "";
    const s = bh!.stats();
    return `, ${n.hole.name}: traced at ${s.scale.toFixed(2)} (${s.clock ? `GPU clock, ${s.ms.toFixed(1)} ms` : `no GPU clock, ${s.pace.toFixed(1)} ms a frame`}), ${s.pictures.toFixed(0)} sky pictures/s, light paths ${s.line.toFixed(2)} ms`;
  };
  const ovlMs = { build: 0, paint: 0, ops: 0 };
  (window as any).mwOverlay = ovlMs;
  const overlayEl = document.getElementById("overlay") as HTMLCanvasElement;
  let veiled = 0;
  function drawMarkers() {
    // #76: near a black hole the stars are not where their names and lines would point, so the markers fade out
    const veil = bh!.veil();
    if (veil !== veiled) { overlayEl.style.opacity = String(1 - veil); veiled = veil; if (veil >= 1) { overlay.draw([]); structs!.letGo(); } }
    if (veil >= 1) return;
    const m = viewProj(cam.pos, canvas.clientWidth / canvas.clientHeight);
    const C = look.key === "C";
    const stroke = C ? "rgba(150,180,255,0.35)" : "rgba(200,210,230,0.22)";
    const text = C ? "rgba(190,205,240,0.85)" : "rgba(210,215,225,0.6)";
    const out: Op[] = [];
    // ticket #30: marker labels are placed with the structures' labels, so no two overlap; prio ranks them
    const mlabels: MarkerLabel[] = [];
    const label = (p: V3, s: string, dx = 8, dy = -6, prio = 150) => {
      const q = project(p, m); if (!q) return;
      mlabels.push({ text: s, x: q[0] + dx, y: q[1] + dy, prio, fill: text, size: 12 });
    };
    const centre: V3 = [R0, 0, -ZSUN];
    if (markersOn.rings) {
      const radii = C ? [1000, 2000, 5000, 10000] : [1000, 5000, 10000];
      for (const r of radii) {
        out.push({ t: "path", d: polyline(circle([0, 0, 0], r), m), stroke, dash: C ? undefined : [3, 5] });
        const ly = Math.round(r * PC_IN_LY / 1000) * 1000;
        label([0, -r, 0], `${ly.toLocaleString("en")} ly`, 4, 14, 140);
      }
    }
    if (markersOn.grid) {
      for (let l = 0; l < 360; l += 30) {
        const a = l * Math.PI / 180;
        out.push({ t: "path", d: polyline(Array.from({ length: 41 }, (_, i) => [Math.cos(a) * i * 250, Math.sin(a) * i * 250, 0] as V3), m), stroke, width: 0.7 });
        label([Math.cos(a) * 10300, Math.sin(a) * 10300, 0], `l ${l}°`, 0, 0, 130);
      }
    }
    if (markersOn.centre) {
      const q = project(centre, m);
      if (q) out.push({ t: "path", d: `M${q[0] - 9} ${q[1]}h18M${q[0]} ${q[1] - 9}v18`, stroke: C ? "rgba(255,190,120,0.8)" : "rgba(255,200,150,0.55)" });
      label(centre, "Galactic centre", 10, -8, 390);
    }
    if (markersOn.sun) {
      const q = project([0, 0, 0], m);
      if (q && len3(cam.pos) > 0.05) {
        out.push({ t: "circle", x: q[0], y: q[1], r: 6, stroke: "rgba(255,220,140,0.8)" });
        if (C) out.push({ t: "circle", x: q[0], y: q[1], r: 1.5, fill: "rgba(255,220,140,0.9)" });
        label([0, 0, 0], "Sun", 9, -8, 395);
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
        out.push({ t: "line", x1: A[0] + dx * g, y1: A[1] + dy * g, x2: B[0] - dx * g, y2: B[1] - dy * g, stroke: C ? "rgba(150,180,255,0.45)" : "rgba(160,180,220,0.3)" });
      }
    }
    if (markersOn.labels) Object.entries(meta.named).forEach(([name, s], i) => label(s.pos, name, 8, -6, 250 - i * 0.01));   // brightest first
    const tS = performance.now();
    out.push(...solar!.ops((p) => project(p, m), (pts) => polyline(pts, m), mlabels));   // before the structures: they place every label
    out.push(...structs!.draw((p) => project(p, m), mlabels));
    ovlMs.build = ovlMs.build * 0.95 + (performance.now() - tS) * 0.05;
    // ticket #10: the selected star, always marked, whatever the markers say
    if (selected && selected.row >= 0 && Number.isFinite(selected.pos[0])) {
      const q = project(selected.pos, m);
      if (q) {
        // a resolved disc pushes the ring and the tag out past its edge
        const Rpc = selected.rec ? radiusPc(selected.rec) : NaN;
        const sn = Math.min(Rpc / Math.max(len3(sub3(selected.pos, cam.pos)), 1e-30), 0.999);
        const disc = Number.isFinite(sn) ? sn / Math.sqrt(1 - sn * sn) / Math.tan(cam.fov / 2) * canvas.clientHeight / 2 : 0;
        const ring = Math.max(13, disc + 10);
        if (disc < 40) out.push({ t: "circle", x: q[0], y: q[1], r: ring, stroke: "rgba(255,255,255,0.7)", width: 1.2 });   // a star this large needs no ring
        if (!tagEl.classList.contains("hidden")) placeTag(q, ring);
      }
    }
    { const a = solar!.at(); if (a && !tagEl.classList.contains("hidden")) placeTag([a.x, a.y], a.r); }   // a picked planet's card, the same way
    const tP = performance.now();
    overlay.draw(out, solar!.holes());
    ovlMs.paint = ovlMs.paint * 0.95 + (performance.now() - tP) * 0.05; ovlMs.ops = out.length;
  }

  // the tag never covers its star: beside it, right or left, else below or above, whichever fits on screen whole.
  // Clamping a tag that did not fit pushed it over the star, on a phone after every fly-to (owner, 2026-12-20).
  // The side it took last stays while it still fits, so the tag does not hop about as the view turns.
  let tagSide = "R";
  // dragged by its handle, the card stays where it was dropped while the same thing is picked
  let tagHeld: { name: string; x: number; y: number } | null = null;
  const tagName = () => tagEl.querySelector(".t1")?.textContent ?? "";
  function tagMoved(): boolean {
    if (!tagHeld || tagHeld.name !== tagName()) { tagHeld = null; return false; }
    const x = Math.max(4, Math.min(tagHeld.x, canvas.clientWidth - tagEl.offsetWidth - 4)), y = Math.max(4, Math.min(tagHeld.y, canvas.clientHeight - tagEl.offsetHeight - 110));   // clear of the dock
    tagEl.style.left = `${x}px`; tagEl.style.top = `${y}px`;
    return true;
  }
  // a picked black hole's small card: beside its bent light and its disc where there is room, else in the corner its
  // panel opens in. Every frame, since up close the overlay is not drawn
  function placeHoleTag() {
    const h = tagEl.classList.contains("hidden") ? null : structs!.held(), q = h && screenAt(h.c);
    if (!h || !q) return;
    const s = bh!.shape(h.name);
    if (placeTag(q, s.wide, s.tall) || tagMoved()) return;
    tagEl.style.left = `${canvas.clientWidth - tagEl.offsetWidth - 14}px`; tagEl.style.top = canvas.clientWidth > 700 ? "14px" : "56px";
  }
  // above, below: how far the thing itself reaches up and down, where that is less than to the sides (a black hole's disc)
  function placeTag(q: [number, number], ring: number, tall = ring): boolean {
    if (tagMoved()) return true;
    const tw = tagEl.offsetWidth, th = tagEl.offsetHeight, W0 = canvas.clientWidth, H0 = canvas.clientHeight;
    const gap = ring + 9, x0 = 12, x1 = W0 - tw - 12, y0 = 56, y1 = H0 - th - 110;
    const at: Record<string, [number, number]> = {
      R: [q[0] + gap, q[1] - 18], L: [q[0] - gap - tw, q[1] - 18],
      B: [q[0] - tw / 2, q[1] + tall + 9], T: [q[0] - tw / 2, q[1] - tall - 9 - th],
    };
    const clampX = (x: number) => Math.max(x0, Math.min(x, x1)), clampY = (y: number) => Math.max(y0, Math.min(y, y1));
    const fits = (k: string) => at[k][0] >= x0 && at[k][0] <= x1 && at[k][1] >= y0 && at[k][1] <= y1;
    // beside the star the tag may slide up or down to stay on screen, and above or below it may slide sideways
    const slides = (k: string) => (k === "R" || k === "L") ? at[k][0] >= x0 && at[k][0] <= x1 : at[k][1] >= y0 && at[k][1] <= y1;
    const order = [tagSide, "R", "L", "B", "T"];
    let side = order.find(fits) ?? order.find(slides);
    const clearOf = !!side;
    if (!side) {
      // nothing fits (a disc filling the screen): the spot on screen farthest from the star
      const clear = (k: string) => { const cx = clampX(at[k][0]), cy = clampY(at[k][1]);
        return Math.hypot(Math.max(cx - q[0], 0, q[0] - cx - tw), Math.max(cy - q[1], 0, q[1] - cy - th)); };
      side = ["R", "L", "B", "T"].reduce((a, k) => clear(k) > clear(a) ? k : a);
    }
    tagSide = side;
    tagEl.style.left = `${clampX(at[side][0])}px`; tagEl.style.top = `${clampY(at[side][1])}px`;
    return clearOf;
  }

  // ---------- frame ----------
  const fdata = new ArrayBuffer(224);
  const ff = new Float32Array(fdata), fu = new Uint32Array(fdata);
  let lastT = performance.now(), frameN = 0, gpuMs = 0, intervals: number[] = [];
  // for headless checks (#100): the GPU time of recent frames, and the light the star pass added up in one frame
  let mapNeutral = false;   // #100: the maps' light is drawn without colour (lightmap.ts)
  let mapsOn = params.get("maps") !== "0";   // ?maps=0: the stars alone, to compare
  const gpuTimes: number[] = [], mapTimes: number[] = [];
  // for the checks: each frame's CPU parts (frame number, start, the frame's ms; before the writes, the pool's update
  // among it; the writes; the encoding and submit), and each timed frame's GPU ms by frame number (frame number, first to
  // last timestamp, kept picture, maps, the stars' pass, the tone pass)
  const cpuParts: number[][] = [], gpuLog: number[][] = [];
  let lastSubmit = 0, submitted = 0;   // the frames' submits, for the netlog's heartbeat
  let gpuSeen = 0;   // frames timed since the page opened   // mapTimes: the maps' pass of those frames (lightmap.ts)
  let sumAsked: ((s: { light: number[]; lit: number; drawn: number }) => void) | null = null;
  function sumLight(enc: GPUCommandEncoder) {
    const done = sumAsked!, size = lightBuf!.size, read = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const drawn = pool ? pool.drawn : Math.min(loaded, budget.limit);
    sumAsked = null;
    enc.copyBufferToBuffer(lightBuf!, 0, read, 0, size);
    return () => read.mapAsync(GPUMapMode.READ).then(() => {
      const v = new Uint32Array(read.getMappedRange()), light = [0, 0, 0];
      let lit = 0;
      for (let k = 0; k + 2 < v.length; k += 3) { light[0] += v[k]; light[1] += v[k + 1]; light[2] += v[k + 2]; if (v[k] || v[k + 1] || v[k + 2]) lit++; }
      read.unmap(); read.destroy();
      done({ light: light.map((x) => x / SCALE), lit, drawn });
    });
  }
  // #100: where the camera is going, for the cut the pages are fetched for: a flight's end, the end of a move to a
  // view, a selected star (a flight to it may follow), or where flying by hand takes it in 1.5 s
  let lastPos: V3 = [...cam.pos], vel: V3 = [0, 0, 0];
  function aheadOf(dt: number): V3 | null {
    const v = mul3(sub3(cam.pos, lastPos), 1 / Math.max(dt, 1e-3));
    vel = add3(mul3(vel, 0.8), mul3(v, 0.2)); lastPos = [...cam.pos];
    if (flight?.move) return flight.toPos;
    if (anim) return anim.to;
    if (len3(vel) * 1.5 > 0.5) return add3(cam.pos, mul3(vel, 1.5));
    return selected && selected.row !== SUN_ROW && Number.isFinite(selected.pos[0]) ? selected.pos : null;
  }
  // #100: the picture check. The light buffer read back: its sum, and the mean shown value (0 to 255, as the tone pass
  // shows it) of each 16-pixel block and of each 4-pixel block
  let pictureAsked: ((p: unknown) => void) | null = null;
  let pictureCrops: number[][] = [], pictureOnly = false;   // [x, y, size]: those squares of the picture as shown, RGB, for the eye; only them
  function picture(enc: GPUCommandEncoder) {
    const done = pictureAsked!, size = lightBuf!.size, read = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const w = W, h = H, tone = look.tone, bg = look.background, drawn = pool ? pool.drawn : Math.min(loaded, budget.limit);
    pictureAsked = null;
    enc.copyBufferToBuffer(lightBuf!, 0, read, 0, size);
    return () => read.mapAsync(GPUMapMode.READ).then(() => {
      const v = new Uint32Array(read.getMappedRange());
      const bw = Math.floor(w / 16), bh = Math.floor(h / 16), blocks = new Float64Array(bw * bh), fine = new Float32Array(bw * 4 * bh * 4);
      const srgb = (c: number) => c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
      let light = 0;
      const o = [0, 0, 0];
      for (let y = 0; y < (pictureOnly ? 0 : bh * 16); y++) for (let x = 0; x < bw * 16; x++) {
        const k = (y * w + x) * 3, c = [v[k] / SCALE, v[k + 1] / SCALE, v[k + 2] / SCALE];
        light += c[0] + c[1] + c[2];
        const L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        o[0] = o[1] = o[2] = 0;
        if (tone === 0) { if (L > 0) for (let j = 0; j < 3; j++) o[j] = c[j] / (1 + L); }
        else if (tone === 1) for (let j = 0; j < 3; j++) { const e = c[j] * 1.4; o[j] = Math.pow(Math.max(0, (e * (2.51 * e + 0.03)) / (e * (2.43 * e + 0.59) + 0.14)), 0.85); }
        else if (L > 0) { const Ld = Math.min(Math.log2(1 + 25 * L) / Math.log2(26), 1.4); for (let j = 0; j < 3; j++) o[j] = c[j] * Ld / L; }
        const m = Math.max(o[0], o[1], o[2]);
        let sum = 0;
        for (let j = 0; j < 3; j++) {
          let q = m > 1 ? o[j] / m + (1 - o[j] / m) * Math.min(1, Math.max(0, (m - 1) * 0.5)) : o[j];
          q = Math.min(1, Math.max(0, q + bg[j] * (1 - Math.min(L * 4, 1))));
          sum += 255 * srgb(q);
        }
        blocks[(y >> 4) * bw + (x >> 4)] += sum / 3 / 256;
        fine[(y >> 2) * bw * 4 + (x >> 2)] += sum / 3 / 16;
      }
      const crops = pictureCrops.map(([cx, cy, cs]) => {
        const rgb = new Array(cs * cs * 3).fill(0);
        for (let y = 0; y < cs; y++) for (let x = 0; x < cs; x++) {
          const k = ((cy + y) * w + cx + x) * 3, c = [v[k] / SCALE, v[k + 1] / SCALE, v[k + 2] / SCALE];
          const L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
          for (let j = 0; j < 3; j++) {
            let o = 0;
            if (tone === 0) o = L > 0 ? c[j] / (1 + L) : 0;
            else if (tone === 1) { const e = c[j] * 1.4; o = Math.pow(Math.max(0, (e * (2.51 * e + 0.03)) / (e * (2.43 * e + 0.59) + 0.14)), 0.85); }
            else if (L > 0) o = c[j] * Math.min(Math.log2(1 + 25 * L) / Math.log2(26), 1.4) / L;
            rgb[(y * cs + x) * 3 + j] = Math.round(255 * srgb(Math.min(1, Math.max(0, o + bg[j] * (1 - Math.min(L * 4, 1))))));
          }
        }
        return rgb;
      });
      const out = { light, blocks: Array.from(blocks), fine: Array.from(fine), bw, bh, drawn, mapCells: pool?.mapCells ?? 0, path: pool?.path ?? null, crops };
      read.unmap(); read.destroy();
      done(out);
    });
  }
  const t0 = performance.now();
  const perf = document.getElementById("perf")!, where = document.getElementById("where")!;
  const speedo = createSpeed(where);   // #60
  // #119: the stars in view, from the splat pass, read back four times a second without waiting on the GPU
  // The atlas switch under the counts (the owner, 2026-12-23): Light, Measured, Full (tiles.ts, ATLAS). The first visit
  // opens on Light, so a phone on mobile data never streams by accident; later ones on the position last picked. Measured to Full stays
  // in this page, the Estimated tree's pages coming in beside the Measured ones'. Every other change is a new page: Light
  // draws stars.bin with none of the streaming engine, and going down from Full frees what the Estimated pages took,
  // which a pool keeps (its slabs only grow). The camera, the star picked and its open sheet go along in the address
  let atlasNow: Atlas = !pool ? "light" : pool.treesOn.includes("e") ? "full" : "measured";
  const hasE = !!pool?.trees.some((t) => t.name === "e");
  // the counts: the build's when streaming; in Light, which reads no tiles, 1.4's (layers-1.4/all)
  const measuredStars = tileBuild ? tileBuild.trees[0].index.stars : 111_684_560;
  const fullStars = tileBuild && hasE ? tileBuild.trees.reduce((n, t) => n + t.index.stars, 0) : 111_684_560 + 983_524_718;
  const lightMB = Math.round(N * 16 / 2 ** 20);   // as the landing page says it
  const counter = createCount(pool ? TILES_TIP : undefined, {
    at: () => atlasNow,
    tips: {
      light: `Light: today's ${(meta.count / 1e6).toFixed(1)} million stars, each placed by its own parallax. ${lightMB} MB, read once.`,
      measured: `Measured: ${(measuredStars / 1e6).toFixed(1)} million stars placed by their own parallax, streamed as you fly. ${DATA.measured}`,
      full: `Full: ${(fullStars / 1e9).toFixed(1)} billion stars, the Measured ones and the Estimated ones, whose parallax alone is too unsure and whose distance is Bailer-Jones et al. 2021's estimate. ${DATA.full}`,
    },
    notes: { measured: `Measured ${NOTE.measured}`, full: `Full ${NOTE.full}` },
    pick: pickAtlas,
  }, farOn ? [
    { name: "Hide faint stars behind the centre", tip: "Estimated stars more than 10 kpc away behind the bulge (within 20° of the centre in longitude, 15° in latitude) whose parallax error is over 100 %: placed by the model alone, not drawn.",
      on: () => looks.hide, set: (v) => { looks.hide = v; } },
    { name: "Dim model-placed stars", tip: "Estimated stars whose parallax error is over 100 %, placed by the model alone, at 0.35 of their light.",
      on: () => looks.dim, set: (v) => { looks.dim = v; } },
  ] : []);
  function pickAtlas(a: Atlas) {
    if (a === atlasNow) return;
    keepAtlas(a);   // the next visit opens on it
    if (pool && atlasNow === "measured" && a === "full" && hasE) {
      pool.setTree("e", true); atlasNow = "full"; updateCertaintyCount();
      const q = new URLSearchParams(location.search); q.delete("stars"); q.delete("trees"); q.set("atlas", "full");
      history.replaceState(null, "", "?" + q.toString().replace(/=(&|$)/g, "$1"));
      return;
    }
    location.replace(addressFor(a));
  }
  /** The address of this view in another position: the camera, the star picked (by its row in stars.bin, or with the
   *  tiles to the tiles its row in tile order, the same in Measured and Full) and whether its sheet is open. */
  function addressFor(a: Atlas) {
    const p = new URLSearchParams(location.search);
    for (const k of ["stars", "trees", "atlas", "cam", "star", "trow", "sheet"]) p.delete(k);
    if (a !== "light") p.set("atlas", a);
    p.set("enter", "");
    p.set("cam", [...cam.pos, cam.yaw, cam.pitch, cam.fov].map(String).join(","));
    if (selected) {
      const fileRow = (selected.rec as { file_row?: number } | null)?.file_row;
      if (selected.row === SUN_ROW) p.set("star", "sun");
      else if (!pool) p.set("star", String(selected.row));
      else if (a !== "light" && pool.treeOf(selected.row) === "v") p.set("trow", String(selected.row));
      else if (fileRow != null) p.set("star", String(fileRow));   // a star new in 1.4 has none: Light does not have it
      if (more && (p.has("star") || p.has("trow"))) p.set("sheet", "");
    }
    return location.pathname + "?" + p.toString().replace(/=(&|$)/g, "$1");
  }
  /** At the start: the camera, star and sheet a change of position carried over (addressFor); then the address keeps
   *  the position alone. */
  async function restoreFromAddress() {
    const p = new URLSearchParams(location.search);
    const c = p.get("cam")?.split(",").map(Number), star = p.get("star"), trow = p.get("trow"), sheet = p.has("sheet");
    if (!c && !star && !trow) return;
    for (const k of ["cam", "star", "trow", "sheet", "enter"]) p.delete(k);
    const q = p.toString().replace(/=(&|$)/g, "$1");
    history.replaceState(null, "", q ? "?" + q : location.pathname);
    const place = () => { if (c?.length === 6 && c.every(Number.isFinite)) { anim = null; flight = null; cam.pos = [c[0], c[1], c[2]]; cam.yaw = c[3]; cam.pitch = c[4]; cam.fov = c[5]; } };
    place();
    if (star === "sun") { if (sheet) { more = true; renderCard(); } return; }
    let row: number | null = null;
    if (trow && pool) row = Number(trow);
    else if (star && !pool) row = Number(star);
    else if (star && pool) row = await fetch(`/api/card?row=${encodeURIComponent(star)}`).then((r) => r.json()).then((r) => r.tile_row ?? null).catch(() => null);
    if (row === null || !Number.isInteger(row)) { closeCard(); return; }
    await openRow(row);
    place();   // openRow turns to the star: the view stays as it was
    if (sheet && selected?.row === row) { more = true; renderCard(); }
  }
  const countRead = device.createBuffer({ size: 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  let countBusy = false, countAt = 0;
  let wasNear: ReturnType<NonNullable<typeof bh>["near"]> = null;

  function frame(now: number) {
    const c0 = performance.now(), fid = frameN;
    resize();
    const dt = Math.min(0.1, (now - lastT) / 1000);
    intervals.push(now - lastT); if (intervals.length > 60) intervals.shift();
    lastT = now;
    stepAnim(now);
    stepFlight(now);
    stepWheel(dt);
    // flight: speed grows with distance from the Sun so the cloud is crossable
    const { f, r, u } = basis();
    let v = (keys.has("shift") ? 6 : 1) * moveSpeed() * dt;
    const mv: V3 = [0, 0, 0];
    const addv = (d: V3, s: number) => { mv[0] += d[0] * s; mv[1] += d[1] * s; mv[2] += d[2] * s; };
    if (keys.has("w")) addv(f, v); if (keys.has("s")) addv(f, -v);
    if (keys.has("d")) addv(r, v); if (keys.has("a")) addv(r, -v);
    if (keys.has("e") || keys.has("r")) addv(u, v); if (keys.has("q") || keys.has("f")) addv(u, -v);
    if (mv.some((x) => x)) {
      anim = null;
      // up close to what is selected, the keys go round it: W and S nearer and farther, A, D, Q and E about it, at the
      // same speed. Flying straight past it, it slid off the screen (owner, 2026-12-21)
      const P = pivotNow();
      if (P && P.body && P.d < P.least * 2000 && !flight) {
        const ahead = dot3(mv, f) / P.d, side = dot3(mv, r) / P.d, up = dot3(mv, u) / P.d;
        if (side || up) orbit(P.at, side, up);
        if (ahead) nearer(P, ahead);
      } else moveCam(mv);
    }
    // never farther than 200,000 light-years from the Sun (owner, 2026-12-20). Every way of moving (wheel, pinch, keys,
    // a drag round a star, a flight, a view) ends here before the frame is drawn, so the camera stops at the limit:
    // a step outward there comes back to the same place, and a step along it slides round the Sun
    { const d = len3(cam.pos); if (d > MAX_FROM_SUN) cam.pos = mul3(cam.pos, MAX_FROM_SUN / d); }
    bh!.sync();
    // #60: every way of moving has moved the camera by here. Near a black hole the steps are measured from the hole
    { const n = bh!.near(); if (n && wasNear?.hole === n.hole) { speedo.tick(wasNear.rel, 0); speedo.tick(n.rel, dt); } else speedo.tick(cam.pos, dt); wasNear = n; }

    const high: V3 = [f32(cam.pos[0]), f32(cam.pos[1]), f32(cam.pos[2])];
    const m = viewProj(high, W / H);
    ff.set(Array.from(m), 0);
    ff[16] = high[0]; ff[17] = high[1]; ff[18] = high[2];
    if (look.exposureMode === "camera") exposure = cameraExposure();
    if (look.exposureMode === "control") exposure = controlExposure;
    if (look.exposureMode === "camera+slider") { exposure = overrideExposure ?? cameraExposureD() * bh!.lift(); syncExposureSlider(); }
    ff[19] = (params.get('exp') ? Number(params.get('exp')) : exposure) * Math.pow(2, look.ev);
    ff[20] = W; ff[21] = H;
    // issue #28: the drawn run of the file, a selected star past it (so search can still fly to one), and the Sun.
    // #100: with the tiles, what is drawn is what is in the page lists: the cut for the budget from where the camera
    // is, its pages fetched as it wants them (tiles.ts)
    const shown = pool ? pool.drawn : Math.min(loaded, budget.limit);
    let rest: Rest | null = null;
    const extra = selected && selected.row >= shown && selected.row < loaded ? selected.row : 0xffffffff;
    const certainty = look.key === "D" ? (certaintyColour ? 2 : 3) : look.certainty;
    if (pool) {
      budget.frame(now, intervals[intervals.length - 1], shown, !pool.opened);
      rest = { pos: [...cam.pos], r: [...r], u: [...u], f: [...f], tanY: Math.tan(cam.fov / 2), W, H, exposure: ff[19], dt, limit: Math.min(budget.limit, starCap), budgetMs: budget.budget,
        sig: `${look.key} ${certainty} ${certaintyColour} ${maps!.state.on} ${maps!.state.box} ${pool.treesOn.join()} ${looks.hide} ${looks.dim}`,
        // no kept picture near a black hole (its own pictures of the sky sharpen at rest), with a star-type map on, or
        // in a look whose stars move every frame
        allowed: !bh!.near() && !maps!.state.on && maps!.state.box === null && certainty !== 1 };
      const keep = still ? still.step(rest) : { fill: false, rebake: false, a: 0, allowance: 0, drop: false };
      pool.update({ pos: cam.pos, f, r, u, tanY: Math.tan(cam.fov / 2), W, H, exposure: ff[19], tone: look.tone, dt, limit: Math.min(budget.limit, starCap),
        ahead: aheadOf(dt), flying: !!(flight?.move || anim), smear: certainty === 0 || certainty === 1, keep });
      loaded = pool.resident;
    } else if (budget.frame(now, intervals[intervals.length - 1], shown, loaded < N)) updateCertaintyCount();
    const drawN = shown + 2;
    fu[22] = drawN; fu[48] = shown; fu[49] = extra; fu[50] = SUN_ROW;
    const groups = Math.ceil(drawN / 256);
    const gx = Math.min(groups, 65535), gy = Math.ceil(groups / gx);
    fu[23] = gx * 256;
    fu[24] = pool ? 255 : qFromRel(relFromSlider(sliderPos));   // #100: the tiles' maps count every star, so none is hidden
    fu[25] = certainty;
    // a star's point (STAR_LOOK): as wide in CSS pixels on every screen, and never so narrow in the screen's own pixels
    // that it flickers as it moves across them
    { const dpr = window.devicePixelRatio || 1; ff[26] = Math.max(POINT_R * dpr, POINT_FLOOR / 2 / Math.sqrt(1 - 0.5 ** (1 / POINT_POW))); ff[27] = dpr; }
    ff[28] = (now - t0) / 1000; fu[29] = look.tone; fu[30] = HELD_SEED ? 1 : (frameN * 2654435761) >>> 0; fu[31] = closeMode;
    ff[32] = look.background[0]; ff[33] = look.background[1]; ff[34] = look.background[2]; ff[35] = 1 / Math.tan(cam.fov / 2);
    // the .w slots carry the camera position's low part (cam.pos - camHigh): far from the Sun a float32 step is
    // several AU, which near a star is most of the distance to it
    { const B = basis(); ff.set([...B.r, cam.pos[0] - high[0], ...B.u, cam.pos[1] - high[1], ...B.f, cam.pos[2] - high[2]], 36); }
    star!.place(W, H); fu[51] = star!.row();
    fu[52] = (looks.hide ? 1 : 0) | (looks.dim ? 2 : 0);
    const c1 = performance.now();
    device.queue.writeBuffer(frameBuf, 0, fdata);
    pool?.flush();
    const c2 = performance.now();

    star!.update(ff[28]); solar!.update();
    const enc = device.createCommandEncoder();
    // #100: the frame's changes to the maps' cells (lightmap.ts), before anything draws them
    if (lightMap) { lightMap.dt = dt; lightMap.apply(enc); }
    maps!.begin(enc, W, H, lightBuf!);
    enc.clearBuffer(lightBuf!);
    enc.clearBuffer(histBuf);
    enc.clearBuffer(spriteBuf, 0, 4);   // the count; star.ts writes the two after it
    enc.clearBuffer(spriteBuf, 12, 4);  // the stars in view (#119)
    // #76: near a black hole the frame's stars are the sky its light bends round, drawn aside first
    const aside = bh!.begin(enc, fdata, gx, gy, W, H);
    const cp = enc.beginComputePass(tsQuery ? { timestampWrites: { querySet: tsQuery, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 6 } } : {});
    if (pool) { if (!maps!.splat(cp)) pool.dispatch(cp, splatPipeT!, splatGroupT); }   // a map's pass dispatches itself over the slabs
    else {
      if (!maps!.splat(cp)) { cp.setPipeline(splatPipe); cp.setBindGroup(0, splatBG); }
      cp.dispatchWorkgroups(gx, gy);
    }
    // #100: the light maps' light goes into the light buffer before the meter reads it, so the exposure sees all the
    // light, as with every star drawn. With the stars coloured by type the meter reads the atlas's buffer as before,
    // which then holds the maps' light alone: it is read first
    const typed = maps!.state.on && maps!.state.ready;
    const mapping = !!lightMap && mapsOn;
    const keeping = !!still && !!rest;
    if ((!mapping && !keeping) || typed) { cp.setPipeline(meterPipe); cp.setBindGroup(0, meterBG); cp.dispatchWorkgroups(12, 8); }
    cp.end();
    // #100: the kept picture: its staged pages, its baked ones, and the picture itself, into the frame's light
    if (keeping) {
      const bakeTo = (s: Slab, to: GPUBuffer) => {
        let g = bakeGroups.get(to);
        if (!g) bakeGroups.set(to, g = perSlab((sl) => device.createBindGroup({ layout: splatPipeT!.getBindGroupLayout(0), entries: [
          { binding: 0, resource: { buffer: still!.bakeFrame } }, { binding: 1, resource: { buffer: sl.stars } },
          { binding: 2, resource: { buffer: to } }, { binding: 3, resource: { buffer: colourBuf } },
          { binding: 4, resource: { buffer: hueBuf } }, { binding: 5, resource: { buffer: spriteBuf } }, { binding: 8, resource: { buffer: sl.bake } }] })));
        return g(s);
      };
      still!.encode(enc, lightBuf!, fdata, ff[19], 31, 19, { pipe: splatPipeT!, stage: stageGroupT, bake: bakeTo }, rest!,
        tsQuery ? { querySet: tsQuery, beginningOfPassWriteIndex: 4, endOfPassWriteIndex: 5 } : undefined);
    }
    if (mapping) {
      mapNeutral = certainty === 2 || ((maps!.state.on || maps!.state.box !== null) && maps!.state.ready);
      lightMap.encode(enc, { frame: frameBuf, light: lightBuf!, w: W, h: H, fpx: H / (2 * Math.tan(cam.fov / 2)) }, false, mapNeutral,
        tsQuery ? { querySet: tsQuery, beginningOfPassWriteIndex: 2, endOfPassWriteIndex: 3 } : undefined, still?.view);
    }
    if ((mapping || keeping) && !typed) { const mp = enc.beginComputePass(); mp.setPipeline(meterPipe); mp.setBindGroup(0, meterBG); mp.dispatchWorkgroups(12, 8); mp.end(); }
    star!.encode(enc);
    const rp = enc.beginRenderPass({
      colorAttachments: [{ view: aside ?? ctx.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
      ...(tsQuery ? { timestampWrites: { querySet: tsQuery, beginningOfPassWriteIndex: 7, endOfPassWriteIndex: 1 } } : {}),
    });
    if (!maps!.tone(rp)) { rp.setPipeline(tonePipe); rp.setBindGroup(0, toneBG); rp.draw(3); }
    if (closeMode) { rp.setPipeline(spritePipe); rp.setBindGroup(0, spriteBG); rp.draw(6, 64); }
    solar!.draw(rp, "far"); star!.draw(rp); solar!.draw(rp, "near");   // a planet behind the star, the star, one in front of it
    rp.end();
    if (aside) bh!.finish(enc, ctx.getCurrentTexture().createView());
    const summing = sumAsked ? sumLight(enc) : null;
    const viewing = pictureAsked ? picture(enc) : null;
    const picked = encodePick(enc, gx, gy);
    const hr = histRead.find((h) => !h.busy);
    if (hr) enc.copyBufferToBuffer(histBuf, 0, hr.buf, 0, 65 * 4);
    const doCount = !countBusy && now - countAt > 250;
    if (doCount) { enc.copyBufferToBuffer(spriteBuf, 12, countRead, 0, 4); countAt = now; }
    const doTs = tsQuery && !tsBusy;
    if (doTs) { enc.resolveQuerySet(tsQuery!, 0, 8, tsResolve!, 0); enc.copyBufferToBuffer(tsResolve!, 0, tsRead!, 0, 64); }
    device.queue.submit([enc.finish()]);
    lastSubmit = performance.now(); submitted++;
    const c3 = performance.now();
    if (picked) readPick();
    if (summing) summing();
    if (viewing) viewing();
    if (aside) bh!.after();
    star!.after(dt);

    if (hr) {
      hr.busy = true;
      hr.buf.mapAsync(GPUMapMode.READ).then(() => {
        const h = new Uint32Array(hr.buf.getMappedRange().slice(0));
        hr.buf.unmap(); hr.busy = false;
        autoExpose(h);
      });
    }
    if (doCount) {
      countBusy = true;
      countRead.mapAsync(GPUMapMode.READ).then(() => {
        const n = new Uint32Array(countRead.getMappedRange())[0];
        countRead.unmap(); countBusy = false;
        counter.show(n, pool ? layersShown() : drawnCount());
      });
    }
    if (doTs) {
      tsBusy = true;
      tsRead!.mapAsync(GPUMapMode.READ).then(() => {
        const t = new BigUint64Array(tsRead!.getMappedRange().slice(0));
        tsRead!.unmap(); tsBusy = false;
        const ms = Number(t[1] - t[0]) / 1e6;
        // the kept picture's pass is timed apart: the budget sees the frame without it, as it would draw at no rest
        const km = keeping && t[5] > t[4] ? Number(t[5] - t[4]) / 1e6 : 0;
        // and only the time the frame's own passes ran: on a GPU other programs share, a frame's first and last
        // timestamps can be tens of ms apart while its passes took a few (#100: lone frames of 10 to 76 ms, between the
        // passes, with the frames still coming at the screen's pace). The passes' own times overlap a little, so their
        // sum is the larger in a frame nothing came between
        const d = (a: number, b: number) => t[b] > t[a] ? Number(t[b] - t[a]) / 1e6 : 0;
        const mm = Number(t[3] - t[2]) / 1e6;
        const own = d(0, 6) + km + (mapping && mm > 0 && mm < 1000 ? mm : 0) + d(7, 1);
        if (ms > 0 && ms < 1000) {
          gpuMs = gpuMs * 0.9 + ms * 0.1; budget.gpuSample((own > 0 ? Math.min(ms, own) : ms) - km); gpuTimes.push(ms); gpuSeen++; if (gpuTimes.length > 1000) gpuTimes.shift();
          if (keeping) { still!.timing(km, (own > 0 ? Math.min(ms, own) : ms) - km); keptTimes.push(km); if (keptTimes.length > 1000) keptTimes.shift(); }
        }
        if (mapping && mm > 0 && mm < 1000) { mapTimes.push(mm); if (mapTimes.length > 1000) mapTimes.shift(); }
        gpuLog.push([fid, ms, km, mapping ? mm : 0, d(0, 6), d(7, 1)]); if (gpuLog.length > 2000) gpuLog.shift();
      });
    }

    if (frameN % 2 === 0) drawMarkers();
    placeHoleTag();
    if (frameN % 15 === 0) {
      const avg = intervals.reduce((a, b) => a + b, 0) / intervals.length;
      const worst = Math.max(...intervals);
      perf.textContent = `${(1000 / avg).toFixed(0)} fps, worst frame ${worst.toFixed(0)} ms` + (hasTs ? `, GPU ${gpuMs.toFixed(1)} ms` : "") + `  ${(loaded / 1e6).toFixed(1)}M loaded${budget.limit < loaded ? `, ${(budget.limit / 1e6).toFixed(2)}M drawn` : ""}, exposure ${(params.get("exp") ? Number(params.get("exp")) : exposure).toPrecision(3)}, overlay ${ovlMs.build.toFixed(1)} + ${ovlMs.paint.toFixed(1)} ms (${ovlMs.ops} ops)` + holeReadout();
      speedo.setDistance(...(bh!.where() ?? whereText(len3(cam.pos))));
    }
    frameN++;
    netlog?.motion(flight?.move ? "fly" : anim ? "view" : null, cam.pos);
    cpuParts.push([fid, c0, performance.now() - c0, c1 - c0, c2 - c1, c3 - c2]); if (cpuParts.length > 2000) cpuParts.shift();
    requestAnimationFrame(frame);
  }

  // 1.2 (#58): near the Sun the distance is in AU and the time light takes. The number and what follows it, apart:
  // they sit in two columns, over the speed (#60)
  function whereText(pc: number): [string, string] {
    const ly = pc * PC_IN_LY, au = pc / AU_PC;
    if (ly < 0.05) {
      const h = au / LIGHT_HOUR_AU, lt = h * 60 < 1 ? `${(h * 3600).toFixed(1)} light-seconds` : h < 1 ? `${(h * 60).toFixed(1)} light-minutes` : `${h < 100 ? h.toFixed(1) : Math.round(h).toLocaleString("en")} light-hours`;
      return [au < 0.1 ? au.toFixed(3) : au < 10 ? au.toFixed(2) : au < 1000 ? au.toFixed(1) : Math.round(au).toLocaleString("en"), `AU from the Sun, ${lt}`];
    }
    return [ly < 100 ? ly.toFixed(1) : Math.round(ly).toLocaleString("en"), "light-years from the Sun"];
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

  // =====================================================================================
  // ticket #10: the star card, search and the jump. Three card variants on the switcher.
  // =====================================================================================
  type Rec = Record<string, any>;
  type CardLook = { key: string; name: string; jump: "fly" | "turn" | "cut" };
  const CARDS: CardLook[] = [
    { key: "A", name: "Sheet, fly to it", jump: "fly" },
    { key: "B", name: "Tag, turn to it", jump: "turn" },
    { key: "C", name: "Story, cut to it", jump: "cut" },
    { key: "D", name: "Chosen", jump: "fly" },
  ];
  let cardLook = CARDS.find((c) => c.key === (params.get("card") ?? "D")) ?? CARDS[3];
  let selected: null | { row: number; pos: V3; rec: Rec | null } = null;
  let more = false; // B: tag expanded into the full card
  const cardEl = document.getElementById("card")!, tagEl = document.getElementById("tag")!, toastEl = document.getElementById("toast")!;
  // #74: the small card's handle (see tagHeld)
  new MutationObserver(() => { if (!tagEl.querySelector(".grip")) tagEl.insertAdjacentHTML("afterbegin", `<div class="grip" title="Drag to move"></div>`); })
    .observe(tagEl, { childList: true });
  tagEl.addEventListener("pointerdown", (e) => {
    if (!(e.target as HTMLElement).classList.contains("grip")) return;
    e.preventDefault(); e.stopPropagation();
    const ox = e.clientX - tagEl.offsetLeft, oy = e.clientY - tagEl.offsetTop, id = e.pointerId;
    tagEl.setPointerCapture(id); tagEl.classList.add("moving");
    const move = (m: PointerEvent) => { if (m.pointerId !== id) return; tagHeld = { name: tagName(), x: m.clientX - ox, y: m.clientY - oy }; tagMoved(); };
    const up = (m: PointerEvent) => { if (m.pointerId !== id) return; tagEl.classList.remove("moving"); tagEl.removeEventListener("pointermove", move); tagEl.removeEventListener("pointerup", up); tagEl.removeEventListener("pointercancel", up); };
    tagEl.addEventListener("pointermove", move); tagEl.addEventListener("pointerup", up); tagEl.addEventListener("pointercancel", up);
  });

  function setCardLook(c: CardLook) {
    cardLook = c;
    urlSetting("card", c.key, "D");
    document.body.dataset.card = c.key;
    more = false;
    renderCard();
  }
  function switchCard(dir: number) { setCardLook(CARDS[(CARDS.indexOf(cardLook) + dir + CARDS.length) % CARDS.length]); }

  let toastTimer = 0;
  function toast(s: string) {
    toastEl.textContent = s; toastEl.classList.remove("hidden");
    clearTimeout(toastTimer); toastTimer = window.setTimeout(() => toastEl.classList.add("hidden"), 4000);
  }

  // ---------- numbers in words ----------
  const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
  const num = (v: number, d = 2) => Number.isFinite(v) ? v.toLocaleString("en", { minimumFractionDigits: d, maximumFractionDigits: d }) : "";
  const sig = (v: number, n = 3) => Number.isFinite(v) ? Number(v.toPrecision(n)).toLocaleString("en", { maximumFractionDigits: 12 }) : "";
  function lyOf(pc: number) {
    if (!Number.isFinite(pc)) return "no far limit";
    const l = pc * PC_IN_LY;
    return l < 10 ? l.toFixed(2) : l < 100 ? l.toFixed(1) : l < 10000 ? Math.round(l).toLocaleString("en") : (Math.round(l / 100) * 100).toLocaleString("en");
  }
  const pctStr = (r: number) => r < 0.01 ? `${(r * 100).toFixed(2)}%` : r < 0.1 ? `${(r * 100).toFixed(1)}%` : `${Math.round(r * 100)}%`;
  const magErr = (foe?: number) => foe ? 1.0857 / foe : NaN;
  function swatch(r: Rec) {
    const ci = r.colour_index ?? 0.8;
    const i = Math.max(0, Math.min(255, Math.round((Math.min(5, Math.max(-0.6, ci)) + 0.6) / 5.6 * 255)));
    const c = meta.colours[i]; const m = Math.max(...c) || 1;
    const to = (v: number) => Math.round(255 * Math.pow(Math.min(1, v / m), 1 / 2.2));
    return `rgb(${to(c[0])},${to(c[1])},${to(c[2])})`;
  }

  function facts(r: Rec) {
    const names: Rec[] = r.names ?? [];
    const iau = names.find((n) => n.source.startsWith("IAU"));
    const bayer = names.filter((n) => n.source.includes("Table 4"));
    const informal = names.filter((n) => n.source.includes("Table 6") && n.label !== iau?.label);
    const variable = names.filter((n) => n.source.includes("Table 5")); // R Dor: its name as a variable star
    const gaia = r.catalogue === "Gaia DR4";
    const id = gaia ? `Gaia DR4 ${r.source_id}` : `HIP ${r.hip}`;
    const title = iau?.label ?? bayer[0]?.label ?? informal[0]?.label ?? variable[0]?.label ?? id;
    const plx = r.parallax_used as number;
    const allowed = (r.parallax_allowed_error ?? (r.allowed_relative_error * plx)) as number;
    const rel = allowed / plx;
    const d = r.distance_pc as number;
    const near = 1000 / (plx + allowed), far = allowed < plx ? 1000 / (plx - allowed) : Infinity;
    const others = [...(iau ? bayer : bayer.slice(1)), ...informal, ...variable.filter((n) => n.label !== title)].map((n) => n.label);
    if (gaia && r.hip) others.push(`HIP ${r.hip}`);
    if (!gaia && r.source_id) others.push(`Gaia DR4 ${r.source_id}`);
    if (r.hip_hd) others.push(`HD ${r.hip_hd}`);
    const links: [string, string][] = [];
    if (r.source_id) links.push(["Gaia DR4 record (ESA archive)", `https://gea.esac.esa.int/tap-server/tap/sync?REQUEST=doQuery&LANG=ADQL&FORMAT=csv&QUERY=${encodeURIComponent(`SELECT * FROM gaiadr4.gaia_source WHERE source_id = ${r.source_id}`)}`]);
    if (r.hip) links.push(["Hipparcos record, new reduction (VizieR)", `https://vizier.cfa.harvard.edu/viz-bin/VizieR-5?-source=I/311/hip2&HIP=${r.hip}`]);
    return { names, iau, bayer, informal, gaia, id, title, plx, allowed, rel, d, near, far, others, links };
  }

  // [label, value, error, unit, note]
  function published(r: Rec): [string, string, string, string][] {
    const out: [string, string, string, string][] = [];
    const row = (l: string, v: number | undefined, e: number | undefined, unit: string, dv = 3, de = dv) => {
      if (v === undefined || v === null) return;
      out.push([l, num(v, dv), e === undefined || e === null || !Number.isFinite(e) ? "" : num(e, de), unit]);
    };
    if (r.catalogue === "Gaia DR4" || r.source_id) {
      row("Right ascension", r.ra, r.ra_error, "°, error in mas", 6, 3);
      row("Declination", r.dec, r.dec_error, "°, error in mas", 6, 3);
      row("Parallax", r.parallax ?? r.gaia_parallax, r.parallax_error ?? r.gaia_parallax_error, "mas", 4, 4);
      row("Proper motion, RA", r.pmra, r.pmra_error, "mas/yr", 3);
      row("Proper motion, Dec", r.pmdec, r.pmdec_error, "mas/yr", 3);
      row("G magnitude", r.phot_g_mean_mag ?? r.gaia_g, magErr(r.phot_g_mean_flux_over_error), "", 3, 4);
      row("BP magnitude", r.phot_bp_mean_mag, magErr(r.phot_bp_mean_flux_over_error), "", 3, 4);
      row("RP magnitude", r.phot_rp_mean_mag, magErr(r.phot_rp_mean_flux_over_error), "", 3, 4);
      row("BP − RP", r.bp_rp, undefined, "", 3);
      row("RUWE (fit quality)", r.ruwe, undefined, "", 2);
      row("Radial velocity", r.radial_velocity, r.radial_velocity_error, "km/s", 2);
      row("Temperature, Gaia's own fit", r.teff, undefined, "K", 0);
      row("Dust dimming in G, Gaia's estimate", r.ag, undefined, "mag (not used)", 2);
    }
    if (r.hip_plx !== undefined) {
      row("Hipparcos parallax", r.hip_plx, r.hip_e_plx, "mas", 2);
      row("Hipparcos magnitude Hp", r.hip_hp_mag, r.hip_e_hp_mag, "", 3, 4);
      row("V magnitude (1997)", r.hip_vmag, undefined, "", 2);
      row("B − V", r.hip_b_v, undefined, "", 3);
      row("V − I", r.hip_v_i, undefined, "", 3);
      if (r.hip_sptype) out.push(["Spectral type", esc(r.hip_sptype), "", ""]);
      if (r.hip_multflag) out.push(["Multiple-star flag", esc(r.hip_multflag), "", ""]);
    }
    return out;
  }

  function derived(r: Rec, f: ReturnType<typeof facts>): [string, string, string][] {
    const out: [string, string, string][] = [];
    if (f.gaia && r.bias !== undefined) {
      out.push(["Corrected parallax", `${num(f.plx, 4)} mas`,
        `${num(r.parallax, 4)} − (${num(r.bias, 4)}) mas: Gaia's published parallax minus the bias Gaia DR4 publishes for it (${esc(r.bias_from)}${r.parallax_from && r.parallax_from !== "gaia_source" ? `; parallax from ${esc(r.parallax_from)}` : ""}).`]);
    } else {
      out.push(["Parallax used", `${num(f.plx, 4)} mas`, `Hipparcos new reduction, as published${r.parallax_from ? ` (${esc(r.parallax_from)})` : ""}.`]);
    }
    out.push(["Allowed parallax error", `${num(f.allowed, 4)} mas`, f.gaia
      ? `Stated error ${num(r.parallax_error ?? r.gaia_parallax_error, 4)} mas × ${r.ruwe > 1.4 ? "2.6 (poor fit, RUWE above 1.4)" : "1.3"}, plus 0.007 mas for the uncertainty of the bias.`
      : `Twice the stated Hipparcos error.`]);
    const g = rangeOf(r);
    const kind = kindOf(r, g);
    out.push(["Distance", `${lyOf(f.d)} ly (${sig(f.d, 4)} pc)`, g?.estimated
      ? `${r.estimate_from === "bailer_jones" ? "Bailer-Jones et al. 2021, photogeometric" : "The catalogue's"} estimate: the parallax alone is not sure enough to place it.`
      : kind === "Uncertain" ? `1000 ÷ ${num(f.plx, 4)} mas. Uncertain: the parallax misses the atlas's bar of ten times its allowed error.`
      : `1000 ÷ ${num(f.plx, 4)} mas.`]);
    // GLOSSARY.md, Distance range: one meaning, two routes
    const span = (a: number, b: number) => Number.isFinite(b) ? `${lyOf(a)} to ${lyOf(b)} ly` : `${lyOf(a)} ly, no far limit`;
    if (g) out.push([g.estimated || kind === "Uncertain" ? "Distance range" : "Distance range the atlas vouches for", span(g.near, g.far), g.estimated
      ? `The estimate's bounds, its 16th and 84th percentiles: the distance lies within them with about two chances in three.`
      : `1000 ÷ (parallax ± allowed error): the distance lies within it with about two chances in three, as well as the atlas knows. Lopsided: the far end grows faster.${Number.isFinite(g.far) ? "" : " The parallax minus its allowed error is not positive, so nothing bounds it."}`]);
    if (!g?.estimated && r.distance_near_pc) out.push(["Range from the stated error alone", span(r.distance_near_pc, r.distance_far_pc ?? Infinity), `1000 ÷ (parallax ± stated error), one standard deviation.`]);
    out.push(["How sure", `within ${pctStr(f.rel)}`, `Allowed error ÷ parallax. Drawn at the default slider when 10% or less.`]);
    if (r.colour_index !== undefined) out.push(["Colour index", `${num(r.colour_index, 3)}`, `From ${esc(r.colour_from)}${r.colour_from === "bp_rp" ? " (Gaia BP − RP)" : ""}.`]);
    if (r.temperature_k !== undefined) out.push(["Temperature", r.colour_from === "none" ? "N/A" : tempStr(r), r.colour_from === "none" ? `No colour was measured, so there is nothing to work it out from. Drawn in the Sun's colour.` : `From the colour index, by a colour-temperature fit; drawn as a black body at this temperature.`]);
    if (r.v_mag !== undefined) out.push(["Brightness seen from the Sun", `V ${num(r.v_mag, 2)}`, `From ${esc(r.v_from)}${r.v_from === "g_and_colour" ? " (G converted with the colour)" : ""}. No dust correction.`]);
    if (r.abs_mag_v !== undefined) out.push(["Brightness at 10 pc", `V ${num(r.abs_mag_v, 2)}`, `V − 5 log₁₀(distance ÷ 10 pc).`]);
    const sz = starSize(r, T_of, f.rel);
    if (sz.total) out.push(["Light it gives out", lumStr(sz.L), `All wavelengths: brightness at 10 pc plus the bolometric correction for its temperature (Torres 2010, from Flower 1996), against the Sun's 4.83.`]);
    out.push(["Size", sz.R === null ? "N/A" : `${sig(sz.R, 2)} × Sun`, sz.R === null
      ? `${sz.why}. Sized only between ${SIZE_T[0].toLocaleString("en")} and ${SIZE_T[1].toLocaleString("en")} K, within 20% distance error and 1,000 light-years, or from a published size.`
      : sz.pub ? `${esc(sz.why)}, so the size is ${esc(sz.pub.note[0].toLowerCase() + sz.pub.note.slice(1))}. ${esc(sz.pub.ref)}`
      : `√(light) ÷ (temperature ÷ 5,772 K)², the radius a ball that hot needs to give out that much light.`]);
    out.push(["Placement", `x ${sig(r.x, 5)}, y ${sig(r.y, 5)}, z ${sig(r.z, 5)} pc`, `Sun-centred galactic: x toward the galaxy's centre, z toward its north pole. From position and distance.`]);
    return out;
  }

  function provenance(r: Rec, f: ReturnType<typeof facts>) {
    const rows: [string, string][] = [["Catalogue", esc(r.catalogue)], ["Record", esc(f.id)]];
    if (r.astrometry_origin) rows.push(["Astrometry from", esc(r.astrometry_origin)]);
    if (r.unreliable_astrometry) rows.push(["Flag", "Gaia marks this astrometry unreliable"]);
    for (const n of f.names) rows.push([n.label, `${esc(n.source)}${n.id ? `, ${esc(n.id)}` : ""}`]);
    return rows;
  }

  const table3 = (rows: [string, string, string, string][]) => `<table class="pub">${rows.map(([l, v, e, u]) => `<tr><td>${l}</td><td class="n">${v}</td><td class="n">${e ? "± " + e : ""}</td><td class="u">${u}</td></tr>`).join("")}</table>`;
  const linksHtml = (f: ReturnType<typeof facts>) => f.links.map(([t, u]) => `<a href="${u}" target="_blank" rel="noopener">${esc(t)} ↗</a>`).join("");
  const certBar = (rel: number) => {
    const k = Math.max(0, Math.min(1, (Math.log10(rel) + 3) / 3.5));
    return `<div class="cert"><div class="track"><div class="mark" style="left:${(k * 100).toFixed(1)}%"></div><div class="ten" style="left:${(2 / 3.5 * 100).toFixed(1)}%"></div></div></div>`;
  };

  // ---------- the card, per variant ----------
  function sheet(r: Rec, sentences: boolean) {
    const f = facts(r);
    const der = derived(r, f);
    return `<button class="x" title="Close (Esc)">×</button>
      <div class="head"><span class="dot" style="background:${swatch(r)}"></span><div><h2>${esc(f.title)}</h2>
      <div class="sub">${f.others.map(esc).join(", ")}</div></div></div>
      <div class="big">${lyOf(f.d)} light-years</div>
      <div class="range">${lyOf(f.near)} to ${lyOf(f.far)} ly, sure within ${pctStr(f.rel)}</div>${certBar(f.rel)}
      <h3>Derived, and how</h3>
      ${sentences
        ? der.map(([l, v, how]) => `<p><b>${l}: ${v}.</b> <span class="how">${how}</span></p>`).join("")
        : `<table class="der">${der.map(([l, v, how]) => `<tr><td>${l}</td><td class="n">${v}</td></tr><tr class="how"><td colspan="2">${how}</td></tr>`).join("")}</table>`}
      <h3>Published values</h3>${table3(published(r))}
      <h3>Source</h3><table class="prov">${provenance(r, f).map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join("")}</table>
      <div class="links">${linksHtml(f)}</div>`;
  }
  // no colour measured: the record holds the Sun's temperature, only to draw it with
  function tempStr(r: Rec) { return r.colour_from === "none" ? "Temperature N/A" : `${Math.round(r.temperature_k ?? 0).toLocaleString("en")} K`; }
  function tag(r: Rec) {
    const f = facts(r);
    return `<div class="t1"><span class="dot" style="background:${swatch(r)}"></span><b>${esc(f.title)}</b></div>
      <div class="t2">${lyOf(f.d)} ly, within ${pctStr(f.rel)}</div>
      <div class="t2">V ${num(r.v_mag, 1)}, ${tempStr(r)}</div>
      <button class="more">More</button>`;
  }
  function story(r: Rec) {
    const f = facts(r);
    const who = f.gaia ? "Gaia" : "Hipparcos";
    const name = f.iau ? `${esc(f.title)}${f.bayer[0] ? ` (${esc(f.bayer[0].label)})` : ""}` : esc(f.title);
    const t = Math.round(r.temperature_k ?? 0).toLocaleString("en");
    const vis = r.v_mag < 6.5 ? "bright enough to see without a telescope" : r.v_mag < 9 ? "visible in binoculars" : "visible only in a telescope";
    const p1 = `<p class="lead">${name} is <b>${lyOf(f.d)} light-years</b> from the Sun. We're sure of that to within ${pctStr(f.rel)}: it lies between ${lyOf(f.near)} and ${lyOf(f.far)} light-years.</p>`;
    const p2 = `<p>${who} measured its parallax, the tiny shift in its position as Earth goes round the Sun, as ${num(r.parallax ?? f.plx, 3)} milliarcseconds${f.gaia && r.bias !== undefined ? `, and Gaia's own correction makes that ${num(f.plx, 3)}` : ""}. A parallax of one milliarcsecond means 1,000 parsecs, 3,262 light-years.</p>`;
    const p3 = `<p>Its colour says its surface is about ${t} kelvin, so it is drawn in the colour of a body that hot. From the Sun it shines at magnitude ${num(r.v_mag, 1)}, ${vis}; set 10 parsecs away it would be magnitude ${num(r.abs_mag_v, 1)}.</p>`;
    return `<button class="x" title="Close (Esc)">×</button><div class="srow"><span class="dot" style="background:${swatch(r)}"></span><div>${p1}${p2}${p3}</div></div>
      <details><summary>The record: ${esc(f.id)}</summary>${table3(published(r))}
      <table class="der">${derived(r, f).map(([l, v, how]) => `<tr><td>${l}</td><td class="n">${v}</td></tr><tr class="how"><td colspan="2">${how}</td></tr>`).join("")}</table>
      <table class="prov">${provenance(r, f).map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join("")}</table></details>
      <div class="links">${linksHtml(f)}</div>`;
  }

  // ---------- card D, the owner's picks: B's tag with more, A's sheet as pictures, explanations on hover ----------
  const tip = (text: string) => ` data-tip="${esc(text)}"`;
  const T_of = (bprp: number) => { const c = Math.min(5, Math.max(-0.6, bprp)); return 5040 / (0.4929 + 0.5092 * c - 0.0353 * c * c); };
  const lumOf = (absV: number) => Math.pow(10, -0.4 * (absV - 4.83));
  const lumStr = (L: number) => L >= 100 ? `${sig(L, 2)} × Sun` : L >= 1 ? `${L.toFixed(1)} × Sun` : `${sig(L, 2)} × Sun`;

  // the fly-to button: one markup for the small card, the Sun's card and the star sheet (#84)
  const FLY_BTN = `<button class="fly" title="Fly to it (or double-click the star)"><svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="1.6" fill="currentColor"/><path d="M8 0v3M8 13v3M0 8h3M13 8h3"/></svg></button>`;
  function tagD(r: Rec) {
    const f = facts(r), g = rangeOf(r), kind = kindOf(r, g);
    const L = starSize(r, T_of, f.rel).L;
    const eye = r.v_mag < 6.5 ? "seen by eye" : r.v_mag < 9 ? "binoculars" : "telescope";
    return `${'<button class="x" title="Close">×</button>'}<div class="t1"><span class="dot" style="background:${swatch(r)}"></span><b>${esc(f.title)}</b></div>
      ${f.others.length ? `<div class="t2 dimmer">${esc(f.others.slice(0, 2).join(", "))}</div>` : ""}
      <div class="t2 kind${kind === "Measured" ? "" : " est"}"${tip(KIND_TIP[kind])}>${kind}</div>
      <div class="t2">${lyOf(f.d)} ly</div>${g ? rangeSvg(g, lyOf) : ""}
      <div class="t2">V ${num(r.v_mag, 1)}, ${eye}</div>
      <div class="t2">${tempStr(r)}${r.hip_sptype ? `, ${esc(String(r.hip_sptype).replace(/\.+$/, ""))}` : ""}</div>
      <div class="t2">${lumStr(L)}</div>
      <div class="t2 dimmer">${esc(r.catalogue)}${g?.estimated && r.estimate_from === "bailer_jones" ? ", distance from Bailer-Jones 2021" : ""}</div>
      <div class="tagbtns"><button class="more">More</button>${FLY_BTN}</div>`;
  }

  let sheetRow = -1;
  const starSheet = createSheet({ facts, published, provenance, derived, esc, num, sig, lyOf, pctStr, swatch, T_of, R0, fly: FLY_BTN });
  const SUN_REC = { sun: true };
  function sunTag() {
    return `<button class="x" title="Close">×</button><div class="t1"><span class="dot" style="background:${swatch({ colour_index: 0.82 })}"></span><b>Sun</b></div>
      <div class="t2">1 AU <span class="dimmer">(${num(sunLightMinutes(), 1)} light-minutes)</span></div>
      <div class="t2">V ${num(SUN.V, 2)}, absolute ${num(SUN.MV, 2)}</div>
      <div class="t2">${SUN.T.toLocaleString("en")} K, ${SUN.TYPE}</div>
      <div class="t2">${num(SUN.AGE_MYR / 1000, 2)} billion years old</div>
      <div class="t2 dimmer">${lyOf(Math.hypot(R0, ZSUN))} ly from the galaxy's centre</div>
      <div class="tagbtns"><button class="more">More</button>${FLY_BTN}</div>`;
  }

  // one tooltip for everything that carries data-tip, SVG parts included
  const tipEl = document.getElementById("tip")!;
  addEventListener("pointermove", (e) => {
    // a finger only moves to drag or scroll: no tips along the way
    if (e.pointerType === "touch") { tipEl.classList.add("hidden"); return; }
    const t = (e.target as Element | null)?.closest?.("[data-tip]");
    const text = t?.getAttribute("data-tip");
    if (!text) { tipEl.classList.add("hidden"); return; }
    tipEl.textContent = text; tipEl.classList.remove("hidden");
    const w = tipEl.offsetWidth, hh = tipEl.offsetHeight;
    tipEl.style.left = `${Math.min(innerWidth - w - 8, e.clientX + 12)}px`;
    tipEl.style.top = `${e.clientY + 16 + hh > innerHeight ? e.clientY - hh - 8 : e.clientY + 16}px`;
  });
  // a searched star past the slider: the slider moves, animated, until the star is drawn. No note: the slider shows
  // where it is (owner, 2026-12-20)
  function animateSlider(to: number, done?: () => void) {
    const from = sliderPos, t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / 900), e = 1 - Math.pow(1 - t, 3);
      sliderPos = from + (to - from) * e;
      const inp = document.querySelector<HTMLInputElement>("#certainty input"); if (inp) inp.value = String(sliderPos);
      updateCertaintyCount();
      if (t < 1) requestAnimationFrame(step); else done?.();
    };
    requestAnimationFrame(step);
  }

  // #70: a star the atlas cannot place opens a card with what is known, and the camera stays where it is.
  // It borrows the structure panel, which is free while no structure is picked.
  // open while the panel holds its marker; a structure drawn into the panel replaces it
  const unplacedOpen = () => { const el = document.getElementById("sinfo")!; return !el.classList.contains("hidden") && !!el.querySelector(".unplaced"); };
  function showUnplaced(h: Rec) {
    const el = document.getElementById("sinfo")!, f: Rec = h.facts ?? {};
    const num = (v: number, d: number) => Number(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
    const rows: [string, string][] = [];
    if (f.v_mag !== undefined) rows.push(["Brightness seen from here", `V ${num(f.v_mag, 2)}`]);
    if (f.sptype) rows.push(["Spectral type", f.sptype]);
    if (f.parallax !== undefined) rows.push(["Parallax", `${num(f.parallax, 2)} mas` + (f.parallax_error !== undefined ? ` \u00b1 ${num(f.parallax_error, 2)}` : "")]);
    if (f.ra !== undefined && f.dec !== undefined) rows.push(["In the sky", `RA ${num(f.ra, 2)}\u00b0, Dec ${num(f.dec, 2)}\u00b0`]);
    const also = [...(h.also ?? [])].filter(Boolean).slice(0, 3).join(", ");
    el.innerHTML = `<button class="x" title="Close (Esc)">\u00d7</button>` +
      `<div class="sh-head unplaced"><div><h2>${esc(h.label)}</h2>${also ? `<div class="sh-sub">${esc(also)}</div>` : ""}</div></div>` +
      `<p>${esc(h.why)}</p>` +
      (rows.length ? `<div class="sh-rows">${rows.map(([k, v]) => `<div class="sh-v"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("")}</div>` : "") +
      `<h3>Source</h3><p class="dim">${esc(h.source ?? "")}${h.id && !h.hip ? `, ${esc(h.id)}` : ""}</p>`;
    el.classList.remove("hidden");
    el.querySelector<HTMLButtonElement>(".x")!.onclick = hideUnplaced;
  }
  function hideUnplaced() { if (unplacedOpen()) document.getElementById("sinfo")!.classList.add("hidden"); }

  function renderCard() {
    if (selected) hideUnplaced();
    cardEl.className = "ui hidden"; tagEl.className = "ui hidden";
    document.getElementById("tip")?.classList.add("hidden");
    document.body.classList.toggle("sheet-open", false);
    if (!selected) return;
    solar?.release();
    const r = selected.rec;
    if (!r) { tagEl.className = "ui"; tagEl.innerHTML = `<div class="t2">Reading the record…</div>`; return; }
    if (r.error) { tagEl.className = "ui"; tagEl.innerHTML = `<div class="t2">${esc(r.error)}</div>`; return; }
    if (r.treeOnly) { tagEl.className = "ui"; tagEl.innerHTML = treeTag(r); tagEl.querySelector<HTMLButtonElement>(".fly")?.addEventListener("click", flyToSelected); tagEl.querySelector<HTMLButtonElement>(".x")?.addEventListener("click", closeCard); return; }
    // the Sun has the same card and sheet in every look (#88)
    if (r.sun || cardLook.key === "D") {
      if (more) {
        cardEl.className = "ui sheet"; cardEl.innerHTML = r.sun ? starSheet.sunHtml(ZSUN) : starSheet.html(r);
        starSheet.wire(cardEl);
        if (sheetRow !== selected.row) { cardEl.scrollTop = 0; sheetRow = selected.row; }   // a new star opens at its top
      }
      else { tagEl.className = "ui"; tagEl.innerHTML = r.sun ? sunTag() : tagD(r); tagEl.querySelector<HTMLButtonElement>(".more")!.onclick = () => { more = true; renderCard(); if (selected && Number.isFinite(selected.pos[0])) nudgeIntoView(selected.pos); }; }
    } else if (cardLook.key === "A") { cardEl.className = "ui sheet"; cardEl.innerHTML = sheet(r, false); }
    else if (cardLook.key === "B") {
      if (more) { cardEl.className = "ui sheet"; cardEl.innerHTML = sheet(r, true); }
      else { tagEl.className = "ui"; tagEl.innerHTML = tag(r); tagEl.querySelector<HTMLButtonElement>(".more")!.onclick = () => { more = true; renderCard(); if (selected && Number.isFinite(selected.pos[0])) nudgeIntoView(selected.pos); }; }
    } else { cardEl.className = "ui story"; cardEl.innerHTML = story(r); }
    cardEl.querySelector<HTMLButtonElement>(".x")?.addEventListener("click", closeCard);
    cardEl.querySelector<HTMLButtonElement>(".fly")?.addEventListener("click", flyToSelected);
    tagEl.querySelector<HTMLButtonElement>(".fly")?.addEventListener("click", flyToSelected);
    tagEl.querySelector<HTMLButtonElement>(".x")?.addEventListener("click", closeCard);
    document.body.classList.toggle("sheet-open", cardEl.classList.contains("sheet"));
  }
  function selectSun(jump: boolean) {
    structs?.escape();
    selected = { row: SUN_ROW, pos: [0, 0, 0], rec: SUN_REC }; more = false; renderCard();
    if (jump || flyWhenReady) flyToSelected(); else faceSelected();
  }
  function flyToSelected() {
    flyWhenReady = false;
    if (!selected || !Number.isFinite(selected.pos[0])) return;
    const c = cardLook; cardLook = { ...c, jump: "fly" }; jumpTo(selected.pos, selected.rec ? landing(selected.rec) : undefined); cardLook = c;
  }
  // every star up to LAND.fair Suns wide is seen from the same distance, so their sizes compare: where the Sun's disc is
  // LAND.sun of the view's height. No one distance shows both it and a supergiant (Betelgeuse reaches 3.6 AU out, where
  // the Sun is a dot), so a wider star is seen from farther back, still the bigger on screen the bigger it is, and
  // Betelgeuse is LAND.top of the shorter side: too big to see whole (owner, 2026-12-21)
  const LAND = { sun: 0.045, fair: 10, betelgeuse: 764, top: 1.5, most: 1.54 };   // most: the wheel stops at 1.5 radii, 1.55
  function landing(r: Rec): number | undefined {
    const R = radiusPc(r) / RSUN_PC; if (!Number.isFinite(R)) return undefined;
    const away = (R: number, share: number) => R * RSUN_PC / Math.sin(Math.atan(share * Math.tan(30 * Math.PI / 180)));
    if (R <= LAND.fair) return away(1, LAND.sun);
    const from = LAND.sun * LAND.fair, side = Math.min(1, canvas.clientWidth / Math.max(1, canvas.clientHeight));
    const share = from + (Math.max(from, LAND.top * side) - from) * Math.log(R / LAND.fair) / Math.log(LAND.betelgeuse / LAND.fair);
    return Math.max(away(1, LAND.sun), away(R, Math.min(LAND.most, share)));
  }
  function faceSelected() {
    // selecting turns the view to the star, which becomes the pivot for dragging
    if (selected) faceTo(selected.pos);
  }
  function faceTo(target: V3) {
    const d = len3(off(target));
    if (d < (bh?.is(target) ? 1e-14 : 1e-12)) return;
    // within 0.05 pc (a planet, a probe) the look point starts at the target's own distance, not a parsec ahead
    const fromLook = add3(cam.pos, mul3(forward(), d < 0.05 ? d : Math.max(1, d)));
    flight = { t0: performance.now(), dur: 600, target, fromPos: [...cam.pos] as V3, toPos: [...cam.pos] as V3, fromLook, lookRel: add3(off(target), mul3(forward(), d < 0.05 ? d : Math.max(1, d))), fov0: cam.fov, fov1: cam.fov, move: false };
  }
  const RSUN_PC = 2.2546e-8;
  function radiusPc(r: Rec): number {
    // the size star.ts draws it at: every distance to a star goes by it
    return r.sun ? RSUN_PC : r.distance_pc ? drawnSize(r, T_of, facts(r).rel).R * RSUN_PC : NaN;
  }
  function approachSelected() {
    // G: fly in to 10 radii, where the disc fills about a tenth of the view
    if (!selected || !Number.isFinite(selected.pos[0]) || !selected.rec) { toast("Select a star first, then G flies close to it"); return; }
    const Rpc = radiusPc(selected.rec);
    if (!Number.isFinite(Rpc)) { toast("No size for this star"); return; }
    jumpTo(selected.pos, 10 * Rpc);
    toast(`Flying to 10 radii, ${sig(10 * Rpc / 4.8481e-6, 2)} AU from it`);
  }
  function closeCard() { selected = null; more = false; flyWhenReady = false; renderCard(); }

  async function openRow(row: number, then?: "jump") {
    structs?.escape();   // a star or a structure is selected, never both
    selected = { row, pos: [NaN, NaN, NaN], rec: null }; more = false;
    renderCard();
    let res: Response, rec: Rec;
    // a star of a tree past v (#99: the Estimated layer) has no row in the cards' file: its card is read from its record
    const tree = pool?.treeOf(row) ?? "v";
    if (tree !== "v") {
      const got = await treeCard(row, tree);
      if (selected?.row !== row) return;
      selected.rec = got;
      if (!got.error) selected.pos = [got.x, got.y, got.z];
      renderCard();
      if (!got.error && (then === "jump" || flyWhenReady)) flyToSelected(); else if (!got.error && !flight?.move) faceSelected();
      return;
    }
    try {
      res = await fetch(`/api/card?row=${row}${ROWS}`); rec = await res.json(); if (TILES && res.ok) rec.tree = TREE_NAMES.v;
      // a Measured star new in 1.4 has no card on the server: its short card, as an Estimated star's (#99)
      if (TILES && res.status === 404 && tileBuild?.todayStars) {
        const got = await treeCard(row, "v");
        if (selected?.row !== row) return;
        selected.rec = got;
        if (!got.error) selected.pos = [got.x, got.y, got.z];
        renderCard();
        if (!got.error && (then === "jump" || flyWhenReady)) flyToSelected(); else if (!got.error && !flight?.move) faceSelected();
        return;
      }
    }
    catch (e) {
      // a record that cannot be read must say so, not hang on "Reading the record"
      if (selected?.row !== row) return;
      console.error(e);
      selected.rec = { catalogue: "?", error: "This star's record could not be loaded." };
      renderCard(); return;
    }
    if (selected?.row !== row) return;
    selected.rec = res.ok ? rec : { catalogue: "?", error: rec.error };
    if (res.ok) selected.pos = [rec.x, rec.y, rec.z];
    renderCard();
    if ((then === "jump" || flyWhenReady) && res.ok) flyToSelected();
    // a late record (the second click of a double-click asks again) must not swap a flight already under way for a turn
    else if (res.ok && !flight?.move) faceSelected();
  }

  /** The short card of a star new in 1.4 (#99), read from its tile's files: its layer, place, distance and its range,
   *  absolute magnitude, and its Gaia id with a link to its record in the archive. */
  async function treeCard(row: number, tree: string): Promise<Rec> {
    const name = TREE_NAMES[tree] ?? tree;
    const c = await starCard(tileBuild!, row).catch(() => null);
    if (!c) return { catalogue: "?", tree: name, error: `This ${name.toLowerCase()} star's card could not be read.` };
    const dist = Math.hypot(c.x, c.y, c.z);
    const member = await memberOf(c.x, c.y, c.z, c.near, c.far).catch(() => null);
    return { treeOnly: true, tree: name, member, x: c.x, y: c.y, z: c.z, dist, abs_mag: (c.p & 0xffff) / 1000 - 15, colour_byte: (c.p >>> 16) & 255,
      source_id: c.id, hip: c.hip, range: c.near > 0 ? { near: c.near, d: dist, far: c.far, estimated: tree !== "v" } : null,
      ...(c.values ? { mh: c.values.mh, mh_from: c.values.mhFrom, age: c.values.age, age_lo: c.values.ageLo, age_hi: c.values.ageHi } : {}) };
  }
  // #99: its age and metallicity from Gaia DR4, where the build's side files have them
  function treeValues(r: Rec) {
    if (!("mh" in r)) return "";
    const gyr = (v: number) => num(v, v < 1 ? 2 : 1), dex = (v: number) => `${v > 0 ? "+" : v < 0 ? "\u2212" : ""}${num(Math.abs(v), 2)}`;
    const age = r.age === null ? "N/A" : `${gyr(r.age)} billion years${r.age_lo !== null && r.age_hi !== null ? ` (${gyr(r.age_lo)} to ${gyr(r.age_hi)})` : ""}`;
    return `<div class="t2" title="Gaia DR4, FLAME; in brackets where it lies with two chances in three">age ${age}</div>
      <div class="t2" title="[M/H] against the Sun's, Gaia DR4${r.mh_from ? `, ${esc(r.mh_from)}` : ""}">metallicity ${r.mh === null ? "N/A" : `${dex(r.mh)} dex`}</div>`;
  }
  function treeTag(r: Rec) {
    const id = r.source_id ? `Gaia DR4 ${esc(r.source_id)}` : r.hip ? `HIP ${r.hip}` : "";
    const link = r.source_id ? `https://gea.esac.esa.int/tap-server/tap/sync?REQUEST=doQuery&LANG=ADQL&FORMAT=csv&QUERY=${encodeURIComponent(`SELECT * FROM gaiadr4.gaia_source WHERE source_id = ${r.source_id}`)}` : "";
    return `<button class="x" title="Close">×</button><div class="t1"><b>${id || "A star"}</b></div>
      ${r.member ? `<div class="t2 kind est"${tip(MEMBER_TIP[r.member.kind] ?? MEMBER_TIP.galaxy)}>In ${esc(r.member.name)}</div>`
        : `<div class="t2 kind${r.tree === TREE_NAMES.v ? "" : " est"}"${tip(r.tree === TREE_NAMES.v ? CARD_TIP.m : CARD_TIP.e)}>${esc(r.tree)}</div>`}
      <div class="t2">${lyOf(r.dist)} ly</div>${r.range ? rangeSvg(r.range, lyOf) : ""}
      <div class="t2">absolute magnitude ${num(r.abs_mag, 1)}</div>
      ${treeValues(r)}
      ${link ? `<div class="t2 dimmer"><a href="${link}" target="_blank" rel="noopener">Gaia DR4 record (ESA archive)</a></div>` : ""}
      <div class="tagbtns">${FLY_BTN}</div>`;
  }

  function widenTarget(row: number): number | null {
    const q = qArr[row];
    if (q <= qFromRel(relFromSlider(sliderPos))) return null;
    let v = sliderPos;
    while (v < 100 && qFromRel(relFromSlider(v)) < q) v += 0.5;
    return v;
  }


  // ---------- the jump ----------
  // lift: how far above the centre the target ends, as a share of half the screen's height (a phone's low panel)
  let flight: null | { t0: number; dur: number; target: V3; fromPos: V3; toPos: V3; fromLook: V3; fov0: number; fov1: number; move: boolean; lift?: number;
    // #76: the same places as offsets from the target, exact near a black hole
    lookRel?: V3; fromRel?: V3; toRel?: V3 } = null;
  // on a phone a structure's panel or a star's sheet takes the bottom of the screen: what it describes is framed in
  // the middle of the part above it (owner, 2026-12-20)
  function lowPanelTop(): number | null {
    if (!matchMedia("(max-width: 700px)").matches) return null;
    const el = [document.getElementById("sinfo")!, cardEl].find((e) => !e.classList.contains("hidden") && (e !== cardEl || e.classList.contains("sheet")));
    const top = el?.getBoundingClientRect().top ?? 0;
    return top > 56 && top < canvas.clientHeight ? top : null;
  }
  function liftFor(): number {
    const top = lowPanelTop(), H = canvas.clientHeight;
    return top === null ? 0 : Math.max(0, (H / 2 - (56 + top) / 2) / (H / 2));
  }
  // turn so a target the panel would cover sits in the part above it; nothing when it is already there
  function nudgeIntoView(target: V3) {
    const lift = liftFor(), panelTop = lowPanelTop(); if (!lift || panelTop === null) return;
    const { f, u } = basis(), d = mul3(off(target), -1), z = dot3(d, f);
    if (z > 0) {
      const y = canvas.clientHeight / 2 * (1 - dot3(d, u) / z / Math.tan(cam.fov / 2));
      if (y > 56 && y < panelTop - 24) return;
    }
    const ahead = mul3(forward(), bh?.is(target) ? len3(d) : Math.max(1e-13, len3(d))), fromLook = add3(cam.pos, ahead);
    flight = { t0: performance.now(), dur: 700, target, fromPos: [...cam.pos] as V3, toPos: [...cam.pos] as V3, fromLook, fov0: cam.fov, lookRel: add3(off(target), ahead), fov1: cam.fov, move: false, lift };
  }
  function stopPoint(target: V3, at?: number): V3 {
    // stop on the Sun's side, close enough that the star dominates, never past the Sun
    const d = len3(target);
    // the Sun: 1 pc off; from inside 0.05 pc (the solar system) 1 AU off, where the Earth is
    if (d < 1e-9) { const k = at ?? (len3(cam.pos) < 0.05 ? AU_PC : 1.0); return len3(cam.pos) > 1e-9 ? mul3(norm3(cam.pos), k) : mul3(forward(), -k); }
    const s = at ?? Math.min(Math.max(d * 0.02, 0.5), 3, d * 0.5);
    const back = len3(sub3(cam.pos, target)) > 1e-6 ? norm3(sub3(cam.pos, target)) : norm3(mul3(target, -1));
    // lean toward the Sun's side so the way home stays behind you
    return add3(target, mul3(norm3(add3(back, norm3(mul3(target, -1)))), s));
  }
  function jumpTo(target: V3, at?: number) {
    anim = null;
    const dT = len3(sub3(target, cam.pos));
    const fromLook = add3(cam.pos, mul3(forward(), dT < 0.05 ? Math.max(dT, 1e-12) : Math.max(1, dT)));
    if (cardLook.jump === "cut") {
      cam.pos = stopPoint(target); lookAt(target); flight = null; return;
    }
    if (cardLook.jump === "turn") {
      // stay put, turn and narrow the field of view like a telescope
      const dist = len3(sub3(target, cam.pos));
      const fov1 = Math.max(1 * Math.PI / 180, Math.min(cam.fov, 2 * Math.atan(Math.max(0.3, dist * 0.04) / dist)));
      flight = { t0: performance.now(), dur: 1400, target, fromPos: [...cam.pos] as V3, toPos: [...cam.pos] as V3, fromLook, fov0: cam.fov, fov1, move: false };
      return;
    }
    const toPos = stopPoint(target, at);
    const far = len3(sub3(target, cam.pos));
    flight = { t0: performance.now(), dur: Math.max(1800 + Math.min(2200, 500 * Math.log10(1 + far)), 1200 + 330 * Math.abs(Math.log10(Math.max(far, 1e-12) / Math.max(len3(sub3(target, toPos)), 1e-12)))), target, fromPos: [...cam.pos] as V3, toPos, fromLook, fov0: cam.fov, fov1: 60 * Math.PI / 180, move: true, lift: liftFor() };
  }
  // #76: to a black hole, all the way in to where its bent light fills the view. Slower than a star's flight: it goes
  // from a mark to a warped point to the whole thing over the last six powers of ten
  function flyToHole(target: V3): boolean {
    const from = off(target), toRel = bh?.arrive(target, from); if (!toRel) return false;
    bh!.ahead(target, canvas.width, canvas.height);
    anim = null;
    const dT = len3(from), ahead = mul3(forward(), dT < 0.05 ? dT : Math.max(1, dT));
    const decades = Math.abs(Math.log10(dT / len3(toRel)));
    flight = { t0: performance.now(), dur: 1500 + 540 * decades, target, fromPos: [...cam.pos] as V3, toPos: add3(target, toRel), fromLook: add3(cam.pos, ahead),
      lookRel: add3(from, ahead), fromRel: from, toRel, fov0: cam.fov, fov1: 60 * Math.PI / 180, move: true, lift: liftFor() };
    return true;
  }
  // a constellation (double-click or search): fly back to the Sun, turn toward the figure and narrow the view to fit it
  function frameSky(dir: V3, halfAngle: number) {
    anim = null;
    const target = mul3(dir, 100), toPos = mul3(dir, 0.002); // just past the Sun, so its glow is behind the view
    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    // the figure fills about 70 % of the shorter side; the field of view is vertical
    const vHalf = aspect >= 1 ? halfAngle / 0.7 : Math.atan(Math.tan(halfAngle / 0.7) / aspect);
    const fov1 = Math.max(10 * Math.PI / 180, Math.min(100 * Math.PI / 180, 2 * vHalf));
    const fromLook = add3(cam.pos, mul3(forward(), Math.max(1, len3(sub3(target, cam.pos)))));
    const far = len3(cam.pos);
    flight = { t0: performance.now(), dur: 1400 + Math.min(2600, 600 * Math.log10(1 + far)), target, fromPos: [...cam.pos] as V3, toPos, fromLook, fov0: cam.fov, fov1, move: true, lift: liftFor() };
  }
  function stepFlight(now: number) {
    if (!flight) return;
    const F = flight;
    const t = Math.min(1, (now - F.t0) / F.dur);
    // into a black hole it slows all the way, so the last few powers of ten, where there is something to see, take half
    // of it
    const g = t < 0.25 ? t * t / 0.4375 : (t - 0.125) / 0.875;
    const e = F.toRel ? 1 - Math.pow(1 - g, 2.2) : t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    // look first, then go. Into a black hole the distance falls fast early, so the turn is over sooner
    const turn = Math.min(1, t / (F.toRel ? 0.2 : 0.35)), et = 1 - Math.pow(1 - turn, 3);
    if (F.move) {
      // distance to the star falls in log, so long jumps rush then settle
      const a = F.fromRel ?? sub3(F.fromPos, F.target), b = F.toRel ?? sub3(F.toPos, F.target), least = F.toRel ? 1e-14 : 1e-13;
      const ra = Math.max(len3(a), least), rb = Math.max(len3(b), least);
      const r = Math.exp(Math.log(ra) + (Math.log(rb) - Math.log(ra)) * e);
      const dir = norm3(add3(mul3(norm3(a), 1 - e), mul3(norm3(b), e)));
      placeCam(F.target, mul3(dir, r));
    }
    // where to look: the view turns evenly from where it looked to the target. (It slid a look point across the whole
    // trip, which near a far target looked away until the end of the turn, then snapped round: owner, 2026-12-21)
    const from = norm3(F.lookRel && F.fromRel ? sub3(F.lookRel, F.fromRel) : sub3(F.fromLook, F.fromPos));
    const L = slerp3(from, norm3(mul3(off(F.target), -1)), et);
    cam.fov = F.fov0 + (F.fov1 - F.fov0) * e;
    // a lift tips the view down, so the target ends above the centre
    const tip = (k: number) => { if (F.lift) cam.pitch = Math.max(-1.5705, cam.pitch - Math.atan(F.lift * k * Math.tan(cam.fov / 2))); };
    if (len3(L) > (bh?.is(F.target) ? 1e-14 : 1e-13)) { lookAlong(L); tip(et); }
    if (t >= 1) { lookAlong(mul3(off(F.target), -1)); tip(1); flight = null; }
  }

  // ---------- clicking a star ----------
  const pickModule = device.createShaderModule({ code: PICK });
  const pickBGL = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
    { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
    { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
    { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } }] });
  const pickLayout = device.createPipelineLayout({ bindGroupLayouts: [pickBGL] });
  const pickBest = device.createComputePipeline({ layout: pickLayout, compute: { module: pickModule, entryPoint: "best" } });
  const pickWhich = device.createComputePipeline({ layout: pickLayout, compute: { module: pickModule, entryPoint: "which" } });
  const pickUni = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const pickRes = device.createBuffer({ size: 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
  const pickRead = device.createBuffer({ size: 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const pickBG = device.createBindGroup({ layout: pickBGL, entries: [
    { binding: 0, resource: { buffer: frameBuf } }, { binding: 1, resource: { buffer: starBuf } },
    { binding: 2, resource: { buffer: pickUni } }, { binding: 3, resource: { buffer: pickRes } }] });
  // #100: the same two passes through the tiles' page lists, a bind group a slab
  let pickT: null | { best: GPUComputePipeline; which: GPUComputePipeline; group: (s: Slab) => GPUBindGroup; stage: (s: Slab) => GPUBindGroup; kept: (s: Slab) => GPUBindGroup } = null;
  if (pool) {
    const bgl = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } },
      { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
      { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
      { binding: 8, visibility: GPUShaderStage.COMPUTE, buffer: { type: "read-only-storage" } }] });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [bgl] }), module = device.createShaderModule({ code: PICK_T });
    pickT = {
      best: device.createComputePipeline({ layout, compute: { module, entryPoint: "best" } }),
      which: device.createComputePipeline({ layout, compute: { module, entryPoint: "which" } }),
      group: perSlab((s) => device.createBindGroup({ layout: bgl, entries: [
        { binding: 0, resource: { buffer: frameBuf } }, { binding: 1, resource: { buffer: s.stars } },
        { binding: 2, resource: { buffer: pickUni } }, { binding: 3, resource: { buffer: pickRes } }, { binding: 8, resource: { buffer: s.list } }] })),
      // the kept picture's stars can be picked while their pages are here: those fading in, and those in it
      stage: perSlab((s) => device.createBindGroup({ layout: bgl, entries: [
        { binding: 0, resource: { buffer: frameBuf } }, { binding: 1, resource: { buffer: s.stars } },
        { binding: 2, resource: { buffer: pickUni } }, { binding: 3, resource: { buffer: pickRes } }, { binding: 8, resource: { buffer: s.stage } }] })),
      kept: perSlab((s) => device.createBindGroup({ layout: bgl, entries: [
        { binding: 0, resource: { buffer: frameBuf } }, { binding: 1, resource: { buffer: s.stars } },
        { binding: 2, resource: { buffer: pickUni } }, { binding: 3, resource: { buffer: pickRes } }, { binding: 8, resource: { buffer: s.kept } }] })),
    };
  }
  // 1.2 (#67): Star type and the colour-brightness chart
  maps = createMaps({ device, format, common: COMMON, splat: pool ? SPLAT_T : SPLAT, pick: pool ? PICK_T : PICK, pool, frame: frameBuf, stars: starBuf, sprites: spriteBuf,
    colours: colourBuf, hues: hueBuf, pickAt: pickUni, pickOut: pickRes, held: N, inFile: IN_FILE, temperature: meta.colours, toast,
    starsColoured: () => { if (certaintyColour) setErrorColours(false); }, errorColours: () => certaintyColour });
  type Figure = ReturnType<NonNullable<typeof structs>["onLine"]>;
  let pendingPick: null | { x: number; y: number; r?: number; figure?: Figure } = null, pickBusy = false;
  // a click on a constellation's line: a star at least this bright from the camera is what was meant, else the figure
  let pickFigure: Figure = null;
  const FIGURE_MAG = 5.5;
  const pickStructure = (it?: Figure) => {   // a structure or a star is selected, never both
    if (!structs!.click(it ?? undefined)) return false;
    solar?.release(); closeCard(); structs!.refreshInfo(); const c = structs!.pivot(); if (c) nudgeIntoView(c); return true;
  };
  function encodePick(enc: GPUCommandEncoder, gx: number, gy: number) {
    if (!pendingPick || pickBusy) return false;
    const dpr = window.devicePixelRatio || 1;
    device.queue.writeBuffer(pickUni, 0, new Float32Array([pendingPick.x * dpr, pendingPick.y * dpr, (pendingPick.r ?? 12) * dpr, 0]));
    device.queue.writeBuffer(pickRes, 0, new Uint32Array([0, 0xffffffff]));
    const cp = enc.beginComputePass();
    if (pickT && pool) {
      if (!maps!.pick(cp, gx, gy)) {
        for (const p of [pickT.best, pickT.which]) {
          pool.dispatch(cp, p, pickT.group); pool.dispatch(cp, p, pickT.stage, "stage"); pool.dispatch(cp, p, pickT.kept, "kept");
        }
      }
    }
    else if (!maps!.pick(cp, gx, gy)) {
      cp.setBindGroup(0, pickBG);
      cp.setPipeline(pickBest); cp.dispatchWorkgroups(gx, gy);
      cp.setPipeline(pickWhich); cp.dispatchWorkgroups(gx, gy);
    }
    cp.end();
    enc.copyBufferToBuffer(pickRes, 0, pickRead, 0, 8);
    pickFigure = pendingPick.figure ?? null; pendingPick = null;
    return true;
  }
  function readPick() {
    pickBusy = true;
    pickRead.mapAsync(GPUMapMode.READ).then(() => {
      const r = new Uint32Array(pickRead.getMappedRange().slice(0));
      pickRead.unmap(); pickBusy = false;
      const none = r[0] === 0 || r[1] === 0xffffffff, figure = pickFigure; pickFigure = null;
      if (figure && (none || -2.5 * Math.log10(new Float32Array(r.buffer, 0, 1)[0]) > FIGURE_MAG)) {
        const fly = flyWhenReady;
        pickStructure(figure); if (fly) structs!.dblclick(figure);
        return;
      }
      if (none) { flyWhenReady = false; return; }   // a double-click on empty sky flies nowhere
      if (selected?.row === r[1]) { if (flyWhenReady && selected.rec && Number.isFinite(selected.pos[0])) flyToSelected(); return; }
      pickRow(r[1]);
    });
  }
  let flyWhenReady = false;
  const onStar = (x: number, y: number) => star!.state.row >= 0 && (solar?.onStar(x, y) ?? false);
  const pickRow = (row: number) => { if (row === SUN_ROW) selectSun(false); else openRow(row); };
  // a pick still on the GPU belongs to this double-click: wait for it, or the flight goes to the previous selection
  const double = (x: number, y: number, touch: boolean) => {
    if (bh!.veil() > 0.5) { flyToHole(bh!.near()!.hole.c); return; }
    if (solar?.dblclick(x, y, touch ? 24 : 12)) return;
    if (onStar(x, y)) return;   // already up close: the flight would carry the camera away from it
    if (structs!.dblclick()) return;
    flyWhenReady = true;
    if (pendingPick || pickBusy) return;
    if (selected?.rec && Number.isFinite(selected.pos[0])) flyToSelected();
  };
  // #41: a double-tap is detected here; the browser's own dblclick after a touch is ignored, so it never counts twice
  let lastTap: null | { x: number; y: number; t: number } = null, touchedAt = -1e9;
  canvas.addEventListener("dblclick", (e) => { if (performance.now() - touchedAt < 700) return; double(e.clientX, e.clientY, false); });
  let downAt: null | { x: number; y: number; t: number } = null;
  canvas.addEventListener("pointerdown", (e) => {
    flight = null;
    // a second finger: a pinch or a slide, never a tap
    downAt = e.pointerType === "touch" && touches.size >= 2 ? null : { x: e.clientX, y: e.clientY, t: performance.now() };
  });
  canvas.addEventListener("pointerup", (e) => {
    const touch = e.pointerType === "touch", slop = touch ? 12 : 5;
    if (touch) touchedAt = performance.now();
    if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < slop && performance.now() - downAt.t < 400) {
      if (bh!.veil() > 0.5) {   // #76: what is behind it is not where it looks to be
        if (selected || solar?.pivot()) { solar?.release(); closeCard(); }
        structs!.choose(bh!.near()!.hole.name);
      }
      else if (solar?.click(e.clientX, e.clientY, touch ? 24 : 12)) { /* a planet, a probe or a heliopause crossing */ }
      else if (onStar(e.clientX, e.clientY)) { if (star!.state.row !== selected?.row) { solar?.release(); structs!.escape(); pickRow(star!.state.row); } }   // the star's own disc
      else if (structs!.onLine()) pendingPick = { x: e.clientX, y: e.clientY, r: touch ? 22 : 10, figure: structs!.onLine() };
      else if (pickStructure()) { /* a structure */ }
      else pendingPick = { x: e.clientX, y: e.clientY, r: touch ? 24 : 12 };   // a fingertip is wider than a pointer
      if (touch) {
        const now = performance.now();
        if (lastTap && now - lastTap.t < 350 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) { lastTap = null; double(e.clientX, e.clientY, true); }
        else lastTap = { x: e.clientX, y: e.clientY, t: now };
      }
    }
    downAt = null;
  });

  // ---------- search ----------
  const sInput = document.querySelector<HTMLInputElement>("#search input")!;
  const sList = document.querySelector<HTMLDivElement>("#search .list")!;
  let hits: Rec[] = [], hitIdx = 0, sTimer = 0, sSeq = 0;
  function renderHits() {
    sList.innerHTML = hits.map((h, i) => {
      const dim = h.row === null || h.row === undefined ? (h.sun || h.solar || h.structure !== undefined ? "" : " dim") : "";
      const sub = h.why ? h.why : [h.long, ...(h.also ?? [])].filter(Boolean).join(", ") + (h.mag !== null && h.mag !== undefined ? `${h.long || h.also?.length ? ", " : ""}V ${Number(h.mag).toFixed(1)}` : "");
      return `<div class="hit${i === hitIdx ? " on" : ""}${dim}" data-i="${i}"><div>${esc(h.label)}</div><div class="hs">${esc(sub)}</div></div>`;
    }).join("");
    sList.classList.toggle("hidden", !hits.length);
    sList.querySelectorAll<HTMLDivElement>(".hit").forEach((el) => el.onmousedown = (ev) => { ev.preventDefault(); choose(hits[Number(el.dataset.i)]); });
  }
  sInput.addEventListener("input", () => {
    clearTimeout(sTimer);
    const q = sInput.value, seq = ++sSeq;
    sTimer = window.setTimeout(async () => {
      if (!q.trim()) { hits = []; renderHits(); return; }
      const r = await (await fetch(`/api/search?q=${encodeURIComponent(q)}${ROWS}`)).json();
      if (seq !== sSeq) return;
      // structures are searchable too, listed first
      // structures whose name starts with the query come first, then stars, then looser structure matches
      const st = structs?.search(q) ?? [], as = (x: typeof st[number]) => ({ structure: x.id, label: x.label, long: x.kind });
      // a star named exactly as typed comes first: "Polaris" is the star, not the Polaris cloud
      const stars = Array.isArray(r) ? r : [], exact = stars.some((h: Rec) => h.label?.toLowerCase() === q.trim().toLowerCase());
      // planets and probes whose name starts with the query come first
      const ql = q.trim().toLowerCase(), sol = (solar?.names() ?? []).filter((n) => n.name.toLowerCase().startsWith(ql)).map((n) => ({ solar: n.name, label: n.name, long: n.kind }));
      hits = [...sol, ...(exact ? [...stars, ...st.map(as)] : [...st.filter((x) => x.strong).map(as), ...stars, ...st.filter((x) => !x.strong).map(as)])].slice(0, 10); hitIdx = Math.max(0, hits.findIndex((h) => h.row !== null && h.row !== undefined || h.sun || h.solar || h.structure !== undefined)); renderHits();
    }, 80);
  });
  sInput.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { hitIdx = Math.min(hits.length - 1, hitIdx + 1); renderHits(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { hitIdx = Math.max(0, hitIdx - 1); renderHits(); e.preventDefault(); }
    else if (e.key === "Enter") { if (hits[hitIdx]) choose(hits[hitIdx]); }
    else if (e.key === "Escape") { sInput.value = ""; hits = []; renderHits(); sInput.blur(); }
    e.stopPropagation();
  });
  sInput.addEventListener("blur", () => setTimeout(() => { hits = []; renderHits(); }, 100));
  function choose(h: Rec) {
    if (h.structure !== undefined) {
      sInput.value = ""; hits = []; renderHits(); sInput.blur(); closeCard(); structs?.choose(h.structure); return;
    }
    if (h.sun) {
      sInput.value = ""; hits = []; renderHits(); sInput.blur(); selectSun(true); return;
    }
    if (h.solar) {
      sInput.value = ""; hits = []; renderHits(); sInput.blur(); closeCard(); solar?.pick(h.solar, "fly"); return;
    }
    if (h.row === null || h.row === undefined) {
      if (h.unplaced) { sInput.value = ""; hits = []; renderHits(); sInput.blur(); closeCard(); showUnplaced(h); }
      else toast(`${h.label}: ${h.why}`);
      return;
    }
    sInput.value = ""; hits = []; renderHits(); sInput.blur();
    // #42: a star past the prefix this device holds: show its record and fly there, but it is not drawn
    // #99: with the tiles, a star's row is in tile order and every star of the build is on hand, so a row past N is
    // no star past what this device holds; an Estimated star searched for turns its layer on
    if (pool) { if (pool.treeOf(h.row) === "e" && atlasNow !== "full") counter.request("full", () => openRow(h.row, "jump")); else openRow(h.row, "jump"); return; }
    if (h.row >= N) { toast(`${h.label} is fainter than the ${(N / 1e6).toFixed(1)} million stars this device holds, so it is not drawn.`); openRow(h.row, "jump"); return; }
    const to = widenTarget(h.row);
    if (to !== null) animateSlider(to);
    openRow(h.row, "jump");
  }

  // ---------- the dock (1.1, #38): the menu and places open above their buttons; one open at a time ----------
  const menuEl = document.getElementById("menu")!, placesEl = document.getElementById("places")!, ctlEl = document.getElementById("controls")!;
  const menuBtn = document.getElementById("menubtn")!, placesBtn = document.getElementById("placesbtn")!;
  const mapsEl = document.getElementById("maps")!, mapsBtn = document.getElementById("mapsbtn")!;
  function anchor(panel: HTMLElement, btn: HTMLElement) {
    if (matchMedia("(max-width: 700px)").matches) { panel.style.left = ""; panel.style.transform = ""; return; }
    const r = btn.getBoundingClientRect(), w = panel.offsetWidth;
    // the maps stay open while you look around, so they sit to the right of the middle
    // and clear of a structure's panel or a star's sheet at the right, where there is room for both
    const p = panel.getBoundingClientRect(), s = [document.getElementById("sinfo")!, cardEl].find((e) => !e.classList.contains("hidden"))?.getBoundingClientRect();
    const beside = s && s.bottom > p.top - 8 && s.left - 10 - w >= 12 ? s.left - 10 : innerWidth - 12;
    panel.style.left = `${Math.max(12, Math.min(beside - w, panel === mapsEl ? r.left : r.left + r.width / 2 - w / 2))}px`;
  }
  // the maps stay open, so when a panel opens or closes beside them, or the window changes, they make room again
  const again = () => { if (!mapsEl.classList.contains("hidden")) anchor(mapsEl, mapsBtn); };
  { const o = new ResizeObserver(again); o.observe(document.getElementById("sinfo")!); o.observe(cardEl); o.observe(mapsEl); }
  // the controls card is not one of these: it stays until its X (owner, 2026-12-20)
  function closePanels() {
    for (const [p, b] of [[menuEl, menuBtn], [placesEl, placesBtn], [mapsEl, mapsBtn]] as const) { p.classList.add("hidden"); b.classList.remove("on"); }
  }
  function togglePanel(panel: HTMLElement, btn: HTMLElement) {
    const open = panel.classList.contains("hidden");
    closePanels();
    if (!open) return;
    if (infoOpen()) toggleInfo();
    panel.classList.remove("hidden"); btn.classList.add("on"); anchor(panel, btn);
  }
  menuBtn.onclick = (e) => { e.stopPropagation(); togglePanel(menuEl, menuBtn); };
  placesBtn.onclick = (e) => { e.stopPropagation(); togglePanel(placesEl, placesBtn); };
  mapsBtn.onclick = (e) => { e.stopPropagation(); togglePanel(mapsEl, mapsBtn); };
  document.addEventListener("pointerdown", (e) => {
    const t = e.target as Node;
    // the maps are the key to the colours in the view, so on a wide screen they stay open while you look around
    if (t === canvas && !mapsEl.classList.contains("hidden") && !matchMedia("(max-width: 700px)").matches) return;
    if (![menuEl, placesEl, mapsEl, ctlEl, menuBtn, placesBtn, mapsBtn].some((x) => x.contains(t))) closePanels();
  });
  addEventListener("keydown", (e) => { if (e.key === "Escape") closePanels(); });
  document.getElementById("colourbtn")!.onclick = () => setErrorColours(!certaintyColour);
  // #46: the controls card, shown once on a first visit and again from ? in the menu (or the ? key).
  // Touch screens get the gestures, everything else the mouse and keys.
  const CTL_SEEN = "milkywayatlas-controls-seen";
  function openControls() {
    const touch = matchMedia("(hover: none) and (pointer: coarse)").matches;
    const k = (...ks: string[]) => ks.map((x) => `<kbd>${x}</kbd>`).join(" ");
    const rows: [string, string][] = touch
      ? [["One finger", "Turn"], ["Pinch", "Move forward or back"], ["Two fingers", "Slide"], ["Tap", "Pick a star"], ["Double-tap", "Fly to it"], ["Light, Measured, Full", "Which stars, under the count. The atlas opens on the last one picked"]]
      : [["Drag", "Look around, or circle the picked star"], ["Wheel", "Move toward the picked star"], [k("W", "A", "S", "D"), "Fly, with Shift for faster"],
        [k("Q", "E"), "Down and up"], ["Click", "Pick a star"], ["Double-click", "Fly to it"], [k("1") + " to " + k("6"), "The six views"],
        [k("/"), "Search"], [k("Esc"), "Let go"], ["Light, Measured, Full", "Which stars, under the count. The atlas opens on the last one picked"]];
    ctlEl.innerHTML = `<button class="x" title="Close">×</button><h4>Controls</h4>` +
      `<dl>${rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join("")}</dl>` +
      `<p class="again">Open this again with <b>?</b> in the menu.</p>`;
    closePanels(); ctlEl.classList.remove("hidden");
    // only the X closes it, and only the X counts it as seen: a first visit that never closes it sees it again
    ctlEl.querySelector<HTMLButtonElement>(".x")!.onclick = () => {
      ctlEl.classList.add("hidden");
      try { localStorage.setItem(CTL_SEEN, "1"); } catch { /* private mode: shown again next time */ }
    };
  }
  document.getElementById("ctlbtn")!.onclick = () => openControls();
  addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement;
    if (e.key === "?" && !(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA"))) { e.preventDefault(); openControls(); }
  });
  let firstVisit = false;
  try { firstVisit = !localStorage.getItem(CTL_SEEN); } catch { firstVisit = false; }
  if (firstVisit && !new URLSearchParams(location.search).has("nocontrols")) setTimeout(openControls, 1200);

  // #45: places to look at. The owner cuts this draft on the issue. Stars go through the search, the rest are
  // structures picked by name and kind (the Orion cloud, not the constellation). Each one flies there and shows its line.
  type Place = { name: string; line: string; kind: "star" | "solar" | Kind };
  // #65: grouped into regions, like the chapters of an atlas
  const REGIONS: [string, Place[]][] = [
    ["Near the Sun", [
      { name: "Voyager 1", kind: "solar", line: "The farthest spacecraft, past the heliopause since 2012, about a light-day out" },
      { name: "Proxima Centauri", kind: "star", line: "The nearest star to the Sun, 4.2 light-years away" },
      { name: "Sirius", kind: "star", line: "The brightest star in the night sky, 8.6 light-years away" },
      { name: "Hyades", kind: "open", line: "The nearest open cluster, the V of Taurus behind Aldebaran" },
      { name: "Pleiades", kind: "open", line: "The Seven Sisters, a cluster about 100 million years old" },
      { name: "Praesepe", kind: "open", line: "The Beehive, a smudge to the eye in Cancer" },
    ]],
    ["Orion arm", [
      { name: "Polaris", kind: "star", line: "The North Star, almost straight above Earth's north pole" },
      { name: "Betelgeuse", kind: "star", line: "A red supergiant at Orion's shoulder, one of the largest stars known" },
      { name: "Orion", kind: "cloud", line: "The nearest big star-forming region, home of the Orion Nebula" },
      { name: "Helix Nebula", kind: "pn", line: "The shell a dying Sun-like star threw off, one of the nearest planetary nebulae" },
      { name: "Radcliffe Wave", kind: "wave", line: "A wave of gas and young stars about 9,000 light-years long" },
    ]],
    ["Black holes", [
      { name: "Gaia BH21", kind: "bh", line: "The nearest one in the atlas, 650 light-years away, found in Gaia's 2026 data" },
      { name: "Gaia BH1", kind: "bh", line: "The first quiet black hole Gaia found, with a star like the Sun circling it every 185 days" },
      { name: "Gaia BH3", kind: "bh", line: "About 31 times the Sun's mass, one of the heaviest known to have formed from a star in the Milky Way" },
      { name: "Cygnus X-1", kind: "bh", line: "The first black hole astronomers agreed on, about 21 times the Sun's mass, pulling gas off a blue supergiant" },
      { name: "V404 Cygni", kind: "bh", line: "Quiet for 26 years, then in 2015 one of the brightest things in the X-ray sky" },
      { name: "GRS 1915+105", kind: "bh", line: "Throws out jets so fast they seem to outrun light" },
      { name: "Galactic centre", kind: "bh", line: "Sagittarius A*, the black hole at the heart of the galaxy" },
    ]],
    ["The halo", [
      { name: "Omega Centauri", kind: "glob", line: "The most massive globular cluster in the Milky Way, about 3.6 million times the Sun's mass" },
      { name: "47 Tucanae", kind: "glob", line: "A globular cluster bright to the eye beside the Small Magellanic Cloud" },
      { name: "M13", kind: "glob", line: "The great globular cluster in Hercules; the 1974 Arecibo message was aimed at it" },
    ]],
  ];
  async function findPlace(p: Place): Promise<Rec | null> {
    if (p.kind === "solar") return solar?.names().some((n) => n.name === p.name) ? { solar: p.name, label: p.name } : null;
    if (p.kind !== "star") {
      const id = structs?.find(p.name, p.kind);
      return id === null || id === undefined ? null : { structure: id, label: p.name };
    }
    try {
      const r = await (await fetch(`/api/search?q=${encodeURIComponent(p.name)}${ROWS}`)).json();
      if (!Array.isArray(r)) return null;
      const ok = (h: Rec) => h.row !== null && h.row !== undefined;
      return r.find((h: Rec) => ok(h) && h.label.toLowerCase() === p.name.toLowerCase()) ?? r.find(ok) ?? null;
    } catch { return null; }
  }
  function buildPlaces() {
    placesEl.innerHTML = "";
    for (const [region, places] of REGIONS) {
      const h = document.createElement("h3"); h.textContent = region; placesEl.append(h);
      for (const p of places) addPlace(p);
    }
  }
  function addPlace(p: Place) {
    const b = document.createElement("button"); b.className = "place hidden";
    b.innerHTML = `<b>${esc(p.name)}</b><span>${esc(p.line)}</span>`;
    findPlace(p).then((h) => {
      if (!h) return;
      b.classList.remove("hidden");
      b.onclick = () => { closePanels(); choose(h); toast(`${p.name}: ${p.line}`); };
    });
    placesEl.append(b);
  }
  // the structures arrive after the first frame: build the list once they can be searched
  setTimeout(buildPlaces, 1500);

  // &netlog: the star pass's heartbeat, once a second (netlog.ts)
  // the GPU's answer: once a beat, how long the queue's last check (onSubmittedWorkDone) has gone unanswered
  let workAsked = 0;
  netlog?.beat(() => {
    const k = pool?.keep, c = pool?.cells, st = still?.state, now = performance.now();
    const gpuWaitMs = workAsked ? Math.round(now - workAsked) : 0;
    if (!workAsked) { workAsked = now; void device.queue.onSubmittedWorkDone().then(() => { workAsked = 0; }); }
    return { frames: frameN, submitted, sinceSubmitMs: Math.round(now - lastSubmit), gpuWaitMs, gpuSeen, gpuErrors, countBusy,
      gpuMs: +(gpuTimes.at(-1) ?? 0).toFixed(1), hidden: document.hidden, gpuMB: Math.round(gpuMem.bytes / (1 << 20)),
      ...(pool && k && c ? { resident: pool.resident, drawn: pool.drawn, inflight: pool.inflight, slots: pool.slots, cellsCap: c.cap, mapsHeld: c.maps, mapsLeft: c.left, mapsNoRoom: pool.stats.noRoom,
        staged: k.staged, baked: k.baked, bakedStars: k.bakedStars, cells: c.used } : {}),
      kept: st ? { shown: st.picture, a: +st.a.toFixed(3), fading: st.fading, turning: st.turning } : null };
  });
  (window as any).mw = { gpuMem, get still() { return still; }, get keptTimes() { return keptTimes; }, get flight() { return flight; }, forward, cam, selectSun, jumpTo, go, get selected() { return selected; }, get solar() { return solar; }, get maps() { return maps; }, get bh() { return bh; }, get star() { return star; }, get gpuTimes() { return gpuTimes; }, get mapTimes() { return mapTimes; }, set mapsOn(on: boolean) { mapsOn = on; }, get pool() { return pool; }, device, get loaded() { return loaded; },
    lightSum: () => new Promise((r) => { sumAsked = r; }), picture: (crops?: number[][], cropsOnly = false) => new Promise((r) => { pictureCrops = crops ?? []; pictureOnly = cropsOnly; pictureAsked = r; }), get gpuSeen() { return gpuSeen; }, cpuParts, gpuLog, setTree: (name: string, yes: boolean) => pool?.setTree(name, yes), get opened() { return openedWith; }, get budget() { return budget; }, get anim() { return anim; }, set cap(n: number) { starCap = n; }, off, placeCam, flyToHole, lookAlong, openRow, radius: () => selected?.rec ? radiusPc(selected.rec) / RSUN_PC : NaN }; // for headless checks
  // #100: ?flight=check, the scripted flight (with ?stars=tiles): open at the Sun and wait for its cut, then fly to a
  // star about 1,000 pc off, to the Galaxy view, and back. Per leg: late (when the flight ends, how bright the
  // brightest star of a page the cut wants and has not got should show, of 255), fading (the most a star of a page
  // that is in but still fading in lacks), inside (the share of the maps' light in the cells the camera is in, left out
  // until their stars are in), the bytes, requests and time until the cut is in, and pop (the largest change of one
  // star's, or one map cell's, shown value in 1/60 s caused by the weights). pop above 8, over the whole run, fails;
  // late is reported and fails nothing yet. The result is in mw.check and the console. ?line=5 paces the fetches at
  // 5 MiB/s, ?cap= caps the star budget, ?timing=frames steers it by the time between frames
  async function flightCheck() {
    const p = pool!, wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const until = async (f: () => boolean, ms = 600000) => { const t = performance.now(); while (!f() && performance.now() - t < ms) await wait(50); return f(); };
    await until(() => p.opened);
    const out: Record<string, unknown> = { line: Number(params.get("line")) || null, cap: Number.isFinite(starCap) ? starCap : null,
      clock: hasTs && params.get("timing") !== "frames" ? "GPU" : "frames", open: openedWith };
    const s0 = { ...p.stats }, t0 = performance.now();
    out.sun = { settled: await until(() => p.settled), ms: Math.round(performance.now() - t0), bytes: p.stats.bytes - s0.bytes, requests: p.stats.requests - s0.requests, stars: p.drawn };
    const legs: unknown[] = [];
    const leg = async (name: string, start: () => void) => {
      const b0 = p.stats.bytes, r0 = p.stats.requests, t1 = performance.now();
      p.resetPop(); start();
      await until(() => !flight && !anim);
      const ms = performance.now() - t1, L = p.late(cam.pos, ff[19]), budgetAt = Math.min(budget.limit, starCap);
      const settled = await until(() => p.settled, 300000);
      legs.push({ name, flightMs: Math.round(ms), late: +L.late.toFixed(1), lateAt: L.at, fading: +L.fading.toFixed(1), inside: +L.inside.toFixed(4), latePages: L.pages, lateMB: +(L.bytes / 1048576).toFixed(1), budget: budgetAt,
        settled, fillMs: Math.round(performance.now() - t1), MB: +((p.stats.bytes - b0) / 1048576).toFixed(1), requests: p.stats.requests - r0,
        pop: +p.pop.pop.toFixed(2), popAt: p.pop.at });
    };
    const star = p.starNear(1000);
    if (star) await leg(`a star ${len3(star).toFixed(0)} pc off`, () => jumpTo(star));
    await leg("the Galaxy view", () => go("out"));
    await leg("back to the Sun", () => go("sun"));
    out.legs = legs;
    out.pop = +p.pop.ever.toFixed(2);   // from the opening on
    out.ok = p.pop.ever <= 8;
    out.late = Math.max(...legs.map((l) => (l as { late: number }).late));
    out.cpuMs = +p.stats.cpuMs.toFixed(2);
    (window as any).mw.check = out;
    console.log("flight check " + JSON.stringify(out));
  }
  if (pool && params.get("flight") === "check") void flightCheck();
  setLook(look);
  setCardLook(cardLook);
  setClose(closeMode);
  buildSpeed();
  // the click that focuses the window can send one bogus pointer position (seen on the canvas and the sliders):
  // for a moment after focus, a slider jump of more than a quarter of its range is dropped and the slider put back
  {
    let focusAt = -1e9;
    const last = new WeakMap<HTMLInputElement, string>();
    addEventListener("focus", () => { focusAt = performance.now(); });
    addEventListener("pointerdown", (e) => {
      const t = e.target as HTMLInputElement;
      if (t?.type === "range") last.set(t, t.value);
    }, true);
    addEventListener("input", (e) => {
      const t = e.target as HTMLInputElement;
      if (t?.type !== "range") return;
      const prev = last.get(t);
      const span = Number(t.max) - Number(t.min) || 1;
      if (prev !== undefined && performance.now() - focusAt < 400 && Math.abs(Number(t.value) - Number(prev)) > span * 0.25) {
        t.value = prev; e.stopImmediatePropagation(); return;
      }
      last.set(t, t.value);
    }, true);
  }
  go("sun"); anim!.dur = 1; // start just behind the Sun looking at Orion, the Sun dead centre and selected
  selected = { row: SUN_ROW, pos: [0, 0, 0], rec: SUN_REC }; renderCard();
  void restoreFromAddress();
  requestAnimationFrame(frame);
}

enter().then(main).catch((e) => { document.getElementById("loading")!.textContent = String(e); console.error(e); });
