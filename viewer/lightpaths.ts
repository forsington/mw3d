// 1.3 (#87): the table of light paths round a black hole without spin.
//
// Round such a hole every ray stays in one plane, and in that plane its shape depends on a single number: its impact
// parameter b, how far to the side of the hole it was aimed. So the paths are worked out once, for every b, and each
// pixel reads its own from the table in place of stepping its ray again every frame. Lengths are in Schwarzschild radii
// (Rs) and times in Rs / c, so the one table serves every hole in the atlas, whatever its mass.
//
// With u = 1 / r and the angle round the hole as the clock, light obeys u'' = 1.5 u² - u, and its first integral is
//   (du/dangle)² = F(u) = 1/b² - u² + u³                        (Misner, Thorne & Wheeler 1973, section 25.6)
// F has a double root at u = 2/3 when b = BC = 1.5 sqrt(3): light aimed there circles at 1.5 Rs for ever. Outside BC a ray
// passes the hole and leaves; inside it falls in (Luminet 1979, A&A 75, 228). The angle a ray turns through grows like
// -ln|b - BC| on both sides (Darwin 1959, Proc. R. Soc. A 249, 180), so each further half turn round the hole takes a
// band of b that is e^pi = 23 times thinner than the one before: the photon ring's fine rings (Gralla, Holz & Wald 2019,
// Phys. Rev. D 100, 024018; Johnson et al. 2020, Science Advances 6, eaaz1310). The table's rows are therefore spaced
// evenly in ln|b - BC|: about 157 rows to every ring, however thin, down to where 32-bit pixel positions give out.
//
// What is kept:
//   paths  a picture, 16-bit floats, two layers (rays that pass, rays that fall in). Across: how far along the path, as
//          a share of its whole angle. Down: the rows of b. Each texel holds 1 / r there and the light's travel time,
//          each split over two 16-bit numbers (a coarse one and what it left out), so that neighbouring rings, and the
//          gas's grain along them, are not rounded together.
//   rows   one line of 32-bit floats per kind of path: the whole angle of each row's path, how much of it is within
//          reach of the gas, and where on it a camera at the present distance stands. The last depends on the camera, so
//          it is worked out again when the distance changes (some two thousand integrals, about a tenth of a millisecond).

export const BC = 1.5 * Math.sqrt(3);       // the critical impact parameter, in Rs
const E0 = 2e-7;                            // the row nearest BC: light there goes round about six half turns
const DL = 0.02;                            // rows are this far apart in ln|b - BC|
const B_FAR = 2e5;                          // past this a ray bends by a hundredth of a pixel on any screen
const B_LEAST = 0.002;                      // the row aimed nearest the hole's middle
const REACH = 16;                           // no gas is drawn farther out than this, in Rs
const REACH_THICK = 13;                     // and the thick flow no farther out than this
const REACH_JET = 3000;                     // #101: a jet's light is followed along the bent path out to here; beyond, straight
const ACROSS = 256;                         // samples along a path
const LO = 2048;                            // what the coarse 16-bit number left out is stored times this

// Rays that pass: row i is at b - BC = E0 e^(i DL). Rays that fall in: row j is at (BC - b) / b = e^(G0 + j DL), which is
// the same spacing near BC and is as fine again near b = 0, where a ray is aimed at the hole's middle
const G0 = Math.log(E0 / (BC - E0));
const passB = (i: number) => BC + E0 * Math.exp(i * DL);
const fallB = (j: number) => BC / (1 + Math.exp(G0 + j * DL));
// rows of rays that pass: all of them in `rows`, those that come within reach of the gas in `paths` too
const PASS = Math.ceil(Math.log(B_FAR / E0) / DL) + 1;
const PASS_NEAR = Math.ceil(Math.log((REACH / Math.sqrt(1 - 1 / REACH) - BC) / E0) / DL) + 1;
const FALL = Math.floor((Math.log((BC - B_LEAST) / B_LEAST) - G0) / DL) + 1;
// #101: rows of rays that pass within reach of a jet. The picture is as tall as the rays that fall in need anyway, so
// these rows cost no memory: they were empty before
const PASS_JET = Math.max(PASS_NEAR, Math.min(FALL, Math.ceil(Math.log((REACH_JET - BC) / E0) / DL) + 1));
const DOWN = Math.max(PASS_JET, FALL);
const LINE = Math.max(PASS, FALL);

// what the shader needs to find its way in the two textures
export const PATHS = { BC, E0, DL, G0, REACH, REACH_JET, ACROSS, LO, PASS, PASS_NEAR, PASS_JET, FALL, DOWN, LINE };

// ---------- the mathematics ----------
// Carlson's symmetric elliptic integral of the first kind, by duplication (Carlson 1995, Numerical Algorithms 10, 13)
function rf(x: number, y: number, z: number): number {
  for (let n = 0; n < 60; n++) {
    const l = Math.sqrt(x * y) + Math.sqrt(x * z) + Math.sqrt(y * z);
    x = (x + l) / 4; y = (y + l) / 4; z = (z + l) / 4;
    const a = (x + y + z) / 3, dx = 1 - x / a, dy = 1 - y / a, dz = 1 - z / a;
    if (Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) < 0.0025) {
      const e2 = dx * dy - dz * dz, e3 = dx * dy * dz;
      return (1 + (e2 / 24 - 0.1 - 3 * e3 / 44) * e2 + e3 / 14) / Math.sqrt(a);
    }
  }
  return NaN;
}
// The three roots of F for a ray that passes (b > BC): u1 < 0 < turn <= 2/3 <= u3, `turn` being its closest approach.
// Near BC the upper two all but meet, so there they are found from how far b is from BC and not from b itself; far out
// the lower two all but meet at zero, and there they are found from 1 / b. The three add up to 1.
type Roots = { turn: number; u1: number; u3: number; gap: number };
function roots(b: number): Roots {
  const newton = (x: number, f: (x: number) => number, d: (x: number) => number) => { for (let n = 0; n < 60; n++) { const s = f(x) / d(x); x -= s; if (Math.abs(s) <= 4e-16 * Math.abs(x)) break; } return x; };
  if (b > 4) {
    const k = 1 / (b * b), f = (u: number) => u * u * (1 - u) - k, d = (u: number) => u * (2 - 3 * u);
    const turn = newton(1 / b, f, d), u1 = newton(-1 / b, f, d);
    return { turn, u1, u3: 1 - turn - u1, gap: 1 - 2 * turn - u1 };
  }
  const k = (b - BC) * (b + BC) / (b * b * BC * BC);        // 1/BC² - 1/b², without the cancelling
  // F(2/3 + x) = x² (1 + x) - k
  const f = (x: number) => x * x * (1 + x) - k, d = (x: number) => x * (2 + 3 * x);
  const a = Math.acos(Math.max(-1, 1 - 13.5 / (b * b))) / 3, close = k < 1e-4;
  const t = newton(close ? -Math.sqrt(k) : (2 * Math.cos(a - 2 * Math.PI / 3) - 1) / 3, f, d);
  const h = newton(close ? Math.sqrt(k) : (2 * Math.cos(a) - 1) / 3, f, d);
  return { turn: 2 / 3 + t, u1: -1 / 3 - t - h, u3: 2 / 3 + h, gap: h - t };
}
// The angle a passing ray turns through between u = from and its closest approach: the integral of du / sqrt(F), an
// elliptic integral in Carlson's form (DLMF 19.29(i)). `over` divides the result by b sqrt(F(from)), the cosine of the
// angle the ray makes with the way out for someone standing still at `from`: the two go to zero together at the
// closest approach, and their ratio is what stays smooth there.
function toTurn(b: number, R: Roots, from: number, over = false): number {
  const y1 = from - R.u1, y3 = R.u3 - from, x1 = R.turn - R.u1, x3 = R.gap;
  const f = 2 * rf(y1 * x3, x1 * x3, y3 * x1);
  return over ? f / (b * Math.sqrt(y1 * y3)) : f * Math.sqrt(Math.max(R.turn - from, 0));
}
// Gauss-Legendre points and weights on 0..1, for the integral that has no such closed form
const GAUSS = (() => {
  const n = 24, x: number[] = [], w: number[] = [];
  for (let i = 0; i < n; i++) {
    let t = Math.cos(Math.PI * (i + 0.75) / (n + 0.5)), d = 1;
    for (let it = 0; it < 50; it++) {
      let p0 = 1, p1 = t;
      for (let k = 2; k <= n; k++) { const p = ((2 * k - 1) * t * p1 - (k - 1) * p0) / k; p0 = p1; p1 = p; }
      d = n * (t * p1 - p0) / (t * t - 1);
      const s = p1 / d; t -= s; if (Math.abs(s) < 1e-16) break;
    }
    x.push((t + 1) / 2); w.push(1 / ((1 - t * t) * d * d));
  }
  return { x, w };
})();
// the angle a falling ray (b < BC) has turned through by the time it is down to u = to, coming in from far away
function fallen(b: number, to: number): number {
  let s = 0;
  for (let i = 0; i < GAUSS.x.length; i++) { const u = GAUSS.x[i] * to; s += GAUSS.w[i] / Math.sqrt(1 / (b * b) - u * u + u * u * u); }
  return s * to;
}

// One step of angle h along a path (fourth-order Runge-Kutta). p holds u, its slope w, and the light's travel time less
// the part that only depends on r: coming in, time runs as dt = -dr* + dS, with r* = r + ln(r - 1) the tortoise
// coordinate and dS / dangle = b / (1 + b w), which stays finite at the closest approach and at the horizon.
type Point = [u: number, w: number, s: number];
function step(b: number, p: Point, h: number) {
  const [u, w] = p, ds = (ww: number) => b / (1 + b * Math.abs(ww));
  const k1w = 1.5 * u * u - u;
  const u2 = u + 0.5 * h * w, w2 = w + 0.5 * h * k1w, k2w = 1.5 * u2 * u2 - u2;
  const u3 = u + 0.5 * h * w2, w3 = w + 0.5 * h * k2w, k3w = 1.5 * u3 * u3 - u3;
  const u4 = u + h * w3, w4 = w + h * k3w, k4w = 1.5 * u4 * u4 - u4;
  p[0] = u + h / 6 * (w + 2 * w2 + 2 * w3 + w4);
  p[1] = w + h / 6 * (k1w + 2 * k2w + 2 * k3w + k4w);
  p[2] += h / 6 * (ds(w) + 2 * ds(w2) + 2 * ds(w3) + ds(w4));
}
const far = (b: number): Point => [0, 1 / b, 0];   // where every path starts: far away, u = 0
// the whole angle of a falling ray, from far away to the horizon
function toHorizon(b: number): number {
  const h = Math.min(1 / 128, b / 16), p = far(b);
  let a = 0;
  while (p[0] + h * p[1] < 1) { step(b, p, h); a += h; }
  // the last stretch: u moves at w, so a few steps of what is left over that land on it
  for (let it = 0; it < 4; it++) { const left = (1 - p[0]) / p[1]; step(b, p, left); a += left; }
  return a;
}
// a path sampled at ACROSS evenly spaced angles from far away to `whole`, each sample some steps of at most 1/128 radian on
function sampled(b: number, whole: number, at: (k: number, u: number, s: number) => void) {
  const every = Math.ceil(whole * 128 / (ACROSS - 1)), h = whole / (every * (ACROSS - 1)), p = far(b);
  at(0, 0, 0);
  for (let k = 1; k < ACROSS; k++) { for (let i = 0; i < every; i++) step(b, p, h); at(k, p[0], p[2]); }
}

// ---------- 16-bit floats ----------
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
function half(v: number): number {
  f32[0] = v;
  const x = u32[0], sign = (x >>> 16) & 0x8000, e = ((x >>> 23) & 0xff) - 112, m = x & 0x7fffff;
  if (e <= 0) {
    if (e < -10) return sign;
    const mm = (m | 0x800000) >>> (1 - e);
    return sign | ((mm + 0xfff + ((mm >>> 13) & 1)) >>> 13);
  }
  if (e >= 31) return sign | 0x7c00;
  return sign | (((e << 10) | (m >>> 13)) + (((m & 0x1fff) + 0xfff + ((m >>> 13) & 1)) >>> 13));
}
function unhalf(h: number): number {
  const s = h & 0x8000 ? -1 : 1, e = (h >>> 10) & 31, m = h & 0x3ff;
  return s * (e === 0 ? m * 2 ** -24 : (1 + m / 1024) * 2 ** (e - 15));
}
function split(out: Uint16Array, at: number, v: number) {
  const hi = half(v);
  out[at] = hi; out[at + 1] = half((v - unhalf(hi)) * LO);
}

export type Paths = {
  paths: Uint16Array<ArrayBuffer>;               // ACROSS x DOWN x 2 layers, four 16-bit floats a texel
  rows(r0: number): Float32Array<ArrayBuffer>;   // LINE x 2, four 32-bit floats a texel, for a camera r0 from the hole
};

// Builds the table. It takes a few tenths of a second, so it stops now and then to let the page draw: `rest` is called
// between rows and resolves when the work may go on.
export async function bakePaths(rest: () => Promise<void>): Promise<Paths> {
  const paths = new Uint16Array(ACROSS * DOWN * 2 * 4);
  // per row, whatever the camera: [the whole angle, the angle within reach of the gas, and of the thick flow]
  const passing = new Float64Array(PASS * 3), falling = new Float64Array(FALL * 3), rooted: Roots[] = [];
  let since = performance.now();
  const pause = async () => { if (performance.now() - since > 4) { await rest(); since = performance.now(); } };
  for (let i = 0; i < PASS; i++) {
    const b = passB(i), R = roots(b), whole = toTurn(b, R, 0);
    rooted.push(R);
    passing[i * 3] = whole;
    // from the closest approach out to REACH, on either side
    passing[i * 3 + 1] = R.turn > 1 / REACH ? toTurn(b, R, 1 / REACH) : 0;
    passing[i * 3 + 2] = R.turn > 1 / REACH_THICK ? toTurn(b, R, 1 / REACH_THICK) : 0;
    if (i >= PASS_JET) continue;
    // the path from far away in to its closest approach: the way out again is its mirror image
    const us = new Float64Array(ACROSS), ss = new Float64Array(ACROSS), row = i * ACROSS * 4;
    sampled(b, whole, (k, u, s) => { us[k] = u; ss[k] = s; });
    // the time, counted from the closest approach, less r*
    const rt = 1 / R.turn, base = ss[ACROSS - 1] - (rt + Math.log(rt - 1));
    for (let k = 0; k < ACROSS; k++) { split(paths, row + k * 4, us[k]); split(paths, row + k * 4 + 2, base - ss[k]); }
    await pause();
  }
  for (let j = 0; j < FALL; j++) {
    const b = fallB(j), whole = toHorizon(b), row = (DOWN + j) * ACROSS * 4;
    falling[j * 3] = whole;
    falling[j * 3 + 1] = fallen(b, 1 / REACH);
    falling[j * 3 + 2] = fallen(b, 1 / REACH_THICK);
    // the time, counted from far away, less r*
    sampled(b, whole, (k, u, s) => { split(paths, row + k * 4, Math.min(u, 1)); split(paths, row + k * 4 + 2, -s); });
    await pause();
  }
  const line = new Float32Array(LINE * 2 * 4);
  let was = NaN;
  // The camera's part. A camera standing still at r0 sees a ray of impact parameter b at an angle A from the way out,
  // with sin A = b u0 sqrt(1 - u0). Where there is no hole the ray's path angles are plain trigonometry of A, so only
  // what the hole adds to them is tabulated: that is small and smooth where the bending is weak, and 32-bit floats
  // then place the sky to a hundredth of a pixel.
  function rows(r0: number): Float32Array<ArrayBuffer> {
    if (r0 === was) return line;
    was = r0;
    const u0 = 1 / r0, most = 1 / (u0 * Math.sqrt(1 - u0));   // the widest b a ray from here can have: one aimed sideways
    for (let i = 0; i < PASS; i++) {
      const b = passB(i), R = rooted[i];
      // The angle between the camera and the ray's closest approach, over cos A; less what it is with no hole,
      // asin(c) / c with c = cos A. Rows wider than `most` belong to no ray from here, but the row just past it is
      // read together with the last one that does, so both expressions are carried on smoothly there (c² < 0)
      const z = 1 - (b / most) ** 2, c = Math.sqrt(Math.abs(z));
      const flat = c < 1e-3 ? 1 + z / 6 : (z > 0 ? Math.asin(c) : Math.asinh(c)) / c;
      // both fall off as 1 / b far out, so they are kept times b: rows there are far apart, and this is nearly level
      line.set([(passing[i * 3] - Math.PI / 2) * b, (toTurn(b, R, u0, true) - flat) * b, passing[i * 3 + 1], passing[i * 3 + 2]], i * 4);
      if (b > most) break;   // no ray from here reads a row past this one
    }
    for (let j = 0; j < FALL; j++) {
      const b = fallB(j);
      // the angle from far away in to the camera, less what it is with no hole
      line.set([falling[j * 3], fallen(b, u0) - Math.asin(b / most), falling[j * 3 + 1], falling[j * 3 + 2]], (LINE + j) * 4);
    }
    return line;
  }
  return { paths, rows };
}
