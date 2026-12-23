// #71: records the atlas video that browsers without WebGPU see on the landing page: the sky from the Sun, the
// neighbourhood, the galaxy, side on, top down. Frame by frame on a virtual clock, so every frame is sharp whatever the
// machine, with no labels: it plays behind the landing page's text. Writes PNG frames; ffmpeg turns them into data/look/atlas.mp4 and atlas.webm (see the end).
//   node record-video.mjs <atlas URL, e.g. http://localhost:5177> <frames dir>
// Needs playwright-core (npm i playwright-core in a scratch folder) and Microsoft Edge (or set CHANNEL=chrome).
import { chromium } from "playwright-core";
import fs from "node:fs";

const [url = "http://localhost:5177", out = "frames"] = process.argv.slice(2);
// Drawn at 1280 x 720 CSS pixels on a screen of two device pixels to one, as a Retina Mac draws the atlas: 2560 x 1440
// frames, the stars as small and sharp as they are in the atlas itself. 1.2.1's film was 1280 x 720 at one to one,
// so a Retina screen showed it blown up two to three times (owner, 2026-12-23: "really blurry")
const FPS = 30, W = 1280, H = 720, DPR = Number(process.env.DPR || 2);
// The atlas's own clock runs at RATE of the film's, so the flights between views, which take 2.2 to 3.2 s in the
// atlas, take 3 to 4.6 s here and the zoom can be followed
const RATE = 0.7;
// The script: [view key, seconds of film]. Each key starts the atlas's own flight to that view, and the film shows all
// of it: one zoom out from the Sun to the galaxy, round it, and back in. The last flight lands on the first frame's
// view, and the film ends one frame before it lands, so it loops without a cut.
// The keys follow the dock (1.2.1): 1 Sky, 2 Solar system, 3 Neighbourhood, 4 Galaxy, 5 Top, 6 Side
const SHOTS = [["1", 0], ["3", 2.5], ["4", 7.5], ["6", 13.5], ["5", 19.3], ["1", 25.3]];
const END = 25.3 + 3.2 / RATE;   // the flight in from 50,000 light-years takes 3.2 s of the atlas's clock

fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: process.env.CHANNEL || "msedge", headless: true, args: ["--enable-unsafe-webgpu"] });
const p = await b.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: DPR });
await p.addInitScript(() => {
  localStorage.setItem("milkywayatlas-controls-seen", "1");
  // a clock the recorder moves: real until __vt is set. The atlas reads it twice: performance.now() when a flight
  // starts, and the time handed to each animation frame as it goes, so both are moved. With only the first moved, the
  // frames ran on real time, many seconds of it per recorded frame, and every flight was over in one frame: a cut
  const real = performance.now.bind(performance);
  performance.now = () => (window.__vt ?? real());
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => raf(() => cb(performance.now()));
});
await p.goto(`${url}/?enter&record&budget=1000`);
await p.waitForFunction(() => !document.documentElement.classList.contains("filling") && !document.querySelector("#landing"), null, { timeout: 600000 });
await p.waitForTimeout(15000); // every star in
await p.addStyleTag({ content: "#dock, #where, #tag, #card, #fade, #sinfo, #controls, #count, .panel, #overlay { display: none !important; }" });
await p.keyboard.press("Escape");
const frame = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
await p.evaluate(() => { window.__vt = performance.now(); });
const t0 = await p.evaluate(() => window.__vt);
const N = Math.floor(END * FPS);
let next = 0;
for (let i = 0; i < N; i++) {
  const t = i / FPS;
  await p.evaluate((v) => { window.__vt = v; }, t0 + t * RATE * 1000);
  while (next < SHOTS.length && SHOTS[next][1] <= t) await p.keyboard.press(SHOTS[next++][0]);
  await frame();
  await p.screenshot({ path: `${out}/${String(i).padStart(4, "0")}.png` });
  if (i % 60 === 0) console.log(`frame ${i} of ${N}`);
}
await b.close();
// Then the files. The film is about 30 s. In holds the frames are still, so nearly every bit goes to the flights, where
// every pixel moves; stars are single pixels, so too few bits turn them into grey smudges. Measured on these frames,
// VP9 at 6 Mbit/s keeps them pinpricks at 2560 x 1440 where 4 Mbit/s and H.264 at 5 Mbit/s did not. The WebM is the
// one nearly every browser plays (it is listed first); the MP4 is for the rest, at 1920 x 1080. About 22 MB each.
//   ffmpeg -y -framerate 30 -i frames/%04d.png -c:v libvpx-vp9 -b:v 6000k -row-mt 1 -threads 4 -deadline good -cpu-used 1 -auto-alt-ref 1 -lag-in-frames 25 -pass 1 -an -f webm /dev/null
//   ffmpeg -y -framerate 30 -i frames/%04d.png -c:v libvpx-vp9 -b:v 6000k -row-mt 1 -threads 4 -deadline good -cpu-used 1 -auto-alt-ref 1 -lag-in-frames 25 -pass 2 -pix_fmt yuv420p -an data/look/atlas.webm
//   ffmpeg -y -framerate 30 -i frames/%04d.png -vf scale=1920:1080:flags=lanczos -c:v libx264 -preset slower -tune grain -b:v 6000k -threads 4 -pass 1 -an -f mp4 /dev/null
//   ffmpeg -y -framerate 30 -i frames/%04d.png -vf scale=1920:1080:flags=lanczos -c:v libx264 -preset slower -tune grain -b:v 6000k -threads 4 -pass 2 -pix_fmt yuv420p -movflags +faststart -an data/look/atlas.mp4
// And for narrow screens, at 1280 x 720 (about 7 and 9 MB):
//   the same two VP9 passes with -vf scale=1280:720:flags=lanczos and -b:v 2000k, into data/look/atlas-phone.webm
//   the same two H.264 passes with -vf scale=1280:720:flags=lanczos and -b:v 2500k, into data/look/atlas-phone.mp4
//   ffmpeg -y -i frames/0000.png -vf scale=1920:1080:flags=lanczos -q:v 4 data/look/atlas-poster.jpg      (the first frame)
