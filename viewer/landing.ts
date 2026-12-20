// The front door (#26): the landing page in front of the atlas. Nothing heavy loads until Enter.
// The atlas waits on enter(); ?enter skips the page on a browser that can run the atlas (for tests and development).
import { beginLoading, starsThatFit, STARS_IN_FILE } from "./loading";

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
  if (!navigator.gpu) return 0;
  try {
    const adapter = await Promise.race([
      navigator.gpu.requestAdapter({ powerPreference: "high-performance" }),
      new Promise<null>((r) => setTimeout(() => r(null), 5000)),
    ]);
    return adapter ? starsThatFit(adapter.limits, STARS_IN_FILE) : 0;
  } catch { return 0; }
}

export async function enter(): Promise<void> {
  const landing = document.getElementById("landing")!;
  const act = landing.querySelector(".act")!;
  const fits = await canRun();
  if (!fits) {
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
