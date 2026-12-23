// 1.2 (#76): a black hole up close, at its real size. Light near one does not travel straight, so each pixel's ray is
// followed through the Schwarzschild metric to where it ends: in the hole (the shadow), on the gas round it, or out at
// the sky, which is the atlas's own stars as drawn this frame. What bends round from outside the screen comes from six
// pictures of the same sky, taken once on arrival. Gas is drawn only where there is some: X-ray binaries feed from
// their star and get a thin disc, Sagittarius A* a faint thick one, Gaia's black holes nothing.
//
// Lengths here are in Schwarzschild radii (Rs). A 21-solar-mass hole is 62 km across that radius, and seen from the Sun
// a float64 position at 2,200 pc steps by 14 km, so near a hole the camera is held as an offset from it (off, place, move).
import { objectsReady } from "./objects";
import { KM_PC, AU_PC } from "./ephem";
import { perSlab, type Pool, type Slab } from "./tiles";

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
export type Hole = { name: string; c: V3; mass: number; rs: number; gas: Gas; row: number | null; sep: number; refined: boolean };

type Ctx = {
  device: GPUDevice; format: GPUTextureFormat;
  cam: { pos: V3; fov: number }; basis: () => { f: V3; r: V3; u: V3 };
  width: () => number; height: () => number;   // CSS pixels
  starAt: (row: number) => [GPUBuffer, number] | null;   // where a star's record is on the GPU, if it is there
  // what draws the sky: the same passes that draw the frame, run again for each of the six faces. With the tiles (#100)
  // the splat reads through the pool's page lists, one dispatch a slab
  splat: GPUComputePipeline; tone: GPURenderPipeline; sprite: GPURenderPipeline;
  stars: GPUBuffer; colours: GPUBuffer; hues: GPUBuffer; pool: Pool | null;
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

const TRACE = FULL + /* wgsl */`
struct View {
  cam: vec4f,      // from the hole to the camera, in Rs; w: how far
  r: vec4f, u: vec4f, f: vec4f,   // the camera's axes; r.w, u.w: tan of half the view across and up; f.w: 0 no gas, 1 a thin disc, 2 a thick flow
  screen: vec4f,   // width and height traced; seconds; the angle of one pixel
  region: vec4f,   // where the hole is on screen and how far its bending reaches, in half-heights; w: aspect
  gas: vec4f,      // brightness, hottest temperature, inner and outer edge in Rs
  tune: vec4f,     // most steps, step in radians, 1 when the six pictures are ready
};
@group(0) @binding(0) var<uniform> v: View;
@group(0) @binding(1) var sky: texture_2d<f32>;
@group(0) @binding(2) var around: texture_2d_array<f32>;
@group(0) @binding(3) var clampS: sampler;
@group(0) @binding(4) var grain: texture_2d<f32>;
@group(0) @binding(5) var wrapS: sampler;
const PI = 3.14159265;
struct Out { @location(0) glow: vec4f, @location(1) back: vec4f };

// ---------- the sky ----------
fn lookAround(d: vec3f) -> vec3f {
  let a = abs(d);
  var k = 0; var fw = ${wv(FACES[0].f)}; var rt = ${wv(FACES[0].r)}; var up = ${wv(FACES[0].u)};
  ${FACES.map((F, i) => {
    const ax = i >> 1, name = "xyz"[ax], others = ["xyz"[(ax + 1) % 3], "xyz"[(ax + 2) % 3]];
    return `if (a.${name} >= a.${others[0]} && a.${name} >= a.${others[1]} && d.${name} ${i & 1 ? "<" : ">="} 0.0) { k = ${i}; fw = ${wv(F.f)}; rt = ${wv(F.r)}; up = ${wv(F.u)}; }`;
  }).join("\n  ")}
  let z = max(dot(d, fw), 1e-6);
  let p = vec2f(dot(d, rt), dot(d, up)) / z;
  return textureSampleLevel(around, clampS, vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5), k, 0.0).rgb;
}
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
fn swirl(r: f32, az: f32, lod: f32, z: f32) -> vec2f {
  let om = 0.78 * pow(3.0 / r, 1.5);
  let life = 26.0;
  var s = vec2f(0.0);
  for (var k = 0; k < 2; k++) {
    let q = fract(v.screen.z / life + f32(k) * 0.5);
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
fn thin(r: f32, az: f32, lam: f32, far: f32, wide: f32) -> vec4f {
  let r0 = v.gas.z; let r1 = v.gas.w;
  let soft = 0.5 * min(wide, 2.0);
  if (r <= r0 - soft || r >= r1) { return vec4f(0.0); }
  // the finest grain is 9 tiles of 512 to a doubling of r, and 7 round the hole
  let lod = log2(max(max(wide * 9.0 / 0.69, v.screen.w * far * 7.0 / 6.28) * 512.0 / r, 1.0)) - 0.2;
  let n = swirl(r, az, lod, 0.0);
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
fn thick(p: vec3f, r: f32, lam: f32) -> vec3f {
  let z = p.z / r;
  let sheet = exp(-z * z / 0.045);
  if (sheet < 0.02) { return vec3f(0.0); }
  let rr = max(r, 1.3);
  let om = 0.6 * pow(3.0 / rr, 1.5); let life = 30.0;
  var n = 0.0;
  for (var k = 0; k < 2; k++) {
    let q = fract(v.screen.z / life + f32(k) * 0.5);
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

struct Ray { glow: vec3f, back: vec3f };
fn follow(px: vec2f, q: f32) -> Ray {
  let ndc = vec2f(px.x / v.screen.x * 2.0 - 1.0, 1.0 - px.y / v.screen.y * 2.0);
  let d = normalize(v.f.xyz + ndc.x * v.r.w * v.r.xyz + ndc.y * v.u.w * v.u.xyz);
  // the ray's own plane: e1 out from the hole through the camera, e2 the way the ray moves round
  let e1 = v.cam.xyz / v.cam.w;
  let ca = dot(d, e1);
  let side = d - ca * e1;
  let sa = max(length(side), 1e-7);
  let e2 = side / sa;
  let r0 = v.cam.w;
  let still = sqrt(1.0 - 1.0 / r0);
  // u = 1 / r against the angle round the hole: u'' = 1.5 u² - u, exact for light in the Schwarzschild metric
  var u = 1.0 / r0;
  var w = -u * ca / sa * still;
  var phi = 0.0;
  // and beside it how far apart two rays a pixel apart have drifted: that same equation, varied
  var du = 0.0; var dw = u * still / (sa * sa) * v.screen.w;
  let b = r0 * sa / still;                  // angular momentum over energy
  // the disc lies in z = 0: the ray's plane cuts it at these angles, half a turn apart
  var cut = atan2(-e1.z, e2.z);
  if (cut <= 0.0) { cut += PI; }
  let lam = -b * (e1.x * e2.y - e1.y * e2.x);   // gas goes round with +z; the light travels against the traced ray
  let gas = v.f.w;
  let skim = select(0.0, 1.0 - smoothstep(0.03, 0.14, abs(d.z)), gas > 0.5 && gas < 1.5);
  var glow = vec3f(0.0); var through = 1.0;
  var esc = -1.0;
  let steps = i32(v.tune.x);
  for (var i = 0; i < steps; i++) {
    var h = min(v.tune.y, 0.22 / (abs(w) + 1e-9));
    // through glowing gas: short steps in and out too, the first one a different length for each pixel so no rings show
    if (skim > 0.0 || gas > 1.5) { h = min(h, 0.13 * max(u, 0.045) / (abs(w) + 1e-9)); }
    if (i == 0 && gas > 1.5) { h *= 0.2 + 0.8 * fract(sin(dot(px, vec2f(12.9898, 78.233))) * 43758.5453); }
    // fourth-order Runge-Kutta
    let k1u = w; let k1w = 1.5 * u * u - u;
    let u2 = u + 0.5 * h * k1u; let w2 = w + 0.5 * h * k1w;
    let k2w = 1.5 * u2 * u2 - u2;
    let u3 = u + 0.5 * h * w2; let w3 = w + 0.5 * h * k2w;
    let k3w = 1.5 * u3 * u3 - u3;
    let u4 = u + h * w3; let w4 = w + h * k3w;
    let k4w = 1.5 * u4 * u4 - u4;
    let un = u + h / 6.0 * (k1u + 2.0 * w2 + 2.0 * w3 + w4);
    let wn = w + h / 6.0 * (k1w + 2.0 * k2w + 2.0 * k3w + k4w);
    let m = 3.0 * u2 - 1.0;
    let dun = du + h * (dw + 0.5 * h * m * du); let dwn = dw + h * m * (du + 0.5 * h * dw);
    if (gas > 0.5 && gas < 1.5 && cut <= phi + h) {
      // where it crosses the disc, from the curve through both ends of the step
      let t = (cut - phi) / h; let t2 = t * t; let t3 = t2 * t;
      let uc = (2.0 * t3 - 3.0 * t2 + 1.0) * u + (t3 - 2.0 * t2 + t) * h * w + (3.0 * t2 - 2.0 * t3) * un + (t3 - t2) * h * wn;
      if (uc > 0.0 && uc < 1.0) {
        let r = 1.0 / uc;
        let p = cos(cut) * e1 + sin(cut) * e2;
        let s = thin(r, atan2(p.y, p.x), lam, length(r * p - r0 * e1), abs(mix(du, dun, t)) * r * r);
        glow += through * s.rgb; through *= 1.0 - s.a;
      }
      cut += PI;
    }
    // seen from the side the disc has some depth: a low bank of glowing gas along it, for rays that skim it
    if (skim > 0.0) {
      let um = 0.5 * (u + un); let r = 1.0 / max(um, 1e-6);
      if (r > v.gas.z && r < v.gas.w) {
        let a = phi + 0.5 * h; let p = cos(a) * e1 + sin(a) * e2;
        let k = p.z / 0.012;
        if (abs(k) < 3.0) {
          let wm = 0.5 * (w + wn);
          let ds = sqrt(wm * wm / (um * um) + 1.0) * r * h;
          let c = thin(r, atan2(p.y, p.x), lam, length(r * p - r0 * e1), max(abs(un - u) * r * r, 0.1 * r));
          let s = 1.0 - exp(-exp(-k * k) * ds * 1.4 * skim);
          glow += through * c.rgb * s; through *= 1.0 - c.a * s;
        }
      }
    }
    if (gas > 1.5) {
      let um = 0.5 * (u + un);
      if (um > 0.0 && um < 0.9) {
        let r = 1.0 / um;
        if (r < v.gas.w) {
          let a = phi + 0.5 * h;
          let wm = 0.5 * (w + wn);
          let ds = sqrt(wm * wm / (um * um) + 1.0) * r * h;
          let p = (cos(a) * e1 + sin(a) * e2) * r;
          let j = thick(p, r, lam) * ds;
          glow += through * j * v.gas.x; through *= exp(-0.10 * ds * min(1.0, dot(j, vec3f(0.3)) * 1.2));
        }
      }
    }
    if (un <= 0.0) {
      // out to infinity: the angle where u reaches zero
      var t = u / (u - un);
      for (var n = 0; n < 2; n++) {
        let t2 = t * t; let t3 = t2 * t;
        let y = (2.0 * t3 - 3.0 * t2 + 1.0) * u + (t3 - 2.0 * t2 + t) * h * w + (3.0 * t2 - 2.0 * t3) * un + (t3 - t2) * h * wn;
        let dy = (6.0 * t2 - 6.0 * t) * u + (3.0 * t2 - 4.0 * t + 1.0) * h * w + (6.0 * t - 6.0 * t2) * un + (3.0 * t2 - 2.0 * t) * h * wn;
        t = clamp(t - y / min(dy, -1e-12), 0.0, 1.0);
      }
      esc = phi + t * h; break;
    }
    if (un >= 1.0) { break; }               // through the horizon
    u = un; w = wn; du = dun; dw = dwn; phi += h;
    if (through < 0.01) { break; }
  }
  var back = vec3f(0.0);
  if (esc >= 0.0 && through > 0.01) {
    var dir = cos(esc) * e1 + sin(esc) * e2;
    dir = normalize(mix(dir, d, smoothstep(0.7, 1.0, q)));   // the last of the bending fades out at the region's edge
    // light that nearly circled the hole squeezes the whole sky into a hair: let it go dark rather than flicker
    back = skyAt(dir, 1.0 - smoothstep(PI - 0.05, PI + 0.05, esc)) * through * (1.0 - smoothstep(3.6, 5.6, esc));
  }
  return Ray(glow, back);
}
@fragment fn fs(in: VOut) -> Out {
  let ndc = vec2f(in.pos.x / v.screen.x * 2.0 - 1.0, 1.0 - in.pos.y / v.screen.y * 2.0);
  let q = length((ndc - v.region.xy) * vec2f(v.region.w, 1.0)) / v.region.z;
  if (q >= 1.0) { discard; }
  // the rim of the shadow, where light has gone right round, is finer than a pixel: four rays each there
  let d = normalize(v.f.xyz + ndc.x * v.r.w * v.r.xyz + ndc.y * v.u.w * v.u.xyz);
  let b = length(cross(d, v.cam.xyz)) / sqrt(1.0 - 1.0 / v.cam.w);
  var c = Ray(vec3f(0.0), vec3f(0.0));
  let n = select(1, 4, abs(b - 2.64) < 0.09 + 2.0 * v.screen.w * v.cam.w);
  for (var i = 0; i < n; i++) {
    let at = select(vec2f(0.0), array<vec2f, 4>(vec2f(-0.125, -0.375), vec2f(0.375, -0.125), vec2f(0.125, 0.375), vec2f(-0.375, 0.125))[i], n > 1);
    let k = follow(in.pos.xy + at, q);
    c.glow += min(k.glow, vec3f(12.0)); c.back += k.back;
  }
  return Out(vec4f(c.glow / f32(n), 1.0), vec4f(c.back / f32(n), 1.0));
}
`;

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

// a tile of cloudy grain (r) and threads (g) that repeats without a seam, with its smaller copies
function grainTile(device: GPUDevice) {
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
  const oct = [8, 16, 32, 64, 128].map(layer);
  let px = new Float32Array(N * N * 2);
  for (let i = 0; i < N * N; i++) {
    let a = 0, b = 0, w = 0.5, t = 0;
    for (const o of oct) { a += o[i] * w; b += (1 - Math.abs(2 * o[i] - 1)) * w; t += w; w *= 0.55; }
    px[i * 2] = Math.max(0, Math.min(1, (a / t - 0.5) * 2.1 + 0.5));
    px[i * 2 + 1] = Math.max(0, Math.min(1, (b / t - 0.55) * 2.4 + 0.5));
  }
  const tex = device.createTexture({ size: [N, N], format: "rg8unorm", mipLevelCount: levels, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  for (let l = 0, n = N; l < levels; l++, n >>= 1) {
    device.queue.writeTexture({ texture: tex, mipLevel: l }, Uint8Array.from(px, (x) => Math.round(x * 255)), { bytesPerRow: n * 2 }, [n, n]);
    const m = n >> 1, next = new Float32Array(m * m * 2);
    for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) for (let c = 0; c < 2; c++) {
      const at = (yy: number, xx: number) => px[(yy * n + xx) * 2 + c];
      next[(y * m + x) * 2 + c] = (at(2 * y, 2 * x) + at(2 * y, 2 * x + 1) + at(2 * y + 1, 2 * x) + at(2 * y + 1, 2 * x + 1)) / 4;
    }
    px = next;
  }
  return tex;
}

export function createBlackHoles(ctx: Ctx) {
  const { device, cam } = ctx;
  const phone = matchMedia("(pointer: coarse)").matches;
  const holes: Hole[] = [];
  objectsReady.then((o) => {
    holes.push({ name: "Sagittarius A*", c: SGR_AT, mass: SGR_MASS, rs: SGR_MASS * RS_KM * KM_PC, gas: 2, row: null, sep: 0, refined: true });
    for (const b of o.black_holes) {
      if (!b.mass) continue;
      // how far apart it and its star are, from the orbit's length and the hole's mass (Kepler's third law; the star's
      // own mass is not in the table, and leaving it out makes this a few percent short)
      const sep = b.period ? Math.cbrt(b.mass * (b.period / 365.25) ** 2) * AU_PC : 0;
      holes.push({ name: b.name, c: b.c, mass: b.mass, rs: b.mass * RS_KM * KM_PC, gas: b.xray ? 1 : 0, row: b.row, sep, refined: b.row === null || !sep });
    }
  });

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
      if (d < 1 && d / h.rs < NEAR_RS * 10 && d < bd) { best = h; bd = d; }
    }
    if (best !== near) { near = best; scale = phone ? 0.6 : 1; ms = held = 0; if (near) { rel = sub3(cam.pos, near.c); put = [...cam.pos] as V3; } }
    if (near && len3(rel) < CLOSEST * near.rs) { rel = mul3(len3(rel) > 0 ? norm3(rel) : [-1, 0, 0], CLOSEST * near.rs); cam.pos = add3(near.c, rel); put = [...cam.pos] as V3; }
  }

  // A hole whose companion is a star of the atlas was placed on that star, where its distance is measured. The two are
  // an orbit apart, so the hole steps aside from the star by that much, on the Sun's side of it. Cygnus X-1 stays where
  // its radio parallax puts it: Gaia puts its star some 200 pc nearer, so the atlas does not draw the two together.
  let asking = false;
  async function refine() {
    const todo = holes.filter((h) => !h.refined && h.row !== null && ctx.starAt(h.row));
    if (!todo.length || asking) return;
    asking = true;
    const buf = device.createBuffer({ size: todo.length * 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = device.createCommandEncoder();
    todo.forEach((h, i) => { const [from, at] = ctx.starAt(h.row!)!; enc.copyBufferToBuffer(from, at, buf, i * 16, 16); });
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
  type Size = { w: number; h: number; W: number; H: number; sky: GPUTexture; glow: GPUTexture; back: GPUTexture; bloom: GPUTexture[];
    traceBG: GPUBindGroup | null; downBG: GPUBindGroup[]; upBG: GPUBindGroup[]; finishBG: GPUBindGroup };
  let gpu: ReturnType<typeof makeGpu> | null = null, size: Size | null = null;
  // the four programs and the grain are made in the background as the atlas opens. Made the first time a hole came
  // near, they stopped the page for up to a second in the middle of the flight there
  const HDR: GPUTextureFormat = "rgba16float";
  const pipe = (code: string, formats: GPUTextureFormat[], add = false) => {
    const m = device.createShaderModule({ code });
    return device.createRenderPipelineAsync({ layout: "auto", vertex: { module: m, entryPoint: "vs" }, fragment: { module: m, entryPoint: "fs",
        targets: formats.map((format) => ({ format, ...(add ? { blend: { color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "one", dstFactor: "one" } } as GPUBlendState } : {}) })) },
        primitive: { topology: "triangle-list" } });
  };
  let made: { trace: GPURenderPipeline; down: GPURenderPipeline; up: GPURenderPipeline; finish: GPURenderPipeline; grain: GPUTexture } | null = null;
  Promise.all([pipe(TRACE, [HDR, "rgba8unorm"]), pipe(DOWN, [HDR]), pipe(UP, [HDR], true), pipe(FINISH, [ctx.format])])
    .then(([trace, down, up, finish]) => { made = { trace, down, up, finish, grain: grainTile(device) }; })
    .catch((e) => console.error("black holes:", e));
  function makeGpu() {
    const N = phone ? 1536 : 2048;
    const around = device.createTexture({ size: [N, N, 6], format: ctx.format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
    const light = device.createBuffer({ size: N * N * 12, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const frame = device.createBuffer({ size: 208, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const sprites = device.createBuffer({ size: 16 + 64 * 48, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    const b = (binding: number, buffer: GPUBuffer) => ({ binding, resource: { buffer } });
    return {
      N, around, light, frame, sprites, ...made!,
      view: device.createBuffer({ size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
      clamp: device.createSampler({ magFilter: "linear", minFilter: "linear" }),
      wrap: device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", addressModeU: "repeat", addressModeV: "repeat" }),
      splatBG: ctx.pool ? null : device.createBindGroup({ layout: ctx.splat.getBindGroupLayout(0), entries: [b(0, frame), b(1, ctx.stars), b(2, light), b(3, ctx.colours), b(4, ctx.hues), b(5, sprites)] }),
      splatGroups: perSlab((s: Slab) => device.createBindGroup({ layout: ctx.splat.getBindGroupLayout(0),
        entries: [b(0, frame), b(1, s.stars), b(2, light), b(3, ctx.colours), b(4, ctx.hues), b(5, sprites), b(8, s.list)] })),
      toneBG: device.createBindGroup({ layout: ctx.tone.getBindGroupLayout(0), entries: [b(0, frame), b(1, light)] }),
      spriteBG: device.createBindGroup({ layout: ctx.sprite.getBindGroupLayout(0), entries: [b(0, frame), b(1, sprites)] }),
      query: ctx.timed ? device.createQuerySet({ type: "timestamp", count: 2 }) : null,
      qBuf: ctx.timed ? device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }) : null,
      qRead: ctx.timed ? device.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }) : null,
    };
  }
  function dropSize() { if (size) { for (const t of [size.sky, size.glow, size.back, ...size.bloom]) t.destroy(); size = null; } }
  // how sharply it is traced: whole pixels on a desktop, fewer on a phone, fewer again when a frame takes too long
  let scale = phone ? 0.6 : 1, ms = 0, reading = false, held = 0;
  function makeSize(W: number, H: number) {
    // the thick flow is soft and costs the most, so it is traced coarser
    const sharp = near!.gas === 2 ? Math.min(scale, 0.6) : scale, w = Math.max(2, Math.round(W * sharp)), h = Math.max(2, Math.round(H * sharp));
    if (size && size.W === W && size.H === H && size.w === w && size.h === h) return size;
    dropSize();
    const g = gpu!;
    const tex = (tw: number, th: number, format: GPUTextureFormat) => device.createTexture({ size: [tw, th], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
    const sky = tex(W, H, ctx.format), glow = tex(w, h, "rgba16float"), back = tex(w, h, "rgba8unorm");
    const bloom: GPUTexture[] = [];
    // from half a fixed height down, so the glow is as wide on every screen
    for (let k = 0, bh = Math.min(h, 1024) >> 1; k < 7 && bh >= 6; k++, bh >>= 1) bloom.push(tex(Math.max(2, Math.round(bh * W / H)), bh, "rgba16float"));
    const pair = (p: GPURenderPipeline, t: GPUTexture) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: t.createView() }, { binding: 1, resource: g.clamp }] });
    size = { w, h, W, H, sky, glow, back, bloom,
      traceBG: device.createBindGroup({ layout: g.trace.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: g.view } }, { binding: 1, resource: sky.createView() },
        { binding: 2, resource: g.around.createView({ dimension: "2d-array" }) }, { binding: 3, resource: g.clamp }, { binding: 4, resource: g.grain.createView() }, { binding: 5, resource: g.wrap }] }),
      downBG: bloom.map((_, k) => pair(g.down, k ? bloom[k - 1] : glow)), upBG: bloom.slice(1).map((t) => pair(g.up, t)),
      finishBG: device.createBindGroup({ layout: g.finish.getBindGroupLayout(0), entries: [sky, glow, back, bloom[0]].map((t, binding) => ({ binding, resource: t.createView() as GPUBindingResource })).concat([{ binding: 4, resource: g.clamp }]) }) };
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
    const cp = enc.beginComputePass();
    if (ctx.pool) {   // a map dispatches itself over the slabs; the sky all round wants every page, not those in view
      ctx.pool.whole = true;
      if (map) map.splat(cp); else ctx.pool.dispatch(cp, ctx.splat, g.splatGroups);
      ctx.pool.whole = false;
    }
    else { if (map) map.splat(cp); else { cp.setPipeline(ctx.splat); cp.setBindGroup(0, g.splatBG!); } cp.dispatchWorkgroups(gx, gy); }
    cp.end();
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: g.around.createView({ dimension: "2d", baseArrayLayer: face, arrayLayerCount: 1 }), loadOp: "clear", storeOp: "store" }] });
    if (!map?.tone(rp)) { rp.setPipeline(ctx.tone); rp.setBindGroup(0, g.toneBG); rp.draw(3); }
    if (i[31]) { rp.setPipeline(ctx.sprite); rp.setBindGroup(0, g.spriteBG); rp.draw(6, 64); }
    rp.end();
    if (++face === 6) have = true;
  }

  // the radius on screen, in CSS pixels, of the ring a point of light straight behind the hole becomes
  const focal = () => ctx.height() / 2 / Math.tan(cam.fov / 2);
  function ringPx() { return near ? Math.sqrt(2 * near.rs / Math.max(len3(rel), 1e-30)) * focal() : 0; }
  const veil = () => { const m = Math.min(ctx.width(), ctx.height()); return smooth(0.08 * m, 0.24 * m, ringPx()); };

  const T0 = performance.now();
  // true while a hole is near enough for its bent light to show. The frame's stars then go to sky() and not the canvas
  function begin(enc: GPUCommandEncoder, frame: ArrayBuffer, gx: number, gy: number, W: number, H: number): GPUTextureView | null {
    void refine();
    if (!near || ringPx() < 0.7) return null;
    const { f, r, u } = ctx.basis();
    const to = mul3(rel, -1 / near.rs), d = len3(to), z = dot3(to, f);
    const th = Math.tan(cam.fov / 2), aspect = W / H;
    // beyond this many Rs a ray bends by less than a fifth of a pixel
    const reach = 2 / (0.2 * 2 * th / H) / d;
    let region = [0, 0, 1e6, aspect], box: [number, number, number, number] | null = null;
    if (reach < 0.5) {
      if (z <= 0) return null;
      const x = dot3(to, r) / z / (th * aspect), y = dot3(to, u) / z / th, R = reach / th;
      if (Math.abs(x) - R / aspect > 1 || Math.abs(y) - R > 1) return null;
      region = [x, y, R, aspect]; box = [x - R / aspect, -y - R, x + R / aspect, -y + R];
    }
    if (!made) return null;   // still being made: the hole shows as its mark until then
    gpu ??= makeGpu();
    const g = gpu, s = makeSize(W, H);
    if (d < 20000) lookRound(enc, frame, gx, gy);
    const data = new Float32Array(32);
    const gas = near.gas;
    data.set([...mul3(rel, 1 / near.rs), d, ...r, th * aspect, ...u, th, ...f, gas], 0);
    data.set([s.w, s.h, ((performance.now() - T0) / 1000) % 26000, 2 * th / s.h], 16);
    data.set(region, 20);
    data.set(gas === 2 ? [GAS.thick, GAS.Ts, 1.3, 13] : [GAS.thin, GAS.T, 3, 15], 24);
    data.set(phone ? [64, gas === 2 ? 0.13 : 0.16, have ? 1 : 0, GAS.spread] : [120, gas === 2 ? 0.08 : 0.09, have ? 1 : 0, GAS.spread], 28);
    device.queue.writeBuffer(g.view, 0, data);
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
    pass([s.glow.createView(), s.back.createView()], g.trace, s.traceBG!, { cut: scissor, first: true });
    const glows = near!.gas > 0;
    if (glows) {
      s.bloom.forEach((t, k) => pass([t.createView()], g.down, s.downBG[k]));
      for (let k = s.bloom.length - 2; k >= 0; k--) pass([s.bloom[k].createView()], g.up, s.upBG[k], { load: true });
    } else pass([s.bloom[0].createView()], g.down, s.downBG[0]);
    pass([out], g.finish, s.finishBG, { last: true });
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
      const most = phone ? 0.6 : 1;
      if (ms > 9 && scale > 0.45) { if (++held > 40) { scale = Math.max(0.45, scale * 0.8); held = 0; ms = 0; } }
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
      const flat = (v: V3): V3 => norm3([v[0], v[1], 0]);
      const a = flat(from), b = flat(mul3(T, -1)), m: V3 = [a[0] + 1.5 * b[0], a[1] + 1.5 * b[1], 0];
      const s = len3(m) > 1e-3 ? norm3(m) : b, up = (h.gas === 2 ? 24 : 9) * Math.PI / 180;
      return mul3([s[0] * Math.cos(up), s[1] * Math.cos(up), Math.sin(up)], stopAt(h));
    },
    // the line at the top left, near one
    where(): [string, string] | null {
      if (!near || ringPx() < 6) return null;
      const km = len3(rel) / KM_PC, au = len3(rel) / AU_PC, from = `from ${near.name}`;
      return km < 1e6 ? [Number(km.toPrecision(4)).toLocaleString("en"), `km ${from}`] : au < 0.1 ? [(km / 1e6).toPrecision(3), `million km ${from}`] : [au.toPrecision(3), `AU ${from}`];
    },
    // on the card: how it is drawn, in one line
    drawn(name: string): string {
      const h = holes.find((x) => x.name === name);
      if (!h) return "Its mass is not measured, so it is marked and not drawn.";
      const size = `It is ${width(h)} across, from its mass.`;
      if (h.gas === 0) return `${size} No gas is seen falling in, so none is drawn.`;
      return `${size} ${h.gas === 1 ? "The hot gas falling in" : "The thin hot gas round it"} is drawn ${TILT_NOTE}, slowed down, in visible colours.`;
    },
    stats: () => ({ ms: +ms.toFixed(2), scale, size: size ? [size.w, size.h] : null, have }),
    holes: () => holes,
  };
}
const GAS = { thin: 1.7, thick: 4.5, Ts: 3900, T: 6200, spread: 1.7 };
(window as any).mwGas = GAS;
