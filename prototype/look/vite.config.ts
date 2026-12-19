// PROTOTYPE (tickets #9, #10). Serves data/look/ (stars.bin, meta.json) from outside git; /api goes to cards.py.
import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
// ticket #19: structures.json is built by structures.py into data/structures/, outside data/look so a re-export keeps it
const structures = fileURLToPath(new URL("../../data/structures/look_structures.json", import.meta.url));
export default defineConfig({
  publicDir: fileURLToPath(new URL("../../data/look", import.meta.url)),
  plugins: [{ name: "structures", configureServer(s) {
    s.middlewares.use("/structures.json", (_req, res) => { res.setHeader("content-type", "application/json"); res.end(readFileSync(structures)); });
  } }],
  // polling: file events were being missed with several dev servers running, so stale code was served
  server: { proxy: { "/api": "http://127.0.0.1:5178" }, watch: { usePolling: true, interval: 300 } },
});
