// The atlas viewer. Dev: serves data/look/ (stars.bin, meta.json) from outside git; /api goes to cards.py.
// Build: no publicDir, so the 3.5 GB of data stays out of dist/; server/serve.py serves the data files.
import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { readFileSync, readdirSync } from "node:fs";
// ticket #19: structures.json is built by structures.py into data/structures/, outside data/look so a re-export keeps it
const structures = fileURLToPath(new URL("../data/structures/look_structures.json", import.meta.url));
const here = fileURLToPath(new URL(".", import.meta.url));
// every page beside index.html (a landing page, credits.html) is built too
const pages = Object.fromEntries(readdirSync(here).filter((f) => f.endsWith(".html")).map((f) => [f.slice(0, -5), here + f]));
export default defineConfig(({ command }) => ({
  publicDir: command === "build" ? false : fileURLToPath(new URL("../data/look", import.meta.url)),
  plugins: [{ name: "structures", configureServer(s) {
    s.middlewares.use("/structures.json", (_req, res) => { res.setHeader("content-type", "application/json"); res.end(readFileSync(structures)); });
  } }],
  build: { rollupOptions: { input: pages } },
  // polling: file events were being missed with several dev servers running, so stale code was served
  server: { proxy: { "/api": "http://127.0.0.1:5178" }, watch: { usePolling: true, interval: 300 } },
}));
