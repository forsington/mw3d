// #119: how many stars are in view, and how many there are in all at the distance error set now. The splat pass counts
// the stars in view on the GPU as it draws them (SPLAT in main.ts); main.ts reads the count back a few times a second.
// In all is the drawn run of the file at the distance error set, the menu's count. It sits at the top right, the
// owner's pick of three (2026-12-23)

const TIP = "Stars with their centre on the screen, of all the stars drawn at the distance error set in the menu. The faint ones count too: together they are the Milky Way's glow.";
/** The tip with the tiles (?stars=tiles): in all is every star of the layers shown, loaded or not. */
export const TILES_TIP = "Stars with their centre on the screen, of all the stars in the layers shown. The faint ones count too: together they are the Milky Way's glow.";
// as the menu writes star counts: millions with two decimals, smaller counts in full; from a billion on (the full
// tiles, 1.1 billion), billions with up to two decimals, not "1095.21 million"
const said = (n: number) => n >= 1e9 ? `${String(+(n / 1e9).toFixed(2))} billion` : n >= 1e6 ? `${(n / 1e6).toFixed(2)} million` : n.toLocaleString("en-US");

/** The Estimated layer's toggle (#99): one pill reading "Measured + Estimated" under the counts, which follow it.
 *  Off, Measured alone is lit; on, the whole pill is. */
export type LayerToggle = { tip: string; on: () => boolean; set: (on: boolean) => void };

export function createCount(tip = TIP, toggle?: LayerToggle) {
  const box = document.createElement("div"); box.id = "count"; box.className = "ui";
  const view = document.createElement("span"), all = document.createElement("span");
  all.className = "ct-all";
  view.dataset.tip = tip; all.dataset.tip = tip;
  box.append(view, all);
  let btn: HTMLButtonElement | null = null;
  if (toggle) {
    btn = document.createElement("button");
    btn.className = "ct-layer"; btn.dataset.tip = toggle.tip;
    btn.setAttribute("aria-pressed", "false");
    btn.innerHTML = `<span class="m">Measured</span><span class="e">+&nbsp;Estimated</span>`;
    btn.onclick = () => toggle.set(!toggle.on());
    box.append(btn);
  }
  document.body.append(box);
  // while Estimated is off, the Measured fill ends at the centre of the + glyph (the owner, 2026-12-23): measured from
  // the glyph itself, again whenever the pill's size changes (the font coming in, a phone's smaller text)
  if (btn) {
    const b = btn, plus = b.querySelector(".e")!.firstChild as Text;
    const split = () => {
      const r = document.createRange(); r.setStart(plus, 0); r.setEnd(plus, 1);
      const g = r.getBoundingClientRect(), o = b.getBoundingClientRect();
      if (g.width) b.style.setProperty("--split", `${((g.left + g.right) / 2 - o.left - b.clientLeft).toFixed(1)}px`);
    };
    new ResizeObserver(split).observe(b);
    document.fonts?.ready.then(split);
  }
  const put = (e: HTMLElement, t: string) => { if (e.textContent !== t) e.textContent = t; };
  const sync = () => { if (btn && toggle) { const on = toggle.on(); btn.classList.toggle("on", on); btn.setAttribute("aria-pressed", String(on)); } };
  sync();
  return {
    show(inView: number, inAll: number) { put(view, `${said(inView)} stars in view`); put(all, `${said(inAll)} in all`); },
    /** The toggle shows the layer's state again (after a search turned it on). */
    sync,
  };
}
