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

import { checkedBuffer } from "./gpumem";

const params = new URLSearchParams(location.search);
// Which stars the atlas draws (the owner, 2026-12-23): Light, today's 16.7 million from stars.bin; Measured, the tiles'
// Measured tree; Full, the Measured and the Estimated trees. ?atlas=light|measured|full wins; ?stars=tiles (and &trees=)
// still pick the tiles, for development; else the position last picked on the switch (count.ts), kept in localStorage,
// and Light the first time. A kept streaming position whose data note was never continued opens on Light
export type Atlas = "light" | "measured" | "full";
const ATLAS_STORE = "mw-atlas";
/** The positions whose data note (count.ts) was read and continued. */
export const NOTES_STORE = "mw-data-note";
const stored = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
function kept(): Atlas {
  const a = stored(ATLAS_STORE);
  if (a !== "measured" && a !== "full") return "light";
  let seen: unknown = [];
  try { seen = JSON.parse(stored(NOTES_STORE) ?? "[]"); } catch { /* none read */ }
  return Array.isArray(seen) && seen.includes(a) ? a : "light";
}
/** The position to open on next time: the one picked, or Light where streaming failed (the tiles unreadable, the GPU
 *  lost or out of memory), so a device that cannot stream does not open on it again. */
export function keepAtlas(a: Atlas) { try { localStorage.setItem(ATLAS_STORE, a); } catch { /* private mode: Light next time */ } }
const atlasAsked = params.get("atlas");
export const ATLAS: Atlas = atlasAsked === "light" || atlasAsked === "measured" || atlasAsked === "full" ? atlasAsked
  : params.get("stars") === "tiles" ? (params.get("trees")?.split(",").includes("e") ? "full" : "measured") : kept();
export const TILES = ATLAS !== "light";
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
// The kept picture's batches fade in slower (#100, owner 2026-12-23): at FADE a batch of a million stars or more came in
// about 0.6 s after the camera stopped, seen as half the stars popping in. At this ratio a batch takes 5 s or more, and
// the light that moves from the maps to its stars is spread over those seconds. A batch still goes at FADE when the
// camera moves again: the picture is then out of date
const KEEP_FADE = 1.025;
// A weight eases at FADE, unless a cell's glow would then change by more than this many steps in 1/60 s: a map's by its
// brightest cell or its parent's, a tile's pages by the sum of their brightest cells (update). A star cluster drawn
// where it is (#99 far stars, clusters.py) puts the light of 100,000 stars in one cell, and at FADE its pages, going
// out together, moved that cell by 10 steps in a frame on the flight check (pop above 8 fails). At 6 the pop was about
// 5, and a cluster resolves from glow into stars over some seconds: the G 17 build's Galaxy view settled in 15 s, not 4
// (5: 18 s, 7: 13 s)
const MAP_POP_STEPS = 6;
// the most cells the maps hold on the GPU (#100): 8.4 million, 1 GiB with their remainders; ?cells= sets fewer, to check
// the budget. Past 60 % of it, maps leave
const MAX_CELLS = Math.min(1 << 23, Number(params.get("cells")) || 1 << 23);
const LEAVE_CELLS = 1 << 21;   // the most cells of maps sent leaving in one scan (#100)
const NO_ROOM = new Error("no room for the tile's map yet");
/** Runs of records in one buffer: a run freed is reused, first fit, else a run goes at the end. */
function runs() {
  const holes: number[][] = [];   // [base, n], by base
  let end = 0, held = 0, reused = 0;
  return {
    get end() { return end; },
    get held() { return held; },
    /** Below this, a run may have been used before. */
    get reused() { return reused; },
    alloc(n: number) {
      held += n;
      for (let i = 0; i < holes.length; i++) {
        const h = holes[i];
        if (h[1] < n) continue;
        const b = h[0]; h[0] += n; h[1] -= n;
        if (!h[1]) holes.splice(i, 1);
        return b;
      }
      const b = end; end += n; return b;
    },
    free(b: number, n: number) {
      held -= n; reused = Math.max(reused, b + n);
      let i = 0; while (i < holes.length && holes[i][0] < b) i++;
      holes.splice(i, 0, [b, n]);
      if (i + 1 < holes.length && holes[i][0] + holes[i][1] === holes[i + 1][0]) { holes[i][1] += holes[i + 1][1]; holes.splice(i + 1, 1); }
      if (i > 0 && holes[i - 1][0] + holes[i - 1][1] === holes[i][0]) { holes[i - 1][1] += holes[i][1]; holes.splice(i, 1); i--; }
      if (holes.length && holes[holes.length - 1][0] + holes[holes.length - 1][1] === end) end = holes.pop()![0];
    },
  };
}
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
/** One tree of tiles: its folder (v/ the Measured stars; e/ the Estimated ones) and its index. */
export type Tree = { name: string; dir: string; index: Index };
/** What a tree is called on a star's card. */
export const TREE_NAMES: Record<string, string> = { v: "Measured", e: "Estimated" };
export type Build = { base: string; trees: Tree[]; types: boolean; todayStars: number | null };
let build: Promise<Build> | null = null;
/** The current build (tiles.json) and the index of every tree it names (trees, v alone when it names none). */
export function openBuild(): Promise<Build> {
  return build ??= (async () => {
    const t = await (await fetch("/tiles.json", { cache: "no-cache" })).json();
    if (!/^stars-[0-9a-f]{16}$/.test(t.build)) throw new Error("tiles.json names no build");
    const names: string[] = Array.isArray(t.trees) ? t.trees : ["v"];
    if (names[0] !== "v" || names.some((n) => !/^[a-z]$/.test(n))) throw new Error(`tiles.json names trees ${names.join(", ")}: the first must be v`);
    const base = `/tiles/${t.build}/`;
    const trees = await Promise.all(names.map(async (name) => {
      const res = await fetch(base + name + "/index.bin");
      if (!res.ok) throw new Error(`${base}${name}/index.bin: HTTP ${res.status}`);
      return { name, dir: base + name + "/", index: readIndex(await res.arrayBuffer()) };
    }));
    // a tree's rows follow the one's before it, so a row says which tree, and which star, it is
    for (let i = 1; i < trees.length; i++) {
      const was = trees[i - 1].index;
      if (trees[i].index.firstRow !== was.firstRow + was.stars) throw new Error(`tree ${names[i]} starts at row ${trees[i].index.firstRow}, not after ${names[i - 1]}'s`);
    }
    // a build of 1.4's two layers says how many stars today's stars.bin has, for which its row maps are made (#99)
    return { base, trees, types: !!t.star_types, todayStars: Number.isInteger(t.today_stars) ? t.today_stars : null };
  })();
}
/** A star's record and short card, read from its tile's files by range, for a star the cards' server has no card
 *  for (#99: every star new in 1.4). The short card, <tree>/<tile>.c, is 12 bytes a star in the tile's order: its Gaia
 *  DR4 id (bit 63 set: a Hipparcos number instead) and the two ends of its distance range as shares of the distance
 *  its record gives (pipeline/build_layers.py). */
export type StarCard = { x: number; y: number; z: number; p: number; id: string | null; hip: number | null; near: number; far: number; values: StarValues | null };
/** 1.4 (#99): a star's metallicity and age, from its tile's side file <tile>.p (pipeline/value_maps.py), 8 bytes a star:
 *  u16 origin << 14 | (mh + 5) x 1000 (origin 0: none), u16 age, lower and upper bound in Myr (65535: none). Null
 *  where the build has no side files. */
export type StarValues = { mh: number | null; mhFrom: string | null; age: number | null; ageLo: number | null; ageHi: number | null };
const MH_FROM = [null, "GSP-Phot", "GSP-Spec", "RR Lyrae"];
export function starValues(v: DataView, at = 0): StarValues {
  const m = v.getUint16(at, true), o = m >> 14, gyr = (k: number) => { const x = v.getUint16(at + k, true); return x === 65535 ? null : x / 1000; };
  return { mh: o ? (m & 16383) / 1000 - 5 : null, mhFrom: MH_FROM[o], age: gyr(2), ageLo: gyr(4), ageHi: gyr(6) };
}
export async function starCard(b: Build, row: number): Promise<StarCard | null> {
  const tree = b.trees.find((t) => row >= t.index.firstRow && row < t.index.firstRow + t.index.stars);
  if (!tree) return null;
  const ts = tree.index.tiles;
  let lo = 0, hi = ts.length - 1;                // a tile's rows follow the one's before it in the index
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ts[m].row <= row) lo = m; else hi = m - 1; }
  const k = row - ts[lo].row, url = tree.dir + ts[lo].path;
  const part = async (ext: string, at: number, n: number) => {
    const res = await fetch(url + ext, { headers: { Range: `bytes=${at}-${at + n - 1}` } });
    if (!res.ok) throw new Error(`${url}${ext}: HTTP ${res.status}`);
    const got = await res.arrayBuffer();
    return new DataView(res.status === 206 ? got : got.slice(at, at + n));
  };
  const [r, c, v] = await Promise.all([part(".bin", tree.index.mapBytes[lo] + k * 16, 16), part(".c", k * 12, 12), part(".p", k * 8, 8).catch(() => null)]);
  const x = r.getFloat32(0, true), y = r.getFloat32(4, true), z = r.getFloat32(8, true), d = Math.hypot(x, y, z);
  const id = c.getBigUint64(0, true), n = c.getUint16(8, true), f = c.getUint16(10, true), hip = id >> 63n ? Number(id & 0x7fffffffffffffffn) : null;
  return { x, y, z, p: r.getUint32(12, true), id: hip === null ? id.toString() : null, hip, near: n ? d * n / 65535 : NaN, far: f ? d * 65535 / f : Infinity,
    values: v ? starValues(v) : null };
}

/** stars.bin's row -> the row in tile order, for the rows objects.json names (rows.json); undefined for any other. And
 *  the rows the build left out on purpose (#99: a two-layer build lists them in left_out; a star the recipe leaves out
 *  is not drawn, which is no reason to rebuild). */
export async function tileRows(): Promise<{ rows: Map<number, number>; leftOut: Set<number> }> {
  const b = await openBuild();
  const res = await fetch(b.base + "rows.json");
  if (!res.ok) throw new Error(`${b.base}rows.json: HTTP ${res.status}`);
  const r: { file: number[]; tiles: number[]; left_out?: number[] } = await res.json();
  return { rows: new Map(r.file.map((f, i) => [f, r.tiles[i]])), leftOut: new Set(r.left_out ?? []) };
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
  // t is the thread's place in the page list: the tiles dispatch one row of workgroups, pages times 32
  code = swap(code, `
fn draw(t: u32) {
  if (t >= frame.count) { return; }
  let i = starRow(t);
  if (i == NO_ROW) { return; }
  let st = stars[i];`, `
fn draw(t: u32) {
  let e = t >> 13u;
  let k = t & 8191u;
  if (k >= pages[e].count) { return; }
  let i = pages[e].row + k;
  let slot = pages[e].start + k;
  let st = stars[slot];`, 1);
  // in view (#119): every star of a page the cut draws counts, a page fading in or out too, while its weight is above 0
  code = swap(code, `
  if (t < frame.drawn) {
    let s = project(st.pos);`, `
  if (pages[e].weight > 0.0) {
    let s = project(st.pos);`, 1);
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
  side: Record<string, GPUBuffer>;      // 1.4's value maps (#99): a tile's side file of a byte a star, by its extension (.m, .a)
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
  // the trees drawn: the Measured stars, and those ?trees= names (?trees=v,e); setTree turns one on or off
  const asked = params.get("trees")?.split(",") ?? (ATLAS === "full" ? ["v", "e"] : ["v"]);
  const trees = b.trees, on = trees.map((t, i) => asked.includes(t.name) || (i === 0 && !params.has("trees")));
  let nT = 0, nP = 0;
  const tile0 = trees.map((t) => { const x = nT; nT += t.index.tiles.length; return x; });
  const page0 = trees.map((t) => { const x = nP; nP += t.index.pages; return x; });
  const tParent = new Int32Array(nT), tFirst = new Int32Array(nT), tPages = new Int32Array(nT), tCount = new Int32Array(nT);
  const tTree = new Uint8Array(nT), tRow = new Float64Array(nT), tC = new Float64Array(nT * 3), tHalf = new Float64Array(nT);
  const tKid = new Int32Array(nT * 8).fill(-1);
  const tKids: number[][] = [], tPath: string[] = [];
  const tOct = new Uint8Array(nT), tMapBytes = new Uint32Array(nT), tMapCells = new Uint32Array(nT), tScale = new Float32Array(nT), tGrid = new Uint8Array(nT), tBins = new Uint8Array(nT);
  const pTile = new Int32Array(nP), pK = new Int32Array(nP), pCount = new Int32Array(nP), pL = new Float64Array(nP);
  const pAt = new Float64Array(nP * 3), pageLight = new Float32Array(nP * 8);   // where a page's brightest star is; its light by octant
  // a page's light in its brightest cell of its tile's map, once its stars are here (cellOf): 0 until then
  const pCell = new Float32Array(nP);
  // a map's cell with the most light, and where it is (readMap)
  const tMaxL = new Float32Array(nT), tMaxAt = new Float64Array(nT * 3);
  // each frame: the brightest cells of a tile's pages that change, summed (the pages' fade)
  const tileSum = new Float64Array(nT), sumHit: number[] = [];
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
      pageLight.set(ix.pageLight.subarray(k * 8, k * 8 + 8), p * 8);
    }
  });
  const totalStars = trees.reduce((s, t) => s + t.index.stars, 0);

  // ---- slabs and slots: slot s is page s & 1023 of slab s >> 10; slot 0 is the Sun's ----
  const slabs: Slab[] = [], lists: ArrayBuffer[] = [], free: number[] = [];
  const more: Record<"stage" | "bake" | "kept", ArrayBuffer[]> = { stage: [], bake: [], kept: [] };
  const slot = new Int32Array(nP).fill(-1), slotPage = new Int32Array(SLABS * SLAB_PAGES).fill(-1);
  const state = new Uint8Array(nP);        // 0 not here, 1 on its way, 2 in its slot
  let typesOn = false, typeBufs: GPUBuffer[] = [];
  const sideBufs: Record<string, GPUBuffer[]> = {};   // the value maps' side files loaded, by extension: a buffer a slab
  const typeBuffer = () => device.createBuffer({ label: "slab types", size: SLAB_PAGES * PAGE_STARS, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  // a slab past the first is used once the GPU has said it made it (checkedBuffer); if it could not, the pool keeps the
  // slabs it has (#100: Firefox's WebGPU ran out of memory where Chrome's did not)
  let slabMax = SLABS, slabComing = false;
  const slabDesc = (s: number): GPUBufferDescriptor => ({ label: `slab ${s} stars`, size: SLAB_PAGES * PAGE_STARS * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  function grow() {
    if (slabs.length >= slabMax || slabComing) return false;
    if (!slabs.length) { addSlab(device.createBuffer(slabDesc(0))); return true; }
    const s = slabs.length, c = checkedBuffer(device, slabDesc(s));
    slabComing = true;
    void c.ok.then((ok) => {
      slabComing = false;
      if (ok) { addSlab(c.buf); changes++; evictable = spare = null; }
      else { slabMax = s; console.warn(`the pool keeps ${s} slabs of stars: the GPU could not make another`); }
    });
    return false;
  }
  function addSlab(stars: GPUBuffer) {
    const s = slabs.length;
    const list = () => device.createBuffer({ label: `slab ${s} list`, size: SLAB_PAGES * ENTRY, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    slabs.push({
      stars,
      list: list(), types: null, side: {}, pages: SLAB_PAGES, entries: 0, inView: 0,
      stage: list(), bake: list(), kept: list(), staged: 0, baking: 0, keptN: 0,
    });
    lists.push(new ArrayBuffer(SLAB_PAGES * ENTRY));
    for (const k of ["stage", "bake", "kept"] as const) more[k].push(new ArrayBuffer(SLAB_PAGES * ENTRY));
    if (typesOn) { typeBufs.push(typeBuffer()); slabs[s].types = typeBufs[s]; }
    for (const [ext, bufs] of Object.entries(sideBufs)) { bufs.push(typeBuffer()); slabs[s].side[ext] = bufs[s]; }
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
  let cutReach = 0;
  function cut(P: V3, limit: number, out: Int32Array, keys: Float64Array) {
    H.clear(); cuts++;
    let pathLeft = 0, reach = Infinity;
    for (const t of pathOf(P)) {
      pathAt[t] = cuts; pathLeft += tPages[t];
      for (let a = 0; a < 3; a++) reach = Math.min(reach, tHalf[t] - Math.abs(P[a] - tC[t * 3 + a]));
    }
    const key = (p: number) => {
      const t = pTile[p];
      if (d2At[t] !== cuts) { d2At[t] = cuts; const n = near2(t, P); d2[t] = Math.max(n, NEAR); if (n > 0) reach = Math.min(reach, Math.sqrt(n)); }
      return pL[p] / d2[t];
    };
    for (const r of roots) if (on[tTree[r]] && tPages[r]) H.push(key(tFirst[r]), tFirst[r]);
    let n = 0, stars = 0;
    while (H.n) {
      const k = H.top, p = H.pop(), t = pTile[p], path = pathAt[t] === cuts;
      if (n >= slabMax * SLAB_PAGES - 1) break;
      if (n && stars + pCount[p] > limit && !path) { if (!pathLeft) break; continue; }   // full: only the path still goes in
      if (path) pathLeft--;
      out[n] = p; keys[n++] = k; stars += pCount[p];
      if (pK[p] + 1 < tPages[t]) H.push(Math.min(k, key(p + 1)), p + 1);
      else for (const c of tKids[t]) if (tPages[c]) H.push(Math.min(k, key(tFirst[c])), tFirst[c]);
    }
    cutReach = reach;
    return n;
  }
  /** Every page in the cut's order from P, with no budget: the order the kept picture fills in. It is made as far as
   *  it is wanted, a frame at a time (more(): up to a time), from a heap of its own that is kept between frames. */
  const FH = heap(nP + 1), fd2 = new Float64Array(nT), fd2At = new Uint32Array(nT);
  let fillCuts = 0;
  function orderFrom(P: V3) {
    FH.clear(); fillCuts++;
    const at = new Int32Array(nP), key = (p: number) => {
      const t = pTile[p];
      if (fd2At[t] !== fillCuts) { fd2At[t] = fillCuts; fd2[t] = Math.max(near2(t, P), NEAR); }
      return pL[p] / fd2[t];
    };
    for (const r of roots) if (on[tTree[r]] && tPages[r]) FH.push(key(tFirst[r]), tFirst[r]);
    let n = 0;
    return {
      get n() { return n; }, at, get done() { return FH.n === 0; },
      /** More of the order, until it holds want pages or ms have gone. */
      more(want: number, ms: number) {
        const t0 = performance.now();
        while (FH.n && n < want) {
          const k = FH.top, p = FH.pop(), t = pTile[p];
          at[n++] = p;
          if (pK[p] + 1 < tPages[t]) FH.push(Math.min(k, key(p + 1)), p + 1);
          else for (const c of tKids[t]) if (tPages[c]) FH.push(Math.min(k, key(tFirst[c])), tFirst[c]);
          if ((n & 255) === 0 && performance.now() - t0 > ms) break;
        }
      },
    };
  }
  const cutP = new Int32Array(nP), cutK = new Float64Array(nP), aheadP = new Int32Array(nP), aheadK = new Float64Array(nP);
  let nCut = 0, nAhead = 0, cutStars = 0, openPages = 0, flightRoom = 0;   // flightRoom: pages of the cut let go for a flight's end (#100)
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
  let fillOn = "";   // the trees on when the fill order was made: a tree on or off makes it again
  let fill: ReturnType<typeof orderFrom> | null = null, fillFrom: V3 | null = null, fillStart = 0, keepA = 0, nStaged = 0, nBaked = 0, bakedStars = 0;
  let fillFacing: V3 | null = null;
  const bakedList: number[] = [];           // the baked pages
  // the batch fading in toward the picture: its pages, its weight (ws), its brightest star's brightness and its
  // brightest cell's (batchCell), the frame it began
  let batch: number[] = [], ws = 0, batchB = 0, batchCell = 0, batchFrame = 0;
  let restBytes = 0, visitBytes = 0, keepComplete = false, rebakeLeft = 0, rebaking = false;
  const visited = new Uint8Array(nP);      // fetched once this visit: costs nothing more from the visit's limit
  let bakeNow: number[] = [];
  // a count of what can change the picture's wants: pages coming and going, the cut, the weights. A scan of the order
  // that wanted nothing is not made again until it changes
  let changes = 0, quietAt = -1;
  /** A page's weight as drawn by the lists: a baked page the cut lists shows what the picture does not. */
  const ew = (p: number) => baked[p] ? w[p] * (1 - keepA) : w[p];

  // ---- the light maps (build_tiles.py, MAP) ----
  // A tile's map, once its first page has brought it, stays here and on the GPU, in one run of cells: each cell's
  // number, the map's light by bin (the file's half floats), where the light sits, the cell of the parent's map it lies
  // in, and its tile. The remainder is worked out on the GPU (lightmap.ts), as the map's light at its weight less the
  // light the drawn stars and the children's maps take off each cell (D). Here only the changes are said: the pages
  // whose weight changed this frame, whose stars the drawn pass adds to their cells at the new weight less the old, and
  // the maps whose weight changed, whose cells the children's pass adds to their parent's. D is in fixed point and a
  // star's share is rounded the same way both times, so a page that comes and goes leaves nothing behind. The kept
  // picture's pages go the same way into a part of their own (Dk), taken off where the picture covers the cell. So the
  // work here grows with the pages and maps that change, not with the cells or the tiles there are.
  // lmax: the light of the map's brightest cell (mapBrightest's bound)
  type TileMap = { n: number; cells: Uint16Array; L: Float32Array; pos: Float32Array; base: number; rec: ArrayBuffer; up: boolean; lmax: number };
  const maps: (TileMap | null)[] = new Array(nT).fill(null);
  const mapped: number[] = [];             // tiles with a map, in tile order (a parent before its children)
  const mw = new Float32Array(nT), mwWas = new Float32Array(nT);   // a map's weight
  const dW = new Float32Array(nP), dK = new Uint8Array(nP), dM = new Float32Array(nT);   // the weights D and Dk hold
  const dAt = new Uint32Array(nP);         // the frame a page's weight in D last changed: its slot is not reused then
  const half = (h: number) => {   // an IEEE half float
    const e = (h >> 10) & 31, m = h & 1023, s = h & 32768 ? -1 : 1;
    return e === 0 ? s * m * 2 ** -24 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * 2 ** (e - 15);
  };
  const CELL = 48;                         // pos, number; the light's 8 half floats; up, tile; 0, 0
  // a cell's D and Dk by bin, as shares of the bin's light (2^22 its whole, lightmap.ts), then its light as last
  // shown and the frame it was (the maps' pop)
  const ACC = 80;
  // The cells are held in runs, one a map, reused once a map has left (a map leaves when its cells pass the budget,
  // below). The buffers double as the runs need, and only once the GPU has said it could make them (checkedBuffer):
  // the owner's Firefox ran out of GPU memory on a long visit, the remainders' buffer doubled past 2 GiB as every map
  // seen stayed, and the passes that read it stopped for good: the stars froze (#100, 2026-12-23). A buffer is never
  // larger than the device's limits allow, nor than MAX_CELLS
  const cellRuns = runs(), chunkRuns = runs();
  const bindable = Math.min(device.limits.maxBufferSize, device.limits.maxStorageBufferBindingSize);
  let cellMax = 1 << 16;
  while (cellMax < MAX_CELLS && cellMax * 2 * ACC <= bindable) cellMax *= 2;
  let cellCap = 1 << 16, cellVersion = 0, growing = false;
  const cellBuffers = (cap: number) => ({
    cells: device.createBuffer({ label: "map cells", size: cap * CELL, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC }),
    acc: device.createBuffer({ label: "map remainders", size: cap * ACC, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC }),
  });
  let cb = cellBuffers(cellCap);
  /** The cell buffers twice as large, in place of these once the GPU has made them; if it cannot, they stay as they are
   *  and grow no more. */
  function growCells() {
    if (growing || cellCap >= cellMax) return;
    growing = true;
    const cap = cellCap * 2, a = checkedBuffer(device, { label: "map cells", size: cap * CELL, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC }),
      b = checkedBuffer(device, { label: "map remainders", size: cap * ACC, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    void Promise.all([a.ok, b.ok]).then(([okA, okB]) => {
      growing = false;
      if (!okA || !okB) { a.buf.destroy(); b.buf.destroy(); cellMax = cellCap; console.warn(`the maps' cells stay at ${cellCap}: the GPU could not make room for ${cap}`); return; }
      const was = cb, end = cellRuns.end, enc = device.createCommandEncoder();
      enc.copyBufferToBuffer(was.cells, 0, a.buf, 0, end * CELL);
      enc.copyBufferToBuffer(was.acc, 0, b.buf, 0, end * ACC);
      device.queue.submit([enc.finish()]);
      for (const x of Object.values(was)) x.destroy();
      cb = { cells: a.buf, acc: b.buf }; cellCap = cap; cellVersion++; changes++;
    });
  }
  /** A run of n cells for a new map, or -1 while there is no room (the buffers growing, or the maps over the budget
   *  and some yet to leave). A run reused is cleared of what the map before it left there. */
  function allocCells(n: number) {
    const base = cellRuns.alloc(n);
    if (base + n > cellCap) { cellRuns.free(base, n); growCells(); if (cellCap >= cellMax) starved = true; return -1; }
    if (base < cellRuns.reused) { const enc = device.createCommandEncoder(); enc.clearBuffer(cb.acc, base * ACC, n * ACC); device.queue.submit([enc.finish()]); }
    if (cellRuns.end > cellCap * 0.5) growCells();
    return base;
  }
  function readMap(t: number, b: Uint8Array) {
    const n = tMapCells[t], G = tGrid[t], B = tBins[t], v = new DataView(b.buffer, b.byteOffset, tMapBytes[t]);
    const cells = new Uint16Array(n), L = new Float32Array(n * 8), pos = new Float32Array(n * 3);
    const cs = 2 * tHalf[t] / G, lo = [0, 1, 2].map((a) => tC[t * 3 + a] - tHalf[t]);
    const base = allocCells(n);
    if (base < 0) return false;
    const rec = new ArrayBuffer(n * CELL), rf = new Float32Array(rec), ru = new Uint32Array(rec);
    let h = 6 * n + (6 * n) % 2;
    for (let i = 0; i < n; i++) {
      const c = cells[i] = v.getUint16(2 * i, true), mask = b[2 * n + i], ijk = [Math.floor(c / (G * G)), Math.floor(c / G) % G, c % G];
      const o = i * (CELL / 4), hv = [0, 0, 0, 0, 0, 0, 0, 0];
      for (let k = 0; k < B; k++) if (mask >> k & 1) { hv[k] = v.getUint16(h, true); L[i * 8 + k] = half(hv[k]) * tScale[t]; h += 2; }
      for (let a = 0; a < 3; a++) pos[i * 3 + a] = rf[o + a] = lo[a] + (ijk[a] + b[3 * n + i * 3 + a] / 255) * cs;
      ru[o + 3] = c;
      for (let k = 0; k < 4; k++) ru[o + 4 + k] = hv[2 * k] | (hv[2 * k + 1] << 16);
      ru[o + 8] = 0xffffffff; ru[o + 9] = t;
    }
    // the cell with the most light (mapBrightest's bound), and where it is, for the fade's cap (MAP_POP_STEPS)
    let lmax = 0, mi = 0;
    for (let i = 0; i < n; i++) { let l = 0; for (let k = 0; k < 8; k++) l += L[i * 8 + k]; if (l > lmax) { lmax = l; mi = i; } }
    maps[t] = { n, cells, L, pos, base, rec, up: false, lmax };
    tMaxL[t] = lmax; for (let a = 0; a < 3; a++) tMaxAt[t * 3 + a] = pos[mi * 3 + a];
    addChunks(t);
    let lo2 = 0, hi2 = mapped.length;
    while (lo2 < hi2) { const m = (lo2 + hi2) >> 1; if (mapped[m] < t) lo2 = m + 1; else hi2 = m; }
    mapped.splice(lo2, 0, t);
    if (tParent[t] >= 0 && maps[tParent[t]]) { placeUp(t); kidMaps[tParent[t]]++; }
    else device.queue.writeBuffer(cb.cells, base * CELL, rec);
    for (const c of tKids[t]) if (maps[c]) { placeUp(c); kidMaps[t]++; }
    return true;
  }
  // ---- the maps' budget (mapBudget): past it, maps leave, as pages do, the least wanted first. A map may leave once
  // none of its tile's pages is here or baked and no child's map is here: its light goes back to its parent's cells over
  // a moment (its weight eases out), and two frames after its weight and its part in the parent's are nothing, its cells
  // and chunks are free for the next map. A page of its tile wanted again keeps it ----
  const kidMaps = new Uint16Array(nT), leaving = new Uint8Array(nT), goneAt = new Uint32Array(nT);
  // at rest, past 70 % of the cells; on a flight only past 90 %: a map leaving puts its light on its parent's cells, and
  // a flight is where that would show (the flight check's Galaxy view lands on such parent cells)
  const mapBudget = (flying: boolean) => Math.floor(cellMax * (flying ? 0.9 : 0.7));
  const quiet = (t: number) => {
    for (let k = 0; k < tPages[t]; k++) { const p = tFirst[t] + k; if (state[p] || dK[p]) return false; }
    return kidMaps[t] === 0;
  };
  let leaveScan = 0, starved = false, starvedUntil = 0;   // starved: a map refused; its maps leave on a flight too, 2 s
  function mapsLeave(P: V3, vis1: (t: number) => boolean, flying: boolean) {
    let dropped = 0;
    for (const t of mapped) {
      if (!leaving[t]) continue;
      if (!quiet(t)) { leaving[t] = 0; goneAt[t] = 0; continue; }
      if (mw[t] > 0 || mwWas[t] > 0 || dM[t] > 0) { goneAt[t] = 0; continue; }
      if (!goneAt[t]) goneAt[t] = stamp;
      else if (stamp - goneAt[t] >= 2) { dropMap(t); dropped++; }
    }
    if (dropped) { let o = 0; for (const t of mapped) if (maps[t]) mapped[o++] = t; mapped.length = o; }
    // twice a second past the budget: the maps that may leave, out of view first, then the farthest. A map refused for
    // want of room (starved) makes room at once, on a flight too, a quarter million cells at least (the free runs may
    // be too short for it): its tile's pages wait for it
    const budget = mapBudget(flying && !starved), was = starved;
    if (!starved && (cellRuns.held <= budget || ++leaveScan % 30)) return;
    if (starved) starvedUntil = stamp + 120;
    starved = false;
    let over = Math.max(cellRuns.held - Math.floor(budget * 0.85), was ? 1 << 18 : 0);
    for (const t of mapped) if (leaving[t]) over -= maps[t]!.n;
    if (over <= 0) return;
    const may: number[] = [], key = new Map<number, number>();
    for (const t of mapped) if (!leaving[t] && !kidMaps[t] && tParent[t] >= 0 && !pathTiles.includes(t) && quiet(t)) {
      may.push(t); key.set(t, (vis1(t) ? 1 : 0) * 1e30 + 1 / Math.max(near2(t, P), NEAR));
    }
    may.sort((a, c) => key.get(a)! - key.get(c)!);
    // at most LEAVE_CELLS a scan: the maps leaving are read each frame (quiet), and a few at a time keep that small
    let marked = 0;
    for (const t of may) { if (over <= 0 || marked >= LEAVE_CELLS) break; leaving[t] = 1; over -= maps[t]!.n; marked += maps[t]!.n; }
  }
  function dropMap(t: number) {
    const M = maps[t]!;
    cellRuns.free(M.base, M.n); chunkRuns.free(chunk0[t], Math.ceil(M.n / CHUNK));
    maps[t] = null; leaving[t] = 0; goneAt[t] = 0; mw[t] = mwWas[t] = dM[t] = 0;
    if (tParent[t] >= 0) kidMaps[tParent[t]]--;
    mapsLeft++; changes++;   // out of mapped once this frame's leaving is done (mapsLeave)
  }
  let mapsLeft = 0;
  const find = (cells: Uint16Array, c: number) => {
    let lo = 0, hi = cells.length - 1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (cells[m] < c) lo = m + 1; else if (cells[m] > c) hi = m - 1; else return m; }
    return -1;
  };
  /** Each cell of a child's map: the cell of its parent's map it lies in (an even grid: each is in one octant). */
  function placeUp(c: number) {
    const M = maps[c]!, P = maps[tParent[c]]!, G = tGrid[c], g = G / 2, oct = tOct[c], ru = new Uint32Array(M.rec);
    const off = [oct & 1 ? g : 0, oct & 2 ? g : 0, oct & 4 ? g : 0];
    for (let j = 0; j < M.n; j++) {
      const id = M.cells[j], x = Math.floor(id / (G * G)), y = Math.floor(id / G) % G, z = id % G;
      const q = find(P.cells, ((off[0] + (x >> 1)) * G + off[1] + (y >> 1)) * G + off[2] + (z >> 1));
      if (q < 0) throw new Error(`tile ${tPath[c]}: light where its parent's map has none`);
      ru[j * (CELL / 4) + 8] = P.base + q;
    }
    M.up = true;
    device.queue.writeBuffer(cb.cells, M.base * CELL, M.rec);
  }
  // ---- this frame's changes for the GPU: the pages whose weight in D or Dk changed (the drawn pass, one list a slab),
  // and the maps whose weight in their parent's cells changed (the children's pass, one entry a chunk of cells) ----
  const DELTA = 64, KID = 32, ONE = 2 ** 22;
  let deltaData: ArrayBuffer[] = [], deltaN: number[] = [], deltaBufs: GPUBuffer[] = [];
  let kidData = new ArrayBuffer(1024 * KID), kidN = 0, kidBuf = device.createBuffer({ label: "map kids", size: 1024 * KID, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  let dropK = false;                       // the picture is gone: Dk is cleared
  function addDelta(p: number, wo: number, wn: number, ko: number, kn: number) {
    const t = pTile[p], M = maps[t]!, s = slot[p], k = s >> 10;
    while (deltaData.length <= k) { deltaData.push(new ArrayBuffer(64 * DELTA)); deltaN.push(0); deltaBufs.push(device.createBuffer({ label: "map deltas", size: 64 * DELTA, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST })); cellVersion++; }
    if ((deltaN[k] + 1) * DELTA > deltaData[k].byteLength) {
      const was = deltaData[k]; deltaData[k] = new ArrayBuffer(was.byteLength * 2); new Uint8Array(deltaData[k]).set(new Uint8Array(was));
      deltaBufs[k].destroy(); deltaBufs[k] = device.createBuffer({ label: "map deltas", size: deltaData[k].byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); cellVersion++;
    }
    const o = deltaN[k]++ * (DELTA / 4), u = new Uint32Array(deltaData[k]), f = new Float32Array(deltaData[k]), cs = 2 * tHalf[t] / tGrid[t];
    u[o] = (s & (SLAB_PAGES - 1)) * PAGE_STARS; u[o + 1] = pCount[p]; u[o + 2] = M.base; u[o + 3] = M.n;
    f[o + 4] = tC[t * 3] - tHalf[t]; f[o + 5] = tC[t * 3 + 1] - tHalf[t]; f[o + 6] = tC[t * 3 + 2] - tHalf[t]; f[o + 7] = cs;
    u[o + 8] = tGrid[t]; u[o + 9] = tBins[t]; f[o + 10] = 1 / (tScale[t] || 1); u[o + 11] = 0;
    f[o + 12] = wo; f[o + 13] = wn; f[o + 14] = ko; f[o + 15] = kn;
    dAt[p] = stamp;
  }
  function addKid(t: number, wo: number, wn: number) {
    const M = maps[t]!;
    for (let j = 0; j < M.n; j += CHUNK) {
      if ((kidN + 1) * KID > kidData.byteLength) {
        const was = kidData; kidData = new ArrayBuffer(was.byteLength * 2); new Uint8Array(kidData).set(new Uint8Array(was));
        kidBuf.destroy(); kidBuf = device.createBuffer({ label: "map kids", size: kidData.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); cellVersion++;
      }
      const o = kidN++ * (KID / 4), u = new Uint32Array(kidData), f = new Float32Array(kidData);
      u[o] = M.base + j; u[o + 1] = Math.min(CHUNK, M.n - j); f[o + 2] = (tScale[t] || 1) / (tScale[tParent[t]] || 1); u[o + 3] = 0;
      f[o + 4] = wo; f[o + 5] = wn; u[o + 6] = 0; u[o + 7] = 0;
    }
  }
  // ---- the maps' chunks: each map's, written once as it comes (where its cells are, its cube, its scale); and the
  // frame's list of them with their map's weight, of tiles in view first, then the rest ----
  const CHUNK_BYTES = 48, ORDER = 8;
  const chunk0 = new Int32Array(nT);       // a map's first chunk
  let chunkCap = 4096;
  let chunkRecs = device.createBuffer({ label: "map chunks", size: chunkCap * CHUNK_BYTES, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
  function addChunks(t: number) {
    const M = maps[t]!, n = Math.ceil(M.n / CHUNK), at = chunkRuns.alloc(n);
    if (at + n > chunkCap) {
      let cap = chunkCap; while (at + n > cap) cap *= 2;
      const now = device.createBuffer({ label: "map chunks", size: cap * CHUNK_BYTES, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
      const enc = device.createCommandEncoder(); enc.copyBufferToBuffer(chunkRecs, 0, now, 0, chunkCap * CHUNK_BYTES); device.queue.submit([enc.finish()]);
      chunkRecs.destroy(); chunkRecs = now; chunkCap = cap; cellVersion++;
    }
    const rec = new ArrayBuffer(n * CHUNK_BYTES), cu = new Uint32Array(rec), cf = new Float32Array(rec), cs = 2 * tHalf[t] / tGrid[t];
    for (let j = 0, i = 0; j < M.n; j += CHUNK, i++) {
      const o = i * (CHUNK_BYTES / 4);
      cu[o] = M.base + j; cu[o + 1] = Math.min(CHUNK, M.n - j); cf[o + 2] = cs; cu[o + 3] = tGrid[t];
      cf[o + 4] = tC[t * 3] - tHalf[t]; cf[o + 5] = tC[t * 3 + 1] - tHalf[t]; cf[o + 6] = tC[t * 3 + 2] - tHalf[t]; cf[o + 7] = tScale[t] || 1;
    }
    device.queue.writeBuffer(chunkRecs, at * CHUNK_BYTES, rec);
    chunk0[t] = at;
  }
  let chunkList = device.createBuffer({ label: "map order", size: 4096 * ORDER, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  let chunkData = new ArrayBuffer(4096 * ORDER), chunksInView = 0, chunksAll = 0;
  // the maps' pop and the camera's cell, from the GPU (lightmap.ts): read back a frame or two late
  let insideShare = 0, litCells = 0;

  // ---- the numbers of the scripted flight and the checks ----
  let C = curve(2), mapCells = 0, pathTiles: number[] = [], pathStars = 0;
  let pop = 0, popAt = "", popEver = 0;
  const stats = { bytes: 0, requests: 0, typeBytes: 0, cpuMs: 0, dropped: 0, noRoom: 0 };
  const cpuLog: number[] = [];
  // and its parts: the cut, the weights, the kept picture's pages, the maps' remainders, the lists, fetching
  const partLog: number[][] = [];
  // dropped: requests given up for more urgent ones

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
  let evictable: number[] | null = null, spare: number[] | null = null;
  /** forCut: the page is for the cut, here or at the camera's next place. The kept picture's pages not yet staged give
   *  way to it: the picture's pages are fetched only once the cut's are in, but a page it wanted before (the cut has
   *  changed since, or a tree was turned off) must not hold a slot the cut needs (#100: with every slot taken, turning
   *  the Estimated stars off left 293 slots to the picture's pages and the cut's last 321 pages never came) */
  function place(P: V3, forCut = false): number {
    if (!free.length && !grow()) {
      if (!evictable || !spare) {
        evictable = []; spare = [];
        // over the slots, not the pages: a page whose weight in the maps changed this frame keeps its slot (the drawn
        // pass reads its stars), and one still in D keeps it too
        for (let q = 0; q < slotPage.length; q++) {
          const p = slotPage[q];
          if (p >= 0 && state[p] === 2 && !listed[p] && !staged[p] && wanted[p] !== stamp && wantedAhead[p] !== stamp && dW[p] === 0 && dAt[p] !== stamp) (fillWant[p] !== stamp ? evictable : spare).push(p);
        }
        const k = (p: number) => pL[p] / Math.max(near2(pTile[p], P), NEAR);
        evictable.sort((a, c) => k(c) - k(a));   // the least wanted last
        spare.sort((a, c) => k(c) - k(a));
      }
      const p = evictable.length ? evictable.pop() : forCut ? spare.pop() : undefined;
      if (p === undefined) return -1;
      free.push(slot[p]); slotPage[slot[p]] = -1; slot[p] = -1; state[p] = 0; resident -= pCount[p]; changes++;
    }
    return free.pop()!;
  }
  function writeTypes(p: number, ty: Uint8Array, at: number, bufs = typeBufs) {
    const s = slot[p], n = pCount[p], part = new Uint8Array(Math.ceil(n / 4) * 4);   // a write is whole words: the slot has room
    part.set(ty.subarray(at, at + n));
    device.queue.writeBuffer(bufs[s >> 10], (s & (SLAB_PAGES - 1)) * PAGE_STARS, part);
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
      const sides = await Promise.all(Object.keys(sideBufs).map(async (ext) => [ext, await stream(url + ext, s0, s1, whole, r.stop.signal)] as const));
      await stream(url + ".bin", from, to, whole, r.stop.signal, (rec, n) => {
        if (head && !maps[t] && n >= head && !readMap(t, rec.subarray(0, head))) { r.stop.abort(); throw NO_ROOM; }
        for (; k <= k1; k++) {
          const p = tFirst[t] + k, s = slot[p], at = (k - k0) * PAGE_STARS, b = head + at * 16;
          if (n < b + pCount[p] * 16) break;
          const recs = rec.subarray(b, b + pCount[p] * 16);
          device.queue.writeBuffer(slabs[s >> 10].stars, (s & (SLAB_PAGES - 1)) * PAGE_STARS * 16, recs);
          if (ty) writeTypes(p, ty, at);
          for (const [ext, b] of sides) if (sideBufs[ext]) writeTypes(p, b, at, sideBufs[ext]);
          state[p] = 2; resident += pCount[p]; slotPage[s] = p; changes++;
          if (!pCell[p]) pCell[p] = cellOf(t, recs, pCount[p]);
          if (!counted[p]) { counted[p] = 1; took(recs, tRow[t] + k * PAGE_STARS); }
        }
      });
      failures = 0;
    } catch (e) {
      for (; k <= k1; k++) { const p = tFirst[t] + k; free.push(slot[p]); slot[p] = -1; state[p] = 0; }   // those not in
      changes++;
      if (e === NO_ROOM) { retryAt[t] = performance.now() + 250; stats.noRoom++; return; }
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
      while (flightRoom && i < nCut && wanted[cutP[i]] !== stamp) i++;   // let go for the flight's end
      if (flying) return j < nAhead ? aheadP[j++] : i < nCut ? cutP[i++] : -1;
      if (i < nCut && (j >= nAhead || cutK[i] >= aheadK[j])) return cutP[i++];
      if (j < nAhead) return aheadP[j++];
      // then the kept picture's, in its order (it starts once the atlas is open)
      if (fill) while (f < fill.n) { const p = fill.at[f++]; if (fillWant[p] === stamp) return p; }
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
        const q = tFirst[t] + k, s = place(P, wanted[q] === stamp || wantedAhead[q] === stamp);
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
  /** How bright, on one of its pixels, the brightest a batch's pages can make a cell of their tiles' maps from P: what
   *  shows as the batch's light goes from the maps to its stars. From the index (a page's light), so at most that. */
  /** The light of a page's stars in the cell of its tile's map that holds the most of it. A page of a star cluster
   *  (#99 far stars) holds nearly all of its light in one cell; a page of the field spreads it over hundreds. */
  let cellSums = new Float64Array(0);
  const cellHit: number[] = [];
  function cellOf(t: number, recs: Uint8Array, n: number) {
    const G = tGrid[t], cs = 2 * tHalf[t] / G, lo = [0, 1, 2].map((a) => tC[t * 3 + a] - tHalf[t]);
    if (cellSums.length < G * G * G) cellSums = new Float64Array(G * G * G);
    const v = new DataView(recs.buffer, recs.byteOffset, n * 16);   // the records need not start on a word
    const cell = (i: number, a: number) => Math.min(G - 1, Math.max(0, Math.floor((v.getFloat32(i * 16 + a * 4, true) - lo[a]) / cs)));
    let best = 0;
    for (let i = 0; i < n; i++) {
      const k = (cell(i, 0) * G + cell(i, 1)) * G + cell(i, 2);
      if (!cellSums[k]) cellHit.push(k);
      cellSums[k] += Math.pow(10, -0.4 * ((v.getUint32(i * 16 + 12, true) & 0xffff) / 1000 - 15));
      if (cellSums[k] > best) best = cellSums[k];
    }
    for (const k of cellHit) cellSums[k] = 0;
    cellHit.length = 0;
    return best || 1e-30;
  }
  /** How bright, on one of its pixels, a map's cell with the most light shows from P; where the camera is in that cell,
   *  which the maps' pass leaves out, the brightest of the others (mapBrightest: every cell, so only then). */
  function mapCellBright(t: number, P: V3, exposure: number, fpx: number) {
    if (!(tMaxL[t] > 0)) return 0;
    const side = 2 * tHalf[t] / tGrid[t], x = tMaxAt[t * 3] - P[0], y = tMaxAt[t * 3 + 1] - P[1], z = tMaxAt[t * 3 + 2] - P[2];
    const d2 = x * x + y * y + z * z;
    if (d2 < 0.75 * side * side) {
      // the bound on its brightest cell, as floorOf: below where the cap slows the fade, the cells are not read
      const bound = tMaxL[t] * 100 * exposure / Math.max(4 * near2(t, P), (side * fpx) ** 2);
      return bound <= 2 * MAP_POP_STEPS * C.one / (FADE - 1) ? bound : mapBrightest(t, P, exposure, fpx);
    }
    return tMaxL[t] * 100 / d2 * exposure / Math.max(2, side * fpx / Math.sqrt(d2)) ** 2;
  }
  /** How bright, on one of its pixels, a page's brightest cell shows from P, as batchBrightest. */
  function cellBright(p: number, P: V3, exposure: number, fpx: number) {
    if (!(pCell[p] > 0)) return 0;
    const t = pTile[p], x = pAt[p * 3] - P[0], y = pAt[p * 3 + 1] - P[1], z = pAt[p * 3 + 2] - P[2], d2 = Math.max(x * x + y * y + z * z, 1e-12);
    const px = Math.max(2, 2 * tHalf[t] / tGrid[t] * fpx / Math.sqrt(d2)) ** 2;
    return pCell[p] * 100 / d2 * exposure / px;
  }
  function batchBrightest(pages: number[], P: V3, exposure: number, fpx: number) {
    let b = 0;
    for (const p of pages) {
      const t = pTile[p], x = pAt[p * 3] - P[0], y = pAt[p * 3 + 1] - P[1], z = pAt[p * 3 + 2] - P[2], d2 = Math.max(x * x + y * y + z * z, 1e-12);
      let l = 0; for (let k = 0; k < 8; k++) l += pageLight[p * 8 + k];
      const px = Math.max(2, 2 * tHalf[t] / tGrid[t] * fpx / Math.sqrt(d2)) ** 2;
      b = Math.max(b, l * 100 / d2 * exposure / px);
    }
    return b;
  }
  /** How bright, on one of its pixels, a map's brightest cell shows from P (a cell two pixels wide at least, as the
   *  maps' pass draws it). The cell the camera is in is left out: the pass leaves it out too. */
  function mapBrightest(t: number, P: V3, exposure: number, fpx: number) {
    const M = maps[t];
    if (!M) return 0;
    const side = 2 * tHalf[t] / tGrid[t], in2 = 0.75 * side * side;
    let b = 0;
    for (let i = 0; i < M.n; i++) {
      let l = 0; for (let k = 0; k < 8; k++) l += M.L[i * 8 + k];
      if (!(l > 0)) continue;
      const x = M.pos[i * 3] - P[0], y = M.pos[i * 3 + 1] - P[1], z = M.pos[i * 3 + 2] - P[2], d2 = x * x + y * y + z * z;
      if (d2 < in2) continue;
      const px = Math.max(2, side * fpx / Math.sqrt(d2)) ** 2;
      b = Math.max(b, l * 100 / d2 * exposure / px);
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
  let cutFrom: V3 | null = null, cutLimit = -1, cutOn = "", aheadFrom: V3 | null = null;
  // The cut is made again only when the camera has moved far enough to change it: a tile's key goes as 1 / d^2, so a move
  // of under CUT_MOVE of the distance to the nearest cube the cut looked at (or to the faces of those round the camera)
  // changes no key by more than about 2 CUT_MOVE, which can move a page by no more than that across the budget's edge
  const CUT_MOVE = 0.002;
  let reachAt = 0;
  function update(v: View) {
    const t0 = performance.now();
    if (C.tone !== v.tone) C = curve(v.tone);
    stamp++; evictable = null; spare = null;
    if (free.length < SLAB_PAGES / 4) grow();   // the next slab asked for before the slots run out: it comes once checked
    const frames = Math.min(v.dt, 0.1) * 60, P = v.pos, rate = Math.pow(FADE, frames);
    // the cut, made again only when the camera has moved, the budget changed or a tree was turned on or off
    const onKey = on.join();
    const moved = cutFrom ? Math.hypot(P[0] - cutFrom[0], P[1] - cutFrom[1], P[2] - cutFrom[2]) : Infinity;
    if (!(moved <= CUT_MOVE * reachAt) || cutLimit !== v.limit || cutOn !== onKey) {
      nCut = cut(P, v.limit, cutP, cutK); reachAt = cutReach;
      cutFrom = [...P]; cutLimit = v.limit; cutOn = onKey; changes++;
      pathTiles = pathOf(P); pathStars = 0;
      for (const t of pathTiles) pathStars += tCount[t];
    }
    cutStars = 0;
    for (let k = 0; k < nCut; k++) { wanted[cutP[k]] = stamp; rank[cutP[k]] = k; cutStars += pCount[cutP[k]]; }
    const A = v.ahead;
    if (A && !(aheadFrom && aheadFrom[0] === A[0] && aheadFrom[1] === A[1] && aheadFrom[2] === A[2] && cutLimit === v.limit)) { nAhead = cut(A, v.limit, aheadP, aheadK); aheadFrom = [...A]; }
    else if (!A) { nAhead = 0; aheadFrom = null; }
    for (let k = 0; k < nAhead; k++) { wantedAhead[aheadP[k]] = stamp; rankAhead[aheadP[k]] = k; }
    const tCut = performance.now();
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
    // #100: on a flight, the end's cut is fetched first, but a page needs a slot, and when the cut here takes every slot
    // a slot comes free only as a page of it fades out after the flight: the last page the end wants came 0.9 s late.
    // So on a flight the end's pages not yet in get room from the pages of the cut here that are out of view and not
    // wanted at the end, the dimmest first: they leave the cut (their light goes back to the maps, out of view too) and
    // their slots go to the end's pages. Nothing in view leaves, so the flight's own view keeps every star it draws
    flightRoom = 0;
    if (v.flying && nAhead) {
      let need = 0, room = free.length;
      for (let k = 0; k < nAhead; k++) { const p = aheadP[k]; if (state[p] !== 2 && wanted[p] !== stamp) need++; }
      if (need > room) for (const q of slotPage) if (q >= 0 && state[q] === 2 && wanted[q] !== stamp && wantedAhead[q] !== stamp && !listed[q] && !staged[q]) room++;
      for (let k = nCut - 1; k >= 0 && need > room + flightRoom; k--) {
        const p = cutP[k], t = pTile[p];
        if (wantedAhead[p] === stamp || vis1(t) || pathTiles.includes(t)) continue;
        wanted[p] = 0; cutStars -= pCount[p]; flightRoom++;
      }
    }
    // the maps' weights, in tile order, parents first: toward 1 once a map is here, its tree is on and its parent's is
    // in, never more than its parent's. A map's light moves between its own cells and its parent's, so its weight eases
    // as a page's does (ease): what comes in starts where it shows as one step, on the cells it comes to, and what goes
    // goes all at once only when it shows as less than one step. A map weight that fell by the fade's ratio from 1
    // put 15 % of a child's light on its parent's cell in one frame: a parent cell that showed almost nothing grew by
    // 10 steps in 1/60 s at the Galaxy view's flight (#100)
    mapsLeave(P, vis1, v.flying);
    // maps leaving fade out at rest, or on a flight only past its budget: their light moving to the parents' cells
    // showed on the flight to the Galaxy view
    const goNow = !v.flying || cellRuns.held > mapBudget(true) || stamp < starvedUntil;
    const fpx0 = v.H / (2 * v.tanY);
    // a map's floor is 1/64 whenever even the bound on its brightest cell shows as less than 64 steps: then its cells
    // are not read (the floors read every cell of a map coming or going, each frame: 7 ms frames on a flight with maps
    // leaving and coming back, #100)
    const floorOf = (t: number) => {
      const M = maps[t];
      if (M && M.lmax * 100 * v.exposure / Math.max(4 * near2(t, P), (2 * tHalf[t] / tGrid[t] * fpx0) ** 2) <= 64 * C.one) return 1 / 64;
      const b = mapBrightest(t, P, v.exposure, fpx0); return Math.min(1 / 64, b > 0 ? C.one / b : 1);
    };
    for (const t of mapped) {
      mwWas[t] = mw[t];
      const q = tParent[t], up = q < 0 ? 1 : mw[q];
      const comes = on[tTree[t]] && up > 0 && !(leaving[t] && goNow);
      if (comes ? mw[t] >= Math.min(up, 1) : !(mw[t] > 0)) { if (comes) mw[t] = Math.min(up, 1); continue; }
      // the floors on the map's own cells (fc) and on its parent's (fp), worked out only when the ease reads them
      let fc = -1, fp = -1;
      const FC = () => fc < 0 ? (fc = floorOf(t)) : fc, FP = () => fp < 0 ? (fp = q >= 0 && maps[q] ? floorOf(q) : FC()) : fp;
      const w0 = mw[t];
      // its cell with the most light, or its parent's, changes by MAP_POP_STEPS a frame at most
      const mb = Math.max(mapCellBright(t, P, v.exposure, fpx0), q >= 0 ? mapCellBright(q, P, v.exposure, fpx0) : 0);
      const r = mb > 0 ? Math.min(rate, Math.pow(1 + 2 * MAP_POP_STEPS * C.one / mb, frames)) : rate;
      if (comes) mw[t] = Math.min(up, ease(w0, true, r, w0 > 0 ? 0 : FC(), w0 >= 0.5 ? FP() : 0));
      else { mw[t] = Math.min(up, ease(w0, false, r, w0 >= 1 ? FP() : 0, w0 <= 0.5 ? FC() * 0.999 : 0)); if (mw[t] < 1 / 64 && mw[t] < FC()) mw[t] = 0; }
    }
    for (const t of mapped) if (mw[t] !== mwWas[t]) { changes++; break; }
    // the kept picture's weight: a baked page the cut lists is drawn at its weight times 1 - a
    const K = v.keep;
    if (K.drop && nBaked) {
      for (const p of bakedList) { baked[p] = 0; dK[p] = 0; }   // Dk is cleared whole (lightmap.ts)
      bakedList.length = 0; nBaked = 0; bakedStars = 0; restBytes = 0; fill = null; fillFrom = null; keepComplete = false;
      dropK = true; changes++;
    }
    keepA = nBaked ? K.a : 0;
    // weights: up toward 1 while wanted and in, down and out when not. A page comes in and goes out where its brightest
    // star shows as one step at most, and at 1/64 at most, so a page of stars too faint to see one by one, which may
    // still show as glow together, comes and goes gradually too
    const next: number[] = [], left: number[] = [], fresh: number[] = [];   // next stays in page order, as drawnList is
    let popNow = 0, popWhy = "";
    // the pages of a tile that change together, whose brightest cells hold many steps of light, change slower, so a
    // cell's glow (the map's light less its pages') changes by MAP_POP_STEPS a frame at most, and they come and go
    // where that shows one step. The pages of a star cluster's tile (#99 far stars) hold their light in one cell and
    // all go at once: by their sum. Pages of the field put theirs in different cells, so the sum is a bound
    const fpxP = v.H / (2 * v.tanY);
    const cellB = (p: number) => cellBright(p, P, v.exposure, fpxP);
    const rateOf = (cb: number) => cb > 0 ? Math.min(rate, Math.pow(1 + MAP_POP_STEPS * C.one / cb, frames)) : rate;
    for (const t of sumHit) tileSum[t] = 0;
    sumHit.length = 0;
    for (const p of drawnList) {
      const stays = wanted[p] === stamp && state[p] === 2 && on[tTree[pTile[p]]];
      if (stays && w[p] >= 1) continue;
      const t = pTile[p];
      if (!tileSum[t]) sumHit.push(t);
      tileSum[t] += cellB(p);
    }
    for (const p of drawnList) {
      wWas[p] = w[p];
      const cb = tileSum[pTile[p]], r = rateOf(cb);
      if (wanted[p] === stamp && state[p] === 2 && on[tTree[pTile[p]]]) { w[p] = Math.min(1, w[p] * r); next.push(p); continue; }
      w[p] /= r;
      const b = bOf(p, P, v.exposure);
      if (w[p] > Math.min(1 / 64, C.one / b, cb > 0 ? C.one / cb : 1) && w[p] > 1e-12) { next.push(p); continue; }
      listed[p] = 0; left.push(p);
      const v0 = show(Math.log(b * wWas[p] * (baked[p] ? 1 - keepA : 1)));
      if (v0 > popNow) { popNow = v0; popWhy = `page ${p} out`; }
    }
    // a page is drawn once its tile's map is in (no page is drawn brighter than its tile's map: the caps below); a page
    // in the picture's batch is the batch's until it is baked
    for (const t of sumHit) tileSum[t] = 0;
    sumHit.length = 0;
    for (let k = 0; k < nCut; k++) {
      const p = cutP[k], t = pTile[p];
      if (listed[p] || staged[p] || state[p] !== 2 || !(mw[t] > 0)) continue;
      if (!tileSum[t]) sumHit.push(t);
      tileSum[t] += cellB(p);
    }
    for (let k = 0; k < nCut; k++) {
      const p = cutP[k];
      if (listed[p] || staged[p] || state[p] !== 2 || !(mw[pTile[p]] > 0)) continue;
      const b = bOf(p, P, v.exposure), cb = tileSum[pTile[p]];
      w[p] = Math.min(1 / 64, C.one / b, cb > 0 ? C.one / cb : 1, mw[pTile[p]]); wWas[p] = 0; listed[p] = 1; fresh.push(p);
      const v0 = show(Math.log(b * ew(p)));
      if (v0 > popNow) { popNow = v0; popWhy = `page ${p} in`; }
    }
    if (left.length || fresh.length) changes++;
    const tWeights = performance.now();
    // ---- the kept picture: past the cut, of tiles in view, brightest first (the cut's order with no budget) ----
    // Its pages come in batches that fade in together, at one weight (ws), and in full are baked: drawn once more into
    // the picture, and moved in the maps from D to Dk
    bakeNow = [];
    const fpx = v.H / (2 * v.tanY), released: number[] = [];
    if (batch.length && K.fill && batchFrame) {
      if (!(ws > 0)) {
        batchCell = batchBrightest(batch, P, v.exposure, fpx);
        ws = Math.min(1 / 64, batchB > 0 ? C.one / batchB : 1);
        const v0 = show(Math.log(batchB * ws));
        if (v0 > popNow) { popNow = v0; popWhy = "a batch of the kept picture in"; }
      } else ws = ease(ws, true, Math.pow(KEEP_FADE, Math.min(v.dt, 0.1) * 60), 0, Math.min(1 / 64, batchCell > 0 ? C.one / batchCell : 1));
      if (ws >= 1) {   // baked: drawn into the picture this frame, and no longer the batch's
        for (const p of batch) { staged[p] = 0; baked[p] = 1; bakedList.push(p); nBaked++; bakedStars += pCount[p]; bakeNow.push(p); released.push(p); }
        batch = []; ws = 0; batchFrame = 0; changes++;
      }
    } else if (batch.length && !K.fill) {   // turned or moved: the batch fades out, and is let go of at nothing
      const floor = Math.min(1 / 64, batchB > 0 ? C.one / batchB : 1);
      ws = ws > 0 ? ease(ws, false, rate, Math.min(1 / 64, batchCell > 0 ? C.one / batchCell : 1), floor * 0.999) : 0;
      if (ws < floor) {
        const v0 = ws > 0 ? show(Math.log(batchB * ws)) : 0;
        if (v0 > popNow) { popNow = v0; popWhy = "a batch of the kept picture out"; }
        for (const p of batch) { staged[p] = 0; released.push(p); }
        batch = []; ws = 0; batchFrame = 0; changes++;
      }
    }
    if (K.fill) {
      const facingNow = !fillFacing || fillFacing[0] !== v.f[0] || fillFacing[1] !== v.f[1] || fillFacing[2] !== v.f[2];
      if (!fill || !fillFrom || fillFrom[0] !== P[0] || fillFrom[1] !== P[1] || fillFrom[2] !== P[2] || fillOn !== onKey) { fill = orderFrom(P); fillFrom = [...P]; fillOn = onKey; restBytes = 0; fillStart = 0; changes++; }
      if (facingNow) { fillFacing = [...v.f]; fillStart = 0; changes++; }
    }
    if (K.fill && !(changes === quietAt && !batch.length)) {
      fill = fill!;
      let pending = 0, done = true, room = batch.length ? 0 : K.allowance, fetchWant = 0, limited = false;
      // the picture's pages are fetched only once every page of the cut is in: they never hold the cut up
      let cutIn = true;
      for (let k = 0; k < nCut && cutIn; k++) if (state[cutP[k]] !== 2) cutIn = false;
      // and only while the cut leaves a slot: when it holds them all (a GPU fast enough to draw every page the slots
      // hold), the picture keeps to the pages here, and the order is not read to its end every frame looking for one
      const slotsFull = !free.length && nCut >= slabMax * SLAB_PAGES - 1;
      const add: number[] = [];
      // pages before fillStart are baked or out of view; the order is made as far as it is read, 1 ms a frame at most
      let k = fillStart, settledTo = true, quiet = false, any = false;
      for (;; k++) {
        if (k >= fill.n) {
          if (fill.done) { quiet = !any; break; }
          fill.more(k + 4096, 1);
          if (k >= fill.n) { done = false; break; }
        }
        const p = fill.at[k], t = pTile[p];
        const skip = baked[p] || !vis1(t);
        if (skip && settledTo) { fillStart = k + 1; continue; }
        settledTo = false;
        if (skip || wanted[p] === stamp) continue;
        if (staged[p]) { fillWant[p] = stamp; done = false; any = true; continue; }
        if (state[p] !== 2) {
          // to fetch, within the limits: this resting place's, and the visit's for a page not fetched before
          const bytes = pCount[p] * 16 + (pK[p] === 0 ? tMapBytes[t] : 0);
          if (state[p] === 1 || (cutIn && !slotsFull && !SAVE_DATA && restBytes + pending + bytes <= KEEP_BYTES && (visited[p] || visitBytes + pending + bytes <= VISIT_BYTES))) {
            fillWant[p] = stamp; pending += bytes; done = false; fetchWant++; any = true;
          } else if (cutIn && !SAVE_DATA) limited = true;
        } else {
          fillWant[p] = stamp; any = true;
          if (listed[p] || !(mw[t] >= 1)) { done = false; }               // the cut's still, fading out; or its map comes first
          else { done = false; if (pCount[p] <= room) { room -= pCount[p]; add.push(p); } }
        }
        // enough for this frame: the batch is full and the next fetches are known. Past the limits only pages here
        // can still go in: the rest of the order is read on later frames
        if ((room < PAGE_STARS || slotsFull) && (fetchWant >= AT_ONCE * RUN || limited || SAVE_DATA || !cutIn || slotsFull) && k - fillStart > 4096) { done = false; break; }
      }
      if (add.length) {   // a new batch: it fades in from the next frame
        batch = add; batchB = 0; batchFrame = stamp;
        for (const p of add) { staged[p] = 1; batchB = Math.max(batchB, bOf(p, P, v.exposure)); }
      }
      keepComplete = done;
      if (quiet && !add.length) quietAt = changes;
    }
    // a picture for a new direction: every baked page drawn into it again, as many a frame as the allowance lets
    if (K.rebake) {
      if (!rebaking) { rebaked.fill(0); rebaking = true; }
      let n = 0;
      rebakeLeft = 0;
      for (const p of bakedList) {
        if (rebaked[p]) continue;
        if (state[p] !== 2) { fillWant[p] = stamp; rebakeLeft++; continue; }
        if (n + pCount[p] > K.allowance && n) { rebakeLeft++; continue; }
        n += pCount[p]; rebaked[p] = 1; bakeNow.push(p);
      }
    } else { rebaking = false; rebakeLeft = 0; }
    nStaged = batch.length;
    const tKept = performance.now();
    // in page order (tile order): the new pages merged in
    if (fresh.length) {
      fresh.sort((a, c) => a - c);
      const all: number[] = new Array(next.length + fresh.length);
      let i = 0, j = 0, o = 0;
      while (i < next.length || j < fresh.length) all[o++] = j >= fresh.length || (i < next.length && next[i] < fresh[j]) ? next[i++] : fresh[j++];
      drawnList = all;
    } else drawnList = next;
    // no page drawn brighter than its tile's map
    for (const p of drawnList) w[p] = Math.min(w[p], mw[pTile[p]]);
    // ---- the maps: what changed this frame goes to the GPU. A page's weight in D is its weight as drawn (ew) while it is
    // listed, the batch's while it is in the batch, else nothing; in Dk 1 while baked ----
    const note = (p: number) => {
      const wn = (listed[p] ? ew(p) : 0) + (staged[p] && batch.length ? ws : 0), kn = baked[p] ? 1 : 0;
      if (wn === dW[p] && kn === dK[p]) return;
      if (state[p] !== 2 || !maps[pTile[p]]) { dW[p] = wn; dK[p] = kn; return; }   // never in D: nothing to take back
      addDelta(p, dW[p], wn, dK[p] && !dropK ? 1 : 0, kn);
      dW[p] = wn; dK[p] = kn;
    };
    for (const p of drawnList) note(p);
    for (const p of left) note(p);
    for (const p of batch) note(p);
    for (const p of released) note(p);
    for (const t of mapped) {
      const want = tParent[t] >= 0 && maps[t]!.up ? mw[t] : 0;
      if (want !== dM[t]) { addKid(t, dM[t], want); dM[t] = want; }
    }
    // the maps' chunks: of tiles in view first, as the pages
    let nc = 0, cellsOn = 0;
    const cin: number[] = [], cout: number[] = [];
    // a map going out is drawn once more at nothing, so its cells' last light shown is nothing (the pop)
    for (const t of mapped) if (mw[t] > 0 || mwWas[t] > 0) { (vis1(t) ? cin : cout).push(t); nc += Math.ceil(maps[t]!.n / CHUNK); }
    if (chunkData.byteLength < nc * ORDER) {
      chunkData = new ArrayBuffer(Math.max(nc * ORDER, chunkData.byteLength * 2));
      chunkList.destroy(); chunkList = device.createBuffer({ label: "map order", size: chunkData.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); cellVersion++;
    }
    const cu = new Uint32Array(chunkData), cf = new Float32Array(chunkData);
    let k = 0;
    for (const list of [cin, cout]) {
      for (const t of list) {
        const M = maps[t]!, c0 = chunk0[t], n = Math.ceil(M.n / CHUNK), m = mw[t];
        for (let i = 0; i < n; i++) { cu[2 * k] = c0 + i; cf[2 * k + 1] = m; k++; }
        if (list === cin && mw[t] > 0) cellsOn += M.n;
      }
      if (list === cin) chunksInView = k;
    }
    chunksAll = k;
    mapCells = cellsOn;
    const tMaps = performance.now();
    drawn = 0;
    for (const p of drawnList) drawn += pCount[p];
    const pp = popNow / 60 / Math.max(Math.min(v.dt, 0.1), 1 / 240);
    if (pp > pop) { pop = pp; popAt = popWhy; }
    popEver = Math.max(popEver, pp);
    // the lists: the pages of tiles in view first, so a frame draws those and the black holes' pictures all of them
    const fillE = (buf: ArrayBuffer, n: number, p: number, weight: number) => {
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
    if (keepA > 0) for (const p of bakedList) if (state[p] === 2 && !listed[p] && vis1(pTile[p])) kp[slot[p] >> 10].push(p);
    // in tile order: stars next to each other in a dispatch land near each other on screen, which the atomic adds
    // of the splat are faster for (#100, step 2: up to 2.5 times inside the disc)
    slabs.forEach((s, j) => {
      let n = 0;
      if (j === 0) fillE(lists[0], n++, -1, 1);
      for (const p of ins[j]) fillE(lists[j], n++, p, ew(p));
      s.inView = n;
      for (const p of outs[j]) fillE(lists[j], n++, p, ew(p));
      s.entries = n;
      stg[j].sort((a, c) => a - c).forEach((p, i) => fillE(more.stage[j], i, p, ws)); s.staged = stg[j].length;
      bk[j].sort((a, c) => a - c).forEach((p, i) => fillE(more.bake[j], i, p, 1)); s.baking = bk[j].length;
      kp[j].sort((a, c) => a - c).forEach((p, i) => fillE(more.kept[j], i, p, keepA)); s.keptN = kp[j].length;
    });
    const tLists = performance.now();
    fetchMore(P, v.flying);
    const ms = performance.now() - t0;
    stats.cpuMs = stats.cpuMs * 0.95 + ms * 0.05;
    partLog.push([tCut - t0, tWeights - tCut, tKept - tWeights, tMaps - tKept, tLists - tMaps, t0 + ms - tLists]); if (partLog.length > 1000) partLog.shift();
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
    /** map cells with light left to draw, in view (read back from the GPU a frame or two late) */
    get mapCells() { return litCells; },
    /** map cells drawn: of the maps in view */
    get mapCellsDrawn() { return mapCells; },
    /** the camera's path: the tiles that hold it, and their stars, all of which are in the cut */
    get path() { return { tiles: pathTiles.map((t) => tPath[t].split("/").pop()!), stars: pathStars }; },
    /** the maps' cells on the GPU and the frame's list of their chunks: in view first, then the rest (lightmap.ts) */
    /** The slots for pages: those in use, of those there are now (the slabs made so far). */
    get slots() { return { used: slabs.length * SLAB_PAGES - free.length, of: slabs.length * SLAB_PAGES, max: slabMax * SLAB_PAGES }; },
    get cells() { return { buffer: cb.cells, acc: cb.acc, used: cellRuns.held, end: cellRuns.end, cap: cellCap, max: cellMax, left: mapsLeft, maps: mapped.length, list: chunkList, chunks: chunkRecs, inView: chunksInView, all: chunksAll, version: cellVersion }; },
    get stats() { return stats; },
    get cpuLog() { return cpuLog; },
    /** the update's parts of recent frames, ms: the cut, the weights, the kept picture, the maps, the lists, the fetching */
    get partLog() { return partLog; },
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
      // the cells the camera is in, left out of the picture (lightmap.ts), as a share of all the maps' light drawn
      return { late, fading, pages, bytes, at, inside: insideShare };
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
      if (chunksAll) device.queue.writeBuffer(chunkList, 0, chunkData, 0, chunksAll * ORDER);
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
      let drawing = 0;   // the stars the picture's pass draws this frame: the batch's and those baked
      for (const p of batch) drawing += pCount[p];
      for (const p of bakeNow) drawing += pCount[p];
      return { staged: nStaged, baked: nBaked, bakedStars, complete: keepComplete && nStaged === 0, rebakeLeft, restBytes, visitBytes,
        limits: { place: KEEP_BYTES, visit: VISIT_BYTES, saveData: SAVE_DATA }, baking: bakeNow.length, drawing };
    },
    /** How bright the kept picture's brightest star is from P (a baked page's brightest), in display units. */
    keptBrightest(P: V3, exposure: number) {
      let b = 0;
      for (const p of bakedList) b = Math.max(b, bOf(p, P, exposure));
      return b;
    },
    /** The batch's weight, while one fades in toward the picture. */
    get stagedWeight() { return ws; },
    ease,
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
    /** Every star counted once (a check, #100): the light of the drawn pages at their weights, of the batch at its, of
     *  the baked pages at the picture's (g: its weight on the maps), and of the maps' remainders read back from the GPU
     *  (lightmap.ts's sums, cell by cell), against the light of the root maps. */
    async account(g: number) {
      let pages = 0, kept = 0, rem = 0, all = 0;
      const lightOf = (p: number) => { let x = 0; for (let k = 0; k < 8; k++) x += pageLight[p * 8 + k]; return x; };
      for (const p of drawnList) pages += ew(p) * lightOf(p);
      for (const p of batch) pages += ws * lightOf(p);
      for (const p of bakedList) kept += keepA * lightOf(p);
      const n = cellRuns.end, rd = device.createBuffer({ label: "map remainders read", size: Math.max(16, n * ACC), usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      const enc = device.createCommandEncoder();
      enc.copyBufferToBuffer(cb.acc, 0, rd, 0, n * ACC);
      device.queue.submit([enc.finish()]);
      await rd.mapAsync(GPUMapMode.READ);
      const A = new Int32Array(rd.getMappedRange());
      for (const t of mapped) {
        const M = maps[t]!, m = mw[t];
        if (tParent[t] < 0) for (let i = 0; i < M.L.length; i++) all += M.L[i];
        if (!(m > 0)) continue;
        for (let i = 0; i < M.n; i++) for (let b = 0; b < 8; b++) {
          const L = M.L[i * 8 + b], at = (M.base + i) * (ACC / 4) + b, r = ROUNDING * m * L;
          if (!(L > 0)) continue;
          let R = L * (m - A[at] / ONE);
          if (!(R > r)) R = 0;
          const kd = L * A[at + 8] / ONE, Kc = kd > 0 ? (R - kd > r ? kd : R) : 0;
          rem += Math.max(0, R - g * Kc);
        }
      }
      rd.unmap(); rd.destroy();
      return { pages, kept, rem, all, share: (pages + kept + rem) / all, missing: 0 };
    },
    /** The maps' largest pop since the last read (lightmap.ts reads it back), and the camera's cell's share of their light. */
    mapsSaw(pp: number, slot: number, inside: number, lit: number) {
      litCells = lit;
      if (pp > pop) {
        pop = pp; popAt = "a map's cell";
        for (const t of mapped) { const M = maps[t]!; if (slot >= M.base && slot < M.base + M.n) { popAt = `map of tile ${tPath[t].split("/").pop()} cell ${M.cells[slot - M.base]}`; break; } }
      }
      popEver = Math.max(popEver, pp);
      insideShare = inside;
    },
    /** This frame's changes for the maps' passes (lightmap.ts): the drawn pass's lists, one a slab, and the children's;
     *  Dk to clear (the picture gone). Taken once a frame. */
    takeDeltas() {
      for (let k = 0; k < deltaN.length; k++) if (deltaN[k]) device.queue.writeBuffer(deltaBufs[k], 0, deltaData[k], 0, deltaN[k] * DELTA);
      if (kidN) device.queue.writeBuffer(kidBuf, 0, kidData, 0, kidN * KID);
      const out = { slabs: slabs.map((s, k) => ({ stars: s.stars, list: deltaBufs[k] ?? null, n: deltaN[k] ?? 0 })), kids: kidBuf, nKids: kidN, dropK, version: cellVersion };
      dropK = false; deltaN.fill(0); kidN = 0;
      return out;
    },
    /** The trees, and which are drawn. */
    get treesOn() { return trees.filter((_, i) => on[i]).map((t) => t.name); },
    /** A tree on or off: its maps' light, then its stars', come in (or go) over a moment, by the weights. */
    setTree(name: string, yes: boolean) {
      const i = trees.findIndex((t) => t.name === name);
      if (i < 0) throw new Error(`no tree ${name} in this build`);
      on[i] = yes;
    },
    /** The tree a row of tile order is in. */
    treeOf(row: number) {
      for (const t of trees) if (row >= t.index.firstRow && row < t.index.firstRow + t.index.stars) return t.name;
      return null;
    },
    /** For the checks: the first rows of up to n pages in the kept picture and not in the cut, here or gone. */
    keptOnly(n: number, here: boolean) {
      const out: number[] = [];
      for (const p of bakedList) if (out.length < n && !listed[p] && (state[p] === 2) === here) out.push(tRow[pTile[p]] + pK[p] * PAGE_STARS);
      return out;
    },
    /** For the checks: the page a row of tile order is in, and whether it is here, drawn and in the picture. */
    rowState(row: number) {
      const t = tileAt(row);
      if (t < 0) return null;
      const p = tFirst[t] + Math.floor((row - tRow[t]) / PAGE_STARS);
      return { page: p, here: state[p] === 2, listed: !!listed[p], baked: !!baked[p] };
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
    /** A value map's side file (#99, pipeline/value_maps.py), as loadTypes does the star types: ext is .m or .a. */
    async loadSide(ext: string, progress: (share: number) => void) {
      if (sideBufs[ext]) return;
      const bufs = slabs.map(() => typeBuffer());
      sideBufs[ext] = bufs;   // pages that come from now on bring theirs
      const runs: [number, number, number][] = [];
      for (let t = 0; t < nT; t++) {
        for (let k = 0; k < tPages[t];) {
          if (state[tFirst[t] + k] !== 2) { k++; continue; }
          let e = k; while (e + 1 < tPages[t] && state[tFirst[t] + e + 1] === 2) e++;
          runs.push([t, k, e]); k = e + 1;
        }
      }
      let done = 0, next = 0;
      try {
        await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (next < runs.length) {
          const [t, k0, k1] = runs[next++];
          const b = await stream(tPath[t] + ext, k0 * PAGE_STARS, Math.min(tCount[t], (k1 + 1) * PAGE_STARS) - 1, k0 === 0 && k1 === tPages[t] - 1);
          stats.typeBytes += b.length;
          for (let k = k0; k <= k1; k++) if (state[tFirst[t] + k] === 2) writeTypes(tFirst[t] + k, b, (k - k0) * PAGE_STARS, bufs);
          progress(++done / Math.max(1, runs.length));
        } }));
      } catch (e) { delete sideBufs[ext]; bufs.forEach((x) => x.destroy()); throw e; }
      slabs.forEach((s, k) => { s.side[ext] = bufs[k]; });   // slot 0, the Sun: 0, no value
    },
  };
}
