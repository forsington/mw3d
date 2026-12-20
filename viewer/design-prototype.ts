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
//   S1-S3 A2 in three space themes, each with icons on the views and Places in the dock:
//      S1 Star chart: an old printed atlas, serif, cream and brass on navy, graduated sliders
//      S2 Red light: the red torch of an observatory: red on black, corner marks, the overlay drawn in red too
//      S3 Deep field, sci-fi (owner picked S3, 2026-12-20): no box; the controls float on a fade; black and white,
//         colour only on what is drawn in space; a sci-fi face, ?font=oxanium|exo2|saira (OFL, in public/fonts);
//         rounded panels; the star filter spelled out in words
// ?ctl shows the controls card at the start (the real one comes with issue #46). ?debug keeps the frame-rate readout.

const TAKES = [
  { key: "A", name: "Dock" },
  { key: "B", name: "Top bar" },
  { key: "C", name: "Corners" },
  { key: "A2", name: "Dock, reworked" },
  { key: "S1", name: "Star chart" },
  { key: "S2", name: "Red light" },
  { key: "S3", name: "Deep field, sci-fi" },
] as const;
type Key = (typeof TAKES)[number]["key"];
import oxaniumUrl from "./fonts/oxanium.woff2?url"; // PROTOTYPE fonts, all OFL
import exo2Url from "./fonts/exo2.woff2?url";
import sairaUrl from "./fonts/saira.woff2?url";
const params = new URLSearchParams(location.search);
const asked = params.get("design")?.toUpperCase();
const take = TAKES.find((t) => t.key === asked)?.key as Key | undefined;

const SHORT: Record<string, string> = { sun: "Sky", flight: "Neighbourhood", out: "Galaxy", top: "Top", side: "Side" };
const TINY: Record<string, string> = { sun: "Sky", flight: "Nearby", out: "Galaxy", top: "Top", side: "Side" };
const svg = (body: string) => `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round">${body}</svg>`;
const ICON: Record<string, string> = {
  sun: svg('<circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/>'),
  flight: svg('<circle cx="12" cy="12" r="8" stroke-dasharray="2 2.4"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="7.5" cy="9" r=".8" fill="currentColor"/><circle cx="15.5" cy="15.5" r=".8" fill="currentColor"/>'),
  out: svg('<ellipse cx="12" cy="12" rx="9" ry="4.2" transform="rotate(-20 12 12)"/><circle cx="12" cy="12" r="2" fill="currentColor"/>'),
  top: svg('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5" stroke-dasharray="1.5 2"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/>'),
  side: svg('<ellipse cx="12" cy="12" rx="10" ry="1.6"/><ellipse cx="12" cy="12" rx="3.2" ry="2.6" fill="currentColor" stroke="none"/>'),
  places: svg('<path d="M12 21s-6.5-5.8-6.5-10.5a6.5 6.5 0 0 1 13 0C18.5 15.2 12 21 12 21z"/><circle cx="12" cy="10.5" r="2.2"/>'),
  menu: svg('<path d="M4 7h16M4 12h16M4 17h16"/>'),
};
// a mock of the places list (the real one is issue #45): the stars fly through the search, the rest are not wired yet
const PLACES: [string, string, boolean][] = [
  ["Sirius", "The brightest star in our sky, 8.6 light-years away", true],
  ["Proxima Centauri", "The nearest star to the Sun, 4.2 light-years", true],
  ["Betelgeuse", "The red supergiant at Orion's shoulder", true],
  ["Polaris", "The North Star", true],
  ["Pleiades", "The Seven Sisters, a young cluster 440 light-years away", false],
  ["Omega Centauri", "The biggest globular cluster, 17,000 light-years away", false],
  ["Galactic centre", "Where the galaxy turns round, 26,000 light-years away", false],
];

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
body.dzA2 #dzmenu { left: auto; right: 50%; transform: translateX(50%); width: 380px; }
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

/* ---------- S: space themes (on top of A2) ---------- */
body.dzS { --ink: #dfe6f2; --dim: #8a94a6; --acc: #ffffff; --bg: #070910; --line: rgba(255,255,255,0.1); }
body.dzS #dzdock, body.dzS #dzmenu, body.dzS #dzplaces, body.dzS #dzctl, body.dzS #search .list {
  background: var(--bg); border: 1px solid var(--line); color: var(--ink); backdrop-filter: none !important; -webkit-backdrop-filter: none !important; }
body.dzS #dzdock { padding: 4px 6px; gap: 2px; }
body.dzS #dzdock .sep { background: var(--line); }
body.dzS .ico { width: 20px; height: 20px; display: block; }
body.dzS #views button, body.dzS .dzico { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 5px 9px 4px;
  font-size: 11.5px; color: var(--dim); background: none; border: none; border-radius: 6px; }
body.dzS #views button:hover, body.dzS .dzico:hover { color: var(--ink); background: none; }
body.dzS #views button.on, body.dzS .dzico.on { color: var(--acc); background: none; }
body.dzS #views .vtiny { display: none; }
body.dzS #views #infobtn { display: none; }
body.dzS #search .sico { opacity: 0.8; }
body.dzS #search input { background: none !important; }
body.dzS #search { position: relative; width: 200px; }
body.dzS #search .sico { position: absolute; left: 8px; top: 50%; transform: translateY(-50%); color: var(--dim); pointer-events: none; }
body.dzS #search .sico .ico { width: 16px; height: 16px; }
body.dzS #search input { padding-left: 30px; background: none; border: none; color: var(--ink); font: inherit; width: 100%; box-sizing: border-box; height: 38px; }
body.dzS #search input::placeholder { color: var(--dim); }
body.dzS #dzmenu h4, body.dzS #dzmenu details summary { color: var(--dim); }
body.dzS #dzmenu section + section { border-top-color: var(--line); }
body.dzS input[type=checkbox], body.dzS input[type=range] { accent-color: var(--acc); }
body.dzS #where { color: var(--dim); font-size: 13px; }
#dzplaces { display: none; position: fixed; z-index: 6; left: 50%; bottom: 100px; transform: translateX(-50%); width: 360px;
  border-radius: 12px; padding: 6px; max-height: 60vh; overflow-y: auto; text-shadow: none; }
#dzplaces.open { display: block; }
.dzplace { display: block; width: 100%; text-align: left; font: inherit; color: inherit; background: none; border: none; border-radius: 6px; padding: 7px 10px; cursor: pointer; }
.dzplace b { display: block; font-weight: 500; }
.dzplace span { display: block; font-size: 12px; color: var(--dim); margin-top: 1px; }
.dzplace:hover { background: rgba(255,255,255,0.06); }
.dzplace.off { opacity: 0.55; cursor: default; }
@media (max-width: 700px) {
  body.dzS #dzdock { left: 0; right: 0; bottom: 30px; border-radius: 0; border-left: none; border-right: none; padding: 4px 4px 6px; }
  body.dzS #search { order: 1; width: 100%; flex: none; border-bottom: 1px solid var(--line); margin-bottom: 2px; }
  body.dzS #dzdock { flex-wrap: wrap; }
  body.dzS #views { order: 2; flex: 1 1 0; min-width: 0; width: auto; justify-content: space-around; }
  body.dzS #dzplacesbtn { order: 3; } body.dzS #dzmenubtn { order: 4; }
  body.dzS #views button, body.dzS .dzico { padding: 4px 4px 2px; font-size: 10.5px; }
  body.dzS #views .vlab { display: none; } body.dzS #views .vtiny { display: inline; }
  #dzplaces, body.dzS #dzmenu { left: 8px; right: 8px; bottom: 128px; transform: none; width: auto; border-radius: 12px; max-height: calc(100vh - 200px); }
}

/* S1 Star chart: a printed atlas: serif, cream and brass on navy, a double rule, graduated sliders */
body.dzS1 { --ink: #ebe2cb; --dim: #a69d86; --acc: #d4ad62; --bg: #0b1122; --line: rgba(212,173,98,0.34); }
body.dzS1 #dzdock, body.dzS1 #dzmenu, body.dzS1 #dzplaces, body.dzS1 #dzctl, body.dzS1 #search .list, body.dzS1 #where, body.dzS1 #tag {
  font-family: "Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif; }
body.dzS1 #dzdock, body.dzS1 #dzmenu, body.dzS1 #dzplaces { border-radius: 2px; outline: 1px solid rgba(212,173,98,0.16); outline-offset: 3px; }
body.dzS1 #views button, body.dzS1 .dzico { font-size: 12.5px; }
body.dzS1 #views button.on .vlab, body.dzS1 #views button.on .vtiny { border-bottom: 1px solid var(--acc); }
body.dzS1 #where { font-style: italic; font-size: 15px; color: var(--ink); }
body.dzS1 #dzmenu h4 { font-style: italic; font-size: 14px; color: var(--acc); font-weight: 400; }
body.dzS1 #search input::placeholder { font-style: italic; }
body.dzS1 #overlay text { font-family: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif; }
body.dzS1 input[type=range] { -webkit-appearance: none; appearance: none; height: 16px; background: none; }
body.dzS1 input[type=range]::-webkit-slider-runnable-track { height: 12px;
  background: linear-gradient(var(--acc), var(--acc)) center / 100% 1px no-repeat,
    repeating-linear-gradient(90deg, var(--line) 0 1px, transparent 1px 10%) bottom / 100% 6px no-repeat; }
body.dzS1 input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 3px; height: 14px; margin-top: -1px; background: var(--acc); border: none; }

/* S2 Red light: an observatory's red torch: red on black, corner marks, the overlay in red too */
body.dzS2 { --ink: #ff6a57; --dim: #a4453a; --acc: #ff8a78; --bg: #0c0405; --line: rgba(255,106,87,0.22); }
body.dzS2 #dzdock, body.dzS2 #dzmenu, body.dzS2 #dzplaces, body.dzS2 #dzctl { border-radius: 3px; font-variant-numeric: tabular-nums; }
body.dzS2 #dzdock::before { content: ""; position: absolute; inset: -6px; pointer-events: none;
  background:
    linear-gradient(var(--ink), var(--ink)) top left / 12px 1px no-repeat, linear-gradient(var(--ink), var(--ink)) top left / 1px 12px no-repeat,
    linear-gradient(var(--ink), var(--ink)) top right / 12px 1px no-repeat, linear-gradient(var(--ink), var(--ink)) top right / 1px 12px no-repeat,
    linear-gradient(var(--ink), var(--ink)) bottom left / 12px 1px no-repeat, linear-gradient(var(--ink), var(--ink)) bottom left / 1px 12px no-repeat,
    linear-gradient(var(--ink), var(--ink)) bottom right / 12px 1px no-repeat, linear-gradient(var(--ink), var(--ink)) bottom right / 1px 12px no-repeat; }
body.dzS2 #views button.on { color: var(--acc); }
body.dzS2 #views button.on .ico { filter: drop-shadow(0 0 4px rgba(255,90,70,0.7)); }
body.dzS2 #overlay { filter: grayscale(1) sepia(1) saturate(7) hue-rotate(-42deg) brightness(0.85); }
body.dzS2 #where, body.dzS2 #tag { color: var(--ink); }
body.dzS2 #tag { background: var(--bg) !important; border-color: var(--line) !important; backdrop-filter: none !important; }
body.dzS2 #dzmenu h4 { color: var(--ink); font-weight: 600; }
body.dzS2 input[type=range] { -webkit-appearance: none; appearance: none; height: 14px; background: none; }
body.dzS2 input[type=range]::-webkit-slider-runnable-track { height: 1px; background: var(--dim); }
body.dzS2 input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 11px; height: 11px; margin-top: -5px; border-radius: 50%; background: var(--bg); border: 1.5px solid var(--ink); }

/* S3 Deep field, sci-fi: black and white; colour only on what is drawn in space (each layer's own colour);
   a sci-fi face (?font=oxanium|exo2|saira); rounded panels */
@font-face { font-family: "Oxanium"; src: url("${oxaniumUrl}") format("woff2"); font-weight: 200 800; }
@font-face { font-family: "Exo 2"; src: url("${exo2Url}") format("woff2"); font-weight: 100 900; }
@font-face { font-family: "Saira"; src: url("${sairaUrl}") format("woff2"); font-weight: 100 900; }
body.dzS3 { --ink: #f2f2f2; --dim: #8c8c8c; --acc: #ffffff; --bg: rgba(6,6,6,0.96); --line: rgba(255,255,255,0.12); --ff: "Oxanium", sans-serif; }
body.dzS3.f-exo2 { --ff: "Exo 2", sans-serif; }
body.dzS3.f-saira { --ff: "Saira", sans-serif; }
body.dzS3 #dzdock, body.dzS3 #dzmenu, body.dzS3 #dzplaces, body.dzS3 #dzctl, body.dzS3 #search .list, body.dzS3 #where, body.dzS3 #tag, body.dzS3 #dzsw,
body.dzS3 #search input { font-family: var(--ff); }
#dzfade { position: fixed; left: 0; right: 0; bottom: 0; height: 190px; z-index: 2; pointer-events: none;
  background: linear-gradient(rgba(0,0,0,0), rgba(0,0,0,0.78) 55%, rgba(0,0,0,0.95)); }
body.dzS3 #dzdock { background: none; border: none; bottom: 38px; }
body.dzS3 #dzdock .sep { background: var(--line); margin: 8px 6px; }
body.dzS3 #views button, body.dzS3 .dzico { position: relative; padding: 7px 13px 4px; font-size: 12px; }
body.dzS3 #views button.on, body.dzS3 .dzico.on { color: var(--acc); }
body.dzS3 #views button.on .ico, body.dzS3 .dzico.on .ico { filter: drop-shadow(0 0 5px rgba(255,255,255,0.7)); }
body.dzS3 #views button.on::before { content: ""; position: absolute; left: 32%; right: 32%; top: -3px; height: 2px; border-radius: 1px; background: var(--acc); box-shadow: 0 0 8px rgba(255,255,255,0.8); }
body.dzS3 #search input { border: 1px solid rgba(255,255,255,0.22); border-radius: 10px; height: 34px; font-size: 14px; }
body.dzS3 #search input:focus { outline: none; border-color: rgba(255,255,255,0.6); }
body.dzS3 #where { left: 22px; top: 18px; font-size: 14px; color: var(--ink); }
body.dzS3 #dzmenu, body.dzS3 #dzplaces, body.dzS3 #dzctl, body.dzS3 #tag, body.dzS3 #search .list {
  border: 1px solid var(--line) !important; border-radius: 14px !important; background: var(--bg) !important; backdrop-filter: none !important; box-shadow: none !important; }
body.dzS3 #dzmenu h4 { color: var(--dim); font-weight: 500; font-size: 12px; }
body.dzS3 .dzplace { border-radius: 8px; }
body.dzS3 .dzplace:hover { background: rgba(255,255,255,0.06); }
body.dzS3 input[type=checkbox] { accent-color: #fff; }
body.dzS3 input[type=range] { -webkit-appearance: none; appearance: none; height: 16px; background: none; }
body.dzS3 input[type=range]::-webkit-slider-runnable-track { height: 2px; border-radius: 1px; background: rgba(255,255,255,0.3); }
body.dzS3 input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: 12px; height: 12px; margin-top: -5px; border-radius: 50%; background: #fff; border: none; box-shadow: 0 0 6px rgba(255,255,255,0.6); }
/* the layers in the Show list carry the colour they are drawn in */
body.dzS .dzshow label .dot { width: 9px; height: 9px; border-radius: 50%; flex: none; margin-left: -2px; filter: saturate(2.4) brightness(1.15); }
/* the star filter, in words: what it keeps, how many, the slider, its two ends */
body.dzS #dzmenu #certainty { display: grid !important; grid-template-columns: 1fr auto; gap: 2px 10px; align-items: baseline; }
body.dzS #dzmenu #certainty .lab { display: block; grid-row: 1; grid-column: 1; color: var(--ink); font-size: 13px; }
body.dzS #dzmenu #certainty .count { grid-row: 1; grid-column: 2; color: var(--dim); font-size: 12px; }
body.dzS #dzmenu #certainty input { grid-row: 2; grid-column: 1 / 3; width: 100%; }
body.dzS #dzmenu #certainty::before, body.dzS #dzmenu #certainty::after { grid-row: 3; font-size: 11px; color: var(--dim); }
body.dzS #dzmenu #certainty::before { content: "Surest distances"; grid-column: 1; }
body.dzS #dzmenu #certainty::after { content: "Every star"; grid-column: 2; text-align: right; }
body.dzS #dzmenu .dzswitch { display: flex; align-items: center; gap: 10px; padding: 6px 0 0; margin-top: 4px; color: var(--ink); background: none; }
body.dzS #dzmenu .dzswitch:hover { background: none; }
.tg { width: 26px; height: 14px; border: 1px solid var(--dim); position: relative; flex: none; border-radius: 8px; }
.tg::after { content: ""; position: absolute; left: 2px; top: 2px; width: 8px; height: 8px; border-radius: 50%; background: var(--dim); }
.tg.on { border-color: var(--acc); } .tg.on::after { left: 14px; background: var(--acc); }
body.dzS #dzmenu #legend { margin-top: 8px; }
body.dzS #dzmenu #legend .bar { width: 100%; height: 4px; border-radius: 2px; }
body.dzS #dzmenu #legend > div[style] { width: 100% !important; }
@media (max-width: 700px) {
  body.dzS3 #dzdock { background: none; border: none; bottom: 30px; }
  body.dzS3 #search { border-bottom: none; }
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

// the colour each layer is drawn in (from structures.ts); markers are white
const LAYER_RGB: Record<string, string> = {
  "Constellations": "160,175,205", "Globular clusters": "232,184,106", "Open clusters": "143,184,255", "Young associations": "185,160,255",
  "Star-forming clouds": "214,140,140", "Radcliffe Wave": "111,199,184", "Local Bubble": "127,176,160", "Spiral arms and bar": "150,165,200",
};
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
      const dot = el("span", { class: "dot" }); dot.style.background = LAYER_RGB[name] ? `rgb(${LAYER_RGB[name]})` : "#fff";
      l.append(cb, dot, name.replace(" and bar", "")); g.append(l); proxies.push([cb, src, name]);
    }
    return g;
  };
  const sync = () => { for (const [cb, src, name] of proxies) { const r = real(src, name); cb.checked = !!r?.checked; cb.disabled = !r; } };
  const more = el("details", { class: "dzmore" }, "<summary>More</summary>");
  more.append(list(MORE));
  const show = sec("Show", list(MAIN), more);
  const stars = sec("Stars", $("certainty"), colour, $("legend"));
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
  const a2 = k === "A2" || k[0] === "S";
  if (a2) document.body.classList.add("dzA", "dzA2");
  if (k[0] === "S") document.body.classList.add("dzS");
  ($("search").querySelector("input") as HTMLInputElement).placeholder = "Search /";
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
  const syncColour = () => {
    const on = ($("certainty").querySelector("button")?.textContent ?? "").includes("certainty");
    colour.innerHTML = `<span class="tg${on ? " on" : ""}"></span>Colour stars by distance error`; colour.classList.add("dzswitch");
  };
  new MutationObserver(syncColour).observe($("certainty"), { childList: true }); syncColour();
  const about = el("button", { class: "dzbtn" }, "About this atlas"); about.onclick = () => { menu.classList.remove("open"); $("infobtn").click(); };
  const ctlBtn = el("button", { class: "dzbtn" }, "Controls"); ctlBtn.onclick = () => { menu.classList.remove("open"); openCtl(); };
  const credits = el("a", { class: "dzbtn", href: "credits.html" }, "Credits");
  if (a2) buildA2Menu(menu, sec, colour, about, ctlBtn, credits);
  else menu.append(
    sec("Markers", $("markers")),
    sec("Structures", $("structures")),
    sec("Speed", $("speed")),
    sec("Exposure", $("exposure")),
    sec("", el("div", { class: "row" })),
  );
  if (!a2) menu.lastElementChild!.querySelector(".row")!.append(colour, about, ctlBtn, credits);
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
    if (!menu.contains(e.target as Node) && !menuBtn.contains(e.target as Node)) { menu.classList.remove("open"); menuBtn.classList.remove("on"); }
  });

  if (a2) {
    const dock = el("div", { id: "dzdock", class: "dzbox" });
    const sp = k[0] === "S";
    const placesBtn = el("button", { class: "dzbtn dzico", id: "dzplacesbtn", title: "Places to look at" }, sp ? ICON.places + "<span>Places</span>" : "Places");
    if (sp) {
      menuBtn.innerHTML = ICON.menu + "<span>Menu</span>"; menuBtn.classList.add("dzico");
      for (const b of document.querySelectorAll<HTMLButtonElement>("#views button[data-view]")) {
        const v = b.dataset.view!;
        b.innerHTML = `${ICON[v]}<span class="vlab">${SHORT[v]}</span><span class="vtiny">${TINY[v]}</span>`;
        b.title = `${SHORT[v]} (${["sun", "flight", "out", "top", "side"].indexOf(v) + 1})`;
      }
      const ic = el("span", { class: "sico" }, svg('<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>'));
      $("search").prepend(ic);
      if (k === "S3") { document.body.append(el("div", { id: "dzfade" })); document.body.classList.add("f-" + (params.get("font") ?? "oxanium")); }
    }
    // which view is showing: the last one picked, the sky at the start
    const vb = [...document.querySelectorAll<HTMLButtonElement>("#views button[data-view]")];
    const mark = (v: string) => vb.forEach((b) => b.classList.toggle("on", b.dataset.view === v));
    vb.forEach((b) => b.addEventListener("click", () => mark(b.dataset.view!)));
    addEventListener("keydown", (e) => { const a = document.activeElement; if (a?.tagName !== "INPUT" && e.key.length === 1 && "12345".includes(e.key)) mark(["sun", "flight", "out", "top", "side"][+e.key - 1]); });
    mark("sun");
    const places = el("div", { id: "dzplaces" });
    for (const [name, line, live] of PLACES) {
      const b = el("button", { class: "dzplace" + (live ? "" : " off"), title: live ? "" : "Mock: not wired yet (issue #45)" }, `<b>${name}</b><span>${line}</span>`);
      if (live) b.onclick = () => {
        places.classList.remove("open"); placesBtn.classList.remove("on");
        const inp = $("search").querySelector("input") as HTMLInputElement;
        inp.value = name; inp.dispatchEvent(new Event("input"));
        let n = 0; const t = setInterval(() => {
          const list = $("search").querySelector(".list")!;
          if (list.childElementCount || ++n > 30) { clearInterval(t); inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); inp.blur(); }
        }, 100);
      };
      places.append(b);
    }
    document.body.append(places);
    const anchor = (panel: HTMLElement, btn: HTMLElement) => {
      if (matchMedia("(max-width: 700px)").matches) { panel.style.left = ""; panel.style.transform = ""; panel.style.right = ""; return; }
      const r = btn.getBoundingClientRect(), w = panel.offsetWidth || 360;
      const x = Math.max(12 + w / 2, Math.min(innerWidth - 12 - w / 2, r.left + r.width / 2));
      panel.style.left = x + "px"; panel.style.right = "auto"; panel.style.transform = "translateX(-50%)";
    };
    menuBtn.addEventListener("click", () => anchor(menu, menuBtn));
    placesBtn.onclick = (e) => { e.stopPropagation(); requestAnimationFrame(() => anchor(places, placesBtn)); menu.classList.remove("open"); menuBtn.classList.remove("on"); places.classList.toggle("open"); placesBtn.classList.toggle("on", places.classList.contains("open")); };
    document.addEventListener("pointerdown", (e) => { if (!places.contains(e.target as Node) && !placesBtn.contains(e.target as Node)) { places.classList.remove("open"); placesBtn.classList.remove("on"); } });
    menuBtn.addEventListener("click", () => { places.classList.remove("open"); placesBtn.classList.remove("on"); });
    addEventListener("keydown", (e) => { if (e.key === "Escape") { places.classList.remove("open"); placesBtn.classList.remove("on"); } });
    dock.append($("search"), el("span", { class: "sep" }), $("views"), el("span", { class: "sep" }), placesBtn, menuBtn);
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
