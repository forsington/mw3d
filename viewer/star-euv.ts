// PROTOTYPE (#68, take C): the star as NASA's Solar Dynamics Observatory films the Sun in the extreme ultraviolet
// (AIA 304 and 171 Å): a dark, churning, filamentary surface, a few white-hot active regions with fans of coronal
// loops, a glowing limb against black space, prominences that lift off and tear.
//
// How it is drawn. Everything adds up as linear light in an HDR target of capped size (so a Retina screen or a phone
// pays for the cap, not for its pixels), the bright parts bloom, and one full-screen pass tone-maps it over the sky.
//   1. surface and limb: one quad. The active regions are magnetic dipoles; noise is smeared along their field lines,
//      so the fibrils comb out of each region the way they do on the Sun.
//   2. strands: the coronal loops, open fans and prominences are ribbons placed by the vertex shader, no vertex buffers.
//   3. bloom at 1/4 and 1/16 size, then the composite.
// One rule for every star: temperature gives the colour, the convective envelope gives regions and prominences
// (none of the big ones on hot stars, which are calmer), size gives the scale (giants: a few huge cells, a ragged edge).

const MAX_AR = 14, NEV = 3, FLOATS = 32 + NEV * 8 + MAX_AR * 8;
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
  alpha: f32, taps: f32, px: f32, speed: f32,
  perAR: f32, segs: f32, conv: f32, dim: f32,
  ev: array<Event, ${NEV}>,
  reg: array<Region, ${MAX_AR}>,
};
@group(0) @binding(0) var<uniform> S: Star;
@group(0) @binding(1) var nz: texture_3d<f32>;
@group(0) @binding(2) var smp: sampler;
// four channels of smooth value noise for one texture read
fn n4(p: vec3f) -> vec4f {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  return textureSampleLevel(nz, smp, (i + u + 0.5) / 64.0, 0.0);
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
  let c = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1))[v] * 1.9;
  var o: VO;
  let px = S.c + c * vec2f(1.0, -1.0) * S.rpx;
  o.pos = vec4f(px.x / S.size.x * 2.0 - 1.0, 1.0 - px.y / S.size.y * 2.0, 0.0, 1.0);
  o.q = c;                              // in stellar radii, y up
  return o;
}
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
  for (var i = 0; i < i32(S.nAR); i++) {
    let g = S.reg[i];
    let da = n - g.a; let db = n - g.b;
    let a2 = dot(da, da); let b2 = dot(db, db); let s2 = g.sep * g.sep;
    let e = s2 * 0.04;
    B += g.str * g.sep * 2.2 * (da / (a2 + e) - db / (b2 + e));
    // plage: the bright mottled ground around both feet, its edge torn by the noise
    let tear = 0.35 + 2.6 * med.y * fin.x + 1.6 * abs(f50.y - 0.5);
    let ba = g.b - g.a; let hh = clamp(dot(da, ba) / dot(ba, ba), 0.0, 1.0); let ds = da - ba * hh;
    let d2 = dot(ds, ds);
    plage += g.str * exp(-d2 / (s2 * 0.55) * tear);
    near += g.str * exp(-d2 / (s2 * 3.0));
    let fl = 0.75 + 0.5 * n4(vec3f(T * 0.6, f32(i) * 3.7, 0.5)).x;
    core += g.str * fl * (exp(-a2 / (s2 * 0.030) * tear) + 0.8 * exp(-b2 / (s2 * 0.022) * tear));
  }
  var d = B - n * dot(B, n);
  d = d / max(length(d), 1e-4);

  // fibrils: noise smeared along the field, at two sizes; the smear's window slides, so plasma runs along them
  // quiet ground is clumpy, combed only near a region: the smear shortens away from them
  let comb = 0.22 + 0.95 * smoothstep(0.03, 0.6, near + (bigN.z - 0.5) * 0.35);
  let K = i32(S.taps);
  let qh = p0 + w1 * 0.12 + w2 * 0.03;
  var h1 = 0.0; var h2 = 0.0; var ws = 0.0;
  for (var k = 0; k < K; k++) {
    let s = (f32(k) + 0.5) / f32(K) - 0.5;
    let wk = 0.55 + 0.45 * cos(6.2831853 * (s - T * 0.22 + med.w));
    h1 += wk * n4((qh + d * s * comb * 0.060) * 72.0).x;
    h2 += wk * n4((qh + d * s * comb * 0.030) * 165.0 + 7.0).y;
    ws += wk;
  }
  h1 = (h1 / ws - 0.5) * mix(1.5, 2.7, comb) * lod(72.0 * F); h2 = (h2 / ws - 0.5) * mix(1.5, 2.5, comb) * lod(165.0 * F);
  let grit = (n4(q * 330.0 + d * 0.3).z - 0.5) * lod(330.0 * F);

  // giants: a few huge cells with dark lanes between them, the fibrils only a skin on top
  let gw = n + (w1 * 0.34 + w2 * 0.12) ;
  let c1 = abs(2.0 * n4(gw * 1.9 + vec3f(T * 0.010, 9.0, S.seed * 7.0)).z - 1.0);
  let c2 = abs(2.0 * n4(gw * 3.7 + vec3f(3.0, T * 0.014, S.seed * 5.0)).x - 1.0);
  let cell = smoothstep(0.0, 0.42, c1) * (0.45 + 0.55 * smoothstep(0.0, 0.40, c2));   // 0 in the lanes
  var m = 0.50 + (bigN.x - 0.5) * 0.52 + (med.x - 0.5) * 0.50 + (fin.y - 0.5) * 0.55 + (f50.x - 0.5) * 0.42 * lod(52.0 * F) + h1 * 0.46 + h2 * 0.40 + grit * 0.34;
  m = mix(m, 0.02 + 0.92 * cell + (bigN.x - 0.5) * 0.45 + (med.x - 0.5) * 0.40 + (fin.y - 0.5) * 0.22 + h1 * 0.24 + h2 * 0.14, S.giant);
  let v = smoothstep(-0.05, 1.25, m);
  var I = 0.03 + 0.85 * pow(v, 2.6) + 0.12 * v;

  // coronal holes, and dark filament channels with frayed edges
  let hole = smoothstep(0.56, 0.72, n4(p0 * 1.7 + w1 * 0.5 + 31.0).y) * (1.0 - min(near, 1.0));
  I *= 1.0 - 0.72 * hole;
  let rf = 1.0 - abs(2.0 * n4(q * 2.6 + 12.0).w - 1.0);
  let fil = smoothstep(0.88, 0.97, rf + h1 * 0.10 + (fin.z - 0.5) * 0.07) * smoothstep(0.45, 0.6, n4(p0 * 2.3 + 21.0).z);
  I *= 1.0 - 0.86 * fil * (1.0 - min(plage, 1.0)) * S.conv;

  // bright network points all over, then the active regions
  I += pow(f50.w * (0.60 + 0.55 * fin.w), 9.0) * (0.4 + max(h2, 0.0) * 2.0) * 9.0 * (1.0 - hole) * (1.0 - S.giant * 0.6);
  let tex = 0.12 + 2.2 * v * v + 1.5 * max(h1 + h2, 0.0) + 1.2 * f50.x * f50.x;
  let kern = pow(max(f50.w * 0.62 + fin.w * 0.62 + h2 * 0.16, 0.0), 9.0);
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

@fragment fn fs(inp: VO) -> @location(0) vec4f {
  let q = inp.q; let r = length(q); let T = S.t * S.speed;
  let qn = q / max(r, 1e-5);
  let rim = qn.x * S.ar + qn.y * S.au;
  let edge = 1.0 + S.giant * 0.13 * (n4(rim * 1.9 + vec3f(0.0, T * 0.02, S.seed * 9.0)).x - 0.5) + S.giant * 0.05 * (n4(rim * 5.0 + T * 0.03).y - 0.5);
  let re = r / edge;
  let cov = clamp((1.0 - re) * S.rpx + 0.5, 0.0, 1.0);
  var I = 0.0;
  if (re < 1.0 + 1.0 / S.rpx) {
    let x = min(re, 0.99999); let mu = sqrt(1.0 - x * x);
    let n = normalize(qn.x * x * S.ar + qn.y * x * S.au + mu * S.az);
    I = surface(n, mu) * cov;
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
    O = 0.95 * exp(-h / (0.006 * big))
      + 0.75 * f1 * exp(-h / ((0.004 + 0.022 * f1 * f2) * big))
      + 0.42 * f2 * f2 * exp(-h / ((0.016 + 0.05 * f3 * f4) * big))
      + 0.55 * pow(f3, 3.0) * f4 * exp(-h / ((0.05 + 0.08 * act) * big))
      + 0.10 * exp(-h / (0.055 * big))
      + act * (0.22 * exp(-h / 0.07) + 0.9 * f2 * f3 * exp(-h / 0.10));
    O *= (1.0 - cov) * (1.0 - smoothstep(0.55, 0.88, r - 1.0));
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
  o.w = 0.0018 + 0.0036 * r1.y * r1.y;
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
  let kn = n4(vec3f(s * 11.0 + (0.5 - r1.x) * T * 0.5, f32(k) * 0.61, T * 0.15 + f32(id))).x;
  let kn2 = n4(vec3f(s * 34.0, f32(k) * 0.29, T * 0.3)).y;
  let on = smoothstep(0.0, 0.05, ph) * pow(1.0 - ph, 0.8);
  o.p = p;
  o.I = I * (0.03 + 4.2 * pow(kn, 4.0) * (0.25 + 1.3 * kn2 * kn2)) * on * (1.0 + 2.0 * exp(-ph * 8.0));
  o.w = (0.0016 + 0.0060 * r1.y * r1.y * kn) * (0.45 + A);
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
  let dir = normalize((pb.xy - pa.xy) * vec2f(1.0, -1.0) + vec2f(1e-7, 0.0));
  let wWant = A.w * S.rpx; let w = max(wWant, 0.62);
  let px = S.c + pa.xy * vec2f(1.0, -1.0) * S.rpx + vec2f(-dir.y, dir.x) * v * w * 2.0;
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
struct Post { step: vec2f, thresh: f32, alpha: f32, dim: f32, p0: f32, p1: f32, p2: f32 };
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
  let h = textureSampleLevel(t0, smp, i.uv, 0.0);
  let c = h.rgb + textureSampleLevel(t1, smp, i.uv, 0.0).rgb * 0.38 + textureSampleLevel(t2, smp, i.uv, 0.0).rgb * 0.42;
  // SDO's colour ramp: the strong channel leads, the others follow late, so faint gas is deep red, bright gas climbs
  // through orange and yellow to white (for a hot star: deep blue to white)
  let m = max(max(c.r, max(c.g, c.b)), 1e-4);
  let g = c * pow(vec3f(m / 1.5), (1.0 - c / m) * 0.50);
  let cov = clamp(h.a, 0.0, 1.0);
  // exposing for the star sinks the sky behind it
  return vec4f(1.0 - exp(-g), 1.0 - (1.0 - cov) * (1.0 - U.dim)) * U.alpha;
}`;

// ---------- the CPU side: where the regions and eruptions are at a given second ----------
const fract = (x: number) => x - Math.floor(x);
const hash = (a: number, b: number, c = 0) => fract(Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453);
const norm = (v: V3): V3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mad = (a: V3, b: V3, k: number): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export type EuvStar = { x: number; y: number; rpx: number; T: number; Rsun: number; seed: number; alpha: number; bb: V3; right: V3; up: V3; fwd: V3; W: number; H: number; time: number };

export function createEuv(device: GPUDevice, format: GPUTextureFormat) {
  const phone = matchMedia("(hover: none) and (pointer: coarse)").matches;
  // the same code for both; a phone gets a smaller target, shorter smears and fewer strands
  const Q = phone ? { pixels: 0.55e6, taps: 4, perAR: 44, segs: 18 } : { pixels: 2.2e6, taps: 7, perAR: 130, segs: 28 };

  const N = 64, noise = new Uint8Array(N * N * N * 4);
  { let s = 0x9e3779b9; for (let i = 0; i < noise.length; i++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; noise[i] = s & 255; } }
  const nzTex = device.createTexture({ size: [N, N, N], dimension: "3d", format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  device.queue.writeTexture({ texture: nzTex }, noise, { bytesPerRow: N * 4, rowsPerImage: N }, [N, N, N]);
  const wrap = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "repeat", addressModeV: "repeat", addressModeW: "repeat" });
  const clampS = device.createSampler({ magFilter: "linear", minFilter: "linear" });

  const buf = device.createBuffer({ size: FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const pipe = (code: string, fs: string, target: GPUColorTargetState, vsn = "vs") => {
    const module = device.createShaderModule({ code });
    return device.createRenderPipeline({ layout: "auto", vertex: { module, entryPoint: vsn }, fragment: { module, entryPoint: fs, targets: [target] }, primitive: { topology: "triangle-list" } });
  };
  const add: GPUBlendState = { color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "one", dstFactor: "one" } };
  const surfP = pipe(SURFACE, "fs", { format: HDR });
  const strandP = pipe(STRANDS, "fs", { format: HDR, blend: add });
  const downP = pipe(POST, "down", { format: HDR }), blurP = pipe(POST, "blur", { format: HDR });
  const finalP = pipe(POST, "final_", { format, blend: {
    color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" }, alpha: { srcFactor: "one", dstFactor: "one" } } });
  const starBG = (p: GPURenderPipeline) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: buf } }, { binding: 1, resource: nzTex.createView() }, { binding: 2, resource: wrap }] });
  const surfBG = starBG(surfP), strandBG = starBG(strandP);

  let tw = 0, th = 0, texs: GPUTexture[] = [], passes: { p: GPURenderPipeline; bg: GPUBindGroup; to: GPUTextureView }[] = [];
  let hdrView: GPUTextureView, finalBG: GPUBindGroup, finalU: GPUBuffer;
  function targets(W: number, H: number) {
    const k = Math.min(1, Math.sqrt(Q.pixels / (W * H))), w = Math.max(16, Math.round(W * k)), h = Math.max(16, Math.round(H * k));
    if (w === tw && h === th) return;
    texs.forEach((t) => t.destroy()); tw = w; th = h;
    const mk = (d: number) => { const t = device.createTexture({ size: [Math.ceil(w / d), Math.ceil(h / d)], format: HDR, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING }); texs.push(t); return t; };
    texs = [];
    const hdr = mk(1), a4 = mk(4), b4 = mk(4), a16 = mk(16), b16 = mk(16);
    hdrView = hdr.createView();
    const uni = (sx: number, sy: number, thr = 0) => {
      const u = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(u, 0, new Float32Array([sx, sy, thr, 1, 0, 0, 0, 0])); return u;
    };
    const step = (p: GPURenderPipeline, from: GPUTexture, to: GPUTexture, sx: number, sy: number, thr = 0) => ({ p, to: to.createView(),
      bg: device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: uni(sx, sy, thr) } }, { binding: 1, resource: clampS }, { binding: 2, resource: from.createView() }] }) });
    passes = [
      step(downP, hdr, a4, 1 / w, 1 / h, 1.5), step(blurP, a4, b4, 1 / a4.width, 0), step(blurP, b4, a4, 0, 1 / a4.height),
      step(downP, a4, a16, 1 / a4.width, 1 / a4.height), step(blurP, a16, b16, 1.6 / a16.width, 0), step(blurP, b16, a16, 0, 1.6 / a16.height)];
    finalU = uni(0, 0);
    finalBG = device.createBindGroup({ layout: finalP.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: finalU } }, { binding: 1, resource: clampS },
      { binding: 2, resource: hdrView }, { binding: 3, resource: a4.createView() }, { binding: 4, resource: a16.createView() }] });
  }

  const f = new Float32Array(FLOATS);
  const sites: { epoch: number; a: V3; b: V3; amp: number }[] = Array.from({ length: NEV }, () => ({ epoch: -1, a: [1, 0, 0], b: [1, 0, 0], amp: 0 }));
  let nAR = 0, lastSeed = NaN;
  // the star's own turning frame: a world direction seen from it
  function toStar(v: V3, tilt: number, spin: number): V3 {
    const cx = Math.cos(tilt), sx = Math.sin(tilt), cy = Math.cos(spin), sy = Math.sin(spin);
    const y = cx * v[1] - sx * v[2], z = sx * v[1] + cx * v[2];
    return [cy * v[0] + sy * z, y, -sy * v[0] + cy * z];
  }
  function update(s: EuvStar) {
    targets(s.W, s.H);
    const k = tw / s.W, t = s.time;
    const giant = sstep(8, 300, s.Rsun), hot = sstep(7000, 11000, s.T), conv = 1 - hot, cool = sstep(6500, 3800, s.T);
    const speed = (1 - 0.55 * hot) * (1 - 0.35 * giant);
    const tilt = (s.seed - 0.5) * 0.9, spin = t * 0.012 / Math.pow(Math.max(0.05, s.Rsun), 0.2) + s.seed * 2 * Math.PI;
    const ar = toStar(s.right, tilt, spin), au = toStar(s.up, tilt, spin), az = toStar([-s.fwd[0], -s.fwd[1], -s.fwd[2]], tilt, spin);
    // the colour ramp: the star's black-body colour, steepened until the Sun lands on SDO's own orange-gold; brighter
    // gas climbs it to yellow and white by itself in the tone map
    const pw = s.bb.map((c) => Math.pow(c, 18 - 8 * hot)), g = 2.7;
    const tint: V3 = [g * Math.max(0.10, pw[0]), g * (0.055 + 0.945 * pw[1]), g * (0.010 + 0.990 * pw[2])];
    f.set([s.x * k, s.y * k, s.rpx * k, t, ...ar, giant, ...au, hot, ...az, cool, ...tint, s.seed, tw, th], 0);
    nAR = Math.round((14 - 1 * cool) * conv * (1 - 0.72 * giant) + 4 * hot);
    f[22] = nAR; f[23] = (1 - 0.72 * giant) * (1 + 0.1 * hot) * (1 - 0.15 * cool);
    f[24] = s.alpha; f[25] = Q.taps; f[26] = k; f[27] = speed;
    f[28] = Q.perAR; f[29] = Q.segs; f[30] = conv; f[31] = 0;
    // eruptions: each starts on the limb as it is seen at that moment, then belongs to the star
    if (lastSeed !== s.seed) { sites.forEach((x) => { x.epoch = -1; }); lastSeed = s.seed; }
    const EV = [{ P: 26, amp: 0.55, off: 0.12 }, { P: 17, amp: 0.15, off: 0.55 }, { P: 33, amp: 0.24, off: 0.75 }];
    EV.forEach((e, i) => {
      const x = t / (e.P / speed) + e.off + s.seed * 0.37 * i, ep = Math.floor(x), st = sites[i];
      if (st.epoch !== ep) {
        const th0 = 2 * Math.PI * (hash(ep, 3, s.seed) + i * 0.37), dz = (hash(ep, i + 1, 5) - 0.35) * 0.35;
        const c = norm([0, 1, 2].map((j) => ar[j] * Math.cos(th0) + au[j] * Math.sin(th0) + az[j] * dz) as V3);
        const tan = norm(cross(c, az)), tw_ = (hash(ep, i, 9) - 0.5) * 1.1, axis = norm(mad([tan[0] * Math.cos(tw_), tan[1] * Math.cos(tw_), tan[2] * Math.cos(tw_)], cross(c, tan), Math.sin(tw_)));
        const amp = e.amp * (0.75 + 0.5 * hash(ep, i, 3)) * (1 + 0.3 * giant) * (hot > 0.3 ? (i === 1 ? 0.5 : 0) : 1), hs = amp * (i ? 0.55 : 0.30);
        sites[i] = { epoch: ep, a: norm(mad(c, axis, -hs)), b: norm(mad(c, axis, hs)), amp };
      }
      const y = sites[i]; f.set([...y.a, x - ep, ...y.b, y.amp], 32 + i * 8);
    });
    // active regions: two belts either side of the equator, in clumps; each grows, lives a minute or two and decays
    for (let i = 0; i < MAX_AR; i++) {
      const o = 32 + NEV * 8 + i * 8;
      if (i >= nAR) { f.fill(0, o, o + 8); continue; }
      const P = 150 + 130 * hash(i, 1, s.seed), x = t * speed / P + hash(i, 2, s.seed), ep = Math.floor(x), ph = x - ep;
      const H = (n: number) => hash(i + ep * 17, n, s.seed);
      const pair = i & ~1, south = hash(pair, 4, s.seed) < 0.5 ? -1 : 1;
      // round the belts in golden-angle steps, two and two together
      const lon = pair * 1.2 + (i & 1 ? 0.26 + 0.16 * H(5) : 0) + (H(3) - 0.5) * 0.3, lat = south * (0.10 + 0.40 * hash(pair, 6, s.seed) + (H(7) - 0.5) * 0.16 + giant * 0.5 * H(7));
      const c: V3 = [Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon)];
      const east = norm(cross([0, 1, 0], c)), north = cross(c, east), a = (H(8) - 0.5) * 0.9;
      const ax = norm([0, 1, 2].map((j) => east[j] * Math.cos(a) + north[j] * Math.sin(a)) as V3);
      const sep = (0.08 + 0.22 * H(9) * H(9) + 0.04 * H(10)) * (1 + 0.7 * giant) * (1 + 0.15 * cool);
      const str = sstep(0, 0.12, ph) * sstep(1, 0.8, ph) * (0.55 + 0.75 * H(11)) * (1 - 0.6 * giant) * (1 - 0.25 * hot);
      f.set([...norm(mad(c, ax, -sep / 2)), str, ...norm(mad(c, ax, sep / 2)), sep], o);
    }
    device.queue.writeBuffer(buf, 0, f);
    device.queue.writeBuffer(finalU, 8, new Float32Array([0, s.alpha, 0.95 * sstep(12, 110, s.rpx / (s.H / 945))]));
  }
  // before the frame's render pass
  function encode(enc: GPUCommandEncoder) {
    const rp = enc.beginRenderPass({ colorAttachments: [{ view: hdrView, loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 0 } }] });
    rp.setPipeline(surfP); rp.setBindGroup(0, surfBG); rp.draw(6);
    rp.setPipeline(strandP); rp.setBindGroup(0, strandBG); rp.draw(Q.segs * 6, Q.perAR * nAR); rp.draw(Q.segs * 18, Q.perAR * 2 * NEV, 0, Q.perAR * nAR);
    rp.end();
    for (const s of passes) {
      const p = enc.beginRenderPass({ colorAttachments: [{ view: s.to, loadOp: "clear", storeOp: "store" }] });
      p.setPipeline(s.p); p.setBindGroup(0, s.bg); p.draw(3); p.end();
    }
  }
  // in the frame's render pass, over the sky and the other stars
  function draw(rp: GPURenderPassEncoder) { rp.setPipeline(finalP); rp.setBindGroup(0, finalBG); rp.draw(3); }
  return { update, encode, draw };
}
