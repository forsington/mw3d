// PROTOTYPE (tickets #9, #10). Serves data/look/ (stars.bin, meta.json) from outside git; /api goes to cards.py.
import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { readFileSync, readdirSync } from "node:fs";
// ticket #19: structures.json is built by structures.py into data/structures/, outside data/look so a re-export keeps it
const structures = fileURLToPath(new URL("../data/structures/look_structures.json", import.meta.url));
// every page in viewer/ is built: index.html (the landing page and the atlas), credits.html and any added later
const here = fileURLToPath(new URL(".", import.meta.url));
const pages = Object.fromEntries(readdirSync(here).filter((f) => f.endsWith(".html")).map((f) => [f.slice(0, -5), here + f]));
export default defineConfig({
  // NO_PUBLIC=1 leaves out data/look (3.5 GB), for checking that the build works
  publicDir: process.env.NO_PUBLIC ? false : fileURLToPath(new URL("../data/look", import.meta.url)),
  build: { rollupOptions: { input: pages } },
  plugins: [{ name: "structures", configureServer(s) {
    s.middlewares.use("/structures.json", (_req, res) => { res.setHeader("content-type", "application/json"); res.end(readFileSync(structures)); });
  } }],
  // two pages: the atlas and the credits (ticket #31). rolldownOptions is Vite 8's name for rollupOptions.
  build: { rolldownOptions: { input: {
    main: fileURLToPath(new URL("./index.html", import.meta.url)),
    credits: fileURLToPath(new URL("./credits.html", import.meta.url)),
  } } },
  // polling: file events were being missed with several dev servers running, so stale code was served
  server: { proxy: { "/api": "http://127.0.0.1:5178" }, watch: { usePolling: true, interval: 300 } },
});
