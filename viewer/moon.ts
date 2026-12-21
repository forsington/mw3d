// The Moon (1.2, #58): where it is, its orbit as it is now, and which side faces us. Pure numbers, no DOM.
// Position: J. Meeus, Astronomical Algorithms (2nd ed., 1998), chapter 47, the largest terms of Chapront's lunar theory
// ELP-2000/82. Turned from the ecliptic of the day to J2000 (Meeus, chapter 21) to match the planets' frame.
// Facing: the IAU's rotation model with its libration terms (Archinal et al. 2018), so the near side faces the Earth.

import { eclAuToGalPc, icrsToGal, radecToIcrs, KM_PC, AU_PC, type V3 } from "./ephem";

const D2R = Math.PI / 180;
export const MOON_KM = 1737.4;               // mean radius (IAU WGCCRE 2015)
const GM_KM3_S2 = 398600.4418 + 4902.8001;   // the Earth and the Moon together
export const MOON_SHARE = 1 / (1 + 81.30057);   // the Moon's share of the two masses: the Earth swings round their centre
const TT_UT_S = 69.2;                        // clock time to the dynamical time the theory runs on, seconds, in 2026

// D, M, M', F, longitude (1e-6 deg, sine), distance (1e-3 km, cosine)
const LR = [
  [0,0,1,0,6288774,-20905355], [2,0,-1,0,1274027,-3699111], [2,0,0,0,658314,-2955968], [0,0,2,0,213618,-569925],
  [0,1,0,0,-185116,48888], [0,0,0,2,-114332,-3149], [2,0,-2,0,58793,246158], [2,-1,-1,0,57066,-152138],
  [2,0,1,0,53322,-170733], [2,-1,0,0,45758,-204586], [0,1,-1,0,-40923,-129620], [1,0,0,0,-34720,108743],
  [0,1,1,0,-30383,104755], [2,0,0,-2,15327,10321], [0,0,1,2,-12528,0], [0,0,1,-2,10980,79661],
  [4,0,-1,0,10675,-34782], [0,0,3,0,10034,-23210], [4,0,-2,0,8548,-21636], [2,1,-1,0,-7888,24208],
  [2,1,0,0,-6766,30824], [1,0,-1,0,-5163,-8379], [1,1,0,0,4987,-16675], [2,-1,1,0,4036,-12831],
  [2,0,2,0,3994,-10445], [4,0,0,0,3861,-11650], [2,0,-3,0,3665,14403], [0,1,-2,0,-2689,-7003], [2,0,-1,2,-2602,0],
  [2,-1,-2,0,2390,10056], [1,0,1,0,-2348,6322], [2,-2,0,0,2236,-9884], [0,1,2,0,-2120,5751], [0,2,0,0,-2069,0],
  [2,-2,-1,0,2048,-4950], [2,0,1,-2,-1773,4130], [2,0,0,2,-1595,0], [4,-1,-1,0,1215,-3958], [0,0,2,2,-1110,0],
  [3,0,-1,0,-892,3258], [2,1,1,0,-810,2616], [4,-1,-2,0,759,-1897], [0,2,-1,0,-713,-2117], [2,2,-1,0,-700,2354],
  [2,1,-2,0,691,0], [2,-1,0,-2,596,0], [4,0,1,0,549,-1423], [0,0,4,0,537,-1117], [4,-1,0,0,520,-1571],
  [1,0,-2,0,-487,-1739], [2,1,0,-2,-399,0], [0,0,2,-2,-381,-4421], [1,1,1,0,351,0], [3,0,-2,0,-340,0],
  [4,0,-3,0,330,0], [2,-1,2,0,327,0], [0,2,1,0,-323,1165], [1,1,-1,0,299,0], [2,0,3,0,294,0], [2,0,-1,-2,0,8752],
];
// D, M, M', F, latitude (1e-6 deg, sine)
const B = [
  [0,0,0,1,5128122], [0,0,1,1,280602], [0,0,1,-1,277693], [2,0,0,-1,173237], [2,0,-1,1,55413], [2,0,-1,-1,46271],
  [2,0,0,1,32573], [0,0,2,1,17198], [2,0,1,-1,9266], [0,0,2,-1,8822], [2,-1,0,-1,8216], [2,0,-2,-1,4324],
  [2,0,1,1,4200], [2,1,0,-1,-3359], [2,-1,-1,1,2463], [2,-1,0,1,2211], [2,-1,-1,-1,2065], [0,1,-1,-1,-1870],
  [4,0,-1,-1,1828], [0,1,0,1,-1794], [0,0,0,3,-1749], [0,1,-1,1,-1565], [1,0,0,1,-1491], [0,1,1,1,-1475],
  [0,1,1,-1,-1410], [0,1,0,-1,-1344], [1,0,0,-1,-1335], [0,0,3,1,1107], [4,0,0,-1,1021], [4,0,-1,1,833],
  [0,0,1,-3,777], [4,0,-2,1,671], [2,0,0,-3,607], [2,0,2,-1,596], [2,-1,1,-1,491], [2,0,-2,1,-451], [0,0,3,-1,439],
  [2,0,2,1,422], [2,0,-3,-1,421], [2,1,-1,1,-366], [2,1,0,1,-351], [4,0,0,1,331], [2,-1,1,1,315], [2,-2,0,-1,302],
  [0,0,1,3,-283], [2,1,1,-1,-229], [1,1,0,-1,223], [1,1,0,1,223], [0,1,-2,-1,-220], [2,1,-1,-1,-220], [1,0,1,1,-185],
  [2,-1,-2,-1,181], [0,1,2,1,-177], [4,0,-2,-1,176], [4,-1,-1,-1,166], [1,0,1,-1,-164], [4,0,1,-1,132],
  [1,0,-1,-1,-119], [4,-1,0,-1,115], [2,-2,0,1,107],
];
const horner = (x: number, ...c: number[]) => c.reduceRight((a, k) => a * x + k, 0);

// from the Earth's centre, ecliptic and equinox of J2000, km
export function moonEclKm(jdUt: number): V3 {
  const T = (jdUt + TT_UT_S / 86400 - 2451545.0) / 36525;
  const L = horner(T, 218.3164477, 481267.88123421, -0.0015786, 1 / 538841, -1 / 65194000);
  const D = horner(T, 297.8501921, 445267.1114034, -0.0018819, 1 / 545868, -1 / 113065000);
  const M = horner(T, 357.5291092, 35999.0502909, -0.0001536, 1 / 24490000);
  const Mm = horner(T, 134.9633964, 477198.8675055, 0.0087414, 1 / 69699, -1 / 14712000);
  const F = horner(T, 93.272095, 483202.0175233, -0.0036539, -1 / 3526000, 1 / 863310000);
  const a1 = 119.75 + 131.849 * T, a2 = 53.09 + 479264.29 * T, a3 = 313.45 + 481266.484 * T;
  const E = horner(T, 1, -0.002516, -0.0000074), sin = (d: number) => Math.sin(d * D2R);
  let sl = 3958 * sin(a1) + 1962 * sin(L - F) + 318 * sin(a2), sr = 0;
  let sb = -2235 * sin(L) + 382 * sin(a3) + 175 * sin(a1 - F) + 175 * sin(a1 + F) + 127 * sin(L - Mm) - 115 * sin(L + Mm);
  for (const [d, m, mm, f, l, r] of LR) {
    const a = (d * D + m * M + mm * Mm + f * F) * D2R, e = E ** Math.abs(m);
    sl += l * e * Math.sin(a); sr += r * e * Math.cos(a);
  }
  for (const [d, m, mm, f, b] of B) sb += b * E ** Math.abs(m) * sin(d * D + m * M + mm * Mm + f * F);
  const lon = (L + sl * 1e-6) * D2R, lat = sb * 1e-6 * D2R, dist = 385000.56 + sr * 1e-3;
  // the ecliptic and equinox of the day to J2000
  const t = -T, as = D2R / 3600;
  const eta = ((47.0029 - 0.06603 * T) * t - 0.03302 * t * t) * as;
  const Pi = 174.876384 * D2R + (3289.4789 * T + 0.60622 * T * T - (869.8089 + 0.50491 * T) * t + 0.03536 * t * t) * as;
  const p = ((5029.0966 + 2.22226 * T) * t + 1.11113 * t * t) * as;
  const s = Math.cos(lat) * Math.sin(Pi - lon), a = Math.cos(eta) * s - Math.sin(eta) * Math.sin(lat), b = Math.cos(lat) * Math.cos(Pi - lon);
  const lon0 = p + Pi - Math.atan2(a, b), lat0 = Math.asin(Math.cos(eta) * Math.sin(lat) + Math.sin(eta) * s);
  return [dist * Math.cos(lat0) * Math.cos(lon0), dist * Math.cos(lat0) * Math.sin(lon0), dist * Math.sin(lat0)];
}
// from the Earth's centre in the atlas frame, parsecs
export const moonPc = (jdUt: number): V3 => eclAuToGalPc(moonEclKm(jdUt).map((v) => v * KM_PC / AU_PC) as V3);

// the ellipse the Moon is on today, one turn, from the Earth's centre in the atlas frame, parsecs. It starts and ends
// at the Moon. The Sun pulls the real path off it by a few thousand kilometres in a month.
export function moonOrbitPc(jdUt: number, n = 360): V3[] {
  const r = moonEclKm(jdUt), h = 0.01, a = moonEclKm(jdUt - h), b = moonEclKm(jdUt + h);
  const v = r.map((_, i) => (b[i] - a[i]) / (2 * h * 86400)) as V3;
  const len = (x: V3) => Math.hypot(...x), dot = (x: V3, y: V3) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  const R = len(r), rv = dot(r, v), k = dot(v, v) - GM_KM3_S2 / R;
  const ev = r.map((x, i) => (k * x - rv * v[i]) / GM_KM3_S2) as V3, e = len(ev);   // toward perigee
  const sma = 1 / (2 / R - dot(v, v) / GM_KM3_S2);
  const P = ev.map((x) => x / e) as V3;
  const hv: V3 = [r[1] * v[2] - r[2] * v[1], r[2] * v[0] - r[0] * v[2], r[0] * v[1] - r[1] * v[0]], hl = len(hv);
  const Q: V3 = [(hv[1] * P[2] - hv[2] * P[1]) / hl, (hv[2] * P[0] - hv[0] * P[2]) / hl, (hv[0] * P[1] - hv[1] * P[0]) / hl];
  const E0 = Math.atan2(dot(r, Q) / (sma * Math.sqrt(1 - e * e)), dot(r, P) / sma + e);
  return Array.from({ length: n + 1 }, (_, i) => {
    const E = E0 + i / n * 2 * Math.PI, x = sma * (Math.cos(E) - e), y = sma * Math.sqrt(1 - e * e) * Math.sin(E);
    return eclAuToGalPc(P.map((p, j) => (p * x + Q[j] * y) * KM_PC / AU_PC) as V3);
  });
}

// the Moon's axes in the atlas frame: z its north pole, x its prime meridian, the middle of the near side
export function moonAxes(jdUt: number): { x: V3; y: V3; z: V3 } {
  const d = jdUt + TT_UT_S / 86400 - 2451545.0, T = d / 36525;
  const E = [[125.045, -0.0529921], [250.089, -0.1059842], [260.008, 13.0120009], [176.625, 13.3407154], [357.529, 0.9856003],
    [311.589, 26.4057084], [134.963, 13.0649930], [276.617, 0.3287146], [34.226, 1.7484877], [15.134, -0.1589763],
    [119.743, 0.0036096], [239.961, 0.1643573], [25.053, 12.9590088]].map(([a, b]) => (a + b * d) * D2R);
  const sum = (c: number[], f: (x: number) => number) => c.reduce((s, k, i) => s + k * f(E[i]), 0);
  const ra = 269.9949 + 0.0031 * T + sum([-3.8787, -0.1204, 0.0700, -0.0172, 0, 0.0072, 0, 0, 0, -0.0052, 0, 0, 0.0043], Math.sin);
  const dec = 66.5392 + 0.0130 * T + sum([1.5419, 0.0239, -0.0278, 0.0068, 0, -0.0029, 0.0009, 0, 0, 0.0008, 0, 0, -0.0009], Math.cos);
  const W = (38.3213 + 13.17635815 * d - 1.4e-12 * d * d + sum([3.5610, 0.1208, -0.0642, 0.0158, 0.0252, -0.0066, -0.0047, -0.0046,
    0.0028, 0.0052, 0.0040, 0.0019, -0.0044], Math.sin)) * D2R;
  const z = radecToIcrs(ra, dec), n: V3 = [-Math.sin(ra * D2R), Math.cos(ra * D2R), 0];
  const m: V3 = [z[1] * n[2] - z[2] * n[1], z[2] * n[0] - z[0] * n[2], z[0] * n[1] - z[1] * n[0]];
  const x = n.map((v, i) => v * Math.cos(W) + m[i] * Math.sin(W)) as V3;
  const y: V3 = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  return { x: icrsToGal(x), y: icrsToGal(y), z: icrsToGal(z) };
}
