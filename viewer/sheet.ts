// The star sheet (1.1): one long scrolling pane. On top the star next to the Sun, the two discs to scale and size,
// temperature and light on one "× Sun" scale; under it one column of values, each with a chart of the same width and
// baseline; then the published values, the source and the links. No tabs. Phones get the same pane, full screen.
// Black and white, except what is drawn in space (the star, the Sun) and the temperature bar (star colour). The
// distance is drawn with its range, as on the card (range.ts); the band's width says how sure it is.
// 1.3: the small card's fly-to button sits in the head (#84); a star with a real picture shows either the drawn
// star or the picture, at a switch, and the Sun has a sheet of its own, with its pictures (#88, pictures.ts).

import { isWhiteDwarf, planetsOf } from "./objects";
import { rangeOf, rangeSvg } from "./range";
import { pictureOf, type Picture } from "./pictures";
import { PLANETS, planetEcl, centuries, julian } from "./ephem";

// ---------- the Sun's own values (#118) ----------
// Published values, each from its source; the few worked out from them say how. The Sun's sheet and its small card
// draw on these, and the sheet lists the sources in its Source table.
export const SUN = {
  R_KM: 695700,            // nominal solar radius, IAU 2015 Resolution B3 (Prša et al. 2016, AJ 152, 41)
  T: 5772,                 // nominal effective temperature, IAU 2015 B3
  L_W: 3.828e26,           // nominal luminosity, IAU 2015 B3
  GM: 1.3271244e20,        // nominal mass parameter, m³/s², IAU 2015 B3
  S: 1361,                 // nominal total solar irradiance at 1 AU, W/m², IAU 2015 B3; measured 1360.8 ± 0.5 (Kopp & Lean 2011)
  RE_KM: 6378.1, GME: 3.986004e14,   // Earth's nominal equatorial radius and mass parameter, IAU 2015 B3
  G: 6.6743e-11,           // CODATA 2018
  V: -26.74, MV: 4.83,     // seen from Earth and at 10 pc, V: NASA Sun Fact Sheet (D. R. Williams, NSSDCA); the atlas's 4.83 throughout
  MBOL: 4.74,              // absolute bolometric magnitude, IAU 2015 Resolution B2
  TYPE: "G2 V",            // NASA Sun Fact Sheet
  AGE_MYR: 4567.3, AGE_ERR: 0.16,   // the oldest solids in meteorites, Pb-Pb: Connelly et al. 2012, Science 338, 651
  X: 0.7438, Y: 0.2423, Z: 0.0139, XYZ_ERR: [0.0054, 0.0054, 0.0006],   // surface, by mass: Asplund, Amarsi & Grevesse 2021, A&A 653, A141
  // sidereal rotation, (14.37 − 2.33 sin²φ − 1.56 sin⁴φ)°/day, and the period adopted at 16° latitude, 609.12 h: NASA Sun Fact Sheet
  ROT: [14.37, -2.33, -1.56], ROT_16: 609.12 / 24,
  CYCLE_YR: 11,            // the sunspot cycle: Hathaway 2015, Living Reviews in Solar Physics 12, 4
  AU_M: 149597870700, C: 299792458,  // IAU 2012 Resolution B2, exact; the speed of light, exact
  R0_ERR: 31,              // pc, on the distance to the galaxy's centre (8,122 pc, GRAVITY Collaboration 2018, A&A 615, L15)
  Z_ERR: 0.3,              // pc, on the height above the plane (20.8 pc, Bennett & Bovy 2019, MNRAS 482, 1417)
  // Sagittarius A*'s motion across the sky, mas/yr: Reid & Brunthaler 2020, ApJ 892, 39. It is the Sun's own motion round
  // the centre seen from here, so the Sun's speed is 4.74 × μ × R0.
  MU_SGR: 6.411, MU_ERR: 0.008,
  UVW: [11.1, 12.24, 7.25],   // km/s, toward the centre, along the rotation, up: Schönrich, Binney & Dehnen 2010, MNRAS 403, 1829
  THIN_PC: 300,            // the thin disc's scale height: Bland-Hawthorn & Gerhard 2016, ARA&A 54, 529
  UNIVERSE_GYR: 13.8,      // 13.787 ± 0.020 Gyr: Planck Collaboration 2020, A&A 641, A6
} as const;
export const sunMass = () => SUN.GM / SUN.G;                       // kg
export const sunLightMinutes = () => SUN.AU_M / SUN.C / 60;        // 8.32
export const sunSpeed = (R0: number) => 4.740470446 * SUN.MU_SGR * R0 / 1000;   // km/s; 4.7405 km/s is 1 AU/yr
// Earth's distance from the Sun now, in AU, and its year's nearest and farthest, from JPL's elements the atlas places
// the planets with
function earthAu(): { now: number; near: number; far: number } {
  const E = PLANETS.find((p) => p.name === "Earth")!, T = centuries(julian(Date.now()));
  const a = E.el[0] + E.rate[0] * T, e = E.el[1] + E.rate[1] * T;
  return { now: Math.hypot(...planetEcl(E, T)), near: a * (1 - e), far: a * (1 + e) };
}

type Rec = Record<string, any>;
type Facts = {
  title: string; others: string[]; links: [string, string][];
  plx: number; allowed: number; rel: number; d: number; near: number; far: number;
};
export type SheetCtx = {
  facts: (r: Rec) => Facts;
  published: (r: Rec) => [string, string, string, string][];
  provenance: (r: Rec, f: any) => [string, string][];
  derived: (r: Rec, f: any) => [string, string, string][];
  esc: (s: unknown) => string; num: (v: number, d?: number) => string; sig: (v: number, n?: number) => string;
  lyOf: (pc: number) => string; pctStr: (r: number) => string; swatch: (r: Rec) => string;
  T_of: (ci: number) => number; R0: number;
  fly: string;   // the small card's fly-to button, as markup
};

// ---------- size and light, from brightness, colour and distance ----------
// Bolometric correction BC_V(T): Torres 2010, AJ 140, 1158, Table 1, the polynomials in log T fitted to
// Flower 1996 (ApJ 469, 355), as Torres corrected them. Light in all wavelengths, against the Sun's:
//   L / L☉ = 10^(−0.4 [(M_V − 4.83) + (BC_V(T) − BC_V(5,772 K))])
// The Sun's own correction is taken from the same polynomial, so the Sun comes out at exactly 1.
// Radius from light and temperature (Stefan-Boltzmann): R / R☉ = √(L / L☉) ÷ (T / 5,772 K)².
const BC_COEF = [
  [-0.190537291496456e5, 0.155144866764412e5, -0.421278819301717e4, 0.381476328422343e3],                     // log T < 3.70
  [-0.370510203809015e5, 0.385672629965804e5, -0.150651486316025e5, 0.261724637119416e4, -0.170623810323864e3], // 3.70 to 3.90
  [-0.118115450538963e6, 0.137145973583929e6, -0.636233812100225e5, 0.147412923562646e5, -0.170587278406872e4, 0.788731721804990e2], // above 3.90
];
export function bcV(T: number) {
  const x = Math.log10(T), c = BC_COEF[x < 3.7 ? 0 : x < 3.9 ? 1 : 2];
  return c.reduce((s, k, i) => s + k * x ** i, 0);
}
const T_SUN = 5772, BC_SUN = bcV(T_SUN);
// Where the size is trusted. Below 3,300 K the polynomial runs away (it makes Proxima Centauri twice the Sun) and
// colour gives M dwarfs too cool a temperature; above 15,000 K colour barely changes with temperature. Past 20%
// distance error the light is unsure by more than 40%. Past 1,000 light-years the dust the atlas does not correct
// for reddens and dims stars enough to matter.
export const SIZE_T = [3300, 15000] as const, SIZE_REL = 0.2, SIZE_PC = 1000 / 3.2615637771674333;

// Published sizes, for the stars the atlas cannot size itself (viewer/star_sizes.py builds star-sizes.json):
// a radius from a paper, by hand, first; else a measured angular diameter from JMDC (Duvert 2016) with the atlas's
// own distance, R = θ/2 × d, only within 20% distance error. Loaded once, in its own chunk.
type PubFile = { jmdc: Record<string, [number, number, string]>; paper: Record<string, [number, string, string, string]> };
let PUB: PubFile | null = null;
export const pubReady = import("./star-sizes.json").then((m) => { PUB = m.default as unknown as PubFile; });
const RSUN_PER_MAS_PC = 0.107515;  // 1 mas × 1 pc ÷ 2, in solar radii: 1.495978707e8 km ÷ 2 ÷ 695,700 km
export type PubSize = { R: number; note: string; ref: string };
function published(r: Rec, rel: number): PubSize | null {
  if (!PUB || !r.hip) return null;
  const p = PUB.paper[r.hip];
  if (p) return { R: p[0], note: `Published, ${p[2]}`, ref: `${p[3]}. ${p[1]}.` };
  const j = PUB.jmdc[r.hip];
  if (j && rel <= SIZE_REL && Number.isFinite(r.distance_pc))
    return { R: RSUN_PER_MAS_PC * j[0] * r.distance_pc, note: `From its measured disc (${j[2].slice(0, 4)}) and the atlas's distance`,
      ref: `Disc ${j[0]} ± ${j[1]} mas across, limb-darkened, from JMDC (Duvert 2016): ${j[2]}. Radius = disc ÷ 2 × distance.` };
  return null;
}

export type Size = { R: number | null; why: string; L: number; total: boolean; T: number; pub?: PubSize };
export function starSize(r: Rec, T_of: (ci: number) => number, rel: number): Size {
  const s = ownSize(r, T_of, rel);
  if (s.R !== null) return s;
  const pub = published(r, rel);
  return pub ? { ...s, R: pub.R, pub } : s;
}
function ownSize(r: Rec, T_of: (ci: number) => number, rel: number): Size {
  if (r.sun) return { R: 1, why: "", L: 1, total: true, T: T_SUN };
  const M = r.abs_mag_v, ci = r.colour_index;
  // a star with no measured colour (921) is given the Sun's temperature to be drawn with: that is no measurement to size it by
  const T = r.colour_from === "none" ? NaN : r.temperature_k ?? (Number.isFinite(ci) ? T_of(ci) : NaN);
  const Lvis = Number.isFinite(M) ? 10 ** (-0.4 * (M - 4.83)) : NaN;
  if (!Number.isFinite(M) || !Number.isFinite(T)) return { R: null, why: "No colour or no brightness for it", L: Lvis, total: false, T };
  const inT = T >= SIZE_T[0] && T <= SIZE_T[1];
  const L = inT ? 10 ** (-0.4 * (M - 4.83 + bcV(T) - BC_SUN)) : Lvis;
  const no = (why: string): Size => ({ R: null, why, L, total: inT, T });
  if (!inT) return no(T < SIZE_T[0] ? "Too cool to size from its colour" : "Too hot to size from its colour");
  if (rel > SIZE_REL) return no(`Distance known only within ${Math.round(rel * 100)}%`);
  if (r.distance_pc > SIZE_PC) return no("Too far: dust would skew it");
  if (r.unreliable_astrometry) return no("Gaia marks its astrometry unreliable");
  return { R: Math.sqrt(L) / (T / T_SUN) ** 2, why: "", L, total: true, T };
}

// ---------- the size a star is drawn at up close (#69) ----------
// The size above where there is one. Every other star gets the size its brightness and colour suggest, by the same
// relation, R = √L ÷ (T / 5,772 K)², with what the size above does without because it would not be a measurement:
//   dust       Gaia's own estimate for the star (its record's ag and ebpminrp), as star_types.py uses it: not when it
//              alone would put the star well below the main sequence
//   cool stars past 3,300 K the temperature and the bolometric correction for a colour come from COOL
// and it is kept within what stars of its kind can be. It is for drawing only: the card and the sheet say N/A.
export const DRAWN = {
  white: [0.008, 0.02],                                    // a white dwarf: the Earth is 0.0092
  least: 0.08,                                             // any other star: the smallest that burn hydrogen
  most: 1500, light: 1e6,                                  // the largest red supergiants (Levesque et al. 2005), and about the brightest stars
  colour: 0.82,                                            // no colour known (921 stars): the Sun's, as the pipeline gives them its temperature
} as const;
// BP-RP, temperature, BC_V, absolute V on the main sequence: Pecaut & Mamajek (2013, ApJS 208, 9), the table "A Modern Mean
// Dwarf Stellar Color and Effective Temperature Sequence", version on E. Mamajek's page, M2.5V to M8V
const COOL = [[2.39, 3470, -1.78], [2.5, 3430, -1.93], [2.78, 3270, -2.28], [2.94, 3210, -2.51], [3.16, 3110, -2.84], [3.35, 3060, -3.11],
  [3.71, 2930, -3.58], [4.16, 2810, -4.13], [4.5, 2740, -4.62], [4.86, 2570, -5.65]];
const LINE = [[-0.12, 0.5], [0.068, 1.35], [0.377, 2.57], [0.587, 3.37], [0.823, 4.8], [0.983, 5.78], [1.34, 6.98], [1.84, 8.8], [2.5, 11.15], [3.35, 14.15], [4.16, 16.32], [4.86, 18.6]];
function along(t: readonly number[][], x: number, k: number) {
  let i = 1; while (i < t.length - 1 && x > t[i][0]) i++;
  const [a, b] = [t[i - 1], t[i]];
  return a[k] + (b[k] - a[k]) * Math.min(1, Math.max(0, (x - a[0]) / (b[0] - a[0])));
}
export type Drawn = { R: number; T: number; known: boolean };   // solar radii; the temperature of its colour, not corrected
export function drawnSize(r: Rec, T_of: (ci: number) => number, rel: number): Drawn {
  const s = starSize(r, T_of, rel), coloured = Number.isFinite(r.colour_index);
  const T = Number.isFinite(s.T) ? s.T : T_of(DRAWN.colour);
  if (s.R !== null) return { R: s.R, T, known: true };
  let M = Number.isFinite(r.abs_mag_v) ? r.abs_mag_v as number : 5, c = coloured ? Math.max(-0.6, r.colour_index) : DRAWN.colour;   // bluer than -0.6 is a bad measurement
  const dim = Math.max(0, r.ag ?? 0) / 0.86, red = Math.max(0, r.ebpminrp ?? 0);
  if (coloured && !(M - dim > along(LINE, c - red, 1) + 1 && M <= along(LINE, c, 1) + 1)) { M -= dim; c -= red; }
  const t = T_of(c), cool = t < SIZE_T[0], hot = cool ? along(COOL, c, 1) : t, bc = cool ? along(COOL, c, 2) : bcV(t);
  const R = Math.sqrt(Math.min(DRAWN.light, 10 ** (-0.4 * (M - 4.83 + bc - BC_SUN)))) / (hot / T_SUN) ** 2;
  // the white dwarfs of star_types.py: far below the main sequence, and not red
  const [lo, hi] = coloured && M > 10 + 2.6 * c && c < 1.2 ? DRAWN.white : [DRAWN.least, DRAWN.most];
  return { R: Math.min(hi, Math.max(lo, R)), T, known: false };
}

// ---------- the sheet ----------
const W = 340;
export function createSheet(ctx: SheetCtx) {
  const { esc, num, sig, lyOf, swatch, T_of } = ctx;
  const tip = (t: string) => t ? ` data-tip="${esc(t)}"` : "";
  const sunCol = swatch({ colour_index: 0.82 });
  const xSun = (v: number) => v >= 100 ? sig(v, 2) : v >= 1 ? v.toFixed(1) : v >= 0.01 ? sig(v, 2) : sig(v, 1);
  const Kfmt = (T: number) => `${Math.round(T).toLocaleString("en")} K`;
  let gid = 0;

  // one chart kit: every strip is W wide, its track on y 12, its labels on y 33
  type Strip = {
    lo: number; hi: number; log?: boolean; value?: number; dot?: string;
    band?: [number, number]; band2?: [number, number]; grad?: [string, number][]; shade?: [number, number];
    refs?: { v: number; label: string; colour?: string }[]; ends: [string, string]; mid?: string; tipText?: string;
    // flip: the scale runs from hi on the left to lo on the right, for a measure whose number falls as the quantity
    // grows (a magnitude, a colour index), so every strip reads low on the left and high on the right (owner, 2026-12-20)
    flip?: boolean;
  };
  function strip(s: Strip) {
    const f = (v: number) => s.log ? Math.log10(v) : v;
    const X0 = (v: number) => 4 + (Math.min(f(s.hi), Math.max(f(s.lo), f(v))) - f(s.lo)) / (f(s.hi) - f(s.lo)) * (W - 8);
    const X = s.flip ? (v: number) => W - X0(v) : X0;
    const left = (a: number, b: number) => Math.min(X(a), X(b)), span = (a: number, b: number) => Math.abs(X(b) - X(a));
    const id = `shg${++gid}`;
    const stops = s.grad ? (s.flip ? s.grad.map(([c, at]) => [c, 100 - at] as [string, number]).reverse() : s.grad) : null;
    const grad = stops ? `<defs><linearGradient id="${id}">${stops.map(([c, at]) => `<stop offset="${at}%" stop-color="${c}"/>`).join("")}</linearGradient></defs>` : "";
    const track = s.grad ? `<rect x="4" y="9" width="${W - 8}" height="6" rx="3" fill="url(#${id})"/>` : `<rect x="4" y="11" width="${W - 8}" height="2" rx="1" fill="rgba(255,255,255,0.18)"/>`;
    const shade = s.shade ? `<rect x="${left(...s.shade)}" y="11" width="${span(...s.shade)}" height="2" fill="rgba(255,255,255,0.5)"/>` : "";
    const band = s.band ? `<rect x="${left(...s.band)}" y="6" width="${Math.max(2, span(...s.band))}" height="12" rx="3" fill="rgba(255,255,255,0.16)"/>` : "";
    const band2 = s.band2 ? `<rect x="${left(...s.band2)}" y="9" width="${Math.max(2, span(...s.band2))}" height="6" rx="2" fill="rgba(255,255,255,0.4)"/>` : "";
    const refs = (s.refs ?? []).map((r) => `<line x1="${X(r.v)}" y1="3" x2="${X(r.v)}" y2="21" stroke="${r.colour ?? "#8c8c8c"}" stroke-width="1.2"/>
      <text x="${X(r.v) + 3}" y="3" fill="#8c8c8c" font-size="9.5">${r.label}</text>`).join("");
    const mark = s.value === undefined ? "" : s.dot ? `<circle cx="${X(s.value)}" cy="12" r="4.5" fill="${s.dot}" stroke="#fff" stroke-width="1"/>`
      : `<rect x="${X(s.value) - 1.5}" y="5" width="3" height="14" rx="1" fill="#fff" stroke="#000" stroke-width="0.8"/>`;
    return `<svg class="viz" viewBox="0 -8 ${W} 44"${tip(s.tipText ?? "")}>${grad}${track}${shade}${band}${band2}${refs}${mark}
      <text x="4" y="33" fill="#8c8c8c" font-size="10">${s.ends[0]}</text>
      ${s.mid ? `<text x="${W / 2}" y="33" fill="#8c8c8c" font-size="10" text-anchor="middle">${s.mid}</text>` : ""}
      <text x="${W - 4}" y="33" fill="#8c8c8c" font-size="10" text-anchor="end">${s.ends[1]}</text></svg>`;
  }

  // what the sheet reads off a record
  function read(r: Rec) {
    const f = ctx.facts(r);
    const how: Record<string, string> = {};
    for (const [l, , h] of ctx.derived(r, f)) how[l] = h.replace(/<[^>]+>/g, "");
    const size = starSize(r, T_of, f.rel);
    const eye = r.v_mag < 6.5 ? "seen by eye" : r.v_mag < 9 ? "binoculars" : "telescope";
    const l = Math.atan2(r.y, r.x), b = Math.atan2(r.z, Math.hypot(r.x, r.y));
    const fromCentre = Math.hypot(r.x - ctx.R0, r.y, r.z);
    return { f, how, size, T: size.T, L: size.L, R: size.R, eye, l, b, fromCentre, col: swatch(r) };
  }
  type Read = ReturnType<typeof read>;

  // the distance and its range, drawn as on the card
  const distChart = (r: Rec, k: Read) => {
    const g = rangeOf(r);
    return g ? `<div${tip(k.how["Distance range"] ?? k.how["Distance range the atlas vouches for"] ?? "")}>${rangeSvg(g, lyOf, W, "viz")}</div>` : "";
  };
  const sizeStrip = (k: Read) => strip({ lo: 0.01, hi: 1000, log: true, value: k.R ?? undefined, dot: k.col, refs: [{ v: 1, label: "Sun", colour: sunCol }],
    ends: ["1/100", "1,000 × Sun"], tipText: k.how["Size"] });
  // ci: the star's colour index; none for the Sun itself, which then needs no mark of its own
  const tempStrip = (col: string, ci?: number, tipText?: string) => {
    // the colours the atlas draws stars in, coolest on the left: orange, white, then blue
    const stops: [string, number][] = []; for (let i = 0; i <= 16; i++) stops.push([swatch({ colour_index: -0.6 + (i / 16) * 5.6 }), (i / 16) * 100]);
    return strip({ lo: -0.6, hi: 5, flip: true, value: ci ?? 0.82, grad: stops, dot: col, refs: ci === undefined ? [] : [{ v: 0.82, label: "Sun", colour: "#fff" }],
      ends: [`${(Math.round(T_of(5) / 100) * 100).toLocaleString("en")} K, cooler`, `hotter, ${Math.round(T_of(-0.6) / 1000)},000 K`], tipText });
  };
  const seenStrip = (r: Rec, k: Read) => strip({ lo: -2, hi: 14, flip: true, value: r.v_mag, shade: [-2, 6.5], dot: k.col, refs: [{ v: 6.5, label: "eye limit" }],
    ends: ["V 14, fainter", "brighter, V −2"], tipText: k.how["Brightness seen from the Sun"] });
  const lumStrip = (k: Read) => strip({ lo: 1e-4, hi: 1e6, log: true, value: k.L, dot: k.col, refs: [{ v: 1, label: "Sun", colour: sunCol }],
    ends: ["1/10,000", "1,000,000 × Sun"], tipText: k.how[k.size.total ? "Light it gives out" : "Brightness at 10 pc"] });

  // 1.4 (#99): age and metallicity from Gaia DR4, on the scales the Sun's sheet uses, the Sun marked
  const ageStrip = (age: number, band: [number, number] | undefined, dot: string, tipText: string, sun = true) => strip({ lo: 0, hi: SUN.UNIVERSE_GYR, value: age, band, dot,
    refs: sun ? [{ v: SUN.AGE_MYR / 1000, label: "Sun", colour: sunCol }] : [], ends: ["0", `${SUN.UNIVERSE_GYR} billion years, the universe`], tipText });
  const mhStrip = (mh: number, dot: string, tipText: string, sun = true) => strip({ lo: -2.5, hi: 0.6, value: mh, dot,
    refs: sun ? [{ v: 0, label: "Sun", colour: sunCol }] : [], ends: ["\u22122.5 dex, poor in metals", "rich, +0.6"], tipText });
  const dex = (v: number) => `${v > 0 ? "+" : v < 0 ? "\u2212" : ""}${num(Math.abs(v), 2)}`;
  const gyr = (v: number) => num(v, v < 1 ? 2 : 1);
  const MH_FROM: Record<string, string> = {
    "GSP-Phot": "Gaia DR4, GSP-Phot: fitted to the star's BP/RP spectrum, with its parallax and brightness",
    "GSP-Spec": "Gaia DR4, GSP-Spec: fitted to the star's RVS spectrum",
    "RR Lyrae": "Gaia DR4: from the shape of the star's light curve, as an RR Lyrae variable",
  };
  function ageRow(r: Rec, k: Read) {
    if (!Number.isFinite(r.age)) return row("Age", "N/A", "", "Gaia DR4 gives no age for this star. FLAME dates stars brighter than G 19 between the main sequence and the top of the red giant branch, and leaves out those under half the Sun's mass, which change too slowly for their age to show.");
    const band: [number, number] | undefined = Number.isFinite(r.age_lo) && Number.isFinite(r.age_hi) ? [r.age_lo, r.age_hi] : undefined;
    const how = `From Gaia DR4's FLAME: stellar models (BaSTI) fitted to the star's temperature, luminosity and metallicity.${band ? ` The band is where its age lies with two chances in three: ${gyr(band[0])} to ${gyr(band[1])} billion years.` : ""}`;
    return row("Age", `${gyr(r.age)} billion years${band ? ` <i>${gyr(band[0])} to ${gyr(band[1])}</i>` : ""}`, ageStrip(r.age, band, k.col, how), how);
  }
  function mhRow(r: Rec, k: Read) {
    if (!Number.isFinite(r.mh)) return row("Metallicity", "N/A", "", "Gaia DR4 gives no metallicity for this star that the atlas uses. Hot stars have none here: their spectra say too little about it.");
    const how = `How much of the star is made of elements heavier than helium, against the Sun: [M/H] ${dex(r.mh)} dex, ${xSun(10 ** r.mh)} times the Sun's share. ${MH_FROM[r.mh_from] ?? "Gaia DR4"}. DR4 gives it no uncertainty in its main table.`;
    return row("Metallicity", `${dex(r.mh)} dex <i>${xSun(10 ** r.mh)} × Sun</i>`, mhStrip(r.mh, k.col, how), how);
  }
  function plxChart(r: Rec, k: Read) {
    const { f } = k;
    const pub = r.parallax ?? r.hip_plx ?? f.plx, perr = r.parallax_error ?? r.hip_e_plx ?? 0;
    const lo = Math.min(pub - perr, f.plx - f.allowed), hi = Math.max(pub + perr, f.plx + f.allowed);
    const pad = (hi - lo) * 0.12 || 0.1;
    const X = (v: number) => 4 + (v - (lo - pad)) / (hi - lo + 2 * pad) * (W - 8);
    return `<svg class="viz" viewBox="0 -8 ${W} 54">
      <rect x="4" y="5" width="${W - 8}" height="2" rx="1" fill="rgba(255,255,255,0.12)"/><rect x="4" y="19" width="${W - 8}" height="2" rx="1" fill="rgba(255,255,255,0.12)"/>
      <g${tip(`Published parallax ${num(pub, 4)} ± ${num(perr, 4)} mas, one standard deviation.`)}><rect x="${X(pub - perr)}" y="4" width="${X(pub + perr) - X(pub - perr)}" height="4" rx="2" fill="#8c8c8c"/>
      <circle cx="${X(pub)}" cy="6" r="3.5" fill="#8c8c8c"/><text x="4" y="-1" fill="#8c8c8c" font-size="9.5">published</text></g>
      <g${tip(`${k.how["Corrected parallax"] ?? k.how["Parallax used"] ?? ""} ${k.how["Allowed parallax error"] ?? ""}`)}><rect x="${X(f.plx - f.allowed)}" y="15" width="${X(f.plx + f.allowed) - X(f.plx - f.allowed)}" height="10" rx="3" fill="rgba(255,255,255,0.22)"/>
      <rect x="${X(f.plx) - 1}" y="12" width="2" height="16" fill="#fff"/></g>
      <text x="4" y="43" fill="#8c8c8c" font-size="10">${num(lo, 3)}</text>
      <text x="${W / 2}" y="43" fill="#8c8c8c" font-size="10" text-anchor="middle">used, with the allowed error</text>
      <text x="${W - 4}" y="43" fill="#8c8c8c" font-size="10" text-anchor="end">${num(hi, 3)} mas</text></svg>`;
  }
  function skyChart(k: Read) {
    const rx = W / 2 - 6, ry = rx / 2, cx = W / 2, cy = ry + 2, H = 2 * ry + 6;
    const lam = ((k.l + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    const ham = (lm: number, bb: number) => { const d = Math.sqrt(1 + Math.cos(bb) * Math.cos(lm / 2)); return [-Math.cos(bb) * Math.sin(lm / 2) / d, Math.sin(bb) / d]; };
    const [hx, hy] = ham(lam, k.b);
    const grid = [-Math.PI / 2, Math.PI / 2].map((m) => {
      const pts: string[] = []; for (let i = 0; i <= 24; i++) { const bb = -Math.PI / 2 + (i / 24) * Math.PI; const [a, c] = ham(m, bb); pts.push(`${cx + a * rx},${cy - c * ry}`); }
      return `<polyline points="${pts.join(" ")}" fill="none" stroke="rgba(255,255,255,0.1)"/>`;
    }).join("");
    return `<svg class="viz" viewBox="0 0 ${W} ${H + 14}"${tip(`In the sky, in galactic coordinates: longitude ${num((k.l * 180 / Math.PI + 360) % 360, 1)}°, latitude ${num(k.b * 180 / Math.PI, 1)}°. The line is the Milky Way's plane; the galaxy's centre is in the middle.`)}>
      <ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="rgba(255,255,255,0.025)" stroke="rgba(255,255,255,0.2)"/>${grid}
      <line x1="${cx - rx}" y1="${cy}" x2="${cx + rx}" y2="${cy}" stroke="rgba(255,255,255,0.3)" stroke-dasharray="2 3"/>
      <circle cx="${cx}" cy="${cy}" r="1.8" fill="#8c8c8c"/>
      <circle cx="${cx + hx * rx}" cy="${cy - hy * ry}" r="4.5" fill="${k.col}" stroke="#fff" stroke-width="1"/>
      <text x="4" y="${H + 12}" fill="#8c8c8c" font-size="10">the Milky Way's plane</text>
      <text x="${cx}" y="${H + 12}" fill="#8c8c8c" font-size="10" text-anchor="middle">centre</text>
      <text x="${W - 4}" y="${H + 12}" fill="#8c8c8c" font-size="10" text-anchor="end">l ${num((k.l * 180 / Math.PI + 360) % 360, 0)}°, b ${num(k.b * 180 / Math.PI, 0)}°</text></svg>`;
  }
  // sun: the Sun's own sheet, which shows the whole galaxy and the Sun in it
  function galaxyChart(r: Rec, col: string, fromCentre: number, sun = false) {
    const H = W / 2, d = Math.hypot(r.x, r.y), local = !sun && d < 1500;
    const ext = local ? Math.max(50, d * 1.6) : 16000;      // half the height, pc
    const cx0 = local ? 0 : ctx.R0, s = (H / 2 - 4) / ext;
    const P = (x: number, y: number) => [W / 2 - y * s, H / 2 + 2 - (x - cx0) * s];  // toward the centre is up
    const [ux, uy] = P(0, 0), [gx, gy] = P(ctx.R0, 0), [sx, sy] = P(r.x, r.y);
    return `<svg class="viz" viewBox="0 0 ${W} ${H + 14}"${tip(local
      ? `Seen from above the galaxy, the Sun in the middle and the galaxy's centre straight up.`
      : `Seen from above the galaxy, its centre in the middle. The ${sun ? "Sun" : "star"} is ${lyOf(fromCentre)} light-years from the centre.`)}>
      <rect x="0.5" y="2.5" width="${W - 1}" height="${H - 1}" rx="8" fill="rgba(255,255,255,0.025)" stroke="rgba(255,255,255,0.12)"/>
      ${local ? `<line x1="${ux}" y1="${uy}" x2="${ux}" y2="8" stroke="rgba(255,255,255,0.3)" stroke-dasharray="2 3"/><text x="${ux + 5}" y="14" fill="#8c8c8c" font-size="9.5">to the centre</text>`
              : `<circle cx="${gx}" cy="${gy}" r="${15000 * s}" fill="none" stroke="rgba(255,255,255,0.14)"/><circle cx="${gx}" cy="${gy}" r="2" fill="#8c8c8c"/>`}
      ${sun ? "" : `<circle cx="${ux}" cy="${uy}" r="3" fill="none" stroke="${sunCol}" stroke-width="1.2"/>`}
      <circle cx="${sx}" cy="${sy}" r="4.5" fill="${col}" stroke="#fff" stroke-width="1"/>
      <text x="4" y="${H + 12}" fill="#8c8c8c" font-size="10">${local ? "the Sun in the middle" : "the centre in the middle"}</text>
      <text x="${W - 4}" y="${H + 12}" fill="#8c8c8c" font-size="10" text-anchor="end">${lyOf(ext * 2)} ly top to bottom</text></svg>`;
  }

  // ---------- the top: the star next to the Sun ----------
  // A star with a real picture (#88) shows one of two things in the area at the top, never both: the star drawn
  // beside the Sun, as every other star's sheet has it, or the picture alone, with its credit, the publisher's own
  // wording, linking to the picture's page. Two words above the area switch between them (the owner, 2026-12-22: the
  // picture beside the drawing was cramped). The area keeps one height, so nothing under it moves.
  const OPENS_ON: "picture" | "size" = "picture";   // which of the two a sheet opens on: the one line to change
  let top: { of: string; on: "picture" | "size" } = { of: "", on: OPENS_ON };   // kept while one star's sheet is redrawn
  // a film plays silently in a loop; with reduced motion asked for, its last frame stands still
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  // The Sun has several pictures, one in each kind of light. They share the one place: a line under it names the
  // light, and the arrows either side of it, or a tap on the picture, step to the next. The one that shows is kept
  // while the sheet is redrawn.
  let stepped: Picture | null = null, view = 0;
  const arrow = (d: string) => `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;
  function twoStates(drawing: string, p: Picture) {
    if (top.of !== p.page) top = { of: p.page, on: OPENS_ON };
    const v = p.views?.[view % p.views.length];
    if (v) stepped = p;
    // the picture is fetched, and the film started, when it first shows
    const media = p.film && !still()
      ? `<video src="${p.film}" poster="${p.still}" aria-label="${esc(p.alt)}" ${top.on === "picture" ? "autoplay" : `preload="none"`} loop muted playsinline disablepictureinpicture></video>`
      : `<img src="${v ? v.still : p.still}" alt="${esc(v ? `${p.alt}. ${v.light}` : p.alt)}" decoding="async" loading="lazy">`;
    const word = (id: "size" | "picture", text: string) => `<button data-top="${id}" aria-pressed="${top.on === id}">${text}</button>`;
    return `<div class="sh-switch">${word("size", "Size")}${word("picture", "Picture")}</div>
      <div class="sh-area" data-top="${top.on}">
        <div class="sh-size">${drawing}</div>
        <div class="sh-pict">
          <div class="sh-frame">${v ? `<button class="prev" title="Previous picture">${arrow("M10 3 5 8l5 5")}</button>` : ""}<div class="sh-pic${v ? " steps" : ""}">${media}</div>${v ? `<button class="next" title="Next picture">${arrow("M6 3l5 5-5 5")}</button>` : ""}</div>
          ${v ? `<div class="sh-light" aria-live="polite">${esc(v.light)}</div>` : ""}
          <div class="sh-credit"><a href="${p.page}" target="_blank" rel="noopener">${esc(p.credit)}</a></div>
        </div>
      </div>`;
  }
  // after the sheet's markup is in the page: the two words switch the area, and the Sun's arrows, its picture and the
  // arrow keys step through its pictures
  function wire(root: HTMLElement) {
    const area = root.querySelector<HTMLElement>(".sh-area");
    if (!area) return;
    const words = [...root.querySelectorAll<HTMLButtonElement>(".sh-switch button")], film = area.querySelector("video");
    for (const t of words) t.addEventListener("click", () => {
      top.on = t.dataset.top as typeof OPENS_ON;
      area.dataset.top = top.on;
      for (const o of words) o.setAttribute("aria-pressed", String(o === t));
      if (film) { if (top.on === "picture") film.play().catch(() => {}); else film.pause(); }
    });
    const img = area.querySelector<HTMLImageElement>(".sh-pic.steps img"), label = area.querySelector(".sh-light");
    const p = stepped, views = p?.views;
    if (!img || !label || !p || !views) return;
    const load = (i: number) => { const im = new Image(); im.src = views[(i + views.length) % views.length].still; return im; };
    const go = (d: number) => {
      view = (view + d + views.length) % views.length;
      const v = views[view];
      // the picture and its line change together, once the next picture has arrived: the place is never empty
      load(view).decode().catch(() => {}).then(() => {
        if (views[view] !== v) return;
        img.src = v.still; img.alt = `${p.alt}. ${v.light}`; label.textContent = v.light;
        load(view + d);   // the one after it, ready for the next step
      });
    };
    area.querySelector(".prev")!.addEventListener("click", () => go(-1));
    area.querySelector(".next")!.addEventListener("click", () => go(1));
    img.parentElement!.addEventListener("click", () => go(1));
    area.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault(); go(e.key === "ArrowLeft" ? -1 : 1);
    });
    img.addEventListener("load", () => load(view + 1), { once: true });
  }
  function nextToSun(k: Read, pic: Picture | null) {
    // the two discs to scale, the bigger one D across; no star disc when its size is not known
    const D = 120, xSunDisc = W * 0.3, xStar = W * 0.7;
    const R = k.R, big = Math.max(1, R ?? 1);
    const dsun = Math.max(1.5, D / big), ds = R === null ? 0 : Math.max(1.5, D * (R / big));
    const star = R === null
      ? `<circle cx="${xStar}" cy="${D / 2 + 2}" r="${D / 4}" fill="none" stroke="rgba(255,255,255,0.25)" stroke-dasharray="3 4"/>
         <text x="${xStar}" y="${D / 2 + 6}" fill="#8c8c8c" font-size="11" text-anchor="middle">size N/A</text>`
      : `<circle cx="${xStar}" cy="${D / 2 + 2}" r="${ds / 2}" fill="${k.col}"/>`;
    const svg = `<svg class="viz" viewBox="0 0 ${W} ${D + 26}"${tip(R === null ? `${k.size.why}.` : `To scale: ${xSun(R)} times the Sun's radius.${k.size.pub ? ` ${k.size.pub.note}.` : ""}`)}>
      <circle cx="${xSunDisc}" cy="${D / 2 + 2}" r="${dsun / 2}" fill="${sunCol}"/>${star}
      <text x="${xSunDisc}" y="${D + 20}" fill="#8c8c8c" font-size="11" text-anchor="middle">Sun</text>
      <text x="${xStar}" y="${D + 20}" fill="#d0d0d0" font-size="11" text-anchor="middle">${esc(k.f.title)}</text></svg>`;
    const discs = pic ? twoStates(svg, pic) : svg;
    // one shared axis, × Sun, for size, temperature and light
    const lo = -4, hi = 6, X = (v: number) => 92 + (Math.min(hi, Math.max(lo, Math.log10(v))) - lo) / (hi - lo) * (W - 170);
    const rows: [string, number | null, string][] = [
      ["Size", R, R === null ? "N/A" : `${xSun(R)}×`],
      ["Temperature", Number.isFinite(k.size.T) ? k.size.T / 5772 : null, Number.isFinite(k.size.T) ? `${xSun(k.T / 5772)}×` : "N/A"],
      ["Light", k.L, `${xSun(k.L)}×`]];
    const n = rows.length;
    const ticks = [-4, -2, 0, 2, 4, 6].map((e) => `<line x1="${X(10 ** e)}" y1="4" x2="${X(10 ** e)}" y2="${n * 22 + 2}" stroke="rgba(255,255,255,${e === 0 ? 0 : 0.07})"/>
      <text x="${X(10 ** e)}" y="${n * 22 + 16}" fill="#8c8c8c" font-size="9.5" text-anchor="middle">${({ [-4]: "1/10k", [-2]: "1/100", 0: "Sun", 2: "100", 4: "10k", 6: "1M" } as Record<number, string>)[e]}</text>`).join("");
    const axis = `<svg class="viz" viewBox="0 0 ${W} ${n * 22 + 20}">${ticks}
      <line x1="${X(1)}" y1="2" x2="${X(1)}" y2="${n * 22 + 4}" stroke="${sunCol}" stroke-width="1.2"/>
      ${rows.map(([l, v, t], i) => `<g><text x="0" y="${i * 22 + 16}" fill="#d0d0d0" font-size="11">${l}</text>
        ${v === null ? "" : `<line x1="${X(1)}" y1="${i * 22 + 12}" x2="${X(v)}" y2="${i * 22 + 12}" stroke="rgba(255,255,255,0.45)" stroke-width="2"/>
        <circle cx="${X(v)}" cy="${i * 22 + 12}" r="4.5" fill="${k.col}" stroke="#fff" stroke-width="1"/>`}
        <text x="${W}" y="${i * 22 + 16}" fill="${v === null ? "#8c8c8c" : "#fff"}" font-size="11" text-anchor="end">${t}</text></g>`).join("")}</svg>`;
    return `<section class="sh-sun">${discs}${axis}</section>`;
  }

  // 1.2 (#61): the star's planets, from the NASA Exoplanet Archive. Sizes and masses only where measured; a mass from
  // the star's wobble alone is a minimum (≥). Big ones in Jupiters, small ones in Earths.
  function planets(r: Rec) {
    const ps = planetsOf(r.row); if (!ps?.length) return "";
    const RJ = 11.209, MJ = 317.83;
    const orbit = (d: number | null) => d === null ? "N/A" : d >= 730 ? `${num(d / 365.25, 1)} years` : `${num(d, d < 10 ? 2 : d < 100 ? 1 : 0)} days`;
    const size = (re: number | null) => re === null ? "N/A" : re >= 6 ? `${num(re / RJ, 2)} Jupiter` : `${num(re, 2)} Earth`;
    const mass = (me: number | null, k: string | null) => me === null ? "N/A" : (k === "min" ? "≥ " : "") + (me >= 60 ? `${num(me / MJ, 2)} Jupiter` : `${num(me, me < 10 ? 2 : 1)} Earth`);
    return `<h3>Planets</h3><table class="sh-pub sh-pl"><tr class="hd"><td>Planet</td><td class="n">Orbit</td><td class="n">Size</td><td class="n">Mass</td><td class="n">Found</td></tr>
      ${ps.map(([n, P, re, me, k, yr, how]) => `<tr><td${tip(how)}>${esc(n)}</td><td class="n">${orbit(P)}</td><td class="n">${size(re)}</td><td class="n">${mass(me, k)}</td><td class="n">${yr ?? ""}</td></tr>`).join("")}</table>`;
  }

  const row = (label: string, value: string, chart: string, t = "") => `<section class="sh-row"><div class="sh-v"${tip(t)}><span>${label}</span><b>${value}</b></div>${chart}</section>`;
  // the head: the name, and at its right the small card's fly-to button (#84)
  const head = (col: string, title: string, sub: string) => `<button class="x" title="Close (Esc)">×</button>
      <div class="sh-head"><span class="dot" style="background:${col}"></span><div><h2>${esc(title)}</h2>${sub}</div>${ctx.fly}</div>`;

  function html(r: Rec) {
    const k = read(r), { f } = k;
    const pub = ctx.published(r);
    return `${head(k.col, f.title, f.others.length || isWhiteDwarf(r.row) ? `<div class="sh-sub">${[...(isWhiteDwarf(r.row) ? ["White dwarf"] : []), ...f.others].map(esc).join(", ")}</div>` : "")}
      ${nextToSun(k, pictureOf(r))}
      ${row("Distance", `${lyOf(f.d)} ly <i>${sig(f.d, 4)} pc</i>`, distChart(r, k), k.how["Distance"])}
      ${row("Size", k.R === null ? "N/A" : `${xSun(k.R)} × Sun`, k.R === null ? ""
        : sizeStrip(k) + (k.size.pub ? `<div class="sh-na"${tip(k.size.pub.ref)}>${esc(k.size.pub.note)}</div>` : ""), k.R === null ? `${k.size.why}.` : k.how["Size"])}
      ${row("Temperature", Number.isFinite(k.size.T) ? Kfmt(k.T) : "N/A", Number.isFinite(k.size.T) ? tempStrip(k.col, r.colour_index ?? 0.82, k.how["Temperature"]) : "")}
      ${row("Brightness seen from here", `V ${num(r.v_mag, 2)} <i>${k.eye}</i>`, seenStrip(r, k))}
      ${row(k.size.total ? "Light it gives out" : "Light it gives out, visible", `${xSun(k.L)} × Sun`, lumStrip(k))}
      ${ageRow(r, k)}
      ${mhRow(r, k)}
      ${row("Parallax", `${num(f.plx, 3)} mas <i>± ${num(f.allowed, 3)}</i>`, plxChart(r, k))}
      ${row("In the sky", `l ${num((k.l * 180 / Math.PI + 360) % 360, 1)}°, b ${num(k.b * 180 / Math.PI, 1)}°`, skyChart(k))}
      ${row("In the galaxy", `${lyOf(k.fromCentre)} ly from the centre`, galaxyChart(r, k.col, k.fromCentre))}
      ${planets(r)}
      <h3>Raw data</h3><div class="sh-rows">${ctx.derived(r, f).map(([l, v, h]) => `<div class="sh-v"${tip(h.replace(/<[^>]+>/g, ""))}><span>${l}</span><b>${v}</b></div>`).join("")}</div>
      ${pub.length ? `<h3>Published values</h3><table class="sh-pub">${pub.map(([l, v, e, u]) => `<tr><td>${l}</td><td class="n">${v}</td><td class="n e">${e ? "± " + e : ""}</td><td class="u">${u}</td></tr>`).join("")}</table>` : ""}
      <h3>Source</h3><table class="sh-src">${ctx.provenance(r, f).map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join("")}</table>
      <div class="sh-links">${f.links.map(([t, u]) => `<a href="${u}" target="_blank" rel="noopener">${esc(t)} ↗</a>`).join("")}</div>`;
  }

  // What the Sun is made of, by mass: one bar, each part as wide as its share. Grey, not coloured: no part of it is
  // drawn as it looks.
  function mixChart(parts: [string, number][], tipText: string) {
    const shades = ["rgba(255,255,255,0.6)", "rgba(255,255,255,0.3)", "#fff"];
    let x = 4;
    const bars = parts.map(([, f], i) => { const w = f * (W - 8), r = `<rect x="${x}" y="9" width="${Math.max(1.5, w)}" height="6" fill="${shades[i]}"/>`; x += w; return r; }).join("");
    const pc = (f: number) => `${num(f * 100, 1)}%`;
    return `<svg class="viz" viewBox="0 -8 ${W} 44"${tip(tipText)}><clipPath id="shg${++gid}"><rect x="4" y="9" width="${W - 8}" height="6" rx="3"/></clipPath>
      <g clip-path="url(#shg${gid})">${bars}</g>
      <text x="4" y="33" fill="#8c8c8c" font-size="10">${parts[0][0]} ${pc(parts[0][1])}</text>
      <text x="${W - 4}" y="33" fill="#8c8c8c" font-size="10" text-anchor="end">${parts[1][0]} ${pc(parts[1][1])}, ${parts[2][0]} ${pc(parts[2][1])}</text></svg>`;
  }

  // The Sun's sheet (#88, #118): its picture or its drawn disc, then the rows every star sheet has where they apply to
  // the Sun, each drawn on the same kind of scale, then what is known only for the Sun, the published values and their
  // sources. No catalogue places the Sun, so there is no parallax or "how sure". zSun: its height over the plane, pc.
  function sunHtml(zSun: number) {
    const fromCentre = Math.hypot(ctx.R0, zSun), lyz = zSun * 3.2615637771674333;
    // the Sun's disc as wide as it is drawn beside a star no bigger than itself
    const disc = `<svg class="viz" viewBox="0 0 ${W} 124"><circle cx="${W / 2}" cy="62" r="60" fill="${sunCol}"/></svg>`;
    const earth = earthAu(), mins = sunLightMinutes(), M = sunMass(), v = sunSpeed(ctx.R0);
    const orbitMyr = 2 * Math.PI * ctx.R0 * 3.0856775814913673e13 / v / 3.15576e13;   // pc in km, Myr in s
    const rot = (deg: number) => { const s = Math.sin(deg * Math.PI / 180) ** 2; return 360 / (SUN.ROT[0] + SUN.ROT[1] * s + SUN.ROT[2] * s * s); };
    const ten = (x: number) => { const e = Math.floor(Math.log10(x)); return `${(x / 10 ** e).toFixed(3)} × 10${String(e).replace(/\d/g, (d) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[+d])}`; };
    const g = SUN.GM / (SUN.R_KM * 1e3) ** 2, rho = M / (4 / 3 * Math.PI * (SUN.R_KM * 1e3) ** 3);
    const [U, V, Wz] = SUN.UVW;
    const pub: [string, string, string, string][] = [
      ["Radius, nominal", SUN.R_KM.toLocaleString("en"), "", "km"],
      ["Temperature, nominal", SUN.T.toLocaleString("en"), "", "K"],
      ["Light, nominal", ten(SUN.L_W), "", "W"],
      ["GM, nominal", ten(SUN.GM), "", "m³/s²"],
      ["Mass, GM ÷ G", ten(M), "", "kg"],
      ["Light reaching Earth", SUN.S.toLocaleString("en"), "", "W/m²"],
      ["Seen from Earth", `V ${num(SUN.V, 2)}`, "", ""],
      ["At 10 pc", `V ${num(SUN.MV, 2)}`, "", ""],
      ["At 10 pc, all light", num(SUN.MBOL, 2), "", "bolometric"],
      ["Spectral type", SUN.TYPE, "", ""],
      ["Pull at the surface", num(g, 0), "", "m/s²"],
      ["Mean density", (Math.round(rho / 10) * 10).toLocaleString("en"), "", "kg/m³"],
      ["Age", num(SUN.AGE_MYR, 2), num(SUN.AGE_ERR, 2), "million years"],
      ["Hydrogen, by mass", num(SUN.X, 4), num(SUN.XYZ_ERR[0], 4), ""],
      ["Helium, by mass", num(SUN.Y, 4), num(SUN.XYZ_ERR[1], 4), ""],
      ["Heavier elements, by mass", num(SUN.Z, 4), num(SUN.XYZ_ERR[2], 4), ""],
      ["Turn, at 16° latitude", num(SUN.ROT_16, 2), "", "days"],
      ["Sunspot cycle", `about ${SUN.CYCLE_YR}`, "", "years"],
      ["Distance from Earth, 1 AU", (SUN.AU_M / 1000).toLocaleString("en", { maximumFractionDigits: 1 }), "", "km"],
      ["To the galaxy's centre", ctx.R0.toLocaleString("en"), String(SUN.R0_ERR), "pc"],
      ["Height above the plane", num(zSun, 1), num(SUN.Z_ERR, 1), "pc"],
      ["Sagittarius A* in our sky", num(SUN.MU_SGR, 3), num(SUN.MU_ERR, 3), "mas/yr"],
      ["Against its neighbours", `${U}, ${V}, ${Wz}`, "", "km/s, U V W"],
    ];
    const src: [string, string][] = [
      ["Nominal values", "IAU 2015 Resolution B3 (Prša et al. 2016, AJ 152, 41): radius, temperature, light, GM, light reaching Earth"],
      ["Bolometric", "IAU 2015 Resolution B2"],
      ["Fact sheet", "NASA Sun Fact Sheet (D. R. Williams, NSSDCA): brightness, spectral type, turn"],
      ["Mass", "GM ÷ G, G from CODATA 2018"],
      ["Light at Earth", "Kopp and Lean 2011, Geophysical Research Letters 38, L01706"],
      ["Age", "Connelly et al. 2012, Science 338, 651"],
      ["Made of", "Asplund, Amarsi and Grevesse 2021, A&amp;A 653, A141"],
      ["Sunspot cycle", "Hathaway 2015, Living Reviews in Solar Physics 12, 4"],
      ["AU", "IAU 2012 Resolution B2"],
      ["Earth today", "JPL, Approximate Positions of the Planets (E. M. Standish)"],
      ["Centre", "GRAVITY Collaboration 2018, A&amp;A 615, L15"],
      ["Height", "Bennett and Bovy 2019, MNRAS 482, 1417"],
      ["Speed", "Reid and Brunthaler 2020, ApJ 892, 39"],
      ["Motion", "Schönrich, Binney and Dehnen 2010, MNRAS 403, 1829"],
      ["Thin disc", "Bland-Hawthorn and Gerhard 2016, ARA&amp;A 54, 529"],
      ["Full Moon", "NASA Moon Fact Sheet (D. R. Williams, NSSDCA)"],
      ["Universe", "Planck Collaboration 2020, A&amp;A 641, A6"],
    ];
    const links: [string, string][] = [["NASA Sun Fact Sheet", "https://nssdc.gsfc.nasa.gov/planetary/factsheet/sunfact.html"],
      ["IAU 2015 Resolution B3 (arXiv)", "https://arxiv.org/abs/1605.09788"]];
    return `${head(sunCol, "Sun", "")}
      <section class="sh-sun">${twoStates(disc, pictureOf({ sun: true })!)}</section>
      ${row("Distance from Earth", `1 AU <i>${num(mins, 1)} light-minutes</i>`,
        strip({ lo: 0.98, hi: 1.02, value: earth.now, band: [earth.near, earth.far], refs: [{ v: 1, label: "1 AU" }], ends: ["0.98 AU", "1.02 AU"],
          tipText: `The mark is Earth today, ${num(earth.now, 3)} AU from the Sun. The band is its year: ${num(earth.near, 3)} AU in early January, ${num(earth.far, 3)} AU in early July. From JPL's orbital elements for Earth, as the atlas places the planets.` }),
        `The astronomical unit, 149,597,870,700 m exactly (IAU 2012 Resolution B2). Light crosses it in ${Math.round(SUN.AU_M / SUN.C)} seconds.`)}
      ${row("Size", `${SUN.R_KM.toLocaleString("en")} km <i>${Math.round(SUN.R_KM / SUN.RE_KM)} × Earth</i>`,
        strip({ lo: 0.01, hi: 1000, log: true, value: 1, dot: sunCol, ends: ["1/100", "1,000 × Sun"],
          tipText: `Where the Sun sits among stars: white dwarfs are about a hundredth of it, the largest red supergiants over a thousand times.` }),
        `Radius, the nominal value of IAU 2015 Resolution B3. Earth's equator is 6,378.1 km from its centre (the same resolution).`)}
      ${row("Temperature", `${Kfmt(T_SUN)} <i>${SUN.TYPE}</i>`, tempStrip(sunCol),
        `At the surface: the nominal effective temperature of IAU 2015 Resolution B3. Spectral type G2 V, a main-sequence star, burning hydrogen in its core (NASA Sun Fact Sheet).`)}
      ${row("Brightness seen from Earth", `V ${num(SUN.V, 2)}`,
        strip({ lo: -28, hi: 7, flip: true, value: SUN.V, shade: [-28, 6.5], dot: sunCol,
          refs: [{ v: 6.5, label: "eye limit" }, { v: -1.44, label: "Sirius" }, { v: -12.74, label: "full Moon" }], ends: ["V 7, fainter", "brighter, V −28"],
          tipText: `Sirius, the brightest star at night, is V −1.44 (Hipparcos, as its own sheet gives it); the full Moon V −12.74 (NASA Moon Fact Sheet).` }),
        `V magnitude seen from Earth, NASA Sun Fact Sheet. Set 10 pc away the Sun would be V ${num(SUN.MV, 2)}, the brightness every star's light is measured against in the atlas.`)}
      ${row("Light it gives out", `${ten(SUN.L_W)} W`,
        strip({ lo: 1e-4, hi: 1e6, log: true, value: 1, dot: sunCol, ends: ["1/10,000", "1,000,000 × Sun"],
          tipText: `Where the Sun sits among stars: red dwarfs give out a ten-thousandth of its light, the brightest stars a million times.` }),
        `In all wavelengths, the nominal luminosity of IAU 2015 Resolution B3: absolute bolometric magnitude ${num(SUN.MBOL, 2)} (IAU 2015 Resolution B2). At Earth that is ${SUN.S.toLocaleString("en")} W on each square metre facing the Sun (IAU 2015 B3; measured 1,360.8 ± 0.5 by Kopp and Lean 2011).`)}
      ${row("Mass", `${ten(M)} kg <i>${(Math.round(SUN.GM / SUN.GME / 1000) * 1000).toLocaleString("en")} × Earth</i>`,
        strip({ lo: 0.08, hi: 100, log: true, value: 1, dot: sunCol, ends: ["0.08", "100 × Sun"],
          tipText: `Where the Sun sits among stars: from about 0.08 Suns, the least that burns hydrogen, to over a hundred.` }),
        `GM, the nominal mass parameter of IAU 2015 Resolution B3, ${ten(SUN.GM)} m³/s², divided by G (CODATA 2018).`)}
      ${row("Age", `${num(SUN.AGE_MYR / 1000, 2)} billion years`,
        ageStrip(SUN.AGE_MYR / 1000, undefined, sunCol, `The universe is 13.8 billion years old (Planck Collaboration 2020).`, false),
        `The oldest solids in meteorites, the first to form round the young Sun, dated by their lead: 4,567.30 ± 0.16 million years (Connelly et al. 2012). The only star whose age is known from rock.`)}
      ${row("Turns once in", `${num(SUN.ROT_16, 1)} days <i>at 16° latitude</i>`,
        strip({ lo: 22, hi: 36, value: SUN.ROT_16, band: [rot(0), rot(90)], refs: [{ v: rot(0), label: "equator" }, { v: rot(90), label: "poles" }], ends: ["22 days", "36 days"],
          tipText: `The Sun is not solid: its equator turns once in ${num(rot(0), 1)} days, its poles in ${num(rot(90), 1)}. The mark is the period at 16°, where sunspots are most often seen.` }),
        `Against the stars, from (14.37 − 2.33 sin² latitude − 1.56 sin⁴ latitude) degrees a day (NASA Sun Fact Sheet).`)}
      ${row("Made of", `${Math.round(SUN.X * 100)}% hydrogen, ${Math.round(SUN.Y * 100)}% helium`,
        mixChart([["hydrogen", SUN.X], ["helium", SUN.Y], ["heavier", SUN.Z]],
          `By mass, at the surface today: hydrogen ${SUN.X}, helium ${SUN.Y}, everything heavier ${SUN.Z} (Asplund, Amarsi and Grevesse 2021).`),
        `Every other star's metallicity is measured against the Sun's: by definition the Sun's [Fe/H] is 0.`)}
      ${row("Metallicity", `0 dex <i>the reference</i>`, mhStrip(0, sunCol, `Every star's metallicity on its sheet is measured against the Sun's: [M/H] 0 is the Sun's share of elements heavier than helium, ${num(SUN.Z * 100, 2)}% of its mass.`, false),
        `By definition the Sun's [M/H] is 0: every other star's is measured against it.`)}
      ${row("Sunspot cycle", `about ${SUN.CYCLE_YR} years`, "",
        `Sunspots and flares come and go over about ${SUN.CYCLE_YR} years (Hathaway 2015).`)}
      ${row("In the galaxy", `${lyOf(fromCentre)} ly from the centre`, galaxyChart({ x: 0, y: 0 }, sunCol, fromCentre, true),
        `${ctx.R0.toLocaleString("en")} ± ${SUN.R0_ERR} pc to Sagittarius A*, from the stars that orbit it (GRAVITY Collaboration 2018).`)}
      ${row("Above the galaxy's plane", `${Math.round(lyz)} ly <i>${num(zSun, 1)} pc</i>`,
        strip({ lo: -3000, hi: 3000, value: lyz, band: [-SUN.THIN_PC * 3.2615637771674333, SUN.THIN_PC * 3.2615637771674333], dot: sunCol,
          refs: [{ v: 0, label: "the plane" }], ends: ["3,000 ly below", "3,000 ly above"],
          tipText: `The band is the thin disc, where most of the disc's stars are: their number falls by e every ${Math.round(SUN.THIN_PC * 3.2615637771674333 / 10) * 10} light-years (${SUN.THIN_PC} pc) from the plane (Bland-Hawthorn and Gerhard 2016).` }),
        `${num(zSun, 1)} ± ${num(SUN.Z_ERR, 1)} pc north of the plane, from the stars' density either side of it in Gaia DR2 (Bennett and Bovy 2019).`)}
      ${row("Round the galaxy", `${Math.round(v)} km/s <i>once in ${Math.round(orbitMyr / 10) * 10} million years</i>`, "",
        `From Sagittarius A*'s motion across our sky, ${SUN.MU_SGR} ± ${SUN.MU_ERR} mas a year (Reid and Brunthaler 2020), which is our own motion round it, times the distance to it. Of that, ${V} km/s is the Sun running ahead of its neighbours; it also moves ${U} km/s toward the centre and ${Wz} km/s north, out of the plane (Schönrich, Binney and Dehnen 2010).`)}
      <h3>Published values</h3><table class="sh-pub">${pub.map(([l, val, e, u]) => `<tr><td>${l}</td><td class="n">${val}</td><td class="n e">${e ? "± " + e : ""}</td><td class="u">${u}</td></tr>`).join("")}</table>
      <h3>Source</h3><table class="sh-src">${src.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join("")}</table>
      <div class="sh-links">${links.map(([t, u]) => `<a href="${u}" target="_blank" rel="noopener">${esc(t)} ↗</a>`).join("")}</div>`;
  }
  return { html, sunHtml, wire };
}
