// A star up close (1.2, #69), the way NASA's Solar Dynamics Observatory films the Sun in the extreme ultraviolet (AIA 304
// and 171 angstrom): a dark, churning, filamentary surface, a few white-hot active regions with fans of coronal loops,
// a glowing limb against black space, prominences that lift off and tear.
//
// Which star: one at a time, the selected one or the one that looks largest. Colour and temperature are the star's own,
// and so is its size, or else the size they suggest (drawnSize in sheet.ts); the surface is how a star of that kind
// looks. One rule for every star:
// temperature gives the colour; a convective envelope gives regions and prominences (hot stars have none of the big
// ones and are calmer); size gives the scale (giants: a few huge cells, a ragged edge).
//
// From far to near, by the disc's radius on screen and nothing else, so it is the same for a red dwarf and a giant:
// the sprite pass (main.ts) hands its glare over here while the disc is a hundredth of a pixel or so; the glare is then a size
// in space (some stellar radii), so it never covers the planets; it stays strong until the drawn star is large enough
// to carry the picture, and the two cross over. See glowAt().
//
// How it is drawn. Everything adds up as linear light in an HDR target at the screen's full resolution (coarser when
// frames take too long, and on phones), the bright parts bloom, and one full-screen pass tone-maps it over the sky.
//   1. surface and limb: one quad. The active regions are magnetic dipoles; noise is smeared along their field lines,
//      so the fibrils comb out of each region the way they do on the Sun. Each octave of detail fades in as soon as the
//      screen can show it, so flying in keeps revealing finer structure and nothing shimmers.
//   2. strands: the coronal loops, open fans and prominences are ribbons placed by the vertex shader, no vertex buffers.
//   3. bloom at 1/4 and 1/16 size, then the composite, which adds the glare.

import { initSunToday, sunToday, BLEND, blendUniform } from "./sun-today-prototype";   // PROTOTYPE sun-today

const MAX_AR = 14, NEV = 3, FLOATS = 32 + NEV * 8 + MAX_AR * 8 + 16;
const HDR: GPUTextureFormat = "rgba16float";
type V3 = [number, number, number];

const HEAD = /* wgsl */`
struct Region { a: vec3f, str: f32, b: vec3f, sep: f32 };
struct Event { a: vec3f, ph: f32, b: vec3f, amp: f32 };
struct Star {
  c: vec2f, rpx: f32, t: f32,          // centre and radius in target pixels, seconds
  ar: vec3f, giant: f32,               // the camera's right, up and toward-the-camera axes in the star's own turning frame
  au: vec3f, hot: f32,
  az: vec3f, cool: f32,
  tint: vec3f, seed: f32,
  size: vec2f, nAR: f32, scale: f32,   // scale: how fine the structure is, 1 for a dwarf, well below 1 for a giant
  fine: f32, taps: f32, many: f32, speed: f32,   // fine: 0 to 1 as the disc grows past what the coarse strands can fill; many: strands a region
  perAR: f32, segs: f32, conv: f32, spare: f32,
  ev: array<Event, ${NEV}>,
  reg: array<Region, ${MAX_AR}>,
  fl: array<vec4f, 4>,                 // how brightly each region's core flickers, worked out once a frame
};
@group(0) @binding(0) var<uniform> S: Star;
@group(0) @binding(1) var nz: texture_3d<f32>;
@group(0) @binding(2) var smp: sampler;
// four channels of smooth value noise for one texture read
fn n4(p: vec3f) -> vec4f {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  return textureSampleLevel(nz, smp, (i + u + 0.5) / 64.0, 0.0);
}
// a giant's outline is a little uneven: its radius in a direction along the limb, in broad swells and never a corner. The
// strands stand on the same outline. How much: Betelgeuse's departs from round by up to 6% of its radius either way in
// submillimetre light, which comes from 1.1 to 1.3 radii up (Dent et al. 2026, arXiv:2608.19339). The surface below is
// smoother, so the largest giants get about 3% (5% at the most), and one of 45 solar radii a tenth of a percent
fn edgeAt(rim: vec3f) -> f32 {
  if (S.giant <= 0.0) { return 1.0; }
  let T = S.t * S.speed; let p = S.seed * 40.0;
  return 1.0 + S.giant * (0.021 * sin(dot(rim, vec3f(2.3, -1.6, 1.9)) + p + T * 0.017) + 0.018 * sin(dot(rim, vec3f(-2.5, 3.1, 2.1)) + p * 1.7 - T * 0.023)
    + 0.009 * sin(dot(rim, vec3f(3.4, 2.3, -3.9)) + p * 2.3 + T * 0.031));
}
fn pcg(v0: vec3u) -> vec3f {
  var v = v0 * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v = v ^ (v >> vec3u(16u));
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec3f(v >> vec3u(8u)) / 16777216.0;
}
`;

const SURFACE = HEAD + /* wgsl */`
struct VO { @builtin(position) pos: vec4f, @location(0) q: vec2f };
@vertex fn vs(@builtin(vertex_index) v: u32) -> VO {
  let c = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1))[v] * 1.6;
  var o: VO;
  let px = S.c + c * vec2f(1.0, -1.0) * S.rpx;
  o.pos = vec4f(px.x / S.size.x * 2.0 - 1.0, 1.0 - px.y / S.size.y * 2.0, 0.0, 1.0);
  o.q = c;                              // in stellar radii, y up
  return o;
}
// the noise is a lattice: turned askew, its finest octaves show no rows on the disc
const ASKEW = mat3x3f(0.36, 0.48, -0.80, -0.80, 0.60, 0.0, 0.48, 0.64, 0.60);
fn lod(freq: f32) -> f32 { return smoothstep(1.3, 3.5, S.rpx / freq); }   // structure finer than a pixel or two fades out

fn surface(n: vec3f, mu: f32) -> f32 {
  // F: foreshortened toward the limb, structure is finer on screen
  let L = S.scale; let F = L / sqrt(max(mu, 0.02)); let T = S.t * S.speed;
  let p0 = n * L + S.seed * 17.0;
  // large slow flows bend everything smaller
  let w1 = n4(p0 * 2.1 + vec3f(0.0, T * 0.012, T * 0.007)).xyz - 0.5;
  let w2 = n4(p0 * 6.3 + w1 * 1.4 + vec3f(T * 0.02, 0.0, -T * 0.016)).xyz - 0.5;
  let q = p0 + w1 * 0.26 + w2 * 0.09;
  let bigN = n4(q * 3.1 + 4.0);
  let med = n4(q * 9.5 + vec3f(0.0, T * 0.035, 0.0));
  let fin = n4(q * 24.0 + w2 * 1.6 + vec3f(T * 0.05, 0.0, 0.0));

  let f50 = n4(q * 52.0 + w2 * 3.0 + med.xyz * 0.8);

  // the magnetic field across the surface: the regions' poles, over a tangled background
  var B = (w1 + w2 * 0.8 + (med.xyz - 0.5) * 0.5) * 2.6;
  var plage = 0.0; var core = 0.0; var near = 0.0;
  let tear = 0.35 + 2.6 * med.y * fin.x + 1.6 * abs(f50.y - 0.5);
  for (var i = 0; i < i32(S.nAR); i++) {
    let g = S.reg[i];
    let da = n - g.a; let db = n - g.b;
    let a2 = dot(da, da); let b2 = dot(db, db); let s2 = g.sep * g.sep;
    let e = s2 * 0.04;
    B += g.str * g.sep * 2.2 * (da / (a2 + e) - db / (b2 + e));
    if (min(a2, b2) > s2 * 14.0) { continue; }                 // from here on only its field reaches
    // plage: the bright mottled ground around both feet, its edge torn by the noise
    let ba = g.b - g.a; let hh = clamp(dot(da, ba) / dot(ba, ba), 0.0, 1.0); let ds = da - ba * hh;
    let d2 = dot(ds, ds);
    plage += g.str * exp(-d2 / (s2 * 0.55) * tear);
    near += g.str * exp(-d2 / (s2 * 3.0));
    core += g.str * S.fl[i / 4][i % 4] * (exp(-a2 / (s2 * 0.030) * tear) + 0.8 * exp(-b2 / (s2 * 0.022) * tear));
  }
  var d = B - n * dot(B, n);
  // where the field vanishes it has no direction to smear along: nearing such a point the smear shortens to nothing
  // and its threads fade
  let dl = length(d); let drawn = smoothstep(0.0, 0.45, dl); d = d / max(dl, 1e-4) * drawn;

  // fibrils: noise smeared along the field, at two sizes; the smear's window slides, so plasma runs along them
  // quiet ground is clumpy, combed only near a region: the smear shortens away from them
  let comb = 0.22 + 0.95 * smoothstep(0.03, 0.6, near + (bigN.z - 0.5) * 0.35);
  // the finer the threads the longer they keep to the field: only the coarsest go clumpy
  let K = i32(S.taps);                  // steps along the smear: K for the middle threads, K - 1 for the others
  let qh = p0 + w1 * 0.12 + w2 * 0.03;
  var h1 = 0.0; var h2 = 0.0; var s1 = 0.0; var sh = 0.0; let dh = d * max(comb, 0.42) * 0.028;
  for (var k = 0; k < K - 1; k++) {
    let s = (f32(k) + 0.5) / f32(K - 1) - 0.5;
    let wk = 0.55 + 0.45 * cos(6.2831853 * (s - T * 0.22 + med.w));
    h1 += wk * n4((qh + d * s * comb * 0.060) * 72.0).x; s1 += wk;
  }
  for (var k = 0; k < K; k++) {
    let s = (f32(k) + 0.5) / f32(K) - 0.5;
    let wk = 0.55 + 0.45 * cos(6.2831853 * (s - T * 0.22 + med.w));
    h2 += wk * n4(ASKEW * (qh + dh * s) * 165.0 + 7.0).y; sh += wk;
  }
  h1 = (h1 / s1 - 0.5) * mix(1.5, 2.7, comb) * lod(72.0 * F); h2 = (h2 / sh - 0.5) * mix(1.5, 2.5, comb) * mix(0.35, 1.0, drawn) * lod(165.0 * F);
  let grit = (n4(ASKEW * q * 330.0 + d * 0.3).z - 0.5) * lod(330.0 * F);
  // from close by, two octaves more: threads inside the fibrils, and the grain between them
  var h3 = 0.0; var dust = 0.0;
  let l3 = lod(400.0 * F);
  if (l3 > 0.0) {
    for (var k = 0; k < K - 1; k++) {
      let s = (f32(k) + 0.5) / f32(K - 1) - 0.5;
      h3 += n4(ASKEW * (qh + w2 * 0.004 + d * s * max(comb, 0.7) * 0.0115) * 400.0 + 3.0).w;
    }
    h3 = (h3 / f32(K - 1) - 0.5) * 2.6 * mix(0.15, 1.0, drawn) * l3;
    dust = (n4(ASKEW * q * 820.0 + d * 0.4).y - 0.5) * lod(820.0 * F);
  }

  // giants: a few huge cells with dark lanes between them, the fibrils only a skin on top
  var cell = 0.0;                       // 0 in the lanes
  if (S.giant > 0.0) {
    let gw = n + (w1 * 0.34 + w2 * 0.12);
    let c1 = abs(2.0 * n4(gw * 1.9 + vec3f(T * 0.010, 9.0, S.seed * 7.0)).z - 1.0);
    let c2 = abs(2.0 * n4(gw * 3.7 + vec3f(3.0, T * 0.014, S.seed * 5.0)).x - 1.0);
    cell = smoothstep(0.0, 0.42, c1) * (0.45 + 0.55 * smoothstep(0.0, 0.40, c2));
  }
  var m = 0.50 + (bigN.x - 0.5) * 0.52 + (med.x - 0.5) * 0.50 + (fin.y - 0.5) * 0.55 + (f50.x - 0.5) * 0.42 * lod(52.0 * F) + h1 * 0.46 + h2 * 0.40 + grit * 0.12 + h3 * 0.36 + dust * 0.08;
  m = mix(m, 0.02 + 0.92 * cell + (bigN.x - 0.5) * 0.45 + (med.x - 0.5) * 0.40 + (fin.y - 0.5) * 0.22 + h1 * 0.24 + h2 * 0.14 + h3 * 0.12 + dust * 0.08, S.giant);
  let v = smoothstep(-0.05, 1.25, m);
  var I = 0.03 + 0.85 * pow(v, 2.6) + 0.12 * v;

  // coronal holes, and dark filament channels with frayed edges
  let hole = smoothstep(0.56, 0.72, n4(p0 * 1.7 + w1 * 0.5 + 31.0).y) * (1.0 - min(near, 1.0));
  I *= 1.0 - 0.72 * hole;
  let rf = 1.0 - abs(2.0 * n4(q * 2.6 + 12.0).w - 1.0);
  var fil = smoothstep(0.88, 0.97, rf + h1 * 0.10 + (fin.z - 0.5) * 0.07);
  if (fil > 0.0) { fil *= smoothstep(0.45, 0.6, n4(p0 * 2.3 + 21.0).z); }
  I *= 1.0 - 0.86 * fil * (1.0 - min(plage, 1.0)) * S.conv;

  // bright network points all over, then the active regions
  I += pow(f50.w * (0.60 + 0.55 * fin.w), 9.0) * (0.4 + max(h2, 0.0) * 2.0) * 9.0 * (1.0 - hole) * (1.0 - S.giant * 0.6);
  let tex = 0.12 + 2.2 * v * v + 1.5 * max(h1 + h2 + h3 * 0.8, 0.0) + 1.2 * f50.x * f50.x;
  let kern = pow(max(f50.w * 0.62 + fin.w * 0.62 + (h2 + h3) * 0.16, 0.0), 9.0);
  I += near * 0.14 * tex + min(plage, 1.8) * (tex * 0.62 + kern * 6.0) + core * (0.10 + 3.0 * f50.x * fin.x + 2.0 * v * v) * 3.6;

  // the flash where an eruption leaves
  for (var j = 0; j < ${NEV}; j++) {
    let e = S.ev[j]; let c0 = normalize(e.a + e.b); let dd = n - c0;
    I += e.amp * 14.0 * exp(-dot(dd, dd) / (0.012 * e.amp + 1e-5) * (0.5 + med.x)) * exp(-e.ph * 9.0) * smoothstep(0.0, 0.015, e.ph);
  }
  // looking along the limb we look through more of the glowing layer: it brightens, it never darkens
  let lb = 1.0 - mu;
  I = I * (1.0 + 0.9 * lb * lb) + 0.07 * lb * lb + 0.55 * pow(lb, 8.0) * (0.55 + 0.9 * v);
  return I;
}

// PROTOTYPE sun-today: today's picture of the Sun, wrapped in longitude and latitude (R 304, G 171, A how well seen)
@group(0) @binding(3) var sunTex: texture_2d<f32>;
@group(0) @binding(4) var sunSmp: sampler;
struct SunBlend { a: vec4f, b: vec4f, c: vec4f };   // lo, hi, jit, mean / mg, mc, fixed, gain / gamma, style, net size
@group(0) @binding(5) var<uniform> SB: SunBlend;

// the distance to the nearest and second-nearest of a cell's jittered points: their difference is 0 on a cell's edge
fn cells(p: vec3f) -> vec2f {
  let i = floor(p); let f = p - i;
  var d1 = 9.0; var d2 = 9.0;
  for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let o = vec3f(f32(x), f32(y), f32(z));
    let h = pcg(vec3u(vec3i(i + o) + vec3i(100000)));
    let r = o + 0.1 + h * 0.8 - f;
    let d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
  } } }
  return vec2f(sqrt(d1), sqrt(d2));
}
// the quiet Sun the way SDO sees it at 304 angstrom: the chromospheric network. Supergranules, cells about 30,000 km
// (2.5 degrees) across, outlined by the magnetic field swept to their edges: bright, broken, knotted edges, dim mottled
// insides, and the same brightness all over at large scales. No coronal holes or wide dark channels: in 304 they hardly
// show. Plage where a made-up active region is: the same network, crowded and bright
// detail down to about a pixel: the real picture has it, so the made-up part beside it needs it too
fn lodN(freq: f32) -> f32 { return smoothstep(0.55, 1.8, S.rpx / freq); }
fn network304(n: vec3f, mu: f32) -> f32 {
  let F = 1.0 / sqrt(max(mu, 0.02)); let T = S.t * S.speed;
  let N = SB.c.z;                                         // cells a radian
  let p0 = n + S.seed * 17.0;
  let w1 = n4(p0 * 3.0 + vec3f(0.0, T * 0.004, 0.0)).xyz - 0.5;
  let w2 = n4(p0 * N * 0.45 + 9.0).xyz - 0.5;
  let p = (p0 + w1 * 0.05) * N + w2 * 0.55;               // the cells bent a little, so none is round
  let c = cells(p); let e = c.y - c.x;
  let lane = 1.0 - smoothstep(0.0, 0.48, e + (n4(p * 2.6 + 3.0).x - 0.5) * 0.5);
  // the edges are not lines but clumps of fuzzy knots, some bright, many faint, with wide gaps
  let k1 = n4(p * 2.3 + 11.0); let k2 = n4(ASKEW * p * 5.1 + 17.0);
  let knots = smoothstep(0.42, 0.95, k1.x * 0.62 + k2.y * 0.50);
  // and the network gathers: brighter stretches a few cells long, fainter ones between
  let clump = smoothstep(0.25, 0.8, n4(p * 0.45 + 37.0).x);
  let pts = pow(k2.w, 5.0) * 2.2 * lodN(N * 5.1 * F);
  // inside the cells: dim mottles and a fine grain
  let mott = (n4(ASKEW * p * 3.7 + 23.0).z - 0.5) * 0.9 + (n4(ASKEW * p * 9.0 + 29.0).y - 0.5) * 0.6 * lodN(N * 9.0 * F);
  let grain = (n4(ASKEW * p * 21.0 + 31.0).x - 0.5) * lodN(N * 21.0 * F);
  // a finer network inside, from close by
  let c2 = cells(ASKEW * p * 2.7 + 5.0); let lane2 = (1.0 - smoothstep(0.0, 0.22, c2.y - c2.x)) * lodN(N * 2.7 * F);
  // plage: made-up active regions, the network crowded and bright about both feet
  var plage = 0.0; var core = 0.0;
  for (var i = 0; i < i32(S.nAR); i++) {
    let g = S.reg[i];
    let da = n - g.a; let db = n - g.b; let s2 = g.sep * g.sep;
    let a2 = dot(da, da); let b2 = dot(db, db);
    if (min(a2, b2) > s2 * 14.0) { continue; }
    let ba = g.b - g.a; let hh = clamp(dot(da, ba) / dot(ba, ba), 0.0, 1.0); let ds = da - ba * hh;
    let tear = 0.6 + 1.6 * k1.y;
    plage += g.str * exp(-dot(ds, ds) / (s2 * 0.55) * tear);
    core += g.str * S.fl[i / 4][i % 4] * (exp(-a2 / (s2 * 0.030) * tear) + 0.8 * exp(-b2 / (s2 * 0.022) * tear));
  }
  let big = (n4(p0 * 1.4 + 41.0).x - 0.5) * 0.25;         // large scales: only a gentle swell
  // speckle: small sharp bright points everywhere, more of them on the network
  let spk = pow(n4(ASKEW * p * 12.0 + 47.0).x, 6.0) * lodN(N * 12.0 * F) + pow(n4(ASKEW * p * 27.0 + 53.0).z, 7.0) * lodN(N * 27.0 * F);
  var I = 0.045 + 0.09 * mott + 0.06 * grain
        + lane * (0.02 + knots * (0.20 + 0.40 * clump)) + lane2 * 0.02 * knots + pts * (0.2 + lane) * 0.10
        + spk * (0.35 + 0.9 * lane) * 0.45;
  // darker and brighter stretches a few cells wide
  I *= 0.65 + 0.7 * n4(p * 0.22 + 61.0).y;
  I *= 1.0 + big;
  I += min(plage, 1.6) * (0.10 + 0.55 * lane + 0.45 * knots + 0.25 * lane2) + core * (0.3 + 0.8 * knots);
  // a few thin dark filaments, where the noise has a narrow ridge
  let rf = 1.0 - abs(2.0 * n4(p0 * 2.6 + 12.0).w - 1.0);
  let fil = smoothstep(0.955, 0.99, rf + (k1.z - 0.5) * 0.05) * smoothstep(0.62, 0.72, n4(p0 * 2.3 + 21.0).z);
  I *= 1.0 - 0.75 * fil * (1.0 - min(plage, 1.0));
  // eruptions' flash, as on the made-up surface
  for (var j = 0; j < ${NEV}; j++) {
    let ev = S.ev[j]; let c0 = normalize(ev.a + ev.b); let dd = n - c0;
    I += ev.amp * 2.0 * exp(-dot(dd, dd) / (0.012 * ev.amp + 1e-5)) * exp(-ev.ph * 9.0) * smoothstep(0.0, 0.015, ev.ph);
  }
  let lb = 1.0 - mu;
  return I * (1.0 + 0.6 * lb * lb) + 0.03 * lb * lb;
}
fn sunToday(n: vec3f, mu: f32, made: f32) -> f32 {
  let mode = u32(S.spare + 0.5) & 3u; let ch = u32(S.spare + 0.5) >> 2u;
  // the star's frame here: x toward Earth, y north, z east; the map's longitude runs west from Earth
  let lon = atan2(-n.z, n.x); let lat = asin(clamp(n.y, -1.0, 1.0));
  let uv = vec2f(lon / 6.2831853 + 0.5, 0.5 - lat / 3.14159265);
  // no derivatives in a branch: the mip level from how many map texels a screen pixel spans
  let dims = vec2f(textureDimensions(sunTex));
  let lod = log2(max(dims.x / 6.2831853 / (S.rpx * max(mu, 0.05)), 1e-3));
  let t = textureSampleLevel(sunTex, sunSmp, uv, lod);
  let v = select(t.r, t.g, ch == 1u);
  var real = SB.b.w * pow(v, SB.c.x);
  let lb = 1.0 - mu;
  real = real * (1.0 + 0.5 * lb * lb);
  if (mode == 2u) { return mix(0.012, real, smoothstep(0.02, 0.1, t.a)); }   // where no spacecraft sees: dark
  // how sharp the picture is from here: the spacecraft's view of the point against ours. From the spacecraft's own side
  // the picture holds right to the limb; seen from the side, its foreshortened edge gives way to the made-up surface.
  // The edge of the hand-over is broken up by noise, so it reads as structure rather than a line
  let jit = ((n4(n * 6.0 + 50.0).x - 0.5) + (n4(n * 23.0 + 80.0).y - 0.5) * 0.45) * SB.a.z;
  let sharp = select(t.a / max(mu, 0.04), t.a, SB.b.z > 0.5);
  // the picture's own edge (its limb seen edge-on, where it meets nothing) never shows, whatever the noise does
  let w = smoothstep(SB.a.x, max(SB.a.y, SB.a.x + 0.001), sharp + jit * smoothstep(0.08, 0.25, t.a)) * smoothstep(0.06, 0.14, t.a);
  // the made-up surface brought to the real one's level and contrast
  let m = SB.a.w;
  let made2 = m + (made * SB.b.x - m) * SB.b.y;
  // a blend that keeps the contrast: two unrelated textures cross-faded go flat in the middle
  let d = (real - m) * w + (made2 - m) * (1.0 - w);
  return max(m + d / sqrt(w * w + (1.0 - w) * (1.0 - w)), 0.0);
}

@fragment fn fs(inp: VO) -> @location(0) vec4f {
  let q = inp.q; let r = length(q); let T = S.t * S.speed;
  let qn = q / max(r, 1e-5);
  let rim = qn.x * S.ar + qn.y * S.au;
  let edge = edgeAt(rim);
  let re = r / edge;
  let cov = clamp((1.0 - re) * S.rpx + 0.5, 0.0, 1.0);
  var I = 0.0;
  if (re < 1.0 + 1.0 / S.rpx) {
    let x = min(re, 0.99999); let mu = sqrt(1.0 - x * x);
    let n = normalize(qn.x * x * S.ar + qn.y * x * S.au + mu * S.az);
    var Is = 0.0;
    // PROTOTYPE sun-today: with today's picture, the made-up part is the 304 network (style 0) or the 1.2 surface (1)
    if (S.spare > 0.5) { Is = sunToday(n, mu, select(network304(n, mu), surface(n, mu), SB.c.y > 0.5)); } else { Is = surface(n, mu); }
    I = Is * cov;
  }
  // ---------- above the limb ----------
  let h = max(re - 1.0, 0.0);
  var O = 0.0;
  if (cov < 1.0) {
    var act = 0.0;
    for (var i = 0; i < i32(S.nAR); i++) {
      let g = S.reg[i]; let dm = rim - normalize(g.a + g.b);
      act += g.str * exp(-dot(dm, dm) / (g.sep * g.sep * 2.2 + 0.004));
    }
    let Ls = mix(1.0, 0.35, S.giant);
    let u = rim * Ls;
    // the rim itself, a fuzz of spicules, taller wisps leaning over, and a haze above the regions
    let sway = (n4(u * 9.0 + vec3f(T * 0.05, 0.0, 0.0)).xyz - 0.5) * h * 1.2;
    let f1 = n4((u + sway) * 120.0 + vec3f(0.0, h * 9.0 - T * 0.25, 0.0)).x;
    let f2 = n4((u + sway) * 46.0 + vec3f(h * 7.0 - T * 0.12, 0.0, 0.0)).y;
    let f3 = n4((u + sway * 1.6) * 17.0 + vec3f(0.0, 0.0, h * 4.0 - T * 0.06)).z;
    let f4 = n4(u * 4.0 + vec3f(0.0, T * 0.02, 5.0)).w;
    let big = 1.0 + 1.6 * S.giant;
    // from close by the rim draws in to a sharp line, and single spicules stand out of the fuzz
    let near = lod(260.0 * Ls);
    let f0 = n4((u + sway * 0.6) * 300.0 + vec3f(0.0, h * 14.0 - T * 0.3, 2.0)).w;
    O = mix(0.95 * exp(-h / (0.006 * big)), 0.62 * exp(-h / (0.006 * big)) + 0.55 * exp(-h / (0.0020 * big)), near)
      + near * 1.5 * pow(f0, 3.0) * exp(-h / ((0.002 + 0.040 * f0 * f0 * f1) * big))
      + 0.75 * f1 * exp(-h / ((0.004 + 0.022 * f1 * f2) * big))
      + 0.42 * f2 * f2 * exp(-h / ((0.016 + 0.05 * f3 * f4) * big))
      + 0.55 * pow(f3, 3.0) * f4 * exp(-h / ((0.05 + 0.08 * act) * big))
      + 0.10 * exp(-h / (0.055 * big))
      + act * (0.22 * exp(-h / 0.07) + 0.9 * f2 * f3 * exp(-h / 0.10));
    O *= (1.0 - cov) * (1.0 - smoothstep(0.34, 0.58, r - 1.0));
  }
  return vec4f(S.tint * (I + O), cov);
}`;

const STRANDS = HEAD + /* wgsl */`
struct VO { @builtin(position) pos: vec4f, @location(0) v: f32, @location(1) I: f32, @location(2) cam: vec3f, @location(3) heat: f32 };
struct P { p: vec3f, I: f32, w: f32, heat: f32 };

// one point of a coronal strand. Strands of a region share a few footpoints, so they come out as fans and arcades
fn corona(ri: u32, k: u32, s: f32) -> P {
  let g = S.reg[ri];
  let r0 = pcg(vec3u(ri * 7u + 3u, k, 11u)); let r1 = pcg(vec3u(ri * 7u + 3u, k, 23u)); let r2 = pcg(vec3u(ri, k, 37u));
  let T = S.t * S.speed;
  let up = normalize(g.a + g.b); let along = normalize(g.b - g.a); let side = cross(up, along);
  let ca = u32(r0.x * 4.0); let cb = u32(r0.y * 4.0);
  let oa = pcg(vec3u(ri, ca, 51u)) - 0.5; let ob = pcg(vec3u(ri, cb, 67u)) - 0.5;
  let fa = normalize(g.a + g.sep * (along * (oa.x * 0.45 + (r1.x - 0.5) * 0.10) + side * (oa.y * 0.9 + (r1.y - 0.5) * 0.10)));
  let fb = normalize(g.b + g.sep * (along * (ob.x * 0.6 + (r1.z - 0.5) * 0.12) + side * (ob.y * 1.0 + (r2.x - 0.5) * 0.12)));
  var o: P;
  // each strand brightens and fades on its own, as its gas heats and drains
  let fl = n4(vec3f(f32(k) * 0.713 + 0.3, T * 0.16 + r2.y * 9.0, f32(ri) * 1.3)).x;
  let life = pow(smoothstep(0.42, 0.8, fl), 2.0) * 3.0 + 0.045;
  let run = 0.55 + 0.9 * n4(vec3f(s * 5.0 - T * 0.35, f32(k) * 0.37, f32(ri))).y;
  if (r2.z < 0.66) {
    // a closed loop: an omega, narrower at the feet than across the shoulders, leaning out of the vertical
    let mid = (fa + fb) * 0.5; let hv = (fb - fa) * 0.5; let hw = length(hv); let ax = hv / max(hw, 1e-5);
    let sd = normalize(cross(up, ax));
    let hc = pcg(vec3u(ri, ca * 5u + cb, 83u));                 // strands between the same two feet rise together
    let lean = (oa.z + ob.z) * 1.4 + (r0.z - 0.5) * 0.30;
    let ul = normalize(up * cos(lean) + sd * sin(lean));
    let ph0 = -0.42; let ph = mix(ph0, 3.14159265 - ph0, s);
    let H = hw * (0.75 + 1.1 * hc.x * hc.x) * (0.70 + 0.60 * r1.x);
    let sway = (n4(vec3f(s * 2.0, f32(k) * 0.05, T * 0.25)).xyz - 0.5) * hw * 0.18 * sin(3.14159265 * s);
    o.p = mid - ax * hw * cos(ph) / cos(ph0) + ul * H * (sin(ph) - sin(ph0)) / (1.0 - sin(ph0)) + sway;
    let ft = min(s, 1.0 - s);
    o.I = (0.62 + 0.9 * exp(-ft * 13.0)) * life * run;
  } else {
    // an open strand: out of one foot, away from the other pole, curving up and thinning into nothing
    let aEnd = r1.x < 0.6;
    let foot = select(fb, fa, aEnd); let outw = select(along, -along, aEnd);
    let ang = (r0.z - 0.5) * 2.1 + select(ob.z, oa.z, aEnd);
    let dir = normalize(outw * cos(ang) + side * sin(ang) + up * (0.25 + 0.8 * r1.y));
    let len = min(g.sep, 0.16) * (0.7 + 1.5 * r1.z * r1.z + 0.6 * r2.x);
    let bend = (r2.y - 0.5) * 0.9;
    o.p = foot + dir * len * s + (up * 0.75 + side * bend) * len * s * s;
    o.I = pow(1.0 - s, 1.7) * (0.35 + 0.8 * exp(-s * 7.0)) * life * run;
  }
  o.I *= g.str * 0.78 * (1.0 - 0.55 * S.giant) * clamp(g.sep / 0.17, 0.35, 1.2) * smoothstep(0.0, 0.02, s) * smoothstep(1.0, 0.98, s);
  o.I *= clamp(S.many - f32(k), 0.0, 1.0) * (1.0 + 0.25 * S.fine);   // the next strand fades in, it never pops
  o.w = (0.0018 + 0.0036 * r1.y * r1.y) * (1.0 - 0.5 * S.fine);
  o.heat = 0.55 + 0.45 * r0.y;
  return o;
}

// one point of a prominence: a rope of torn strands on an arch, and threads hanging from it; it rises, unwinds and frays
fn arch(e: Event, id: u32, s: f32, high: f32) -> vec3f {
  let mid = (e.a + e.b) * 0.5; let up = normalize(mid); let hv = (e.b - e.a) * 0.5; let hw = length(hv); let ax = hv / max(hw, 1e-5);
  let sd = cross(up, ax); let ph = e.ph; let A = e.amp;
  let skew = sin(f32(id) * 5.1 + e.a.x * 40.0);                // no two arches alike
  let a = mix(-0.25, 3.3916, s); let top = sin(3.14159265 * s);
  let rise = select(0.34 + 0.22 * ph, 0.20 + 1.45 * pow(ph, 1.4), id == 0u);   // the first one leaves, the others hang and drain
  let ul = normalize(up + sd * 0.4 * skew + ax * (0.45 * skew + 0.7 * skew * ph) * top);
  // the arch itself is uneven: humps and a sag, not a drawn curve
  let hump = 1.0 + 0.55 * (n4(vec3f(s * 2.7, f32(id) * 3.1 + S.t * 0.03, e.a.y * 9.0)).x - 0.5) * top;
  return mid - ax * hw * (1.0 + 0.7 * ph) * cos(a) / 0.9689 + ul * A * rise * high * hump * (sin(a) + 0.2474) / 1.2474;
}
fn prominence(e: Event, k: u32, id: u32, s: f32) -> P {
  let r0 = pcg(vec3u(k, id, 91u)); let r1 = pcg(vec3u(k, id, 97u));
  let T = S.t; let ph = e.ph; let A = e.amp; let up = normalize(e.a + e.b);
  var o: P; var p: vec3f; var I = 0.0; var free = 1.0;
  let hang = k % 5u < select(3u, 1u, id == 0u);
  if (hang) {
    // a thread from the arch down toward the surface, wavering
    let at = 0.08 + 0.84 * r0.x; let tp = arch(e, id, at, 0.75 + 0.5 * r0.y);
    let ft = normalize(tp + (r1 - 0.5) * 0.10 * A); let L = 0.25 + 0.75 * r0.z;
    p = mix(tp, ft, s * L);
    I = 0.9 * sin(3.14159265 * min(s * 1.1, 1.0));
    free = 0.55;
  } else {
    p = arch(e, id, s, 0.80 + 0.42 * r0.x * r0.x);
    let c0 = arch(e, id, s, 0.55); let top = sin(3.14159265 * s);
    let th = 6.2831853 * (r0.y + s * (1.9 - ph)) + T * 0.22;
    let rad = normalize(p - c0 + up * 1e-3); let sd = normalize(cross(rad, e.b - e.a));
    p += (rad * cos(th) + sd * sin(th)) * A * (0.008 + 0.085 * r0.z * r0.z) * (0.35 + 0.65 * top) * (0.8 + 1.8 * ph);
    // lit over a stretch of its length only, and the stretches wander
    let c = fract(r1.x + T * 0.025 * (r1.z - 0.5)); let ws = 0.09 + 0.30 * r1.y;
    I = 1.5 * exp(-(s - c) * (s - c) / (ws * ws));
    free = smoothstep(0.0, 0.12, min(s, 1.0 - s));
  }
  // turbulence: each strand its own, at two sizes, more as it rises
  let n1 = n4(p * 3.4 / A + vec3f(0.0, T * 0.07, r0.x * 1.7)).xyz - 0.5;
  let n2 = n4(p * 10.0 / A + vec3f(T * 0.13, r1.z * 2.0, r0.y * 5.0)).xyz - 0.5;
  p += (n1 * (0.13 + 0.42 * ph) + n2 * (0.050 + 0.10 * ph)) * A * free;
  // knots of gas, some falling back down
  let kn = n4(vec3f(s * select(11.0, 4.0, hang) + (0.5 - r1.x) * T * 0.5, f32(k) * 0.61, T * 0.15 + f32(id))).x;
  let kn2 = mix(0.5, n4(vec3f(s * select(34.0, 9.0, hang), f32(k) * 0.29, T * 0.3)).y, smoothstep(0.10, 0.35, A));   // on a small one the finest knots would only sparkle
  let on = smoothstep(0.0, 0.05, ph) * pow(1.0 - ph, 0.8);
  o.p = p;
  o.I = I * (0.03 + 4.2 * pow(kn, 4.0) * (0.25 + 1.3 * kn2 * kn2)) * on * (1.0 + 2.0 * exp(-ph * 8.0));
  o.w = (0.0016 + 0.0060 * r1.y * r1.y * kn) * (0.45 + A) * (1.0 - 0.4 * S.fine);
  o.heat = 0.1 + 0.4 * kn;
  return o;
}

@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VO {
  var o: VO;
  let nc = u32(S.perAR) * u32(S.nAR);
  let seg = vi / 6u; let c = vi % 6u;
  let endK = seg + select(0u, 1u, c == 1u || c == 3u || c == 4u);
  let v = select(-1.0, 1.0, c == 2u || c == 4u || c == 5u);
  let ds = 1.0 / (S.segs * select(3.0, 1.0, ii < nc)); let s = f32(endK) * ds;
  var A: P; var B: P;
  if (ii < nc) {
    let ri = ii / u32(S.perAR); let k = ii % u32(S.perAR);
    if (S.reg[ri].str < 0.02) { o.pos = vec4f(2.0, 2.0, 2.0, 1.0); return o; }
    A = corona(ri, k, s); B = corona(ri, k, s + ds * 0.5);
  } else {
    let pe = u32(S.perAR) * 2u;                       // strands in a prominence
    let j = ii - nc; let id = min(j / pe, ${NEV - 1}u);
    if (S.ev[id].amp < 0.01) { o.pos = vec4f(2.0, 2.0, 2.0, 1.0); return o; }
    A = prominence(S.ev[id], j % pe, id, s); B = prominence(S.ev[id], j % pe, id, s + ds * 0.5);
  }
  let pa = vec3f(dot(A.p, S.ar), dot(A.p, S.au), dot(A.p, S.az));
  let pb = vec3f(dot(B.p, S.ar), dot(B.p, S.au), dot(B.p, S.az));
  let e = edgeAt(normalize(pa.x * S.ar + pa.y * S.au + 1e-6 * S.az));
  let dir = normalize((pb.xy - pa.xy) * vec2f(1.0, -1.0) + vec2f(1e-7, 0.0));
  let wWant = A.w * S.rpx; let w = max(wWant, 0.62);
  let px = S.c + pa.xy * e * vec2f(1.0, -1.0) * S.rpx + vec2f(-dir.y, dir.x) * v * w * 2.0;
  o.pos = vec4f(px.x / S.size.x * 2.0 - 1.0, 1.0 - px.y / S.size.y * 2.0, 0.0, 1.0);
  o.v = v; o.I = A.I * wWant / w; o.cam = pa; o.heat = A.heat;
  return o;
}
@fragment fn fs(i: VO) -> @location(0) vec4f {
  let r = length(i.cam.xy);
  var I = i.I * exp(-i.v * i.v * 4.0);
  I *= select(smoothstep(0.985, 1.005, r), 1.0, i.cam.z > 0.0);   // behind the star
  // loops run hotter than the ground: their colour leans to the next step of the same ramp
  let col = mix(S.tint, max(S.tint, vec3f(0.35)) * vec3f(1.0, 1.0, 0.6), i.heat * 0.35);
  return vec4f(col * I, 0.0);
}`;

const POST = /* wgsl */`
struct Post { step: vec2f, thresh: f32, alpha: f32, c: vec2f, size: vec2f, hue: f32, dock: f32, s1: f32, dim: f32, gold: vec3f, rpx: f32, glow: vec3f, boost: f32, reach: vec3f, clear: f32 };
@group(0) @binding(0) var<uniform> U: Post;
@group(0) @binding(1) var smp: sampler;
@group(0) @binding(2) var t0: texture_2d<f32>;
struct VO { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) v: u32) -> VO {
  let p = vec2f(f32((v << 1u) & 2u), f32(v & 2u));
  var o: VO; o.pos = vec4f(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0); o.uv = p; return o;
}
fn tap(uv: vec2f) -> vec3f {
  let c = min(textureSampleLevel(t0, smp, uv, 0.0).rgb, vec3f(24.0));
  let m = max(c.r, max(c.g, c.b));
  return c * max(m - U.thresh, 0.0) / max(m, 1e-4);     // the bright parts only
}
@fragment fn down(i: VO) -> @location(0) vec4f {
  let s = U.step;
  return vec4f((tap(i.uv + s * vec2f(-1, -1)) + tap(i.uv + s * vec2f(1, -1)) + tap(i.uv + s * vec2f(-1, 1)) + tap(i.uv + s * vec2f(1, 1))) * 0.25, 1.0);
}
@fragment fn blur(i: VO) -> @location(0) vec4f {
  var c = textureSampleLevel(t0, smp, i.uv, 0.0).rgb * 0.1964826;
  let o = array<vec2f, 3>(vec2f(1.4117647, 0.2969069), vec2f(3.2941176, 0.0944703), vec2f(5.1764706, 0.0103813));
  for (var k = 0; k < 3; k++) {
    c += (textureSampleLevel(t0, smp, i.uv + U.step * o[k].x, 0.0).rgb + textureSampleLevel(t0, smp, i.uv - U.step * o[k].x, 0.0).rgb) * o[k].y;
  }
  return vec4f(c, 1.0);
}
@group(0) @binding(3) var t1: texture_2d<f32>;
@group(0) @binding(4) var t2: texture_2d<f32>;
@fragment fn final_(i: VO) -> @location(0) vec4f {
  let h = textureSampleLevel(t0, smp, i.uv, 0.0) * U.alpha;
  var c = h.rgb + (textureSampleLevel(t1, smp, i.uv, 0.0).rgb * 0.38 + textureSampleLevel(t2, smp, i.uv, 0.0).rgb * 0.42) * U.alpha;
  c *= U.boost;
  // the page darkens behind the dock (#fade), and yellow only darkened is olive green: cool the gas there first, so it
  // goes down the ramp through orange to red
  c *= mix(1.0, 0.22, smoothstep(1.0 - U.dock, 1.0 - 0.5 * U.dock, i.uv.y));
  // SDO's colour ramp: the strong channel leads, the others follow late, so faint gas is deep red, bright gas climbs
  // through orange and yellow to white (for a hot star: deep blue to white)
  let m = max(max(c.r, max(c.g, c.b)), 1e-4);
  var g = c * pow(vec3f(m / 1.5), (1.0 - c / m) * 0.50);
  // the glare: a core, and two skirts that start at the limb. Paler and hotter toward the middle
  let r = length(i.pos.xy - U.c); let q = max(r - U.rpx, 0.0);
  let hue = mix(pow(U.gold, vec3f(U.hue)), U.gold, smoothstep(0.0, 1.0, q / U.reach.y));
  g += hue * (U.glow.x * exp(-r * r / (U.reach.x * U.reach.x))
    + (U.glow.y * exp(-q / U.reach.y) + U.glow.z * exp(-q / U.reach.z)) * (1.0 - U.clear * clamp(U.rpx + 0.5 - r, 0.0, 1.0)));
  let cov = clamp(h.a, 0.0, 1.0);
  // half a step of noise, or the wide glare shows its steps on an 8-bit screen
  let n = fract(52.9829189 * fract(dot(i.pos.xy, vec2f(0.06711056, 0.00583715)))) - 0.5;
  // exposing for the star sinks the sky behind it
  let sky = 1.0 - (1.0 - cov) * (1.0 - U.dim * U.alpha);
  let o = 1.0 - exp(-g);
  return vec4f(max(o + n / 255.0 * step(vec3f(0.002), o), vec3f(0.0)), sky);
}`;

// ---------- the CPU side: where the regions and eruptions are at a given second ----------
const fract = (x: number) => x - Math.floor(x);
const hash = (a: number, b: number, c = 0) => fract(Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453);
const norm = (v: V3): V3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mad = (a: V3, b: V3, k: number): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const ease = (a: number, b: number, x: number) => sstep(Math.log(a), Math.log(b), Math.log(Math.max(x, 1e-30)));   // on a log scale

// a black body's colour, white at 8,000 K (Tanner Helland's fit)
function bbRaw(T: number): V3 {
  const t = T / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const c = [r, g, b].map((v) => Math.max(0, Math.min(255, v))), m = Math.max(...c) || 1;
  return c.map((v) => v / m) as V3;
}
function bb(T: number): V3 {
  const c = bbRaw(T), w = bbRaw(8000), v = c.map((x, i) => x / w[i]), m = Math.max(...v) || 1;
  return v.map((x) => x / m) as V3;
}

// ---------- the glare, by the disc's radius on screen R (pixels of a 1,000 pixel tall view) ----------
// from: where the sprite pass starts to hand its glare over, to: where it has. The sprite shader uses the same two
export const TAKE = { from: 0.004, to: 0.06 };
const drawn = (R: number) => ease(2.5, 8, R);              // how much of the drawn star shows
function glowAt(R: number) {
  // the core outshines the small disc, then lets its surface through; the skirts stay until the disc fills a good part
  // of the view, and shrink toward the limb as it does, so the light seems to sink into the star
  const k = 4 + 5 * (1 - ease(0.02, 1, R)), size = 2.2 + 3.4 * ease(0.08, 1, R) + R * 1.6 * (1 - 0.5 * ease(10, 60, R));
  return {
    amp: [(1 + 0.4 * k) * (1 - ease(8, 34, R)), 0.16 * k * (1 + 1.4 * ease(3, 16, R)) * (1 - ease(30, 260, R)), 0.035 * k * (1 + 0.8 * ease(1, 6, R)) * (1 - ease(14, 110, R))],
    reach: [size, size * 2.5 * (1 - 0.5 * ease(10, 80, R)), Math.min(size * 9, 60 + 2.2 * R)],
    clear: 0.85 * ease(16, 95, R),                         // the skirts step aside in front of the disc
    boost: 1 + 4 * (1 - ease(9, 90, R)),                  // and the small disc itself is overexposed
    hue: 0.35 + 0.65 * ease(6, 24, R),                     // under 1: paler in the middle, for the disc too small to see
    gold: ease(0.8, 60, R),                                // from the colour of the star in the sky to a deeper one
  };
}

// parsecs from the Sun, solar radii, kelvin; seen: this radius over the one the sprite pass works with
type Star = { pos: V3; R: number; T: number; seen: number };
type Ctx = {
  device: GPUDevice; format: GPUTextureFormat; timed: boolean; sprites: GPUBuffer;
  camPos: () => V3; basis: () => { r: V3; u: V3; f: V3 }; fov: () => number;
  selected: () => number;                                  // the selected star's row, or -1
  look: (row: number) => Promise<Star>;
};
const RSUN_PC = 2.2546e-8, NONE = 0xffffffff, SPRITES = 16 + 64 * 48;

export function createStar(ctx: Ctx) {
  const { device, format } = ctx;
  initSunToday(device);   // PROTOTYPE sun-today
  // PROTOTYPE sun-today: the surface's bind group carries today's picture, so it is made again when the picture changes
  let sunBG: GPUBindGroup | null = null, sunAt = -1;
  const sunU = device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const sunSampler = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear", addressModeU: "repeat", addressModeV: "clamp-to-edge", maxAnisotropy: 1 });
  function surfBind(g: { surf: GPURenderPipeline }): GPUBindGroup {
    if (sunBG && sunAt === sunToday.version()) return sunBG;
    sunAt = sunToday.version();
    return sunBG = device.createBindGroup({ layout: g.surf.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: buf } }, { binding: 1, resource: nzTex.createView() }, { binding: 2, resource: wrap },
      { binding: 3, resource: sunToday.texture().createView() }, { binding: 4, resource: sunSampler }, { binding: 5, resource: { buffer: sunU } }] });
  }
  const phone = matchMedia("(hover: none) and (pointer: coarse)").matches;
  // the same code for both. A desktop draws every pixel of its screen; a phone gets a smaller target, shorter smears
  // and fewer strands. many, segs: strands a region and pieces a strand, on a small disc and on one that fills the view
  const Q = phone ? { pixels: 0.55e6, taps: 4, many: [44, 60], segs: [18, 24] } : { pixels: Infinity, taps: 6, many: [130, 230], segs: [28, 48] };

  // how much of the view's height the page's fade behind the dock takes; measured again only when the size changes
  let dock = 0, dockAt = "";
  function dockShare(W: number, H: number): number {
    if (dockAt !== `${W} ${H}`) { dockAt = `${W} ${H}`; dock = (document.getElementById("fade")?.offsetHeight ?? 0) / Math.max(1, innerHeight); }
    return dock;
  }

  // 64 x 64 x 64 random bytes, four to a point; at() is the shader's n4().x, for what is the same all over the star
  const N = 64, noise = new Uint8Array(N * N * N * 4);
  { let s = 0x9e3779b9; for (let i = 0; i < noise.length; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; noise[i] = s & 255; } }
  function at(x: number, y: number, z: number): number {
    const c = [x, y, z].map((v) => { const i = Math.floor(v), t = v - i; return [i, t * t * (3 - 2 * t)]; });
    let sum = 0;
    for (let k = 0; k < 8; k++) {
      let w = 1, o = 0;
      c.forEach(([i, u], a) => { const up = k >> a & 1; w *= up ? u : 1 - u; o += ((i + up) & 63) * 64 ** a; });
      sum += w * noise[o * 4] / 255;
    }
    return sum;
  }

  // ---------- the GPU side. Compiled in the background: until it is ready a star keeps the sprite pass's look ----------
  const nzTex = device.createTexture({ size: [N, N, N], dimension: "3d", format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  device.queue.writeTexture({ texture: nzTex }, noise, { bytesPerRow: N * 4, rowsPerImage: N }, [N, N, N]);
  const wrap = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "repeat", addressModeV: "repeat", addressModeW: "repeat" });
  const clampS = device.createSampler({ magFilter: "linear", minFilter: "linear" });
  const uniform = (size: number) => device.createBuffer({ size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const buf = uniform(FLOATS * 4), finalU = uniform(112);
  type Gpu = { surf: GPURenderPipeline; strand: GPURenderPipeline; down: GPURenderPipeline; blur: GPURenderPipeline; final: GPURenderPipeline; surfBG: GPUBindGroup; strandBG: GPUBindGroup };
  let gpu: Gpu | null = null;
  void (async () => {
    const pipe = (code: string, fs: string, target: GPUColorTargetState) => {
      const module = device.createShaderModule({ code });
      return device.createRenderPipelineAsync({ layout: "auto", vertex: { module, entryPoint: "vs" }, fragment: { module, entryPoint: fs, targets: [target] }, primitive: { topology: "triangle-list" } });
    };
    const add: GPUBlendState = { color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "one", dstFactor: "one" } };
    const over: GPUBlendState = { color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" }, alpha: { srcFactor: "one", dstFactor: "one" } };
    const [surf, strand, down, blur, final] = await Promise.all([pipe(SURFACE, "fs", { format: HDR }), pipe(STRANDS, "fs", { format: HDR, blend: add }),
      pipe(POST, "down", { format: HDR }), pipe(POST, "blur", { format: HDR }), pipe(POST, "final_", { format, blend: over })]);
    const bg = (p: GPURenderPipeline) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer: buf } }, { binding: 1, resource: nzTex.createView() }, { binding: 2, resource: wrap }] });
    gpu = { surf, strand, down, blur, final, surfBG: null as unknown as GPUBindGroup, strandBG: bg(strand) };
  })().catch((e) => console.error("The close-up star is off:", e));

  const texture = (w: number, h: number) => device.createTexture({ size: [w, h], format: HDR, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
  const composite = (g: Gpu, t: GPUTexture[]) => device.createBindGroup({ layout: g.final.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: finalU } }, { binding: 1, resource: clampS },
    ...t.map((x, k) => ({ binding: k + 2, resource: x.createView() }))] });
  type Target = { w: number; h: number; hdr: GPUTextureView; bg: GPUBindGroup; texs: GPUTexture[]; steps: { p: GPURenderPipeline; bg: GPUBindGroup; to: GPUTextureView }[] };
  let target: Target | null = null, onlyGlare: GPUBindGroup | null = null;
  function makeTarget(g: Gpu, w: number, h: number): Target {
    if (target && target.w === w && target.h === h) return target;
    drop();
    const mk = (d: number) => texture(Math.ceil(w / d), Math.ceil(h / d));
    const hdr = mk(1), a4 = mk(4), b4 = mk(4), a16 = mk(16), b16 = mk(16);
    const step = (p: GPURenderPipeline, from: GPUTexture, to: GPUTexture, sx: number, sy: number, thresh = 0) => {
      const u = uniform(112); device.queue.writeBuffer(u, 0, new Float32Array([sx, sy, thresh, 1]));
      return { p, to: to.createView(), bg: device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: u } }, { binding: 1, resource: clampS }, { binding: 2, resource: from.createView() }] }) };
    };
    return target = { w, h, hdr: hdr.createView(), bg: composite(g, [hdr, a4, a16]), texs: [hdr, a4, b4, a16, b16], steps: [
      step(g.down, hdr, a4, 1 / w, 1 / h, 1.5), step(g.blur, a4, b4, 1 / a4.width, 0), step(g.blur, b4, a4, 0, 1 / a4.height),
      step(g.down, a4, a16, 1 / a4.width, 1 / a4.height), ...[1.2, 2.6].flatMap((r) => [step(g.blur, a16, b16, r / a16.width, 0), step(g.blur, b16, a16, 0, r / a16.height)])] };   // twice, or the glow has corners
  }
  function drop() { target?.texs.forEach((t) => t.destroy()); target = null; }

  // ---------- which star ----------
  // The splat pass lists the stars the camera is close to; the list comes back a frame or two later. So whatever hides
  // a star from the atlas (the distance error slider, a star type singled out) hides this one too
  const back = device.createBuffer({ size: SPRITES, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  let reading = false, copied = false;
  const looks = new Map<number, Star | "asked">();
  let row = NONE, star: Star | null = null, listed = false;
  // the star it is about to change to (null: to none). The one before fades back into the sprite pass's glare first and
  // the new one fades in, a third of a second each, so nothing jumps when another star becomes the nearest
  let next: { row: number; star: Star | null } | null = null, share = 0, stepped = 0;
  function turn() {
    const now = performance.now(), by = Math.min(0.25, Math.max(0, now - stepped) / 330); stepped = now;
    if (!next) { share = Math.min(1, share + by); return; }
    share = on ? share - by : 0;                           // out of view or too small to tell: at once
    if (share > 0) return;
    share = 0; row = next.row; star = next.star; next = null; scale = FULL; ms = late = held = 0; wait = 75;
  }
  function choose(list: ArrayBuffer) {
    const f = new Float32Array(list), u = new Uint32Array(list), n = Math.min(u[0], 64), sel = ctx.selected(), least = 2e-4 * screen[1] / 1000;
    let best = -1, most = least, mine = false;
    for (let i = 0; i < n; i++) {
      const o = 4 + i * 12, id = u[o + 9];
      const L = looks.get(id), seen = L && L !== "asked" ? L.seen : 1;
      const R = f[o + 3] * seen * (id === sel ? 3 : id === row ? 1.4 : 1);   // the selected one unless another is much larger on screen
      if (id === row) mine = true;
      if (R > most) { most = R; best = id; }
    }
    listed = mine || u[0] > 64;
    if (best < 0) { if (!listed && centred() && row !== NONE) next = { row: NONE, star: null }; return; }
    if (best === row) { next = null; return; }
    const L = looks.get(best);
    if (L === undefined) { looks.set(best, "asked"); ctx.look(best).then((s) => looks.set(best, s), () => setTimeout(() => looks.delete(best), 5000)); }   // no answer: ask again in a while
    if (L && L !== "asked") next = { row: best, star: L };
  }
  // the list leaves out a star whose middle is well off screen; its disc can still be in view
  let mid: [number, number] = [0, 0], ahead = false;
  const centred = () => ahead && mid[0] > -800 && mid[1] > -800 && mid[0] < screen[0] + 800 && mid[1] < screen[1] + 800;

  // ---------- one frame ----------
  let screen: [number, number] = [1, 1];                   // the canvas, in device pixels
  // how finely it is drawn: every pixel, fewer on a phone, fewer again when a frame takes too long
  const FULL = 1, LEAST = 0.5;
  let scale = FULL, ms = 0, late = 0, held = 0, wait = 75;                // wait: frames before a finer try
  let rpx = 0, alpha = 0, sinking = 0, on = false, nAR = 0, many = 0, segs = 0;
  const f = new Float32Array(FLOATS);
  const sites: { epoch: number; a: V3; b: V3; amp: number }[] = Array.from({ length: NEV }, () => ({ epoch: -1, a: [1, 0, 0], b: [1, 0, 0], amp: 0 }));
  let lastRow = NONE;
  function toStar(v: V3, tilt: number, spin: number): V3 {
    const cx = Math.cos(tilt), sx = Math.sin(tilt), cy = Math.cos(spin), sy = Math.sin(spin);
    const y = cx * v[1] - sx * v[2], z = sx * v[1] + cx * v[2];
    return [cy * v[0] + sy * z, y, -sy * v[0] + cy * z];
  }

  // before the frame is written: where the star is and how large. True once it is drawn here
  function place(W: number, H: number): boolean {
    turn();
    screen = [W, H]; on = false; alpha = 0; ahead = false;
    device.queue.writeBuffer(ctx.sprites, 4, new Float32Array([share, star?.seen ?? 1]));   // for the sprite pass's half of the hand-over
    if (!gpu || row === NONE || !star) return false;
    const cam = ctx.camPos(), rel = [0, 1, 2].map((i) => star!.pos[i] - cam[i]) as V3, d = Math.hypot(...rel), R = star.R * RSUN_PC;
    const { r, u, f: fwd } = ctx.basis(), focal = H / 2 / Math.tan(ctx.fov() / 2), z = dot(rel, fwd);
    if (!(z > 0) || d <= R * 1.001) return false;
    const sn = R / d; rpx = sn / Math.sqrt(1 - sn * sn) * focal;
    mid = [W / 2 + dot(rel, r) / z * focal, H / 2 - dot(rel, u) / z * focal]; ahead = true;
    const R0 = rpx * 1000 / H;
    if (R0 < TAKE.from) return true;                       // the sprite pass still has it all
    alpha = drawn(R0) * share; sinking = 0.95 * sstep(12, 110, R0) * share; on = true;
    return true;
  }
  function update(time: number) {
    if (!on || !gpu || !star) return;
    const [W, H] = screen, { r, u, f: fwd } = ctx.basis(), R0 = rpx * 1000 / H, G = glowAt(R0), take = ease(TAKE.from, TAKE.to, R0) * share;
    const seed = row * 2654435761 % 4294967296 / 4294967296, T = star.T;
    const giant = sstep(8, 300, star.R), hot = sstep(7000, 11000, T), conv = 1 - hot, cool = sstep(6500, 3800, T);
    // the colour ramp: the star's black-body colour, steepened until the Sun lands on SDO's own orange-gold; brighter
    // gas climbs it to yellow and white by itself in the tone map
    const c = bb(T), pw = c.map((v) => Math.pow(v, 18 - 8 * hot)), g = 2.7;
    const tint: V3 = [g * Math.max(0.10, pw[0]), g * (0.055 + 0.945 * pw[1]), g * (0.010 + 0.990 * pw[2])];
    const gold = c.map((v, i) => Math.max([0, 0.09, 0.015][i], (0.45 + 0.55 * v) ** (1 + 15 * G.gold))), px1 = H / 1000;
    device.queue.writeBuffer(finalU, 0, new Float32Array([0, 0, 0, alpha, ...mid, W, H, G.hue, dockShare(W, H), 0, sinking, ...gold, rpx,
      ...G.amp.map((v) => v * take), G.boost, ...G.reach.map((v) => v * px1), G.clear]));
    if (!alpha) return;

    const px = Math.min(scale, Math.sqrt(Q.pixels / (W * H)) * scale), t = makeTarget(gpu, Math.max(16, Math.round(W * px)), Math.max(16, Math.round(H * px)));
    const k = t.w / W, speed = (1 - 0.55 * hot) * (1 - 0.35 * giant);
    const tilt = (seed - 0.5) * 0.9, spin = time * 0.012 / Math.pow(Math.max(0.05, star.R), 0.2) + seed * 2 * Math.PI;
    // PROTOTYPE sun-today: the Sun in its real frame (x toward Earth, y its north pole), as today's picture needs
    const real = star.pos.every((x) => x === 0) ? sunToday.mode() : 0;
    const ts = (v: V3) => real ? sunToday.toStar(v) : toStar(v, tilt, spin);
    const ar = ts(r), au = ts(u), az = ts([-fwd[0], -fwd[1], -fwd[2]]);
    // the closer, the more strands, each thinner and in more pieces
    const fine = sstep(220, 900, rpx * k), mix = (p: number[]) => p[0] + (p[1] - p[0]) * fine;
    many = mix(Q.many); segs = Math.round(mix(Q.segs));
    // PROTOTYPE sun-today: B makes nothing up; A and C make up fewer, fainter regions, nearer today's real Sun
    nAR = real === 2 ? 0 : real ? 8 : Math.round((14 - 1 * cool) * conv * (1 - 0.72 * giant) + 4 * hot);
    f.set([mid[0] * k, mid[1] * k, rpx * k, time, ...ar, giant, ...au, hot, ...az, cool, ...tint, seed, t.w, t.h, nAR,
      (1 - 0.72 * giant) * (1 + 0.1 * hot) * (1 - 0.15 * cool), fine, Q.taps, many, speed, Math.ceil(many), segs, conv, real ? real + 4 * sunToday.channel() : 0], 0);
    // eruptions: each starts on the limb as it is seen at that moment, then belongs to the star
    if (lastRow !== row) { sites.forEach((x) => { x.epoch = -1; }); lastRow = row; }
    const EV = [{ P: 26, amp: 0.55, off: 0.12 }, { P: 17, amp: 0.15, off: 0.55 }, { P: 33, amp: 0.24, off: 0.75 }];
    EV.forEach((e, i) => {
      const x = time / (e.P / speed) + e.off + seed * 0.37 * i, ep = Math.floor(x), st = sites[i];
      if (st.epoch !== ep) {
        const th0 = 2 * Math.PI * (hash(ep, 3, seed) + i * 0.37), dz = (hash(ep, i + 1, 5) - 0.35) * 0.35;
        const c = norm([0, 1, 2].map((j) => ar[j] * Math.cos(th0) + au[j] * Math.sin(th0) + az[j] * dz) as V3);
        const tan = norm(cross(c, az)), tw_ = (hash(ep, i, 9) - 0.5) * 1.1, axis = norm(mad([tan[0] * Math.cos(tw_), tan[1] * Math.cos(tw_), tan[2] * Math.cos(tw_)], cross(c, tan), Math.sin(tw_)));
        const amp = e.amp * (0.75 + 0.5 * hash(ep, i, 3)) * (1 + 0.3 * giant) * (hot > 0.3 ? (i === 1 ? 0.5 : 0) : 1), hs = amp * (i ? 0.55 : 0.30);
        sites[i] = { epoch: ep, a: norm(mad(c, axis, -hs)), b: norm(mad(c, axis, hs)), amp };
      }
      const y = sites[i];
      // PROTOTYPE sun-today: no made-up eruptions where the picture shows the real Sun
      const keep = real === 2 ? 0 : real ? sunToday.awayAt(norm([y.a[0] + y.b[0], y.a[1] + y.b[1], y.a[2] + y.b[2]])) : 1;
      f.set([...y.a, x - ep, ...y.b, y.amp * keep], 32 + i * 8);
    });
    // active regions: two belts either side of the equator, in clumps; each grows, lives a minute or two and decays
    for (let i = 0; i < MAX_AR; i++) {
      const o = 32 + NEV * 8 + i * 8;
      if (i >= nAR) { f.fill(0, o, o + 8); continue; }
      const P = 150 + 130 * hash(i, 1, seed), x = time * speed / P + hash(i, 2, seed), ep = Math.floor(x), ph = x - ep;
      const H = (n: number) => hash(i + ep * 17, n, seed);
      const pair = i & ~1, south = hash(pair, 4, seed) < 0.5 ? -1 : 1;
      // round the belts in golden-angle steps, two and two together
      const lon = pair * 1.2 + (i & 1 ? 0.26 + 0.16 * H(5) : 0) + (H(3) - 0.5) * 0.3, lat = south * (0.10 + 0.40 * hash(pair, 6, seed) + (H(7) - 0.5) * 0.16 + giant * 0.5 * H(7));
      const c: V3 = [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)];
      const east = norm(cross([0, 1, 0], c)), north = cross(c, east), a = (H(8) - 0.5) * 0.9;
      const ax = norm([0, 1, 2].map((j) => east[j] * Math.cos(a) + north[j] * Math.sin(a)) as V3);
      const sep = (0.08 + 0.22 * H(9) * H(9) + 0.04 * H(10)) * (1 + 0.7 * giant) * (1 + 0.15 * cool);
      const str = sstep(0, 0.12, ph) * sstep(1, 0.8, ph) * (0.55 + 0.75 * H(11)) * (1 - 0.6 * giant) * (1 - 0.25 * hot);
      const keep = real ? BLEND.ar * sunToday.awayAt(c) : 1;   // PROTOTYPE sun-today: made-up regions only well off the picture
      f.set([...norm(mad(c, ax, -sep / 2)), str * keep, ...norm(mad(c, ax, sep / 2)), sep], o);
    }
    for (let i = 0; i < MAX_AR; i++) f[32 + NEV * 8 + MAX_AR * 8 + i] = 0.75 + 0.5 * at(time * speed * 0.6, i * 3.7, 0.5);
    device.queue.writeBuffer(buf, 0, f);
    device.queue.writeBuffer(sunU, 0, blendUniform());   // PROTOTYPE sun-today: the tuning sliders
  }

  const query = ctx.timed ? device.createQuerySet({ type: "timestamp", count: 2 }) : null;
  const qBuf = ctx.timed ? device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }) : null;
  const qRead = ctx.timed ? device.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }) : null;
  let timing = false, timedNow = false;
  // before the frame's render pass
  function encode(enc: GPUCommandEncoder) {
    if (!reading) { enc.copyBufferToBuffer(ctx.sprites, 0, back, 0, SPRITES); copied = true; }
    if (!on || !alpha || !gpu || !target) return;
    const g = gpu, t = target; timedNow = !!query && !timing;
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: t.hdr, loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 0 } }],
      ...(timedNow ? { timestampWrites: { querySet: query!, beginningOfPassWriteIndex: 0 } } : {}) });
    const perAR = Math.ceil(many);
    rp.setPipeline(g.surf); rp.setBindGroup(0, surfBind(g)); rp.draw(6);
    rp.setPipeline(g.strand); rp.setBindGroup(0, g.strandBG); rp.draw(segs * 6, perAR * nAR); rp.draw(segs * 18, perAR * 2 * NEV, 0, perAR * nAR);
    rp.end();
    t.steps.forEach((s, i) => {
      const p = enc.beginRenderPass({ colorAttachments: [{ view: s.to, loadOp: "clear", storeOp: "store" }],
        ...(timedNow && i === t.steps.length - 1 ? { timestampWrites: { querySet: query!, endOfPassWriteIndex: 1 } } : {}) });
      p.setPipeline(s.p); p.setBindGroup(0, s.bg); p.draw(3); p.end();
    });
    if (timedNow) { enc.resolveQuerySet(query!, 0, 2, qBuf!, 0); enc.copyBufferToBuffer(qBuf!, 0, qRead!, 0, 16); }
  }
  // in the frame's render pass, over the sky and the other stars
  function draw(rp: GPURenderPassEncoder) {
    if (!on || !gpu) return;
    if (!alpha) onlyGlare ??= composite(gpu, [1, 2, 3].map(() => texture(1, 1)));   // no star to add yet, only its glare
    rp.setPipeline(gpu.final); rp.setBindGroup(0, alpha && target ? target.bg : onlyGlare!); rp.draw(3);
  }
  // after the frame is sent: the list of close stars, and how long the star took
  function after(dt: number) {
    if (copied) {
      copied = false; reading = true;
      back.mapAsync(GPUMapMode.READ).then(() => { const l = back.getMappedRange().slice(0); back.unmap(); reading = false; choose(l); }, () => { reading = false; });
    }
    if (!on || !alpha) { if (!on) drop(); return; }
    if (timedNow) {
      timing = true;
      qRead!.mapAsync(GPUMapMode.READ).then(() => {
        const t = new BigUint64Array(qRead!.getMappedRange().slice(0)); qRead!.unmap(); timing = false;
        const x = Number(t[1] - t[0]) / 1e6; if (x > 0 && x < 1000) ms = ms ? ms * 0.9 + x * 0.1 : x;
      }, () => { timing = false; });
    }
    // coarser only when frames are late (under 50 a second) and the star is why; finer again once it has time to
    // spare, trying less often each time that fails.
    // Without a clock on the GPU there is no telling what is to spare, so it stays as it is until the next star
    late = late ? late * 0.95 + dt * 50 : dt * 1000;
    if (late > 20 && (!query || ms > 5) && scale > LEAST) { if (++held > 40) { scale = Math.max(LEAST, scale * 0.85); held = 0; ms = late = 0; wait *= 2; } }
    else if (query && late < 18.5 && ms && ms < 10 && scale < FULL) { if (--held < -wait) { scale = Math.min(FULL, scale / 0.85); held = 0; ms = 0; } }
    else held = 0;
  }

  return {
    place, update, encode, draw, after,
    // the star the sprite pass leaves to this one
    row: () => on || ahead ? row : NONE,
    // its disc, once it hides what is behind it: from the camera, parsecs
    disc(): { rel: V3; R: number; d: number; px: number } | null {
      if (!on || alpha < 0.5 || !star) return null;
      const cam = ctx.camPos(), rel = [0, 1, 2].map((i) => star!.pos[i] - cam[i]) as V3;
      return { rel, R: star.R * RSUN_PC, d: Math.hypot(...rel), px: rpx * alpha };
    },
    get state() { return { row, R: star?.R, T: star?.T, seen: star?.seen, share, rpx, alpha, scale, ms, w: target?.w, h: target?.h, ready: !!gpu }; },   // for headless checks
  };
}
