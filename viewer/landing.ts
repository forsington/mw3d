// The front door (#26): the landing page in front of the atlas. Nothing heavy loads until Enter.
// The atlas waits on enter(); ?enter skips the page on a browser that can run the atlas (for tests and development).
// ?film acts as a browser without WebGPU: the landing page shows the film and the message, and the atlas never starts,
// so the film can be seen on a machine that could run the atlas.
import { beginLoading, starsThatFit, STARS_IN_FILE } from "./loading";
import { dataUrl } from "./data";

export const MESSAGE = "The Milky Way Atlas needs WebGPU. It works in Chrome and Edge on Windows and macOS, Chrome on Android 12 " +
  "or later, Safari 26 on Mac, iPhone and iPad, and Firefox on Windows and on Apple Silicon Macs.";

function phoneOrTablet(): boolean {
  const ua = navigator.userAgent;
  const uaData = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  if (uaData?.mobile) return true;
  if (/Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(ua)) return true;
  if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return true; // iPadOS asks for the desktop site
  return matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches;
}

// #42: phones and tablets with WebGPU can enter too (iPhone and iPad on iOS 26, Android 12+ in Chrome); the answer is
// how many stars this device holds, 0 when it cannot run the atlas
async function canRun(): Promise<number> {
  if (!navigator.gpu || new URLSearchParams(location.search).has("film")) return 0;
  try {
    const adapter = await Promise.race([
      navigator.gpu.requestAdapter({ powerPreference: "high-performance" }),
      new Promise<null>((r) => setTimeout(() => r(null), 5000)),
    ]);
    return adapter ? starsThatFit(adapter.limits, STARS_IN_FILE) : 0;
  } catch { return 0; }
}

// #71: a browser that cannot run the atlas sees a short film of it in place of the still picture. With reduced motion
// asked for, or if the film is not on the server, the still stays. A narrow screen gets the film at 1280 x 720, a third
// of the size, which a phone's screen does not tell apart and mobile data notices; a browser too old to read a source's
// media takes it too. (#90)
function showVideo(landing: HTMLElement) {
  const still = landing.querySelector<HTMLImageElement>("img.sky");
  if (!still || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const v = document.createElement("video");
  v.className = "sky";
  v.muted = true; v.loop = true; v.autoplay = true; v.playsInline = true;
  v.setAttribute("muted", ""); v.setAttribute("playsinline", ""); // iOS reads the attributes
  v.poster = dataUrl("atlas-poster.jpg");
  v.setAttribute("aria-label", "A flight through the atlas: the sky from the Sun, the stars around it, the galaxy");
  const narrow = "(max-width: 960px)";
  for (const [src, type, media] of [[dataUrl("atlas-phone.webm"), "video/webm", narrow], [dataUrl("atlas-phone.mp4"), "video/mp4", narrow],
    [dataUrl("atlas.webm"), "video/webm", ""], [dataUrl("atlas.mp4"), "video/mp4", ""]]) {
    const s = document.createElement("source");
    s.src = src; s.type = type;
    if (media) s.media = media;
    v.append(s);
  }
  v.lastElementChild!.addEventListener("error", () => v.replaceWith(still)); // neither file there
  still.replaceWith(v);
  v.play().catch(() => {});
}

export async function enter(): Promise<void> {
  const landing = document.getElementById("landing")!;
  const act = landing.querySelector(".act")!;
  const fits = await canRun();
  if (!fits) {
    showVideo(landing);
    const p = document.createElement("p");
    p.className = "nope";
    p.textContent = MESSAGE;
    act.replaceChildren(p);
    return new Promise(() => {}); // the atlas never starts
  }
  if (new URLSearchParams(location.search).has("enter")) { beginLoading(); return; }
  const btn = document.createElement("button");
  btn.className = "enter";
  btn.textContent = "Open the atlas";
  const size = document.createElement("div");
  size.className = "size";
  // the download in binary megabytes, as the 255 the plan states for the whole file; phones are told to use Wi-Fi
  const mb = Math.round(fits * 16 / 2 ** 20);
  size.textContent = fits < STARS_IN_FILE
    ? `Downloads ${mb} MB of stars: the brightest ${(fits / 1e6).toFixed(1)} million, all this device can hold`
    : `Downloads ${mb} MB of stars`;
  if (phoneOrTablet()) size.textContent += ". Best on Wi-Fi.";
  act.replaceChildren(btn, size);
  await new Promise<void>((r) => btn.addEventListener("click", () => r(), { once: true }));
  beginLoading();
}
