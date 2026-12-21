// 1.2 (#61 to #64): stars with planets, white dwarfs, black holes and planetary nebulae, from viewer/objects.py.
// Bundled with the viewer (its own chunk), so a deploy without new data still carries it. Hosts and white dwarfs are
// stars of the atlas, by row of stars.bin; black holes and nebulae are placed by their own measured distances.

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
export const objectsReady: Promise<Objects> = import("./objects.json").then((m) => {
  OBJ = m.default as unknown as Objects;
  wdRows = new Set(OBJ.white_dwarfs.map((w) => w[0]));
  return OBJ;
});
export const planetsOf = (row: number): Planet[] | null => OBJ?.planets[String(row)] ?? null;
export const isWhiteDwarf = (row: number) => !!wdRows?.has(row);
