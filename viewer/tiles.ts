// 1.4 (#100): the streaming engine, behind ?stars=tiles. The stars come as tiles of an octree (pipeline/build_tiles.py),
// each read and drawn in pages of 8,192 stars. Pages are held on the GPU in slabs of up to 1,024 pages (128 MiB, the
// largest buffer every WebGPU device binds) and drawn through a page list per slab: the star passes read entry t >> 13
// of the list and star t & 8191 of that page, one dispatch per slab.
//
// Steps 2 and 3 of the design's order: every tile is loaded, every page is listed, at weight 1 and gain 1. A star is
// known by its row in tile order (the tiles laid end to end in index order); the page list carries each page's first
// row, so the passes see that row as they saw the row of stars.bin, and the server translates (/api/...&rows=tiles).
// What comes later (the cut, the gains, fetching on demand, the fade) changes what is in the lists and their weights
// and gains, not how the passes read them.
//
// Slot 0 of the first slab holds the Sun, listed as a page of one star whose row is the one after the last star's.

export const TILES = new URLSearchParams(location.search).get("stars") === "tiles";
/** Added to /api/card and /api/search: the rows this viewer knows stars by are in tile order. */
export const ROWS = TILES ? "&rows=tiles" : "";

export const PAGE_STARS = 8192;            // the shaders take t >> 13 and t & 8191
const SLAB_PAGES = 1024;                   // 1,024 pages of 8,192 stars of 16 bytes: 128 MiB
const ENTRY = 64;                          // bytes of a page list entry, see PAGED
const AT_ONCE = 16;                        // tiles fetched at once

type V3 = [number, number, number];
export type Tile = {
  path: string; parent: number; octant: number; level: number; children: number;
  count: number; firstPage: number; row: number; centre: V3; half: number;
};
export type Index = { version: number; stars: number; firstRow: number; pages: number; tiles: Tile[]; brightest: Uint32Array; pageLight: Float32Array };

/** v/index.bin (see build_tiles.py). A later version, with longer records, is read as far as this one knows it. */
export function readIndex(b: ArrayBuffer): Index {
  const v = new DataView(b), u = (o: number) => v.getUint32(o, true), f = (o: number) => v.getFloat32(o, true);
  if (b.byteLength < 72 || String.fromCharCode(...new Uint8Array(b, 0, 4)) !== "MWTI") throw new Error("not a tile index");
  const version = u(4), head = u(8), tb = u(12), pb = u(16), nt = u(20), np = u(24), pageStars = u(28);
  if (head < 72 || tb < 80 || pb < 36 || b.byteLength !== head + nt * tb + np * pb) throw new Error("the tile index is cut short");
  if (pageStars !== PAGE_STARS) throw new Error(`tiles in pages of ${pageStars}, the viewer draws pages of ${PAGE_STARS}`);
  const stars = Number(v.getBigUint64(32, true)), firstRow = Number(v.getBigUint64(40, true));
  const lo: V3 = [f(48), f(52), f(56)], side = f(60);
  const tiles: Tile[] = [];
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
    row += count;
  }
  const brightest = new Uint32Array(np), pageLight = new Float32Array(np * 8);
  for (let k = 0; k < np; k++) {
    const o = head + nt * tb + k * pb;
    brightest[k] = u(o);
    for (let j = 0; j < 8; j++) pageLight[k * 8 + j] = f(o + 4 + j * 4);
  }
  return { version, stars, firstRow, pages: np, tiles, brightest, pageLight };
}

// ---------- the build: which one, its index, and the rows the viewer's own files name ----------
export type Build = { base: string; index: Index; types: boolean };
let build: Promise<Build> | null = null;
/** The current build (tiles.json) and its index. */
export function openBuild(): Promise<Build> {
  return build ??= (async () => {
    const t = await (await fetch("/tiles.json", { cache: "no-cache" })).json();
    if (!/^stars-[0-9a-f]{16}$/.test(t.build)) throw new Error("tiles.json names no build");
    const base = `/tiles/${t.build}/`;
    const res = await fetch(base + "v/index.bin");
    if (!res.ok) throw new Error(`${base}v/index.bin: HTTP ${res.status}`);
    return { base, index: readIndex(await res.arrayBuffer()), types: !!t.star_types };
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
// One entry a page: where it starts in its slab, how many stars, its first row, its weight, its tile's centre and the
// gain by octant (bit 0: x above the centre, bit 1: y, bit 2: z; build_tiles.py's octants). Weight and gain are 1 now.
const PAGED = /* wgsl */`
struct Page { start: u32, count: u32, row: u32, weight: f32, centre: vec3f, p0: u32, gain: array<f32, 8> };
@group(0) @binding(8) var<storage, read> pages: array<Page>;
fn gainOf(e: u32, p: vec3f) -> f32 {
  let c = pages[e].centre;
  let o = select(0u, 1u, p.x > c.x) | select(0u, 2u, p.y > c.y) | select(0u, 4u, p.z > c.z);
  return pages[e].weight * pages[e].gain[o];
}
`;
function swap(code: string, from: string, to: string, times: number) {
  const n = code.split(from).length - 1;
  if (n !== times) throw new Error(`tiles: ${n} of ${JSON.stringify(from.trim().slice(0, 40))} in the shader, ${times} expected`);
  return code.split(from).join(to);
}
const STARS_AT = "@group(0) @binding(1) var<storage, read> stars: array<Star>;";
const LIGHT = "pow(10.0, -0.4 * M) * 100.0";
/** main.ts's SPLAT, reading through a page list: i is the star's row in tile order, slot its place in the slab. A
 *  star's light is multiplied by its page's weight and its octant's gain; times 1 changes no bit of it. */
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
  let st = stars[slot];
  let gain = gainOf(e, st.pos);`, 1);
  return swap(code, LIGHT, LIGHT + " * gain", 3);
}
/** main.ts's PICK through a page list: it finds the row in tile order. */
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
  return swap(code, LIGHT, LIGHT + " * gain", 1);
}
/** A map's lines (maps.ts) read the star type at the star's place in the slab, not at its row. */
export const slotted = (code: string) => code.split("mapStar(i,").join("mapStar(slot,");

// ---------- the pool ----------
export type Slab = {
  stars: GPUBuffer; list: GPUBuffer; types: GPUBuffer | null;
  pages: number;                         // page slots
  entries: number;                       // entries in its list now: what one dispatch draws
};
export type Pool = ReturnType<typeof createPool>;

/** Bind groups for one pass, one a slab, made when first asked for. */
export function perSlab(make: (s: Slab) => GPUBindGroup) {
  const made = new Map<Slab, GPUBindGroup>();
  return (s: Slab) => { let g = made.get(s); if (!g) made.set(s, g = make(s)); return g; };
}

export function createPool(device: GPUDevice, b: Build, sun: ArrayBuffer, sunRow: number) {
  const { index } = b;
  // every page has a slot of its own: page p of the index in slot p + 1, after the Sun's
  const slots = index.pages + 1;
  const slabs: Slab[] = [];
  for (let s = 0; s * SLAB_PAGES < slots; s++) {
    const pages = Math.min(SLAB_PAGES, slots - s * SLAB_PAGES);
    slabs.push({
      stars: device.createBuffer({ size: pages * PAGE_STARS * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC }),
      list: device.createBuffer({ size: pages * ENTRY, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }),
      types: null, pages, entries: 0,
    });
  }
  const lists = slabs.map((s) => new ArrayBuffer(s.pages * ENTRY)), dirty = new Set<number>();
  function list(g: number, start: number, count: number, row: number, centre: V3) {
    const s = g >> 10, at = slabs[s].entries++ * ENTRY, u = new Uint32Array(lists[s], at, 16), f = new Float32Array(lists[s], at, 16);
    u[0] = start; u[1] = count; u[2] = row; f[3] = 1;
    f[4] = centre[0]; f[5] = centre[1]; f[6] = centre[2];
    f.fill(1, 8, 16);
    dirty.add(s);
  }
  device.queue.writeBuffer(slabs[0].stars, 0, sun);
  list(0, 0, 1, sunRow, [0, 0, 0]);
  const tileOf = new Int32Array(index.pages);   // the tile of each page
  index.tiles.forEach((t, i) => tileOf.fill(i, t.firstPage, t.firstPage + Math.ceil(t.count / PAGE_STARS)));
  const rows = Float64Array.from(index.tiles, (t) => t.row);
  const resident = new Uint8Array(index.tiles.length);
  let drawn = 0;

  /** A tile's records are in: into their slots, and listed. */
  function add(i: number, rec: Uint8Array) {
    const t = index.tiles[i];
    for (let k = 0; k * PAGE_STARS < t.count; k++) {
      const g = t.firstPage + k + 1, n = Math.min(PAGE_STARS, t.count - k * PAGE_STARS), start = (g & (SLAB_PAGES - 1)) * PAGE_STARS;
      device.queue.writeBuffer(slabs[g >> 10].stars, start * 16, rec, k * PAGE_STARS * 16, n * 16);
      list(g, start, n, t.row + k * PAGE_STARS, t.centre);
    }
    resident[i] = 1; drawn += t.count;
  }
  /** The tile a row of tile order is in, or -1. */
  function tileAt(row: number) {
    let lo = 0, hi = rows.length - 1;
    if (row < index.firstRow || row >= index.firstRow + index.stars) return -1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (rows[m] <= row) lo = m; else hi = m - 1; }
    return lo;
  }

  return {
    slabs, index,
    get drawn() { return drawn; },
    /** Before a frame's passes: the lists that changed go to the GPU. */
    flush() {
      for (const s of dirty) device.queue.writeBuffer(slabs[s].list, 0, lists[s], 0, slabs[s].entries * ENTRY);
      dirty.clear();
    },
    /** One star pass: the pipeline over every slab's list, one dispatch each. */
    dispatch(cp: GPUComputePassEncoder, pipe: GPUComputePipeline, group: (s: Slab) => GPUBindGroup) {
      cp.setPipeline(pipe);
      for (const s of slabs) if (s.entries) { cp.setBindGroup(0, group(s)); cp.dispatchWorkgroups(s.entries * (PAGE_STARS / 256)); }
    },
    /** Where the record of a row of tile order is on the GPU, if it is there. */
    locate(row: number): [GPUBuffer, number] | null {
      if (row === sunRow) return [slabs[0].stars, 0];
      const i = tileAt(row);
      if (i < 0 || !resident[i]) return null;
      const k = row - index.tiles[i].row, g = index.tiles[i].firstPage + (k >> 13) + 1;
      return [slabs[g >> 10].stars, ((g & (SLAB_PAGES - 1)) * PAGE_STARS + (k & (PAGE_STARS - 1))) * 16];
    },
    tileOf,
    /** Fetch every tile, parents before children (level by level), AT_ONCE at a time. took(i, records) as each comes. */
    async loadAll(took: (tile: number, rec: Uint8Array) => void, ask: () => Promise<void>) {
      const order = index.tiles.map((_, i) => i).sort((a, c) => index.tiles[a].level - index.tiles[c].level || a - c);
      let next = 0;
      const one = async (i: number) => {
        const t = index.tiles[i], url = `${b.base}v/${t.path}.bin`;
        for (let tries = 0; ; tries++) {
          try {
            const res = await fetch(url);
            if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
            const rec = new Uint8Array(await res.arrayBuffer());
            if (rec.length !== t.count * 16) throw new Error(`${url}: ${rec.length} bytes, ${t.count * 16} expected`);
            add(i, rec); took(i, rec);
            return;
          } catch (e) {
            console.error(e);
            if (tries < 4) await new Promise((r) => setTimeout(r, 1000 * 2 ** tries));
            else { await ask(); tries = -1; }
          }
        }
      };
      await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (next < order.length) await one(order[next++]); }));
    },
    /** The star types (#67) of every resident tile, at the same places in a buffer beside each slab. */
    async loadTypes(progress: (share: number) => void) {
      if (!b.types) throw new Error("this build has no star types");
      const bufs = slabs.map((s) => device.createBuffer({ size: s.pages * PAGE_STARS, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC }));
      const todo = index.tiles.map((_, i) => i).filter((i) => resident[i]);
      let done = 0, next = 0;
      const one = async (i: number) => {
        const t = index.tiles[i], res = await fetch(`${b.base}v/${t.path}.t`);
        if (!res.ok) throw new Error(`${t.path}.t: HTTP ${res.status}`);
        const ty = new Uint8Array(await res.arrayBuffer());
        if (ty.length !== t.count) throw new Error(`${t.path}.t: ${ty.length} bytes, ${t.count} expected`);
        for (let k = 0; k * PAGE_STARS < t.count; k++) {
          const g = t.firstPage + k + 1, n = Math.min(PAGE_STARS, t.count - k * PAGE_STARS);
          const part = new Uint8Array(Math.ceil(n / 4) * 4);   // a write is whole words: a page's slot has room
          part.set(ty.subarray(k * PAGE_STARS, k * PAGE_STARS + n));
          device.queue.writeBuffer(bufs[g >> 10], (g & (SLAB_PAGES - 1)) * PAGE_STARS, part);
        }
        progress(++done / todo.length);
      };
      try {
        await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (next < todo.length) await one(todo[next++]); }));
      } catch (e) { bufs.forEach((x) => x.destroy()); throw e; }
      slabs.forEach((s, k) => { s.types = bufs[k]; });   // slot 0, the Sun: 0, main sequence without dust, as in the file
    },
  };
}
