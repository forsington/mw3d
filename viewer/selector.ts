// PROTOTYPE (#99, the selector for 1.4; throwaway). Three takes, each a whole answer to the owner's five questions:
// the wording of the steps, whether the third step shows before it exists, where the selector lives, what becomes of
// the certainty slider, and how an estimated star looks beside a measured one. Switched by ?sel=A|B|C and the keys [ ].
// Only with the tiles (?stars=tiles); the build's second tree, e, is the Estimated layer.
//
//   A  On the sky. Measured + Estimated, top centre; the third step hidden; the slider gone; an estimated star drawn
//      like any other, told apart on its card only. The owner's picks from the first sitting, on the real tiles.
//   B  Steps in the menu. Verified, + Estimated, + Simulated (shown, not yet there) on a stepped line where the slider
//      was: the slider folds into the steps. An estimated star is drawn soft, a little out of focus.
//   C  A layers button in the dock. Measured distances, + Estimated distances; the third step hidden; the slider kept
//      in the same panel, over every star shown. An estimated star is drawn along its distance range.

export type Take = "A" | "B" | "C";
export const TAKE_KEYS: Take[] = ["A", "B", "C"];
type TakeDef = {
  name: string;
  steps: [string, string, string];      // the selector's words
  card: [string, string];               // what a star's card calls its layer
  third: boolean;                       // the third step shows before it exists
  place: "sky" | "menu" | "dock";
  slider: "gone" | "folded" | "kept";
  look: 0 | 1 | 2;                      // an estimated star: drawn the same, soft, along its range
};
export const TAKES: Record<Take, TakeDef> = {
  A: { name: "On the sky", steps: ["Measured", "Estimated", ""], card: ["Measured", "Estimated"], third: false, place: "sky", slider: "gone", look: 0 },
  B: { name: "Steps in the menu", steps: ["Verified", "+ Estimated", "+ Simulated"], card: ["Verified", "Estimated"], third: true, place: "menu", slider: "folded", look: 1 },
  C: { name: "Layers in the dock", steps: ["Measured distances", "+ Estimated distances", "+ Simulated stars"], card: ["Measured distance", "Estimated distance"], third: false, place: "dock", slider: "kept", look: 2 },
};

const TIP = {
  m: "Stars placed by their own parallax, measured to 10 percent or better, and the naked-eye stars placed that way however wide their range.",
  e: "Stars Gaia saw whose parallax alone is too unsure. Their distance is Bailer-Jones et al. 2021's estimate, which leans on a model of the galaxy; each card shows the range it lies in.",
  s: "Stars made up to fill in what Gaia cannot see, drawn apart from the real ones. Not in the atlas yet.",
};
export const CARD_TIP = {
  m: "Placed by its own parallax. The band is the range its distance lies in with about two chances in three.",
  e: "Its parallax alone is too unsure, so its distance is Bailer-Jones et al. 2021's estimate. The band is the range it lies in with about two chances in three.",
};

type Deps = {
  setEstimated: (on: boolean) => void;
  counts: () => { m: number; e: number };   // stars in each layer, from the build's index
  slider: () => HTMLElement;                // the certainty slider's box (#certainty), moved where the take keeps it
  setSliderOpen: () => void;                // the slider to every star
  certaintyChanged: () => void;
  toast: (s: string) => void;
  closePanels: () => void;
  togglePanel: (panel: HTMLElement, btn: HTMLElement) => void;
};

const params = new URLSearchParams(location.search);
export const S = {
  take: (TAKE_KEYS.includes(params.get("sel") as Take) ? params.get("sel") : "A") as Take,
  step: params.get("step") === "1" ? 1 : 0,   // 0 Measured, 1 + Estimated: Measured is what the atlas opens on
};
export const def = () => TAKES[S.take];
/** The word a star's card gives its layer (tree: TREE_NAMES's name, Measured or Estimated). */
export const cardWord = (tree: string) => def().card[tree === "Measured" ? 0 : 1];

const millions = (n: number) => `${(n / 1e6).toFixed(1)} million`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

export function createSelector(d: Deps) {
  const sky = document.getElementById("selsky")!;
  const dockBtn = document.getElementById("layersbtn")!, dockPanel = document.getElementById("layers")!;
  const menuSec = document.getElementById("selmenu")!, menuHome = document.getElementById("certainty-home")!;

  function writeAddress() {
    const p = new URLSearchParams(location.search);
    p.set("sel", S.take);
    if (S.step) p.set("step", "1"); else p.delete("step");
    history.replaceState(null, "", "?" + p.toString().replace(/=(&|$)/g, "$1"));
  }
  function setStep(n: number) {
    S.step = n ? 1 : 0;
    d.setEstimated(!!S.step);
    writeAddress(); render();
  }

  function render() {
    const t = def(), c = d.counts();
    const sliderBox = d.slider();
    // the sky: the two names with the + midway between them, lit with Estimated
    sky.classList.toggle("hidden", t.place !== "sky");
    if (t.place === "sky") {
      sky.innerHTML = `<button class="ss${S.step >= 0 ? " on" : ""}" data-s="0" data-tip="${esc(TIP.m)} ${millions(c.m)} stars.">${t.steps[0]}</button>` +
        `<span class="plus${S.step ? " on" : ""}">+</span>` +
        `<button class="ss${S.step ? " on" : ""}" data-s="1" data-tip="${esc(TIP.e)} ${millions(c.e)} stars.">${t.steps[1]}</button>`;
      sky.querySelector<HTMLButtonElement>('[data-s="0"]')!.onclick = () => setStep(0);
      sky.querySelector<HTMLButtonElement>('[data-s="1"]')!.onclick = () => setStep(S.step ? 0 : 1);
    }
    // the menu: a stepped line where the slider was, lowest (surest) on the left
    menuSec.classList.toggle("hidden", t.place !== "menu");
    if (t.place === "menu") {
      const n = t.third ? 3 : 2, tips = [TIP.m, TIP.e, TIP.s], nums = [c.m, c.m + c.e, NaN];
      let h = `<div class="steps" style="--n:${n}"><div class="track"><i style="width:${S.step / (n - 1) * 100}%"></i></div>`;
      for (let k = 0; k < n; k++) {
        const off = k === 2;
        h += `<button class="st${k <= S.step ? " on" : ""}${off ? " off" : ""}" data-s="${k}" data-tip="${esc(tips[k])}${off ? "" : ` ${millions(k ? c.e : c.m)} stars.`}"${off ? ' aria-disabled="true"' : ""}><span class="dot"></span><span class="w">${t.steps[k]}</span></button>`;
      }
      h += `</div><div class="stcount">${millions(nums[S.step])} stars</div>`;
      menuSec.querySelector(".body")!.innerHTML = h;
      menuSec.querySelectorAll<HTMLButtonElement>(".st").forEach((b) => b.onclick = () => { const k = Number(b.dataset.s); if (k < 2) setStep(k); });
    }
    // the dock: a Layers button whose panel holds the steps and the slider
    dockBtn.classList.toggle("hidden", t.place !== "dock");
    dockBtn.classList.toggle("set", t.place === "dock" && !!S.step);
    if (t.place !== "dock") dockPanel.classList.add("hidden");
    if (t.place === "dock") {
      const rows = [[0, t.steps[0], TIP.m, c.m], [1, t.steps[1], TIP.e, c.e]] as const;
      dockPanel.innerHTML = `<h3>Stars</h3>` + rows.map(([k, w, tip, n]) =>
        `<button class="lrow${k <= S.step ? " on" : ""}" data-s="${k}" data-tip="${esc(tip)}"><span class="ck"></span><span>${w}</span><span class="mn">${millions(n)}</span></button>`).join("") +
        `<h3 class="lslider">Distance error</h3>`;
      dockPanel.querySelectorAll<HTMLButtonElement>(".lrow").forEach((b) => b.onclick = (e) => { e.stopPropagation(); const k = Number(b.dataset.s); setStep(k === 0 ? 0 : S.step ? 0 : 1); });
      dockPanel.append(sliderBox);
    }
    // the slider: in the menu where it was (gone: hidden), or in the dock's panel
    if (t.place !== "dock" && sliderBox.parentElement !== menuHome) menuHome.append(sliderBox);
    sliderBox.classList.toggle("hidden", t.slider !== "kept");
  }

  function setTake(k: Take, say = true) {
    if (k === "C" && S.take !== "C") d.setSliderOpen();
    S.take = k;
    d.closePanels();
    writeAddress(); render(); d.certaintyChanged();
    if (say) d.toast(`Take ${k}: ${def().name}`);
  }
  addEventListener("keydown", (e) => {
    const tg = e.target as HTMLElement;
    if (tg && (tg.tagName === "INPUT" || tg.tagName === "TEXTAREA")) return;
    if (e.key !== "[" && e.key !== "]") return;
    const i = TAKE_KEYS.indexOf(S.take);
    setTake(TAKE_KEYS[(i + (e.key === "]" ? 1 : 2)) % 3]);
  });
  dockBtn.onclick = (e) => { e.stopPropagation(); d.togglePanel(dockPanel, dockBtn); };

  if (S.take === "C") d.setSliderOpen();
  d.setEstimated(!!S.step);
  writeAddress(); render();
  return {
    render, setStep, setTake,
    get step() { return S.step; },
    /** The star budget's mask byte for the shaders: the take's look in bits 8 and 9. */
    lookBits: () => def().look << 8,
    sliderActs: () => def().slider === "kept",
    owns: (t: Node) => dockPanel.contains(t) || dockBtn.contains(t),
  };
}

/** The star pass, told which rows are Estimated (eRow on) and how the take draws them (frame.maxQ >> 8: 1 soft, 2
 *  along the range). The slider's byte is frame.maxQ's low 8 bits. */
export function selectorSplat(code: string, eRow: number) {
  const swap = (from: string, to: string) => {
    const n = code.split(from).length - 1;
    if (n !== 1) throw new Error(`selector.ts: ${n} of ${JSON.stringify(from.slice(0, 50))} in the star pass, 1 expected`);
    code = code.replace(from, to);
  };
  swap("if (q > frame.maxQ) { return; }", "if (q > (frame.maxQ & 255u)) { return; }");
  swap("  var rgb = colours[ci].rgb;\n", `  var rgb = colours[ci].rgb;
  let estd = i >= ${eRow}u && i != frame.sun;
  let selLook = select(0u, frame.maxQ >> 8u, estd);
  softPx = select(0.0, 1.3 * frame.cssPx, selLook == 1u);
`);
  swap("if (frame.certainty == 0u && rel > 0.002) {", "if ((frame.certainty == 0u || selLook == 2u) && rel > 0.002) {");
  swap("    k = min(k, 4u);", "    k = min(k, select(4u, 16u, selLook == 2u));");
  // soft: the star's light spread over a small round blur, its whole light kept
  swap(`fn splat(p: vec3f, b: f32, keep: f32, rgb: vec3f, salt: u32) {
  let s = project(p);
  if (s.z <= 0.0) { return; }`, `var<private> softPx: f32 = 0.0;
fn splat(p: vec3f, b: f32, keep: f32, rgb: vec3f, salt: u32) {
  let s = project(p);
  if (s.z <= 0.0) { return; }
  if (softPx > 0.0 && b < KNEE * 40.0) {
    let sg = softPx; let reach = ceil(sg * 2.2);
    let lo = vec2i(floor(s.xy - reach)); let hi = vec2i(ceil(s.xy + reach));
    let c = rgb * (b * keep / (6.2831853 * sg * sg));
    for (var y = lo.y; y <= hi.y; y++) {
      for (var x = lo.x; x <= hi.x; x++) {
        let r2 = dot(vec2f(f32(x), f32(y)) - s.xy, vec2f(f32(x), f32(y)) - s.xy);
        addPx(x, y, c * exp(-r2 / (2.0 * sg * sg)), salt + u32((y - lo.y) * 31 + (x - lo.x)) * 3u);
      }
    }
    return;
  }`);
  return code;
}
export function selectorPick(code: string) {
  const from = "if ((st.packed >> 24u) > frame.maxQ) { return 0.0; }";
  if (code.split(from).length !== 2) throw new Error("selector.ts: the pick pass's mask line is not there once");
  return code.replace(from, "if ((st.packed >> 24u) > (frame.maxQ & 255u)) { return 0.0; }");
}
