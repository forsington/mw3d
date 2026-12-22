// The star sheet (1.1): one long scrolling pane. On top the star next to the Sun, the two discs to scale and size,
// temperature and light on one "× Sun" scale; under it one column of values, each with a chart of the same width and
// baseline; then the published values, the source and the links. No tabs. Phones get the same pane, full screen.
// Black and white, except what is drawn in space (the star, the Sun), the temperature bar (star colour) and how
// sure the distance is (green, sure, to red, unsure: the same stops as the legend, the About chart and the shader).
// 1.3: the small card's fly-to button sits in the head (#84); a star with a real picture shows either the drawn
// star or the picture, at a switch, and the Sun has a sheet of its own, with its pictures (#88, pictures.ts).

import { isWhiteDwarf, planetsOf } from "./objects";
import { pictureOf, type Picture } from "./pictures";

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

// how sure the distance is: 0.1% → 10% → 300% on a log scale, 10% at 57%
export const SURE_STOPS: [string, number][] = [["#3fcf6f", 0], ["#e3d94a", 57], ["#ff4a3a", 100]];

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
  const pctStr = (r: number) => r < 0.01 ? `${sig(r * 100, 1)}%` : ctx.pctStr(r);
  // light-years with enough digits to tell the ends of a tight range apart
  const lyFine = (pc: number, rel: number) => rel >= 0.002 ? lyOf(pc) : (pc * 3.2615637771674333).toLocaleString("en", { maximumSignificantDigits: Math.min(10, Math.ceil(-Math.log10(rel)) + 3) });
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

  // the distance range itself is neutral: it shows distance, not error
  const distStrip = (r: Rec, k: Read) => {
    const { f } = k;
    const far = Number.isFinite(f.far) ? f.far : f.d * 4;
    const lo = f.near - (far - f.near) * 0.04, hi = far + (far - f.near) * 0.04;
    return strip({ lo, hi, value: f.d, band: [f.near, far], band2: r.distance_near_pc ? [r.distance_near_pc, r.distance_far_pc ?? hi] : undefined,
      ends: [lyFine(f.near, f.rel), Number.isFinite(f.far) ? `${lyFine(f.far, f.rel)} ly` : "no far limit"], mid: `${lyFine(f.d, f.rel)} ly`,
      tipText: `${k.how["Distance range the atlas vouches for"] ?? ""} ${k.how["Range from the stated error alone"] ? "The brighter band: " + k.how["Range from the stated error alone"] : ""}` });
  };
  // how sure: green, sure, to red, unsure, 0.1% to 300% (log), the slider's default at 10%
  const certStrip = (k: Read) => strip({ lo: 0.001, hi: 3.16, log: true, value: Math.max(0.001, k.f.rel), grad: SURE_STOPS, refs: [{ v: 0.1, label: "10%, the default" }],
    ends: ["0.1%", "300%"], tipText: k.how["How sure"] });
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
      ${row("Distance", `${lyOf(f.d)} ly <i>${sig(f.d, 4)} pc</i>`, distStrip(r, k), k.how["Distance"])}
      ${row("How sure", `within ${pctStr(f.rel)}`, certStrip(k))}
      ${row("Size", k.R === null ? "N/A" : `${xSun(k.R)} × Sun`, k.R === null ? ""
        : sizeStrip(k) + (k.size.pub ? `<div class="sh-na"${tip(k.size.pub.ref)}>${esc(k.size.pub.note)}</div>` : ""), k.R === null ? `${k.size.why}.` : k.how["Size"])}
      ${row("Temperature", Number.isFinite(k.size.T) ? Kfmt(k.T) : "N/A", Number.isFinite(k.size.T) ? tempStrip(k.col, r.colour_index ?? 0.82, k.how["Temperature"]) : "")}
      ${row("Brightness seen from here", `V ${num(r.v_mag, 2)} <i>${k.eye}</i>`, seenStrip(r, k))}
      ${row(k.size.total ? "Light it gives out" : "Light it gives out, visible", `${xSun(k.L)} × Sun`, lumStrip(k))}
      ${row("Parallax", `${num(f.plx, 3)} mas <i>± ${num(f.allowed, 3)}</i>`, plxChart(r, k))}
      ${row("In the sky", `l ${num((k.l * 180 / Math.PI + 360) % 360, 1)}°, b ${num(k.b * 180 / Math.PI, 1)}°`, skyChart(k))}
      ${row("In the galaxy", `${lyOf(k.fromCentre)} ly from the centre`, galaxyChart(r, k.col, k.fromCentre))}
      ${planets(r)}
      <h3>Raw data</h3><div class="sh-rows">${ctx.derived(r, f).map(([l, v, h]) => `<div class="sh-v"${tip(h.replace(/<[^>]+>/g, ""))}><span>${l}</span><b>${v}</b></div>`).join("")}</div>
      ${pub.length ? `<h3>Published values</h3><table class="sh-pub">${pub.map(([l, v, e, u]) => `<tr><td>${l}</td><td class="n">${v}</td><td class="n e">${e ? "± " + e : ""}</td><td class="u">${u}</td></tr>`).join("")}</table>` : ""}
      <h3>Source</h3><table class="sh-src">${ctx.provenance(r, f).map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join("")}</table>
      <div class="sh-links">${f.links.map(([t, u]) => `<a href="${u}" target="_blank" rel="noopener">${esc(t)} ↗</a>`).join("")}</div>`;
  }

  // The Sun's sheet (#88): its drawn disc beside its picture, then what its small card says, with the same charts.
  // No catalogue places the Sun, so there is no distance, parallax or source to show. zSun: its height over the plane, pc.
  function sunHtml(zSun: number) {
    const fromCentre = Math.hypot(ctx.R0, zSun);
    // the Sun's disc as wide as it is drawn beside a star no bigger than itself
    const disc = `<svg class="viz" viewBox="0 0 ${W} 124"><circle cx="${W / 2}" cy="62" r="60" fill="${sunCol}"/></svg>`;
    return `${head(sunCol, "Sun", "")}
      <section class="sh-sun">${twoStates(disc, pictureOf({ sun: true })!)}</section>
      ${row("Temperature", Kfmt(T_SUN), tempStrip(sunCol))}
      ${row("Brightness at 10 pc", "V 4.83", "")}
      ${row("In the galaxy", `${lyOf(fromCentre)} ly from the centre`, galaxyChart({ x: 0, y: 0 }, sunCol, fromCentre, true))}`;
  }
  return { html, sunHtml, wire };
}
