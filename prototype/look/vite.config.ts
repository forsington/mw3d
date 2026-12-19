// PROTOTYPE (tickets #9, #10). Serves data/look/ (stars.bin, meta.json) from outside git; /api goes to cards.py.
import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
export default defineConfig({
  publicDir: fileURLToPath(new URL("../../data/look", import.meta.url)),
  // polling: file events were being missed with several dev servers running, so stale code was served
  server: { proxy: { "/api": "http://127.0.0.1:5178" }, watch: { usePolling: true, interval: 300 } },
});
