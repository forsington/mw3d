// #71: records the atlas video that browsers without WebGPU see on the landing page: the sky from the Sun, the
// neighbourhood, the galaxy, side on, top down. Frame by frame on a virtual clock, so every frame is sharp whatever the
// machine, with no labels: it plays behind the landing page's text. Writes PNG frames; ffmpeg turns them into data/look/atlas.mp4 and atlas.webm (see the end).
//   node record-video.mjs <atlas URL, e.g. http://localhost:5177> <frames dir>
// Needs playwright-core (npm i playwright-core in a scratch folder) and Microsoft Edge (or set CHANNEL=chrome).
import { chromium } from "playwright-core";
import fs from "node:fs";

const [url = "http://localhost:5177", out = "frames"] = process.argv.slice(2);
const FPS = 30, W = 1280, H = 720;
// the script: [view key, seconds from the start]; the clip ends after END seconds and loops back to the sky.
// The keys follow the dock (1.2.1): 1 Sky, 2 Solar system, 3 Neighbourhood, 4 Galaxy, 5 Top, 6 Side
const SHOTS = [["1", 0], ["3", 3.2], ["4", 8.4], ["6", 14.6], ["5", 20.4]], END = 26;

fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: process.env.CHANNEL || "msedge", headless: true, args: ["--enable-unsafe-webgpu"] });
const p = await b.newPage({ viewport: { width: W, height: H } });
await p.addInitScript(() => {
  localStorage.setItem("milkywayatlas-controls-seen", "1");
  // a clock the recorder moves: real until __vt is set
  const real = performance.now.bind(performance);
  performance.now = () => (window.__vt ?? real());
});
await p.goto(`${url}/?enter&budget=1000`);
await p.waitForFunction(() => !document.documentElement.classList.contains("filling") && !document.querySelector("#landing"), null, { timeout: 600000 });
await p.waitForTimeout(15000); // every star in
await p.addStyleTag({ content: "#dock, #where, #tag, #card, #fade, #sinfo, #controls, .panel, #overlay { display: none !important; }" });
await p.keyboard.press("Escape");
const frame = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
await p.evaluate(() => { window.__vt = performance.now(); });
const t0 = await p.evaluate(() => window.__vt);
let next = 0;
for (let i = 0; i < END * FPS; i++) {
  const t = i / FPS;
  while (next < SHOTS.length && SHOTS[next][1] <= t) await p.keyboard.press(SHOTS[next++][0]);
  await p.evaluate((v) => { window.__vt = v; }, t0 + t * 1000);
  await frame();
  await p.screenshot({ path: `${out}/${String(i).padStart(4, "0")}.png` });
  if (i % 60 === 0) console.log(`frame ${i} of ${END * FPS}`);
}
await b.close();
// Then, about 10 MB together:
//   ffmpeg -y -framerate 30 -i frames/%04d.png -c:v libx264 -preset slow -b:v 2600k -pass 1 -an -f mp4 /dev/null
//   ffmpeg -y -framerate 30 -i frames/%04d.png -c:v libx264 -preset slow -b:v 2600k -pass 2 -pix_fmt yuv420p -movflags +faststart -an data/look/atlas.mp4
//   ffmpeg -y -framerate 30 -i frames/%04d.png -c:v libvpx-vp9 -b:v 2200k -pass 1 -an -f webm /dev/null
//   ffmpeg -y -framerate 30 -i frames/%04d.png -c:v libvpx-vp9 -b:v 2200k -pass 2 -pix_fmt yuv420p -an data/look/atlas.webm
//   ffmpeg -y -i frames/0000.png -q:v 2 data/look/atlas-poster.jpg      (the first frame: the film starts on it)
