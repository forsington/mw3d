// #119: how many stars are in view, and how many there are in all at the distance error set now. The splat pass counts
// the stars in view on the GPU as it draws them (SPLAT in main.ts); main.ts reads the count back a few times a second.
// In all is the drawn run of the file at the distance error set, the menu's count. It sits at the top right, the
// owner's pick of three (2026-12-23)
import { NOTES_STORE, type Atlas } from "./tiles";

const TIP = "Stars with their centre on the screen, of all the stars drawn at the distance error set in the menu. The faint ones count too: together they are the Milky Way's glow.";
/** The tip with the tiles (?stars=tiles): in all is every star of the layers shown, loaded or not. */
export const TILES_TIP = "Stars with their centre on the screen, of all the stars in the layers shown. The faint ones count too: together they are the Milky Way's glow.";
// as the menu writes star counts: millions with two decimals, smaller counts in full; from a billion on (the full
// tiles, 1.1 billion), billions with up to two decimals, not "1095.21 million"
const said = (n: number) => n >= 1e9 ? `${String(+(n / 1e9).toFixed(2))} billion` : n >= 1e6 ? `${(n / 1e6).toFixed(2)} million` : n.toLocaleString("en-US");

/** The atlas switch (the owner, 2026-12-23): one pill of three, Light, Measured and Full, under the counts, which follow
 *  it. The one picked is lit. tips: each position's tooltip; notes: what a position streams, said once, before the first
 *  time it is picked, with Continue and Cancel; pick: go there. */
export type AtlasSwitch = { at: () => Atlas; tips: Record<Atlas, string>; notes: Partial<Record<Atlas, string>>; pick: (a: Atlas) => void };
const NAMES: [Atlas, string][] = [["light", "Light"], ["measured", "Measured"], ["full", "Full"]];
// only that a note was read and continued is kept, by position
function seen(): Atlas[] { try { return JSON.parse(localStorage.getItem(NOTES_STORE) ?? "[]"); } catch { return []; } }
function see(a: Atlas) { try { localStorage.setItem(NOTES_STORE, JSON.stringify([...new Set([...seen(), a])])); } catch { /* private mode: asked again */ } }

/** A switch of its own under the atlas switch, on or off (#100's far looks, dev only, with &looks). */
export type Toggle = { name: string; tip: string; on: () => boolean; set: (on: boolean) => void };

export function createCount(tip = TIP, sw?: AtlasSwitch, toggles: Toggle[] = []) {
  const box = document.createElement("div"); box.id = "count"; box.className = "ui";
  const view = document.createElement("span"), all = document.createElement("span");
  all.className = "ct-all";
  view.dataset.tip = tip; all.dataset.tip = tip;
  box.append(view, all);
  let pill: HTMLDivElement | null = null, note: HTMLDivElement | null = null;
  const buttons = new Map<Atlas, HTMLButtonElement>();
  // a position with a note not yet read asks first; then, or else, it goes there. then: after the switch, if it stays
  // in this page (Measured to Full)
  const request = (a: Atlas, then?: () => void) => {
    if (!sw || a === sw.at()) { then?.(); return; }
    const text = sw.notes[a];
    if (!text || seen().includes(a)) { sw.pick(a); sync(); then?.(); return; }
    note!.innerHTML = `<p></p><div class="ct-acts"><button class="go">Continue</button><button class="no">Cancel</button></div>`;
    note!.querySelector("p")!.textContent = text;
    note!.classList.remove("hidden");
    note!.querySelector<HTMLButtonElement>(".go")!.onclick = () => { note!.classList.add("hidden"); see(a); sw.pick(a); sync(); then?.(); };
    note!.querySelector<HTMLButtonElement>(".no")!.onclick = () => note!.classList.add("hidden");
    note!.querySelector<HTMLButtonElement>(".go")!.focus();
  };
  if (sw) {
    pill = document.createElement("div");
    pill.className = "ct-atlas"; pill.setAttribute("role", "radiogroup"); pill.setAttribute("aria-label", "Stars");
    for (const [a, name] of NAMES) {
      const b = document.createElement("button");
      b.textContent = name; b.dataset.tip = sw.tips[a]; b.setAttribute("role", "radio");
      b.onclick = () => request(a);
      buttons.set(a, b); pill.append(b);
    }
    note = document.createElement("div"); note.className = "ct-note hidden";
    box.append(pill, note);
  }
  if (toggles.length) {
    const col = document.createElement("div"); col.className = "ct-looks";
    for (const t of toggles) {
      const b = document.createElement("button");
      b.textContent = t.name; b.dataset.tip = t.tip; b.setAttribute("role", "switch");
      const show = () => { b.classList.toggle("on", t.on()); b.setAttribute("aria-checked", String(t.on())); };
      b.onclick = () => { t.set(!t.on()); show(); };
      show(); col.append(b);
    }
    box.append(col);
  }
  document.body.append(box);
  const put = (e: HTMLElement, t: string) => { if (e.textContent !== t) e.textContent = t; };
  function sync() {
    if (!sw) return;
    const at = sw.at();
    for (const [a, b] of buttons) { b.classList.toggle("on", a === at); b.setAttribute("aria-checked", String(a === at)); }
  }
  sync();
  return {
    show(inView: number, inAll: number) { put(view, `${said(inView)} stars in view`); put(all, `${said(inAll)} in all`); },
    /** The switch shows the atlas's position again. */
    sync,
    /** Go to a position as its button does, the note first if it has one not yet read. */
    request,
  };
}
