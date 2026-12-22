// PROTOTYPE (#99, the first sitting of 1.4; throwaway). The owner picks on sight:
//   the selector between verified and estimated stars: its wording, its place, whether the third step shows
//   how an estimated star looks different from a verified one
//   how deep the estimated layer goes
//   what becomes of the certainty slider
//   the card of an estimated star
// Every take is switched by a button in the takes panel (#takes), which sits apart from the interface it switches.
// The stars are a thinned sample, one in 53 (pipeline/build_sample.py). layers.bin (pipeline/build_layers.py) says of
// each which layer and depth it is in, the range its distance may lie in, and how far it is from its like; the last
// is what the stand-in for the full count goes by, see STAND_IN.

export const WORDS: [string, string, string][] = [
  ["Verified", "+ Estimated", "+ Simulated"],                                   // the plan's
  ["Measured", "+ Estimated", "+ Synthetic"],                                   // the glossary's terms
  ["Measured distances", "+ Estimated distances", "+ Simulated stars"],         // says what it is that is estimated
];
// what a star's card calls its placement, in the same three wordings
const CARD_WORDS: [string, string][] = [["Verified", "Estimated"], ["Measured", "Estimated"], ["Measured distance", "Estimated distance"]];
export const PLACES = ["dock", "menu", "sky"] as const;
export const LOOKS = ["same", "dim", "soft", "range"] as const;
export const DEPTHS = ["g17", "g19", "all"] as const;
export const SLIDERS = ["kept", "folded", "gone"] as const;
export const CARDS = ["words", "bar"] as const;
export const THINS = ["raw", "light", "copies"] as const;

// The stand-in for the full count. Every star of the sample stands for 53.
//   raw     the sample as it is: 53 times too few stars, the galaxy from afar 53 times too faint
//   light   every star carries the light of 53: right where stars merge into glow, 53 times too bright where they do not
//   copies  where one star alone would show on screen, 53 of it, each at its own brightness, scattered as far as the
//           star is from its like in the sample; where it would not, one carrying the light of 53; in between as many
//           copies as keep each under what the eye picks out. The default.
export const STAND_IN = { grain: 0.002, reach: 0.7 };   // display units a copy may carry; the scatter, in spacings

export const L = {
  step: 0 as 0 | 1,            // 0 Verified, 1 + Estimated
  depth: 2 as 0 | 1 | 2,       // G under 17, G under 19, everything
  look: 0 as 0 | 1 | 2 | 3,    // an estimated star: the same, dimmer, soft, drawn along its range
  place: "dock" as typeof PLACES[number],
  words: 0,
  third: true,                 // the third step shows before it exists
  slider: "kept" as typeof SLIDERS[number],
  card: "words" as typeof CARDS[number],
  thin: 2 as 0 | 1 | 2,
  fold: 50,                    // the folded selector's handle: 0 the surest, 50 Verified, 100 + Estimated
  open: true,                  // the takes panel
};

// ---------- the address: a take goes into it when it differs from the default, so a view can be sent or shot ----------
const DEFAULTS = { ...L };
export function readAddress() {
  const p = new URLSearchParams(location.search);
  const pick = <T extends string>(k: string, from: readonly T[]) => { const i = from.indexOf(p.get(k) as T); return i < 0 ? null : i; };
  if (p.get("step") === "1") L.step = 1;
  L.depth = (pick("depth", DEPTHS) ?? L.depth) as 0 | 1 | 2;
  L.look = (pick("look", LOOKS) ?? L.look) as 0 | 1 | 2 | 3;
  L.place = PLACES[pick("sel", PLACES) ?? 0];
  if (p.has("words")) L.words = Math.max(0, Math.min(WORDS.length - 1, Number(p.get("words")) - 1 || 0));
  if (p.get("third") === "0") L.third = false;
  L.slider = SLIDERS[pick("slider", SLIDERS) ?? 0];
  L.card = CARDS[pick("tag", CARDS) ?? 0];
  L.thin = (pick("thin", THINS) ?? L.thin) as 0 | 1 | 2;
  if (p.has("fold")) { L.fold = Math.max(0, Math.min(100, Number(p.get("fold")))); L.step = L.fold > 50 ? 1 : 0; }
  else if (L.step) L.fold = 100;
  L.open = p.has("takes") ? p.get("takes") !== "0" : !matchMedia("(max-width: 700px)").matches;
}
function writeAddress() {
  const p = new URLSearchParams(location.search);
  const set = (k: string, v: string | null) => { if (v === null) p.delete(k); else p.set(k, v); };
  set("step", L.step ? "1" : null);
  set("depth", L.depth === DEFAULTS.depth ? null : DEPTHS[L.depth]);
  set("look", L.look ? LOOKS[L.look] : null);
  set("sel", L.place === "dock" ? null : L.place);
  set("words", L.words ? String(L.words + 1) : null);
  set("third", L.third ? null : "0");
  set("slider", L.slider === "kept" ? null : L.slider);
  set("tag", L.card === "words" ? null : L.card);
  set("fold", L.slider === "folded" && L.fold !== 50 && L.fold !== 100 ? String(L.fold) : null);
  const q = p.toString().replace(/=(&|$)/g, "$1");
  history.replaceState(null, "", q ? "?" + q : location.pathname);
}

// ---------- which stars are drawn ----------
const qFromRel = (rel: number) => Math.max(0, Math.min(255, Math.round((Math.log10(rel) + 3) / 3.5 * 255)));
/** The folded selector's handle as a distance error: up to Verified the measured stars from 1 to 10 percent, past it
 *  the estimated ones from 5 percent to all of them. */
export function foldRel(): number | null {
  if (L.fold === 50 || L.fold >= 100) return null;
  return L.fold < 50 ? 0.01 * Math.pow(10, L.fold / 50) : 0.05 * Math.pow(20, (L.fold - 50) / 50);
}
/** The certainty bytes up to which a measured and an estimated star are drawn. sliderQ: the kept slider's. */
export function limits(sliderQ: number): { measured: number; estimated: number } {
  if (L.slider === "kept") return { measured: sliderQ, estimated: sliderQ };
  if (L.slider === "gone") return { measured: 255, estimated: 255 };
  const rel = foldRel();
  if (L.fold <= 50) return { measured: rel === null ? 255 : qFromRel(rel), estimated: 0 };
  return { measured: 255, estimated: rel === null ? 255 : qFromRel(rel) };
}

export const HEAD = 16;   // words of settings before the stars' own, in the buffer the shaders read
/** The settings as the shaders read them (LAYERS_WGSL). grain: STAND_IN.grain, raised when frames take too long. */
export function header(sliderQ: number, grain: number, standsFor: number): ArrayBuffer {
  const b = new ArrayBuffer(HEAD * 4), u = new Uint32Array(b), f = new Float32Array(b), lim = limits(sliderQ);
  u[0] = L.step; u[1] = L.depth; u[2] = L.look; u[3] = L.thin; f[4] = standsFor;
  u[5] = lim.measured; u[6] = lim.estimated;
  f[7] = 0.3;      // dimmer: an estimated star at three tenths of its light
  f[8] = 1.15;     // soft: the width of an estimated star, in pixels of a 1000-pixel-high screen
  f[9] = grain; f[10] = STAND_IN.reach;
  f[11] = 0.0007;  // along its range: the light one step of the line carries, at the least
  f[12] = 0.0006;  // soft: from this brightness on; fainter, a star is one of a crowd either way
  return b;
}

// One word a star: see pipeline/build_layers.py. In both the splat and the pick shader, after their own bindings.
export const LAYERS_WGSL = /* wgsl */`
@group(0) @binding(8) var<storage, read> layers: array<u32>;   // settings (layers.ts header()), then one word a star
const LAYER_HEAD = ${HEAD}u;
fn pcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
fn rnd(v: u32) -> f32 { return f32(pcg(v)) / 4294967296.0; }
fn layerF(k: u32) -> f32 { return bitcast<f32>(layers[k]); }
// is a star drawn: the selector's step, the depth, and how sure its distance is
fn layerShown(lw: u32) -> bool {
  let q = lw & 0xffu;
  if ((lw & 0x100u) == 0u) { return q <= layers[5]; }
  return layers[0] >= 1u && ((lw >> 9u) & 3u) <= layers[1] && q <= layers[6];
}
// The stand-in for the full count: how many copies of sample star i are drawn, from what one star of the 53 it stands
// for would show on screen (b1, display units); and how many stars' light each copy carries
fn layerCopies(b1: f32, i: u32) -> u32 {
  if (layers[3] != 2u || i >= frame.sun) { return 1u; }
  let stands = layerF(4u);
  return clamp(u32(ceil(stands * b1 / layerF(9u))), 1u, u32(stands));
}
fn layerEach(copies: u32, i: u32) -> f32 {
  if (layers[3] == 0u || i >= frame.sun) { return 1.0; }
  return layerF(4u) / f32(copies);
}
// how far a star's copies are scattered, in parsecs: a share of the distance to its like in the sample
fn layerReach(lw: u32) -> f32 { return 0.25 * pow(2.0, f32((lw >> 11u) & 31u) * 0.5) * layerF(10u); }
// copy c of a star: the star itself, then places within its reach, the same every frame
fn layerCopy(pos: vec3f, lw: u32, i: u32, c: u32) -> vec3f {
  if (c == 0u) { return pos; }
  let h = pcg(i * 64u + c);
  let z = 2.0 * rnd(h) - 1.0; let a = 6.2831853 * rnd(h + 1u); let s = sqrt(1.0 - z * z);
  return pos + vec3f(s * cos(a), s * sin(a), z) * (pow(rnd(h + 2u), 1.0 / 3.0) * layerReach(lw));
}
// can nothing within reach of a place, v from the camera, be on screen? Most stars near a camera inside the galaxy are
// behind it or off to a side, and their copies need not be worked out. A streak (the look "range") reaches further: more
fn layerOff(v: vec3f, reach: f32) -> bool {
  let z = dot(v, frame.camFwd.xyz); let x = dot(v, frame.camRight.xyz); let y = dot(v, frame.camUp.xyz);
  let ty = 1.0 / frame.background.w; let tx = ty * frame.screen.x / frame.screen.y;
  return z < -reach || abs(x) - z * tx > reach * sqrt(1.0 + tx * tx) || abs(y) - z * ty > reach * sqrt(1.0 + ty * ty);
}
// the nearer and farther bound of an estimated distance, as shares of the estimate
fn layerBounds(lw: u32) -> vec2f {
  let n = f32((lw >> 16u) & 0xffu) / 255.0; let f = f32(lw >> 24u) / 255.0;
  return vec2f(1.0 - n * n, 1.0 + 4.0 * f * f);
}
`;

// ---------- counts: the stars a setting draws, as the full set would hold them ----------
export type Hist = { measured: Uint32Array; estimated: Uint32Array[] };
export function count(words: Uint32Array, n: number): Hist {
  const h: Hist = { measured: new Uint32Array(256), estimated: [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)] };
  for (let i = 0; i < n; i++) { const w = words[i]; if (w & 0x100) h.estimated[(w >> 9) & 3][w & 255]++; else h.measured[w & 255]++; }
  return h;
}
export function drawn(h: Hist, sliderQ: number, step = L.step, depth = L.depth): number {
  const lim = limits(sliderQ);
  let n = 0;
  for (let q = 0; q <= lim.measured; q++) n += h.measured[q];
  if (step) for (let d = 0; d <= depth; d++) for (let q = 0; q <= lim.estimated; q++) n += h.estimated[d][q];
  return n;
}
export const starsText = (n: number) => n >= 1e9 ? `${(n / 1e9).toFixed(2)} billion stars` : `${n >= 1e7 ? Math.round(n / 1e6) : (n / 1e6).toFixed(1)} million stars`;

// ---------- the card ----------
export const placementWord = (estimated: boolean) => CARD_WORDS[L.words][estimated ? 1 : 0];
/** The small card's range, drawn: the estimate on a line from the nearer bound to the farther, the Sun off to the left. */
export function rangeBar(near: number, d: number, far: number, ly: (pc: number) => string): string {
  const lo = Math.max(0, near - (far - near) * 0.35), hi = far + (far - near) * 0.35, X = (v: number) => (4 + (v - lo) / (hi - lo) * 192).toFixed(1);
  return `<svg class="lrange" viewBox="0 0 200 30" width="200" height="30">
    <rect x="4" y="8" width="192" height="2" rx="1" fill="rgba(255,255,255,0.18)"/>
    <rect x="${X(near)}" y="4" width="${(Number(X(far)) - Number(X(near))).toFixed(1)}" height="10" rx="3" fill="rgba(255,255,255,0.3)"/>
    <rect x="${(Number(X(d)) - 1).toFixed(1)}" y="2" width="2" height="14" fill="#fff"/>
    <text x="${X(near)}" y="27" fill="#8c8c8c" font-size="10" text-anchor="middle">${ly(near)}</text>
    <text x="${X(far)}" y="27" fill="#8c8c8c" font-size="10" text-anchor="middle">${ly(far)} ly</text></svg>`;
}

// ---------- the selector, in the three places it may live ----------
type Host = {
  changed(): void;                                   // a take or the selector moved: redraw what depends on it
  stars(step: 0 | 1): number;                        // the stars a step draws, as the full set would hold them
  view(v: "top" | "side" | "centre"): void;
};
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };

export function createLayersUI(host: Host) {
  const hosts = { dock: document.getElementById("lsel-dock")!, menu: document.getElementById("lsel-menu")!, sky: document.getElementById("lsel-sky")! };
  const takes = document.getElementById("takes")!;
  const set = (change: () => void) => () => { change(); writeAddress(); render(); host.changed(); };
  const setStep = (s: 0 | 1) => { L.step = s; L.fold = s ? 100 : 50; };

  function steps(): HTMLElement {
    const box = el("div", "lsel steps"), words = WORDS[L.words], inMenu = L.place === "menu";
    words.forEach((w, i) => {
      if (i === 2 && !L.third) return;
      const state = (i <= L.step ? " on" : "") + (i === 2 ? " later" : "");
      const pick = i === 2 ? null : set(() => setStep(i as 0 | 1));
      // On one line the + stands by itself, midway between the two names (owner, 2026-12-23), and belongs to the step
      // on its right. In the menu's column it stays with its name.
      const apart = i > 0 && !inMenu;
      if (apart) { const plus = el("span", "lplus" + state, "+"); plus.setAttribute("aria-hidden", "true"); if (pick) plus.onclick = pick; box.append(plus); }
      const b = el("button", "lstep" + state);
      if (inMenu) b.append(el("span", "ldot"));
      b.append(el("span", "", apart ? w.replace(/^\+\s*/, "") : w));
      if (apart) b.setAttribute("aria-label", w);
      if (inMenu && i < 2) b.append(el("span", "mn", starsText(host.stars(i as 0 | 1))));
      if (i === 2) { b.disabled = true; b.setAttribute("aria-disabled", "true"); }
      else b.onclick = pick;
      box.append(b);
    });
    return box;
  }
  // the certainty slider folded in: one line, the steps as stops on it
  function fold(): HTMLElement {
    const box = el("div", "lsel fold" + (L.third ? " third" : "")), words = WORDS[L.words];
    const line = el("div", "lline"), inp = el("input");
    inp.type = "range"; inp.min = "0"; inp.max = "100"; inp.step = "1"; inp.value = String(L.fold);
    inp.setAttribute("aria-label", "Stars shown, by how sure their distance is");
    // between two stops: the distance error up to which the stars of the stop being filled are drawn. In the menu,
    // which has the room, as the certainty slider says it, with the count; elsewhere on the stop itself
    const inMenu = L.place === "menu";
    const head = el("div", "lhead"), lab = el("span", "lab"), cnt = el("span", "count");
    head.append(lab, cnt);
    const say = () => {
      const r = foldRel(), at = L.fold < 50 ? 0 : 1, pct = r === null ? "" : `${r < 0.02 ? (r * 100).toFixed(1) : Math.round(r * 100)}%`;
      if (inMenu) { lab.textContent = r === null ? words[L.step] : `Distance error up to ${pct}`; cnt.textContent = starsText(host.stars(L.step)); return; }
      stops.querySelectorAll<HTMLButtonElement>("button").forEach((b, i) => {
        b.querySelector("i")?.remove();
        if (r !== null && i === at) b.append(el("i", "", pct));
      });
    };
    inp.oninput = () => {
      let v = Number(inp.value);
      if (Math.abs(v - 50) <= 2) v = 50;   // the stop holds the handle
      L.fold = v; L.step = v > 50 ? 1 : 0; say(); marks(); writeAddress(); host.changed();
    };
    inp.onchange = () => { inp.value = String(L.fold); };
    line.append(inp); if (L.third) line.append(el("i", "lrest"));
    const stops = el("div", "lstops");
    const marks = () => stops.querySelectorAll<HTMLButtonElement>("button").forEach((b, i) => b.classList.toggle("on", i === 0 ? L.fold >= 50 : i === 1 ? L.fold >= 100 : false));
    words.forEach((w, i) => {
      if (i === 2 && !L.third) return;
      const b = el("button", "lstop" + (i === 2 ? " later" : ""), w);
      if (i === 2) { b.disabled = true; b.setAttribute("aria-disabled", "true"); }
      else b.onclick = set(() => setStep(i as 0 | 1));
      stops.append(b);
    });
    say(); marks();
    if (inMenu) box.append(head);
    box.append(line, stops);
    return box;
  }

  function render() {
    for (const [k, h] of Object.entries(hosts)) { h.innerHTML = ""; h.classList.toggle("hidden", k !== L.place); }
    hosts[L.place].append(L.slider === "folded" ? fold() : steps());
    document.body.dataset.lsel = L.place;
    document.body.dataset.lslider = L.slider;
    renderTakes();
  }

  // ---------- the takes: scaffolding for the sitting, not part of the atlas ----------
  function renderTakes() {
    takes.innerHTML = "";
    takes.classList.toggle("shut", !L.open);
    const head = el("button", "thead", "Takes");
    head.onclick = () => { L.open = !L.open; renderTakes(); };
    takes.append(head);
    if (!L.open) return;
    const row = (name: string, opts: [string, boolean, () => void][]) => {
      const r = el("div", "trow"); r.append(el("span", "", name));
      const g = el("div");
      for (const [label, on, pick] of opts) { const b = el("button", on ? "on" : "", label); b.onclick = pick; g.append(b); }
      r.append(g); takes.append(r);
    };
    row("Selector", PLACES.map((p) => [p === "dock" ? "Dock" : p === "menu" ? "Menu" : "Sky", L.place === p, set(() => { L.place = p; })]));
    row("Wording", WORDS.map((w, i) => [w[0], L.words === i, set(() => { L.words = i; })]));
    row("Third step", [["Shown", L.third, set(() => { L.third = true; })], ["Hidden", !L.third, set(() => { L.third = false; })]]);
    row("Slider", [["Kept", L.slider === "kept", set(() => { L.slider = "kept"; })], ["Folded in", L.slider === "folded", set(() => { L.slider = "folded"; L.fold = L.step ? 100 : 50; })],
      ["Gone", L.slider === "gone", set(() => { L.slider = "gone"; })]]);
    row("Estimated star", [["Same", L.look === 0, set(() => { L.look = 0; })], ["Dimmer", L.look === 1, set(() => { L.look = 1; })],
      ["Soft", L.look === 2, set(() => { L.look = 2; })], ["Range", L.look === 3, set(() => { L.look = 3; })]]);
    row("Depth", [["G 17", L.depth === 0, set(() => { L.depth = 0; })], ["G 19", L.depth === 1, set(() => { L.depth = 1; })], ["All", L.depth === 2, set(() => { L.depth = 2; })]]);
    row("Card", [["Words", L.card === "words", set(() => { L.card = "words"; })], ["Drawn", L.card === "bar", set(() => { L.card = "bar"; })]]);
    row("Go", [["Above", false, () => host.view("top")], ["Side", false, () => host.view("side")], ["To the centre", false, () => host.view("centre")]]);
    const n = el("div", "tcount"); n.id = "tcount"; takes.append(n);
    say();
  }
  // the stars drawn now, as the full set would hold them
  function say() { const n = document.getElementById("tcount"); if (n) n.textContent = starsText(host.stars(L.step)); }

  render();
  return { render, say, setStep: (s: 0 | 1) => { setStep(s); writeAddress(); render(); host.changed(); } };
}
