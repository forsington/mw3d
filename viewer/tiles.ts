// 1.4 (#100): the streaming engine, behind ?stars=tiles. The stars come as tiles of an octree (pipeline/build_tiles.py),
// each read and drawn in pages of 8,192 stars. Pages are held on the GPU in slabs of 1,024 pages (128 MiB, the largest
// buffer every WebGPU device binds) and drawn through a page list per slab: the star passes read entry t >> 13 of the
// list and star t & 8191 of that page, one dispatch per slab.
//
// What is drawn is the cut: pages in priority order until the star budget is full. A page's priority is how bright
// its brightest star could look from the camera: that star's luminosity over the squared distance to the nearest point
// of its tile's cube. A tile's pages go in order, and a child comes after its parent's last page. So the cut depends on
// where the camera is, never on where it looks. The light of the stars left out is carried by the stars drawn in the
// same octant of a tile (the gain), but no star is lifted past the brightness at which a single star can be told apart
// (lim, POINT_FROM): one that can be is shown as bright as it is.
//
// Pages are fetched as the cut wants them, by byte range, the cut for where the camera is going first. A page that
// comes in fades in from where its brightest star shows as one step of 255, and one that leaves fades out the same way.
// The gains move with the weights so the light of an octant holds, and no star's shown light changes by more than a
// fixed ratio in a sixtieth of a second. A page no longer wanted stays in its slot, undrawn, until the room is needed.
//
// More than one tree (the Measured stars, and later the Estimated ones) can be on at once: the cut, the gains and the
// budget run over every tree that is on. A star is known by its row in tile order (each tree's tiles laid end to end,
// the trees after one another); the page list carries each page's first row, so the passes see that row, and the
// server translates (/api/...&rows=tiles).
//
// Slot 0 of the first slab holds the Sun, listed as a page of one star whose row is the one after the last star's.

const params = new URLSearchParams(location.search);
export const TILES = params.get("stars") === "tiles";
/** Added to /api/card and /api/search: the rows this viewer knows stars by are in tile order. */
export const ROWS = TILES ? "&rows=tiles" : "";

export const PAGE_STARS = 8192;            // the shaders take t >> 13 and t & 8191
const SLAB_PAGES = 1024;                   // 1,024 pages of 8,192 stars of 16 bytes: 128 MiB
const ENTRY = 64;                          // bytes of a page list entry, see PAGED
const AT_ONCE = 16;                        // requests at once
// A request takes a tile's next pages too if they come soon in the order: within what the line brings in a second (at
// least WINDOW pages), and as many as the line brings one of AT_ONCE requests in a second (at least 2, at most RUN).
// On a slow line a long request holds back the pages after its first, which share the line with the other requests;
// on a fast one, short requests are many requests. Before the atlas opens every page it opens on is wanted at once,
// so a request takes them all
const RUN = 16;
const WINDOW = 32;
const OPEN = 4_000_000;                    // the atlas opens once the first this many stars of the cut are in
const SLABS = Math.max(1, Number(params.get("slabs")) || 4);   // the most slabs (step 6 finds the number by trying)
const LINE = Math.max(0, Number(params.get("line")) || 0) * 1048576;   // ?line=5: every fetch shares 5 MiB/s
const CAP = 64;                            // the largest gain; light past it is spread over the tile, then upward
const FADE = 1.17;                         // a page's shown light changes by at most this ratio in 1/60 s
// The brightness above which a single star can be told apart, and no gain lifts a star past: where main.ts's STAR_LOOK
// starts drawing a star as a point, not as light on the four pixels round it. That is its KNEE (0.16, magnitude 7 from
// the Sun at the Sun's exposure) less the 0.7 in the log of the brightness over which the point blends in, so a lifted
// star is never a point at all (pagedSplat checks the shader still says so). In the frame's units: flux times exposure
const KNEE = 0.16;
export const POINT_FROM = KNEE * Math.exp(-0.7);
// The light a gain would add past the limit is not dropped: it is drawn as what it stands for, unresolved light, spread
// round the star in a smooth disc whose middle adds at most SPREAD times the limit to a pixel (?spread=, 0 drops it as
// before, to compare). The disc is (1 - (r/R)^2)^2, R at least SPREAD_MIN pixels and at most SPREAD_MAX; light that
// would need a wider one is drawn at the widest, a little brighter in the middle
const SPREAD = params.has("spread") ? Math.max(0, Number(params.get("spread"))) : 0.25;
const SPREAD_MIN = 2, SPREAD_MAX = 48;
// ?seen=16: the limit as it was before 1.3's look, the brightness at which a star's light in one pixel shows that many
// of 255, to compare
const SEEN = Number(params.get("seen")) || 0;
const NEAR = 1e-6;                         // inside a tile's cube: ranked as if its star were this far off, squared

type V3 = [number, number, number];
export type Tile = {
  path: string; parent: number; octant: number; level: number; children: number;
  count: number; firstPage: number; row: number; centre: V3; half: number;
};
export type Index = {
  version: number; stars: number; firstRow: number; pages: number; tiles: Tile[];
  brightest: Uint32Array;                // per page: the magnitude code of its brightest star
  pageLight: Float32Array;               // per page, 8 a page: its light by octant
  at: Float32Array;                      // per page, 3 a page: where its brightest star is
  own: Float32Array; below: Float32Array;   // per tile, 8 a tile: its own stars' light and the light below it, by octant
};

/** v/index.bin (see build_tiles.py). A later version, with longer records, is read as far as this one knows it. */
export function readIndex(b: ArrayBuffer): Index {
  const v = new DataView(b), u = (o: number) => v.getUint32(o, true), f = (o: number) => v.getFloat32(o, true);
  if (b.byteLength < 72 || String.fromCharCode(...new Uint8Array(b, 0, 4)) !== "MWTI") throw new Error("not a tile index");
  const version = u(4), head = u(8), tb = u(12), pb = u(16), nt = u(20), np = u(24), pageStars = u(28);
  if (head < 72 || tb < 80 || pb < 36 || b.byteLength !== head + nt * tb + np * pb) throw new Error("the tile index is cut short");
  if (version < 2 || pb < 48) throw new Error(`a tile index of version ${version}: the viewer needs version 2, which says where each page's brightest star is`);
  if (pageStars !== PAGE_STARS) throw new Error(`tiles in pages of ${pageStars}, the viewer draws pages of ${PAGE_STARS}`);
  const stars = Number(v.getBigUint64(32, true)), firstRow = Number(v.getBigUint64(40, true));
  const lo: V3 = [f(48), f(52), f(56)], side = f(60);
  const tiles: Tile[] = [], own = new Float32Array(nt * 8), below = new Float32Array(nt * 8);
  let row = firstRow;
  for (let i = 0; i < nt; i++) {
    const o = head + i * tb, parent = u(o), octant = v.getUint8(o + 4), half0 = side / 2;
    let centre: V3, half: number, path: string;
    if (parent === 0xffffffff) { centre = [lo[0] + half0, lo[1] + half0, lo[2] + half0]; half = half0; path = "r"; }
    else {
      const p = tiles[parent];
      half = p.half / 2; path = p.path + octant;
      centre = [p.centre[0] + (octant & 1 ? half : -half), p.centre[1] + (octant & 2 ? half : -half), p.centre[2] + (octant & 4 ? half : -half)];
    }
    const count = u(o + 8);
    tiles.push({ path, parent: parent === 0xffffffff ? -1 : parent, octant, level: v.getUint8(o + 5), children: v.getUint8(o + 6),
      count, firstPage: u(o + 12), row, centre, half });
    for (let j = 0; j < 8; j++) { own[i * 8 + j] = f(o + 16 + j * 4); below[i * 8 + j] = f(o + 48 + j * 4); }
    row += count;
  }
  const brightest = new Uint32Array(np), pageLight = new Float32Array(np * 8), at = new Float32Array(np * 3);
  for (let k = 0; k < np; k++) {
    const o = head + nt * tb + k * pb;
    brightest[k] = u(o);
    for (let j = 0; j < 8; j++) pageLight[k * 8 + j] = f(o + 4 + j * 4);
    for (let j = 0; j < 3; j++) at[k * 3 + j] = f(o + 36 + j * 4);
  }
  return { version, stars, firstRow, pages: np, tiles, brightest, pageLight, at, own, below };
}

// ---------- the build: which one, its trees and their indexes, and the rows the viewer's own files name ----------
/** One tree of tiles: its folder (v/ the Measured stars; e/ the Estimated ones, once built) and its index. */
export type Tree = { name: string; dir: string; index: Index };
export type Build = { base: string; trees: Tree[]; types: boolean };
let build: Promise<Build> | null = null;
/** The current build (tiles.json) and its index. */
export function openBuild(): Promise<Build> {
  return build ??= (async () => {
    const t = await (await fetch("/tiles.json", { cache: "no-cache" })).json();
    if (!/^stars-[0-9a-f]{16}$/.test(t.build)) throw new Error("tiles.json names no build");
    const base = `/tiles/${t.build}/`;
    const res = await fetch(base + "v/index.bin");
    if (!res.ok) throw new Error(`${base}v/index.bin: HTTP ${res.status}`);
    return { base, trees: [{ name: "v", dir: base + "v/", index: readIndex(await res.arrayBuffer()) }], types: !!t.star_types };
  })();
}
/** stars.bin's row -> the row in tile order, for the rows objects.json names (rows.json); undefined for any other. */
export async function tileRows(): Promise<Map<number, number>> {
  const b = await openBuild();
  const res = await fetch(b.base + "rows.json");
  if (!res.ok) throw new Error(`${b.base}rows.json: HTTP ${res.status}`);
  const r: { file: number[]; tiles: number[] } = await res.json();
  return new Map(r.file.map((f, i) => [f, r.tiles[i]]));
}

// ---------- the passes, reading through the page list ----------
// One entry a page: where it starts in its slab, how many stars, its first row, its weight (the fade), its tile's
// centre, lim and the gain by octant (bit 0: x above the centre, bit 1: y, bit 2: z; build_tiles.py's octants).
// A star's light is its own times the weight, then lifted by its octant's gain but not past lim (in the frame's
// display units). A negative lim asks the splat to note the gains it shows (the picture check, see liftSeen).
const PAGED = /* wgsl */`
struct Page { start: u32, count: u32, row: u32, weight: f32, centre: vec3f, lim: f32, gain: array<f32, 8> };
@group(0) @binding(8) var<storage, read> pages: array<Page>;
fn gainOf(e: u32, p: vec3f) -> f32 {
  let c = pages[e].centre;
  let o = select(0u, 1u, p.x > c.x) | select(0u, 2u, p.y > c.y) | select(0u, 4u, p.z > c.z);
  return pages[e].gain[o];
}
fn lift(e: u32, g: f32, b: f32) -> f32 { return max(b, min(b * g, abs(pages[e].lim))); }
`;
// the splat's own: with the check on, the largest gain shown on any star (the light buffer's last word) and on any star
// shown brighter than lim, one that can be told apart (the word before it), as float bits: positive floats order so
const SEEN_GAIN = () => /* wgsl */`
fn liftSeen(e: u32, g: f32, b: f32) -> f32 {
  let s = lift(e, g, b);
  if (pages[e].lim < 0.0 && b > 0.0) {
    let n = arrayLength(&light);
    let k = s / b;
    atomicMax(&light[n - 1u], bitcast<u32>(k));
    if (s > -pages[e].lim) { atomicMax(&light[n - 2u], bitcast<u32>(k)); }
  }
  return s;
}
// a star of brightness b lifted by its gain g: the star as lift() draws it, then what the gain would add past the
// limit spread round it (SPREAD)
fn splatLifted(e: u32, g: f32, p: vec3f, b: f32, keep: f32, rgb: vec3f, salt: u32) {
  let s = liftSeen(e, g, b);
  splat(p, s, keep, rgb, salt);
  let x = (b * g - s) * keep;
  if (SPREAD_PEAK <= 0.0 || x <= 0.0) { return; }
  let c = project(p);
  if (c.z <= 0.0) { return; }
  // the disc (1 - q^2)^2 holds pi R^2 / 3 times its middle
  let peak = SPREAD_PEAK * abs(pages[e].lim);
  let R = clamp(sqrt(3.0 * x / (3.14159265 * peak)), ${SPREAD_MIN}.0, ${SPREAD_MAX}.0);
  if (c.x < -R || c.y < -R || c.x > frame.screen.x + R || c.y > frame.screen.y + R) { return; }
  let mid = 3.0 * x / (3.14159265 * R * R);
  let lo = vec2i(ceil(c.xy - R)); let hi = vec2i(floor(c.xy + R));
  for (var y = lo.y; y <= hi.y; y++) {
    for (var xx = lo.x; xx <= hi.x; xx++) {
      let q = length(vec2f(f32(xx), f32(y)) - c.xy) / R;
      if (q >= 1.0) { continue; }
      let w = 1.0 - q * q;
      addPx(xx, y, rgb * (mid * w * w), salt + 977u + u32((y - lo.y) * 197 + (xx - lo.x)) * 3u);
    }
  }
}
const SPREAD_PEAK: f32 = ${SPREAD};
`;
function swap(code: string, from: string, to: string, times: number) {
  const n = code.split(from).length - 1;
  if (n !== times) throw new Error(`The tiles no longer fit the star shader: ${n} of ${JSON.stringify(from.trim().slice(0, 60))} in it, ${times} expected (tiles.ts)`);
  return code.split(from).join(to);
}
const STARS_AT = "@group(0) @binding(1) var<storage, read> stars: array<Star>;";
const LIGHT_AT = "@group(0) @binding(2) var<storage, read_write> light: array<atomic<u32>>;";
const LIGHT = "pow(10.0, -0.4 * M) * 100.0";
/** Bytes added to the end of the light buffer with the tiles: the picture check's two gains, and room. */
export const LIGHT_EXTRA = 16;
/** main.ts's SPLAT, reading through a page list: i is the star's row in tile order, slot its place in the slab. A
 *  star's light is its own times its page's weight, lifted by its octant's gain (lift). */
export function pagedSplat(code: string) {
  // the look the limit was taken from (POINT_FROM): if it changes, the limit has to be taken again
  swap(code, `const KNEE: f32 = ${KNEE};`, "", 1);
  swap(code, "let point = smoothstep(-0.7, 0.7, log(b / KNEE));", "", 1);
  code = swap(code, STARS_AT, STARS_AT + PAGED, 1);
  code = swap(code, LIGHT_AT, LIGHT_AT + SEEN_GAIN(), 1);
  code = swap(code, `
  let t = id.x + id.y * frame.row;
  if (t >= frame.count) { return; }
  let i = starRow(t);
  if (i == NO_ROW) { return; }
  let st = stars[i];`, `
  let e = id.x >> 13u;
  let k = id.x & 8191u;
  if (k >= pages[e].count) { return; }
  let i = pages[e].row + k;
  let slot = pages[e].start + k;
  let st = stars[slot];
  let gain = gainOf(e, st.pos);`, 1);
  code = swap(code, LIGHT, LIGHT + " * pages[e].weight", 3);
  code = swap(code, "splat(p, flux * frame.exposure / f32(k), keep,", "splatLifted(e, gain, p, flux * frame.exposure / f32(k), keep,", 1);
  return swap(code, "splat(p, flux * frame.exposure, keep, rgb, salt);", "splatLifted(e, gain, p, flux * frame.exposure, keep, rgb, salt);", 1);
}
/** main.ts's PICK through a page list: it finds the row in tile order, and weighs a star as it is drawn. */
export function pagedPick(code: string) {
  code = swap(code, STARS_AT, STARS_AT + PAGED, 1);
  code = swap(code, `fn score(i: u32) -> f32 {
  let st = stars[i];`, `fn score(slot: u32, e: u32) -> f32 {
  let st = stars[slot];
  let gain = gainOf(e, st.pos);`, 1);
  code = swap(code, `
  let t = id.x + id.y * frame.row;
  if (t >= frame.count) { return; }
  let i = starRow(t);
  if (i == NO_ROW) { return; }
  let s = score(i);`, `
  let e = id.x >> 13u;
  let k = id.x & 8191u;
  if (k >= pages[e].count) { return; }
  let i = pages[e].row + k;
  let s = score(pages[e].start + k, e);`, 2);
  code = swap(code, LIGHT, LIGHT + " * pages[e].weight", 1);
  return swap(code, "return flux / (1.0 + dpx", "return lift(e, gain, flux * frame.exposure) / (1.0 + dpx", 1);
}
/** A map's lines (maps.ts) read the star type at the star's place in the slab, not at its row. */
export const slotted = (code: string) => code.split("mapStar(i,").join("mapStar(slot,");

// ---------- the tone curve, as the tone pass shows a white star whose light falls in one pixel ----------
const srgb = (c: number) => c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
function shownOf(tone: number, b: number) {
  let o: number;
  if (tone === 0) o = b / (1 + b);
  else if (tone === 1) { const e = b * 1.4; o = Math.pow(Math.max(0, (e * (2.51 * e + 0.03)) / (e * (2.43 * e + 0.59) + 0.14)), 0.85); }
  else o = Math.min(Math.log2(1 + 25 * b) / Math.log2(26), 1.4);
  return 255 * srgb(Math.min(1, Math.max(0, o)));
}
// tabled by the log of the light, from e^U0 in steps of DU
const U0 = -40, DU = 0.02, NU = 3000;
type Curve = { tone: number; at: Float32Array; steep: Float32Array; one: number; lim: number };
export function curve(tone: number): Curve {
  const at = new Float32Array(NU + 1), steep = new Float32Array(NU + 1);
  for (let i = 0; i <= NU; i++) at[i] = shownOf(tone, Math.exp(U0 + i * DU));
  let most = 0;   // the steepest the curve is at or below each point, in steps of 255 per factor of e
  for (let i = 0; i <= NU; i++) { if (i < NU) most = Math.max(most, (at[i + 1] - at[i]) / DU); steep[i] = most; }
  const first = (v: number) => { let i = 0; while (i < NU && at[i] < v) i++; return Math.exp(U0 + i * DU); };
  return { tone, at, steep, one: first(1), lim: SEEN ? first(SEEN) : POINT_FROM };
}
const cell = (u: number) => Math.max(0, Math.min(NU, Math.ceil((u - U0) / DU)));

// ---------- the pool ----------
export type Slab = {
  stars: GPUBuffer; list: GPUBuffer; types: GPUBuffer | null;
  pages: number;                         // page slots
  entries: number;                       // entries in its list: every page drawn
  inView: number;                        // the first this many are the pages of tiles in view: what a frame draws
};
export type Pool = ReturnType<typeof createPool>;
/** Where the camera is and what it sees, once a frame. */
export type View = {
  pos: V3; f: V3; r: V3; u: V3; tanY: number; W: number; H: number;
  exposure: number;                      // the frame's, by which a star's light becomes display units
  tone: number; dt: number;
  limit: number;                         // the star budget
  ahead: V3 | null;                      // where the camera is going: a flight's end, a selected star, or 1.5 s on
  flying: boolean;                       // on a flight: its end's cut is fetched first
  smear: boolean;                        // the look spreads a star along its line of sight: no tile is left out of view
};

/** Bind groups for one pass, one a slab, made when first asked for. */
export function perSlab(make: (s: Slab) => GPUBindGroup) {
  const made = new Map<Slab, GPUBindGroup>();
  return (s: Slab) => { let g = made.get(s); if (!g) made.set(s, g = make(s)); return g; };
}

/** Pages to take, the largest key first. */
function heap(size: number) {
  const key = new Float64Array(size), page = new Int32Array(size);
  let n = 0;
  return {
    get n() { return n; },
    clear() { n = 0; },
    push(k: number, p: number) {
      let i = n++;
      while (i > 0) { const up = (i - 1) >> 1; if (key[up] >= k) break; key[i] = key[up]; page[i] = page[up]; i = up; }
      key[i] = k; page[i] = p;
    },
    get top() { return key[0]; },
    pop() {
      const p = page[0], k = key[--n], q = page[n];
      let i = 0;
      for (;;) {
        let c = 2 * i + 1; if (c >= n) break;
        if (c + 1 < n && key[c + 1] > key[c]) c++;
        if (key[c] <= k) break;
        key[i] = key[c]; page[i] = page[c]; i = c;
      }
      key[i] = k; page[i] = q;
      return p;
    },
  };
}

export function createPool(device: GPUDevice, b: Build, sun: ArrayBuffer, sunRow: number) {
  // ---- every tree's tiles and pages, numbered one after another ----
  const trees = b.trees, on = trees.map((_, i) => i === 0);   // the Measured stars only, until the selector says
  let nT = 0, nP = 0;
  const tile0 = trees.map((t) => { const x = nT; nT += t.index.tiles.length; return x; });
  const page0 = trees.map((t) => { const x = nP; nP += t.index.pages; return x; });
  const tParent = new Int32Array(nT), tFirst = new Int32Array(nT), tPages = new Int32Array(nT), tCount = new Int32Array(nT);
  const tTree = new Uint8Array(nT), tRow = new Float64Array(nT), tC = new Float64Array(nT * 3), tHalf = new Float64Array(nT);
  const tOwn = new Float64Array(nT * 8), tBelow = new Float64Array(nT * 8), tKid = new Int32Array(nT * 8).fill(-1);
  const tKids: number[][] = [], tPath: string[] = [];
  const pTile = new Int32Array(nP), pK = new Int32Array(nP), pCount = new Int32Array(nP), pL = new Float64Array(nP);
  const pLight = new Float64Array(nP * 8), pAt = new Float64Array(nP * 3);
  const roots: number[] = [];
  trees.forEach((tr, j) => {
    const ix = tr.index;
    ix.tiles.forEach((t, i) => {
      const g = tile0[j] + i, first = page0[j] + t.firstPage, n = Math.ceil(t.count / PAGE_STARS);
      tParent[g] = t.parent < 0 ? -1 : tile0[j] + t.parent; tFirst[g] = first; tPages[g] = n; tCount[g] = t.count;
      tTree[g] = j; tRow[g] = t.row; tC.set(t.centre, g * 3); tHalf[g] = t.half; tPath.push(tr.dir + t.path); tKids.push([]);
      if (t.parent < 0) roots.push(g); else { tKids[tParent[g]].push(g); tKid[tParent[g] * 8 + t.octant] = g; }
      for (let o = 0; o < 8; o++) { tOwn[g * 8 + o] = ix.own[i * 8 + o]; tBelow[g * 8 + o] = ix.below[i * 8 + o]; }
      for (let k = 0; k < n; k++) { pTile[first + k] = g; pK[first + k] = k; pCount[first + k] = Math.min(PAGE_STARS, t.count - k * PAGE_STARS); }
    });
    for (let k = 0; k < ix.pages; k++) {
      const p = page0[j] + k;
      pL[p] = Math.pow(10, -0.4 * ((ix.brightest[k] & 0xffff) / 1000 - 15));
      for (let o = 0; o < 8; o++) pLight[p * 8 + o] = ix.pageLight[k * 8 + o];
      for (let a = 0; a < 3; a++) pAt[p * 3 + a] = ix.at[k * 3 + a];
    }
  });
  const totalStars = trees.reduce((s, t) => s + t.index.stars, 0);

  // ---- slabs and slots: slot s is page s & 1023 of slab s >> 10; slot 0 is the Sun's ----
  const slabs: Slab[] = [], lists: ArrayBuffer[] = [], free: number[] = [];
  const slot = new Int32Array(nP).fill(-1);
  const state = new Uint8Array(nP);        // 0 not here, 1 on its way, 2 in its slot
  let typesOn = false, typeBufs: GPUBuffer[] = [];
  const typeBuffer = () => device.createBuffer({ size: SLAB_PAGES * PAGE_STARS, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  function grow() {
    if (slabs.length >= SLABS) return false;
    const s = slabs.length;
    slabs.push({
      stars: device.createBuffer({ size: SLAB_PAGES * PAGE_STARS * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC }),
      list: device.createBuffer({ size: SLAB_PAGES * ENTRY, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }),
      types: null, pages: SLAB_PAGES, entries: 0, inView: 0,
    });
    lists.push(new ArrayBuffer(SLAB_PAGES * ENTRY));
    if (typesOn) { typeBufs.push(typeBuffer()); slabs[s].types = typeBufs[s]; }
    for (let k = SLAB_PAGES - 1; k >= (s ? 0 : 1); k--) free.push(s * SLAB_PAGES + k);
    return true;
  }
  grow();
  device.queue.writeBuffer(slabs[0].stars, 0, sun);

  // ---- the cut ----
  const near2 = (t: number, P: V3) => {
    let s = 0;
    for (let a = 0; a < 3; a++) { const d = Math.max(Math.abs(P[a] - tC[t * 3 + a]) - tHalf[t], 0); s += d * d; }
    return s;
  };
  const H = heap(nP + 1), d2 = new Float64Array(nT), d2At = new Uint32Array(nT);
  let cuts = 0;
  /** The pages of the cut from P for a budget of stars, in order, into out, their keys into keys: how many. No more
   *  pages than the slabs can hold, the Sun's slot apart. */
  function cut(P: V3, limit: number, out: Int32Array, keys: Float64Array) {
    H.clear(); cuts++;
    const key = (p: number) => {
      const t = pTile[p];
      if (d2At[t] !== cuts) { d2At[t] = cuts; d2[t] = Math.max(near2(t, P), NEAR); }
      return pL[p] / d2[t];
    };
    for (const r of roots) if (on[tTree[r]] && tPages[r]) H.push(key(tFirst[r]), tFirst[r]);
    let n = 0, stars = 0;
    while (H.n) {
      const k = H.top, p = H.pop();
      if (n && stars + pCount[p] > limit || n === SLABS * SLAB_PAGES - 1) break;
      out[n] = p; keys[n++] = k; stars += pCount[p];
      const t = pTile[p];
      if (pK[p] + 1 < tPages[t]) H.push(Math.min(k, key(p + 1)), p + 1);
      else for (const c of tKids[t]) if (tPages[c]) H.push(Math.min(k, key(tFirst[c])), tFirst[c]);
    }
    return n;
  }
  const cutP = new Int32Array(nP), cutK = new Float64Array(nP), aheadP = new Int32Array(nP), aheadK = new Float64Array(nP);
  let nCut = 0, nAhead = 0, cutStars = 0, openPages = 0;
  const wanted = new Uint32Array(nP), wantedAhead = new Uint32Array(nP);   // the frame a page was last in each cut
  const rank = new Int32Array(nP), rankAhead = new Int32Array(nP);         // and its place in that cut's order
  let stamp = 0;

  // ---- what is drawn: weights and gains ----
  const listed = new Uint8Array(nP), w = new Float32Array(nP), wWas = new Float32Array(nP), G = new Float32Array(nP * 8).fill(1);
  let drawnList: number[] = [];
  let drawn = 0, resident = 0, opened = false;
  const dW = new Float64Array(nT * 8), undrawn = new Float64Array(nT * 8), gain = new Float64Array(nT * 8);
  const live = new Uint8Array(nT), up = new Float64Array(nT);
  let kept = 1;   // the share of the light the gains place: the rest (past the caps at the top) is lost
  function gains() {
    dW.fill(0); live.fill(0); up.fill(0);
    for (const p of drawnList) {
      const t = pTile[p];
      for (let o = 0; o < 8; o++) dW[t * 8 + o] += w[p] * pLight[p * 8 + o];
      for (let a = t; a >= 0 && !live[a]; a = tParent[a]) live[a] = 1;
    }
    // a tile's own light not drawn: (1 - weight) of each page drawn, all of each one not. Sums of exact zeros when
    // every page is in at weight 1, so a wholly drawn tile's gain is exactly 1
    for (let t = 0; t < nT; t++) if (live[t]) {
      for (let o = 0; o < 8; o++) undrawn[t * 8 + o] = 0;
      for (let p = tFirst[t]; p < tFirst[t] + tPages[t]; p++) {
        const left = listed[p] ? 1 - w[p] : 1;
        if (left) for (let o = 0; o < 8; o++) undrawn[t * 8 + o] += left * pLight[p * 8 + o];
      }
    }
    let lost = 0, all = 0;
    for (let t = nT - 1; t >= 0; t--) {          // children come after their parents: from the last tile up
      if (!live[t]) continue;
      let excess = 0, room = 0;
      for (let o = 0; o < 8; o++) {
        const c = tKid[t * 8 + o], i = t * 8 + o;
        // what this octant carries: its own stars not drawn, and below it what a live child could not place, or
        // everything below when no child there is live
        const need = undrawn[i] + (c >= 0 && live[c] ? up[c] : tBelow[i]);
        if (dW[i] > 0) {
          const g = (dW[i] + need) / dW[i];
          if (g > CAP) { gain[i] = CAP; excess += need - (CAP - 1) * dW[i]; }
          else { gain[i] = g; room += (CAP - g) * dW[i]; }
        } else { gain[i] = 1; excess += need; }
      }
      // past the cap: spread over the octants of this tile that have room; what is left goes up a level
      if (excess > 0 && room > 0) {
        const share = Math.min(1, excess / room);
        for (let o = 0; o < 8; o++) { const i = t * 8 + o; if (dW[i] > 0 && gain[i] < CAP) gain[i] += share * (CAP - gain[i]); }
        excess = Math.max(0, excess - room);
      }
      if (tParent[t] >= 0) up[t] = excess;
      else { lost += excess; for (let o = 0; o < 8; o++) all += tOwn[t * 8 + o] + tBelow[t * 8 + o]; }
    }
    kept = all ? 1 - lost / all : 1;
  }

  // ---- the numbers of the scripted flight and the checks ----
  let C = curve(2);
  let pop = 0, popAt = "", popEver = 0;
  const stats = { bytes: 0, requests: 0, typeBytes: 0, cpuMs: 0, dropped: 0 };   // dropped: requests given up for more urgent ones

  // ---- fetching ----
  let inflight = 0, lineFree = 0, failures = 0, asking: Promise<void> | null = null;
  // the line: bytes a second while requests are in flight, smoothed
  let rate = 0, rateAt = 0, rateBytes = 0;
  let ask: () => Promise<void> = async () => {};
  let took: (rec: Uint8Array, row: number) => void = () => {};
  let onProgress = (_in: number, _of: number) => {};
  let onOpen = () => {};
  const counted = new Uint8Array(nP), retryAt = new Float64Array(nT), seenAt = new Uint32Array(nP);
  /** Bytes from..to of a file (all of it when whole), read as they come: each(bytes, how many are in) after every
   *  part. With ?line= every response shares one line of LINE bytes a second. */
  async function stream(url: string, from: number, to: number, whole: boolean, signal?: AbortSignal, each?: (b: Uint8Array, n: number) => void) {
    const res = await fetch(url, { signal, ...(whole ? {} : { headers: { Range: `bytes=${from}-${to}` } }) });
    if (!res.ok || (!whole && res.status !== 206)) throw new Error(`${url}: HTTP ${res.status}`);
    stats.requests++;
    const out = new Uint8Array(to - from + 1), reader = res.body!.getReader();
    let at = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (at + value.length > out.length) throw new Error(`${url}: more bytes than asked for`);
      out.set(value, at); at += value.length; stats.bytes += value.length;
      each?.(out, at);
      if (LINE) {
        const now = performance.now();
        lineFree = Math.max(lineFree, now) + value.length / LINE * 1000;
        if (lineFree > now) await new Promise((r) => setTimeout(r, lineFree - now));
      }
    }
    if (at !== out.length) throw new Error(`${url}: ${at} bytes, ${out.length} expected`);
    return out;
  }
  // the next free slot: a slot not used, a new slab, or the slot of the page in least wanted from here
  let evictable: number[] | null = null;
  function place(P: V3): number {
    if (!free.length && !grow()) {
      if (!evictable) {
        evictable = [];
        for (let p = 0; p < nP; p++) if (state[p] === 2 && !listed[p] && wanted[p] !== stamp && wantedAhead[p] !== stamp) evictable.push(p);
        const k = (p: number) => pL[p] / Math.max(near2(pTile[p], P), NEAR);
        evictable.sort((a, c) => k(c) - k(a));   // the least wanted last
      }
      const p = evictable.pop();
      if (p === undefined) return -1;
      free.push(slot[p]); slot[p] = -1; state[p] = 0; resident -= pCount[p];
    }
    return free.pop()!;
  }
  function writeTypes(p: number, ty: Uint8Array, at: number) {
    const s = slot[p], n = pCount[p], part = new Uint8Array(Math.ceil(n / 4) * 4);   // a write is whole words: the slot has room
    part.set(ty.subarray(at, at + n));
    device.queue.writeBuffer(typeBufs[s >> 10], (s & (SLAB_PAGES - 1)) * PAGE_STARS, part);
  }
  type Request = { t: number; k0: number; k1: number; stop: AbortController };
  const requests = new Set<Request>();
  /** Pages k0..k1 of tile t: one request, a byte range of the tile's file unless it is the whole file. Each page goes
   *  to its slot as soon as its bytes are in, so the first page of a long request is not held up by the rest. */
  async function fetchRun(t: number, k0: number, k1: number) {
    inflight++;
    const url = tPath[t], whole = k0 === 0 && k1 === tPages[t] - 1, r: Request = { t, k0, k1, stop: new AbortController() };
    const from = k0 * PAGE_STARS * 16, to = Math.min(tCount[t], (k1 + 1) * PAGE_STARS) * 16 - 1;
    requests.add(r);
    let k = k0;   // the next page to come
    try {
      // the star types first, when a map wants them: a page is in once both are
      const ty = typesOn ? await stream(url + ".t", from / 16, (to + 1) / 16 - 1, whole, r.stop.signal) : null;
      if (ty) stats.typeBytes += ty.length;
      await stream(url + ".bin", from, to, whole, r.stop.signal, (rec, n) => {
        for (; k <= k1; k++) {
          const p = tFirst[t] + k, s = slot[p], at = (k - k0) * PAGE_STARS;
          if (n < (at + pCount[p]) * 16) break;
          device.queue.writeBuffer(slabs[s >> 10].stars, (s & (SLAB_PAGES - 1)) * PAGE_STARS * 16, rec, at * 16, pCount[p] * 16);
          if (ty) writeTypes(p, ty, at);
          state[p] = 2; resident += pCount[p];
          if (!counted[p]) { counted[p] = 1; took(rec.subarray(at * 16, (at + pCount[p]) * 16), tRow[t] + k * PAGE_STARS); }
        }
      });
      failures = 0;
    } catch (e) {
      for (; k <= k1; k++) { const p = tFirst[t] + k; free.push(slot[p]); slot[p] = -1; state[p] = 0; }   // those not in
      if (r.stop.signal.aborted) { stats.dropped++; return; }
      console.error(e);
      retryAt[t] = performance.now() + 1000 * 2 ** Math.min(failures, 5);
      // before the atlas opens, four failures in a row ask the reader to try again
      if (++failures >= 4 && !opened) asking ??= ask().then(() => { failures = 0; retryAt.fill(0); asking = null; });
    } finally { inflight--; requests.delete(r); }
  }
  function fetchMore(P: V3, flying: boolean) {
    if (asking) return;
    const now = performance.now();
    if (now - rateAt > 500) {
      if (inflight && rateAt) rate = rate ? rate * 0.7 + 0.3 * (stats.bytes - rateBytes) / ((now - rateAt) / 1000) : (stats.bytes - rateBytes) / ((now - rateAt) / 1000);
      rateAt = now; rateBytes = stats.bytes;
    }
    // in order: on a flight, its end's cut first; else what is wanted here and ahead, merged by how bright it can look
    let i = 0, j = 0;
    const next = (): number => {
      if (!opened) return i < openPages ? cutP[i++] : -1;   // before it opens, only what it opens on
      if (flying) return j < nAhead ? aheadP[j++] : i < nCut ? cutP[i++] : -1;
      if (i < nCut && (j >= nAhead || cutK[i] >= aheadK[j])) return cutP[i++];
      return j < nAhead ? aheadP[j++] : -1;
    };
    // a page that comes soon in either order (see RUN and WINDOW) goes in one request with the page before it in its
    // tile. Before the atlas opens every page it opens on is soon: all of them are wanted before anything shows
    const ahead = Math.max(WINDOW, Math.min(1024, Math.round(rate / (PAGE_STARS * 16))));
    const run = opened ? Math.max(2, Math.min(RUN, Math.round(rate / AT_ONCE / (PAGE_STARS * 16)))) : RUN;
    const soon = (p: number) => (wanted[p] === stamp && rank[p] < Math.max(i + ahead, opened ? 0 : openPages)) || (wantedAhead[p] === stamp && rankAhead[p] < j + ahead);
    // a request in flight none of whose pages still to come is among the first AT_ONCE * RUN pages not yet in, in the
    // order as it is now, is given up: when a flight starts the line goes to its end at once, not after the requests
    // made for where it started. Requests made in order are always among them
    if (inflight === AT_ONCE) {
      let n = 0, p = next();
      for (; p >= 0; p = next()) {
        if (state[p] === 2) continue;
        if (++n > AT_ONCE * RUN) break;
        if (state[p] === 1) seenAt[p] = stamp;
      }
      if (p >= 0) for (const r of requests) {
        let urgent = false;
        for (let k = r.k0; k <= r.k1; k++) if (state[tFirst[r.t] + k] === 1 && seenAt[tFirst[r.t] + k] === stamp) urgent = true;
        if (!urgent) r.stop.abort();
      }
      i = j = 0;
      return;   // their slots are free when they have stopped
    }
    for (let p = next(); p >= 0 && inflight < AT_ONCE; p = next()) {
      const t = pTile[p];
      if (state[p] || retryAt[t] > now) continue;
      // this page and those after it in its tile that are wanted soon and not here, in one request
      let k1 = pK[p];
      while (k1 + 1 < tPages[t] && k1 + 1 - pK[p] < run && !state[tFirst[t] + k1 + 1] && soon(tFirst[t] + k1 + 1)) k1++;
      let k = pK[p];
      for (; k <= k1; k++) { const s = place(P); if (s < 0) break; slot[tFirst[t] + k] = s; state[tFirst[t] + k] = 1; }
      if (k === pK[p]) return;   // no room
      void fetchRun(t, pK[p], k - 1);
    }
  }

  // ---- once a frame ----
  const dot = (a: V3, c: V3) => a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
  const plane = (f: V3, m: number, s: V3, k: number): V3 => {
    const n: V3 = [f[0] * m - s[0] * k, f[1] * m - s[1] * k, f[2] * m - s[2] * k], l = Math.hypot(...n) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  /** How bright a page's brightest star is from P, in the frame's display units. */
  const bOf = (p: number, P: V3, exposure: number) => {
    const x = pAt[p * 3] - P[0], y = pAt[p * 3 + 1] - P[1], z = pAt[p * 3 + 2] - P[2];
    return pL[p] * 100 / Math.max(x * x + y * y + z * z, 1e-12) * exposure;
  };
  const show = (u: number) => C.at[cell(u)];
  let checking = false;
  const vis = new Int32Array(nT);   // +frame: the tile was found in view that frame, -frame: out of it
  function update(v: View) {
    const t0 = performance.now();
    if (C.tone !== v.tone) C = curve(v.tone);
    stamp++; evictable = null;
    const P = v.pos, rate = Math.pow(FADE, Math.min(v.dt, 0.1) * 60);
    nCut = cut(P, v.limit, cutP, cutK);
    cutStars = 0;
    for (let k = 0; k < nCut; k++) { wanted[cutP[k]] = stamp; rank[cutP[k]] = k; cutStars += pCount[cutP[k]]; }
    nAhead = v.ahead ? cut(v.ahead, v.limit, aheadP, aheadK) : 0;
    for (let k = 0; k < nAhead; k++) { wantedAhead[aheadP[k]] = stamp; rankAhead[aheadP[k]] = k; }
    // the atlas opens once the first OPEN stars of the cut are all in
    if (!opened) {
      let s = 0, inn = 0, k = 0;
      const first = Math.min(OPEN, v.limit, totalStars);
      for (; k < nCut && s < first; k++) { s += pCount[cutP[k]]; if (state[cutP[k]] === 2) inn += pCount[cutP[k]]; }
      openPages = k;
      onProgress(Math.min(inn, first), first);
      if (inn >= s) { opened = true; onOpen(); }
    }
    // weights: up toward 1 while wanted and in, down and out when not. A page comes in and goes out where its brightest
    // star shows as one step at most, and at 1/64 at most, so a page of stars too faint to see one by one, which may
    // still show as glow together, comes and goes gradually too
    const next: number[] = [];
    let popNow = 0, popWhy = "";
    for (const p of drawnList) {
      wWas[p] = w[p];
      if (wanted[p] === stamp && state[p] === 2) { w[p] = Math.min(1, w[p] * rate); next.push(p); continue; }
      w[p] /= rate;
      const b = bOf(p, P, v.exposure);
      let most = 1; for (let o = 0; o < 8; o++) most = Math.max(most, G[p * 8 + o]);
      if (w[p] > Math.min(1 / 64, C.one / (b * most)) && w[p] > 1e-12) { next.push(p); continue; }
      listed[p] = 0;
      const v0 = show(Math.log(b * wWas[p] * most));
      if (v0 > popNow) { popNow = v0; popWhy = `page ${p} out`; }
    }
    for (let k = 0; k < nCut; k++) {
      const p = cutP[k];
      if (listed[p] || state[p] !== 2) continue;
      const b = bOf(p, P, v.exposure);
      w[p] = Math.min(1 / 64, C.one / b); wWas[p] = -1; G.fill(1, p * 8, p * 8 + 8); listed[p] = 1; next.push(p);
      const v0 = show(Math.log(b * w[p]));
      if (v0 > popNow) { popNow = v0; popWhy = `page ${p} in`; }
    }
    drawnList = next;
    // gains, and each page's shown light moving toward its weight times its octant's gain by at most the fade's ratio
    // a frame: so a change in what carries the light (a child taking it over from its parent) is not a jump either
    gains();
    drawn = 0;
    for (const p of drawnList) {
      drawn += pCount[p];
      if (wWas[p] < 0) continue;   // came in this frame, at gain 1
      const t = pTile[p], u = Math.log(bOf(p, P, v.exposure));
      for (let o = 0; o < 8; o++) {
        if (!(pLight[p * 8 + o] > 0)) continue;
        const i = p * 8 + o, aim = w[p] * gain[t * 8 + o], was = wWas[p] * G[i];
        const E = Math.min(Math.max(aim, was / rate), was * rate);
        G[i] = E / w[p];
        // pop: no star of this octant (none brighter than the page's brightest) changes by more than this change of
        // log light times the steepest the curve is below the brighter of the two
        const d = Math.abs(Math.log(E / was));
        if (d > 1e-9) { const v0 = d * C.steep[cell(u + Math.log(Math.max(E, was)))]; if (v0 > popNow) { popNow = v0; popWhy = `page ${p} octant ${o}`; } }
      }
    }
    const pp = popNow / 60 / Math.max(Math.min(v.dt, 0.1), 1 / 240);
    if (pp > pop) { pop = pp; popAt = popWhy; }
    popEver = Math.max(popEver, pp);
    // the lists: the pages of tiles in view first, so a frame draws those and the black holes' pictures all of them.
    // In view: within the field of view and 140 px past it (a star's glow), or near enough for a star to be a sprite
    const mY = v.tanY * (1 + 280 / v.H), mX = v.tanY * (v.W / v.H) * (1 + 280 / v.W);
    const planes = [plane(v.f, mX, v.r, 1), plane(v.f, mX, v.r, -1), plane(v.f, mY, v.u, 1), plane(v.f, mY, v.u, -1)];
    const inView = (t: number) => {
      if (v.smear) return true;
      const rel: V3 = [tC[t * 3] - P[0], tC[t * 3 + 1] - P[1], tC[t * 3 + 2] - P[2]], R = tHalf[t] * Math.sqrt(3);
      if (dot(rel, rel) <= R * R || near2(t, P) < 10 * pL[tFirst[t]]) return true;   // 10: SPRITE_FADE
      return planes.every((n) => dot(n, rel) >= -R);
    };
    const lim = checking ? -C.lim : C.lim;
    const fill = (s: number, n: number, p: number) => {
      const at = n * ENTRY, u = new Uint32Array(lists[s], at, 16), f = new Float32Array(lists[s], at, 16);
      if (p < 0) { u[0] = 0; u[1] = 1; u[2] = sunRow; f[3] = 1; f[4] = f[5] = f[6] = 0; f[7] = lim; f.fill(1, 8, 16); return; }
      const t = pTile[p], q = slot[p];
      u[0] = (q & (SLAB_PAGES - 1)) * PAGE_STARS; u[1] = pCount[p]; u[2] = tRow[t] + pK[p] * PAGE_STARS; f[3] = w[p];
      f[4] = tC[t * 3]; f[5] = tC[t * 3 + 1]; f[6] = tC[t * 3 + 2]; f[7] = lim;
      for (let o = 0; o < 8; o++) f[8 + o] = G[p * 8 + o];
    };
    const ins: number[][] = slabs.map(() => []), outs: number[][] = slabs.map(() => []);
    for (const p of drawnList) {
      const t = pTile[p];
      if (Math.abs(vis[t]) !== stamp) vis[t] = inView(t) ? stamp : -stamp;
      (vis[t] > 0 ? ins : outs)[slot[p] >> 10].push(p);
    }
    // in tile order: stars next to each other in a dispatch land near each other on screen, which the atomic adds
    // of the splat are faster for (#100, step 2: up to 2.5 times inside the disc)
    slabs.forEach((s, k) => {
      ins[k].sort((a, c) => a - c); outs[k].sort((a, c) => a - c);
      let n = 0;
      if (k === 0) fill(0, n++, -1);
      for (const p of ins[k]) fill(k, n++, p);
      s.inView = n;
      for (const p of outs[k]) fill(k, n++, p);
      s.entries = n;
    });
    fetchMore(P, v.flying);
    stats.cpuMs = stats.cpuMs * 0.95 + (performance.now() - t0) * 0.05;
  }

  /** The tile a row of tile order is in, or -1. */
  function tileAt(row: number) {
    let lo = 0, hi = nT - 1;
    if (row < tRow[0] || row >= tRow[nT - 1] + tCount[nT - 1]) return -1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (tRow[m] <= row) lo = m; else hi = m - 1; }
    return lo;
  }

  return {
    slabs, trees, totalStars,
    /** stars in the page lists */
    get drawn() { return drawn; },
    /** stars in the cut */
    get cutStars() { return cutStars; },
    /** stars in the slabs */
    get resident() { return resident; },
    get opened() { return opened; },
    /** the share of the light the gains could place, at the top of the trees */
    get kept() { return kept; },
    get stats() { return stats; },
    /** the largest pop since resetPop (of 255, scaled to 1/60 s), and which page and octant made it */
    get pop() { return { pop, at: popAt, ever: popEver }; },
    resetPop() { pop = 0; popAt = ""; },
    get inflight() { return inflight; },
    /** the line, bytes a second, as measured */
    get rate() { return rate; },
    /** the picture check: the splat notes the largest gains it shows (LIGHT_EXTRA) */
    set checking(c: boolean) { checking = c; },
    /** the brightness, in the frame's display units, past which no gain lifts a star */
    get lim() { return C.lim; },
    /** the cut from where the camera is: all its pages in, faded in, and nothing else drawn */
    get settled() {
      for (let k = 0; k < nCut; k++) { const p = cutP[k]; if (state[p] !== 2 || !listed[p] || w[p] < 1) return false; }
      return drawnList.length === nCut;
    },
    /** When a flight ends: of the pages the cut wants that are not yet in, how bright the brightest star should show
     *  (of 255), which page that is, how many pages and their bytes; and of those in but still fading in, the most
     *  one's brightest star still lacks. */
    late(P: V3, exposure: number) {
      let late = 0, fading = 0, pages = 0, bytes = 0, at = "";
      for (let k = 0; k < nCut; k++) {
        const p = cutP[k];
        if (state[p] === 2 && listed[p] && w[p] >= 1) continue;
        const b = bOf(p, P, exposure), full = show(Math.log(b));
        if (state[p] === 2) { fading = Math.max(fading, full - (listed[p] ? show(Math.log(b * w[p])) : 0)); continue; }
        pages++; bytes += pCount[p] * 16;
        if (full > late) { late = full; at = `page ${p} (tile ${tPath[pTile[p]].split("/").pop()}, ${k} of ${nCut} in the cut, ${Math.sqrt((pAt[p * 3] - P[0]) ** 2 + (pAt[p * 3 + 1] - P[1]) ** 2 + (pAt[p * 3 + 2] - P[2]) ** 2).toFixed(1)} pc off)`; }
      }
      return { late, fading, pages, bytes, at };
    },
    /** The brightest of the pages' brightest stars about d parsecs from the Sun (within a tenth): the scripted
     *  flight's star "about 1,000 pc off". */
    starNear(d: number): V3 | null {
      let best = -1;
      for (let p = 0; p < nP; p++) {
        const r = Math.hypot(pAt[p * 3], pAt[p * 3 + 1], pAt[p * 3 + 2]);
        if (Math.abs(r - d) < d * 0.1 && (best < 0 || pL[p] > pL[best])) best = p;
      }
      return best < 0 ? null : [pAt[best * 3], pAt[best * 3 + 1], pAt[best * 3 + 2]];
    },
    /** The stars of a page as it first comes (the charts); the opening's progress; the atlas opens; and the question
     *  to ask when the stars stop coming before it opens. */
    hooks(h: { took: (rec: Uint8Array, row: number) => void; progress: (inn: number, of: number) => void; open: () => void; ask: () => Promise<void> }) {
      took = h.took; onProgress = h.progress; onOpen = h.open; ask = h.ask;
    },
    update,
    /** true while the black holes' pictures of the sky all round are drawn: they want every page, not those in view */
    whole: false,
    /** Before a frame's passes: the lists go to the GPU. */
    flush() { slabs.forEach((s, k) => { if (s.entries) device.queue.writeBuffer(s.list, 0, lists[k], 0, s.entries * ENTRY); }); },
    /** One star pass: the pipeline over every slab's list, one dispatch each. */
    dispatch(cp: GPUComputePassEncoder, pipe: GPUComputePipeline, group: (s: Slab) => GPUBindGroup) {
      cp.setPipeline(pipe);
      for (const s of slabs) {
        const n = this.whole ? s.entries : s.inView;
        if (n) { cp.setBindGroup(0, group(s)); cp.dispatchWorkgroups(n * (PAGE_STARS / 256)); }
      }
    },
    /** Where the record of a row of tile order is on the GPU, if it is there. */
    locate(row: number): [GPUBuffer, number] | null {
      if (row === sunRow) return [slabs[0].stars, 0];
      const t = tileAt(row);
      if (t < 0) return null;
      const k = row - tRow[t], p = tFirst[t] + Math.floor(k / PAGE_STARS);
      if (state[p] !== 2) return null;
      const s = slot[p];
      return [slabs[s >> 10].stars, ((s & (SLAB_PAGES - 1)) * PAGE_STARS + (k % PAGE_STARS)) * 16];
    },
    /** The star types (#67) of every page in, at the same places in a buffer beside each slab; pages that come later
     *  bring theirs. */
    async loadTypes(progress: (share: number) => void) {
      if (!b.types) throw new Error("this build has no star types");
      typeBufs = slabs.map(() => typeBuffer());
      typesOn = true;
      const runs: [number, number, number][] = [];
      for (let t = 0; t < nT; t++) {
        for (let k = 0; k < tPages[t];) {
          if (state[tFirst[t] + k] !== 2) { k++; continue; }
          let e = k; while (e + 1 < tPages[t] && state[tFirst[t] + e + 1] === 2) e++;
          runs.push([t, k, e]); k = e + 1;
        }
      }
      let done = 0, next = 0;
      const one = async ([t, k0, k1]: [number, number, number]) => {
        const from = k0 * PAGE_STARS, to = Math.min(tCount[t], (k1 + 1) * PAGE_STARS) - 1;
        const ty = await stream(tPath[t] + ".t", from, to, k0 === 0 && k1 === tPages[t] - 1);
        stats.typeBytes += ty.length;
        for (let k = k0; k <= k1; k++) if (state[tFirst[t] + k] === 2) writeTypes(tFirst[t] + k, ty, (k - k0) * PAGE_STARS);
        progress(++done / Math.max(1, runs.length));
      };
      try {
        await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (next < runs.length) await one(runs[next++]); }));
      } catch (e) { typesOn = false; typeBufs.forEach((x) => x.destroy()); typeBufs = []; throw e; }
      slabs.forEach((s, k) => { s.types = typeBufs[k]; });   // slot 0, the Sun: 0, main sequence without dust, as in the file
    },
  };
}
