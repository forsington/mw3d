// The loading bar (#32): real download progress of stars.bin, from Enter until the stars are in and drawn.
// The owner's pick (2026-12-20), a mix of the three takes: the live atlas fills in behind, brightest stars first,
// while one centred line counts the stars arriving with a hairline under it.
// A failed download shows a message and a retry button; the retry picks up where it stopped (HTTP Range).
import { openStars } from "./starcache";

const slow = new URLSearchParams(location.search).has("slow");

const STARS_TOTAL = 16712768 * 16; // stars.bin, used until loadStars is told the real size from meta.json
const el = (tag: string, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};
const millions = (n: number) => (n / 1e6).toFixed(1);

type Bar = { progress(bytes: number, total: number): void; done(): void };
let bar: Bar | null = null;

function landingGone(landing: HTMLElement) {
  landing.classList.add("gone");
  landing.addEventListener("transitionend", () => landing.remove(), { once: true });
}

function counter(landing: HTMLElement): Bar {
  document.documentElement.classList.add("filling");
  landingGone(landing);
  const box = el("div"), count = el("div", "n", `0 of ${millions(STARS_TOTAL / 16)} million stars`), line = el("div", "line"), fill = el("i");
  box.id = "fill";
  line.append(fill);
  box.append(count, line);
  document.body.append(box);
  return {
    progress(b, total) {
      fill.style.width = `${(100 * b / total).toFixed(2)}%`;
      count.textContent = `${millions(b / 16)} million of ${millions(total / 16)} million stars`;
    },
    done() {
      document.documentElement.classList.remove("filling");
      box.classList.add("gone");
      box.addEventListener("transitionend", () => box.remove(), { once: true });
    },
  };
}

/** Swap the Enter button for the chosen bar, at 0. Called on Enter, before the atlas has started. */
export function beginLoading() {
  if (bar) return;
  const landing = document.getElementById("landing")!;
  bar = counter(landing);
}

function failed(): Promise<void> {
  const box = el("div"), btn = el("button", "", "Try again");
  box.id = "failed";
  box.append(el("p", "", "The stars stopped downloading. Check your connection and try again."), btn);
  document.body.append(box);
  return new Promise((r) => btn.addEventListener("click", () => { box.remove(); r(); }, { once: true }));
}

// counted by the server as a visitor who got into the atlas: WebGPU is running on their machine (#26)
let entered = false;
function beacon() {
  if (entered) return;
  entered = true;
  try { navigator.sendBeacon("/api/enter"); } catch { /* counting is best effort */ }
}

/** Stream stars.bin into onData in whole 16-byte records, in order, showing progress; retries on failure. */
export async function loadStars(url: string, total: number, onData: (records: Uint8Array, offset: number) => void) {
  beginLoading();
  requestAnimationFrame(() => requestAnimationFrame(beacon)); // the device is up and the frame loop is starting
  let off = 0, shown = 0, queued = false;
  const show = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; if (off !== shown) { shown = off; bar!.progress(off, total); } });
  };
  bar!.progress(0, total);
  for (;;) {
    try {
      // #29: the first try goes through Cache Storage (a returning visitor revalidates, downloads nothing); a retry resumes
      // ?slow: preview the bar as a first-time visitor on a slower line sees it (no cache, about 20 MB/s)
      const res = off ? await fetch(url, { headers: { Range: `bytes=${off}-` } }) : slow ? await fetch(url, { cache: "no-store" }) : await openStars();
      if (!res.ok || !res.body) throw new Error(`${url}: HTTP ${res.status}`);
      let skip = res.status === 206 ? 0 : off; // the server sent the whole file again: read past what is in
      const reader = res.body.getReader();
      let carry = new Uint8Array(0);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        let chunk = value;
        if (skip) { const k = Math.min(skip, chunk.length); chunk = chunk.subarray(k); skip -= k; }
        if (carry.length) { const c = new Uint8Array(carry.length + chunk.length); c.set(carry); c.set(chunk, carry.length); chunk = c; }
        const usable = chunk.length - (chunk.length % 16);
        if (usable) { onData(chunk.subarray(0, usable), off); off += usable; show(); }
        if (slow && usable) await new Promise((r) => setTimeout(r, usable / 20e3));
        carry = chunk.slice(usable);
      }
      if (off < total) throw new Error(`${url}: ended at ${off} of ${total} bytes`);
      break;
    } catch (e) {
      console.error(e);
      await failed();
    }
  }
  bar!.progress(total, total);
  document.getElementById("loading")?.classList.add("hidden");
  requestAnimationFrame(() => requestAnimationFrame(() => bar!.done())); // after the first frame with every star
}
