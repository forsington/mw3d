// The atlas viewer. Dev: serves data/look/ (stars.bin, meta.json) from outside git; /api goes to cards.py.
// Build: no publicDir, so the 3.5 GB of data stays out of dist/; server/serve.py serves the data files.
import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { readFileSync, readdirSync } from "node:fs";
// ticket #19: structures.json is built by structures.py into data/structures/, outside data/look so a re-export keeps it
const structures = fileURLToPath(new URL("../data/structures/look_structures.json", import.meta.url));
const here = fileURLToPath(new URL(".", import.meta.url));
// every page in viewer/ is built: index.html (the landing page and the atlas), credits.html and any added later
const pages = Object.fromEntries(readdirSync(here).filter((f) => f.endsWith(".html")).map((f) => [f.slice(0, -5), here + f]));
// ticket #89: browsers ask for /favicon.ico, and phones for /apple-touch-icon.png, whether or not a page links them. The pages'
// own links get hashed names in assets/; with no publicDir, the build also puts the icons at the root of dist/ under these names
const rootIcons = ["favicon.ico", "favicon.svg", "apple-touch-icon.png"];
export default defineConfig(({ command }) => ({
  // dev serves data/look (3.5 GB); a build leaves it out, and server/serve.py serves the data files
  publicDir: command === "build" ? false : fileURLToPath(new URL("../data/look", import.meta.url)),
  // rolldownOptions is Vite 8's name for rollupOptions
  build: { rolldownOptions: { input: pages } },
  plugins: [{ name: "structures", configureServer(s) {
    s.middlewares.use("/structures.json", (_req, res) => { res.setHeader("content-type", "application/json"); res.end(readFileSync(structures)); });
  } }, { name: "root-icons", generateBundle() {
    for (const f of rootIcons) this.emitFile({ type: "asset", fileName: f, source: readFileSync(here + f) });
  } }],
  // polling: file events were being missed with several dev servers running, so stale code was served
  server: { proxy: { "/api": "http://127.0.0.1:5178" }, watch: { usePolling: true, interval: 300 } },
}));
