// The atlas viewer. Dev: serves data/look/ (stars.bin, meta.json) from outside git; /api goes to cards.py.
// Build: no publicDir, so the 3.5 GB of data stays out of dist/; server/serve.py serves the data files.
import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
// ticket #19: structures.json is built by structures.py into data/structures/, outside data/look so a re-export keeps it
// ATLAS_DATA names another data folder, as it does for cards.py and server/serve.py: a depth of data/sample-1.4 (ticket #99)
const data = process.env.ATLAS_DATA ? resolve(process.env.ATLAS_DATA) : fileURLToPath(new URL("../data", import.meta.url));
// a depth of the sample has no structures of its own: ATLAS_STRUCTURES names the file to draw, today's
const structures = resolve(process.env.ATLAS_STRUCTURES ?? resolve(data, "structures/look_structures.json"));
// the prototype of 1.4's layers (#99): ATLAS_LAYERS names the folder pipeline/build_layers.py wrote, served as
// /layers.bin and /layers.json; ATLAS_API names the card and search server /api goes to, when it is not today's
const layers = process.env.ATLAS_LAYERS ? resolve(process.env.ATLAS_LAYERS) : null;
const api = process.env.ATLAS_API ?? "http://127.0.0.1:5178";
const here = fileURLToPath(new URL(".", import.meta.url));
// every page in viewer/ is built: index.html (the landing page and the atlas), credits.html and any added later
const pages = Object.fromEntries(readdirSync(here).filter((f) => f.endsWith(".html")).map((f) => [f.slice(0, -5), here + f]));
export default defineConfig(({ command }) => ({
  // dev serves data/look (3.5 GB); a build leaves it out, and server/serve.py serves the data files
  publicDir: command === "build" ? false : resolve(data, "look"),
  // rolldownOptions is Vite 8's name for rollupOptions
  build: { rolldownOptions: { input: pages } },
  plugins: [{ name: "structures", configureServer(s) {
    s.middlewares.use("/structures.json", (_req, res) => { res.setHeader("content-type", "application/json"); res.end(readFileSync(structures)); });
    for (const [name, type] of [["layers.bin", "application/octet-stream"], ["layers.json", "application/json"]]) s.middlewares.use(`/${name}`, (req, res) => {
      if (!layers || !existsSync(resolve(layers, name))) { res.statusCode = 404; res.end(); return; }
      // a device that holds only the brightest part of the file asks for that part
      const size = statSync(resolve(layers, name)).size, m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
      const from = m ? Number(m[1]) : 0, to = m && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      res.statusCode = m ? 206 : 200;
      res.setHeader("content-type", type); res.setHeader("content-length", to - from + 1); res.setHeader("cache-control", "no-store");
      if (m) res.setHeader("content-range", `bytes ${from}-${to}/${size}`);
      createReadStream(resolve(layers, name), { start: from, end: to }).pipe(res);
    });
  } }],
  // polling: file events were being missed with several dev servers running, so stale code was served
  server: { proxy: { "/api": api }, watch: { usePolling: true, interval: 300 } },
}));
