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
// there (the remainder, worked out here as pages come and go; lightmap.ts draws it). Where a child is in, the child
// shows that octant: its first page's weight moves the octant's light from the parent's map to the child's, so the
// light of the octant holds through the takeover and every star is counted once.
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
  const cutP = new Int32Array(nP), cutK = new Float64Array(nP), aheadP = new Int32Array(nP), aheadK = new Float64Array(nP);
  let nCut = 0, nAhead = 0, cutStars = 0, openPages = 0;
  const wanted = new Uint32Array(nP), wantedAhead = new Uint32Array(nP);   // the frame a page was last in each cut
  const rank = new Int32Array(nP), rankAhead = new Int32Array(nP);         // and its place in that cut's order
  let stamp = 0;

  // ---- what is drawn: the pages' weights ----
  const listed = new Uint8Array(nP), w = new Float32Array(nP), wWas = new Float32Array(nP);
  let drawnList: number[] = [];
  let drawn = 0, resident = 0, opened = false;

  // ---- the light maps (build_tiles.py, MAP) ----
  // A tile's map, once its first page has brought it, stays here: cell numbers (rising), the light by bin, the light's
  // place. Each page in brings its own stars' light by cell and bin (sums), to take off its tile's map while it is drawn
  type TileMap = { n: number; cells: Uint16Array; L: Float32Array; pos: Float32Array; R: Float32Array; T: Float32Array;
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
    maps[t] = { n, cells, L, pos, R: new Float32Array(n * 8), T: new Float32Array(n), up: null, chunks: [], lit: 0 };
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
   *  at theirs. Below the map's rounding it is nothing. */
  function remainder(t: number) {
    const M = maps[t]!, m = mw[t], R = M.R, L = M.L;
    for (let i = 0; i < R.length; i++) R[i] = m * L[i];
    for (let p = tFirst[t]; p < tFirst[t] + tPages[t]; p++) {
      if (!listed[p] || !(w[p] > 0) || !sums[p]) continue;
      const at = placeSums(p, M), light = sums[p]!.light, wp = w[p];
      for (let i = 0; i < at.length; i++) R[at[i]] -= wp * light[i];
    }
    for (const c of tKids[t]) {
      const C = maps[c];
      if (!C || !(mw[c] > 0)) continue;
      const up = placeUp(c, C), mc = mw[c], Lc = C.L;
      for (let j = 0; j < C.n; j++) { const a = up[j] * 8, b = j * 8; for (let k = 0; k < 8; k++) R[a + k] -= mc * Lc[b + k]; }
    }
    let lit = 0;
    for (let i = 0; i < M.n; i++) {
      let T = 0;
      for (let k = i * 8; k < i * 8 + 8; k++) { if (!(R[k] > ROUNDING * m * L[k])) R[k] = 0; T += R[k]; }
      if (T > 0) lit++;
      M.T[i] = T;
    }
    M.lit = lit;
  }

  // ---- the maps' cells on the GPU (lightmap.ts draws them): chunks of CHUNK cells, each 48 bytes: the light's place,
  // the cell's number, its remainder by bin. A tile with light left holds chunks; the frame's list names them ----
  const CELL = 48;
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
    const b = new ArrayBuffer(M.n * CELL), f = new Float32Array(b), u = new Uint32Array(b);
    for (let i = 0; i < M.n; i++) {
      const o = i * 12;
      f[o] = M.pos[i * 3]; f[o + 1] = M.pos[i * 3 + 1]; f[o + 2] = M.pos[i * 3 + 2]; u[o + 3] = M.cells[i];
      for (let k = 0; k < 8; k++) f[o + 4 + k] = M.R[i * 8 + k];
    }
    M.chunks.forEach((c, k) => device.queue.writeBuffer(cellBuf, c * CHUNK * CELL, b, k * CHUNK * CELL, Math.min(CHUNK, M.n - k * CHUNK) * CELL));
  }

  // ---- the numbers of the scripted flight and the checks ----
  let C = curve(2), mapCells = 0, pathTiles: number[] = [], pathStars = 0;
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
      free.push(slot[p]); slot[p] = -1; state[p] = 0; resident -= pCount[p]; sums[p] = null;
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
      const v0 = show(Math.log(b * wWas[p]));
      if (v0 > popNow) { popNow = v0; popWhy = `page ${p} out`; }
    }
    // in the cut's order, a tile's pages after its first and a child after its parent: a page is drawn only once its
    // tile's map is, and a map only once its parent's is (the caps below would hold it at nothing)
    for (let k = 0; k < nCut; k++) {
      const p = cutP[k], t = pTile[p], first = tFirst[t];
      if (listed[p] || state[p] !== 2) continue;
      if (p !== first ? !listed[first] : tParent[t] >= 0 && !listed[tFirst[tParent[t]]]) continue;
      const b = bOf(p, P, v.exposure);
      w[p] = Math.min(1 / 64, C.one / b); wWas[p] = 0; listed[p] = 1; next.push(p);
      const v0 = show(Math.log(b * w[p]));
      if (v0 > popNow) { popNow = v0; popWhy = `page ${p} in`; }
    }
    // no page is drawn brighter than its tile's map is in (its first page's weight), and no map brighter than its
    // parent's: so a remainder is never less than nothing. In tile order, parents first
    drawnList = next.sort((a, c) => a - c);
    mwWas.set(mw);
    for (const p of drawnList) {
      const t = pTile[p], first = tFirst[t];
      if (p === first) {
        if (tParent[t] >= 0) w[p] = Math.min(w[p], listed[tFirst[tParent[t]]] ? w[tFirst[tParent[t]]] : 0);
      } else w[p] = Math.min(w[p], listed[first] ? w[first] : 0);
    }
    mw.fill(0);
    for (const p of drawnList) if (p === tFirst[pTile[p]] && maps[pTile[p]]) mw[pTile[p]] = w[p];
    // the tiles whose remainder changed: their own map's weight or a page's, or a child's map's
    for (const p of drawnList) if (w[p] !== wWas[p]) dirty[pTile[p]] = 1;
    for (let t = 0; t < nT; t++) if (mw[t] !== mwWas[t]) { dirty[t] = 1; if (tParent[t] >= 0) dirty[tParent[t]] = 1; }
    // remainders, and the pop of a map's light: how much a cell's light on its pixels (about a cell wide) changes
    const fpx = v.H / (2 * v.tanY);
    let cells = 0;
    for (let t = 0; t < nT; t++) {
      const M = maps[t];
      if (!M) continue;
      if (dirty[t]) {
        dirty[t] = 0;
        const before = M.T.slice();
        if (mw[t] > 0) remainder(t); else { M.R.fill(0); M.T.fill(0); M.lit = 0; }
        const cs = 2 * tHalf[t] / tGrid[t];
        for (let i = 0; i < M.n; i++) {
          if (M.T[i] === before[i]) continue;
          const x = M.pos[i * 3] - P[0], y = M.pos[i * 3 + 1] - P[1], z = M.pos[i * 3 + 2] - P[2], d2 = Math.max(x * x + y * y + z * z, 1e-12);
          const px = Math.max(1, cs * fpx / Math.sqrt(d2)) ** 2, k = 100 / d2 * v.exposure / px;
          const v0 = Math.abs(show(Math.log(M.T[i] * k)) - show(Math.log(before[i] * k)));
          if (v0 > popNow) { popNow = v0; popWhy = `map of tile ${tPath[t].split("/").pop()} cell ${M.cells[i]}`; }
        }
        sendCells(t);
      }
      if (M.lit) cells += M.lit;
    }
    mapCells = cells;
    drawn = 0;
    for (const p of drawnList) drawn += pCount[p];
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
    const fill = (s: number, n: number, p: number) => {
      const at = n * ENTRY, u = new Uint32Array(lists[s], at, 4), f = new Float32Array(lists[s], at, 4);
      if (p < 0) { u[0] = 0; u[1] = 1; u[2] = sunRow; f[3] = 1; return; }
      const t = pTile[p], q = slot[p];
      u[0] = (q & (SLAB_PAGES - 1)) * PAGE_STARS; u[1] = pCount[p]; u[2] = tRow[t] + pK[p] * PAGE_STARS; f[3] = w[p];
    };
    const ins: number[][] = slabs.map(() => []), outs: number[][] = slabs.map(() => []);
    const vis1 = (t: number) => { if (Math.abs(vis[t]) !== stamp) vis[t] = inView(t) ? stamp : -stamp; return vis[t] > 0; };
    for (const p of drawnList) (vis1(pTile[p]) ? ins : outs)[slot[p] >> 10].push(p);
    // in tile order: stars next to each other in a dispatch land near each other on screen, which the atomic adds
    // of the splat are faster for (#100, step 2: up to 2.5 times inside the disc)
    slabs.forEach((s, k) => {
      let n = 0;
      if (k === 0) fill(0, n++, -1);
      for (const p of ins[k]) fill(k, n++, p);
      s.inView = n;
      for (const p of outs[k]) fill(k, n++, p);
      s.entries = n;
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
        cf[o + 4] = tC[t * 3] - tHalf[t]; cf[o + 5] = tC[t * 3 + 1] - tHalf[t]; cf[o + 6] = tC[t * 3 + 2] - tHalf[t]; cf[o + 7] = 0;
        k++;
      });
      if (t === cin[cin.length - 1]) chunksInView = k;
    }
    if (!cin.length) chunksInView = 0;
    chunksAll = k;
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
    /** map cells with light left to draw */
    get mapCells() { return mapCells; },
    /** the camera's path: the tiles that hold it, and their stars, all of which are in the cut */
    get path() { return { tiles: pathTiles.map((t) => tPath[t].split("/").pop()!), stars: pathStars }; },
    /** the maps' cells on the GPU and the frame's list of their chunks: in view first, then the rest (lightmap.ts) */
    get cells() { return { buffer: cellBuf, list: chunkList, inView: chunksInView, all: chunksAll, version: cellVersion }; },
    get stats() { return stats; },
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
      slabs.forEach((s, k) => { if (s.entries) device.queue.writeBuffer(s.list, 0, lists[k], 0, s.entries * ENTRY); });
      if (chunksAll) device.queue.writeBuffer(chunkList, 0, chunkData, 0, chunksAll * 32);
    },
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
