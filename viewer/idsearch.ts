// PROTOTYPE (#99, the selector; throwaway). A star found by its Gaia DR4 id in the tiles, for a star the cards' server
// does not know (every star new in 1.4, the Estimated ones among them). Runs in the dev server (vite.config.ts).
// A Gaia id carries the star's HEALPix pixel (level 12, nested, ICRS) in its top bits, so its direction on the sky is
// known to about an arcminute. Only the tiles whose cubes that line from the Sun passes through are read: their short
// cards (<tree>/<tile>.c, 12 bytes a star, the id first) are scanned for the id. The row is its row in tile order.
import { readFileSync, openSync, readSync, closeSync, statSync } from "node:fs";
import { resolve } from "node:path";

type T = { path: string; row: number; count: number; centre: [number, number, number]; half: number };
type Tree = { name: string; dir: string; tiles: T[] };

function readTree(base: string, name: string): Tree {
  const b = readFileSync(resolve(base, name, "index.bin"));
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), u = (o: number) => v.getUint32(o, true), f = (o: number) => v.getFloat32(o, true);
  const head = u(8), tb = u(12), nt = u(20), firstRow = Number(v.getBigUint64(40, true));
  const lo = [f(48), f(52), f(56)], side = f(60);
  const tiles: T[] = [];
  let row = firstRow;
  for (let i = 0; i < nt; i++) {
    const o = head + i * tb, parent = u(o), octant = v.getUint8(o + 4), count = u(o + 8);
    let centre: [number, number, number], half: number, path: string;
    if (parent === 0xffffffff) { half = side / 2; centre = [lo[0] + half, lo[1] + half, lo[2] + half]; path = "r"; }
    else {
      const p = tiles[parent]; half = p.half / 2; path = p.path + octant;
      centre = [p.centre[0] + (octant & 1 ? half : -half), p.centre[1] + (octant & 2 ? half : -half), p.centre[2] + (octant & 4 ? half : -half)];
    }
    tiles.push({ path, row, count, centre, half });
    row += count;
  }
  return { name, dir: resolve(base, name), tiles };
}

/** HEALPix nested pixel -> unit vector (ICRS). */
function pixDir(nside: number, ipix: number): [number, number, number] {
  const npface = nside * nside, face = Math.floor(ipix / npface);
  let ip = ipix % npface, ix = 0, iy = 0;
  for (let i = 0; i < 16; i++) { ix += (ip % 2) * 2 ** i; ip = Math.floor(ip / 2); iy += (ip % 2) * 2 ** i; ip = Math.floor(ip / 2); }
  const jrll = [2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4], jpll = [1, 3, 5, 7, 0, 2, 4, 6, 1, 3, 5, 7];
  const jr = jrll[face] * nside - ix - iy - 1;
  let nr: number, z: number, kshift: number;
  if (jr < nside) { nr = jr; z = 1 - nr * nr / (3 * npface); kshift = 0; }
  else if (jr > 3 * nside) { nr = 4 * nside - jr; z = nr * nr / (3 * npface) - 1; kshift = 0; }
  else { nr = nside; z = (2 * nside - jr) * 2 / (3 * nside); kshift = (jr - nside) & 1; }
  let jp = (jpll[face] * nr + ix - iy + 1 + kshift) / 2;
  if (jp > 4 * nside) jp -= 4 * nside;
  if (jp < 1) jp += 4 * nside;
  const phi = (jp - (kshift + 1) * 0.5) * (Math.PI / 2 / nr), s = Math.sqrt(Math.max(0, 1 - z * z));
  return [s * Math.cos(phi), s * Math.sin(phi), z];
}
// ICRS -> galactic (Hipparcos's matrix): x toward the galactic centre, z toward the north galactic pole
const G = [[-0.0548755604, -0.8734370902, -0.4838350155], [0.4941094279, -0.4448296300, 0.7469822445], [-0.8676661490, -0.1980763734, 0.4559837762]];
const galactic = (e: number[]) => G.map((r) => r[0] * e[0] + r[1] * e[1] + r[2] * e[2]) as [number, number, number];

export function createIdSearch(base: string, names: string[]) {
  const trees = names.map((n) => readTree(base, n));
  return function find(idText: string): { row: number; tree: string; tile: string } | null {
    let id: bigint;
    try { id = BigInt(idText); } catch { return null; }
    if (id <= 0n || id >> 63n) return null;
    const u = galactic(pixDir(4096, Number(id / 34359738368n)));
    const lo = Number(id & 0xffffffffn), hi = Number(id >> 32n);
    for (const tr of trees) {
      for (const t of tr.tiles) {
        if (!t.count) continue;
        const d = t.centre[0] * u[0] + t.centre[1] * u[1] + t.centre[2] * u[2], s = Math.max(0, d);
        const off = Math.hypot(t.centre[0] - s * u[0], t.centre[1] - s * u[1], t.centre[2] - s * u[2]);
        if (off > t.half * 1.7321 + 0.001 * Math.abs(d) + 1) continue;   // the line misses the cube (an arcminute of slack)
        const file = resolve(tr.dir, t.path + ".c");
        const n = statSync(file).size;
        const buf = Buffer.alloc(n), fd = openSync(file, "r");
        try { readSync(fd, buf, 0, n, 0); } finally { closeSync(fd); }
        for (let k = 0, o = 0; o + 12 <= n; k++, o += 12) {
          if (buf.readUInt32LE(o) === lo && buf.readUInt32LE(o + 4) === hi) return { row: t.row + k, tree: tr.name, tile: t.path };
        }
      }
    }
    return null;
  };
}
