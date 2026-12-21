// 1.2 (#58, #59): where the planets and the probes are, in the atlas's frame: Sun-centred galactic Cartesian, parsecs
// (x toward the galactic centre, z toward the north galactic pole), the frame pipeline/recipe.py places the stars in.
// Pure numbers, no DOM, so it can be checked against JPL Horizons from the command line (ephem-check.ts).

import snapshot from "./probes.json" with { type: "json" };

export type V3 = [number, number, number];

export const AU_PC = 4.84813681109536e-6;          // 1 AU in parsecs (IAU 2012: 1 pc = 648000/π AU)
export const LIGHT_HOUR_AU = 299792.458 * 3600 / 149597870.7;   // 7.2143 AU
export const KM_PC = AU_PC / 149597870.7;
const D2R = Math.PI / 180;

// ICRS -> Galactic rotation, rows toward the galactic centre, galactic rotation, the north galactic pole: the matrix
// pipeline/recipe.py uses (Gaia DR3 documentation, Eq. 4.62)
const A_G = [[-0.0548755604162154, -0.8734370902348850, -0.4838350155487132],
             [+0.4941094278755837, -0.4448296299600112, +0.7469822444972189],
             [-0.8676661490190047, -0.1980763734312015, +0.4559837761750669]];
// mean ecliptic and equinox of J2000 -> ICRS: a turn about x by the obliquity, 84381.448 arcsec (the IAU 1976 value at
// J2000; the J2000 ecliptic frame JPL uses for these elements and for Horizons' ecliptic output)
const EPS = 84381.448 / 3600 * D2R;
export function icrsToGal(v: V3): V3 {
  return [A_G[0][0] * v[0] + A_G[0][1] * v[1] + A_G[0][2] * v[2],
          A_G[1][0] * v[0] + A_G[1][1] * v[1] + A_G[1][2] * v[2],
          A_G[2][0] * v[0] + A_G[2][1] * v[1] + A_G[2][2] * v[2]];
}
export function eclToIcrs(v: V3): V3 {
  const c = Math.cos(EPS), s = Math.sin(EPS);
  return [v[0], c * v[1] - s * v[2], s * v[1] + c * v[2]];
}
// ecliptic J2000 in AU -> atlas frame in parsecs
export const eclAuToGalPc = (v: V3): V3 => icrsToGal(eclToIcrs(v)).map((x) => x * AU_PC) as V3;
export const radecToIcrs = (ra: number, dec: number): V3 =>
  [Math.cos(dec * D2R) * Math.cos(ra * D2R), Math.cos(dec * D2R) * Math.sin(ra * D2R), Math.sin(dec * D2R)];

export const julian = (ms: number) => ms / 86400000 + 2440587.5;

// JPL, "Approximate Positions of the Planets" (E. M. Standish), Table 1: Keplerian elements and their rates per
// Julian century, mean ecliptic and equinox of J2000, valid 1800 AD to 2050 AD.
// a (au), e, I (deg), L (deg), long. perihelion (deg), long. ascending node (deg); then the rates.
// https://ssd.jpl.nasa.gov/planets/approx_pos.html
type Elements = [number, number, number, number, number, number];
export type Planet = {
  name: string; el: Elements; rate: Elements;
  radiusKm: number;            // mean radius (IAU WGCCRE 2015)
  pole: [number, number];      // north pole RA, Dec at J2000, degrees (IAU WGCCRE 2015)
  w: [number, number];         // prime meridian W0 (deg) and rate (deg a day)
  colour: [number, number, number];   // the dot seen from afar, sRGB 0-255
  periodYr: number; dayHours: number;
};
export const PLANETS: Planet[] = [
  { name: "Mercury", el: [0.38709927, 0.20563593, 7.00497902, 252.25032350, 77.45779628, 48.33076593],
    rate: [0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081],
    radiusKm: 2439.4, pole: [281.0103, 61.4155], w: [329.5988, 6.1385108], colour: [170, 165, 160], periodYr: 0.2408, dayHours: 1407.5 },
  { name: "Venus", el: [0.72333566, 0.00677672, 3.39467605, 181.97909950, 131.60246718, 76.67984255],
    rate: [0.00000390, -0.00004107, -0.00078890, 58517.81538729, 0.00268329, -0.27769418],
    radiusKm: 6051.8, pole: [272.76, 67.16], w: [160.20, -1.4813688], colour: [236, 226, 196], periodYr: 0.6152, dayHours: -5832.5 },
  { name: "Earth", el: [1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0.0],
    rate: [0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0.0],
    radiusKm: 6371.0, pole: [0, 90], w: [190.147, 360.9856235], colour: [120, 160, 220], periodYr: 1.0000, dayHours: 23.934 },
  { name: "Mars", el: [1.52371034, 0.09339410, 1.84969142, -4.55343205, -23.94362959, 49.55953891],
    rate: [0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343],
    radiusKm: 3389.5, pole: [317.269202, 54.432516], w: [176.049863, 350.891982443297], colour: [210, 130, 90], periodYr: 1.8809, dayHours: 24.623 },
  { name: "Jupiter", el: [5.20288700, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909],
    rate: [-0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106],
    radiusKm: 69911, pole: [268.056595, 64.495303], w: [284.95, 870.5360000], colour: [215, 195, 165], periodYr: 11.862, dayHours: 9.925 },
  { name: "Saturn", el: [9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448],
    rate: [-0.00125060, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794],
    radiusKm: 58232, pole: [40.589, 83.537], w: [38.90, 810.7939024], colour: [225, 205, 155], periodYr: 29.457, dayHours: 10.656 },
  { name: "Uranus", el: [19.18916464, 0.04725744, 0.77263783, 313.23810451, 170.95427630, 74.01692503],
    rate: [-0.00196176, -0.00004397, -0.00242939, 428.48202785, 0.40805281, 0.04240589],
    radiusKm: 25362, pole: [257.311, -15.175], w: [203.81, -501.1600928], colour: [172, 218, 224], periodYr: 84.011, dayHours: -17.24 },
  { name: "Neptune", el: [30.06992276, 0.00859048, 1.77004347, -55.12002969, 44.96476227, 131.78422574],
    rate: [0.00026291, 0.00005105, 0.00035372, 218.45945325, -0.32241464, -0.00508664],
    radiusKm: 24622, pole: [299.36, 43.46], w: [249.978, 541.1397757], colour: [90, 130, 220], periodYr: 164.79, dayHours: 16.11 },
];

function solveKepler(M: number, e: number) {   // M, E in radians
  let E = M + e * Math.sin(M);
  for (let i = 0; i < 12; i++) {
    const dE = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    E -= dE; if (Math.abs(dE) < 1e-12) break;
  }
  return E;
}
// heliocentric ecliptic J2000 position in AU, at mean anomaly M (degrees) if given, else at time T (Julian centuries
// from J2000), the JPL recipe step by step
export function planetEcl(p: Planet, T: number, Mdeg?: number): V3 {
  const [a, e, I, L, wbar, node] = p.el.map((v, i) => v + p.rate[i] * T);
  const w = wbar - node;
  let M = Mdeg ?? (L - wbar);
  M = ((M + 180) % 360 + 360) % 360 - 180;
  const E = solveKepler(M * D2R, e);
  const xp = a * (Math.cos(E) - e), yp = a * Math.sqrt(1 - e * e) * Math.sin(E);
  const cw = Math.cos(w * D2R), sw = Math.sin(w * D2R), cO = Math.cos(node * D2R), sO = Math.sin(node * D2R);
  const cI = Math.cos(I * D2R), sI = Math.sin(I * D2R);
  return [(cw * cO - sw * sO * cI) * xp + (-sw * cO - cw * sO * cI) * yp,
          (cw * sO + sw * cO * cI) * xp + (-sw * sO + cw * cO * cI) * yp,
          (sw * sI) * xp + (cw * sI) * yp];
}
export const centuries = (jd: number) => (jd - 2451545.0) / 36525;
export const planetPc = (p: Planet, jd: number): V3 => eclAuToGalPc(planetEcl(p, centuries(jd)));
// one turn of the orbit, as it is now. It starts and ends at the planet, with the points bunched there: evenly spaced
// ones cut the corner beside the Earth by almost twice its radius
export function orbitPc(p: Planet, jd: number, n = 400): V3[] {
  const T = centuries(jd), M0 = p.el[3] + p.rate[3] * T - (p.el[4] + p.rate[4] * T);
  return Array.from({ length: n + 1 }, (_, i) => { const s = i / n * 2; return s <= 1 ? s ** 3 * 180 : 360 - (2 - s) ** 3 * 180; })
    .map((a) => eclAuToGalPc(planetEcl(p, T, M0 + a)));
}
// the body's axes in the atlas frame: z its north pole, x its prime meridian (IAU WGCCRE: W measured from the node of
// the body's equator on the ICRF equator)
export function bodyAxes(p: Planet, jd: number): { x: V3; y: V3; z: V3 } {
  const z = radecToIcrs(p.pole[0], p.pole[1]);
  let n: V3 = [-z[1], z[0], 0];   // ICRF z × pole: the ascending node
  const ln = Math.hypot(n[0], n[1]); n = ln > 1e-9 ? [n[0] / ln, n[1] / ln, 0] : [1, 0, 0];
  const W = (p.w[0] + p.w[1] * (jd - 2451545.0)) * D2R;
  const zn: V3 = [z[1] * n[2] - z[2] * n[1], z[2] * n[0] - z[0] * n[2], z[0] * n[1] - z[1] * n[0]];
  const x: V3 = [n[0] * Math.cos(W) + zn[0] * Math.sin(W), n[1] * Math.cos(W) + zn[1] * Math.sin(W), n[2] * Math.cos(W) + zn[2] * Math.sin(W)];
  const y: V3 = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
  return { x: icrsToGal(x), y: icrsToGal(y), z: icrsToGal(z) };
}

// JPL Horizons, heliocentric state vectors on one day (probes.json holds them with the query). Each probe is moved on
// in a straight line at its measured velocity: the probes coast, 3 to 4 AU a year, so the line holds for years.
export const PROBE_EPOCH_JD = snapshot.epoch_jd;
export type Probe = { name: string; id: string; pos: V3; vel: V3; launched: string };
export const PROBES = snapshot.probes as unknown as Probe[];
export const probeEcl = (p: Probe, jd: number): V3 => p.pos.map((x, i) => x + p.vel[i] * (jd - PROBE_EPOCH_JD)) as V3;
export const probePc = (p: Probe, jd: number): V3 => eclAuToGalPc(probeEcl(p, jd));
export const probeKmS = (p: Probe) => Math.hypot(...p.vel) * 149597870.7 / 86400;

// where each Voyager crossed the heliopause: measured from the spacecraft (plasma, cosmic rays, magnetic field), so
// two points, not a surface. Positions from JPL Horizons on the crossing days.
export type Crossing = { probe: string; date: string; pos: V3; ref: string; bibcode: string };
export const CROSSINGS = snapshot.crossings as unknown as Crossing[];
