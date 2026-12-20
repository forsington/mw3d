// The front door (#26): the landing page in front of the atlas. Nothing heavy loads until Enter.
// The atlas waits on enter(); ?enter skips the page on a browser that can run the atlas (for tests and development).
import { beginLoading } from "./loading";

export const MESSAGE = "The Milky Way Atlas needs WebGPU on a desktop computer. It works in Chrome and Edge on Windows and macOS, " +
  "Safari 26, and Firefox on Windows and on Apple Silicon Macs.";

function phoneOrTablet(): boolean {
  const ua = navigator.userAgent;
  const uaData = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  if (uaData?.mobile) return true;
  if (/Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(ua)) return true;
  if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return true; // iPadOS asks for the desktop site
  return matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches;
}

async function canRun(): Promise<boolean> {
  if (phoneOrTablet() || !navigator.gpu) return false;
  try {
    const adapter = await Promise.race([
      navigator.gpu.requestAdapter({ powerPreference: "high-performance" }),
      new Promise<null>((r) => setTimeout(() => r(null), 5000)),
    ]);
    return !!adapter;
  } catch { return false; }
}

export async function enter(): Promise<void> {
  const landing = document.getElementById("landing")!;
  const act = landing.querySelector(".act")!;
  const ok = await canRun();
  if (!ok) {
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
  size.textContent = "Downloads 255 MB of stars";
  act.replaceChildren(btn, size);
  await new Promise<void>((r) => btn.addEventListener("click", () => r(), { once: true }));
  beginLoading();
}
