// 1.4 (#100): the streaming engine, behind ?stars=tiles. The stars come as tiles of an octree (pipeline/build_tiles.py),
// each read and drawn in pages of 8,192 stars. Pages are held on the GPU in slabs of 1,024 pages (128 MiB, the largest
// buffer every WebGPU device binds) and drawn through a page list per slab: the star passes read entry t >> 13 of the
// list and star t & 8191 of that page, one dispatch per slab.
//
// What is drawn is the cut: pages in priority order until the star budget is full. A page's priority is how bright
// its brightest star could look from the camera: that star's luminosity over the squared distance to the nearest point
// of its tile's cube. A tile's pages go in order, and a child comes after its parent's last page. So the cut depends on
// where the camera is, never on where it looks. Every page of every tile that holds the camera (the camera's path) is
// always in the cut, whatever the budget: the budget steers what is past that.
//
// The light of the stars left out is the light map's (build_tiles.py, MAP): each tile's file starts with the summed
// light of the catalogued stars in its cube, its own and all below, cell by cell of a grid over the cube. A tile that is
// in shows its drawn stars, each as bright as it is, and for each cell the map's light less that of the stars it draws
// there (the remainder, worked out here as pages come and go; lightmap.ts draws it). A map is in once it is here (it
// comes with its tile's first page) and its parent's is in, and it stays: where a child's map is in, the child shows
// that octant. Its weight fades in, which moves the octant's light from the parent's map to the child's, so the light of
// the octant holds through the takeover and every star is counted once. No page is drawn brighter than its tile's map
// is in, and no map brighter than its parent's, so a remainder is never less than nothing.
//
// The kept picture (still.ts): while the camera rests, the pages past the cut, in view, brightest first, are drawn too,
// with what the frame has left of its budget. They come in batches (staged): a batch's pages fade in together at one
// weight, drawn into the frame's light, while lightmap.ts takes the batch's part of each cell off the map's light at
// that weight, so a fading batch costs no work here once its tiles' parts are worked out (a few tiles a frame, before
// it fades in). In full, the batch is drawn once more into the kept picture (baked) and leaves the lists; the picture is
// added to every frame after. A baked page counts as drawn in its tile's map: its light is kept apart, by cell (the
// picture's part), and lightmap.ts takes it off the map's light where the picture covers the cell, at the picture's
// weight. So when the picture fades out, its stars' light goes back to the maps cell by cell, with no work here. Its
// pages are fetched only once every page of the cut is in, within a limit for one resting place (?keep=, MB) and one
// for the visit (?visit=, MB; a page fetched before in the visit counts once), and not at all where the browser has
// been asked to save data.
//
// Pages are fetched as the cut wants them, by byte range, the cut for where the camera is going first. A page that
// comes in fades in from where its brightest star shows as one step of 255, and one that leaves fades out the same way;
// its light leaves the remainder as it comes in and goes back to it as it goes. A page no longer wanted stays in its
// slot, undrawn, until the room is needed.
//
// More than one tree (the Measured stars, and later the Estimated ones) can be on at once: the cut, the maps and the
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
const ENTRY = 16;                          // bytes of a page list entry, see PAGED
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
const FADE = 1.17;                         // a page's shown light changes by at most this ratio in 1/60 s
const NEAR = 1e-6;                         // inside a tile's cube: ranked as if its star were this far off, squared
// A cell's remainder below this share of its map's light (at the map's weight) is rounding, not stars: the map's half
// floats hold a bin to 2^-11, and a parent's cell less its child's eight to twice that
const ROUNDING = 2 ** -9;
const CHUNK = 256;                         // map cells on the GPU go in chunks of this many, one workgroup each
// the kept picture's fetching: at most this many bytes for one resting place (?keep=, MB) and for the whole visit (?visit=,
// MB, a page counted once however often it comes); none at all when the browser is asked to save data
const KEEP_BYTES = (Number(params.get("keep")) || 256) * 1048576;
const VISIT_BYTES = (Number(params.get("visit")) || 1024) * 1048576;
const SAVE_DATA = !!(navigator as unknown as { connection?: { saveData?: boolean } }).connection?.saveData || params.get("savedata") === "1";

type V3 = [number, number, number];
export type Tile = {
  path: string; parent: number; octant: number; level: number; children: number;
  count: number; firstPage: number; row: number; centre: V3; half: number;
};
export type Index = {
  version: number; stars: number; firstRow: number; pages: number; tiles: Tile[];
  grid: number; bins: number;            // the light maps: cells a side, colour bins (build_tiles.py, MAP)
  mapCells: Uint32Array; mapBytes: Uint32Array; mapScale: Float32Array;   // per tile: its map's cells, bytes, scale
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
  if (version < 3 || pb < 48 || head < 80 || tb < 92) throw new Error(`a tile index of version ${version}: the viewer needs version 3, which carries each tile's light map`);
  if (pageStars !== PAGE_STARS) throw new Error(`tiles in pages of ${pageStars}, the viewer draws pages of ${PAGE_STARS}`);
  const stars = Number(v.getBigUint64(32, true)), firstRow = Number(v.getBigUint64(40, true));
  const lo: V3 = [f(48), f(52), f(56)], side = f(60);
  const tiles: Tile[] = [], own = new Float32Array(nt * 8), below = new Float32Array(nt * 8);
  const grid = u(72), bins = u(76), mapCells = new Uint32Array(nt), mapBytes = new Uint32Array(nt), mapScale = new Float32Array(nt);
  if (grid < 2 || grid > 32 || grid % 2 || bins < 1 || bins > 8) throw new Error(`light maps of ${grid} cells a side in ${bins} bins: the viewer reads 2 to 32 (even) in at most 8`);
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
    mapCells[i] = u(o + 80); mapBytes[i] = u(o + 84); mapScale[i] = f(o + 88);
    row += count;
  }
  const brightest = new Uint32Array(np), pageLight = new Float32Array(np * 8), at = new Float32Array(np * 3);
  for (let k = 0; k < np; k++) {
    const o = head + nt * tb + k * pb;
    brightest[k] = u(o);
    for (let j = 0; j < 8; j++) pageLight[k * 8 + j] = f(o + 4 + j * 4);
    for (let j = 0; j < 3; j++) at[k * 3 + j] = f(o + 36 + j * 4);
  }
  return { version, stars, firstRow, pages: np, tiles, brightest, pageLight, at, own, below, grid, bins, mapCells, mapBytes, mapScale };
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
// One entry a page: where it starts in its slab, how many stars, its first row, its weight (the fade). A star's light
// is its own times the weight
const PAGED = /* wgsl */`
struct Page { start: u32, count: u32, row: u32, weight: f32 };
@group(0) @binding(8) var<storage, read> pages: array<Page>;
`;
function swap(code: string, from: string, to: string, times: number) {
  const n = code.split(from).length - 1;
  if (n !== times) throw new Error(`The tiles no longer fit the star shader: ${n} of ${JSON.stringify(from.trim().slice(0, 60))} in it, ${times} expected (tiles.ts)`);
  return code.split(from).join(to);
}
const STARS_AT = "@group(0) @binding(1) var<storage, read> stars: array<Star>;";
const LIGHT = "pow(10.0, -0.4 * M) * 100.0";
/** main.ts's SPLAT, reading through a page list: i is the star's row in tile order, slot its place in the slab. A
 *  star's light is its own times its page's weight. */
export function pagedSplat(code: string) {
  code = swap(code, STARS_AT, STARS_AT + PAGED, 1);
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
  let st = stars[slot];`, 1);
  return swap(code, LIGHT, LIGHT + " * pages[e].weight", 3);
}
/** main.ts's PICK through a page list: it finds the row in tile order, and weighs a star as it is drawn. */
export function pagedPick(code: string) {
  code = swap(code, STARS_AT, STARS_AT + PAGED, 1);
  code = swap(code, `fn score(i: u32) -> f32 {
  let st = stars[i];`, `fn score(slot: u32, e: u32) -> f32 {
  let st = stars[slot];`, 1);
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
  return swap(code, LIGHT, LIGHT + " * pages[e].weight", 1);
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
type Curve = { tone: number; at: Float32Array; one: number };
export function curve(tone: number): Curve {
  const at = new Float32Array(NU + 1);
  for (let i = 0; i <= NU; i++) at[i] = shownOf(tone, Math.exp(U0 + i * DU));
  const first = (v: number) => { let i = 0; while (i < NU && at[i] < v) i++; return Math.exp(U0 + i * DU); };
  return { tone, at, one: first(1) };
}
const cell = (u: number) => Math.max(0, Math.min(NU, Math.ceil((u - U0) / DU)));

// ---------- the pool ----------
export type Slab = {
  stars: GPUBuffer; list: GPUBuffer; types: GPUBuffer | null;
  pages: number;                         // page slots
  entries: number;                       // entries in its list: every page drawn
  inView: number;                        // the first this many are the pages of tiles in view: what a frame draws
  // the kept picture's lists (still.ts): pages fading in toward it, drawn into the frame's light; pages drawn into the
  // picture this frame; and the pages in the picture that are here and in view, for picking
  stage: GPUBuffer; bake: GPUBuffer; kept: GPUBuffer;
  staged: number; baking: number; keptN: number;
};
export type Lists = "frame" | "stage" | "bake" | "kept";
/** What the kept picture (still.ts) lets the pages do this frame. */
export type Keep = {
  fill: boolean;                         // at rest, facing the picture's way, in full: pages past the cut may go into it
  rebake: boolean;                       // a picture for a new direction is being drawn: the baked pages go into it again
  a: number;                             // the picture's weight: 1 in full, toward 0 as it fades out
  allowance: number;                     // stars that may be staged at once, and drawn into a picture this frame
  drop: boolean;                         // the picture is gone: its pages are drawn no more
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
  keep: Keep;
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
  const tKid = new Int32Array(nT * 8).fill(-1);
  const tKids: number[][] = [], tPath: string[] = [];
  const tOct = new Uint8Array(nT), tMapBytes = new Uint32Array(nT), tMapCells = new Uint32Array(nT), tScale = new Float32Array(nT), tGrid = new Uint8Array(nT), tBins = new Uint8Array(nT);
  const pTile = new Int32Array(nP), pK = new Int32Array(nP), pCount = new Int32Array(nP), pL = new Float64Array(nP);
  const pAt = new Float64Array(nP * 3);
  const roots: number[] = [];
  trees.forEach((tr, j) => {
    const ix = tr.index;
    ix.tiles.forEach((t, i) => {
      const g = tile0[j] + i, first = page0[j] + t.firstPage, n = Math.ceil(t.count / PAGE_STARS);
      tParent[g] = t.parent < 0 ? -1 : tile0[j] + t.parent; tFirst[g] = first; tPages[g] = n; tCount[g] = t.count;
      tTree[g] = j; tRow[g] = t.row; tC.set(t.centre, g * 3); tHalf[g] = t.half; tPath.push(tr.dir + t.path); tKids.push([]);
      if (t.parent < 0) roots.push(g); else { tKids[tParent[g]].push(g); tKid[tParent[g] * 8 + t.octant] = g; }
      tOct[g] = t.octant; tMapBytes[g] = ix.mapBytes[i]; tMapCells[g] = ix.mapCells[i]; tScale[g] = ix.mapScale[i]; tGrid[g] = ix.grid; tBins[g] = ix.bins;
      for (let k = 0; k < n; k++) { pTile[first + k] = g; pK[first + k] = k; pCount[first + k] = Math.min(PAGE_STARS, t.count - k * PAGE_STARS); }
    });
    for (let k = 0; k < ix.pages; k++) {
      const p = page0[j] + k;
      pL[p] = Math.pow(10, -0.4 * ((ix.brightest[k] & 0xffff) / 1000 - 15));
      for (let a = 0; a < 3; a++) pAt[p * 3 + a] = ix.at[k * 3 + a];
    }
  });
  const totalStars = trees.reduce((s, t) => s + t.index.stars, 0);

  // ---- slabs and slots: slot s is page s & 1023 of slab s >> 10; slot 0 is the Sun's ----
  const slabs: Slab[] = [], lists: ArrayBuffer[] = [], free: number[] = [];
  const more: Record<"stage" | "bake" | "kept", ArrayBuffer[]> = { stage: [], bake: [], kept: [] };
  const slot = new Int32Array(nP).fill(-1);
  const state = new Uint8Array(nP);        // 0 not here, 1 on its way, 2 in its slot
  let typesOn = false, typeBufs: GPUBuffer[] = [];
  const typeBuffer = () => device.createBuffer({ size: SLAB_PAGES * PAGE_STARS, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  function grow() {
    if (slabs.length >= SLABS) return false;
    const s = slabs.length;
    const list = () => device.createBuffer({ size: SLAB_PAGES * ENTRY, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    slabs.push({
      stars: device.createBuffer({ size: SLAB_PAGES * PAGE_STARS * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC }),
      list: list(), types: null, pages: SLAB_PAGES, entries: 0, inView: 0,
      stage: list(), bake: list(), kept: list(), staged: 0, baking: 0, keptN: 0,
    });
    lists.push(new ArrayBuffer(SLAB_PAGES * ENTRY));
    for (const k of ["stage", "bake", "kept"] as const) more[k].push(new ArrayBuffer(SLAB_PAGES * ENTRY));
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
  const H = heap(nP + 1), d2 = new Float64Array(nT), d2At = new Uint32Array(nT), pathAt = new Uint32Array(nT);
  let cuts = 0;
  /** The tiles that hold P, from the root down: the camera's path. */
  function pathOf(P: V3) {
    const out: number[] = [];
    for (const r of roots) {
      if (!on[tTree[r]] || near2(r, P) > 0) continue;
      for (let t = r; t >= 0;) {
        out.push(t);
        const o = (P[0] > tC[t * 3] ? 1 : 0) | (P[1] > tC[t * 3 + 1] ? 2 : 0) | (P[2] > tC[t * 3 + 2] ? 4 : 0);
        t = tKid[t * 8 + o];
      }
    }
    return out;
  }
  /** The pages of the cut from P for a budget of stars, in order, into out, their keys into keys: how many. Every page
   *  of the camera's path is in whatever the budget; no more pages than the slabs can hold, the Sun's slot apart. */
  function cut(P: V3, limit: number, out: Int32Array, keys: Float64Array) {
    H.clear(); cuts++;
    let pathLeft = 0;
    for (const t of pathOf(P)) { pathAt[t] = cuts; pathLeft += tPages[t]; }
    const key = (p: number) => {
      const t = pTile[p];
      if (d2At[t] !== cuts) { d2At[t] = cuts; d2[t] = Math.max(near2(t, P), NEAR); }
      return pL[p] / d2[t];
    };
    for (const r of roots) if (on[tTree[r]] && tPages[r]) H.push(key(tFirst[r]), tFirst[r]);
    let n = 0, stars = 0;
    while (H.n) {
      const k = H.top, p = H.pop(), t = pTile[p], path = pathAt[t] === cuts;
      if (n === SLABS * SLAB_PAGES - 1) break;
      if (n && stars + pCount[p] > limit && !path) { if (!pathLeft) break; continue; }   // full: only the path still goes in
      if (path) pathLeft--;
      out[n] = p; keys[n++] = k; stars += pCount[p];
      if (pK[p] + 1 < tPages[t]) H.push(Math.min(k, key(p + 1)), p + 1);
      else for (const c of tKids[t]) if (tPages[c]) H.push(Math.min(k, key(tFirst[c])), tFirst[c]);
    }
    return n;
  }
  /** Every page in the cut's order from P, with no budget: the order the kept picture fills in. */
  function orderAll(P: V3) {
    H.clear(); cuts++;
    const key = (p: number) => {
      const t = pTile[p];
      if (d2At[t] !== cuts) { d2At[t] = cuts; d2[t] = Math.max(near2(t, P), NEAR); }
      return pL[p] / d2[t];
    };
    for (const r of roots) if (on[tTree[r]] && tPages[r]) H.push(key(tFirst[r]), tFirst[r]);
    const out: number[] = [];
    while (H.n) {
      const k = H.top, p = H.pop(), t = pTile[p];
      out.push(p);
      if (pK[p] + 1 < tPages[t]) H.push(Math.min(k, key(p + 1)), p + 1);
      else for (const c of tKids[t]) if (tPages[c]) H.push(Math.min(k, key(tFirst[c])), tFirst[c]);
    }
    return Int32Array.from(out);
  }
  const cutP = new Int32Array(nP), cutK = new Float64Array(nP), aheadP = new Int32Array(nP), aheadK = new Float64Array(nP);
  let nCut = 0, nAhead = 0, cutStars = 0, openPages = 0;
  const wanted = new Uint32Array(nP), wantedAhead = new Uint32Array(nP);   // the frame a page was last in each cut
  const rank = new Int32Array(nP), rankAhead = new Int32Array(nP);         // and its place in that cut's order
  let stamp = 0;

  // ---- what is drawn: the pages' weights ----
  const listed = new Uint8Array(nP), w = new Float32Array(nP), wWas = new Float32Array(nP);
  let drawnList: number[] = [];
  let drawn = 0, resident = 0, opened = false;
  // ---- the kept picture's pages (still.ts) ----
  // staged: in the batch fading in toward the picture, drawn by the stage lists; baked: in the picture. fillWant: the
  // frame the page was last wanted for the picture. The cut may list a baked page, at its weight times what the picture
  // does not show of it (1 - a), so it is never counted twice
  const staged = new Uint8Array(nP), baked = new Uint8Array(nP), fillWant = new Uint32Array(nP), rebaked = new Uint8Array(nP);
  let fillOrder = new Int32Array(0), fillFrom: V3 | null = null, keepA = 0, nStaged = 0, nBaked = 0, bakedStars = 0;
  // the batch fading in toward the picture: its pages, its weight (ws), its brightest star's brightness, the frame it began
  // sGPU: the weight the maps take its part off at; sHold: baked, and its tiles' parts not yet the picture's (the maps
  // then take it off in full)
  let batch: number[] = [], ws = 0, batchB = 0, batchCell = 0, batchFrame = 0, sGPU = 0, sHold = false;
  // tiles whose parts (S, K) changed while the weight they are drawn at is nothing: worked out a few a frame
  const lazy = new Uint8Array(nT);
  let restBytes = 0, visitBytes = 0, keepComplete = false, rebakeLeft = 0, rebaking = false;
  const visited = new Uint8Array(nP);      // fetched once this visit: costs nothing more from the visit's limit
  let bakeNow: number[] = [];
  /** A page's weight as drawn by the lists: a baked page the cut lists shows what the picture does not. */
  const ew = (p: number) => baked[p] ? w[p] * (1 - keepA) : w[p];

  // ---- the light maps (build_tiles.py, MAP) ----
  // A tile's map, once its first page has brought it, stays here: cell numbers (rising), the light by bin, the light's
  // place. Each page in brings its own stars' light by cell and bin (sums), to take off its tile's map while it is drawn
  type TileMap = { n: number; cells: Uint16Array; L: Float32Array; pos: Float32Array; R: Float32Array; T: Float32Array;
    K: Float32Array | null;             // the kept picture's part of R, by cell and bin: its baked pages' light
    KT: number; KI: number;             // and the most of it in one cell, and that cell: for the pop as the picture fades
    S: Float32Array | null; ST: number; SI: number;   // the same for the batch fading in toward the picture
    up: Int32Array | null;              // each cell's cell in the parent's map (its octant of it), once both are here
    chunks: number[]; lit: number };     // its GPU chunks; cells with light left
  const maps: (TileMap | null)[] = new Array(nT).fill(null);
  type Sums = { keys: Int32Array; light: Float32Array; at: Int32Array | null };   // key: cell * bins + bin; at: its place in R
  const sums: (Sums | null)[] = new Array(nP).fill(null);
  const mw = new Float32Array(nT), mwWas = new Float32Array(nT);   // a map's weight: its tile's first page's, while that is drawn
  const dirty = new Uint8Array(nT);
  let scratch = new Float64Array(0);
  const half = (h: number) => {   // an IEEE half float
    const e = (h >> 10) & 31, m = h & 1023, s = h & 32768 ? -1 : 1;
    return e === 0 ? s * m * 2 ** -24 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * 2 ** (e - 15);
  };
  function readMap(t: number, b: Uint8Array) {
    const n = tMapCells[t], G = tGrid[t], B = tBins[t], v = new DataView(b.buffer, b.byteOffset, tMapBytes[t]);
    const cells = new Uint16Array(n), L = new Float32Array(n * 8), pos = new Float32Array(n * 3);
    const cs = 2 * tHalf[t] / G, lo = [0, 1, 2].map((a) => tC[t * 3 + a] - tHalf[t]);
    let h = 6 * n + (6 * n) % 2;
    for (let i = 0; i < n; i++) {
      const c = cells[i] = v.getUint16(2 * i, true), mask = b[2 * n + i], ijk = [Math.floor(c / (G * G)), Math.floor(c / G) % G, c % G];
      for (let k = 0; k < B; k++) if (mask >> k & 1) { L[i * 8 + k] = half(v.getUint16(h, true)) * tScale[t]; h += 2; }
      for (let a = 0; a < 3; a++) pos[i * 3 + a] = lo[a] + (ijk[a] + b[3 * n + i * 3 + a] / 255) * cs;
    }
    maps[t] = { n, cells, L, pos, R: new Float32Array(n * 8), T: new Float32Array(n), K: null, KT: 0, KI: 0, S: null, ST: 0, SI: 0, up: null, chunks: [], lit: 0 };
    dirty[t] = 1;
  }
  /** A page's stars' light by cell and bin of its tile's map, from its records. */
  function sumPage(p: number, rec: Uint8Array) {
    const t = pTile[p], G = tGrid[t], B = tBins[t], n = pCount[p], v = new DataView(rec.buffer, rec.byteOffset, n * 16);
    if (scratch.length < G * G * G * B) scratch = new Float64Array(G * G * G * B);
    const cs = 2 * tHalf[t] / G, lo = [0, 1, 2].map((a) => tC[t * 3 + a] - tHalf[t]), touched = new Int32Array(n);
    // a cell holds its upper faces, not its lower, as an octant does (build_tiles.py, cell_of)
    const cellOf = (x: number, a: number) => Math.min(G - 1, Math.max(0, Math.ceil((x - lo[a]) / cs) - 1));
    let m = 0;
    for (let s = 0; s < n; s++) {
      const o = s * 16, packed = v.getUint32(o + 12, true);
      const c = (cellOf(v.getFloat32(o, true), 0) * G + cellOf(v.getFloat32(o + 4, true), 1)) * G + cellOf(v.getFloat32(o + 8, true), 2);
      const key = c * B + ((((packed >>> 16) & 255) * B) >> 8);
      if (!scratch[key]) touched[m++] = key;
      scratch[key] += Math.pow(10, -0.4 * ((packed & 0xffff) / 1000 - 15));
    }
    const keys = touched.slice(0, m), light = new Float32Array(m);
    for (let i = 0; i < m; i++) { light[i] = scratch[keys[i]]; scratch[keys[i]] = 0; }
    sums[p] = { keys, light, at: null };
  }
  const find = (cells: Uint16Array, c: number) => {
    let lo = 0, hi = cells.length - 1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (cells[m] < c) lo = m + 1; else if (cells[m] > c) hi = m - 1; else return m; }
    return -1;
  };
  /** Where a page's sums go in its tile's map's cells. */
  function placeSums(p: number, M: TileMap) {
    const S = sums[p]!, B = tBins[pTile[p]];
    if (S.at) return S.at;
    S.at = new Int32Array(S.keys.length);
    for (let i = 0; i < S.keys.length; i++) {
      const c = find(M.cells, Math.floor(S.keys[i] / B));
      if (c < 0) throw new Error(`tile ${tPath[pTile[p]]}: a star in a cell its map does not have`);
      S.at[i] = c * 8 + S.keys[i] % B;
    }
    return S.at;
  }
  /** Each cell of a child's map: the cell of its parent's map it lies in (an even grid: each is in one octant). */
  function placeUp(c: number, M: TileMap) {
    if (M.up) return M.up;
    const P = maps[tParent[c]]!, G = tGrid[c], g = G / 2, oct = tOct[c];
    const off = [oct & 1 ? g : 0, oct & 2 ? g : 0, oct & 4 ? g : 0];
    M.up = new Int32Array(M.n);
    for (let j = 0; j < M.n; j++) {
      const id = M.cells[j], x = Math.floor(id / (G * G)), y = Math.floor(id / G) % G, z = id % G;
      const q = find(P.cells, ((off[0] + (x >> 1)) * G + off[1] + (y >> 1)) * G + off[2] + (z >> 1));
      if (q < 0) throw new Error(`tile ${tPath[c]}: light where its parent's map has none`);
      M.up[j] = q;
    }
    return M.up;
  }
  /** A tile's remainder: its map at its weight, less its drawn pages' light at theirs, less what its children in show
   *  at theirs. Below the map's rounding it is nothing. The baked pages' light is in R, and also in K: lightmap.ts
   *  takes K off where the picture covers the cell, so R less K is the remainder with the picture in full. */
  function remainder(t: number) {
    const M = maps[t]!, m = mw[t], R = M.R, L = M.L;
    for (let i = 0; i < R.length; i++) R[i] = m * L[i];
    let K: Float32Array | null = null, S: Float32Array | null = null;
    for (let p = tFirst[t]; p < tFirst[t] + tPages[t]; p++) {
      if (!sums[p]) continue;
      if (baked[p]) {
        const at = placeSums(p, M), light = sums[p]!.light;
        K ??= M.K && M.K.length === R.length ? M.K.fill(0) : new Float32Array(R.length);
        for (let i = 0; i < at.length; i++) K[at[i]] += light[i];
      } else if (staged[p]) {
        const at = placeSums(p, M), light = sums[p]!.light;
        S ??= M.S && M.S.length === R.length ? M.S.fill(0) : new Float32Array(R.length);
        for (let i = 0; i < at.length; i++) S[at[i]] += light[i];
      }
      const wp = listed[p] ? ew(p) : 0;
      if (!(wp > 0)) continue;
      const at = placeSums(p, M), light = sums[p]!.light;
      for (let i = 0; i < at.length; i++) R[at[i]] -= wp * light[i];
    }
    for (const c of tKids[t]) {
      const C = maps[c];
      if (!C || !(mw[c] > 0)) continue;
      const up = placeUp(c, C), mc = mw[c], Lc = C.L;
      for (let j = 0; j < C.n; j++) { const a = up[j] * 8, b = j * 8; for (let k = 0; k < 8; k++) R[a + k] -= mc * Lc[b + k]; }
    }
    let lit = 0, KT = 0, ST = 0;
    for (let i = 0; i < M.n; i++) {
      let T = 0, kt = 0, st = 0;
      for (let k = i * 8; k < i * 8 + 8; k++) {
        const r = ROUNDING * m * L[k];
        if (!(R[k] > r)) R[k] = 0;
        // the batch's part, then the picture's, of what is left: with both in full, what they leave below the rounding
        // is nothing (the picture's part takes it)
        if (S) { S[k] = Math.min(S[k], R[k]); st += S[k]; }
        if (K) { const left = R[k] - (S ? S[k] : 0); K[k] = left - K[k] > r ? K[k] : left; kt += K[k]; }
        else if (S && R[k] - S[k] <= r) { S[k] = R[k]; }
        T += R[k];
      }
      if (T > 0) lit++;
      M.T[i] = T;
      if (kt > KT) { KT = kt; M.KI = i; }
      if (st > ST) { ST = st; M.SI = i; }
    }
    M.lit = lit; M.K = K; M.KT = KT; M.S = S; M.ST = ST;
  }

  // ---- the maps' cells on the GPU (lightmap.ts draws them): chunks of CHUNK cells, each 80 bytes: the light's place,
  // the cell's number, its remainder by bin, and the kept picture's part of it and its batch's, by bin as half floats.
  // A tile with light left holds chunks; the frame's list names them ----
  const CELL = 80;
  const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
  const toHalf = (x: number) => {   // an IEEE half float, rounded to nearest; x >= 0
    f32[0] = x; const b = u32[0], e = ((b >>> 23) & 255) - 127 + 15, m = b & 0x7fffff;
    if (e >= 31) return 0x7bff;
    if (e <= 0) return e < -10 ? 0 : Math.round((m | 0x800000) / 2 ** (14 - e));
    const h = (e << 10) | (m >> 13), r = m & 0x1fff;
    return r > 0x1000 || (r === 0x1000 && (h & 1)) ? h + 1 : h;
  };
  let cellBuf = device.createBuffer({ size: 512 * CHUNK * CELL, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  let chunkCap = 512, cellVersion = 0;
  const freeChunks: number[] = [];
  for (let k = chunkCap - 1; k >= 0; k--) freeChunks.push(k);
  let chunkList = device.createBuffer({ size: 1024 * 32, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  let chunkData = new ArrayBuffer(1024 * 32), chunksInView = 0, chunksAll = 0;
  function takeChunk() {
    if (!freeChunks.length) {
      const was = cellBuf, cap = chunkCap * 2;
      cellBuf = device.createBuffer({ size: cap * CHUNK * CELL, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
      const enc = device.createCommandEncoder();
      enc.copyBufferToBuffer(was, 0, cellBuf, 0, was.size);
      device.queue.submit([enc.finish()]);
      was.destroy();
      for (let k = cap - 1; k >= chunkCap; k--) freeChunks.push(k);
      chunkCap = cap; cellVersion++;
    }
    return freeChunks.pop()!;
  }
  function sendCells(t: number) {
    const M = maps[t]!, need = M.lit ? Math.ceil(M.n / CHUNK) : 0;
    while (M.chunks.length > need) freeChunks.push(M.chunks.pop()!);
    while (M.chunks.length < need) M.chunks.push(takeChunk());
    if (!need) return;
    const b = new ArrayBuffer(M.n * CELL), f = new Float32Array(b), u = new Uint32Array(b), K = M.K, S = M.S, sc = tScale[t] || 1;
    for (let i = 0; i < M.n; i++) {
      const o = i * 20;
      f[o] = M.pos[i * 3]; f[o + 1] = M.pos[i * 3 + 1]; f[o + 2] = M.pos[i * 3 + 2]; u[o + 3] = M.cells[i];
      for (let k = 0; k < 8; k++) f[o + 4 + k] = M.R[i * 8 + k];
      // in the map's own scale (its half floats are value / scale), which the chunk carries
      if (K) for (let k = 0; k < 4; k++) u[o + 12 + k] = toHalf(K[i * 8 + 2 * k] / sc) | (toHalf(K[i * 8 + 2 * k + 1] / sc) << 16);
      if (S) for (let k = 0; k < 4; k++) u[o + 16 + k] = toHalf(S[i * 8 + 2 * k] / sc) | (toHalf(S[i * 8 + 2 * k + 1] / sc) << 16);
    }
    M.chunks.forEach((c, k) => device.queue.writeBuffer(cellBuf, c * CHUNK * CELL, b, k * CHUNK * CELL, Math.min(CHUNK, M.n - k * CHUNK) * CELL));
  }

  // ---- the numbers of the scripted flight and the checks ----
  let C = curve(2), mapCells = 0, pathTiles: number[] = [], pathStars = 0;
  let pop = 0, popAt = "", popEver = 0;
  const stats = { bytes: 0, requests: 0, typeBytes: 0, cpuMs: 0, dropped: 0 };
  const cpuLog: number[] = [];   // the update's time of recent frames, ms   // dropped: requests given up for more urgent ones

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
        for (let p = 0; p < nP; p++) if (state[p] === 2 && !listed[p] && wanted[p] !== stamp && wantedAhead[p] !== stamp && fillWant[p] !== stamp) evictable.push(p);
        const k = (p: number) => pL[p] / Math.max(near2(pTile[p], P), NEAR);
        evictable.sort((a, c) => k(c) - k(a));   // the least wanted last
      }
      const p = evictable.pop();
      if (p === undefined) return -1;
      free.push(slot[p]); slot[p] = -1; state[p] = 0; resident -= pCount[p];
      if (!baked[p]) sums[p] = null;   // a baked page's light stays counted in its tile's map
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
    // the tile's file: its map, then its stars. The first page comes with the map
    const map = tMapBytes[t], head = k0 === 0 ? map : 0;
    const from = k0 === 0 ? 0 : map + k0 * PAGE_STARS * 16, to = map + Math.min(tCount[t], (k1 + 1) * PAGE_STARS) * 16 - 1;
    const s0 = k0 * PAGE_STARS, s1 = Math.min(tCount[t], (k1 + 1) * PAGE_STARS) - 1;
    requests.add(r);
    let k = k0;   // the next page to come
    try {
      // the star types first, when a map wants them: a page is in once both are
      const ty = typesOn ? await stream(url + ".t", s0, s1, whole, r.stop.signal) : null;
      if (ty) stats.typeBytes += ty.length;
      await stream(url + ".bin", from, to, whole, r.stop.signal, (rec, n) => {
        if (head && !maps[t] && n >= head) readMap(t, rec.subarray(0, head));
        for (; k <= k1; k++) {
          const p = tFirst[t] + k, s = slot[p], at = (k - k0) * PAGE_STARS, b = head + at * 16;
          if (n < b + pCount[p] * 16) break;
          const recs = rec.subarray(b, b + pCount[p] * 16);
          device.queue.writeBuffer(slabs[s >> 10].stars, (s & (SLAB_PAGES - 1)) * PAGE_STARS * 16, recs);
          if (ty) writeTypes(p, ty, at);
          sumPage(p, recs);
          state[p] = 2; resident += pCount[p];
          if (!counted[p]) { counted[p] = 1; took(recs, tRow[t] + k * PAGE_STARS); }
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
    let i = 0, j = 0, f = 0;
    const next = (): number => {
      if (!opened) return i < openPages ? cutP[i++] : -1;   // before it opens, only what it opens on
      if (flying) return j < nAhead ? aheadP[j++] : i < nCut ? cutP[i++] : -1;
      if (i < nCut && (j >= nAhead || cutK[i] >= aheadK[j])) return cutP[i++];
      if (j < nAhead) return aheadP[j++];
      // then the kept picture's, in its order (it starts once the atlas is open)
      while (f < fillOrder.length) { const p = fillOrder[f++]; if (fillWant[p] === stamp) return p; }
      return -1;
    };
    // a page that comes soon in either order (see RUN and WINDOW) goes in one request with the page before it in its
    // tile. Before the atlas opens every page it opens on is soon: all of them are wanted before anything shows
    const ahead = Math.max(WINDOW, Math.min(1024, Math.round(rate / (PAGE_STARS * 16))));
    const run = opened ? Math.max(2, Math.min(RUN, Math.round(rate / AT_ONCE / (PAGE_STARS * 16)))) : RUN;
    const soon = (p: number) => (wanted[p] === stamp && rank[p] < Math.max(i + ahead, opened ? 0 : openPages)) || (wantedAhead[p] === stamp && rankAhead[p] < j + ahead) || fillWant[p] === stamp;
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
      for (; k <= k1; k++) {
        const q = tFirst[t] + k, s = place(P);
        if (s < 0) break;
        slot[q] = s; state[q] = 1;
        // the kept picture's bytes: what it fetches that the cut does not want, against its limits
        if (wanted[q] !== stamp && wantedAhead[q] !== stamp) {
          const bytes = pCount[q] * 16 + (k === 0 ? tMapBytes[t] : 0);
          restBytes += bytes; if (!visited[q]) visitBytes += bytes;
        }
        visited[q] = 1;
      }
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
  /** How bright, on one of its pixels, the cell with the most of a part (the picture's, K, or its batch's, S) is from
   *  P: what shows as that part goes to or from the maps. */
  function partBrightest(kind: "K" | "S", P: V3, exposure: number, fpx: number) {
    let b = 0;
    for (let t = 0; t < nT; t++) {
      const M = maps[t];
      if (!M) continue;
      const T = kind === "K" ? M.KT : M.ST, i = kind === "K" ? M.KI : M.SI;
      if (!(T > 0)) continue;
      const x = M.pos[i * 3] - P[0], y = M.pos[i * 3 + 1] - P[1], z = M.pos[i * 3 + 2] - P[2], d2 = Math.max(x * x + y * y + z * z, 1e-12);
      const px = Math.max(2, 2 * tHalf[t] / tGrid[t] * fpx / Math.sqrt(d2)) ** 2;
      b = Math.max(b, T * 100 / d2 * exposure / px);
    }
    return b;
  }
  /** A weight moving toward 1 (up) or 0, so that neither what comes nor what goes changes by more than the fade's ratio
   *  in a frame: by that ratio from where what comes shows as one step (from, the floor of the side that comes in),
   *  to a half, and from there by that ratio toward where what goes shows as one step (to), and then all the way. */
  function ease(w: number, up: boolean, rate: number, from: number, to: number): number {
    if (!up) return 1 - ease(1 - w, true, rate, from, to);   // what comes in is then what the weight takes off
    if (!(w > 0)) return from;
    if (w < 0.5) return Math.min(0.5, w * rate);
    const left = (1 - w) / rate;
    return left < to ? 1 : 1 - left;
  }
  const vis = new Int32Array(nT);   // +frame: the tile was found in view that frame, -frame: out of it
  function update(v: View) {
    const t0 = performance.now();
    if (C.tone !== v.tone) C = curve(v.tone);
    stamp++; evictable = null;
    const P = v.pos, rate = Math.pow(FADE, Math.min(v.dt, 0.1) * 60);
    nCut = cut(P, v.limit, cutP, cutK);
    cutStars = 0;
    for (let k = 0; k < nCut; k++) { wanted[cutP[k]] = stamp; rank[cutP[k]] = k; cutStars += pCount[cutP[k]]; }
    pathTiles = pathOf(P); pathStars = 0;
    for (const t of pathTiles) pathStars += tCount[t];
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
    // in view: within the field of view and 140 px past it (a star's glow), or near enough for a star to be a sprite
    const mY = v.tanY * (1 + 280 / v.H), mX = v.tanY * (v.W / v.H) * (1 + 280 / v.W);
    const planes = [plane(v.f, mX, v.r, 1), plane(v.f, mX, v.r, -1), plane(v.f, mY, v.u, 1), plane(v.f, mY, v.u, -1)];
    const inView = (t: number) => {
      if (v.smear) return true;
      const rel: V3 = [tC[t * 3] - P[0], tC[t * 3 + 1] - P[1], tC[t * 3 + 2] - P[2]], R = tHalf[t] * Math.sqrt(3);
      if (dot(rel, rel) <= R * R || near2(t, P) < 10 * pL[tFirst[t]]) return true;   // 10: SPRITE_FADE
      return planes.every((n) => dot(n, rel) >= -R);
    };
    const vis1 = (t: number) => { if (Math.abs(vis[t]) !== stamp) vis[t] = inView(t) ? stamp : -stamp; return vis[t] > 0; };
    // the maps' weights, in tile order, parents first: toward 1 once a map is here and its parent's is in, never more
    // than its parent's. A map comes in from 1/64, as a page does
    mwWas.set(mw);
    for (let t = 0; t < nT; t++) {
      const up = tParent[t] < 0 ? 1 : mw[tParent[t]];
      if (maps[t] && on[tTree[t]] && up > 0) mw[t] = Math.min(up, mw[t] > 0 ? mw[t] * rate : 1 / 64, 1);
      else if (mw[t] > 0) { mw[t] = Math.min(up, mw[t] / rate); if (mw[t] < 1 / 64) mw[t] = 0; }
    }
    // the kept picture's weight: a baked page the cut lists is drawn at its weight times 1 - a
    const K = v.keep, aWas = keepA;
    if (K.drop && nBaked) {
      for (let p = 0; p < nP; p++) if (baked[p]) { baked[p] = 0; if (listed[p]) dirty[pTile[p]] = 1; else lazy[pTile[p]] = 1; }
      nBaked = 0; bakedStars = 0; restBytes = 0; fillOrder = new Int32Array(0); fillFrom = null; keepComplete = false;
    }
    keepA = nBaked ? K.a : 0;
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
      if (w[p] > Math.min(1 / 64, C.one / b) && w[p] > 1e-12) { next.push(p); continue; }
      listed[p] = 0; dirty[pTile[p]] = 1;
      const v0 = show(Math.log(b * wWas[p] * (baked[p] ? 1 - keepA : 1)));
      if (v0 > popNow) { popNow = v0; popWhy = `page ${p} out`; }
    }
    // a page is drawn once its tile's map is in (no page is drawn brighter than its tile's map: the caps below); a page
    // in the picture's batch is the batch's until it is baked
    for (let k = 0; k < nCut; k++) {
      const p = cutP[k];
      if (listed[p] || staged[p] || state[p] !== 2 || !(mw[pTile[p]] > 0)) continue;
      const b = bOf(p, P, v.exposure);
      w[p] = Math.min(1 / 64, C.one / b, mw[pTile[p]]); wWas[p] = 0; listed[p] = 1; next.push(p);
      const v0 = show(Math.log(b * ew(p)));
      if (v0 > popNow) { popNow = v0; popWhy = `page ${p} in`; }
    }
    // ---- the kept picture: past the cut, of tiles in view, brightest first (the cut's order with no budget) ----
    // Its pages come in batches that fade in together, at one weight (ws): the maps take the batch's light off on the
    // GPU, cell by cell (its part of each cell, S), so a fading batch costs nothing here. A batch begins once its tiles'
    // parts are worked out (a few tiles a frame, while its weight is nothing), and in full it is baked
    bakeNow = [];
    const lazyLeft = () => { for (let t = 0; t < nT; t++) if (lazy[t]) return true; return false; };
    if (batch.length && K.fill && batchFrame && !lazyLeft()) {
      const fpx = v.H / (2 * v.tanY);
      if (!(ws > 0)) {
        batchCell = partBrightest("S", P, v.exposure, fpx);
        ws = Math.min(1 / 64, batchB > 0 ? C.one / batchB : 1);
        const v0 = show(Math.log(batchB * ws));
        if (v0 > popNow) { popNow = v0; popWhy = "a batch of the kept picture in"; }
      } else ws = ease(ws, true, rate, 0, Math.min(1 / 64, batchCell > 0 ? C.one / batchCell : 1));
      if (ws >= 1) {   // baked: drawn into the picture this frame, and no longer the batch's
        for (const p of batch) { staged[p] = 0; baked[p] = 1; nBaked++; bakedStars += pCount[p]; bakeNow.push(p); lazy[pTile[p]] = 1; }
        batch = []; ws = 0; batchFrame = 0; sHold = true;
      }
    } else if (batch.length && !K.fill) {   // turned or moved: the batch fades out, and is let go of at nothing
      const floor = Math.min(1 / 64, batchB > 0 ? C.one / batchB : 1);
      ws = ws > 0 ? ease(ws, false, rate, Math.min(1 / 64, batchCell > 0 ? C.one / batchCell : 1), floor * 0.999) : 0;
      if (ws < floor) {
        const v0 = ws > 0 ? show(Math.log(batchB * ws)) : 0;
        if (v0 > popNow) { popNow = v0; popWhy = "a batch of the kept picture out"; }
        for (const p of batch) { staged[p] = 0; lazy[pTile[p]] = 1; }
        batch = []; ws = 0; batchFrame = 0;
      }
    }
    if (K.fill) {
      if (!fillFrom || fillFrom[0] !== P[0] || fillFrom[1] !== P[1] || fillFrom[2] !== P[2]) { fillOrder = orderAll(P); fillFrom = [...P]; restBytes = 0; }
      let pending = 0, done = true, room = batch.length ? 0 : K.allowance;
      // the picture's pages are fetched only once every page of the cut is in: they never hold the cut up
      let cutIn = true;
      for (let k = 0; k < nCut && cutIn; k++) if (state[cutP[k]] !== 2) cutIn = false;
      const add: number[] = [];
      for (let k = 0; k < fillOrder.length; k++) {
        const p = fillOrder[k], t = pTile[p];
        if (baked[p] || wanted[p] === stamp || !vis1(t)) continue;
        if (staged[p]) { fillWant[p] = stamp; done = false; continue; }
        if (state[p] !== 2) {
          // to fetch, within the limits: this resting place's, and the visit's for a page not fetched before
          const bytes = pCount[p] * 16 + (pK[p] === 0 ? tMapBytes[t] : 0);
          if (state[p] === 1 || (cutIn && !SAVE_DATA && restBytes + pending + bytes <= KEEP_BYTES && (visited[p] || visitBytes + pending + bytes <= VISIT_BYTES))) {
            fillWant[p] = stamp; pending += bytes; done = false;
          }
          continue;
        }
        fillWant[p] = stamp;
        if (listed[p]) { done = false; continue; }               // the cut's still, fading out: the next batch
        if (!(mw[t] >= 1)) { done = false; continue; }           // its map comes in first
        done = false;
        if (pCount[p] > room) continue;
        room -= pCount[p]; add.push(p);
      }
      if (add.length) {   // a new batch: its tiles' parts first, then it fades in
        batch = add; batchB = 0; batchFrame = stamp;
        for (const p of add) { staged[p] = 1; lazy[pTile[p]] = 1; batchB = Math.max(batchB, bOf(p, P, v.exposure)); }
      }
      keepComplete = done;
    }
    // a picture for a new direction: every baked page drawn into it again, as many a frame as the allowance lets
    if (K.rebake) {
      if (!rebaking) { rebaked.fill(0); rebaking = true; }
      let n = 0;
      rebakeLeft = 0;
      for (let p = 0; p < nP; p++) {
        if (!baked[p] || rebaked[p]) continue;
        if (state[p] !== 2) { fillWant[p] = stamp; rebakeLeft++; continue; }
        if (n + pCount[p] > K.allowance && n) { rebakeLeft++; continue; }
        n += pCount[p]; rebaked[p] = 1; bakeNow.push(p);
      }
    } else { rebaking = false; rebakeLeft = 0; }
    nStaged = batch.length;
    drawnList = next.sort((a, c) => a - c);
    // no page drawn brighter than its tile's map
    for (const p of drawnList) w[p] = Math.min(w[p], mw[pTile[p]]);
    // the tiles whose remainder changed: their own map's weight or a page's, or a child's map's; with the picture's
    // weight, those with a baked page the cut lists
    for (const p of drawnList) if (w[p] !== wWas[p] || (baked[p] && keepA !== aWas)) dirty[pTile[p]] = 1;
    for (let t = 0; t < nT; t++) if (mw[t] !== mwWas[t]) { dirty[t] = 1; if (tParent[t] >= 0) dirty[tParent[t]] = 1; }
    // remainders, and the pop of a map's light: how much a cell's light on its pixels (about a cell wide) changes
    const fpx = v.H / (2 * v.tanY);
    if (sHold && !lazyLeft()) sHold = false;
    const sNow = ws > 0 ? ws : sHold ? 1 : 0;   // the weight the maps take the batch's part off at
    let cells = 0;
    for (let t = 0; t < nT; t++) {
      const M = maps[t];
      if (!M) continue;
      if (dirty[t]) {
        dirty[t] = 0;
        const before = M.T.slice();
        if (mw[t] > 0) remainder(t); else { M.R.fill(0); M.T.fill(0); M.lit = 0; M.K = null; M.KT = 0; M.S = null; M.ST = 0; }
        const cs = 2 * tHalf[t] / tGrid[t];
        for (let i = 0; i < M.n; i++) {
          if (M.T[i] === before[i]) continue;
          const x = M.pos[i * 3] - P[0], y = M.pos[i * 3 + 1] - P[1], z = M.pos[i * 3 + 2] - P[2], d2 = Math.max(x * x + y * y + z * z, 1e-12);
          const px = Math.max(2, cs * fpx / Math.sqrt(d2)) ** 2, k = 100 / d2 * v.exposure / px;   // 2: lightmap.ts draws a cell over 2 px at least
          const v0 = Math.abs(show(Math.log(M.T[i] * k)) - show(Math.log(before[i] * k)));
          if (v0 > popNow) { popNow = v0; popWhy = `map of tile ${tPath[t].split("/").pop()} cell ${M.cells[i]}`; }
        }
        sendCells(t);
        lazy[t] = 0;
      }
      if (M.lit) cells += M.lit;
      // as the picture's weight changes, its part of the cell with the most of it goes to or from the map's light
      if (M.K && M.KT > 0 && keepA !== aWas && aWas > 0) {   // from nothing: the picture's first pages, which were drawn already
        const i = M.KI, x = M.pos[i * 3] - P[0], y = M.pos[i * 3 + 1] - P[1], z = M.pos[i * 3 + 2] - P[2], d2 = Math.max(x * x + y * y + z * z, 1e-12);
        const cs = 2 * tHalf[t] / tGrid[t], px = Math.max(2, cs * fpx / Math.sqrt(d2)) ** 2, k = 100 / d2 * v.exposure / px;
        const v0 = Math.abs(show(Math.log(Math.max(0, M.T[i] - keepA * M.KT) * k)) - show(Math.log(Math.max(0, M.T[i] - aWas * M.KT) * k)));
        if (v0 > popNow) { popNow = v0; popWhy = `kept picture's light back to the map of tile ${tPath[t].split("/").pop()}`; }
      }
      if (M.S && M.ST > 0 && sNow !== sGPU) {   // and the batch's, as it fades (baked, it stays off until the tile's part is the picture's)
        const i = M.SI, x = M.pos[i * 3] - P[0], y = M.pos[i * 3 + 1] - P[1], z = M.pos[i * 3 + 2] - P[2], d2 = Math.max(x * x + y * y + z * z, 1e-12);
        const cs = 2 * tHalf[t] / tGrid[t], px = Math.max(2, cs * fpx / Math.sqrt(d2)) ** 2, k = 100 / d2 * v.exposure / px;
        const v0 = Math.abs(show(Math.log(Math.max(0, M.T[i] - sNow * M.ST) * k)) - show(Math.log(Math.max(0, M.T[i] - sGPU * M.ST) * k)));
        if (v0 > popNow) { popNow = v0; popWhy = `kept picture's batch light from the map of tile ${tPath[t].split("/").pop()}`; }
      }
    }
    // the tiles whose parts changed while drawn at nothing: as many as 5 ms of a frame allow
    {
      const t1 = performance.now();
      for (let t = 0; t < nT && performance.now() - t1 < 5; t++) {
        if (!lazy[t]) continue;
        lazy[t] = 0;
        const M = maps[t];
        if (!M) continue;
        if (mw[t] > 0) remainder(t); else { M.R.fill(0); M.T.fill(0); M.lit = 0; M.K = null; M.KT = 0; M.S = null; M.ST = 0; }
        sendCells(t);
      }
    }
    // the weight the maps take the batch's part off at: after a bake, in full until every baked tile's part has gone
    // to the picture's
    if (sHold && !lazyLeft()) sHold = false;
    sGPU = ws > 0 ? ws : sHold ? 1 : 0;
    mapCells = cells;
    drawn = 0;
    for (const p of drawnList) drawn += pCount[p];
    const pp = popNow / 60 / Math.max(Math.min(v.dt, 0.1), 1 / 240);
    if (pp > pop) { pop = pp; popAt = popWhy; }
    popEver = Math.max(popEver, pp);
    // the lists: the pages of tiles in view first, so a frame draws those and the black holes' pictures all of them
    const fill = (buf: ArrayBuffer, n: number, p: number, weight: number) => {
      const at = n * ENTRY, u = new Uint32Array(buf, at, 4), f = new Float32Array(buf, at, 4);
      if (p < 0) { u[0] = 0; u[1] = 1; u[2] = sunRow; f[3] = 1; return; }
      const t = pTile[p], q = slot[p];
      u[0] = (q & (SLAB_PAGES - 1)) * PAGE_STARS; u[1] = pCount[p]; u[2] = tRow[t] + pK[p] * PAGE_STARS; f[3] = weight;
    };
    const ins: number[][] = slabs.map(() => []), outs: number[][] = slabs.map(() => []), stg: number[][] = slabs.map(() => []);
    for (const p of drawnList) (vis1(pTile[p]) ? ins : outs)[slot[p] >> 10].push(p);
    if (ws > 0) for (const p of batch) if (state[p] === 2 && vis1(pTile[p])) stg[slot[p] >> 10].push(p);
    const bk: number[][] = slabs.map(() => []), kp: number[][] = slabs.map(() => []);
    for (const p of bakeNow) bk[slot[p] >> 10].push(p);
    if (keepA > 0) for (let p = 0; p < nP; p++) if (baked[p] && state[p] === 2 && !listed[p] && vis1(pTile[p])) kp[slot[p] >> 10].push(p);
    // in tile order: stars next to each other in a dispatch land near each other on screen, which the atomic adds
    // of the splat are faster for (#100, step 2: up to 2.5 times inside the disc)
    slabs.forEach((s, k) => {
      let n = 0;
      if (k === 0) fill(lists[0], n++, -1, 1);
      for (const p of ins[k]) fill(lists[k], n++, p, ew(p));
      s.inView = n;
      for (const p of outs[k]) fill(lists[k], n++, p, ew(p));
      s.entries = n;
      stg[k].sort((a, c) => a - c).forEach((p, i) => fill(more.stage[k], i, p, ws)); s.staged = stg[k].length;
      bk[k].sort((a, c) => a - c).forEach((p, i) => fill(more.bake[k], i, p, 1)); s.baking = bk[k].length;
      kp[k].forEach((p, i) => fill(more.kept[k], i, p, keepA)); s.keptN = kp[k].length;
    });
    // the maps' chunks: of tiles in view first, as the pages
    const cin: number[] = [], cout: number[] = [];
    for (let t = 0; t < nT; t++) { const M = maps[t]; if (M && M.chunks.length) (vis1(t) ? cin : cout).push(t); }
    let nc = 0;
    for (const t of [...cin, ...cout]) nc += maps[t]!.chunks.length;
    if (chunkData.byteLength < nc * 32) {
      chunkData = new ArrayBuffer(Math.max(nc * 32, chunkData.byteLength * 2));
      chunkList.destroy(); chunkList = device.createBuffer({ size: chunkData.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); cellVersion++;
    }
    const cu = new Uint32Array(chunkData), cf = new Float32Array(chunkData);
    let k = 0;
    for (const t of [...cin, ...cout]) {
      const M = maps[t]!, cs = 2 * tHalf[t] / tGrid[t];
      M.chunks.forEach((c, j) => {
        const o = k * 8;
        cu[o] = c * CHUNK; cu[o + 1] = Math.min(CHUNK, M.n - j * CHUNK); cf[o + 2] = cs; cu[o + 3] = tGrid[t];
        cf[o + 4] = tC[t * 3] - tHalf[t]; cf[o + 5] = tC[t * 3 + 1] - tHalf[t]; cf[o + 6] = tC[t * 3 + 2] - tHalf[t]; cf[o + 7] = tScale[t] || 1;
        k++;
      });
      if (t === cin[cin.length - 1]) chunksInView = k;
    }
    if (!cin.length) chunksInView = 0;
    chunksAll = k;
    fetchMore(P, v.flying);
    const ms = performance.now() - t0;
    stats.cpuMs = stats.cpuMs * 0.95 + ms * 0.05;
    cpuLog.push(ms); if (cpuLog.length > 1000) cpuLog.shift();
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
    /** map cells with light left to draw */
    get mapCells() { return mapCells; },
    /** the camera's path: the tiles that hold it, and their stars, all of which are in the cut */
    get path() { return { tiles: pathTiles.map((t) => tPath[t].split("/").pop()!), stars: pathStars }; },
    /** the maps' cells on the GPU and the frame's list of their chunks: in view first, then the rest (lightmap.ts) */
    get cells() { return { buffer: cellBuf, list: chunkList, inView: chunksInView, all: chunksAll, version: cellVersion }; },
    get stats() { return stats; },
    get cpuLog() { return cpuLog; },
    /** the largest pop since resetPop (of 255, scaled to 1/60 s), and which page and octant made it */
    get pop() { return { pop, at: popAt, ever: popEver }; },
    resetPop() { pop = 0; popAt = ""; },
    get inflight() { return inflight; },
    /** the line, bytes a second, as measured */
    get rate() { return rate; },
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
      // the cells the camera is in, left out of the picture (lightmap.ts) while their stars are not all in
      let inside = 0, all = 0;
      for (let t = 0; t < nT; t++) { const M = maps[t]; if (M && mw[t] > 0) for (let i = 0; i < M.n; i++) all += M.T[i]; }
      for (const t of pathOf(P)) {
        const M = maps[t];
        if (!M || !(mw[t] > 0)) continue;
        const G = tGrid[t], cs = 2 * tHalf[t] / G, ijk = [0, 1, 2].map((a) => Math.min(G - 1, Math.max(0, Math.ceil((P[a] - tC[t * 3 + a] + tHalf[t]) / cs) - 1)));
        const i = find(M.cells, (ijk[0] * G + ijk[1]) * G + ijk[2]);
        if (i >= 0) inside += M.T[i];
      }
      return { late, fading, pages, bytes, at, inside: all ? inside / all : 0 };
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
    flush() {
      slabs.forEach((s, k) => {
        if (s.entries) device.queue.writeBuffer(s.list, 0, lists[k], 0, s.entries * ENTRY);
        if (s.staged) device.queue.writeBuffer(s.stage, 0, more.stage[k], 0, s.staged * ENTRY);
        if (s.baking) device.queue.writeBuffer(s.bake, 0, more.bake[k], 0, s.baking * ENTRY);
        if (s.keptN) device.queue.writeBuffer(s.kept, 0, more.kept[k], 0, s.keptN * ENTRY);
      });
      if (chunksAll) device.queue.writeBuffer(chunkList, 0, chunkData, 0, chunksAll * 32);
    },
    /** One star pass: the pipeline over every slab's list, one dispatch each. The group must bind that list. */
    dispatch(cp: GPUComputePassEncoder, pipe: GPUComputePipeline, group: (s: Slab) => GPUBindGroup, lists: Lists = "frame") {
      cp.setPipeline(pipe);
      for (const s of slabs) {
        const n = lists === "frame" ? (this.whole ? s.entries : s.inView) : lists === "stage" ? s.staged : lists === "bake" ? s.baking : s.keptN;
        if (n) { cp.setBindGroup(0, group(s)); cp.dispatchWorkgroups(n * (PAGE_STARS / 256)); }
      }
    },
    /** The kept picture's pages: staged (fading in toward it) and baked (in it), their stars; whether every page it
     *  can have here is in it (within the limits); a picture for a new direction's pages still to draw; the bytes it
     *  has fetched for this resting place and for the visit. */
    get keep() {
      return { staged: nStaged, baked: nBaked, bakedStars, complete: keepComplete && nStaged === 0, rebakeLeft, restBytes, visitBytes,
        limits: { place: KEEP_BYTES, visit: VISIT_BYTES, saveData: SAVE_DATA }, baking: bakeNow.length };
    },
    /** How bright the kept picture's brightest star is from P (a baked page's brightest), in display units. */
    keptBrightest(P: V3, exposure: number) {
      let b = 0;
      for (let p = 0; p < nP; p++) if (baked[p]) b = Math.max(b, bOf(p, P, exposure));
      return b;
    },
    /** The weight the maps take the batch's part off at (lightmap.ts). */
    get stagedWeight() { return sGPU; },
    partBrightest, ease,
    /** The light that shows as one step of 255 on one pixel. */
    get oneStep() { return C.one; },
    /** A change the kept picture makes on its own (of 255, in this frame of dt seconds), counted as pop. */
    notePop(v0: number, dt: number, why: string) {
      const pp = v0 / 60 / Math.max(Math.min(dt, 0.1), 1 / 240);
      if (pp > pop) { pop = pp; popAt = why; }
      popEver = Math.max(popEver, pp);
    },
    /** As the tone pass shows light b on one pixel, of 255. */
    shown: (b: number) => show(Math.log(b)),
    /** Every star counted once (a check, #100): the light of the drawn pages at their weights, of the baked pages at the
     *  picture's (g: its weight on the maps), and of the maps' remainders, against the light of the root maps. */
    account(g: number) {
      let pages = 0, kept = 0, rem = 0, all = 0;
      const lightOf = (p: number) => { const S = sums[p]; let x = 0; if (S) for (let i = 0; i < S.light.length; i++) x += S.light[i]; return x; };
      for (const p of drawnList) pages += ew(p) * lightOf(p);
      for (const p of batch) pages += ws * lightOf(p);
      for (let p = 0; p < nP; p++) if (baked[p]) kept += keepA * lightOf(p);
      for (let t = 0; t < nT; t++) {
        const M = maps[t];
        if (!M) continue;
        if (tParent[t] < 0) for (let i = 0; i < M.L.length; i++) all += M.L[i];
        for (let i = 0; i < M.R.length; i++) rem += Math.max(0, M.R[i] - g * (M.K ? M.K[i] : 0) - sGPU * (M.S ? M.S[i] : 0));
      }
      const missing = drawnList.filter((p) => !sums[p]).length;
      return { pages, kept, rem, all, share: (pages + kept + rem) / all, missing };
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
