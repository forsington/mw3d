// 1.2 (#76): a black hole up close, at its real size. Light near one does not travel straight, so each pixel's ray is
// followed through the Schwarzschild metric to where it ends: in the hole (the shadow), on the gas round it, or out at
// the sky, which is the atlas's own stars as drawn this frame. What bends round from outside the screen comes from six
// pictures of the same sky, taken once on arrival. Gas is drawn only where there is some: X-ray binaries feed from
// their star and get a thin disc, Sagittarius A* a faint thick one, Gaia's black holes nothing.
//
// 1.3 (#87): the paths are worked out once, in lightpaths.ts, and each pixel reads its own from that table in place of
// stepping its ray every frame. That leaves room for what stepping could not afford: each pixel knows how much of the
// gas or the sky it covers, so the fine rings of light that went round the hole more than once are drawn and not
// faded out; the light's travel time is kept, so the far side of the gas shows as it was a moment earlier; and while
// the camera holds still each frame is laid over the last ones.
//
// Lengths here are in Schwarzschild radii (Rs). A 21-solar-mass hole is 62 km across that radius, and seen from the Sun
// a float64 position at 2,200 pc steps by 14 km, so near a hole the camera is held as an offset from it (off, place, move).
import { objectsReady } from "./objects";
import { KM_PC, AU_PC, icrsToGal } from "./ephem";
import { PATHS, bakePaths, type Paths } from "./lightpaths";

type V3 = [number, number, number];
const add3 = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul3 = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const len3 = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm3 = (a: V3): V3 => mul3(a, 1 / (len3(a) || 1));
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const RS_KM = 2.95325;             // the Schwarzschild radius of one solar mass, 2GM/c², in km
const SGR_MASS = 4.1e6;            // Sagittarius A*, the mass its card gives (GRAVITY Collaboration 2018)
const SGR_AT: V3 = [8122.0, 0, -20.8];
// Where nothing is known the same default holds for every one: the gas lies level with the galaxy's plane, and the
// companion star stands this far to the side of the line on from the Sun, at the distance its orbit gives
const TILT_NOTE = "level with the galaxy's plane";
const STAR_ASIDE = 27 * Math.PI / 180;
const NEAR_RS = 3e6;               // the bent light starts to show about here, in Rs
const CLOSEST = 2.2;               // never nearer than this: the light itself orbits at 1.5

type Gas = 0 | 1 | 2;              // none, a thin disc, a thick faint flow
export type Hole = { name: string; c: V3; mass: number; rs: number; gas: Gas; row: number | null; sep: number; refined: boolean;
  axis: V3;                        // the way its gas's plane faces, and its jets leave: straight up from the galaxy's plane where nothing is known
  jet: Jet | null };

// ---------- #101, a prototype: jets ----------
// What is measured of a hole's jets, each from the paper named. Lengths are across the sky at the hole's distance in
// the atlas unless said otherwise.
type Jet = {
  pa: number;       // the way the jet coming toward us points on the sky, in degrees east of north
  tilt: number;     // its angle to our line of sight, in degrees
  beta: number;     // the speed of what it throws out, over light's
  open: number;     // its whole opening angle, in degrees
  foot: number;     // its radius where it starts, in Rs
  steady: number;   // how far out the steady jet is seen, in AU along the jet
  small: { every: number; lasts: number };   // small bursts: seconds between them, and how long each is seen
  large: { every: number; to: number };      // large ones: seconds between them, and how far each is followed, in AU along the jet
  slope: number;    // how fast a burst's light falls with frequency (its flux goes as frequency to minus this)
  note: string;     // for the card
};
const JETS: Record<string, Jet> = {
  "GRS 1915+105": {
    // The jet to the south-east comes toward us (Mirabel & Rodríguez 1994, Nature 371, 46). Its direction has been
    // measured between 130 and 157 degrees over thirty years and bends by some 20 degrees along its length (Reid et al.
    // 2014, ApJ 796, 2, table 2); 142 is the mean of the 1997 ejections (Fender et al. 1999, MNRAS 304, 865), and Reid et
    // al. use 140
    pa: 142,
    // Reid et al. 2014: 60 ± 5 degrees and 0.81 ± 0.04 of light's speed, from the 1997 proper motions (23.6 and 10.0
    // thousandths of an arcsecond a day, Fender et al. 1999) and their parallax distance of 8.6 kpc, the one the atlas
    // places it at. That is the speed of the bursts. The steady jet's own speed is not measured: its two sides are nearly
    // as bright as each other, which as beaming alone would mean 0.1 of light's speed, a figure its authors call
    // puzzling (Dhawan, Mirabel & Rodríguez 2000, ApJ 543, 373). ASSUMED: it moves as fast as the bursts
    tilt: 60, beta: 0.81,
    // Measured: no wider than 8 degrees out to 4,000 AU (Fender et al. 1999). ASSUMED: 5
    open: 5,
    // ASSUMED: it starts inside the disc's inner edge. Nothing nearer the hole than about 1 AU (4 million Rs) has been resolved
    foot: 0.5,
    // Dhawan et al. 2000: the steady jet of the plateau state is about 10 AU long for each centimetre of wavelength it is
    // observed at, with the source put at 12 kpc: 7 AU at 8.6 kpc. The longest wavelength it was resolved at is 13 cm
    steady: 93 / Math.sin(60 * Math.PI / 180),
    // Oscillations every 20 to 40 minutes, each a small burst seen first in infrared and then in radio, gone in about an
    // hour (Mirabel et al. 1998, A&A 330, L9)
    small: { every: 1800, lasts: 3600 },
    // 1994: large ejections 20 to 30 days apart, each followed for about 50 days, to 0.93 arcseconds from the hole
    // (Rodríguez & Mirabel 1999, ApJ 511, 398): 8,000 AU across the sky, 9,200 along a jet tilted by 60 degrees
    large: { every: 25 * 86400, to: 0.93 * 8600 / Math.sin(60 * Math.PI / 180) },
    // Rodríguez & Mirabel 1999: flux as frequency to the -0.8 ± 0.1
    slope: 0.8,
    note: "as radio telescopes saw them from 1994 to 2025",
  },
};
// The way a jet points in the atlas, from its direction on the sky and its tilt to the line of sight from the Sun
function jetAxis(c: V3, j: Jet): V3 {
  const los = norm3(c), pole = icrsToGal([0, 0, 1]);
  const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const east = norm3(cross(pole, los)), north = cross(los, east);
  const pa = j.pa * Math.PI / 180, i = j.tilt * Math.PI / 180;
  return norm3(add3(mul3(los, -Math.cos(i)), add3(mul3(north, Math.sin(i) * Math.cos(pa)), mul3(east, Math.sin(i) * Math.sin(pa)))));
}
// The gas's own axes: the third is the way its plane faces. Level with the galaxy's plane they are the atlas's own
function discAxes(n: V3): [V3, V3, V3] {
  if (n[0] === 0 && n[1] === 0) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const x = norm3([-n[1], n[0], 0]);
  return [x, [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]], n];
}
const C_KM = 299792.458;

type Ctx = {
  device: GPUDevice; format: GPUTextureFormat;
  cam: { pos: V3; fov: number }; basis: () => { f: V3; r: V3; u: V3 };
  width: () => number; height: () => number;   // CSS pixels
  loaded: () => number;                         // rows of stars.bin on the GPU
  // what draws the sky: the same passes that draw the frame, run again for each of the six faces
  splat: GPUComputePipeline; tone: GPURenderPipeline; sprite: GPURenderPipeline;
  stars: GPUBuffer; colours: GPUBuffer; hues: GPUBuffer;
  timed: boolean;
  // Star type or some stars singled out: what draws the sky then, and a word for what it shows
  map: () => null | { shows(): string; round(enc: GPUCommandEncoder, to: { N: number; frame: GPUBuffer; light: GPUBuffer; sprites: GPUBuffer }):
    null | { splat(cp: GPUComputePassEncoder): void; tone(rp: GPURenderPassEncoder): boolean } };
};

const FACES: { f: V3; r: V3; u: V3 }[] = [
  { f: [1, 0, 0], r: [0, -1, 0], u: [0, 0, 1] }, { f: [-1, 0, 0], r: [0, 1, 0], u: [0, 0, 1] },
  { f: [0, 1, 0], r: [1, 0, 0], u: [0, 0, 1] }, { f: [0, -1, 0], r: [-1, 0, 0], u: [0, 0, 1] },
  { f: [0, 0, 1], r: [1, 0, 0], u: [0, -1, 0] }, { f: [0, 0, -1], r: [1, 0, 0], u: [0, 1, 0] },
];
const wv = (v: V3) => `vec3f(${v.map((x) => x.toFixed(1)).join(", ")})`;

const FULL = /* wgsl */`
struct VOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VOut {
  let p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0))[i];
  var o: VOut; o.pos = vec4f(p, 0.0, 1.0); o.uv = vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5); return o;
}
`;

// The gas is drawn slowed down: its inner edge goes round in about eight seconds, the real one in 46 Rs / c (10
// milliseconds round a 21-solar-mass hole). Light is slowed with it, so that beside the gas it is as fast as it really
// is: one Rs / c of its travel is this many seconds of the picture. The thick flow is slowed a little less
const ORBIT = Math.sqrt(0.5 / 27);   // how fast gas at 3 Rs really goes round, in radians per Rs / c
const SLOW = { thin: ORBIT / 0.78, thick: ORBIT / 0.6 };
const wf = (x: number) => Number.isInteger(x) ? x.toFixed(1) : String(x);

// One program for each kind of gas, 0 none, 1 a thin disc, 2 a thick flow: with the kind written into it, each is left
// with its own work only. Measured, the thin disc's is up to a third faster than one program that asks every pixel
const trace = (kind: Gas, jets = false) => FULL + /* wgsl */`
const KIND = ${kind}.0;
const JETS = ${jets};
struct View {
  cam: vec4f,      // from the hole to the camera, in Rs; w: how far
  r: vec4f, u: vec4f, f: vec4f,   // the camera's axes; r.w, u.w: tan of half the view across and up
  screen: vec4f,   // width and height traced; seconds; the angle of one pixel
  region: vec4f,   // where the hole is on screen and how far its bending reaches, in half-heights; w: aspect
  gas: vec4f,      // brightness, hottest temperature, inner and outer edge in Rs
  tune: vec4f,     // most steps through gas, step in radians, 1 when the six pictures are ready, how far the colours are spread
  still: vec4f,    // while the camera holds still: where in its pixel this frame looks, across and down; seconds a frame; a number new each frame
  ax: vec4f, ay: vec4f, az: vec4f,   // the gas's own axes: az is the way its plane faces, and the way its jet toward the Sun leaves
  beam: vec4f,     // #101, the jets: the steady beam's brightness, the bursts', the tan of half the opening angle, the radius at the foot in Rs
  jetv: vec4f,     // their speed over light's, how far out the steady beam is drawn (Rs), how many kinds of burst, how much of it all shows
  jetw: vec4f,     // the farthest any of it is drawn (Rs), and how fast a burst's light falls with frequency
  burst: array<vec4f, 16>,   // each kind of burst: how many of its periods have gone by, and how far into this one; its period (Rs / c); how far it is followed (Rs)
};
@group(0) @binding(0) var<uniform> v: View;
@group(0) @binding(1) var sky: texture_2d<f32>;
@group(0) @binding(2) var around: texture_2d_array<f32>;
@group(0) @binding(3) var clampS: sampler;
@group(0) @binding(4) var grain: texture_2d<f32>;
@group(0) @binding(5) var wrapS: sampler;
@group(0) @binding(6) var paths: texture_2d_array<f32>;
@group(0) @binding(7) var rows: texture_2d<f32>;
@group(0) @binding(8) var fineS: sampler;
@group(0) @binding(9) var before: texture_2d<f32>;
@group(0) @binding(10) var lit: texture_2d_array<f32>;   // the six pictures again, read as light and not as screen values
const PI = 3.14159265;
const BC = ${wf(PATHS.BC)}; const E0 = ${wf(PATHS.E0)}; const DL = ${wf(PATHS.DL)}; const G0 = ${wf(PATHS.G0)};
const ACROSS = ${wf(PATHS.ACROSS)}; const DOWN = ${wf(PATHS.DOWN)}; const LO = ${wf(PATHS.LO)};
// the last row of rays that pass, the last of those the table follows, the last of rays that fall in
const PASS = ${wf(PATHS.PASS - 1)}; const NEAR = ${wf(PATHS.PASS_NEAR - 1)}; const FALL = ${wf(PATHS.FALL - 1)};
const NEARJET = ${wf(PATHS.PASS_JET - 1)}; const REACHJET = ${wf(PATHS.REACH_JET)};
struct Out { @location(0) glow: vec4f, @location(1) back: vec4f };
// a direction or a place in the gas's own axes; and the camera there, from the hole, in Rs
fn disc(a: vec3f) -> vec3f { return vec3f(dot(a, v.ax.xyz), dot(a, v.ay.xyz), dot(a, v.az.xyz)); }
var<private> eye: vec3f;
var<private> jetLit: f32;   // how much of a pixel's light is a jet's
var<private> jetClear: f32; // how much of a jet's light from farther along the ray comes through the steady beam nearer the camera

// ---------- the sky ----------
// which of the six pictures a direction falls in
struct Face { k: i32, fw: vec3f, rt: vec3f, up: vec3f };
fn faceOf(d: vec3f) -> Face {
  let a = abs(d);
  var F = Face(0, ${wv(FACES[0].f)}, ${wv(FACES[0].r)}, ${wv(FACES[0].u)});
  ${FACES.map((F, i) => {
    const ax = i >> 1, name = "xyz"[ax], others = ["xyz"[(ax + 1) % 3], "xyz"[(ax + 2) % 3]];
    return `if (a.${name} >= a.${others[0]} && a.${name} >= a.${others[1]} && d.${name} ${i & 1 ? "<" : ">="} 0.0) { F = Face(${i}, ${wv(F.f)}, ${wv(F.r)}, ${wv(F.u)}); }`;
  }).join("\n  ")}
  return F;
}
// the stars as points: the picture read at the one place the middle of the pixel sees
fn lookAround(d: vec3f) -> vec3f {
  let F = faceOf(d);
  let z = max(dot(d, F.fw), 1e-6);
  let p = vec2f(dot(d, F.rt), dot(d, F.up)) / z;
  return textureSampleLevel(around, clampS, vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5), F.k, 0.0).rgb;
}
// All the light from the patch of sky one pixel covers. gx, gy: how far the direction moves from this pixel to the next,
// across the rings of bent light and along them: the hole squeezes the sky thin one way only, so the patch is long and
// narrow. The answer is light, not screen values
fn gather(d: vec3f, gx: vec3f, gy: vec3f) -> vec3f {
  let F = faceOf(d);
  let z = max(dot(d, F.fw), 1e-6);
  let p = vec2f(dot(d, F.rt), dot(d, F.up));
  let h = 0.5 / (z * z);
  let sx = vec2f(dot(gx, F.rt) * z - p.x * dot(gx, F.fw), p.y * dot(gx, F.fw) - dot(gx, F.up) * z) * h;
  let sy = vec2f(dot(gy, F.rt) * z - p.x * dot(gy, F.fw), p.y * dot(gy, F.fw) - dot(gy, F.up) * z) * h;
  return textureSampleGrad(lit, fineS, vec2f(p.x / z * 0.5 + 0.5, 0.5 - p.y / z * 0.5), F.k, sx, sy).rgb;
}
fn srgb(c: vec3f) -> vec3f { return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, 12.92 * c, c <= vec3f(0.0031308)); }
// near: 1 for light from the hole's own side of the sky, 0 for light that has crossed over behind it. That second view of
// the sky comes from the six pictures throughout, so where it runs off the screen's edge does not show
fn skyAt(d: vec3f, near: f32) -> vec3f {
  let z = dot(d, v.f.xyz);
  var on = 0.0; var p = vec2f(0.0);
  if (z > 1e-4) {
    p = vec2f(dot(d, v.r.xyz) / v.r.w, dot(d, v.u.xyz) / v.u.w) / z;
    on = 1.0 - smoothstep(0.93, 1.0, max(abs(p.x), abs(p.y)));
    if (v.tune.z > 0.5) { on *= near; }
  }
  var c = vec3f(0.0);
  if (on > 0.0) { c = textureSampleLevel(sky, clampS, vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5), 0.0).rgb * on; }
  if (on < 1.0 && v.tune.z > 0.5) { c += lookAround(d) * (1.0 - on); }
  return c;
}

// ---------- the gas ----------
// a glowing body's light at three wavelengths (680, 550 and 440 nm), a 6,600 K one being white
fn glowOf(T: f32) -> vec3f {
  let c = vec3f(21160.0, 26160.0, 32700.0);
  // the gas really shines in X-rays. Its hottest part is given a colour the eye can see, and the rest is spread to
  // either side of that a little wider than it is, so the light coming at you and the light going away part clearly
  let S = v.gas.y * pow(T / v.gas.y, v.tune.w);
  let p = (exp(c / 6600.0) - 1.0) / max(exp(min(c / max(S, 300.0), vec3f(80.0))) - 1.0, vec3f(1e-6));
  let L = max(dot(p, vec3f(0.2126, 0.7152, 0.0722)), 1e-6);
  return max(mix(vec3f(1.0), p / L, 1.45), vec3f(0.0)) * pow(L, 0.72);
}
// how much the light's colour shifts between the gas and the camera: the gas's own speed and the climb out of the hole.
// lam: the ray's angular momentum about the disc's axis over its energy
fn shift(r: f32, lam: f32) -> f32 {
  let rr = max(r, 3.0);
  let om = sqrt(0.5 / (rr * rr * rr));
  return sqrt(max(1.0 - 1.5 / rr, 0.02)) / (sqrt(1.0 - 1.0 / v.cam.w) * max(1.0 - om * lam, 0.05));
}
// the swirl: grain wound round the hole, the inside overtaking the outside. Winding never stops, so two copies half a
// turn of the clock apart take over from each other before either winds too tight. Real gas here goes round hundreds of
// times a second; it is slowed to about eight seconds at the inner edge.
// when: the time on the picture's clock at which the light seen now left the gas
fn swirl(r: f32, az: f32, lod: f32, z: f32, when: f32) -> vec2f {
  let om = 0.78 * pow(3.0 / r, 1.5);
  let life = 26.0;
  var s = vec2f(0.0);
  for (var k = 0; k < 2; k++) {
    let q = fract(when / life + f32(k) * 0.5);
    let w = 1.0 - abs(2.0 * q - 1.0);
    let a = (az - om * (q * life + 9.0)) / (2.0 * PI);
    let lr = log2(r);
    let off = f32(k) * 0.37 + z;
    let big = textureSampleLevel(grain, wrapS, vec2f(a * 2.0 + off, lr * 1.1 + off), max(lod - 2.0, 0.0)).rg;
    let mid = textureSampleLevel(grain, wrapS, vec2f(a * 3.0 + off * 2.0 + big.x * 0.12, lr * 3.1 + big.y * 0.35), max(lod - 0.7, 0.0)).rg;
    let fine = textureSampleLevel(grain, wrapS, vec2f(a * 7.0 + mid.x * 0.08, lr * 9.0 + off + mid.y * 0.25), lod + 0.6).rg;
    s += w * vec2f(big.x * 0.42 + mid.x * 0.36 + fine.x * 0.22, mid.y * 0.55 + fine.y * 0.45);
  }
  return s;
}
// the thin disc where a ray crosses it: what it gives off, and how much of what is behind it stops
// wide: how much of the disc, in and out, one pixel covers
fn thin(r: f32, az: f32, lam: f32, far: f32, wide: f32, when: f32) -> vec4f {
  let r0 = v.gas.z; let r1 = v.gas.w;
  let soft = 0.5 * min(wide, 2.0);
  if (r <= r0 - soft || r >= r1) { return vec4f(0.0); }
  // the finest grain is 9 tiles of 512 to a doubling of r, and 7 round the hole
  let lod = log2(max(max(wide * 9.0 / 0.69, v.screen.w * far * 7.0 / 6.28) * 512.0 / r, 1.0)) - 0.2;
  let n = swirl(r, az, lod, 0.0, when);
  let g = shift(r, lam);
  // a disc fed at a steady rate: hottest a little outside its inner edge, cooling outward
  let x = min(r0 / r, 0.985);
  let T0 = v.gas.y * pow(x, 0.75) * pow(max(1.0 - sqrt(x), 0.0), 0.25) / 0.488;
  let clump = smoothstep(0.22, 0.78, n.x);
  let thread = pow(n.y, 2.0);
  let T = T0 * (0.80 + 0.30 * clump + 0.16 * thread);
  let edge = smoothstep(r1, r1 * 0.45, r);
  let body = mix(0.10 + 0.9 * clump, 1.0, smoothstep(r0 * 2.6, r0 * 1.1, r) * 0.6);
  let a = clamp(edge * body * 1.15, 0.0, 0.97) * smoothstep(r0 - soft, r0 * 1.03 + soft, r);
  let e = glowOf(T * g) * (0.45 + 0.8 * clump + 0.9 * thread);
  return vec4f(e * v.gas.x * a, a);
}
// the thick flow at a point: what a short stretch of it gives off. Its gas is too thin to cool, so it stays puffed up,
// and it is light of one colour all over, brighter where the field has gathered it into ropes
fn thick(p: vec3f, r: f32, lam: f32, when: f32) -> vec3f {
  let z = p.z / r;
  let sheet = exp(-z * z / 0.045);
  if (sheet < 0.02) { return vec3f(0.0); }
  let rr = max(r, 1.3);
  let om = 0.6 * pow(3.0 / rr, 1.5); let life = 30.0;
  var n = 0.0;
  for (var k = 0; k < 2; k++) {
    let q = fract(when / life + f32(k) * 0.5);
    let a = (atan2(p.y, p.x) - om * (q * life + 7.0)) / (2.0 * PI);
    let off = f32(k) * 0.41;
    let big = textureSampleLevel(grain, wrapS, vec2f(a + off + z * 0.10, log2(rr) * 0.55 + z * 0.30), 1.0).rg;
    let rope = textureSampleLevel(grain, wrapS, vec2f(a * 4.0 + big.x * 0.35, log2(rr) * 2.4 + z * 0.9 + big.y * 0.45 + off), 0.0).rg;
    n += (1.0 - abs(2.0 * q - 1.0)) * (0.35 * big.x + 0.65 * rope.g);
  }
  let inside = smoothstep(1.15, 2.4, r) * smoothstep(v.gas.w, v.gas.w * 0.25, r);
  let j = sheet * inside * pow(3.0 / max(r, 2.0), 3.7) * (0.06 + 6.0 * pow(n, 4.0));
  let g = shift(r, lam * 0.55);
  return glowOf(v.gas.y * pow(g, 0.45) * pow(3.0 / max(r, 2.2), 0.16)) * j * g * g;
}

// ---------- the table of light paths (lightpaths.ts) ----------
// one ray's path, as the table has it
struct Lane {
  kind: i32,       // 0: it passes the hole and leaves, 1: its path falls in
  row: f32,        // its row in the table
  b: f32,          // its impact parameter
  e: f32,          // and how far that is outside the critical one
  x0: f32,         // where on the path the camera is: the angle from the closest approach (passing), from far away (falling)
  dir: f32,        // which way that angle runs as the ray is followed away from the camera
  span: f32,       // the path's whole angle: from far away to the closest approach, or to the horizon
  bend: f32,       // how far the hole turns it before it is far away, beyond where it was aimed
  end: f32,        // the angle from the camera at which it ends
  gone: f32,       // 1 if it ends far away, 0 in the hole
  inward: f32,     // 1 if it leaves the camera toward the hole
  zone: vec2f,     // the angles from the camera between which it is within reach of the gas
};
// a row's line: z is the angle its path is within reach of the gas, whichever kind this hole has
fn line(kind: i32, t: f32, last: f32) -> vec3f {
  let i = i32(min(t, last - 1.0)); let f = t - f32(i);
  let m = mix(textureLoad(rows, vec2i(i, kind), 0), textureLoad(rows, vec2i(i + 1, kind), 0), f);
  return vec3f(m.xy, select(m.z, m.w, KIND > 1.5));
}
// alpha: the angle between the ray and the way straight out from the hole, at the camera; ca: its cosine
fn laneAt(alpha: f32, ca: f32, b: f32, e: f32) -> Lane {
  var L: Lane;
  L.b = b; L.e = e; L.inward = select(0.0, 1.0, ca < 0.0);
  if (e > 0.0) {
    let t = clamp(log(max(e, E0) / E0) / DL, 0.0, PASS);
    let m = line(0, t, PASS);
    let turn = m.x / b; let lean = ca * m.y / b;
    L.kind = 0; L.row = t; L.dir = 1.0; L.gone = 1.0;
    L.x0 = 0.5 * PI - alpha + lean;
    L.span = 0.5 * PI + turn;
    L.bend = turn - lean;
    L.end = alpha + L.bend;
    L.zone = vec2f(max(-m.z - L.x0, 0.0), min(m.z - L.x0, L.end));
  } else {
    let t = clamp((log(max(-e, E0) / max(b, 1e-6)) - G0) / DL, 0.0, FALL);
    let m = line(1, t, FALL);
    L.kind = 1; L.row = t; L.span = m.x; L.bend = m.y;
    if (ca < 0.0) { L.x0 = PI - alpha + m.y; L.dir = 1.0; L.end = max(m.x - L.x0, 0.0); L.gone = 0.0; L.zone = vec2f(max(m.z - L.x0, 0.0), L.end); }
    else { L.x0 = alpha + m.y; L.dir = -1.0; L.end = L.x0; L.gone = 1.0; L.zone = vec2f(0.0, L.x0 - m.z); }
  }
  return L;
}
// sa, ca: sine and cosine of that angle
fn lane(sa: f32, ca: f32) -> Lane {
  let b = v.cam.w * sa / sqrt(1.0 - 1.0 / v.cam.w);
  return laneAt(atan2(sa, ca), ca, b, b - BC);
}
// The ray that passes the hole a given way outside the critical one, toward the hole from the camera or away. Rays in
// the fine rings differ in that by less than a 32-bit number can hold of the whole impact parameter, so they are made
// from it directly
fn laneOf(e: f32, inward: f32) -> Lane {
  let b = BC + e;
  let sa = min(b * sqrt(1.0 - 1.0 / v.cam.w) / v.cam.w, 1.0);
  let ca = sqrt(1.0 - sa * sa) * select(1.0, -1.0, inward > 0.5);
  return laneAt(atan2(sa, ca), ca, b, e);
}
// a place on a ray's path: 1 / r, the travel time the table keeps, and which way r is going there (-1 in, 1 out)
struct Spot { u: f32, y: f32, side: f32 };
// how far along its path a ray is at an angle phi from the camera, as a share of the whole; and which way r is going
fn along(L: Lane, phi: f32) -> vec2f {
  let x = L.x0 + L.dir * phi;
  if (L.kind == 0) { return vec2f(1.0 - abs(x) / L.span, select(1.0, -1.0, x < 0.0)); }
  return vec2f(x / L.span, -L.dir);
}
fn spot(L: Lane, phi: f32) -> Spot {
  let a = along(L, phi);
  let at = vec2f((clamp(a.x, 0.0, 1.0) * (ACROSS - 1.0) + 0.5) / ACROSS, (min(L.row, select(NEARJET, FALL, L.kind == 1)) + 0.5) / DOWN);
  let c = textureSampleLevel(paths, clampS, at, L.kind, 0.0);
  return Spot(c.x + c.y / LO, c.z + c.w / LO, a.y);
}
// the same from the four texels themselves: a sampler weighs them in steps of 1/256, too coarse to tell how much of
// the disc one pixel covers
fn spotExact(L: Lane, phi: f32) -> Spot {
  let a = along(L, phi);
  let x = clamp(a.x, 0.0, 1.0) * (ACROSS - 1.0); let y = min(L.row, select(NEAR, FALL, L.kind == 1));
  let x0 = min(i32(x), i32(ACROSS) - 2); let y0 = min(i32(y), i32(select(NEAR, FALL, L.kind == 1)) - 1);
  let fx = x - f32(x0); let fy = y - f32(y0);
  let c = mix(mix(textureLoad(paths, vec2i(x0, y0), L.kind, 0), textureLoad(paths, vec2i(x0 + 1, y0), L.kind, 0), fx),
              mix(textureLoad(paths, vec2i(x0, y0 + 1), L.kind, 0), textureLoad(paths, vec2i(x0 + 1, y0 + 1), L.kind, 0), fx), fy);
  return Spot(c.x + c.y / LO, c.z + c.w / LO, a.y);
}
// Light travel time. Coming in, light's time runs as the tortoise coordinate r* = r + ln(r - 1) falls, plus a remainder
// that the table keeps. The far side of the gas is therefore seen as it was a moment earlier (and its second image,
// from light that went round the back, earlier again). Times are counted from when light from the hole's own distance
// would have left, so they do not run away as the camera backs off.
fn tort(r: f32) -> f32 { return r + log(max(r - 1.0, 0.02)); }
fn clock(L: Lane) -> f32 {
  let c = spot(L, 0.0);
  return select(-c.y - 2.0 * tort(v.cam.w), c.y, L.inward > 0.5);
}
fn late(s: Spot, tc: f32) -> f32 { return s.side * (s.y + tort(1.0 / max(s.u, 1e-4))) + tc; }

// One ray where it has turned through an angle phi from the camera: 1 / r there, how late its light is (Rs / c), and
// 1 if it is on its way there still (0 once it has left for good or fallen in, and for rays that never come near)
fn reach(L: Lane, phi: f32, tc: f32) -> vec3f {
  if (phi >= L.end || (L.kind == 0 && L.row > NEAR)) { return vec3f(0.0); }
  let s = spotExact(L, phi);
  return vec3f(s.u, late(s, tc), 1.0);
}
// The ray that only just fails to circle the hole for ever leaves along u = tanh²(x / 2 + atanh(1/√3)) - 1/3, with x the
// angle it still has to turn before it is far away (from F above with b = BC; Darwin 1959, section 4). This is that x for
// a given u. Rays near that one follow it closely, and one that turns a little further before it leaves is, at a given
// angle from the camera, that much further back along it: so across a pixel this runs evenly where 1 / r does not
fn ahead(u: f32) -> f32 { return 2.0 * (atanh(min(sqrt(max(u, 0.0) + 1.0 / 3.0), 0.9999)) - 0.6584789); }

// a pixel's ray
struct Aim { d: vec3f, ca: f32, sa: f32, e2: vec3f };
fn aim(px: vec2f) -> Aim {
  var o: Aim;
  let ndc = vec2f(px.x / v.screen.x * 2.0 - 1.0, 1.0 - px.y / v.screen.y * 2.0);
  o.d = normalize(v.f.xyz + ndc.x * v.r.w * v.r.xyz + ndc.y * v.u.w * v.u.xyz);
  // the ray's own plane: e1 out from the hole through the camera, e2 the way the ray moves round
  let e1 = v.cam.xyz / v.cam.w;
  o.ca = dot(o.d, e1);
  let side = o.d - o.ca * e1;
  o.sa = max(length(side), 1e-7);
  o.e2 = side / o.sa;
  return o;
}
// the two rays half a pixel to either side of it in its own plane: between them they span the pixel
struct Pair { A: Lane, B: Lane };
fn pair(R: Aim) -> Pair {
  let hp = 0.5 * v.screen.w;
  return Pair(lane(abs(R.sa - R.ca * hp), R.ca + R.sa * hp), lane(abs(R.sa + R.ca * hp), R.ca - R.sa * hp));
}

// ---------- the stars a pixel's light comes from ----------
// q: how far out the pixel is in the region the bending reaches
fn starlight(R: Aim, P: Pair, q: f32) -> vec3f {
  let A = P.A; let B = P.B;
  if (A.gone + B.gone < 0.5) { return vec3f(0.0); }
  let e1 = v.cam.xyz / v.cam.w;
  let e3 = cross(e1, R.e2);
  let alpha = atan2(R.sa, R.ca);
  // where in the sky the pixel's middle ends up, as an angle round from the way out; the last of the bending fades out
  // at the region's edge. And how much of the sky the pixel covers, from one side of it to the other
  var esc = alpha + (0.5 * (A.end + B.end) - alpha) * (1.0 - smoothstep(0.7, 1.0, q));
  var spread = abs(B.end - A.end); var lowest = min(A.end, B.end);
  // How much of the pixel's light is gathered from all the sky it covers, and not read at the one point its middle
  // sees. 1.2 read the point everywhere, which keeps the stars as points where the hole squeezes them together, and
  // let the sky fade to dark as it went round the back of the hole, from 3.6 to 5.6 radians. That look stays, but in
  // place of the fade the gathering takes over: nearer the shadow each pixel sees a long arc of sky, then all of it,
  // again and again in ever finer rings, and what reaches the eye is their light evened out
  var wide = max(smoothstep(3.6, 5.6, esc), smoothstep(0.1, 0.3, spread));
  var share = 1.0;
  if (A.gone * B.gone < 0.5) {
    // the shadow's edge runs through this pixel: the part of it outside sees the whole sky, over and over
    let o = select(B.b, A.b, A.gone > 0.5); let i = select(A.b, B.b, A.gone > 0.5);
    share = clamp((o - BC) / max(o - i, 1e-9), 0.0, 1.0); spread = 2.0 * PI; lowest = select(B.end, A.end, A.gone > 0.5); wide = 1.0;
  }
  let dl = esc - alpha;
  let n = R.ca * R.e2 - R.sa * e1;
  let dir = R.d * cos(dl) + n * sin(dl);
  var c = vec3f(0.0);
  if (wide < 1.0) { c = skyAt(dir, 1.0 - smoothstep(PI - 0.05, PI + 0.05, esc)) * (1.0 - wide); }
  if (wide > 0.0 && v.tune.z > 0.5) {
    var g = vec3f(0.0);
    if (spread < 0.3) { g = gather(dir, (n * cos(dl) - R.d * sin(dl)) * (B.end - A.end), e3 * (v.screen.w * sin(esc) / R.sa)); }
    else {
      // four looks along the arc
      let arc = min(spread, 2.0 * PI);
      for (var i = 0; i < 4; i++) {
        let a = lowest + (f32(i) + 0.5) * 0.25 * arc;
        g += 0.25 * gather(cos(a) * e1 + sin(a) * R.e2, (cos(a) * R.e2 - sin(a) * e1) * (0.25 * arc), e3 * (v.screen.w * sin(a) / R.sa));
      }
    }
    c += srgb(g) * wide;
  }
  return c * share;
}

// ---------- gas with some depth, gathered along the ray ----------
// The steps are the ones each ray used to be followed with, now taken only where there is gas, and each one a look in
// the table. calm and lum: how still what was gathered holds on the screen, weighed by its light
struct March { glow: vec3f, through: f32, left: i32, calm: f32, lum: f32 };
fn slope(L: Lane, u: f32) -> f32 { return sqrt(max(1.0 / (L.b * L.b) - u * u + u * u * u, 0.0)); }
// seen from the side the disc has some depth: a low bank of glowing gas along it, for rays that skim it
fn bank(m: ptr<function, March>, L: Lane, tc: f32, start: f32, stop: f32, e1: vec3f, e2: vec3f, lam: f32, skim: f32) {
  var phi = start;
  var u = spot(L, phi).u; var w = slope(L, u);
  for (var i = 0; i < 160; i++) {
    if (phi >= stop - 1e-5 || (*m).left <= 0 || (*m).through < 0.01) { break; }
    let h = min(min(min(v.tune.y, 0.22 / (w + 1e-9)), 0.13 * max(u, 0.045) / (w + 1e-9)), stop - phi);
    let s = spot(L, phi + h);
    let un = s.u; let wn = slope(L, un);
    let um = 0.5 * (u + un); let r = 1.0 / max(um, 1e-6);
    if (r > v.gas.z && r < v.gas.w) {
      let a = phi + 0.5 * h; let p = cos(a) * e1 + sin(a) * e2;
      let k = p.z / 0.012;
      if (abs(k) < 3.0) {
        let wm = 0.5 * (w + wn);
        let ds = sqrt(wm * wm / (um * um) + 1.0) * r * h;
        let c = thin(r, atan2(p.y, p.x), lam, length(r * p - eye), max(abs(un - u) * r * r, 0.1 * r), v.screen.z - late(s, tc) * ${wf(SLOW.thin)});
        let got = 1.0 - exp(-exp(-k * k) * ds * 1.4 * skim);
        (*m).glow += (*m).through * c.rgb * got; (*m).through *= 1.0 - c.a * got;
      }
    }
    phi += h; u = un; w = wn; (*m).left -= 1;
  }
}
// the thick flow. first: how much of its usual length the first step is
fn flow(m: ptr<function, March>, L: Lane, tc: f32, start: f32, stop: f32, e1: vec3f, e2: vec3f, lam: f32, first: f32) {
  var phi = start;
  var u = spot(L, phi).u; var w = slope(L, u);
  for (var i = 0; i < 160; i++) {
    if (phi >= stop - 1e-5 || (*m).left <= 0 || (*m).through < 0.01) { break; }
    var h = min(min(v.tune.y, 0.22 / (w + 1e-9)), 0.13 * max(u, 0.045) / (w + 1e-9));
    if (i == 0) { h *= first; }
    h = min(h, stop - phi);
    let s = spot(L, phi + h);
    let un = s.u; let wn = slope(L, un);
    let um = 0.5 * (u + un);
    if (um > 0.0 && um < 0.9) {
      let r = 1.0 / um;
      if (r < v.gas.w) {
        let a = phi + 0.5 * h; let wm = 0.5 * (w + wn);
        let ds = sqrt(wm * wm / (um * um) + 1.0) * r * h;
        let p = (cos(a) * e1 + sin(a) * e2) * r;
        let j = thick(p, r, lam, v.screen.z - late(s, tc) * ${wf(SLOW.thick)}) * ds;
        (*m).glow += (*m).through * j * v.gas.x; (*m).through *= exp(-0.10 * ds * min(1.0, dot(j, vec3f(0.3)) * 1.2));
        // how many pixels a frame the flow moves there: soft as it is, a few frames may be laid over each other
        let l = dot(j, vec3f(0.33));
        let x = 3.0 / max(r, 1.3);
        let drift = 0.6 * x * sqrt(x) * r * v.still.z / (v.screen.w * length(p - eye));
        (*m).calm += l * clamp(1.0 - drift / 6.0, 0.0, 1.0); (*m).lum += l;
      }
    }
    phi += h; u = un; w = wn; (*m).left -= 1;
  }
}

// The thin disc at one crossing of its plane, in a pixel that the bending has squeezed much of the disc into: the ring of
// its second image, and the finer rings inside that one, each from light that went half a turn further round and each
// e^pi = 23 times thinner (Gralla, Holz & Wald 2019; Johnson et al. 2020). O, I: the pixel's outer and inner ray, and
// what reach() made of them (o, i). Between the two the angle a ray turns through before it leaves runs to infinity
// at the critical ray, so the pixel is measured in that angle and not across the screen: the part of it where the
// crossing falls on the disc is found, three looks are spread over it, and each counts for the share of the pixel's
// width that its rays take up. A ring far thinner than a pixel then still gives its light, no more and no less.
fn rings(O: Lane, I: Lane, o: vec3f, i: vec3f, phi: f32, p: vec3f, lam: f32, uOut: f32, uIn: f32, slow: f32) -> vec4f {
  if (O.kind != 0) { return vec4f(0.0); }
  // how far back along the leaving curve each of the two is at this crossing; a ray that has left already is ahead of it
  let xo = select(O.end - phi, ahead(o.x), o.z > 0.5);
  var last = 1e9; var rate = 1.0; var fall = 1.0;
  if (I.kind == 0) {
    last = I.end;
    let xi = select(I.end - phi, ahead(i.x), i.z > 0.5);
    if (last - O.end < 1e-6 || xi <= xo) { return vec4f(0.0); }
    rate = (xi - xo) / (last - O.end);
    fall = log(O.e / max(I.e, 1e-12)) / (last - O.end);
  } else {
    // the inner ray falls in, so the critical ray is inside the pixel: every ring near here on is too. Near it the
    // distance outside the critical ray falls off evenly with the angle turned through
    fall = log(2.0) / max(laneOf(0.5 * O.e, O.inward).end - O.end, 1e-6);
  }
  let near = clamp(O.end + (ahead(uOut) - xo) / rate, O.end, last);
  let far = clamp(O.end + (ahead(uIn) - xo) / rate, O.end, last);
  if (far - near < 1e-6) { return vec4f(0.0); }
  let az = atan2(p.y, p.x);
  var s = vec4f(0.0);
  for (var n = 0; n < 3; n++) {
    let E = mix(near, far, array<f32, 3>(0.1127, 0.5, 0.8873)[n]);
    let e = O.e * exp(-fall * (E - O.end));
    let L = laneOf(e, O.inward);
    if (phi >= L.end) { continue; }
    let at = spotExact(L, phi);
    let r = 1.0 / max(at.u, 1e-6);
    let share = array<f32, 3>(0.2778, 0.4444, 0.2778)[n] * (far - near) * fall * e / (O.b - I.b);
    s += thin(r, az, lam, length(r * p - eye), slope(L, at.u) * r * r * (far - near) / 3.0, v.screen.z - late(at, clock(L)) * slow) * share;
  }
  return s;
}

// ---------- the jets (#101, a prototype) ----------
// Two narrow cones of fast matter leaving along the disc's axis, one each way. They shine by synchrotron light, radio
// waves through to infrared, and none of it visible; like the gas's X-rays it is given colours the eye can see. Such
// light has no colour of its own to shift: its spectrum is a straight slope, and a slope moved along itself looks the
// same. So the jet coming at the camera and the one going away are one colour, the colour that slope would have if it
// ran on through the visible, and differ in brightness only. The steady beam's spectrum is flat (Dhawan et al. 2000),
// which beside a white 6,600 K body is pale blue; a burst's falls as frequency to the -0.8 (Rodríguez & Mirabel 1999),
// nearly white. Both are spread from white as far as the gas's colours are (glowOf)
const STEADY = vec3f(0.806, 1.0, 1.573);
const BURST = vec3f(1.013, 0.975, 1.213);
const EDGE = 2.2;      // the jets are followed out to this many of their radius from the axis, where under a hundredth of the middle's light is left
const LASTS = 0.11;     // a burst leaves over about this share of the time from one to the next. ASSUMED
// What a short stretch of jet gives off toward the camera. P: where, in the gas's own axes, in Rs. k: the way its light
// runs to reach the camera. late: how long before the picture's present that light left, in Rs / c. climb: what the
// climb out of the hole does to it. px: how wide a pixel is there, in Rs
// What comes back: the light a unit of length gives off, and how much of the jet's light from behind it that length stops
struct Jet { glow: vec3f, dim: f32 };
fn jetAt(P: vec3f, k: vec3f, late: f32, climb: f32, px: f32) -> Jet {
  let z = abs(P.z);
  let w = v.beam.w + z * v.beam.z;
  let x2 = dot(P.xy, P.xy) / (w * w);
  let r = length(P);
  if (x2 > EDGE * EDGE || r < 1.6 || z >= v.jetw.x) { return Jet(vec3f(0.0), 0.0); }
  // Beaming: matter moving at a good part of light's speed throws its light forward. Toward a camera at an angle A from
  // the way it moves, each stretch is brighter by D to the power 2 + slope, with D = sqrt(1 - beta²) / (1 - beta cos A)
  // (Rybicki & Lightman 1979, section 4.9; Blandford & Königl 1979, ApJ 232, 34). A whole burst gains one more power of
  // D, which here comes of itself: its light is traced back to when it left, and that stretches the burst coming at you
  let beta = v.jetv.x;
  let D = climb * sqrt(1.0 - beta * beta) / (1.0 - beta * sign(P.z) * k.z);
  // brightest along the axis, fading to the sides (ASSUMED: nothing across a jet has been resolved); and from a little above the hole
  let across = exp(-x2) / w * 0.5642 * smoothstep(1.6, 4.0, r);
  var o = Jet(vec3f(0.0), 0.0);
  // The steady beam is drawn as bright all the way along. Its measured length grows in step with the wavelength it is
  // observed at (Dhawan et al. 2000): each stretch shines mostly at its own wavelength, longer the farther out, and at
  // that wavelength about as brightly as the rest. A spectrum that flat means the beam is only just see-through at
  // each stretch's own wavelength (Blandford & Königl 1979). So it is drawn that way: looked at from the side, a ray
  // through its middle is stopped to 1/e, and looked along, it is no brighter than its surface, however long it is
  if (v.beam.x > 0.0) {
    o.dim = across * (1.0 - smoothstep(0.35 * v.jetv.y, v.jetv.y, z));
    o.glow = STEADY * (v.beam.x / 0.632 * D * D * o.dim);
  }
  if (v.beam.y > 0.0) {
    var sum = 0.0;
    let kinds = i32(v.jetv.z);
    for (var j = 0; j < kinds; j++) {
      let B = v.burst[j];
      if (z >= B.w) { continue; }
      let step_ = beta * B.z;                           // from one burst to the next, in Rs
      // what is here now left the hole z / beta ago; and the light seen now left here that much earlier again (late). So this is the moment
      // of leaving, counted in this kind's periods
      let x = B.x + B.y - (late + z / beta) / B.z;
      let i = floor(x); let f = x - i;
      let h = fract(sin(i * 12.9898 + f32(j) * 78.233) * 43758.5453);
      // not every period has one, they differ in strength, and none is exactly on time
      let pulse = step(0.38, h) * (0.45 + 0.55 * fract(h * 7.31)) * exp(-pow((f - 0.3 - 0.4 * fract(h * 3.7)) / LASTS, 2.0));
      // bursts too small on the screen to tell apart: their light evened out
      let seen = smoothstep(2.5, 7.0, 2.0 * LASTS * step_ / px);
      // A burst brightens as it opens up and then fades: its whole light falls as its distance to the -1.3 (Rodríguez &
      // Mirabel 1999), and it is spread over a width that grows with the distance, so each part of it by the -2.3
      let z0 = B.w / 9.0;
      let fade = select(pow(z / z0, 1.5), pow(z / z0, -2.3), z > z0) * (1.0 - smoothstep(0.85 * B.w, B.w, z));
      sum += fade * mix(0.0877, pulse, seen);
    }
    // A burst at its brightest is likewise only just see-through, and clears as it opens up and fades: its radio light
    // peaks later at longer wavelengths (Mirabel et al. 1998), as a cloud does that starts opaque (van der Laan 1966,
    // Nature 211, 1131). Once out where it is followed, its spectrum is that of light that gets out freely
    let stops = across * sum;
    o.dim += stops;
    o.glow += BURST * (v.beam.y / 0.632 * pow(D, 2.0 + v.jetw.y) * stops);
  }
  return o;
}
// one step of that along a ray: the light it adds to a pixel, less what the gas in front of it and the jet nearer the
// camera stop. A jet stops only a jet's light: radio waves, where the gas's X-rays and the stars' light pass freely
fn jetAdd(m: ptr<function, March>, j: Jet, h: f32) {
  if (j.dim <= 0.0) { return; }
  let stop = 1.0 - exp(-j.dim * h);
  let e = (*m).through * jetClear * v.jetv.w * j.glow / j.dim * stop;
  (*m).glow += e; jetLit += e.g; jetClear *= 1.0 - stop;
}
// can a ray whose plane leans by this much from the jets' axis (the sine of the angle), and which comes no nearer the
// hole than about b, meet them at all?
fn jetNear(lean: f32, b: f32) -> bool { return abs(lean) < EDGE * (v.beam.w / max(0.55 * b, 1.0) + v.beam.z); }
// how long a step may be at a place: as far as the jets' edge while outside them, a part of their width inside
fn jetStep(P: vec3f, d: vec3f) -> vec2f {
  let z = abs(P.z); let w = v.beam.w + z * v.beam.z;
  let gap = length(P.xy) - EDGE * w;
  let sx = max(length(d.xy), 0.05);
  var h = select(0.4 * w / sx, max(0.9 * gap, 0.2 * w / sx), gap > 0.0);
  // bursts are short along the jet: seen end on, the steps must not straddle them
  if (v.beam.y > 0.0) { h = min(h, max(0.18 * max(z, 4.0), 0.9 * gap)); }
  return vec2f(h, gap);
}
// The jets along a straight stretch of a ray, where the hole's bending no longer shows: from o along d, both in the gas's
// own axes, from t0 to t1 along it in Rs. gone: how far the light has come from the camera at o. base: how late light
// from o is. r0: the camera's distance from the hole when o is the camera itself, else 0
fn jetStraight(m: ptr<function, March>, o: vec3f, d: vec3f, t0: f32, t1: f32, gone: f32, base: f32, r0: f32) {
  // no farther than any of it is drawn
  let ob = dot(o, d); let oc = dot(o, o) - v.jetw.x * v.jetw.x;
  let det = ob * ob - oc;
  if (det <= 0.0) { return; }
  var t = max(t0, -ob - sqrt(det)); let end = min(t1, -ob + sqrt(det));
  for (var i = 0; i < 128; i++) {
    if (t >= end) { break; }
    let P = o + t * d;
    let hs = jetStep(P, d);
    if (hs.y > 0.0) {
      // outside, and leaving both for good
      let rho = max(length(P.xy), 1e-9);
      if (dot(P.xy, d.xy) / rho - EDGE * v.beam.z * abs(d.z) > 0.0) { break; }
    }
    let h = min(hs.x, end - t);
    let tm = t + 0.5 * h; let Pm = o + tm * d;
    var lag = base + tm;
    // light passing the hole is held up a little (Shapiro 1964): by ln((r1 + r2 + R) / (r1 + r2 - R)) Rs / c between two
    // places r1 and r2 from the hole and R apart
    if (r0 > 0.0) { let rp = length(Pm); lag += log((r0 + rp + tm) / max(r0 + rp - tm, 1.0)); }
    jetAdd(m, jetAt(Pm, -d, lag, 1.0, v.screen.w * (gone + tm)), h);
    t += h;
  }
}
// The jets along the bent part of a ray, read from the table: between the angles p0 and p1 from the camera
fn jetBent(m: ptr<function, March>, L: Lane, tc: f32, p0: f32, p1: f32, e1: vec3f, e2: vec3f) {
  var phi = p0;
  let lift = 1.0 / sqrt(1.0 - 1.0 / v.cam.w);
  for (var i = 0; i < 112; i++) {
    if (phi >= p1 - 1e-6 || (*m).through < 0.01) { break; }
    let s = spot(L, phi);
    let u = max(s.u, 1e-7); let r = 1.0 / u;
    let away = cos(phi) * e1 + sin(phi) * e2; let about = cos(phi) * e2 - sin(phi) * e1;
    let wu = slope(L, u);
    // the way the ray runs there, for someone standing still beside it: across by b u sqrt(1 - u), the rest in or out
    let sa = min(L.b * u * sqrt(max(1.0 - u, 0.0)), 1.0);
    let d = s.side * sqrt(1.0 - sa * sa) * away + sa * about;
    let hs = jetStep(r * away, d);
    // one radian of the angle is this far along the ray; and no step takes it more than a quarter nearer or farther
    let per = r * sqrt(wu * wu / (u * u) + 1.0);
    let h = min(min(min(hs.x / per, 0.25 * u / (wu + 1e-9)), 0.2), p1 - phi);
    let pm = phi + 0.5 * h;
    let sm = spot(L, pm);
    let um = max(sm.u, 1e-7); let rm = 1.0 / um;
    let om = cos(pm) * e1 + sin(pm) * e2;
    let Pm = rm * om;
    if (length(Pm.xy) < EDGE * (v.beam.w + abs(Pm.z) * v.beam.z)) {
      let wm = slope(L, um);
      let sm_ = min(L.b * um * sqrt(max(1.0 - um, 0.0)), 1.0);
      let dm = sm.side * sqrt(1.0 - sm_ * sm_) * om + sm_ * (cos(pm) * e2 - sin(pm) * e1);
      let ds = rm * sqrt(wm * wm / (um * um) + 1.0) * h;
      jetAdd(m, jetAt(Pm, -dm, late(sm, tc), sqrt(max(1.0 - um, 0.02)) * lift, v.screen.w * length(Pm - eye)), ds);
    }
    phi += h;
  }
}

@fragment fn fs(in: VOut) -> Out {
  let at = vec2f(in.pos.x / v.screen.x * 2.0 - 1.0, 1.0 - in.pos.y / v.screen.y * 2.0);
  let q = length((at - v.region.xy) * vec2f(v.region.w, 1.0)) / v.region.z;
  eye = disc(v.cam.xyz); jetLit = 0.0; jetClear = 1.0;
  if (q >= 1.0) {
    // out here the hole bends nothing that a pixel could show, and the stars are left as they were drawn. A jet reaches
    // far beyond: it is gathered along the pixel's straight ray
    if (!JETS || v.jetv.w <= 0.0) { discard; }
    let F = aim(in.pos.xy);
    let f1 = eye / v.cam.w; let f2 = disc(F.e2);
    if (!jetNear(f1.x * f2.y - f1.y * f2.x, v.cam.w * F.sa)) { discard; }
    var far = March(vec3f(0.0), 1.0, 0, 0.0, 0.0);
    jetStraight(&far, eye, disc(F.d), 0.0, 1e30, 0.0, -tort(v.cam.w), v.cam.w);
    if (max(far.glow.r, max(far.glow.g, far.glow.b)) <= 0.0) { discard; }
    return Out(vec4f(min(far.glow, vec3f(12.0)), 0.0), vec4f(0.0));
  }
  let gas = KIND;
  // While the camera holds still each frame looks through a different part of the pixel, as far from its middle as the
  // gas there held still the frame before. The stars are always looked at through the middle: they are sharp as drawn
  let held = textureLoad(before, vec2i(in.pos.xy), 0).a;
  let off = v.still.xy * held;
  let S = aim(in.pos.xy);
  var R = S;
  let moved = gas > 0.5 && (off.x != 0.0 || off.y != 0.0);
  if (moved) { R = aim(in.pos.xy + off); }
  var sides: Pair; var sided = false;   // the two rays that span the pixel, through its middle: for the stars
  var m = March(vec3f(0.0), 1.0, i32(v.tune.x), 0.0, 0.0);
  var calm = 0.0;
  if (gas > 0.5) {
    // from here on in the gas's own axes: its plane is z = 0 there
    let e1 = eye / v.cam.w; let e2 = disc(R.e2); let r0 = v.cam.w;
    let lam = -(r0 * R.sa / sqrt(1.0 - 1.0 / r0)) * (e1.x * e2.y - e1.y * e2.x);   // gas goes round with +z; the light travels against the traced ray
    // the gas lies about z = 0: the ray's plane cuts that at these angles, half a turn apart
    var cut = atan2(-e1.z, e2.z);
    if (cut <= 0.0) { cut += PI; }
    let tilt = sqrt(e1.z * e1.z + e2.z * e2.z);                  // the sine of the angle between the two planes
    let skim = select(0.0, 1.0 - smoothstep(0.03, 0.14, abs(dot(R.d, v.az.xyz))), gas < 1.5);
    let deep = gas > 1.5 || skim > 0.0;
    // gas with depth lies within this angle of each cut: the bank's 0.036 or the flow's 0.42 either side of the plane.
    // It is followed along the pixel's middle ray; the thin disc is met by the two rays that span the pixel
    var C: Lane; var tC = 0.0; var hw = 0.0;
    if (deep) { C = lane(R.sa, R.ca); tC = clock(C); hw = asin(min(select(0.036, 0.42, gas > 1.5) / max(tilt, 1e-6), 1.0)); }
    var A: Lane; var B: Lane; var tA = 0.0; var tB = 0.0;
    if (gas < 1.5) { let P = pair(R); A = P.A; B = P.B; tA = clock(A); tB = clock(B); if (!moved) { sides = P; sided = true; } }
    let uOut = 1.0 / v.gas.w; let uIn = 1.0 / max(v.gas.z - 1.0, 1.1);
    let dice = vec2f(12.9898, 78.233);
    // the first step into the thick flow is a different length for each pixel so no rings show; and, where the flow
    // holds still enough for frames to be laid over each other, a different length each frame, which evens it out
    let roll = mix(fract(sin(dot(in.pos.xy, dice)) * 43758.5453), fract(sin(dot(in.pos.xy + vec2f(v.still.w), dice)) * 43758.5453), held);
    // #101, the jets. Their light is gathered along the pixel's middle ray, in the order the ray meets things: straight
    // from the camera in to where the bending begins to show, then along the bent path between one crossing of the
    // disc's plane and the next, so that the disc hides what is behind it and not what is in front, then straight again
    // on the way out
    var J: Lane; var tJ = 0.0; var jAt = 0.0; var jTo = -1.0; var jOut = false;
    if (JETS && v.jetv.w > 0.0) {
      let bj = r0 * R.sa / sqrt(1.0 - 1.0 / r0);
      if (jetNear(e1.x * e2.y - e1.y * e2.x, bj)) {
        let dG = disc(R.d);
        if (bj >= REACHJET || (r0 > REACHJET && R.ca >= 0.0)) {
          // it never comes near enough for the bending to show in a jet
          jetStraight(&m, eye, dG, 0.0, 1e30, 0.0, -tort(r0), r0);
        } else {
          J = lane(R.sa, R.ca); tJ = clock(J);
          let dip = asin(min(bj / REACHJET, 1.0));
          if (r0 > REACHJET) {
            jetStraight(&m, eye, dG, 0.0, -r0 * R.ca - sqrt(max(REACHJET * REACHJET - r0 * r0 * R.sa * R.sa, 0.0)), 0.0, -tort(r0), r0);
            jAt = max(atan2(R.sa, R.ca) - PI + dip, 0.0);
          }
          jOut = J.gone > 0.5;
          jTo = select(J.end, max(J.end - dip, jAt), jOut);
        }
      }
    }
    for (var k = -1; k < 6; k++) {
      let phi = cut + f32(k) * PI;
      if (m.through < 0.01) { break; }
      if (jTo > jAt && phi > jAt) { let to = min(phi, jTo); jetBent(&m, J, tJ, jAt, to, e1, e2); jAt = to; }
      if (gas > 1.5) {
        // a ray whose plane lies within the flow is among the gas all the way: one stretch
        if (hw > 0.5 * PI - 1e-4) { flow(&m, C, tC, C.zone.x, C.zone.y, e1, e2, lam, 0.2 + 0.8 * roll); break; }
        // any other is among it to either side of each crossing of the flow's plane
        if (phi - hw > C.zone.y) { break; }
        let p0 = max(phi - hw, C.zone.x); let p1 = min(phi + hw, C.zone.y);
        if (p1 > p0) { flow(&m, C, tC, p0, p1, e1, e2, lam, 0.2 + 0.8 * fract(roll + f32(k) * 0.618)); }
        continue;
      }
      // on while either ray is among the gas; and, if the critical ray is inside the pixel, through the rings inside it
      if (phi > select(max(A.zone.y, B.zone.y), 1e9, A.kind != B.kind) && (skim <= 0.0 || phi > C.zone.y)) { break; }
      if (k >= 0) {
        // the thin disc where the pixel's two rays cross its plane
        let a = reach(A, phi, tA); let c = reach(B, phi, tB);
        let p = cos(phi) * e1 + sin(phi) * e2;
        var s = vec4f(0.0);
        // how much of the disc, in and out, the pixel covers. In the first image that is a sliver; where the bending
        // squeezes the disc into rings it is much or all of it, and more when one of the two rays has already left
        // or fallen in
        var wide = 0.0; var fine = 0.0;
        if (a.z * c.z > 0.5) { wide = abs(1.0 / max(a.x, 1e-6) - 1.0 / max(c.x, 1e-6)); fine = smoothstep(1.0, 3.0, wide); }
        else if (a.z + c.z > 0.5 || A.kind != B.kind) { fine = 1.0; }
        if (k == 0) { fine = 0.0; }
        if (fine < 1.0 && a.z + c.z > 0.5) {
          // a pixel that sees a small part of the disc: one look at its middle
          let u = (a.x * a.z + c.x * c.z) / (a.z + c.z);
          if (u > uOut && u < uIn) {
            let r = 1.0 / u; let far = length(r * p - eye);
            let look = thin(r, atan2(p.y, p.x), lam, far, wide, v.screen.z - (a.y * a.z + c.y * c.z) / (a.z + c.z) * ${wf(SLOW.thin)}) * (1.0 - fine);
            s += look;
            // how many pixels a frame the gas moves there
            let drift = 0.78 * pow(3.0 / r, 1.5) * r * v.still.z / (v.screen.w * far);
            calm += m.through * look.a * clamp(1.0 - drift / 1.5, 0.0, 1.0);
          }
        }
        if (fine > 0.0) {
          if (A.b > B.b) { s += rings(A, B, a, c, phi, p, lam, uOut, uIn, ${wf(SLOW.thin)}) * fine; }
          else { s += rings(B, A, c, a, phi, p, lam, uOut, uIn, ${wf(SLOW.thin)}) * fine; }
        }
        m.glow += m.through * s.rgb; m.through *= 1.0 - s.a;
      }
      if (skim > 0.0) {
        var p0 = max(phi, C.zone.x); var p1 = min(phi + min(hw, 0.5 * PI), C.zone.y);
        if (p1 > p0) { bank(&m, C, tC, p0, p1, e1, e2, lam, skim); }
        p0 = max(phi + PI - min(hw, 0.5 * PI), C.zone.x); p1 = min(phi + PI, C.zone.y);
        if (p1 > p0) { bank(&m, C, tC, p0, p1, e1, e2, lam, skim); }
      }
    }
    if (gas > 1.5) { calm = m.calm / max(m.lum, 1e-9) * smoothstep(0.0, 0.02, m.lum * v.gas.x); }
    if (JETS) {
      if (jTo > jAt && m.through > 0.01) { jetBent(&m, J, tJ, jAt, jTo, e1, e2); }
      if (jOut && m.through > 0.01) {
        // on from where the table leaves it, along the line it ends up on
        let left = spot(J, jTo);
        let there = (cos(jTo) * e1 + sin(jTo) * e2) / max(left.u, 1e-7);
        jetStraight(&m, there, cos(J.end) * e1 + sin(J.end) * e2, 0.0, 1e30, length(there - eye), late(left, tJ), 0.0);
      }
      // bursts move: where they are in the pixel, a frame stands alone and is not laid over the last ones
      if (v.beam.y > 0.0) { calm *= 1.0 - smoothstep(0.0, 0.03, jetLit); }
    }
  }
  var back = vec3f(0.0);
  if (m.through > 0.01) {
    if (!sided) { sides = pair(S); }
    back = starlight(S, sides, q) * m.through;
  }
  return Out(vec4f(min(m.glow, vec3f(12.0)), clamp(calm, 0.0, 1.0)), vec4f(back, 1.0));
}
`;

// The six pictures of the sky at half the size, and half again: what `gather` reads. They are read and written as light
// (an sRGB view of the same pixels), not as screen values: a lone star among dark pixels would otherwise all but vanish
const SMALLER = FULL + /* wgsl */`
@group(0) @binding(0) var src: texture_2d<f32>;
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let p = vec2i(in.pos.xy) * 2;
  return vec4f((textureLoad(src, p, 0).rgb + textureLoad(src, p + vec2i(1, 0), 0).rgb + textureLoad(src, p + vec2i(0, 1), 0).rgb + textureLoad(src, p + vec2i(1, 1), 0).rgb) * 0.25, 1.0);
}`;
// Still frames: this frame's gas laid over the last ones, where it holds still enough on the screen for that not to smear it
const BLEND = FULL + /* wgsl */`
@group(0) @binding(0) var now: texture_2d<f32>;
@group(0) @binding(1) var last: texture_2d<f32>;
@group(0) @binding(2) var<uniform> keep: vec4f;   // x: how much of the frames before stays, where the gas is quite still
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let n = textureLoad(now, vec2i(in.pos.xy), 0);
  return vec4f(mix(n.rgb, textureLoad(last, vec2i(in.pos.xy), 0).rgb, keep.x * n.a), n.a);
}`;

// bloom: the bright gas halved down a few times and added back up, each size wider and softer than the last
const DOWN = FULL + /* wgsl */`
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var s: sampler;
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let t = 1.0 / vec2f(textureDimensions(src));
  var c = textureSampleLevel(src, s, in.uv, 0.0).rgb * 0.125;
  for (var i = 0; i < 4; i++) {
    let k = vec2f(select(-1.0, 1.0, (i & 1) == 1), select(-1.0, 1.0, (i & 2) == 2));
    c += min(textureSampleLevel(src, s, in.uv + k * t, 0.0).rgb, vec3f(60.0)) * 0.125;
    c += min(textureSampleLevel(src, s, in.uv + k * t * 2.0, 0.0).rgb, vec3f(60.0)) * 0.03125;
    let a = select(vec2f(k.x, 0.0), vec2f(0.0, k.x), i > 1) * 2.0;
    c += min(textureSampleLevel(src, s, in.uv + a * t, 0.0).rgb, vec3f(60.0)) * 0.0625;
  }
  return vec4f(c, 1.0);
}`;
const UP = FULL + /* wgsl */`
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var s: sampler;
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let t = 1.0 / vec2f(textureDimensions(src));
  var c = textureSampleLevel(src, s, in.uv, 0.0).rgb * 0.25;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    if (x == 0 && y == 0) { continue; }
    c += textureSampleLevel(src, s, in.uv + vec2f(f32(x), f32(y)) * t, 0.0).rgb * select(0.0625, 0.125, x == 0 || y == 0);
  } }
  return vec4f(c * 0.72, 1.0);   // each wider glow fainter than the one inside it, so the shadow stays dark
}`;
const FINISH = FULL + /* wgsl */`
@group(0) @binding(0) var sky: texture_2d<f32>;
@group(0) @binding(1) var glow: texture_2d<f32>;
@group(0) @binding(2) var back: texture_2d<f32>;
@group(0) @binding(3) var bloom: texture_2d<f32>;
@group(0) @binding(4) var s: sampler;
const v = vec2f(0.045, 0.0);
fn lin(c: vec3f) -> vec3f { return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045)); }
fn srgb(c: vec3f) -> vec3f { return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, 12.92 * c, c <= vec3f(0.0031308)); }
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let g = textureSampleLevel(glow, s, in.uv, 0.0);
  let b = textureSampleLevel(back, s, in.uv, 0.0);
  let far = textureSampleLevel(sky, s, in.uv, 0.0).rgb;
  let under = mix(far, b.rgb, b.a);
  let e = g.rgb + textureSampleLevel(bloom, s, in.uv, 0.0).rgb * v.x;
  // the colour holds as the gas brightens, and only the very brightest runs to white
  let top = max(max(e.r, max(e.g, e.b)), 1e-6);
  let m = mix(e / top, vec3f(1.0), smoothstep(1.6, 9.0, top) * 0.85) * (1.0 - exp(-top));
  let o = 1.0 - (1.0 - lin(under)) * (1.0 - m);
  let n = fract(sin(dot(in.pos.xy, vec2f(12.9898, 78.233))) * 43758.5453) - 0.5;   // no bands in the dark glow
  return vec4f(srgb(o) + n / 255.0 * step(0.0005, m.r), 1.0);
}`;

// a tile of cloudy grain (r) and threads (g) that repeats without a seam, with its smaller copies. It takes some tens of
// milliseconds to work out, so it stops between its parts to let the page draw
async function grainTile(device: GPUDevice, rest: () => Promise<void>) {
  const N = 512, levels = 8;
  let seed = 20261221;
  const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  const layer = (cells: number) => {
    const g = Float32Array.from({ length: cells * cells }, rnd), out = new Float32Array(N * N), k = cells / N;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const fx = x * k, fy = y * k, ix = Math.floor(fx), iy = Math.floor(fy), jx = (ix + 1) % cells, jy = (iy + 1) % cells;
      let u = fx - ix, w = fy - iy; u = u * u * u * (u * (u * 6 - 15) + 10); w = w * w * w * (w * (w * 6 - 15) + 10);
      out[y * N + x] = (g[iy * cells + ix] * (1 - u) + g[iy * cells + jx] * u) * (1 - w) + (g[jy * cells + ix] * (1 - u) + g[jy * cells + jx] * u) * w;
    }
    return out;
  };
  const oct: Float32Array[] = [];
  for (const cells of [8, 16, 32, 64, 128]) { oct.push(layer(cells)); await rest(); }
  let px = new Float32Array(N * N * 2);
  for (let i = 0; i < N * N; i++) {
    let a = 0, b = 0, w = 0.5, t = 0;
    for (const o of oct) { a += o[i] * w; b += (1 - Math.abs(2 * o[i] - 1)) * w; t += w; w *= 0.55; }
    px[i * 2] = Math.max(0, Math.min(1, (a / t - 0.5) * 2.1 + 0.5));
    px[i * 2 + 1] = Math.max(0, Math.min(1, (b / t - 0.55) * 2.4 + 0.5));
  }
  await rest();
  const tex = device.createTexture({ size: [N, N], format: "rg8unorm", mipLevelCount: levels, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  for (let l = 0, n = N; l < levels; l++, n >>= 1) {
    const bytes = new Uint8Array(n * n * 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.round(px[i] * 255);
    device.queue.writeTexture({ texture: tex, mipLevel: l }, bytes, { bytesPerRow: n * 2 }, [n, n]);
    const m = n >> 1, next = new Float32Array(m * m * 2);
    for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) for (let c = 0; c < 2; c++) {
      const i = (2 * y * n + 2 * x) * 2 + c;
      next[(y * m + x) * 2 + c] = (px[i] + px[i + 2] + px[i + n * 2] + px[i + n * 2 + 2]) / 4;
    }
    px = next;
    await rest();
  }
  return tex;
}

export function createBlackHoles(ctx: Ctx) {
  const { device, cam } = ctx;
  const phone = matchMedia("(pointer: coarse)").matches;
  // How sharply it is traced at most, as a share of the screen's pixels, for a hole with no gas, a thin disc and a
  // thick flow. The thick flow is soft and costs the most, so it is traced coarser everywhere. A phone traced 0.6 of
  // its pixels in 1.2 whatever the hole; reading the paths from the table costs less, and that is spent on sharpness
  // for as long as a frame costs no more than it did (#87 has the measurements)
  const SHARP = phone ? [1, 0.7, 0.6] : [1, 1, 0.6];
  const STILL = 32;   // how many still frames are laid over each other where the gas holds still
  const holes: Hole[] = [];
  objectsReady.then((o) => {
    holes.push({ name: "Sagittarius A*", c: SGR_AT, mass: SGR_MASS, rs: SGR_MASS * RS_KM * KM_PC, gas: 2, row: null, sep: 0, refined: true, axis: [0, 0, 1], jet: null });
    for (const b of o.black_holes) {
      if (!b.mass) continue;
      // how far apart it and its star are, from the orbit's length and the hole's mass (Kepler's third law; the star's
      // own mass is not in the table, and leaving it out makes this a few percent short)
      const sep = b.period ? Math.cbrt(b.mass * (b.period / 365.25) ** 2) * AU_PC : 0;
      const jet = JETS[b.name] ?? null;
      holes.push({ name: b.name, c: b.c, mass: b.mass, rs: b.mass * RS_KM * KM_PC, gas: b.xray ? 1 : 0, row: b.row, sep, refined: b.row === null || !sep,
        axis: jet ? jetAxis(b.c, jet) : [0, 0, 1], jet });
    }
  });
  // #101, a prototype: how the jets are drawn. `?jets=off|A|B|C` in the address, and the J key steps through them
  //   A  the steady beam alone: nothing in it moves
  //   B  the steady beam and the two kinds of burst that are measured, small ones every half hour and large ones every 25 days
  //   C  no steady beam: bursts of every size, each kind four times as far apart as the one before. ASSUMED between and
  //      below the two measured kinds, so that the jet is seen to move at every distance, also from beside the hole
  const TAKES = ["off", "A", "B", "C"] as const;
  type Take = typeof TAKES[number];
  const asked = (new URLSearchParams(location.search).get("jets") ?? "A").toUpperCase();
  let take: Take = TAKES.find((t) => t.toUpperCase() === asked) ?? "A";
  const jetOf = (h: Hole | null) => h && h.jet && take !== "off" ? h.jet : null;
  // The jets' clock, in Rs / c. Beside the hole it runs with the gas's: one Rs / c of light's travel is SLOW.thin seconds
  // of the picture. A jet is millions to billions of times longer than the hole is wide, and at that pace nothing along
  // it would be seen to move in a lifetime. So from where a flight ends (22 Rs) outward the clock runs faster in step
  // with the camera's distance: light always takes the same four seconds to come from the hole to the camera. Speeds
  // stay what they are beside light's; only how long a second of the picture is changes with the distance
  let jetClock = 4.1e12, jetHeld = false;
  const JET_PACE = 22;
  const FAR_PC = 0.8;                  // past this from the hole its jets are not drawn: the longest is under 60 pixels long from there
  const jetShows = (d: number) => 1 - smooth(0.3, FAR_PC, d);

  // ---------- the camera, held exactly near a hole ----------
  // The offset is the truth and the camera's place from the Sun is worked out from it, never the other way round: 770 pc
  // out, numbers from the Sun come in steps of 3.5 km, more than a frame of flight close to a small hole. Adding the
  // flight to both let the two drift apart, and every 90 km or so the view jumped by all of it (owner, 2026-12-21)
  let near: Hole | null = null, rel: V3 = [0, 0, 0], put: V3 = [NaN, 0, 0];
  const same = (a: V3, b: V3) => a === b || (a[0] === b[0] && a[1] === b[1] && a[2] === b[2]);
  const holeAt = (T: V3) => holes.find((h) => same(h.c, T)) ?? null;
  // from a point to the camera
  function off(T: V3): V3 { return near && same(near.c, T) ? [...rel] as V3 : sub3(cam.pos, T); }
  // put the camera at an offset from a point
  function place(T: V3, d: V3) {
    const h = holeAt(T);
    if (h && len3(d) < 1) { near = h; rel = [...d] as V3; }
    cam.pos = add3(T, d);
    if (h && h === near) put = [...cam.pos] as V3;
  }
  function move(d: V3) {
    adopt();
    if (near) { rel = add3(rel, d); cam.pos = add3(near.c, rel); put = [...cam.pos] as V3; } else cam.pos = add3(cam.pos, d);
  }
  // anything that wrote cam.pos itself (a view, a flight elsewhere) wins over the offset
  function adopt() { if (near && !same(cam.pos, put)) { rel = sub3(cam.pos, near.c); put = [...cam.pos] as V3; } }
  // once a frame, after everything that moves the camera
  function sync() {
    adopt();
    let best: Hole | null = null, bd = Infinity;
    for (const h of holes) {
      const d = h === near ? len3(rel) : len3(sub3(cam.pos, h.c));
      if (d < 1 && (d / h.rs < NEAR_RS * 10 || (jetOf(h) && d < FAR_PC)) && d < bd) { best = h; bd = d; }
    }
    if (best !== near) { near = best; scale = 1; ms = held = 0; if (near) { rel = sub3(cam.pos, near.c); put = [...cam.pos] as V3; } }
    if (near && len3(rel) < CLOSEST * near.rs) { rel = mul3(len3(rel) > 0 ? norm3(rel) : [-1, 0, 0], CLOSEST * near.rs); cam.pos = add3(near.c, rel); put = [...cam.pos] as V3; }
  }

  // A hole whose companion is a star of the atlas was placed on that star, where its distance is measured. The two are
  // an orbit apart, so the hole steps aside from the star by that much, on the Sun's side of it. Cygnus X-1 stays where
  // its radio parallax puts it: Gaia puts its star some 200 pc nearer, so the atlas does not draw the two together.
  let asking = false;
  async function refine() {
    const todo = holes.filter((h) => !h.refined && h.row !== null && h.row < ctx.loaded());
    if (!todo.length || asking) return;
    asking = true;
    const buf = device.createBuffer({ size: todo.length * 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = device.createCommandEncoder();
    todo.forEach((h, i) => enc.copyBufferToBuffer(ctx.stars, h.row! * 16, buf, i * 16, 16));
    device.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const p = new Float32Array(buf.getMappedRange().slice(0)); buf.destroy();
    todo.forEach((h, i) => {
      const star: V3 = [p[i * 4], p[i * 4 + 1], p[i * 4 + 2]], a = Math.atan2(star[1], star[0]) + STAR_ASIDE;
      h.refined = true;
      if (len3(sub3(star, h.c)) > 1) return;
      const at = sub3(star, [Math.cos(a) * h.sep, Math.sin(a) * h.sep, 0]);
      h.c[0] = at[0]; h.c[1] = at[1]; h.c[2] = at[2];
      if (h === near) put = [NaN, 0, 0];   // it moved, the camera did not: the offset is taken again
    });
    asking = false;
  }

  // ---------- the GPU side, made the first time a hole is near ----------
  type Size = { w: number; h: number; W: number; H: number; sky: GPUTexture; now: GPUTexture; kept: GPUTexture[]; back: GPUTexture; bloom: GPUTexture[];
    at: number;   // which of the two kept pictures of the gas is the last frame's
    traceBG: GPUBindGroup[]; blendBG: GPUBindGroup[]; firstBG: GPUBindGroup[]; downBG: GPUBindGroup[]; upBG: GPUBindGroup[]; finishBG: GPUBindGroup[] };
  let gpu: ReturnType<typeof makeGpu> | null = null, size: Size | null = null;
  // The programs, the grain and the table of light paths are made in the background as the atlas opens, a few
  // milliseconds at a time. Made the first time a hole came near, they stopped the page for up to a second in the
  // middle of the flight there
  const HDR: GPUTextureFormat = "rgba16float", LIT = (ctx.format + "-srgb") as GPUTextureFormat;
  const pipe = (code: string, formats: GPUTextureFormat[], add = false, layout: GPUPipelineLayout | "auto" = "auto") => {
    const m = device.createShaderModule({ code });
    return device.createRenderPipelineAsync({ layout, vertex: { module: m, entryPoint: "vs" }, fragment: { module: m, entryPoint: "fs",
        targets: formats.map((format) => ({ format, ...(add ? { blend: { color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "one", dstFactor: "one" } } as GPUBlendState } : {}) })) },
        primitive: { topology: "triangle-list" } });
  };
  const rest = () => new Promise<void>((go) => setTimeout(go));
  // what the trace programs read: the same for all three, so one set of bind groups serves whichever hole is near
  const float = (binding: number, viewDimension: GPUTextureViewDimension = "2d", sampleType: GPUTextureSampleType = "float"): GPUBindGroupLayoutEntry =>
    ({ binding, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType, viewDimension } });
  const sampler = (binding: number): GPUBindGroupLayoutEntry => ({ binding, visibility: GPUShaderStage.FRAGMENT, sampler: {} });
  const traceGroup = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: {} }, float(1), float(2, "2d-array"), sampler(3), float(4), sampler(5),
    float(6, "2d-array"), float(7, "2d", "unfilterable-float"), sampler(8), float(9, "2d", "unfilterable-float"), float(10, "2d-array")] });
  const traceLayout = device.createPipelineLayout({ bindGroupLayouts: [traceGroup] });
  let made: { trace: GPURenderPipeline[]; down: GPURenderPipeline; up: GPURenderPipeline; finish: GPURenderPipeline; smaller: GPURenderPipeline; blend: GPURenderPipeline;
    grain: GPUTexture; table: Paths; paths: GPUTexture } | null = null;
  // the table of light paths as a texture, sent a slice at a time: all 5 MB at once held the page up for a frame
  async function sendPaths(table: Paths) {
    const paths = device.createTexture({ size: [PATHS.ACROSS, PATHS.DOWN, 2], format: "rgba16float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    const row = PATHS.ACROSS * 8, some = 128;
    for (let layer = 0; layer < 2; layer++) for (let y = 0; y < PATHS.DOWN; y += some) {
      const n = Math.min(some, PATHS.DOWN - y);
      device.queue.writeTexture({ texture: paths, origin: [0, y, layer] }, table.paths, { offset: (layer * PATHS.DOWN + y) * row, bytesPerRow: row }, [PATHS.ACROSS, n]);
      await rest();
    }
    return paths;
  }
  // the fourth is the thin disc with jets (#101): the three others are as they were
  Promise.all([Promise.all(([0, 1, 2, 1] as Gas[]).map((kind, k) => pipe(trace(kind, k === 3), [HDR, "rgba8unorm"], false, traceLayout))), pipe(DOWN, [HDR]), pipe(UP, [HDR], true), pipe(FINISH, [ctx.format]), pipe(SMALLER, [LIT]), pipe(BLEND, [HDR]),
    grainTile(device, rest), bakePaths(rest).then(async (table) => ({ table, paths: await sendPaths(table) }))])
    .then(([trace, down, up, finish, smaller, blend, grain, lit]) => { made = { trace, down, up, finish, smaller, blend, grain, ...lit }; })
    .catch((e) => console.error("black holes:", e));
  function makeGpu() {
    const N = phone ? 1536 : 2048, levels = 6, m = made!;
    // the six pictures, each with smaller copies of itself: light the hole squeezes thin is read from those
    const around = device.createTexture({ size: [N, N, 6], format: ctx.format, viewFormats: [LIT], mipLevelCount: levels, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
    const one = (k: number, l: number, format: GPUTextureFormat) => around.createView({ format, dimension: "2d", baseArrayLayer: k, arrayLayerCount: 1, baseMipLevel: l, mipLevelCount: 1 });
    const faces = FACES.map((_, k) => one(k, 0, ctx.format)), lit = FACES.map((_, k) => Array.from({ length: levels }, (_, l) => one(k, l, LIT)));
    const light = device.createBuffer({ size: N * N * 12, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const frame = device.createBuffer({ size: 208, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const sprites = device.createBuffer({ size: 16 + 64 * 48, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const b = (binding: number, buffer: GPUBuffer) => ({ binding, resource: { buffer } });
    // the line of the table of light paths that belongs to the camera's present distance
    const rows = device.createTexture({ size: [PATHS.LINE, 2], format: "rgba32float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    return {
      N, levels, around, faces, lit, light, frame, sprites, rows, ...m,
      smallerBG: lit.map((ls) => ls.slice(0, -1).map((view) => device.createBindGroup({ layout: m.smaller.getBindGroupLayout(0), entries: [{ binding: 0, resource: view }] }))),
      view: device.createBuffer({ size: 496, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
      keep: device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
      clamp: device.createSampler({ magFilter: "linear", minFilter: "linear" }),
      wrap: device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", addressModeU: "repeat", addressModeV: "repeat" }),
      fine: device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", maxAnisotropy: 16 }),
      splatBG: device.createBindGroup({ layout: ctx.splat.getBindGroupLayout(0), entries: [b(0, frame), b(1, ctx.stars), b(2, light), b(3, ctx.colours), b(4, ctx.hues), b(5, sprites)] }),
      toneBG: device.createBindGroup({ layout: ctx.tone.getBindGroupLayout(0), entries: [b(0, frame), b(1, light)] }),
      spriteBG: device.createBindGroup({ layout: ctx.sprite.getBindGroupLayout(0), entries: [b(0, frame), b(1, sprites)] }),
      query: ctx.timed ? device.createQuerySet({ type: "timestamp", count: 2 }) : null,
      qBuf: ctx.timed ? device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }) : null,
      qRead: ctx.timed ? device.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }) : null,
    };
  }
  function dropSize() { if (size) { for (const t of [size.sky, size.now, ...size.kept, size.back, ...size.bloom]) t.destroy(); size = null; } }
  // how sharply it is traced: as sharply as its kind allows, and less when a frame takes too long
  let scale = 1, ms = 0, reading = false, held = 0;
  const sharp = () => Math.min(scale, SHARP[near?.gas ?? 0]);
  function makeSize(W: number, H: number) {
    const w = Math.max(2, Math.round(W * sharp())), h = Math.max(2, Math.round(H * sharp()));
    if (size && size.W === W && size.H === H && size.w === w && size.h === h) return size;
    dropSize();
    const g = gpu!;
    const tex = (tw: number, th: number, format: GPUTextureFormat) => device.createTexture({ size: [tw, th], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
    // the gas is drawn into `now` and laid over the last frame's while the camera holds still, or straight into the
    // other kept picture while it moves
    const sky = tex(W, H, ctx.format), now = tex(w, h, HDR), kept = [tex(w, h, HDR), tex(w, h, HDR)], back = tex(w, h, "rgba8unorm");
    const bloom: GPUTexture[] = [];
    // from half a fixed height down, so the glow is as wide on every screen
    for (let k = 0, bh = Math.min(h, 1024) >> 1; k < 7 && bh >= 6; k++, bh >>= 1) bloom.push(tex(Math.max(2, Math.round(bh * W / H)), bh, HDR));
    const pair = (p: GPURenderPipeline, t: GPUTexture) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: t.createView() }, { binding: 1, resource: g.clamp }] });
    const bind = (layout: GPUBindGroupLayout, entries: GPUBindingResource[]) => device.createBindGroup({ layout, entries: entries.map((resource, binding) => ({ binding, resource })) });
    const group = (p: GPURenderPipeline, entries: GPUBindingResource[]) => bind(p.getBindGroupLayout(0), entries);
    size = { w, h, W, H, sky, now, kept, back, bloom, at: 0,
      traceBG: kept.map((last) => bind(traceGroup, [{ buffer: g.view }, sky.createView(), g.around.createView({ dimension: "2d-array" }), g.clamp, g.grain.createView(), g.wrap,
        g.paths.createView({ dimension: "2d-array" }), g.rows.createView(), g.fine, last.createView(), g.around.createView({ format: LIT, dimension: "2d-array" })])),
      blendBG: kept.map((last) => group(g.blend, [now.createView(), last.createView(), { buffer: g.keep }])),
      firstBG: kept.map((t) => pair(g.down, t)), downBG: bloom.slice(0, -1).map((t) => pair(g.down, t)), upBG: bloom.slice(1).map((t) => pair(g.up, t)),
      finishBG: kept.map((t) => group(g.finish, [sky.createView(), t.createView(), back.createView(), bloom[0].createView(), g.clamp])) };
    return size;
  }

  // the six pictures of the sky, one a frame, taken again when what they show has changed
  let face = 0, faceKey = "", faceAt: V3 = [0, 0, 0], have = false;
  function lookRound(enc: GPUCommandEncoder, frame: ArrayBuffer, gx: number, gy: number) {
    const g = gpu!, f = new Float32Array(frame), i = new Uint32Array(frame);
    // [19] exposure, [24] the slider, [25] what colour means, [48] how many stars
    const key = [near!.name, Math.round(Math.log2(f[19]) * 12), i[24], i[25], i[48] >> 18, ctx.map()?.shows()].join();
    if (key !== faceKey || len3(sub3(rel, faceAt)) > near!.rs * 2000) {
      if (!faceKey.startsWith(near!.name + ",")) have = false;
      faceKey = key; faceAt = [...rel] as V3; face = 0;
    }
    if (face >= 6) return;
    const F = FACES[face], out = frame.slice(0), o = new Float32Array(out);
    const high: V3 = [f[16], f[17], f[18]], low = sub3(cam.pos, high), n = 1e-6;
    // the frame's own projection with this face's axes, a square 90 degree view
    const m = [F.r, F.u, mul3(F.f, -1)], t = low.map((x) => -x) as V3, tr = m.map((a) => dot3(a, t));
    for (let c = 0; c < 4; c++) {
      const x = c < 3 ? m[0][c] : tr[0], y = c < 3 ? m[1][c] : tr[1], z = c < 3 ? m[2][c] : tr[2];
      o[c * 4] = x; o[c * 4 + 1] = y; o[c * 4 + 2] = c < 3 ? 0 : n; o[c * 4 + 3] = -z;
    }
    o[20] = o[21] = g.N; o[35] = 1; new Uint32Array(out)[51] = 0xffffffff;   // [51]: the star star.ts draws, in the frame itself only
    // these pictures are coarser than the screen, so each of their pixels gathers more sky: evened out, or a seam shows
    o[19] = f[19] * (g.N / (2 * f[21] / 2 * f[35])) ** 2;
    o.set([...F.r, low[0], ...F.u, low[1], ...F.f, low[2]], 36);
    device.queue.writeBuffer(g.frame, 0, out);
    enc.clearBuffer(g.light); enc.clearBuffer(g.sprites);
    const map = ctx.map()?.round(enc, g) ?? null;
    const cp = enc.beginComputePass(); if (map) map.splat(cp); else { cp.setPipeline(ctx.splat); cp.setBindGroup(0, g.splatBG); } cp.dispatchWorkgroups(gx, gy); cp.end();
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: g.faces[face], loadOp: "clear", storeOp: "store" }] });
    if (!map?.tone(rp)) { rp.setPipeline(ctx.tone); rp.setBindGroup(0, g.toneBG); rp.draw(3); }
    if (i[31]) { rp.setPipeline(ctx.sprite); rp.setBindGroup(0, g.spriteBG); rp.draw(6, 64); }
    rp.end();
    for (let l = 1; l < g.levels; l++) {
      const sp = enc.beginRenderPass({ colorAttachments: [{ view: g.lit[face][l], loadOp: "clear", storeOp: "store" }] });
      sp.setPipeline(g.smaller); sp.setBindGroup(0, g.smallerBG[face][l - 1]); sp.draw(3); sp.end();
    }
    if (++face === 6) have = true;
  }

  // the radius on screen, in CSS pixels, of the ring a point of light straight behind the hole becomes
  const focal = () => ctx.height() / 2 / Math.tan(cam.fov / 2);
  function ringPx() { return near ? Math.sqrt(2 * near.rs / Math.max(len3(rel), 1e-30)) * focal() : 0; }
  const veil = () => { const m = Math.min(ctx.width(), ctx.height()); return smooth(0.08 * m, 0.24 * m, ringPx()); };

  const T0 = performance.now();
  // Still frames: how many frames the camera has now held still, what it looked like the frame before, and how long a
  // frame takes. Each still frame looks through a different part of every pixel (the Halton sequence, bases 2 and 3)
  let quiet = 0, drew = false, pose: number[] = [], posed: Size | null = null, pace = 1 / 60, last = T0, lineFor = NaN;
  const halton = (i: number, base: number) => { let f = 1, x = 0; for (; i > 0; i = Math.floor(i / base)) { f /= base; x += f * (i % base); } return x; };
  // true while a hole is near enough for its bent light to show. The frame's stars then go to sky() and not the canvas
  function begin(enc: GPUCommandEncoder, frame: ArrayBuffer, gx: number, gy: number, W: number, H: number): GPUTextureView | null {
    void refine();
    // a jet reaches far beyond where the bent light shows: while one is drawn, this stays on
    const jet = jetOf(near), shows = jet ? jetShows(len3(rel)) : 0;
    if (!near || (ringPx() < 0.7 && !(shows > 0))) return null;
    const { f, r, u } = ctx.basis();
    const to = mul3(rel, -1 / near.rs), d = len3(to), z = dot3(to, f);
    const th = Math.tan(cam.fov / 2), aspect = W / H;
    // beyond this many Rs a ray bends by less than a fifth of a pixel
    const reach = 2 / (0.2 * 2 * th / H) / d;
    let region = [0, 0, 1e6, aspect], box: [number, number, number, number] | null = null;
    if (reach < 0.5) {
      if (z <= 0 && !jet) return null;
      const x = dot3(to, r) / z / (th * aspect), y = dot3(to, u) / z / th, R = reach / th;
      if (!jet && (Math.abs(x) - R / aspect > 1 || Math.abs(y) - R > 1)) return null;
      // with a jet the whole screen is gone over: it may cross any of it, the hole itself behind the camera or not
      region = z > 0 ? [x, y, R, aspect] : [99, 99, 1e-6, aspect]; box = jet ? null : [x - R / aspect, -y - R, x + R / aspect, -y + R];
    }
    if (!made) return null;   // still being made: the hole shows as its mark until then
    gpu ??= makeGpu();
    const g = gpu, s = makeSize(W, H);
    if (d < 20000) lookRound(enc, frame, gx, gy);
    if (d !== lineFor) { lineFor = d; device.queue.writeTexture({ texture: g.rows }, g.table.rows(d), { bytesPerRow: PATHS.LINE * 16 }, [PATHS.LINE, 2]); }
    const t = performance.now(), was = pose, since = t - last;
    pace += (Math.min(Math.max((t - last) / 1000, 1 / 240), 1 / 20) - pace) * 0.1; last = t;
    pose = [...rel, ...f, ...u, cam.fov];
    quiet = drew && posed === s && pose.every((x, k) => x === was[k]) ? quiet + 1 : 0;
    drew = true; posed = s;
    const data = new Float32Array(124);
    const gas = near.gas;
    data.set(discAxes(near.axis).flatMap((a) => [...a, 0]), 36);
    if (jet) {
      const rsc = near.mass * RS_KM / C_KM, au = AU_PC / near.rs;   // one Rs / c in seconds, one AU in Rs
      if (!jetHeld) jetClock += Math.min(Math.max(since / 1000, 0), 0.1) * Math.max(d, JET_PACE) / JET_PACE / SLOW.thin;
      // each kind of burst: its period in Rs / c and how far it is followed in Rs
      const kinds: [number, number][] = take === "B" ? [[jet.small.every / rsc, jet.beta * jet.small.lasts / rsc], [jet.large.every / rsc, jet.large.to * au]]
        : take === "C" ? Array.from({ length: 16 }, (_, k): [number, number] => { const P = JET.first * 4 ** k; return [P, Math.min(P * jet.beta * jet.large.to * au / (jet.beta * jet.large.every / rsc), jet.large.to * au)]; }) : [];
      const farthest = Math.max(take === "C" ? 0 : jet.steady * au, ...kinds.map((k) => k[1]));
      data.set([take === "C" ? 0 : JET.steady, take === "B" ? JET.burst : take === "C" ? JET.stream : 0, Math.tan(jet.open / 2 * Math.PI / 180), jet.foot,
        jet.beta, jet.steady * au, kinds.length, shows * JET.all, farthest, jet.slope, 0, 0], 48);
      kinds.forEach(([P, to], k) => { const n = jetClock / P; data.set([Math.floor(n) % 1024, n - Math.floor(n), P, to], 60 + k * 4); });
    }
    data.set([...mul3(rel, 1 / near.rs), d, ...r, th * aspect, ...u, th, ...f, 0], 0);
    // the clock starts again after a whole number of the swirl's lives (26 s) and of the flow's (30 s), which does not show
    data.set([s.w, s.h, ((t - T0) / 1000) % 780, 2 * th / s.h], 16);
    data.set(region, 20);
    data.set(gas === 2 ? [GAS.thick, GAS.Ts, 1.3, 13] : [GAS.thin, GAS.T, 3, 15], 24);
    data.set(phone ? [64, gas === 2 ? 0.13 : 0.16, have ? 1 : 0, GAS.spread] : [120, gas === 2 ? 0.08 : 0.09, have ? 1 : 0, GAS.spread], 28);
    data.set(quiet ? [halton(quiet, 2) - 0.5, halton(quiet, 3) - 0.5, pace, (quiet % 1024) * 0.618] : [0, 0, pace, 0], 32);
    device.queue.writeBuffer(g.view, 0, data);
    // the first still frame stands alone; after that each counts as one among those so far, up to this many
    device.queue.writeBuffer(g.keep, 0, new Float32Array([1 - 1 / Math.min(quiet + 1, STILL), 0, 0, 0]));
    scissor = box ? [Math.floor(Math.max(0, (box[0] + 1) / 2) * s.w), Math.floor(Math.max(0, (box[1] + 1) / 2) * s.h), Math.ceil(Math.min(1, (box[2] + 1) / 2) * s.w), Math.ceil(Math.min(1, (box[3] + 1) / 2) * s.h)] : null;
    return s.sky.createView();
  }
  let scissor: number[] | null = null;
  function finish(enc: GPUCommandEncoder, out: GPUTextureView) {
    const g = gpu!, s = size!, clear = { r: 0, g: 0, b: 0, a: 0 };
    const pass = (views: GPUTextureView[], p: GPURenderPipeline, bg: GPUBindGroup, opt: { load?: boolean; cut?: number[] | null; first?: boolean; last?: boolean } = {}) => {
      const rp = enc.beginRenderPass({ colorAttachments: views.map((view) => ({ view, loadOp: opt.load ? "load" as const : "clear" as const, storeOp: "store" as const, clearValue: clear })),
        ...(g.query && (opt.first || opt.last) ? { timestampWrites: { querySet: g.query, ...(opt.first ? { beginningOfPassWriteIndex: 0 } : { endOfPassWriteIndex: 1 }) } } : {}) });
      rp.setPipeline(p); rp.setBindGroup(0, bg);
      if (opt.cut) { const [a, b, c, d] = opt.cut; if (c <= a || d <= b) { rp.end(); return; } rp.setScissorRect(a, b, c - a, d - b); }
      rp.draw(3); rp.end();
    };
    const glows = near!.gas > 0, to = 1 - s.at;
    if (quiet && glows) {
      pass([s.now.createView(), s.back.createView()], g.trace[jetOf(near) ? 3 : near!.gas], s.traceBG[s.at], { cut: scissor, first: true });
      pass([s.kept[to].createView()], g.blend, s.blendBG[s.at], { cut: scissor });
    } else pass([s.kept[to].createView(), s.back.createView()], g.trace[jetOf(near) ? 3 : near!.gas], s.traceBG[s.at], { cut: scissor, first: true });
    s.at = to;
    if (glows) {
      pass([s.bloom[0].createView()], g.down, s.firstBG[to]);
      s.downBG.forEach((bg, k) => pass([s.bloom[k + 1].createView()], g.down, bg));
      for (let k = s.bloom.length - 2; k >= 0; k--) pass([s.bloom[k].createView()], g.up, s.upBG[k], { load: true });
    } else pass([s.bloom[0].createView()], g.down, s.firstBG[to]);
    pass([out], g.finish, s.finishBG[to], { last: true });
    if (g.query && !reading) { enc.resolveQuerySet(g.query, 0, 2, g.qBuf!, 0); enc.copyBufferToBuffer(g.qBuf!, 0, g.qRead!, 0, 16); }
  }
  // after the frame is sent: how long it took, and a coarser trace when that is too long
  function after() {
    const g = gpu; if (!g?.query || reading) return;
    reading = true;
    g.qRead!.mapAsync(GPUMapMode.READ).then(() => {
      const t = new BigUint64Array(g.qRead!.getMappedRange().slice(0)); g.qRead!.unmap(); reading = false;
      const x = Number(t[1] - t[0]) / 1e6; if (!(x > 0 && x < 1000)) return;
      ms = ms ? ms * 0.9 + x * 0.1 : x;
      // and finer again once there is time to spare (another program had the GPU, or the view got easier)
      const most = SHARP[near?.gas ?? 0];
      if (ms > 9 && sharp() > 0.45) { if (++held > 40) { scale = Math.max(0.45, sharp() * 0.8); held = 0; ms = 0; } }
      else if (ms < 5.5 && scale < most) { if (--held < -150) { scale = Math.min(most, scale * 1.25); held = 0; ms = 0; } }
      else held = 0;
    });
  }

  // how far off to stop: the disc (or, with none, the ring of bent stars) fills the narrower side of the screen
  function stopAt(h: Hole) {
    const th = Math.tan(30 * Math.PI / 180) * Math.min(1, ctx.width() / Math.max(1, ctx.height()));
    return (h.gas ? 10.5 / th / (phone || th < 0.5 ? 1.0 : 0.82) : 8.6 / th) * h.rs;
  }
  const width = (h: Hole) => { const km = h.rs / KM_PC * 2; return km < 1e6 ? `${Math.round(km).toLocaleString("en")} km` : `${Math.round(km / 1e6)} million km`; };
  return {
    width: (name: string) => { const h = holes.find((x) => x.name === name); return h ? width(h) : ""; },
    off, place, move, sync, begin, finish, after, veil,
    // the eye settles to the dark: the stars come up as the hole fills the view, more where no gas outshines them
    lift: () => near ? 1 + (near.gas === 1 ? 0.4 : 1.3) * veil() : 1,
    near: () => near && { hole: near, rs: len3(rel) / near.rs, rel: [...rel] as V3 },
    // how much of its mark is left: it gives way as the hole itself comes into view
    mark: (name: string) => near?.name === name ? 1 - smooth(7, 18, ringPx()) : 1,
    // how far it reaches on screen, in CSS pixels: its gas, or with none the ring of bent stars
    reach: (name: string) => near?.name === name ? Math.max(ringPx(), near.gas ? 13 * near.rs / Math.max(len3(rel), 1e-30) * focal() : 0) : 0,
    // what its small card keeps clear of, from its centre in CSS pixels: the disc or the ring of bent stars to the sides
    // and above and below
    shape(name: string) {
      if (near?.name !== name) return { wide: 13, tall: 13 };
      const k = near.rs / Math.max(len3(rel), 1e-30) * focal(), ring = ringPx(), least = (v: number) => Math.max(13, v);
      return near.gas ? { wide: least(near.gas === 2 ? 11 * k : 15 * k), tall: least(6.5 * k) } : { wide: least(ring * 1.08), tall: least(ring * 1.08) };
    },
    // the hole the view turns round, once it is what fills the screen
    pivot: (): V3 | null => near && veil() > 0.5 ? near.c : null,
    is: (T: V3) => !!holeAt(T),
    // how close the wheel comes: just outside the gas's inner edge
    closest(T: V3): number | null { const h = holeAt(T); return h ? (h.gas === 1 ? 4.5 : 3.2) * h.rs : null; },
    // flight speed near one follows the distance to it
    nearest: () => near ? Math.max(len3(rel) - near.rs, near.rs * 0.2) : Infinity,
    // where a flight to one ends: a little above the plane its gas lies in, on the side it is seen from, turned toward the Sun
    arrive(T: V3, from: V3): V3 | null {
      const h = holeAt(T); if (!h) return null;
      // (#101) the plane faces along the hole's axis; with a jet that is the side its jet toward the Sun leaves from
      const n = h.axis, flat = (v: V3): V3 => norm3(sub3(v, mul3(n, dot3(v, n))));
      const a = flat(from), b = flat(mul3(T, -1)), m = add3(a, mul3(b, 1.5));
      const s = len3(m) > 1e-3 ? norm3(m) : b, up = (h.gas === 2 ? 24 : 9) * Math.PI / 180;
      return mul3(add3(mul3(s, Math.cos(up)), mul3(n, Math.sin(up))), stopAt(h));
    },
    // the line at the top left, near one
    where(): [string, string] | null {
      // (#101) with jets drawn the distance stays counted from the hole for as long as they show, far past its bent light
      const jet = jetOf(near);
      if (!near || (ringPx() < 6 && !(jet && jetShows(len3(rel)) > 0))) return null;
      const km = len3(rel) / KM_PC, au = len3(rel) / AU_PC;
      // and, where bursts are drawn, how fast those in the jet on the camera's side seem to cross the sky from here.
      // Light from a burst coming nearer has less far to go each moment, so its picture runs ahead of it: past 1 it
      // seems to outrun light (Rees 1966, Nature 211, 468)
      // (a phone's line has no room for it)
      const seems = jet && take !== "A" && !phone ? this.jets.seems() : null;
      const from = `from ${near.name}` + (seems ? `. From here the bursts in its nearer jet seem to move at ${seems[0].toFixed(2)} times light's speed` : "");
      return km < 1e6 ? [Number(km.toPrecision(4)).toLocaleString("en"), `km ${from}`] : au < 0.1 ? [(km / 1e6).toPrecision(3), `million km ${from}`]
        : [au < 1000 ? au.toPrecision(3) : Number(au.toPrecision(3)).toLocaleString("en"), `AU ${from}`];
    },
    // on the card: how it is drawn, in one line
    drawn(name: string): string {
      const h = holes.find((x) => x.name === name);
      if (!h) return "Its mass is not measured, so it is marked and not drawn.";
      const size = `It is ${width(h)} across, from its mass.`;
      if (h.gas === 0) return `${size} No gas is seen falling in, so none is drawn.`;
      // (#101) with jets the disc is no longer laid level for want of knowing: it faces the way they leave
      if (h.jet) return `${size} The hot gas falling in is drawn square to its jets, slowed down, in visible colours.` +
        (take === "off" ? "" : ` The jets are drawn the way they point on the sky, ${h.jet.note}, at ${Math.round(h.jet.beta * 100)} % of light's speed; their light is radio and infrared, shown in visible colours.`);
      return `${size} ${h.gas === 1 ? "The hot gas falling in" : "The thin hot gas round it"} is drawn ${TILT_NOTE}, slowed down, in visible colours.`;
    },
    stats: () => ({ ms: +ms.toFixed(2), scale: sharp(), size: size ? [size.w, size.h] : null, have, still: quiet }),
    // #101, a prototype: which take of the jets is drawn, the next one, and their clock (for pictures)
    jets: {
      take: () => take,
      set(t: string) { const k = TAKES.find((x) => x.toUpperCase() === t.toUpperCase()); if (k) take = k; return take; },
      next() { take = TAKES[(TAKES.indexOf(take) + 1) % TAKES.length]; return take; },
      clock: (at?: number, hold?: boolean) => { if (at !== undefined) jetClock = at; if (hold !== undefined) jetHeld = hold; return jetClock; },
      // whether a hole with jets is near enough for them to be drawn, whichever take is on: the takes' buttons show then
      shown: () => holes.some((h) => !!h.jet && (h === near ? len3(rel) : len3(sub3(cam.pos, h.c))) < FAR_PC),
      // how fast a burst seems to cross the sky from where the camera is, over light's speed: the one coming and the one going
      seems(): [number, number] | null {
        const j = jetOf(near); if (!j || !near) return null;
        const c = dot3(norm3(rel), near.axis), sn = Math.sqrt(Math.max(0, 1 - c * c));
        return [j.beta * sn / (1 - j.beta * Math.abs(c)), j.beta * sn / (1 + j.beta * Math.abs(c))];
      },
    },
    holes: () => holes,
  };
}
const GAS = { thin: 1.7, thick: 4.5, Ts: 3900, T: 6200, spread: 1.7 };
(window as any).mwGas = GAS;
// #101: how bright the jets are drawn beside the gas (nothing measures that: their light is radio and infrared, the
// gas's is X-rays), and the shortest time between bursts in take C, in Rs / c
const JET = { steady: 0.55, burst: 50, stream: 8, all: 1, first: 30 };
(window as any).mwJet = JET;
