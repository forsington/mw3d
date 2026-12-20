// PROTOTYPE (issue #38, throwaway, branch prototype/design): three layouts of the atlas screen for the owner to pick from.
// ?design=A|B|C, or [ and ] to cycle; without the parameter the page is 1.0 as it is. Each take moves the real controls
// into new places, so everything still works. Always on screen: search, the five views, the certainty slider.
// Everything else sits behind one button. Narrow the window under 700 px to see the phone version of each take.
//   A Dock      one glass bar at the bottom centre: menu, search, views, certainty; the menu opens above it
//   B Top bar   a thin bar across the top: search, views by name, menu; certainty wide at the bottom; one right-hand sheet
//   C Corners   no bars: search top left, views down the right edge, certainty bottom left, a ⋯ button bottom right
//   A2 Dock, reworked (owner picked A, 2026-12-20): the dock holds only what is used often, search and the views; the
//      menu groups by what you want: Show (one list of layers, the rare ones behind More), Stars (certainty, colour),
//      Camera (speed, exposure, folded), then About, Controls, Credits
// ?ctl shows the controls card at the start (the real one comes with issue #46). ?debug keeps the frame-rate readout.

const TAKES = [
  { key: "A", name: "Dock" },
  { key: "B", name: "Top bar" },
  { key: "C", name: "Corners" },
  { key: "A2", name: "Dock, reworked" },
] as const;
type Key = (typeof TAKES)[number]["key"];
const params = new URLSearchParams(location.search);
const asked = params.get("design")?.toUpperCase();
const take = TAKES.find((t) => t.key === asked)?.key as Key | undefined;

const SHORT: Record<string, string> = { sun: "Sun", flight: "Flight", out: "Pull out", top: "Top", side: "Side" };

const CSS = `
/* ---------- all takes ---------- */
body.dz #perf { display: none; }
body.dz.debug #perf { display: block; }
body.dz #infobtn { display: none; }
body.dz #certainty button { display: none; }          /* the colour toggle lives in the menu */
body.dz #certainty .lab { display: none; }
body.dz #views .vshort { display: none; }
body.dz .dzbox { position: fixed; z-index: 3; }
body.dz .dzbox > .ui, body.dz #dzmenu .ui { position: static !important; transform: none !important; inset: auto !important; }
body.dz #dzmenu { display: none; z-index: 6; background: rgba(12,14,20,0.94); border: 1px solid rgba(255,255,255,0.1);
  border-radius: 12px; padding: 6px 0; max-height: 70vh; overflow-y: auto; text-shadow: none; }
body.dz #dzmenu.open { display: block; }
body.dz #dzmenu section { padding: 8px 16px 10px; }
body.dz #dzmenu section + section { border-top: 1px solid rgba(255,255,255,0.07); }
body.dz #dzmenu h4 { margin: 0 0 6px; font-size: 12px; font-weight: 500; color: #8b94a3; }
body.dz #dzmenu #markers, body.dz #dzmenu #structures { display: grid; grid-template-columns: 1fr 1fr; gap: 3px 14px; }
body.dz #dzmenu #markers > div, body.dz #dzmenu #structures > div { display: none !important; }  /* the old all-on/off rows */
body.dz #dzmenu #speed, body.dz #dzmenu #exposure { display: flex; gap: 8px; align-items: center; background: none; padding: 0; }
body.dz #dzmenu #speed input, body.dz #dzmenu #exposure input { width: auto; flex: 1; }
body.dz #dzmenu #speed > span:first-child, body.dz #dzmenu #exposure > span:first-child { display: none; }
body.dz #dzmenu .row { display: flex; gap: 8px; flex-wrap: wrap; }
body.dz #dzmenu a { color: inherit; }
body.dz #dzctl { display: none; z-index: 7; background: rgba(12,14,20,0.95); border: 1px solid rgba(255,255,255,0.12);
  border-radius: 12px; padding: 14px 18px; text-shadow: none; width: 300px; }
body.dz #dzctl.open { display: block; }
body.dz #dzctl dl { display: grid; grid-template-columns: auto 1fr; gap: 5px 14px; margin: 0; }
body.dz #dzctl dt { color: #e6e9ef; white-space: nowrap; }
body.dz #dzctl dd { margin: 0; color: #9aa3b3; }
body.dz #dzctl .x { position: absolute; right: 8px; top: 6px; border: none; background: none; font-size: 18px; }
body.dz .dzbtn { font: inherit; color: inherit; background: none; border: none; padding: 6px 10px; border-radius: 8px; cursor: pointer; }
body.dz .dzbtn:hover, body.dz .dzbtn.on { background: rgba(255,255,255,0.08); }
body.dz #certainty input { width: 160px; }
body.dz #certainty .count { font-size: 12px; white-space: nowrap; }
body.dz #where { font-size: 12px; color: #8b94a3; background: none !important; padding: 0 !important; }

/* switcher: not part of any design */
#dzsw { position: fixed; z-index: 20; left: 50%; bottom: 6px; transform: translateX(-50%); display: flex; align-items: center; gap: 2px;
  background: #f4f4f4; color: #111; border-radius: 999px; padding: 2px 6px; font-size: 12px; box-shadow: 0 2px 10px rgba(0,0,0,0.5); text-shadow: none; }
#dzsw button { background: none; border: none; color: #111; font-size: 15px; padding: 0 8px; cursor: pointer; }

/* ---------- A: Dock ---------- */
body.dzA #where { left: 16px; top: 14px; }
body.dzA #dzdock { left: 50%; bottom: 40px; transform: translateX(-50%); display: flex; align-items: center; gap: 4px;
  background: rgba(14,16,22,0.72); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); border: 1px solid rgba(255,255,255,0.09);
  border-radius: 14px; padding: 5px; text-shadow: none; white-space: nowrap; }
body.dzA #dzdock .sep { width: 1px; align-self: stretch; margin: 6px 4px; background: rgba(255,255,255,0.1); }
body.dzA #search { width: 210px; }
body.dzA #search input { background: rgba(255,255,255,0.05); border-color: transparent; }
body.dzA #search .list { position: absolute; bottom: 100%; margin-bottom: 8px; width: 210px; }
body.dzA #views { gap: 0; }
body.dzA #views button { background: none; border: none; padding: 6px 9px; border-radius: 8px; }
body.dzA #views button:hover { background: rgba(255,255,255,0.08); }
body.dzA #views .vname { display: none; }
body.dzA #views .vnum { display: none; }
body.dzA #views .vshort { display: inline; }
body.dzA #certainty { padding: 0 8px; background: none !important; }
body.dzA #certainty input { width: 120px; }
body.dzA #dzmenu { position: fixed; left: 50%; bottom: 96px; transform: translateX(-50%); width: 420px; }
body.dzA #dzctl { position: fixed; left: 50%; bottom: 96px; transform: translateX(-50%); }
@media (max-width: 700px) {
  body.dzA #dzdock { left: 8px; right: 8px; bottom: 36px; transform: none; flex-wrap: wrap; justify-content: space-between; }
  body.dzA #dzdock .sep { display: none; }
  body.dzA #search { order: 1; flex: 1; width: auto; }
  body.dzA #dzmenubtn { order: 2; }
  body.dzA #views { order: 3; width: 100%; justify-content: space-between; }
  body.dzA #certainty { order: 4; width: 100%; padding: 2px 6px 4px; box-sizing: border-box; }
  body.dzA #certainty input { flex: 1; width: auto; }
  body.dzA #search .list { width: 100%; }
  body.dzA #dzmenu, body.dzA #dzctl { left: 0; right: 0; bottom: 0; transform: none; width: auto; border-radius: 14px 14px 0 0; max-height: 75vh; }
}

/* ---------- A2: Dock, reworked (on top of A) ---------- */
body.dzA2 #dzmenu { left: auto; right: 50%; transform: translateX(50%); width: 340px; }
body.dzA2 #dzmenu .dzshow { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 14px; }
body.dzA2 #dzmenu .dzshow label { display: flex; align-items: center; gap: 6px; }
body.dzA2 #dzmenu details summary { cursor: pointer; color: #8b94a3; font-size: 12px; margin-top: 8px; list-style: none; }
body.dzA2 #dzmenu details summary::before { content: "▸ "; }
body.dzA2 #dzmenu details[open] summary::before { content: "▾ "; }
body.dzA2 #dzmenu details[open] .dzshow { margin-top: 6px; }
body.dzA2 #dzmenu .dzcam summary { margin-top: 0; font-size: 13px; color: #c7cdd8; }
body.dzA2 #dzmenu .dzcam #speed, body.dzA2 #dzmenu .dzcam #exposure { margin-top: 8px; }
body.dzA2 #dzmenu .dzcam #speed > span:first-child, body.dzA2 #dzmenu .dzcam #exposure > span:first-child { display: inline; min-width: 64px; color: #8b94a3; }
body.dzA2 #dzmenu #certainty { display: flex; flex-wrap: wrap; gap: 4px 10px; }
body.dzA2 #dzmenu #certainty input { flex: 1; width: auto; }
body.dzA2 #dzmenu section > .dzbtn { margin-top: 6px; padding-left: 0; }
@media (max-width: 700px) {
  body.dzA2 #views { order: 1; width: 100%; }
  body.dzA2 #search { order: 2; }
  body.dzA2 #dzmenubtn { order: 3; }
  body.dzA2 #dzmenu { left: 0; right: 0; transform: none; width: auto; }
}

/* ---------- B: Top bar ---------- */
body.dzB #dzbar { left: 0; right: 0; top: 0; height: 48px; display: flex; align-items: center; gap: 12px; padding: 0 12px;
  background: linear-gradient(rgba(6,7,10,0.85), rgba(6,7,10,0)); text-shadow: none; }
body.dzB #search { width: 260px; }
body.dzB #views { flex: 1; justify-content: center; gap: 2px; }
body.dzB #views button { background: none; border: none; padding: 6px 10px; border-radius: 8px; color: #aab2c0; }
body.dzB #views button:hover { color: #fff; }
body.dzB #views .vnum { display: none; }
body.dzB #views .vname { display: inline !important; }
body.dzB #dzbottom { left: 50%; bottom: 40px; transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; gap: 2px; }
body.dzB #certainty { background: none !important; }
body.dzB #certainty input { width: 380px; }
body.dzB #where { left: 16px; bottom: 44px; top: auto; }
body.dzB #dzmenu { position: fixed; right: 0; top: 48px; bottom: 0; width: 340px; max-height: none; border-radius: 0; border-width: 1px 0 0 1px; }
body.dzB #sinfo { top: 56px; }
body.dzB #dzctl { position: fixed; right: 12px; top: 56px; }
@media (max-width: 700px) {
  body.dzB #views { position: fixed !important; inset: auto 0 30px 0 !important; justify-content: space-around; background: rgba(6,7,10,0.8); padding: 4px 0; }
  body.dzB #views .vname { display: none !important; }
  body.dzB #views .vshort { display: inline; }
  body.dzB #search { flex: 1; width: auto; }
  body.dzB #dzbottom { left: 12px; right: 12px; bottom: 76px; transform: none; }
  body.dzB #certainty { width: 100%; }
  body.dzB #certainty input { flex: 1; width: auto; }
  body.dzB #dzmenu { width: auto; left: 0; }
  body.dzB #where { bottom: auto; top: 52px; }
}

/* ---------- C: Corners ---------- */
body.dzC #dztl { left: 14px; top: 12px; display: flex; flex-direction: column; gap: 6px; }
body.dzC #search { width: 220px; }
body.dzC #search input { background: rgba(12,14,20,0.35); border-color: transparent; }
body.dzC #dztl #where { background: none !important; }
body.dzC #where { padding-left: 2px !important; }
body.dzC #views { position: fixed !important; right: 14px; top: 50%; transform: translateY(-50%) !important; flex-direction: column; align-items: flex-end; gap: 2px; }
body.dzC #views button { background: none; border: none; padding: 4px 8px; color: #8b94a3; text-align: right; }
body.dzC #views button:hover { color: #fff; }
body.dzC #views .vnum { display: none; }
body.dzC #views .vname { display: inline !important; }
body.dzC #certainty { position: fixed !important; left: 14px; bottom: 40px; background: none !important; }
body.dzC #dzmore { right: 14px; bottom: 40px; }
body.dzC #dzmore .dzbtn { font-size: 20px; line-height: 1; padding: 6px 12px; background: rgba(12,14,20,0.5); }
body.dzC #dzmenu { position: fixed; right: 14px; bottom: 86px; width: 360px; }
body.dzC #dzctl { position: fixed; right: 14px; bottom: 86px; }
@media (max-width: 700px) {
  body.dzC #dztl { right: 14px; }
  body.dzC #search { width: auto; }
  body.dzC #views { top: auto; bottom: 30px; left: 0; right: 0; transform: none !important; flex-direction: row; justify-content: space-around; }
  body.dzC #views .vname { display: none !important; }
  body.dzC #views .vshort { display: inline; }
  body.dzC #certainty { right: 70px; bottom: 70px; }
  body.dzC #certainty input { flex: 1; width: auto; }
  body.dzC #dzmore { bottom: 66px; }
  body.dzC #dzmenu, body.dzC #dzctl { left: 0; right: 0; bottom: 0; width: auto; border-radius: 14px 14px 0 0; max-height: 75vh; }
}
`;

const $ = (id: string) => document.getElementById(id)!;
const el = (tag: string, attrs: Record<string, string> = {}, html = "") => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.innerHTML = html;
  return e;
};

function controlsCard() {
  const phone = matchMedia("(max-width: 700px)").matches;
  const rows = phone
    ? [["One finger", "Turn"], ["Pinch", "Move forward or back"], ["Two fingers", "Slide"], ["Tap", "Pick a star"], ["Double-tap", "Fly to it"]]
    : [["Drag", "Turn"], ["Wheel", "Move forward or back"], ["W A S D", "Move, Shift for faster"], ["Click", "Pick a star"], ["Double-click", "Fly to it"], ["1 to 5", "Views"], ["/", "Search"]];
  return `<button class="x" data-close>×</button><dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>`;
}

// A2's menu: the real marker and structure panels stay hidden in it; one list of checkboxes drives them
function buildA2Menu(menu: HTMLElement, sec: (t: string, ...k: (Node | string)[]) => HTMLElement, colour: HTMLElement, about: HTMLElement, ctlBtn: HTMLElement, credits: HTMLElement) {
  const hidden = el("div", { style: "display:none" });
  hidden.append($("markers"), $("structures"));
  const MAIN: [string, string][] = [["s", "Constellations"], ["m", "Star names"], ["m", "Distance rings"], ["s", "Spiral arms and bar"], ["s", "Local Bubble"], ["m", "Galactic centre"], ["m", "Sun"]];
  const MORE: [string, string][] = [["s", "Globular clusters"], ["s", "Open clusters"], ["s", "Young associations"], ["s", "Star-forming clouds"], ["s", "Radcliffe Wave"], ["m", "Longitude lines"]];
  const real = (src: string, name: string) => [...$(src === "m" ? "markers" : "structures").querySelectorAll("label")].find((l) => l.textContent!.trim() === name)?.querySelector("input") as HTMLInputElement | undefined;
  const proxies: [HTMLInputElement, string, string][] = [];
  const list = (items: [string, string][]) => {
    const g = el("div", { class: "dzshow" });
    for (const [src, name] of items) {
      const l = el("label"), cb = el("input", { type: "checkbox" }) as HTMLInputElement;
      cb.onchange = () => { const r = real(src, name); if (r) r.click(); sync(); };
      l.append(cb, " " + name.replace(" and bar", "")); g.append(l); proxies.push([cb, src, name]);
    }
    return g;
  };
  const sync = () => { for (const [cb, src, name] of proxies) { const r = real(src, name); cb.checked = !!r?.checked; cb.disabled = !r; } };
  const more = el("details", { class: "dzmore" }, "<summary>More</summary>");
  more.append(list(MORE));
  const show = sec("Show", list(MAIN), more);
  const stars = sec("Stars", $("certainty"), colour);
  const cam = el("details", { class: "dzcam" }, "<summary>Camera</summary>");
  cam.append($("speed"), $("exposure"));
  const foot = sec("", el("div", { class: "row" }));
  foot.querySelector(".row")!.append(about, ctlBtn, credits);
  menu.append(show, stars, sec("", cam), foot, hidden);
  for (const id of ["markers", "structures"]) new MutationObserver(sync).observe($(id), { childList: true, subtree: true, attributes: true });
  sync();
}

function build(k: Key) {
  document.body.classList.add("dz", "dz" + k);
  if (k === "A2") document.body.classList.add("dzA");
  if (params.has("debug")) document.body.classList.add("debug");
  document.head.append(el("style", {}, CSS));

  // short view names, used where the full ones do not fit
  for (const b of document.querySelectorAll<HTMLButtonElement>("#views button[data-view]")) {
    const num = b.firstChild; // the digit
    if (num && num.nodeType === 3) { const s = el("span", { class: "vnum" }); s.textContent = num.textContent!; b.replaceChild(s, num); }
    b.append(el("span", { class: "vshort" }, SHORT[b.dataset.view!] ?? ""));
  }

  // the menu: every control that is not always on screen
  const menu = el("div", { id: "dzmenu" });
  document.body.append(menu); // attached first: the atlas finds its controls by id
  const sec = (title: string, ...kids: (Node | string)[]) => { const s = el("section", {}, title ? `<h4>${title}</h4>` : ""); s.append(...kids); return s; };
  const colour = el("button", { class: "dzbtn" }); colour.onclick = () => ($("certainty").querySelector("button") as HTMLButtonElement)?.click();
  const syncColour = () => { colour.textContent = ($("certainty").querySelector("button")?.textContent ?? "Colour").replace("Colour: ", "Colour: "); };
  new MutationObserver(syncColour).observe($("certainty"), { childList: true }); syncColour();
  const about = el("button", { class: "dzbtn" }, "About this atlas"); about.onclick = () => { menu.classList.remove("open"); $("infobtn").click(); };
  const ctlBtn = el("button", { class: "dzbtn" }, "Controls"); ctlBtn.onclick = () => { menu.classList.remove("open"); openCtl(); };
  const credits = el("a", { class: "dzbtn", href: "credits.html" }, "Credits");
  if (k === "A2") buildA2Menu(menu, sec, colour, about, ctlBtn, credits);
  else menu.append(
    sec("Markers", $("markers")),
    sec("Structures", $("structures")),
    sec("Speed", $("speed")),
    sec("Exposure", $("exposure")),
    sec("", el("div", { class: "row" })),
  );
  if (k !== "A2") menu.lastElementChild!.querySelector(".row")!.append(colour, about, ctlBtn, credits);
  // open the marker and structure lists once, so the menu shows the checkboxes
  for (const id of ["markers", "structures"]) {
    // the structure list is built only once its data has loaded, so open it whenever it first appears closed
    let opened = false;
    const open = () => { if (opened) return; const more = [...$(id).querySelectorAll("button")].find((b) => b.textContent === "▸"); if (more) { opened = true; more.click(); } };
    open(); new MutationObserver(open).observe($(id), { childList: true });
  }

  const ctl = el("div", { id: "dzctl" });
  document.body.append(ctl);
  const openCtl = () => { ctl.innerHTML = controlsCard(); ctl.classList.add("open"); ctl.querySelector("[data-close]")!.addEventListener("click", () => ctl.classList.remove("open")); };
  const menuBtn = el("button", { class: "dzbtn", id: "dzmenubtn", title: "Layers, speed, exposure, colour, about" }, k === "C" ? "⋯" : "Menu");
  menuBtn.onclick = (e) => { e.stopPropagation(); ctl.classList.remove("open"); menu.classList.toggle("open"); menuBtn.classList.toggle("on", menu.classList.contains("open")); };
  addEventListener("keydown", (e) => { if (e.key === "Escape") { menu.classList.remove("open"); menuBtn.classList.remove("on"); ctl.classList.remove("open"); } });
  document.addEventListener("pointerdown", (e) => {
    if (!menu.contains(e.target as Node) && e.target !== menuBtn) { menu.classList.remove("open"); menuBtn.classList.remove("on"); }
  });

  if (k === "A2") {
    const dock = el("div", { id: "dzdock", class: "dzbox" });
    dock.append($("search"), el("span", { class: "sep" }), $("views"), el("span", { class: "sep" }), menuBtn);
    document.body.append(dock);
  } else if (k === "A") {
    const dock = el("div", { id: "dzdock", class: "dzbox" });
    dock.append(menuBtn, el("span", { class: "sep" }), $("search"), el("span", { class: "sep" }), $("views"), el("span", { class: "sep" }), $("certainty"));
    document.body.append(dock);
  } else if (k === "B") {
    const bar = el("div", { id: "dzbar", class: "dzbox" });
    bar.append($("search"), $("views"), menuBtn);
    const bottom = el("div", { id: "dzbottom", class: "dzbox" });
    bottom.append($("certainty"));
    document.body.append(bar, bottom);
  } else {
    const tl = el("div", { id: "dztl", class: "dzbox" });
    tl.append($("search"), $("where"));
    const more = el("div", { id: "dzmore", class: "dzbox" });
    more.append(menuBtn);
    document.body.append(tl, more);
  }
  if (params.has("ctl")) openCtl();
}

function switcher(k: Key | undefined) {
  const i = Math.max(0, TAKES.findIndex((t) => t.key === k));
  const go = (d: number) => {
    const p = new URLSearchParams(location.search);
    p.set("design", TAKES[(i + d + TAKES.length) % TAKES.length].key);
    if (!p.has("enter")) p.set("enter", "");
    location.search = p.toString().replace("enter=&", "enter&").replace(/enter=$/, "enter");
  };
  const sw = el("div", { id: "dzsw" });
  const prev = el("button", { title: "Previous design ([)" }, "‹"), next = el("button", { title: "Next design (])" }, "›");
  prev.onclick = () => go(-1); next.onclick = () => go(1);
  const t = TAKES.find((x) => x.key === k);
  sw.append(prev, el("span", {}, t ? `Design ${t.key}, ${t.name}` : "1.0 as it is"), next);
  document.body.append(sw);
  addEventListener("keydown", (e) => {
    const a = document.activeElement;
    if (a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA")) return;
    if (e.key === "[") go(-1); else if (e.key === "]") go(1);
  });
}

// the atlas builds its controls after Enter; wait for the marker list to exist, then rearrange once
if (import.meta.env.DEV && params.has("design")) {
  switcher(take);
  if (take) {
    const wait = () => ($("markers").childElementCount && $("speed").childElementCount ? build(take) : requestAnimationFrame(wait));
    wait();
  }
}
