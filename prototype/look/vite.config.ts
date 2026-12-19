// PROTOTYPE (ticket #9). Serves data/look/ (stars.bin, meta.json) from outside git.
import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
export default defineConfig({
  publicDir: fileURLToPath(new URL("../../data/look", import.meta.url)),
});
