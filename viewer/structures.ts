import { clippedPath } from "./clip";
import { CAPS_SPACING, OVERLAY_FONT, type Linear, type Op, type Radial } from "./overlay";
import { objectsReady, type Objects } from "./objects";
// PROTOTYPE (ticket #19, throwaway): how are structures labelled, and how are their zones drawn?
// Three variants on the floating bar (?zones=A|B|C, ← →):
//   A Outlines  every zone drawn as a thin wireframe, every label on (crowding culled)
//   B Glow      zones as soft tinted volumes, no outlines, a label only where a zone is big on screen
//   C Quiet     a small glyph and a faint label per structure; the zone appears only on hover or when picked
// Constellation lines whose end star is not drawn at the current slider: A dashes to a hollow ring at the
// hidden star, B fades the line out towards it, C leaves the segment out.
// Data: data/look/structures.json, built by structures.py from ticket #18's draft. Hacks are fine here.

type V3 = [number, number, number];
const R0 = 8122.0, ZSUN = 20.8, PC_IN_LY = 3.2615637771674333;
const len3 = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add3 = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul3 = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

export type Kind = "const" | "glob" | "open" | "assoc" | "cloud" | "wave" | "bubble" | "arms" | "planet" | "wd" | "bh" | "pn";
const KINDS: { k: Kind; name: string; colour: string }[] = [
  { k: "const", name: "Constellations", colour: "160,175,205" },
  { k: "glob", name: "Globular clusters", colour: "232,184,106" },
  { k: "open", name: "Open clusters", colour: "143,184,255" },
  { k: "assoc", name: "Young associations", colour: "185,160,255" },
  { k: "cloud", name: "Star-forming clouds", colour: "214,140,140" },
  { k: "wave", name: "Radcliffe Wave", colour: "111,199,184" },
  { k: "bubble", name: "Local Bubble", colour: "127,176,160" },
  { k: "arms", name: "Spiral arms and bar", colour: "150,165,200" },
  // 1.2: none of these is a star's colour (blue to white to orange) or on the green-to-red of how sure a distance is
  { k: "planet", name: "Stars with planets", colour: "255,120,190" },
  { k: "wd", name: "White dwarfs", colour: "80,222,245" },
  { k: "bh", name: "Black holes", colour: "176,104,255" },
  { k: "pn", name: "Planetary nebulae", colour: "70,240,190" },
];
const COL: Record<Kind, string> = Object.fromEntries(KINDS.map((k) => [k.k, k.colour])) as Record<Kind, string>;
export const KIND_COLOUR = COL;
// the zones' gradients, per kind (were SVG <radialGradient>s): s = a transparent sphere, clear in the middle and
// gathering light toward the rim; g = a soft volume (B); h = its faint halo (B)
const radial = (k: Kind, stops: [number, number][]): Radial => ({ radial: stops.map(([o, a]) => [o, `rgba(${COL[k]},${a})`]) });
const S_GRAD = Object.fromEntries(KINDS.map((k) => [k.k, radial(k.k, [[0, 0.035], [0.7, 0.07], [0.93, 0.22], [1, 0.02]])])) as Record<Kind, Radial>;
const G_GRAD = Object.fromEntries(KINDS.map((k) => [k.k, radial(k.k, [[0, 0.34], [0.55, 0.14], [1, 0]])])) as Record<Kind, Radial>;
const H_GRAD = Object.fromEntries(KINDS.map((k) => [k.k, radial(k.k, [[0, 0.10], [0.8, 0.05], [1, 0]])])) as Record<Kind, Radial>;
const kindOne = (it: Item) => it.extra?.centre ? "Sagittarius A*" : KIND_ONE[it.kind];
const KIND_ONE: Record<Kind, string> = {
  const: "Constellation", glob: "Globular cluster", open: "Open cluster", assoc: "Young association", cloud: "Star-forming cloud",
  wave: "Gas structure", bubble: "Cavity in the gas", arms: "Model of the galaxy",
  planet: "Star with planets", wd: "White dwarf", bh: "Black hole", pn: "Planetary nebula",
};

export const ZONES = [
  { key: "A", name: "Outlines" },
  { key: "B", name: "Glow" },
  { key: "C", name: "Quiet" },
] as const;
type ZoneKey = (typeof ZONES)[number]["key"];

// Ticket #30: which labels a first-time visitor sees, three takes (?labels=A|B|C). In all three, labels never overlap:
// they are placed in screen space in order of rank, a label that would cover a higher-ranked one is left out, and
// a label already shown keeps its place unless something outranks it (a new label needs more room than a shown one).
//   A Famous first  a handful of headline names at the start; the rest appear as they grow big on screen
//   B Declutter     every name competes for room, ranked by fame and size, at most about two dozen at once
//   C On hover      only the headline names; any other name shows when pointed at, picked, or flown right up to
export const TAKES = [
  { key: "A", name: "Famous first" },
  { key: "B", name: "Declutter" },
  { key: "C", name: "On hover" },
] as const;
type TakeKey = (typeof TAKES)[number]["key"];

// a label from the markers (star names, the Sun, distance rings), placed with the structures' labels
// front: on something in the solar system, so a planet's disc never hides it (solar.ts leaves out the ones behind one)
export type MarkerLabel = { text: string; x: number; y: number; prio: number; fill: string; size: number; front?: boolean };

type Item = {
  id: number; kind: Kind; name: string; also: string; c: V3;
  r1?: number; r2?: number;        // spheres: inner (half-mass or r50) and outer (tidal) radius, pc
  axes?: V3[];                     // ellipsoids: three semi-axes, pc
  famous?: boolean;
  lines?: number[][];              // constellations: Hipparcos numbers
  pts?: V3[];                      // wave and arms: a curve; arms also have edges
  edges?: [V3[], V3[]];
  ext?: V3[][];   // an arm carried past its measured stretch, drawn dashed
  extra?: Record<string, any>;
};

type Data = {
  star_count: number;
  constellations: { abbr: string; name: string; byname: string; lines: number[][] }[];
  constellation_stars: Record<string, [number, number, number, number, number]>;
  globular_clusters: [string, string, number, number, number, number, number][];
  open_clusters: [string, string, number, number, number, number, number, number, number | null][];
  young_associations: [string, string, number, number, number, V3[]][];
  clouds: [string, number, number, number][];
  radcliffe_wave: V3[];
  local_bubble: { lon_step: number; lat_from: number; lat_step: number; r_pc: number[][] };
  spiral_arms: { name: string; beta_min: number; beta_max: number; beta_kink: number; r_kink_kpc: number; psi_lt: number; psi_gt: number; width_kpc: number }[];
  bar: { half_length_kpc: number; angle_deg: number[]; thin_scale_height_pc: number };
};

export type Ctx = {
  camPos(): V3;
  fov(): number;
  width(): number; height(): number;
  maxQ(): number;
  loaded(): number;
  starCount(): number;
  forward(): V3;
  jump(target: V3, at: number): void;
  // a constellation is a figure on the sky: back to the Sun, turned toward it, the view narrowed to fit it
  frameSky(dir: V3, halfAngle: number): void;
  canvas: HTMLCanvasElement;
  // #76: how a black hole looks up close, for its card
  holeDrawn(name: string): string;
  // and how wide it is, from its mass: "49 km"; empty when that is not measured
  holeWide(name: string): string;
  // and the flight all the way in to one; false when there is nothing to fly to
  flyToHole(at: V3): boolean;
  // how much of its mark to draw, 1 to 0, as it comes into view itself
  holeMark(name: string): number;
  // and how far it reaches on screen, in pixels, so a click on it finds it
  holeReach(name: string): number;
  // the small card beside a picked star or planet: a black hole gets the same one, and More opens the panel
  tag: HTMLElement;
  nudge(at: V3): void;   // turn until this is in view above a phone's low panel
  // a kind was switched on or off here (K, or a search for a hidden kind): the Show list redraws
  onLayers(): void;
  over?(x: number, y: number): boolean;     // a planet or a probe is under this point
  blocks?(b: Box): boolean;                 // a planet's disc covers part of this box
};

const FAMOUS = new Set([
  "Pleiades", "Hyades", "Praesepe", "Alpha Persei cluster", "Coma Star Cluster", "M7", "M6", "M11", "M35", "M36", "M37", "M38",
  "M41", "M47", "M67", "M39", "M34", "M25", "M23", "M21", "M18", "M29", "M46", "M48", "M50", "M52", "M93", "M103", "h Persei", "Chi Persei",
  "Southern Pleiades", "Omicron Velorum cluster", "Wishing Well cluster",
  "47 Tucanae", "Omega Centauri", "M13", "M92", "M3", "M4", "M5", "M15", "M22", "M2", "M10", "M12", "M80", "M55", "M53", "M79",
  "Orion", "Taurus", "Perseus", "Ophiuchus", "Coalsack", "Lupus", "Chamaeleon", "Rosette", "Lagoon", "North America", "California",
  "Cepheus", "CygnusX", "Aquila Rift", "Maddalena", "Mon R2", "Vela C", "Serpens",
  "Gaia BH1", "Gaia BH2", "Gaia BH3", "Cygnus X-1", "V404 Cygni", "Sagittarius A*",
  "Helix Nebula", "Ring Nebula", "Dumbbell Nebula", "Southern Ring Nebula", "Eskimo Nebula", "Cat's Eye Nebula",
  "Owl Nebula", "Saturn Nebula", "Ghost of Jupiter", "Little Dumbbell Nebula", "Blue Snowball Nebula", "Skull Nebula",
]);

// the headline names: labelled from the start in every take (arms and the galactic centre only once pulled out)
const HEADLINE = new Set([
  "const:Orion", "const:Ursa Major", "const:Cassiopeia", "const:Cygnus", "const:Scorpius", "const:Crux",
  "open:Pleiades", "glob:Omega Centauri", "glob:47 Tucanae",
  "arms:Galactic centre", "arms:Norma arm", "arms:Scutum-Centaurus arm", "arms:Sagittarius-Carina arm", "arms:Local arm",
  "arms:Perseus arm", "arms:Outer arm",
]);

type Box = [number, number, number, number];
// text widths measured once per string, in the overlay's font
const widths = new Map<string, number>();
let measure: CanvasRenderingContext2D | null = null;
function textWidth(s: string, size: number, italic: boolean, caps: boolean) {
  const k = `${size}|${italic ? 1 : 0}|${caps ? 1 : 0}|${s}`;
  let w = widths.get(k);
  if (w === undefined) {
    measure ??= document.createElement("canvas").getContext("2d")!;
    measure.font = `${italic ? "italic " : ""}${size}px ${OVERLAY_FONT}`;
    w = measure.measureText(s).width + (caps ? s.length * CAPS_SPACING * size : 0);
    widths.set(k, w);
  }
  return w;
}

export function createStructures(ctx: Ctx) {
  const params = new URLSearchParams(location.search);
  let zones: ZoneKey = (ZONES.find((z) => z.key === params.get("zones"))?.key ?? "A") as ZoneKey;
  const take: TakeKey = (TAKES.find((t) => t.key === params.get("labels")?.toUpperCase())?.key ?? "B") as TakeKey; // the owner picked B (2026-12-20)
  // on at the start (owner, 2026-12-20): constellations, the Local Bubble, the spiral arms and bar
  const on: Record<Kind, boolean> = { const: true, glob: false, open: false, assoc: false, cloud: false, wave: false, bubble: true, arms: true,
    planet: false, wd: false, bh: false, pn: false };
  let data: Data | null = null;
  let obj: Objects | null = null;
  const items: Item[] = [];
  let hovered: Item | null = null, picked: Item | null = null, onLine: Item | null = null;
  // per name: placed this frame, and how far faded in
  let labelState = new Map<string, { on: boolean; vis: number; want: number }>();
  let lastDraw = performance.now();
  // who gets a label at all, before the room on screen is shared out. px is how big the thing is on screen; a label
  // already shown stays down to a lower size than it needs to appear, so it does not blink at the threshold
  function eligible(tier: number, px: number, was: boolean) {
    if (tier === 1 || take === "B") return true;
    const k = was ? 0.75 : 1;
    if (take === "A") return px >= (tier === 2 ? 16 : 90) * k;
    return px >= 160 * k;
  }
  // panels floating over the sky (the star's tag, the structure's info) keep labels out from under them
  function obstacles(): Box[] {
    const out: Box[] = [];
    for (const id of ["tag", "sinfo", "where"]) {
      const el = document.getElementById(id);
      if (!el || el.classList.contains("hidden")) continue;
      const r = el.getBoundingClientRect();
      if (r.width) out.push([r.left, r.top, r.right, r.bottom]);
    }
    return out;
  }
  let mouse: [number, number] = [-1e4, -1e4];
  // a finger has no hover: it points only while it rests for a tap. A drag lit up every structure the finger passed
  // over, with its tip (owner, 2026-12-20). The point is let go after the tap, once main.ts has read the pick.
  let touchAt: [number, number] | null = null, touching = false;
  const away = () => { mouse = [-1e4, -1e4]; };
  addEventListener("pointerdown", (e) => {
    touching = e.pointerType === "touch";
    if (touching) { touchAt = [e.clientX, e.clientY]; mouse = [e.clientX, e.clientY]; }
  });
  addEventListener("pointermove", (e) => {
    // a mouse over a panel points at nothing in the sky: a tip came up over the star sheet when its fly-to button moved the sky under the pointer (#84)
    if (e.pointerType !== "touch") { touching = false; if (e.target === ctx.canvas) mouse = [e.clientX, e.clientY]; else away(); return; }
    if (touchAt && Math.hypot(e.clientX - touchAt[0], e.clientY - touchAt[1]) > 12) { touchAt = null; away(); }
  });
  const lift = (e: PointerEvent) => { if (e.pointerType === "touch") { touchAt = null; setTimeout(away, 0); } };
  addEventListener("pointerup", lift);
  addEventListener("pointercancel", lift);

  fetch("/structures.json").then((r) => r.json()).then((d: Data) => {
    data = d; build(d);
    if (d.star_count !== ctx.starCount()) console.warn(`structures.json was built for ${d.star_count} stars, stars.bin has ${ctx.starCount()}: rerun structures.py`);
  });

  // 1.2: black holes and planetary nebulae are items (hover, card, search); hosts and white dwarfs are stars of the
  // atlas, marked where they are drawn, and their star's sheet says the rest
  objectsReady.then((o) => {
    obj = o;
    let id = 1_000_000;
    items.push({ id: id++, kind: "bh", name: "Sagittarius A*", also: "Galactic centre", c: [R0, 0, -ZSUN], famous: true, extra: { sgr: true } });
    for (const b of o.black_holes) items.push({ id: id++, kind: "bh", name: b.name, also: "", c: b.c, famous: FAMOUS.has(b.name), extra: { bh: b } });
    for (const n of o.nebulae) items.push({ id: id++, kind: "pn", name: n.name, also: n.also, c: n.c, r2: n.r ?? undefined, famous: FAMOUS.has(n.name), extra: { pn: n } });
    if (o.star_count !== ctx.starCount()) console.warn(`objects.json was built for ${o.star_count} stars, stars.bin has ${ctx.starCount()}: rerun objects.py`);
    buildPanel();
  });

  function build(d: Data) {
    let id = 0;
    for (const c of d.constellations) {
      // the label sits at the mean direction of the figure's stars, at their median distance
      const ps = [...new Set(c.lines.flat())].map((h) => d.constellation_stars[h]).filter(Boolean).map((s) => [s[1], s[2], s[3]] as V3);
      const dir = ps.reduce((a, p) => add3(a, mul3(p, 1 / (len3(p) || 1))), [0, 0, 0] as V3);
      const ds = ps.map(len3).sort((a, b) => a - b);
      const c3 = mul3(dir, (ds[ds.length >> 1] ?? 100) / (len3(dir) || 1));
      items.push({ id: id++, kind: "const", name: c.name, also: c.byname, c: c3, lines: c.lines, famous: true });
    }
    for (const [name, also, x, y, z, rh, rt] of d.globular_clusters)
      items.push({ id: id++, kind: "glob", name, also, c: [x, y, z], r1: rh, r2: rt, famous: FAMOUS.has(name) });
    const seen = new Set<string>();
    for (const [name, also, x, y, z, r50, rt, n, age] of d.open_clusters) {
      if (seen.has(name)) continue; // Hunt & Reffert split a few named clusters into parts: keep the first
      seen.add(name);
      items.push({ id: id++, kind: "open", name, also, c: [x, y, z], r1: r50, r2: rt, famous: FAMOUS.has(name), extra: { n, age } });
    }
    for (const [name, code, x, y, z, axes] of d.young_associations)
      items.push({ id: id++, kind: "assoc", name, also: code, c: [x, y, z], axes, famous: true });
    for (const [name, x, y, z] of d.clouds) items.push({ id: id++, kind: "cloud", name, also: "", c: [x, y, z], famous: FAMOUS.has(name) });
    const w = d.radcliffe_wave;
    items.push({ id: id++, kind: "wave", name: "Radcliffe Wave", also: "", c: w[w.length >> 1], pts: w, famous: true });
    items.push({ id: id++, kind: "bubble", name: "Local Bubble", also: "", c: [0, 0, 220], famous: true });
    // spiral arms, Reid et al. 2019 table 2: ln(R / R_kink) = -(beta - beta_kink) tan(psi); beta = 0 towards the Sun.
    // The measured stretch is drawn solid. Past it, nothing is measured (the far side is hidden behind the centre):
    // the major arms are carried on dashed at a typical 12 degree pitch, inward to the bar's reach (3.5 kpc) and out to
    // 15 kpc, and Norma is joined to the Outer arm round the far side, as Reid et al. suggest. The Local arm is a spur
    // and the 3-kpc arm hugs the bar: neither is carried on.
    const D = Math.PI / 180;
    const R_at = (a: Data["spiral_arms"][number], b: number) =>
      a.r_kink_kpc * 1000 * Math.exp(-(b - a.beta_kink) * D * Math.tan((b < a.beta_kink ? a.psi_lt : a.psi_gt) * D));
    const at = (b: number, r: number): V3 => [R0 - r * Math.cos(b * D), r * Math.sin(b * D), -ZSUN];
    // a log spiral from (b0, r0), stepping beta by db (sign gives the direction), until R leaves [rMin, rMax] or 300 degrees
    const carry = (b0: number, r0: number, db: number, tanPsi: number, rMin: number, rMax: number) => {
      const out: V3[] = [at(b0, r0)];
      for (let k = 1; k <= 300; k++) {
        const b = b0 + db * k, r = r0 * Math.exp(-(b - b0) * D * tanPsi);
        if (r < rMin || r > rMax) break;
        out.push(at(b, r));
      }
      return out;
    };
    const T12 = Math.tan(12 * D), MAJOR = new Set(["Norma", "Scutum-Centaurus", "Sagittarius-Carina", "Perseus", "Outer"]);
    const outer = d.spiral_arms.find((a) => a.name === "Outer");
    for (const a of d.spiral_arms) {
      const mid: V3[] = [], e1: V3[] = [], e2: V3[] = [];
      for (let b = a.beta_min; b <= a.beta_max + 1e-9; b += 1) {
        const R = R_at(a, b);
        mid.push(at(b, R)); e1.push(at(b, R - a.width_kpc * 500)); e2.push(at(b, R + a.width_kpc * 500));
      }
      const ext: V3[][] = [];
      if (MAJOR.has(a.name)) {
        const rIn = R_at(a, a.beta_max), rOut = R_at(a, a.beta_min);
        // inward: beta grows (R shrinks); the Outer arm's inner end is where Norma arrives, so it is not carried
        if (a.name !== "Outer" && rIn > 3600) ext.push(carry(a.beta_max, rIn, 1, T12, 3500, 15000));
        if (a.name === "Norma" && outer) {
          // round the far side to the Outer arm's inner end, one turn on
          const bTo = outer.beta_max - 360, rTo = R_at(outer, outer.beta_max);
          const tanPsi = Math.log(rTo / rOut) / ((a.beta_min - bTo) * D);
          ext.push(carry(a.beta_min, rOut, -1, tanPsi, 0, rTo * 1.001).concat([at(bTo, rTo)]));
        } else ext.push(carry(a.beta_min, rOut, -1, T12, 3500, 15000));
      }
      items.push({ id: id++, kind: "arms", name: `${a.name} arm`, also: "", c: mid[mid.length >> 1], pts: mid, edges: [e1, e2], ext, famous: true, extra: { width: a.width_kpc } });
    }
    // the galactic centre: a point, labelled and searchable
    items.push({ id: id++, kind: "arms", name: "Galactic centre", also: "Sagittarius A*", c: [R0, 0, -ZSUN], famous: true, extra: { centre: true } });
    // the bar, Wegg et al. 2015: half-length 5 kpc at about 30 degrees to the Sun-centre line, near end at positive longitude
    const ang = (d.bar.angle_deg[0] + d.bar.angle_deg[1]) / 2 * Math.PI / 180, L = d.bar.half_length_kpc * 1000;
    items.push({ id: id++, kind: "arms", name: "Bar", also: "", c: [R0, 0, -ZSUN], famous: true,
      axes: [[-Math.cos(ang) * L, Math.sin(ang) * L, 0], [Math.sin(ang) * 1200, Math.cos(ang) * 1200, 0], [0, 0, d.bar.thin_scale_height_pc]] });
    buildPanel();
  }

  // the Show list is in the menu, built by main.ts (1.1)
  function buildPanel() { ctx.onLayers(); }
  function toggleAll() {
    const any = Object.values(on).some((v) => v);
    for (const k of Object.keys(on) as Kind[]) on[k] = !any;
    if (any) unpick();
    buildPanel();
  }

  // ---------- the switcher ----------
  function setZones(z: ZoneKey) {
    zones = z;
    const p = new URLSearchParams(location.search);
    if (z === "A") p.delete("zones"); else p.set("zones", z);   // only a non-default goes into the address
    const q = p.toString().replace(/=(&|$)/g, "$1");
    history.replaceState(null, "", q ? "?" + q : location.pathname);
  }
  function switchZones(dir: number) {
    const i = ZONES.findIndex((z) => z.key === zones);
    setZones(ZONES[(i + dir + ZONES.length) % ZONES.length].key);
  }
  setZones(zones);

  // ---------- text for the tooltip and the info panel ----------
  const pct = (rel: number) => `${rel < 0.1 ? (rel * 100).toFixed(1) : Math.round(rel * 100)}%`;
  const sig2 = (v: number) => v >= 10 ? String(Math.round(v)) : v.toFixed(1);
  const ly = (pc: number) => {
    const v = pc * PC_IN_LY;
    return v >= 1000 ? `${(Math.round(v / 100) * 100).toLocaleString("en")} light-years` : `${v >= 100 ? Math.round(v / 10) * 10 : v >= 10 ? Math.round(v) : v.toFixed(1)} light-years`;
  };
  function constStats(it: Item) {
    const S = data!.constellation_stars, mq = ctx.maxQ(), n = ctx.loaded();
    const drawn = (h: number) => { const s = S[h]; return !!s && s[4] <= mq && s[0] < n; };
    let segs = 0, hidden = 0; const stars = new Set<number>(), gone = new Set<number>();
    for (const l of it.lines!) for (let i = 0; i + 1 < l.length; i++) {
      segs++; stars.add(l[i]); stars.add(l[i + 1]);
      if (!drawn(l[i]) || !drawn(l[i + 1])) hidden++;
      if (!drawn(l[i])) gone.add(l[i]); if (!drawn(l[i + 1])) gone.add(l[i + 1]);
    }
    return { segs, hidden, stars: stars.size, gone: gone.size };
  }
  function oneLine(it: Item) {
    if (it.kind === "const") return `${constStats(it).stars} stars`;
    if (it.kind === "bubble") return "Edge 250 to 1,000 light-years from the Sun";
    if (it.extra?.centre) return ly(len3(it.c));
    if (it.kind === "arms") return "Fitted model";
    return ly(len3(it.c));
  }
  // the info panel, in the star sheet's form: name and kind, a line or two, the facts in one column, how it is drawn, the source
  function infoHtml(it: Item) {
    const facts: [string, string][] = [], notes: string[] = [];
    let how = "", source = "";
    const d = len3(it.c);
    if (it.kind === "const") {
      const s = constStats(it);
      facts.push(["Stars", String(s.stars)], ["Lines", String(s.segs)]);
      source = "Stellarium modern_iau figures (Sky & Telescope for the IAU), CC BY-SA 4.0";
    } else if (it.kind === "glob") {
      facts.push(["Distance", ly(d)], ["Half its mass within", ly(it.r1!)], ["Tidal radius", ly(it.r2!)]);
      how = "Inner zone: half-mass radius. Outer zone: tidal radius. Its stars keep their own distances, so most lie outside the zone: the streak along the line of sight is distance error, not real stars.";
      source = "Baumgardt et al., globular cluster database v4 (2023)";
    } else if (it.kind === "open") {
      facts.push(["Distance", ly(d)], ["Half its members within", ly(it.r1!)], ["Tidal radius", ly(it.r2!)]);
      if (it.extra?.n) facts.push(["Members", Number(it.extra.n).toLocaleString("en")]);
      if (it.extra?.age) facts.push(["Age", `about ${Number(it.extra.age).toLocaleString("en")} million years`]);
      how = "Inner zone: radius holding half the members. Outer zone: tidal radius.";
      source = "Hunt & Reffert 2024 (A&A 686, A42)";
    } else if (it.kind === "assoc") {
      const ax = it.axes!.map((a) => len3(a) * 2).sort((a, b) => b - a);
      facts.push(["Distance", ly(d)], ["Size", `${ax.map((a) => Math.round(a * PC_IN_LY)).join(" by ")} light-years`]);
      how = "The ellipsoid holds the group's members to one standard deviation.";
      source = "BANYAN Σ (Gagné et al. 2018), MIT";
    } else if (it.kind === "cloud") {
      facts.push(["Distance", ly(d)]);
      how = "Distance only: the catalogue gives no size, so no zone is drawn.";
      source = "Zucker et al. 2020 (A&A 633, A51)";
    } else if (it.kind === "wave") {
      notes.push("A 2.7 kpc ripple of dense gas holding many of the nearby star-forming clouds.");
      facts.push(["Height", "up to about 500 light-years above and below the plane"]);
      how = "The line is the best-fit curve through the clouds.";
      source = "Alves et al. 2020; Konietzka et al. 2024 fit, CC0";
    } else if (it.kind === "bubble") {
      notes.push("A cavity of hot, thin gas round the Sun.");
      facts.push(["Inner edge", "250 to 1,000 light-years away"]);
      how = "The surface is the inner edge of its dust shell, smoothed.";
      source = "Pelgrims et al. 2020, from the Lallement et al. 2019 dust map, CC0";
    } else if (it.kind === "bh") {
      const b = it.extra?.bh;
      if (it.extra?.sgr) {
        facts.push(["Distance", ly(d)], ["Mass", "4.1 million times the Sun"]);
        how = "At the galaxy's centre, its mass measured from the stars that orbit it. " + ctx.holeDrawn(it.name);
        source = "GRAVITY Collaboration 2018 (A&A 615, L15)";
      } else {
        facts.push(["Distance", ly(b.d)], ["How sure", `within ${pct(b.rel)}`]);
        if (b.mass) facts.push(["Mass", b.mass_lo && b.mass_hi ? `${sig2(b.mass)} times the Sun, ${sig2(b.mass_lo)} to ${sig2(b.mass_hi)}` : `${sig2(b.mass)} times the Sun`]);
        if (b.period) facts.push(["Orbit", b.period >= 730 ? `${(b.period / 365.25).toFixed(1)} years` : b.period < 10 ? `${b.period.toFixed(1)} days` : `${Math.round(b.period)} days`]);
        how = "Placed by " + (b.row !== null && !b.xray ? b.how + ", its orbit's width from the star the atlas draws" : b.how) + ". " + ctx.holeDrawn(it.name);
        source = b.ref;
      }
    } else if (it.kind === "pn") {
      const n = it.extra!.pn;
      facts.push(["Distance", ly(n.d)], ["How sure", `within ${pct(n.rel)}`]);
      if (n.r) facts.push(["Radius", ly(n.r)], ["Radius on the sky", n.rang >= 60 ? `${(n.rang / 60).toFixed(1)} arcminutes` : `${Math.round(n.rang)} arcseconds`]);
      how = "Placed by its central star's Gaia parallax. The sphere is the nebula's mean radius at that distance.";
      source = "González-Santamaría et al. 2021 (A&A 656, A51), from Gaia EDR3";
    } else if (it.extra?.centre) {
      facts.push(["Distance", ly(d)]);
      how = "A point where the black hole Sagittarius A* sits, at the distance the atlas uses for the centre.";
      source = "GRAVITY Collaboration 2018 (A&A 615, L15)";
    } else if (it.name === "Bar") {
      facts.push(["Half-length", "16,000 light-years"], ["Angle", "about 30° to the line from the Sun to the centre"]);
      how = "A model fitted to red clump stars."; source = "Wegg et al. 2015";
    } else {
      facts.push(["Width", `about ${ly(it.extra!.width * 1000)}`]);
      how = "A model fitted to masers."; source = "Reid et al. 2019, log-periodic fit to masers";
    }
    return `<div class="sh-head"><span class="dot" style="background:rgb(${COL[it.kind]})"></span><div><h2>${esc(it.name)}</h2>
      <div class="sh-sub">${kindOne(it)}${it.also && !it.extra?.centre ? `, ${esc(it.also)}` : ""}</div></div></div>
      ${notes.map((n) => `<p>${esc(n)}</p>`).join("")}
      <div class="sh-rows">${facts.map(([l, v]) => `<div class="sh-v"><span>${esc(l)}</span><b>${esc(v)}</b></div>`).join("")}</div>
      ${how ? `<h3>How it is drawn</h3><p class="dim">${esc(how)}</p>` : ""}<h3>Source</h3><p class="dim">${esc(source)}</p>`;
  }

  const tipEl = document.getElementById("stip")!, infoEl = document.getElementById("sinfo")!;
  const FLY = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="1.6" fill="currentColor"/><path d="M8 0v3M8 13v3M0 8h3M13 8h3"/></svg>`;
  let more = false;   // a black hole's panel instead of its small card
  function holeTag(it: Item) {
    const b = it.extra?.bh, line = (t: string, dim = "") => `<div class="t2${dim}">${t}</div>`;
    const mass = it.extra?.sgr ? "4.1 million" : b?.mass ? sig2(b.mass) : null, wide = ctx.holeWide(it.name);
    return `<button class="x" title="Close">×</button><div class="t1"><span class="dot" style="background:rgb(${KIND_COLOUR.bh})"></span><b>${esc(it.name)}</b></div>` +
      line("Black hole", " dimmer") + line(`${ly(it.extra?.sgr ? len3(it.c) : b.d)} from the Sun`) + (mass ? line(`${mass} times the Sun's mass`) : "") + (wide ? line(`${wide} across`) : "") +
      `<div class="tagbtns"><button class="more">More</button><button class="fly" title="Fly to it (or double-click it)">${FLY}</button></div>`;
  }
  function renderInfo() {
    const small = picked?.kind === "bh" && !more, ours = ctx.tag.querySelector("[data-hole]") !== null;
    if (small && picked) {
      infoEl.classList.add("hidden");
      ctx.tag.className = "ui"; ctx.tag.innerHTML = `<div data-hole>${holeTag(picked)}</div>`;
      ctx.tag.querySelector<HTMLButtonElement>(".x")!.onclick = unpick;
      ctx.tag.querySelector<HTMLButtonElement>(".fly")!.onclick = fly;
      ctx.tag.querySelector<HTMLButtonElement>(".more")!.onclick = () => { more = true; renderInfo(); if (picked) ctx.nudge(picked.c); };
      return;
    }
    if (ours) { ctx.tag.className = "ui hidden"; ctx.tag.innerHTML = ""; }
    if (!picked) { infoEl.classList.add("hidden"); return; }
    infoEl.classList.remove("hidden");
    const canFly = picked.kind !== "const" && picked.kind !== "bubble";
    infoEl.innerHTML = `<button class="x" title="Close (Esc)">×</button>${infoHtml(picked)}` + (canFly ? `<div class="btns"><button class="fly" title="Fly to it (or double-click it)">${FLY}<span>Fly there</span></button></div>` : "");
    infoEl.querySelector<HTMLButtonElement>(".x")!.onclick = unpick;
    infoEl.querySelector<HTMLButtonElement>(".fly")?.addEventListener("click", fly);
  }
  function unpick() { picked = null; more = false; renderInfo(); }
  function fly() {
    if (!picked) return;
    const it = picked;
    if (it.kind === "const" && it.lines && data) {
      const dirs = [...new Set(it.lines.flat())].map((h) => data!.constellation_stars[h]).filter(Boolean)
        .map((s) => { const p: V3 = [s[1], s[2], s[3]]; return mul3(p, 1 / (len3(p) || 1)); });
      if (dirs.length) {
        const m = dirs.reduce((a, p) => add3(a, p), [0, 0, 0] as V3), dir = mul3(m, 1 / (len3(m) || 1));
        const half = Math.max(...dirs.map((p) => Math.acos(Math.max(-1, Math.min(1, p[0] * dir[0] + p[1] * dir[1] + p[2] * dir[2])))));
        ctx.frameSky(dir, half);
        return;
      }
    }
    if (it.kind === "bh" && ctx.flyToHole(it.c)) return;
    const r = it.r2 ?? (it.axes ? Math.max(...it.axes.map(len3)) : it.kind === "cloud" ? 40 : it.kind === "wave" ? 1500
      : it.extra?.sgr ? 100 : it.kind === "bh" ? 0.5 : it.kind === "pn" ? 0.3 : 3000);
    const at = it.kind === "arms" ? 6000 : r * 2.6 / Math.tan(ctx.fov() / 2) * 0.6;
    ctx.jump(it.c, Math.max(at, 5));
  }

  // ---------- drawing ----------
  type Proj = (p: V3) => [number, number] | null;
  // the overlay's ops for this frame, in paint order (issue #43: drawn on a canvas, were an SVG string)
  function draw(project: Proj, markerLabels: MarkerLabel[] = []): Op[] {
    if (!data) return [];
    const cam = ctx.camPos(), W = ctx.width(), H = ctx.height();
    const f = H / 2 / Math.tan(ctx.fov() / 2);
    const sunD = len3(cam);
    const back: Op[] = [], mid: Op[] = [], front: Op[] = [];
    let insideAssoc = 0; // B: standing inside a young association
    const labels: { it: Item; x: number; y: number; prio: number; anchor: "start" | "middle"; size: number; italic?: boolean; caps?: boolean; alpha: number; px?: number }[] = [];
    const hits: { it: Item; x: number; y: number; r: number }[] = [];
    const lineStars: [number, number][] = [];   // the drawn stars the constellation lines run between, on screen
    const segHits: { it: Item; a: [number, number]; b: [number, number] }[] = [];
    const focus = (it: Item) => it === hovered || it === picked;

    const poly = (pts: V3[]) => clippedPath(pts.map((p) => project(p)), W, H);
    const ring = (c: V3, a: V3, b: V3, n = 72) => Array.from({ length: n + 1 }, (_, i) => {
      const t = i / n * 2 * Math.PI; return add3(c, add3(mul3(a, Math.cos(t)), mul3(b, Math.sin(t))));
    });
    // apparent radius of a sphere in px, Infinity inside it
    const apparent = (c: V3, r: number) => { const d = len3(sub3(c, cam)); return d <= r ? Infinity : f * r / Math.sqrt(d * d - r * r); };
    // the screen ellipse of an ellipsoid (orthographic silhouette of the projected axes)
    function ellipse(c: V3, axes: V3[]) {
      const C = project(c); if (!C) return null;
      let sxx = 0, sxy = 0, syy = 0;
      for (const a of axes) {
        const P = project(add3(c, a)); if (!P) return null;
        const dx = P[0] - C[0], dy = P[1] - C[1]; sxx += dx * dx; sxy += dx * dy; syy += dy * dy;
      }
      const tr = sxx + syy, det = sxx * syy - sxy * sxy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
      const l1 = tr / 2 + disc, l2 = Math.max(tr / 2 - disc, 0);
      const ang = Math.atan2(l1 - sxx, sxy || 1e-9) * 180 / Math.PI;
      return { x: C[0], y: C[1], rx: Math.sqrt(l1), ry: Math.sqrt(l2), ang: Math.abs(sxy) < 1e-9 ? (sxx >= syy ? 0 : 90) : ang };
    }
    const insideEll = (c: V3, axes: V3[]) => { const d = sub3(cam, c); return axes.reduce((s, a) => s + (dot3(d, a) / dot3(a, a)) ** 2, 0) < 1; };
    const offscreen = (x: number, y: number, r: number) => x + r < -50 || y + r < -50 || x - r > W + 50 || y - r > H + 50;


    // ----- Local Bubble -----
    if (on.bubble) {
      const a = clamp01((6000 - sunD) / 3000);
      const it = items.find((i) => i.kind === "bubble")!;
      if (a > 0) {
        const g = data.local_bubble, rows = g.r_pc.length, cols = g.r_pc[0].length;
        const P = (i: number, j: number): V3 => {
          const b = (g.lat_from + i * g.lat_step) * Math.PI / 180, l = (j % cols) * g.lon_step * Math.PI / 180, r = g.r_pc[i][j % cols];
          return [r * Math.cos(b) * Math.cos(l), r * Math.cos(b) * Math.sin(l), r * Math.sin(b)];
        };
        const showZone = zones !== "C" || focus(it);
        if (showZone && (zones === "A" || (zones === "C" && focus(it)))) {
          const op = (zones === "C" ? 0.5 : focus(it) ? 0.5 : 0.22) * a;
          let d = "";
          if (sunD > 320 || zones === "C") {
            for (let i = 3; i < rows - 1; i += 3) d += poly(Array.from({ length: cols + 1 }, (_, j) => P(i, j)));
            for (let j = 0; j < cols; j += 3) d += poly(Array.from({ length: rows }, (_, i) => P(i, j)));
            back.push({ t: "path", d, stroke: `rgba(${COL.bubble},${op})`, width: 0.8 });
          } else {
            // from inside, a full wireframe wraps the sky: only the edge in the galactic plane and 30 degrees either side
            const i0 = Math.round((0 - g.lat_from) / g.lat_step);
            for (const i of [i0 - 3, i0, i0 + 3]) d += poly(Array.from({ length: cols + 1 }, (_, j) => P(i, j)));
            back.push({ t: "path", d, stroke: `rgba(${COL.bubble},${op * 1.3})`, width: 0.8, dash: [1, 5] });
          }
        }
        if (showZone && zones !== "A") {
          // translucent quads; where the shell is seen edge-on they pile up, like a soap bubble
          const op = (zones === "C" ? 0.05 : focus(it) ? 0.06 : 0.035) * a;
          for (let i = 0; i < rows - 1; i++) for (let j = 0; j < cols; j++) {
            const q = [P(i, j), P(i, j + 1), P(i + 1, j + 1), P(i + 1, j)].map(project);
            if (q.some((s) => !s || Math.abs(s[0]) > 2e4 || Math.abs(s[1]) > 2e4)) continue;
            const qs = q as [number, number][];
            if (qs.every((s) => s[0] < 0) || qs.every((s) => s[0] > W) || qs.every((s) => s[1] < 0) || qs.every((s) => s[1] > H)) continue;
            back.push({ t: "path", d: `M${qs.map((s) => s[0].toFixed(1) + " " + s[1].toFixed(1)).join("L")}Z`, fill: `rgba(${COL.bubble},${op})` });
          }
        }
        // inside the shell (its radius in the camera's direction from the Sun): no label, the bubble is all around
        const shellR = (() => {
          if (sunD < 1e-9) return Infinity;
          const bd = Math.asin(cam[2] / sunD) * 180 / Math.PI, ld = ((Math.atan2(cam[1], cam[0]) * 180 / Math.PI) + 360) % 360;
          const i = Math.max(0, Math.min(rows - 1, Math.round((bd - g.lat_from) / g.lat_step)));
          return g.r_pc[i][Math.round(ld / g.lon_step) % cols];
        })();
        const inside = sunD < shellR;
        const anchor: V3 = [0, 0, g.r_pc[rows - 1][0]];   // the top of the shell
        const s = inside ? null : project(anchor);
        if (s) { labels.push({ it, x: s[0], y: s[1], prio: 70, anchor: "middle", size: 11, alpha: a, caps: zones === "B", px: f * 300 / Math.max(sunD, 1) }); hits.push({ it, x: s[0], y: s[1], r: 10 }); }
      }
    }

    // ----- the galactic centre: a small cross and a label, from anywhere -----
    if (on.arms) {
      const it = items.find((i) => i.extra?.centre)!, s = project(it.c);
      if (s && !offscreen(s[0], s[1], 0)) {
        const F = focus(it);
        front.push({ t: "path", d: `M${s[0] - 3} ${s[1]}h6M${s[0]} ${s[1] - 3}v6`, stroke: `rgba(${COL.arms},${F ? 0.9 : 0.5})` });
        labels.push({ it, x: s[0] + 7, y: s[1] + 4, prio: 74, anchor: "start", size: 11, alpha: 1, px: 0 });
        hits.push({ it, x: s[0], y: s[1], r: 10 });
      }
    }
    // ----- spiral arms and bar: only when pulled out -----
    if (on.arms) {
      // in from about 3,300 light-years, full by about 6,500 (owner, 2026-12-20: "at about 5k")
      const a = clamp01((sunD - 1000) / 1000);
      if (a > 0) for (const it of items) if (it.kind === "arms" && !it.extra?.centre) {
        const F = focus(it);
        if (it.axes) {
          // the bar
          const e = ellipse(it.c, it.axes);
          if (e) {
            if (zones === "A" || (zones === "C" && F)) mid.push({ t: "ellipse", x: e.x, y: e.y, rx: e.rx, ry: e.ry, ang: e.ang, stroke: `rgba(${COL.arms},${(F ? 0.8 : 0.45) * a})`, dash: [5, 4] });
            if (zones === "B") mid.push({ t: "ellipse", x: e.x, y: e.y, rx: e.rx, ry: e.ry, ang: e.ang, fill: G_GRAD.arms, alpha: a * (F ? 1 : 0.8) });
            if (zones === "C") front.push({ t: "circle", x: e.x, y: e.y, r: 2, fill: `rgba(${COL.arms},${0.6 * a})` });
            labels.push({ it, x: e.x, y: e.y - (zones === "B" ? 0 : 10), prio: 72, anchor: "middle", size: 11, alpha: a, caps: zones === "B", px: f * 3000 / Math.max(len3(sub3(it.c, cam)), 1) });
            hits.push({ it, x: e.x, y: e.y, r: Math.max(12, Math.min(e.ry, 60)) });
          }
          continue;
        }
        if (zones === "A" || (zones === "C" && F)) {
          mid.push({ t: "path", d: poly(it.edges![0]) + poly(it.edges![1]), stroke: `rgba(${COL.arms},${(F ? 0.8 : 0.4) * a})`, width: 0.9 });
          if (it.ext?.length) mid.push({ t: "path", d: it.ext.map(poly).join(""), stroke: `rgba(${COL.arms},${(F ? 0.6 : 0.28) * a})`, width: 0.9, dash: [5, 5] });
        }
        if (zones === "C" && !F) mid.push({ t: "path", d: poly(it.pts!), stroke: `rgba(${COL.arms},${0.18 * a})`, width: 0.8, dash: [2, 6] });
        if (zones === "B") {
          const e1 = it.edges![0].map(project), e2 = it.edges![1].map(project);
          if (e1.every(Boolean) && e2.every(Boolean)) {
            const ring = [...(e1 as [number, number][]), ...(e2 as [number, number][]).reverse()];
            mid.push({ t: "path", d: `M${ring.map((s) => s[0].toFixed(1) + " " + s[1].toFixed(1)).join("L")}Z`, fill: `rgba(${COL.arms},${(F ? 0.35 : 0.22) * a})`, blur: 5 });
          }
        }
        const s = project(it.c);
        if (s) { labels.push({ it, x: s[0], y: s[1] - 8, prio: 72, anchor: "middle", size: 11, alpha: a, caps: zones === "B", px: f * 3000 / Math.max(len3(sub3(it.c, cam)), 1) }); hits.push({ it, x: s[0], y: s[1], r: 14 }); }
        // the curve is hoverable along its length
        for (const line of [it.pts!, ...(it.ext ?? [])]) {
          const pr = line.map(project);
          for (let i = 0; i + 1 < pr.length; i += 3) { const p = pr[i], q = pr[Math.min(i + 3, pr.length - 1)]; if (p && q) segHits.push({ it, a: p, b: q }); }
        }
      }
    }

    // ----- Radcliffe Wave -----
    if (on.wave) {
      const it = items.find((i) => i.kind === "wave")!;
      const a = clamp01((30000 - sunD) / 10000), F = focus(it);
      const d = poly(it.pts!);
      if (zones === "A") mid.push({ t: "path", d, stroke: `rgba(${COL.wave},${(F ? 0.9 : 0.55) * a})`, width: F ? 1.6 : 1.1 });
      else if (zones === "B") mid.push({ t: "path", d, stroke: `rgba(${COL.wave},${(F ? 0.5 : 0.3) * a})`, width: 12, cap: "round", blur: 5 },
        { t: "path", d, stroke: `rgba(${COL.wave},${0.25 * a})`, width: 1 });
      else mid.push({ t: "path", d, stroke: `rgba(${COL.wave},${(F ? 0.8 : 0.16) * a})`, width: F ? 1.4 : 0.8, dash: F ? undefined : [2, 6] });
      const s = project(it.c);
      if (s) { labels.push({ it, x: s[0], y: s[1] - 8, prio: 72, anchor: "middle", size: 11, alpha: a, caps: zones === "B", px: sunD > 400 ? f * 1350 / Math.max(len3(sub3(it.c, cam)), 1) : 0 }); hits.push({ it, x: s[0], y: s[1], r: 12 }); }
      const pr = it.pts!.map(project);
      for (let i = 0; i + 1 < pr.length; i++) { const p = pr[i], q = pr[i + 1]; if (p && q) segHits.push({ it, a: p, b: q }); }
    }

    // ----- spheres and ellipsoids: globular and open clusters, associations -----
    for (const it of items) {
      if (!on[it.kind] || (it.kind !== "glob" && it.kind !== "open" && it.kind !== "assoc")) continue;
      const F = focus(it);
      const dc = len3(sub3(it.c, cam));
      let a = 1;
      if (it.kind === "assoc") a = clamp01((5000 - sunD) / 3000);
      if (a <= 0) continue;
      const C = project(it.c); if (!C) continue;
      let rOut: number, rIn: number, e: ReturnType<typeof ellipse> = null, inside = false;
      if (it.axes) {
        inside = insideEll(it.c, it.axes);
        e = inside ? null : ellipse(it.c, it.axes);
        if (!inside && !e) continue;
        rOut = e ? e.rx : Infinity; rIn = 0;
      } else {
        rOut = apparent(it.c, it.r2!); rIn = apparent(it.c, it.r1!);
        inside = !Number.isFinite(rOut);
      }
      if (!inside && offscreen(C[0], C[1], rOut)) continue;
      // too small to read: open clusters vanish, globulars keep a dot so the halo stays visible
      if (rOut < 1.2 && it.kind === "open" && !F) continue;
      const col = COL[it.kind];
      const showZone = zones !== "C" || F;
      if (showZone && !inside) {
        if (zones === "A" || zones === "C") {
          // transparent spheres (an association: its ellipsoid's outline), fading when they fill the view
          const so = (F ? 1 : 0.7) * a;
          const big = e ? Math.max(e.rx, e.ry) : rOut;
          const fill = so * Math.min(1, 320 / Math.max(big, 1)) * (F ? 1.6 : 1);
          if (e) {
            mid.push({ t: "ellipse", x: e.x, y: e.y, rx: Math.max(e.rx, 1.5), ry: Math.max(e.ry, 1.5), ang: e.ang, fill: S_GRAD[it.kind], alpha: Math.min(1, fill), stroke: `rgba(${col},${(so * 0.25).toFixed(3)})`, width: 0.7 });
          } else {
            if (rOut >= 1.5) mid.push({ t: "circle", x: C[0], y: C[1], r: rOut, fill: S_GRAD[it.kind], alpha: Math.min(1, fill), stroke: `rgba(${col},${(so * 0.2).toFixed(3)})`, width: 0.6 });
            if (rIn >= 1.2) mid.push({ t: "circle", x: C[0], y: C[1], r: rIn, fill: S_GRAD[it.kind], alpha: Math.min(1, fill * 1.8) });
            else if (zones === "A") front.push({ t: "circle", x: C[0], y: C[1], r: 1.1, fill: `rgba(${col},${so})` });
          }
        } else {
          // B: soft volumes, a halo for the tidal radius and a brighter core
          // a zone that fills the screen fades, or it would wash everything out
          const op = (F ? 1 : 0.85) * a * Math.min(1, 260 / Math.max(e ? e.rx : rOut, 1));
          if (e) mid.push({ t: "ellipse", x: e.x, y: e.y, rx: Math.max(e.rx, 1.5), ry: Math.max(e.ry, 1.5), ang: e.ang, fill: G_GRAD[it.kind], alpha: op });
          else {
            if (rOut >= 1.5) back.push({ t: "circle", x: C[0], y: C[1], r: rOut, fill: H_GRAD[it.kind], alpha: op });
            mid.push({ t: "circle", x: C[0], y: C[1], r: Math.max(rIn * 1.6, it.kind === "glob" ? 4 : 2.2), fill: G_GRAD[it.kind], alpha: Math.min(1, op * 1.5) });
          }
        }
      }
      if (zones === "C") {
        // a glyph per kind
        const g = `rgba(${col},${(F ? 1 : 0.7) * a})`;
        if (it.kind === "glob") front.push({ t: "circle", x: C[0], y: C[1], r: 2.6, stroke: g });
        else if (it.kind === "open") front.push({ t: "circle", x: C[0], y: C[1], r: 1.6, fill: g });
        else front.push({ t: "path", d: `M${C[0]} ${C[1] - 3}l3 3l-3 3l-3 -3z`, stroke: g });
      }
      if (inside && zones === "B" && it.kind === "assoc") insideAssoc = Math.max(insideAssoc, a);
      const big = Number.isFinite(rOut) ? rOut : 0;
      const prio = (it.famous ? 40 : 0) + Math.min(big, 40) * 0.5 + (it.kind === "glob" ? 4 : it.kind === "assoc" ? 6 : 0);
      if (zones === "B") {
        if (inside || big > 26 || (it.famous && big > 10) || F) labels.push({ it, x: C[0], y: inside ? H * 0.12 + (it.id % 7) * 16 : C[1] + 4, prio, anchor: "middle", size: 10, caps: true, alpha: a, px: big });
      } else {
        const off = zones === "A" ? Math.min(Number.isFinite(rOut) ? Math.max(rIn, 0) : 0, 60) + 5 : 6;
        if (!inside) labels.push({ it, x: C[0] + off, y: C[1] + 4, prio, anchor: "start", size: zones === "A" ? 11 : 10.5, alpha: a,
          // an association sprawls: its name counts as big from a smaller share of the outline, and not at all once the
          // outline spans the view (the name at its middle then points at nothing)
          px: it.axes ? (big < W * 0.35 ? big * 0.4 : 0) : big });
        else if (zones === "A" && it.axes) { const s = project(add3(it.c, it.axes[0])); if (s) labels.push({ it, x: s[0], y: s[1], prio, anchor: "start", size: 11, alpha: a }); }
      }
      if (!inside) hits.push({ it, x: C[0], y: C[1], r: Math.max(8, Math.min(Number.isFinite(rOut) ? rOut : 0, 40)) });
    }

    // ----- clouds: label only -----
    if (on.cloud) for (const it of items) if (it.kind === "cloud") {
      const a = clamp01((7000 - len3(sub3(it.c, cam))) / 3000) * clamp01((8000 - sunD) / 4000);
      if (a <= 0) continue;
      const C = project(it.c); if (!C || offscreen(C[0], C[1], 0)) continue;
      const F = focus(it);
      if (zones === "A") front.push({ t: "path", d: `M${C[0] - 2.5} ${C[1]}h5M${C[0]} ${C[1] - 2.5}v5`, stroke: `rgba(${COL.cloud},${(F ? 0.9 : 0.55) * a})` });
      // B: no size in the catalogue, so a small soft spot of a fixed 15 pc
      if (zones === "B") mid.push({ t: "circle", x: C[0], y: C[1], r: Math.max(4, Math.min(18, f * 15 / Math.max(len3(sub3(it.c, cam)), 1))), fill: G_GRAD.cloud, alpha: 0.7 * a });
      if (zones === "C") front.push({ t: "path", d: `M${C[0] - 2} ${C[1] - 2}l4 4M${C[0] + 2} ${C[1] - 2}l-4 4`, stroke: `rgba(${COL.cloud},${(F ? 1 : 0.6) * a})` });
      if (zones !== "B" || it.famous || F) labels.push({ it, x: C[0] + (zones === "B" ? 0 : 6), y: C[1] + 4, prio: it.famous ? 35 : 5, anchor: zones === "B" ? "middle" : "start", size: zones === "B" ? 10 : 10.5, italic: true, caps: zones === "B", alpha: a, px: f * 10 / Math.max(len3(sub3(it.c, cam)), 1) });
      hits.push({ it, x: C[0], y: C[1], r: 8 });
    }

    // ----- 1.2: stars with planets and white dwarfs, marked on their stars -----
    // A mark shrinks with distance to a dot, so from far off they read as the haze round the Sun they are. Only stars
    // already loaded are marked. They take no pointer: a click goes to the star, whose sheet lists its planets.
    if (obj && (on.planet || on.wd)) {
      const n = ctx.loaded();
      const mark = (rows: number[][], k: Kind) => {
        const col = COL[k];
        for (const h of rows) {
          if (h[0] >= n) continue;
          const p: V3 = [h[1], h[2], h[3]];
          const s = project(p); if (!s || offscreen(s[0], s[1], 0)) continue;
          const r = Math.max(1, Math.min(6, 6 * 15 / Math.max(len3(sub3(p, cam)), 1)));
          if (r < 1.8) { front.push({ t: "circle", x: s[0], y: s[1], r: 1, fill: `rgba(${col},0.7)` }); continue; }
          if (k === "planet") front.push({ t: "circle", x: s[0], y: s[1], r: r + 1.5, stroke: `rgba(${col},0.85)`, width: 1.1 });
          else front.push({ t: "path", d: `M${s[0]} ${s[1] - r - 2}l${r + 2} ${r + 2}l${-r - 2} ${r + 2}l${-r - 2} ${-r - 2}z`, stroke: `rgba(${col},0.85)`, width: 1.1 });
        }
      };
      if (on.wd) mark(obj.white_dwarfs, "wd");
      if (on.planet) mark(obj.hosts as unknown as number[][], "planet");
    }

    // ----- 1.2: black holes (a dark disc in a ring) and planetary nebulae (spheres at their true size) -----
    for (const it of items) {
      if ((it.kind !== "bh" && it.kind !== "pn") || !on[it.kind]) continue;
      const C = project(it.c); if (!C) continue;
      const F = focus(it), col = COL[it.kind];
      const rA = it.kind === "pn" ? (it.r2 ? apparent(it.c, it.r2) : 0) : ctx.holeReach(it.name);
      if (!Number.isFinite(rA)) continue;   // inside the nebula
      if (offscreen(C[0], C[1], rA)) continue;
      if (it.kind === "bh") {
        const r = it.extra?.sgr ? 5 : 4, alpha = ctx.holeMark(it.name);
        if (alpha > 0) front.push({ alpha, t: "circle", x: C[0], y: C[1], r, fill: "rgba(0,0,0,0.85)", stroke: `rgba(${col},${F ? 1 : 0.85})`, width: F ? 1.8 : 1.4 });
      } else if (rA >= 3) {
        mid.push({ t: "circle", x: C[0], y: C[1], r: rA, fill: S_GRAD.pn, alpha: Math.min(1, (F ? 1.6 : 1) * Math.min(1, 320 / rA)), stroke: `rgba(${col},${F ? 0.9 : 0.5})`, width: 0.8 });
      } else {
        front.push({ t: "circle", x: C[0], y: C[1], r: 2.4, stroke: `rgba(${col},${F ? 1 : 0.75})`, width: 1.1 });
      }
      const off = Math.max(rA, it.kind === "bh" ? 5 : 3) + 4;
      // the famous ones are named from anywhere; the rest (hundreds of catalogue codes) once near or big on screen
      const near = it.kind === "pn" ? rA >= 8 : len3(sub3(it.c, cam)) < 150;
      if (it.famous || F || near) labels.push({ it, x: C[0] + off, y: C[1] + 4, prio: (it.famous ? 30 : 0) + (it.kind === "bh" ? 8 : 0) + Math.min(rA, 40) * 0.5,
        anchor: "start", size: 10.5, alpha: 1, px: it.kind === "pn" ? rA * 4 : f * 2 / Math.max(len3(sub3(it.c, cam)), 1) });
      hits.push({ it, x: C[0], y: C[1], r: Math.max(8, it.kind === "bh" ? rA : Math.min(rA, 40)) });
    }

    // ----- constellations -----
    if (on.const) {
      // full out to 15 pc, gone by 200 pc: away from the Sun the figures come apart into noise (owner, 2026-12-20)
      const a = clamp01(1 - Math.log(Math.max(sunD, 15) / 15) / Math.log(200 / 15));
      // the figures only hold from the Sun: anywhere else they come apart, so they turn dotted and fainter
      const away = sunD > 0.3;
      if (a > 0) {
        const S = data.constellation_stars, mq = ctx.maxQ(), n = ctx.loaded();
        const scr = new Map<number, [number, number] | null>();
        const sp = (h: number) => { if (!scr.has(h)) { const s = S[h]; scr.set(h, s ? project([s[1], s[2], s[3]]) : null); } return scr.get(h)!; };
        const drawn = (h: number) => { const s = S[h]; return !!s && s[4] <= mq && s[0] < n; };
        for (const it of items) if (it.kind === "const") {
          const F = focus(it);
          const base = zones === "A" ? 0.4 : zones === "B" ? 0.22 : 0.2;
          const op = (F ? 0.75 : base) * a * (away ? 0.4 : 1);
          let d = "", dash = "";
          const rings: [number, number][] = [];
          for (const l of it.lines!) for (let i = 0; i + 1 < l.length; i++) {
            const ha = l[i], hb = l[i + 1];
            const A = sp(ha), B = sp(hb);
            if (!A || !B) continue;
            const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy);
            if (L < 6 || L > 4000) continue;
            if ((A[0] < 0 && B[0] < 0) || (A[0] > W && B[0] > W) || (A[1] < 0 && B[1] < 0) || (A[1] > H && B[1] > H)) continue;
            const da = drawn(ha), db = drawn(hb);
            if (da) lineStars.push(A);
            if (db) lineStars.push(B);
            segHits.push({ it, a: A, b: B });
            const g = Math.min(6 / L, 0.3);
            const x1 = A[0] + dx * g, y1 = A[1] + dy * g, x2 = B[0] - dx * g, y2 = B[1] - dy * g;
            if (da && db) { d += `M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`; continue; }
            if (zones === "A") {
              // a hidden end: dashed, with a hollow ring where the star would be
              dash += `M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`;
              if (!da) rings.push(A);
              if (!db) rings.push(B);
            } else if (zones === "B" && (da || db)) {
              // fade out towards the hidden star
              const [sx, sy, ex, ey] = da ? [x1, y1, B[0], B[1]] : [x2, y2, A[0], A[1]];
              const fade: Linear = { linear: [[0, `rgba(${COL.const},${op})`], [0.75, `rgba(${COL.const},0)`]], x1: sx, y1: sy, x2: ex, y2: ey };
              mid.push({ t: "line", x1: sx, y1: sy, x2: ex, y2: ey, stroke: fade });
            }
            // C: a segment with a hidden end is left out
          }
          if (d) mid.push({ t: "path", d, stroke: `rgba(${COL.const},${op})`, width: F ? 1.4 : away ? 0.9 : 0.9, ...(away ? { dash: [1.2, 4], cap: "round" as const } : {}) });
          if (dash) mid.push({ t: "path", d: dash, stroke: `rgba(${COL.const},${op})`, width: 1, dash: [3, 3] });
          for (const [x, y] of rings) mid.push({ t: "circle", x, y, r: 3.2, stroke: `rgba(${COL.const},${Math.min(1, op * 1.4)})` });
          const s = project(it.c);
          if (s && !offscreen(s[0], s[1], 0)) {
            labels.push({ it, x: s[0], y: s[1], prio: 75, anchor: "middle", size: zones === "C" ? 10 : 10.5, caps: true, alpha: a * (zones === "A" ? 0.8 : zones === "B" ? 0.7 : 0.6), px: 10 * (Math.PI / 3) / ctx.fov() });   // the other figures' names come in when zoomed
            hits.push({ it, x: s[0], y: s[1], r: 10 });
          }
        }
      }
    }

    // ----- hover: the nearest anchor, then the smallest zone under the pointer, then a line or curve -----
    // a planet under the pointer hides what lies behind it
    const over = ctx.over?.(mouse[0], mouse[1]) ?? false;
    const [mx, my] = over ? [-1e4, -1e4] : mouse;
    let best: Item | null = null, bestScore = Infinity;
    for (const h of hits) {
      const dd = Math.hypot(h.x - mx, h.y - my);
      if (dd > Math.max(h.r, 16)) continue;
      const score = Math.min(dd, 10) + h.r * 0.2 + (h.it.kind === "const" ? 30 : 0);
      if (score < bestScore) { bestScore = score; best = h.it; }
    }
    if (!best) {
      let bd = 6;
      for (const s of segHits) {
        const vx = s.b[0] - s.a[0], vy = s.b[1] - s.a[1], L2 = vx * vx + vy * vy || 1;
        const t = clamp01(((mx - s.a[0]) * vx + (my - s.a[1]) * vy) / L2);
        const dd = Math.hypot(s.a[0] + vx * t - mx, s.a[1] + vy * t - my);
        if (dd < bd) { bd = dd; best = s.it; }
      }
    }

    // on one of the figure's own stars the star is meant, not the figure whose lines meet in it
    if (best?.kind === "const" && lineStars.some(([x, y]) => Math.hypot(x - mx, y - my) < (touching ? 22 : 11))) best = null;

    // ----- labels: ranked, placed in screen space, never overlapping (ticket #30) -----
    type Cand = { key: string; text: string; it: Item | null; x: number; y: number; anchor: "start" | "middle"; size: number;
      italic: boolean; caps: boolean; fill: string; op: number; rank: number; ok: boolean; px: number; w: number; box: Box; front?: boolean };
    const now = performance.now(), dt = Math.min(0.1, (now - lastDraw) / 1000); lastDraw = now;
    const base = zones === "A" ? 0.75 : zones === "B" ? 0.7 : 0.5;
    const cands: Cand[] = [];
    const add = (c: Omit<Cand, "w" | "box">) => {
      const w = textWidth(c.text, c.size, c.italic, c.caps);
      const x0 = c.anchor === "middle" ? c.x - w / 2 : c.x, y0 = c.y - c.size;
      // wholly on screen, or not at all: a name cut by the edge reads as a different word
      if (x0 < 4 || x0 + w > W - 4 || y0 < 4 || c.y + 3 > H - 4) return;
      const box: Box = [x0, y0, x0 + w, c.y + 3];
      if (!c.front && ctx.blocks?.(box)) return;   // behind a planet's disc
      cands.push({ ...c, w, box });
    };
    for (const L of labels) {
      const F = focus(L.it), st = labelState.get(L.it.name.toLowerCase());
      const tier = HEADLINE.has(`${L.it.kind}:${L.it.name}`) ? 1 : L.it.famous && L.it.kind !== "assoc" ? 2 : 3;
      const ok = F || eligible(tier, L.px ?? 0, st?.on ?? false);
      if (!ok && !st?.vis) continue;   // a label that stops qualifying is kept a moment, to fade out
      const text = L.caps ? L.it.name.toUpperCase() : L.it.name;
      add({ key: L.it.name.toLowerCase(), text, it: L.it, x: L.x, y: L.y, anchor: L.anchor, size: L.size, italic: !!L.italic, caps: !!L.caps,
        fill: L.it.kind === "const" ? "200,208,225" : COL[L.it.kind], op: (F ? 1 : base) * L.alpha,
        rank: (F ? 1000 : tier === 1 ? 300 : tier === 2 ? 100 : 0) + L.prio, ok, px: L.px ?? 0 });
    }
    for (const m of markerLabels) {
      const rgba = m.fill.match(/[\d.]+/g)!.map(Number);
      add({ key: m.text.toLowerCase(), text: m.text, it: null, x: m.x, y: m.y, anchor: "start", size: m.size, italic: false, caps: false,
        fill: rgba.slice(0, 3).join(","), op: rgba[3] ?? 1, rank: m.prio, ok: true, px: 0, front: m.front });
    }
    // one label per name: the Hyades as a cluster and as an association, Orion as a figure and as a cloud
    const seenKey = new Map<string, Cand>();
    for (const c of cands) { const o = seenKey.get(c.key); if (!o || (c.ok && !o.ok) || (c.ok === o.ok && c.rank > o.rank)) seenKey.set(c.key, c); }
    const ranked = [...seenKey.values()];
    const sticky = (c: Cand) => c.rank + (labelState.get(c.key)?.on ? 8 : 0);
    ranked.sort((p, q) => sticky(q) - sticky(p) || p.key.localeCompare(q.key));
    // a shown label keeps its place with a small margin; a new one needs clear room round it, so names do not swap
    // back and forth while the camera moves
    const pad = take === "B" ? [5, 12] : [3, 9];
    const placed: Box[] = [...obstacles()];
    const hit = (b: Box, m: number) => placed.some((r) => b[0] - m < r[2] && b[2] + m > r[0] && b[1] - m < r[3] && b[3] + m > r[1]);
    const cap = take === "B" ? 24 : 60;
    const keep = new Set<string>(), want = new Map<string, number>();
    let nLab = 0;
    for (const c of ranked) {
      const F = c.it ? focus(c.it) : false, st = labelState.get(c.key), was = st?.on ?? false;
      if (!c.ok || (!F && nLab >= cap)) continue;
      if (hit(c.box, was ? pad[0] : pad[1])) continue;
      // a new name has to have had room for a moment before it shows, so one that just lost its place cannot blink back
      if (!was && !F) {
        const since = st?.want || now;
        want.set(c.key, since);
        if (now - since < 350) continue;
      }
      placed.push(c.box); keep.add(c.key); nLab++;
    }
    // fade in and out; a new label waits until whatever it would cover has faded
    const fading = ranked.filter((c) => !keep.has(c.key) && (labelState.get(c.key)?.vis ?? 0) > 0.02);
    const covers = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
    const txt: Op[] = [];
    let labelHit: Item | null = null;
    const next = new Map<string, { on: boolean; vis: number; want: number }>();
    for (const c of ranked) {
      const st = labelState.get(c.key) ?? { on: false, vis: 0, want: 0 };
      const on = keep.has(c.key);
      const blocked = on && !st.on && fading.some((o) => covers(o.box, c.box));
      const vis = on ? (blocked ? st.vis : Math.min(1, st.vis + dt / 0.18)) : Math.max(0, st.vis - dt / 0.18);
      if (vis <= 0 && !on && !want.has(c.key)) continue;
      next.set(c.key, { on, vis, want: on ? 0 : want.get(c.key) ?? 0 });
      if (vis <= 0.001) continue;
      const op = c.op * vis;
      txt.push({ t: "text", x: c.x, y: c.y, text: c.text, size: c.size, anchor: c.anchor, italic: c.italic, caps: c.caps,
        fill: `rgba(${c.fill},${op.toFixed(3)})`, halo: `rgba(0,0,0,${(op * 0.55).toFixed(3)})`, front: c.front });
      const [x0, y0, x1, y1] = c.box;
      if (c.it && vis > 0.5 && mx >= x0 - 4 && mx <= x1 + 4 && my >= y0 - 4 && my <= y1 + 4) labelHit = c.it;
    }
    labelState = next;

    // the name under the pointer is what you meant, unless one of the figure's stars shows through it right there
    if (labelHit?.kind === "const" && lineStars.some(([x, y]) => Math.hypot(x - mx, y - my) < (touching ? 14 : 8))) { labelHit = null; best = null; }
    if (labelHit) best = labelHit;
    onLine = best?.kind === "const" && !labelHit ? best : null;
    (window as any).mwLabels = // for headless checks
      ranked.map((c) => [c.text, Math.round(c.x), Math.round(c.y), Math.round(c.rank), Math.round(c.px), keep.has(c.key)]);
    if (best !== hovered) hovered = best;
    const cur = hovered || over ? "pointer" : "";
    if (ctx.canvas.style.cursor !== cur) ctx.canvas.style.cursor = cur;
    if (hovered && !touching) {
      tipEl.innerHTML = `<b>${esc(hovered.name)}</b><div>${kindOne(hovered)}, ${esc(oneLine(hovered))}</div>`;
      tipEl.classList.remove("hidden");
      const w = tipEl.offsetWidth, hh = tipEl.offsetHeight;
      tipEl.style.left = `${Math.min(innerWidth - w - 8, mx + 14)}px`;
      tipEl.style.top = `${my + 18 + hh > innerHeight ? my - hh - 8 : my + 18}px`;
    } else tipEl.classList.add("hidden");

    if (insideAssoc > 0) {
      // standing inside an association: its colour gathers faintly at the screen's edge
      back.unshift({ t: "rect", x: 0, y: 0, w: W, h: H, alpha: insideAssoc,
        fill: { radial: [[0.55, `rgba(${COL.assoc},0)`], [1, `rgba(${COL.assoc},0.16)`]], cx: 0.5, cy: 0.5, r: 0.75 } });
    }
    return [...back, ...mid, ...front, ...txt];
  }

  return {
    draw,
    switchZones,
    toggleAll,
    layerOn(k: Kind) { return on[k]; },
    setLayer(k: Kind, v: boolean) { on[k] = v; if (picked && !on[picked.kind]) unpick(); },
    // a click on the canvas: true when it picked a structure (then the star pick is skipped)
    click(it = hovered): boolean {
      if (!it) return false;
      if (picked !== it) more = false;
      picked = it; renderInfo(); return true;
    },
    // the constellation whose lines, not its name, are under the pointer: a bright star there comes before it
    onLine: () => onLine,
    dblclick(it = hovered): boolean {
      if (!it || it !== picked) return false;
      fly(); return true;
    },
    // nothing is under the pointer any more: the markers are hidden
    letGo() { hovered = null; ctx.canvas.style.cursor = ""; tipEl.classList.add("hidden"); },
    escape(): boolean { if (!picked) return false; unpick(); return true; },
    // the black hole whose small card is up
    held: (): { name: string; c: V3 } | null => picked?.kind === "bh" && !more ? { name: picked.name, c: picked.c } : null,
    refreshInfo() { if (picked) renderInfo(); },
    // the picked structure's centre: dragging orbits round it, like a picked star
    // how close the wheel may bring the camera to the picked structure: its core, never through its centre
    stopDist(): number {
      if (!picked) return 0;
      if (picked.r1) return Math.max(picked.r1, 0.5);
      if (picked.axes) return Math.max(Math.min(...picked.axes.map(len3)) * 0.5, 1);
      if (picked.kind === "pn") return Math.max((picked.r2 ?? 0.3) * 0.5, 0.05);
      if (picked.kind === "bh") return picked.extra?.sgr ? 5 : 0.05;
      return picked.kind === "cloud" ? 5 : picked.kind === "wave" ? 300 : picked.kind === "bubble" ? 0 : 10;
    },
    pivot(): V3 | null { return picked && picked.kind !== "const" && picked.kind !== "arms" ? picked.c : picked?.kind === "arms" && (picked.axes || picked.extra?.centre) ? picked.c : null; },
    // search by name or code: prefix matches first, then word starts, then anywhere
    search(q: string) {
      const n = q.trim().toLowerCase(); if (n.length < 2) return [];
      const score = (it: Item) => {
        for (const [i, t] of [it.name, it.also].filter(Boolean).map((x) => x.toLowerCase()).entries()) {
          if (t === n) return i * 0.5;   // its own name before what it is also called: Sagittarius A* before the galactic centre
          if (t.startsWith(n)) return 1;
          if (t.split(/[\s-]+/).some((w) => w.startsWith(n))) return 2; if (t.includes(n)) return 3;
        }
        return 9;
      };
      return items.map((it) => ({ it, s: score(it) })).filter((x) => x.s < 9)
        // same match quality: famous first, then in natural order (Ter 2 before Ter 10)
        .sort((p, q) => p.s - q.s || Number(q.it.famous) - Number(p.it.famous) || p.it.name.localeCompare(q.it.name, "en", { numeric: true }))
        .slice(0, 8).map(({ it, s }) => ({ id: it.id, label: it.name, kind: kindOne(it), strong: s <= 1 }));
    },
    // #45: a place in the Places list names its structure and its kind (the Orion cloud, not the constellation)
    find(name: string, kind: Kind): number | null {
      const n = name.toLowerCase();
      return items.find((x) => x.kind === kind && (x.name.toLowerCase() === n || x.also.toLowerCase() === n))?.id ?? null;
    },
    // #44: how many of each kind the atlas draws, for the info panel
    counts(): Record<Kind, number> {
      const c = Object.fromEntries(KINDS.map((k) => [k.k, 0])) as Record<Kind, number>;
      for (const it of items) c[it.kind]++;
      if (obj) { c.planet = obj.hosts.length; c.wd = obj.white_dwarfs.length; }
      return c;
    },
    choose(id: number | string) {
      // #76: a black hole by name, picked where the camera already is
      if (typeof id === "string") { const h = items.find((x) => x.kind === "bh" && x.name === id); if (h && picked !== h) { picked = h; more = false; renderInfo(); } return; }
      const it = items.find((x) => x.id === id); if (!it) return;
      if (!on[it.kind]) { on[it.kind] = true; buildPanel(); }
      if (picked !== it) more = false;
      picked = it; renderInfo(); fly();
    },
  };
}
