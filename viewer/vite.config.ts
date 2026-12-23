// The atlas viewer. Dev: serves data/look/ (stars.bin, meta.json) from outside git; /api goes to cards.py.
// Build: no publicDir, so the 3.5 GB of data stays out of dist/; server/serve.py serves the data files.
import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { basename, resolve } from "node:path";
import { createReadStream, readFileSync, readdirSync, statSync } from "node:fs";
// ticket #19: structures.json is built by structures.py into data/structures/, outside data/look so a re-export keeps it
// ATLAS_DATA names another data folder, as it does for cards.py and server/serve.py: a depth of data/sample-1.4 (ticket #99)
const data = process.env.ATLAS_DATA ? resolve(process.env.ATLAS_DATA) : fileURLToPath(new URL("../data", import.meta.url));
// a depth of the sample has no structures of its own: ATLAS_STRUCTURES names the file to draw, today's
const structures = resolve(process.env.ATLAS_STRUCTURES ?? resolve(data, "structures/look_structures.json"));
// #100: the tiles (?stars=tiles) from ATLAS_TILES, by default <data>/tiles: tiles.json and the build it names
const tiles = resolve(process.env.ATLAS_TILES ?? resolve(data, "tiles"));
const TILE_FILE = /^\/(tiles\.json|stars-[0-9a-f]{16}\/([a-z]\/(index\.bin|r[0-7]*\.(bin|t|c|m|a|p))|rows\.json|maps\.json))$/;   // a tree's folder: v, e; .c the short cards, .m .a .p the value maps' (#99)
// 1.4's value maps, Metallicity and Age (#99, pipeline/value_maps.py): today's stars' files (/values/) from ATLAS_VALUES, by
// default <data>/maps-1.4/today; a tile build's side files from beside its tiles, else from ATLAS_TILE_MAPS, by default
// <data>/maps-1.4/<the tiles' folder name>
const values = resolve(process.env.ATLAS_VALUES ?? resolve(data, "maps-1.4/today"));
const tileMaps = resolve(process.env.ATLAS_TILE_MAPS ?? resolve(data, "maps-1.4", basename(tiles)));
const VALUE_FILE = /^\/(values\.json|mh\.bin|age\.bin)$/;
// the card and search server /api goes to: ATLAS_API, by default cards.py on its port
const api = process.env.ATLAS_API ?? "http://127.0.0.1:5178";
const here = fileURLToPath(new URL(".", import.meta.url));
// every page in viewer/ is built: index.html (the landing page and the atlas), credits.html and any added later
const pages = Object.fromEntries(readdirSync(here).filter((f) => f.endsWith(".html")).map((f) => [f.slice(0, -5), here + f]));
// ticket #89: browsers ask for /favicon.ico, and phones for /apple-touch-icon.png, whether or not a page links them. The pages'
// own links get hashed names in assets/; with no publicDir, the build also puts the icons at the root of dist/ under these names
const rootIcons = ["favicon.ico", "favicon.svg", "apple-touch-icon.png"];
export default defineConfig(({ command }) => ({
  // dev serves data/look (3.5 GB); a build leaves it out, and server/serve.py serves the data files
  publicDir: command === "build" ? false : resolve(data, "look"),
  // rolldownOptions is Vite 8's name for rollupOptions
  build: { rolldownOptions: { input: pages } },
  plugins: [{ name: "structures", configureServer(s) {
    s.middlewares.use("/structures.json", (_req, res) => { res.setHeader("content-type", "application/json"); res.end(readFileSync(structures)); });
    s.middlewares.use("/values", (req, res) => {
      const path = (req.url ?? "").split("?")[0];
      if (!VALUE_FILE.test(path)) { res.statusCode = 404; return res.end(); }
      const file = resolve(values, path.slice(1));
      let size: number;
      try { size = statSync(file).size; } catch { res.statusCode = 404; return res.end(); }
      res.setHeader("content-type", path.endsWith(".json") ? "application/json" : "application/octet-stream");
      res.setHeader("content-length", String(size));
      createReadStream(file).pipe(res);
    });
    s.middlewares.use((req, res, next) => {
      const path = (req.url ?? "").split("?")[0], m = path === "/tiles.json" ? ["", "tiles.json"] : path.startsWith("/tiles/") ? TILE_FILE.exec(path.slice(6)) : null;
      if (!m) return next();
      let file = resolve(tiles, m[1]), size: number;
      try { size = statSync(file).size; } catch {
        file = resolve(tileMaps, m[1]);   // the value maps' side files, kept apart from the build
        try { size = statSync(file).size; } catch { res.statusCode = 404; return res.end(); }
      }
      res.setHeader("content-type", file.endsWith(".json") ? "application/json" : "application/octet-stream");
      res.setHeader("accept-ranges", "bytes");
      // the pages of a tile are fetched as one byte range (bytes=a-b), as server/serve.py and the bucket serve them
      const r = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range ?? ""));
      if (r && Number(r[1]) < size) {
        const start = Number(r[1]), end = Math.min(size - 1, r[2] ? Number(r[2]) : size - 1);
        res.statusCode = 206;
        res.setHeader("content-range", `bytes ${start}-${end}/${size}`);
        res.setHeader("content-length", String(end - start + 1));
        return createReadStream(file, { start, end }).pipe(res);
      }
      res.setHeader("content-length", String(size));
      createReadStream(file).pipe(res);
    });
  } }, { name: "root-icons", generateBundle() {
    for (const f of rootIcons) this.emitFile({ type: "asset", fileName: f, source: readFileSync(here + f) });
  } }],
  // polling: file events were being missed with several dev servers running, so stale code was served
  server: { proxy: { "/api": api }, watch: { usePolling: true, interval: 300 } },
}));
