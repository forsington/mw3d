// PROTOTYPE (#68, branch prototype/star): a star up close. Throwaway: three takes on one route, ?star=A|B|C,
// a floating pill and the [ ] keys to switch. "Now" is the 1.1 look. Not for main as it stands.
//
// The rule (owner, 2026-12-20): the star's size, colour and temperature are its measured values (the sheet's radius,
// published sizes included); the surface is drawn as a star of that kind looks, by one rule for every star.
// Cool stars: larger, slower cells, deeper orange, spots. Sun-like: granulation, faculae, loops and prominences.
// Hot stars: finer, brighter, bluer, smoother, a strong wind. Giants: puffier, a few huge cells, a ragged edge.

export const TAKES = [
  { key: "now", name: "Now", line: "The 1.1 look" },
  { key: "A", name: "A  Photosphere and corona", line: "Granulation, faculae, spots, loops at the limb, streamers, an outflowing wind" },
  { key: "B", name: "B  Light", line: "The same idea in a few layers of noise, for phones" },
  { key: "C", name: "C  Active star", line: "A, plus a loop arcade and an eruption every few seconds" },
] as const;

// the hero uniform: 80 bytes
//   c: vec2f (screen px), rpx: f32, mode: u32, rgb: vec3f, T: f32, R: f32 (solar radii), alpha: f32, ext: f32, seed: f32,
//   lo: vec3f, p0, hi: vec3f, p1: the black-body colours at 0.7 T and 1.3 T, for the shadows and highlights
export const HERO_BYTES = 80;
// black-body colour, max channel 1, white-balanced to 8,000 K like a warm filter, the same for every star:
// the Sun reads golden, Sirius still blue-white, red dwarfs deep orange
export function bb(T: number): [number, number, number] {
  const c = bbRaw(T), w = bbRaw(8000);
  const v = [c[0] / w[0], c[1] / w[1], c[2] / w[2]], m = Math.max(...v) || 1;
  return v.map((x) => x / m) as [number, number, number];
}
// Tanner Helland's fit
function bbRaw(T: number): [number, number, number] {
  const t = T / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const c = [r, g, b].map((v) => Math.max(0, Math.min(255, v)));
  const m = Math.max(...c) || 1;
  return c.map((v) => v / m) as [number, number, number];
}

export const HERO_WGSL = /* wgsl */`
struct Hero { c: vec2f, rpx: f32, mode: u32, rgb: vec3f, T: f32, R: f32, alpha: f32, ext: f32, seed: f32, lo: vec3f, p0: f32, hi: vec3f, p1: f32 };
@group(0) @binding(1) var<uniform> hero: Hero;
struct VO { @builtin(position) pos: vec4f, @location(0) off: vec2f };

@vertex fn vs(@builtin(vertex_index) v: u32) -> VO {
  var o: VO;
  let c = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1))[v];
  let hs = min(hero.rpx * hero.ext, 8.0 * max(frame.screen.x, frame.screen.y));
  let off = c * hs;
  let px = hero.c + off;
  o.pos = vec4f(px.x / frame.screen.x * 2.0 - 1.0, 1.0 - px.y / frame.screen.y * 2.0, 0.0, 1.0);
  o.off = off;
  return o;
}

fn h1(n: f32) -> f32 { return fract(sin(n * 127.1) * 43758.5453); }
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
fn fbm2(p: vec3f) -> f32 { return 0.65 * noise3(p) + 0.35 * noise3(p * 2.1); }
fn ridge(p: vec3f) -> f32 { return 1.0 - abs(2.0 * noise3(p) - 1.0); }
// granulation: bright rising cells with dark lanes (distance to the nearest and second-nearest wandering centre)
fn cells(p: vec3f, t: f32) -> f32 {
  let i = floor(p); let f = fract(p);
  var d1 = 9.0; var d2 = 9.0;
  for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let g = vec3f(f32(x), f32(y), f32(z));
    let o = h33(i + g);
    let c = g + 0.5 + 0.38 * sin(t * (0.5 + o) + 6.2831853 * o) - f;
    let d = dot(c, c);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
  } } }
  return clamp((sqrt(d2) - sqrt(d1)) * 1.8, 0.0, 1.0);
}
// granules for dwarfs: x = distance to the lane (soft), y = distance from the cell's centre
fn cells2(p: vec3f, t: f32) -> vec2f {
  let i = floor(p); let f = fract(p);
  var d1 = 9.0; var d2 = 9.0;
  for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let g = vec3f(f32(x), f32(y), f32(z));
    let o = h33(i + g);
    let c = g + 0.5 + 0.38 * sin(t * (0.5 + o) + 6.2831853 * o) - f;
    let d = dot(c, c);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
  } } }
  return vec2f(sqrt(d2) - sqrt(d1), sqrt(d1));
}
fn rotX(v: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(v.x, c * v.y - s * v.z, s * v.y + c * v.z); }
fn rotY(v: vec3f, a: f32) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(c * v.x + s * v.z, v.y, -s * v.x + c * v.z); }
fn segDist(p: vec2f, a: vec2f, b: vec2f) -> f32 {
  let pa = p - a; let ba = b - a;
  let h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-9), 0.0, 1.0);
  return length(pa - ba * h);
}

@fragment fn fs(inp: VO) -> @location(0) vec4f {
  let mode = hero.mode;
  let q = inp.off / hero.rpx;          // in stellar radii, y down
  let r = length(q);
  let qn = q / max(r, 1e-6);
  let t = frame.time;
  let R = max(hero.R, 0.05);
  let giant = smoothstep(8.0, 300.0, R);
  let hot = smoothstep(7000.0, 12000.0, hero.T);
  let conv = 1.0 - hot;                                   // a convective envelope: cells, spots, loops
  let cool = smoothstep(6500.0, 3800.0, hero.T);
  let tilt = (hero.seed - 0.5) * 0.9;
  let spin = t * 0.012 / pow(R, 0.2) + hero.seed * 6.2831853;
  let RT = frame.camRight.xyz; let UP = frame.camUp.xyz; let FW = frame.camFwd.xyz;

  // the colour: the star's black-body colour at its temperature (mid), at 0.7 T (shadows) and 1.3 T (highlights),
  // pushed in saturation like a filtered photograph. The same push for every star.
  let lum = 1.0;
  let mid = pushSat(hero.rgb, 3.0);
  let lo = pushSat(hero.lo, 3.0);
  let hi = pushSat(hero.hi, 1.5);
  let warm = mix(mid, lo, 0.5 * conv);   // emission past the edge runs cooler, redder

  // a giant's edge is ragged and slowly boiling
  let rimW = qn.x * RT - qn.y * UP;
  let rs = rotY(rotX(rimW, tilt), spin);
  let edge = 1.0 + giant * 0.07 * (fbm2(rs * 2.2 + vec3f(0.0, t * 0.01, 0.0)) - 0.5) * 2.0;
  let h = r / edge - 1.0;

  var col = vec3f(0.0);
  var alpha = 0.0;

  // activity: belts either side of the equator, where spots, plage and loops gather
  let actAt = fn_act(rs);

  if (h < 0.0) {
    // ---------- the surface ----------
    let x2 = min(r * r / (edge * edge), 1.0);
    let mu = sqrt(1.0 - x2);
    let nW = q.x / edge * RT - q.y / edge * UP - mu * FW;
    let ns = rotY(rotX(nW, tilt), spin);
    let N = clamp(150.0 * pow(hero.T / 5772.0, 2.0) / pow(R, 0.45), 3.0, 260.0);   // cells across the star
    let churn = 0.35 * pow(hero.T / 5772.0, 0.8) / pow(R, 0.3);
    let flow = t * 0.02 * churn;
    let w = vec3f(fbm2(ns * 2.0 + vec3f(0.0, 0.0, flow)), fbm2(ns * 2.0 + vec3f(5.2, 1.3, 2.8 - flow)), fbm2(ns * 2.0 + vec3f(1.7, 9.2, 4.1 + flow)));
    let cellPx = 2.0 * hero.rpx / (N * mix(0.64, 1.0, giant));
    let gDetail = smoothstep(2.5, 9.0, cellPx);   // granules smaller than a few pixels fade out, so they never shimmer
    var g = 0.6;
    var gran = 0.6;
    if (giant < 0.99 && mode != 2u) {
      let c2 = cells2(ns * N * 0.32 + w * 1.6, t * churn);
      gran = (0.3 + 0.7 * smoothstep(0.0, 0.6, c2.x)) * (0.55 + 0.45 * (1.0 - smoothstep(0.0, 0.75, c2.y))) * (0.82 + 0.36 * noise3(ns * N * 1.1 + w));   // thin soft lanes, bright centres
      gran = mix(0.6, gran, gDetail);
    }
    if (mode == 2u) {
      g = 0.3 + 0.7 * pow(ridge(ns * N * 0.5 + w * 2.0 + vec3f(0.0, 0.0, t * 0.05 * churn)), 1.5);
    } else {
      let cv = cells(ns * N * mix(0.32, 0.5, giant) + w * 1.6, t * churn);
      g = smoothstep(0.0, mix(0.4, 0.8, giant), cv);   // thin dark lanes, bright cell centres
      g = g * (0.85 + 0.3 * fbm2(ns * N * 1.3 + w));
    }
    g = mix(0.75, g, gDetail);
    if (mode == 2u) { gran = g * 0.8; }
    // large swirling flows: ridged, domain-warped, drifting
    let plasma = ridge(ns * 3.2 + w * 2.6 + vec3f(flow * 0.5, 0.0, 0.0));
    let swirl = fbm3(ns * 5.0 + w * 3.5);
    let contrast = mix(0.25, 1.0, conv) * mix(1.0, 0.75, giant);
    let act = fn_act(ns);
    let fac = pow(ridge(ns * N * 0.18 + w * 2.0 + 3.0), 8.0) * (0.4 + act) * (1.0 - mu);   // faculae, brightest toward the limb
    // spot groups: clusters in the active belts, each a few spots of different sizes
    let cluster = smoothstep(0.4, 0.65, act + 0.15 * cool);
    let spotF = (fbm3(ns * 5.0 + 13.0 + w * 0.15) * 0.65 + noise3(ns * 18.0 + 5.0) * 0.35) * cluster;
    let spotsOn = conv * (0.7 + 0.3 * cool) * smoothstep(7200.0, 6200.0, hero.T);   // no spots on hot, radiative surfaces
    let spot = smoothstep(0.44, 0.47, spotF) * spotsOn;                      // penumbra
    let umbra = smoothstep(0.5, 0.52, spotF) * spotsOn;
    let fil = 0.75 + 0.25 * ridge(ns * 160.0 + w * 3.0);                     // penumbral fibrils
    // dwarfs (the Sun, red dwarfs, hot stars): an emissive surface of fine granules, flows kept subtle
    var vDwarf = 1.0 + contrast * ((gran - 0.6) * 0.42 + (swirl - 0.5) * 0.1) + fac * 0.6 * conv + act * 0.04 * conv;
    vDwarf *= (1.0 - 0.45 * spot * fil) * (1.0 - 0.85 * umbra);
    // giants: a few huge, slow, high-contrast cells
    let vGiant = 0.62 + contrast * ((g - 0.75) * 0.7 + (swirl - 0.5) * 0.75 + pow(plasma, 3.0) * 0.3) + act * 0.18 * conv;
    var v = mix(vDwarf, vGiant, giant);
    v *= (1.0 - 0.25 * spot) * (1.0 - 0.4 * umbra);
    let uG = mix(mix(0.6, 0.82, cool), 0.38, hot);
    v *= 1.0 - uG * (1.0 - pow(mu, 0.8));
    // limb darkening for dwarfs: strong for cool and Sun-like stars, gentler for hot ones
    let u = mix(mix(0.8, 0.86, cool), 0.5, hot);
    vDwarf *= 1.0 - u * (1.0 - pow(mu, 0.6));
    if (mode == 3u) {
      // a flare where the eruption leaves the surface
      let P = 9.0; let k = floor(t / P); let ph = fract(t / P);
      let a = h1(k + hero.seed * 17.0) * 6.2831853;
      let fp = vec2f(cos(a), sin(a)) * 0.93;
      let fd = length(q / edge - fp);
      let fl = exp(-fd * fd / 0.004) * exp(-ph * 9.0) * 3.0 * conv;
      v += fl; vDwarf += fl;
    }
    // dwarfs are emissive: the tone map turns the bright centre yellow-white, the dim limb orange
    let tintC = mix(lo * vec3f(1.0, 0.82, 0.6), mid, smoothstep(0.0, 0.75, mu)) * vec3f(1.0, 0.95, 0.74);
    let tintH = mix(mid, mix(mid, hi, 0.6), smoothstep(0.2, 1.0, mu)) * vec3f(0.85, 0.95, 1.15);   // hot: bluer toward the centre
    let colD = mix(tintC, tintH, hot) * max(vDwarf, 0.0) * mix(2.7, 2.1, hot);
    let colG = palette(v, lo, mid, hi) * max(v, 0.0) * 1.9;
    col = mix(colD, colG, giant);
    alpha = clamp((1.0 - r / edge) * hero.rpx + 0.5, 0.0, 1.0);   // a soft one-pixel edge
  }

  // ---------- past the edge ----------
  let hh = max(h, 0.0);
  let out_ = smoothstep(-0.003, 0.004, h);
  // the bright thin rim and its fringe of spicules
  let hair = pow(fbm3(rs * 70.0 + vec3f(0.0, t * 0.03, 0.0)), 2.0);
  let spic = exp(-hh / (0.008 + 0.022 * hair * (1.0 + 2.0 * giant))) * (0.5 + 0.9 * hair) * conv
    + exp(-hh / 0.0035) * 1.6 * conv * (1.0 - giant);   // the chromosphere: a thin bright rim
  // prominences: flame-like sheets over active regions, rising and draining
  let flameN = fbm3(rs * 8.0 + vec3f(hh * 5.0, -t * 0.02, hh * 3.0));
  let prom = smoothstep(0.42, 0.68, flameN) * (0.45 + actAt) * exp(-hh / (0.13 + 0.1 * giant)) * smoothstep(0.0, 0.006, hh) * 5.0 * conv;
  // the corona: streamers above the active belts, fainter coronal holes at the poles
  let ang = fbm2(rs * 3.0 + vec3f(0.0, 0.0, -t * 0.01));
  let streamer = pow(ang, 2.0) * (0.4 + 0.6 * smoothstep(0.75, 0.2, abs(rs.y)));
  let coronaLen = mix(0.35, 0.9, giant) + 0.25 * hot;
  let corona = (exp(-hh / (0.12 + 0.1 * giant)) * 0.45 + streamer * exp(-hh / coronaLen) * 0.8 + pow(streamer, 4.0) * exp(-hh / (coronaLen * 2.5)) * 0.9) * mix(1.0, 0.4, hot);
  // the wind: streaks streaming outward, faster and bluer from hot stars, slow and dusty from cool giants
  let vw = mix(0.25, 1.2, hot) * mix(1.0, 0.25, giant);
  let wq = rs * mix(14.0, 22.0, hot) + vec3f(0.0, 0.0, log(1.0 + hh) * 4.0 - t * vw);
  var wind = 0.0;
  if (mode == 2u) { wind = pow(noise3(wq), 5.0); }
  else { wind = pow(noise3(wq), 5.0) * 0.7 + pow(noise3(wq * 2.1 + 7.0), 6.0) * 0.5; }
  wind *= smoothstep(0.0, 0.06, hh) * exp(-hh / mix(1.6, 3.0, hot)) * mix(0.8, 1.6, hot) * (0.5 + streamer);
  // bloom: a soft halo of the star's own light
  let halo = exp(-hh * 3.2) * 0.32 + exp(-hh * 0.7) * 0.07;

  var glow = mix(mid, hi, 0.4) * (corona + halo) + warm * (spic * 1.1 + prom) + mix(mid, hi, 0.6) * wind;

  // loops (A, C): arcs of hot gas standing on the active regions, drawn as real 3D arcs so they turn with the star
  if (mode == 1u || mode == 3u) {
    if (r < edge * 2.2) {
      var lp = 0.0;
      let nl = select(6, 10, mode == 3u);
      for (var k = 0; k < nl; k++) {
        let kk = f32(k) + hero.seed * 31.0;
        let o = h33(vec3f(kk, kk * 1.7, 3.1));
        let cS = normalize(vec3f(o.x * 2.0 - 1.0, (0.18 + 0.2 * o.y) * select(-1.0, 1.0, o.z > 0.5), o.z * 2.0 - 1.0));
        let tng = normalize(cross(cS, vec3f(0.0, 1.0, 0.0)) + vec3f(0.0, (o.y - 0.5) * 0.6, 0.0));
        let wdt = 0.05 + 0.08 * o.x;
        let ht = (0.06 + 0.16 * o.y) * (1.0 + 1.5 * giant) * select(1.0, 1.4, mode == 3u);
        // an arc seen edge-on is a straight rod: fade it out, keep the ones seen more face-on
        let pn = rotX(rotY(normalize(cross(cS, tng)), -spin), -tilt);
        let faceOn = smoothstep(0.4, 0.75, abs(dot(pn, FW)));
        var prev = vec2f(0.0); var pz = 0.0;
        for (var s = 0; s <= 12; s++) {
          let sf = f32(s) / 12.0;
          let pS = normalize(cS + tng * wdt * (2.0 * sf - 1.0)) * (1.0 + ht * sin(3.14159265 * sf));
          let pW = rotX(rotY(pS, -spin), -tilt);
          let sp = vec2f(dot(pW, RT), -dot(pW, UP)) * edge;
          let z = -dot(pW, FW);   // toward the camera
          if (s > 0) {
            let hidden = (z < 0.0 && pz < 0.0 && length(sp) < edge && length(prev) < edge);
            if (!hidden) {
              let d = segDist(q, prev, sp);
              let wpx = max(0.006, 2.2 / hero.rpx);
              let pulse = 0.6 + 0.4 * sin(sf * 18.0 - t * 1.5 + kk);
              lp += exp(-d * d / (wpx * wpx)) * pulse * (0.6 + 0.4 * o.z) * faceOn;
            }
          }
          prev = sp; pz = z;
        }
      }
      let loopCol = mix(warm, mid, 0.4) * 1.4;
      lp *= 1.0 - 0.75 * giant;   // giants: weak fields, few loops
      glow += loopCol * lp * conv * select(1.3, 1.7, mode == 3u);
      col += loopCol * lp * conv * 0.6 * (1.0 - out_);   // loops in front of the disc too
    }
  }

  // an eruption (C): a bubble of gas thrown off the limb every few seconds, swelling and fading
  if (mode == 3u) {
    let P = 9.0; let k = floor(t / P); let ph = fract(t / P);
    let a = h1(k + hero.seed * 17.0) * 6.2831853;
    let dir = vec2f(cos(a), sin(a));
    let size = 0.15 + ph * 2.4;
    let centre = dir * (edge + size * 0.85);
    let d = length(q - centre) / size;
    let shell = exp(-pow((d - 1.0) / 0.08, 2.0)) * (0.7 + 0.6 * fbm2(vec3f(q * 6.0, t))) + 0.25 * smoothstep(1.0, 0.0, d);
    let fade = pow(1.0 - ph, 1.6) * smoothstep(0.0, 0.05, ph);
    glow += warm * shell * fade * 1.4 * conv * step(0.0, dot(q, dir));
  }

  col = col + glow * out_;
  var o = vec4f(1.0 - exp(-col), alpha);
  o = vec4f(o.rgb * hero.alpha, o.a * hero.alpha);
  // nothing reaches the quad's edge
  let fadeQ = 1.0 - smoothstep(0.7, 1.0, r / hero.ext);
  return vec4f(o.rgb * fadeQ, o.a);
}

fn pushSat(c: vec3f, k: f32) -> vec3f {
  let l = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  return clamp(mix(vec3f(l), c, k), vec3f(0.0), vec3f(1.5));
}
// intensity to colour: dark lanes run to a deep version of the shadow colour, highlights toward the hot colour
fn palette(v: f32, lo: vec3f, mid: vec3f, hi: vec3f) -> vec3f {
  var c = mix(lo * lo * 0.3, lo, smoothstep(0.0, 0.45, v));
  c = mix(c, mid, smoothstep(0.35, 0.85, v));
  c = mix(c, mix(hi, vec3f(1.0), 0.3), smoothstep(0.85, 1.4, v));
  return c;
}
fn fn_act(n: vec3f) -> f32 {
  let bl = (abs(n.y) - 0.3) / 0.16;
  let belt = exp(-bl * bl);
  return smoothstep(0.5, 0.72, fbm3(n * 2.6 + 7.0)) * (0.35 + 0.65 * belt);
}
`;

/* the switcher: not part of any take */
export function starSwitcher(get: () => number, set: (m: number) => void) {
  const css = document.createElement("style");
  css.textContent = `
  #starpill { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); z-index: 50; display: flex; gap: 4px; align-items: center;
    background: rgba(8,8,8,0.92); border: 1px solid rgba(255,255,255,0.25); border-radius: 999px; padding: 4px 6px 4px 12px;
    font: 12px Oxanium, system-ui, sans-serif; color: #ddd; }
  #starpill b { font-weight: 600; margin-right: 6px; }
  #starpill button { border-radius: 999px; padding: 2px 10px; border: 1px solid transparent; background: none; color: #bbb; cursor: pointer; font: inherit; }
  #starpill button.on { border-color: rgba(255,255,255,0.5); color: #fff; background: rgba(255,255,255,0.08); }
  #starpill span { color: #888; margin: 0 6px; max-width: 340px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  @media (max-width: 700px) { #starpill { top: 52px; } #starpill span { display: none; } }`;
  document.head.append(css);
  const el = document.createElement("div");
  el.id = "starpill";
  document.body.append(el);
  const render = () => {
    const m = get();
    el.innerHTML = `<b>Star</b>` + TAKES.map((tk, i) => `<button data-i="${i}" class="${i === m ? "on" : ""}">${tk.key}</button>`).join("") + `<span>${TAKES[m].line}</span>`;
    el.querySelectorAll<HTMLButtonElement>("button").forEach((b) => b.onclick = () => { set(Number(b.dataset.i)); render(); });
    const p = new URLSearchParams(location.search);
    if (m === 0) p.delete("star"); else p.set("star", TAKES[m].key);
    const qs = p.toString().replace(/=(&|$)/g, "$1");
    history.replaceState(null, "", qs ? "?" + qs : location.pathname);
  };
  window.addEventListener("keydown", (e) => {
    if ((e.target as HTMLElement)?.tagName === "INPUT") return;
    if (e.key === "[" || e.key === "]") { set((get() + (e.key === "]" ? 1 : TAKES.length - 1)) % TAKES.length); render(); }
  });
  render();
}
export function modeFromUrl(): number {
  const k = new URLSearchParams(location.search).get("star");
  const i = TAKES.findIndex((t) => t.key === k);
  return i < 0 ? 0 : i;
}
