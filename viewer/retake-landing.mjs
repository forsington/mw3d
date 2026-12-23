// Retakes landing.webp, the landing page's backdrop: the Milky Way toward the galactic centre from the Sun, drawn from
// the atlas's own stars, 1600 x 1000, with nothing on it but the sky. Run it again whenever the look of the stars changes.
//   node retake-landing.mjs <atlas URL, e.g. http://localhost:5177> [out file, default landing.webp]
// Needs playwright-core (npm i playwright-core in a scratch folder) and Microsoft Edge (or set CHANNEL=chrome).
// The picture is encoded as WebP in the browser, at the best quality that keeps it under MAX_BYTES: it loads first.
import { chromium } from "playwright-core";
import fs from "node:fs";

const [url = "http://localhost:5177", out = "landing.webp"] = process.argv.slice(2);
const W = 1600, H = 1000, MAX_BYTES = 420_000;
// the camera: from the Sun, looking 3.5 degrees of longitude past the galactic centre and 11.25 degrees below the plane,
// so the band crosses the upper half with the centre a little right of the middle; a 70 degree field of view
const YAW = 3.5, PITCH = -11.25, FOV = 70;

const b = await chromium.launch({ channel: process.env.CHANNEL || "msedge", headless: true, args: ["--enable-unsafe-webgpu"] });
const p = await b.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
await p.addInitScript(() => localStorage.setItem("milkywayatlas-controls-seen", "1"));
await p.goto(`${url}/?enter&budget=1000`);
await p.waitForFunction(() => window.mw && !document.documentElement.classList.contains("filling") && !document.querySelector("#landing"), null, { timeout: 600000 });
await p.waitForTimeout(15000); // every star in
await p.addStyleTag({ content: "#dock, #where, #tag, #card, #fade, #sinfo, #controls, .panel, #overlay, #perf, #places, #menu, #legend { display: none !important; }" });
await p.keyboard.press("Escape");
// a millionth of a parsec (0.2 AU) ahead of the Sun, so the Sun is behind the camera
await p.evaluate(([yaw, pitch, fov]) => {
  const mw = window.mw, r = Math.PI / 180;
  mw.cam.yaw = yaw * r; mw.cam.pitch = pitch * r; mw.cam.fov = fov * r;
  mw.cam.pos = [Math.cos(pitch * r) * Math.cos(yaw * r), Math.cos(pitch * r) * Math.sin(yaw * r), Math.sin(pitch * r)].map((x) => x * 1e-6);
}, [YAW, PITCH, FOV]);
await p.evaluate(() => new Promise((r) => { let i = 0; const f = () => (++i >= 120 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); }));
const png = (await p.screenshot()).toString("base64");
const webp = await p.evaluate(async ([png, max]) => {
  const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
  const c = new OffscreenCanvas(img.width, img.height); c.getContext("2d").drawImage(img, 0, 0);
  for (let q = 0.95; q > 0.3; q -= 0.05) {
    const blob = await c.convertToBlob({ type: "image/webp", quality: q });
    if (blob.size <= max || q < 0.35) return { q, bytes: [...new Uint8Array(await blob.arrayBuffer())] };
  }
}, [png, MAX_BYTES]);
fs.writeFileSync(out, Buffer.from(webp.bytes));
console.log(`${out}: ${W} x ${H}, quality ${webp.q.toFixed(2)}, ${webp.bytes.length} bytes`);
await b.close();
