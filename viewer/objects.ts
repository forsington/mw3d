// 1.2 (#61 to #64): stars with planets, white dwarfs, black holes and planetary nebulae, from viewer/objects.py.
// Bundled with the viewer (its own chunk), so a deploy without new data still carries it. Hosts and white dwarfs are
// stars of the atlas, by row of stars.bin; black holes and nebulae are placed by their own measured distances.
// #100: with the tiles (?stars=tiles) those rows are taken to tile order, through the build's rows.json.
import { TILES, tileRows } from "./tiles";

// a planet: name, orbital period (days), radius (Earth radii, measured only), mass (Earth masses, measured only),
// "min" when the mass is a minimum (M sin i), discovery year, method
export type Planet = [string, number | null, number | null, number | null, "" | "min" | null, number | null, string];
export type BlackHole = { name: string; c: [number, number, number]; d: number; rel: number; mass: number | null;
  mass_lo?: number | null; mass_hi?: number | null; period?: number | null;
  xray?: boolean;                                            // seen feeding, in X-rays: up close it has a disc of gas
  how: string; ref: string; row: number | null };
export type Nebula = { name: string; also: string; c: [number, number, number]; d: number; rel: number; r: number | null; rang: number | null };
export type Objects = {
  star_count: number;
  hosts: [number, number, number, number, string][];        // row, x, y, z, host name in the archive
  planets: Record<string, Planet[]>;                         // by row
  white_dwarfs: [number, number, number, number][];          // row, x, y, z
  black_holes: BlackHole[];
  nebulae: Nebula[];
};

let OBJ: Objects | null = null;
let wdRows: Set<number> | null = null;
export const objectsReady: Promise<Objects> = import("./objects.json").then(async (m) => {
  OBJ = m.default as unknown as Objects;
  if (TILES) OBJ = inTileOrder(OBJ, await tileRows().catch((e) => { console.error(e); return { rows: new Map<number, number>(), leftOut: new Set<number>() }; }));
  wdRows = new Set(OBJ.white_dwarfs.map((w) => w[0]));
  return OBJ;
});
export const planetsOf = (row: number): Planet[] | null => OBJ?.planets[String(row)] ?? null;
export const isWhiteDwarf = (row: number) => !!wdRows?.has(row);

/** The same objects, their rows in tile order. A row the build does not know (objects.json newer than the tiles) is
 *  dropped: a host or white dwarf then matches no star, a black hole keeps its own place. So is a row the build left
 *  out on purpose (leftOut), and that one without a warning. */
function inTileOrder(o: Objects, { rows, leftOut }: { rows: Map<number, number>; leftOut: Set<number> }): Objects {
  const missing = new Set<number>();
  const to = (r: number) => { const t = rows.get(r); if (t === undefined && !leftOut.has(r)) missing.add(r); return t ?? -1; };
  const out: Objects = {
    ...o,
    hosts: o.hosts.map(([r, ...rest]) => [to(r), ...rest]),
    planets: Object.fromEntries(Object.entries(o.planets).map(([r, p]) => [String(to(Number(r))), p])),
    white_dwarfs: o.white_dwarfs.map(([r, ...rest]) => [to(r), ...rest]),
    black_holes: o.black_holes.map((b) => b.row === null ? b : { ...b, row: rows.get(b.row) ?? (leftOut.has(b.row) || missing.add(b.row), null) }),
  };
  if (missing.size) console.warn(`${missing.size} rows of objects.json are not in the tiles' rows.json: rebuild the tiles`);
  return out;
}
