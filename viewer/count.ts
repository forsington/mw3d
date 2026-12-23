// #119: how many stars are in view, and how many there are in all at the distance error set now. The splat pass counts
// the stars in view on the GPU as it draws them (SPLAT in main.ts); main.ts reads the count back a few times a second.
// In all is the drawn run of the file at the distance error set, the menu's count. It sits at the top right, the
// owner's pick of three (2026-12-23)

const TIP = "Stars with their centre on the screen, of all the stars drawn at the distance error set in the menu. The faint ones count too: together they are the Milky Way's glow.";
/** The tip with the tiles (?stars=tiles): in all is every star of the layers shown, loaded or not. */
export const TILES_TIP = "Stars with their centre on the screen, of all the stars in the layers shown. The faint ones count too: together they are the Milky Way's glow.";
// as the menu writes star counts: millions with two decimals, smaller counts in full
const said = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(2)} million` : n.toLocaleString("en-US");

export function createCount(tip = TIP) {
  const box = document.createElement("div"); box.id = "count"; box.className = "ui"; box.title = tip;
  const view = document.createElement("span"), all = document.createElement("span");
  all.className = "ct-all";
  box.append(view, all);
  document.body.append(box);
  const put = (e: HTMLElement, t: string) => { if (e.textContent !== t) e.textContent = t; };
  return {
    show(inView: number, inAll: number) { put(view, `${said(inView)} stars in view`); put(all, `${said(inAll)} in all`); },
  };
}
