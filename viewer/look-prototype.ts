// PROTOTYPE, throwaway (#80): three takes on how stars are drawn, for the owner to pick from by looking.
// ?look=A|B|C|off, the pill at the top of the view, or [ and ] to switch. Lives on branch prototype/look only.
//
// Today (off) a star's light fills one pixel until that pixel is white (about magnitude 5 from the Sun), and all the
// light beyond that goes into a glow that grows with brightness. So brightness above magnitude 5 is carried by size,
// and the brightest stars are discs many pixels wide.
//
// The takes share one change and differ in the rest.
//
// Shared: a star bright enough to be seen by itself (from about magnitude 7) is a point of one small, fixed size, a
// soft dot about 0.9 CSS pixels wide at half its height, and how bright that point is follows the star's magnitude
// over a far longer range than today's, in place of clipping to white at magnitude 5. The point is never narrower
// than 1.9 of the screen's own pixels at half height, so it does not flicker as it crosses them; on a screen with a
// pixel ratio of 1 that makes it wider than 0.9 CSS pixels. The scale is applied to each star before its light is
// added to the picture, not to the picture afterwards, so the faint stars, the crowds that add up to the Milky Way,
// the far views and the exposure are exactly as today.
//
//   A  Pinpricks  nothing but the point. The point is white from magnitude 2; a brighter star only fills a little more
//                 of the point's faint edge. A star stays a point however near, until its own disc and the glare of
//                 the star up close (star.ts) take over.
//   B  Glare      the point, white from magnitude 1.5, and round stars brighter than about magnitude 3 a faint glow as
//                 bright lights have to the eye. The glow falls off with the cube of the distance from the star, and
//                 the light in it follows the brightness to the power 0.6, so its reach doubles every six magnitudes
//                 and grows steadily all the way in to the glare of the star up close.
//   C  Beads      intensity up to magnitude 4, then size, in small steps: a crisp bead whose radius grows by 0.22 CSS
//                 pixels a magnitude, 1.5 at the most. No glow. Up close the bead stays until the star's own disc is
//                 as large as it is, and the glare of the star up close comes in with the disc.
//
// The owner picked take B (2026-12-22). On top of it, a second prototype, the star-field mode (?look=B&eye, the N key,
// "Star field" in the pill): the sky as a long-exposure photograph of a star field shows it. Two earlier tries at a
// naked-eye sky were rejected (a glow of summed faint starlight read as mist; a bare cut-off at magnitude 6.5 as too
// few, too even dots), and the owner's reference pictures are telescope photographs: more stars than the eye sees,
// each one clearly lit, on black. The third try was the right kind of picture with stars much too big and with
// spikes the owner did not want; this is that picture at half the size, without the spikes. In the mode:
//
//   - the view is drawn as a photograph 1,200 pixels tall, fitted to it, so a window of any size holds the same
//     picture. The sizes below are that picture's pixels; one of them is never smaller than one of the screen's own
//     or than half a CSS pixel, nor larger than a CSS pixel, and where those limits bite the cut-off moves instead;
//   - size carries brightness: a star is a disc 38 % wider for every magnitude over the first four above magnitude
//     9, and wider by a fixed step a magnitude from there. The faintest are smaller than a screen shows steadily:
//     they are drawn as small as it does, and lit by how far above the cut-off they are. A star's middle is white
//     and its own colour, pushed, sits in the rim;
//   - the brightest few dozen in view have a halo of their colour round the white middle, growing with brightness;
//   - only stars above a cut-off are drawn, and the sky between them is black. The cut-off is a brightness on screen
//     (flux times the atlas's exposure): magnitude 9 from the Sun at the default field of view, deeper when zoomed
//     in, so that a frame holds about as many stars at every field of view;
//   - a star whose distance is too unsure for the slider is still drawn while the camera is so near the Sun that
//     its place on the sky is right to a tenth of a degree (Betelgeuse and Rigel are among these);
//   - a star flown up to stays a photograph's star, no brighter than magnitude -5, until its own disc comes into
//     view and the star drawn up close takes over;
//   - far from the Sun, where few stars reach the cut-off, the mode gives way to take B (EYE.far).
//
// Two controls sit under the pill while the mode is on, for the owner to pick the numbers with: the stars' size
// (times the default, in tenths; 2.0 is the third try's size) and the faintest star drawn (the cut-off's magnitude,
// in quarters). The address carries both (&size=, &faint=). The two are independent: a star's size is counted from
// magnitude 9 wherever the cut-off is, so moving the cut-off adds or drops faint stars and leaves the rest as they
// are. The controls are for picking and come out once the numbers are picked.
//
// Only the halo is invented, and it is how a star is drawn, not data: the stars, their places, their colours and
// the order of their brightness are the atlas's own.
//
// How it is built: main.ts's shaders read the take from the frame's uniforms (LOOK_FRAME) and call lookAt() (LOOK_WGSL)
// for a star's light at a distance from its centre. The splat pass adds that to the picture; the sprite pass, which
// draws the few stars the camera is close to, draws the same shape. The maps and the black holes' sky use the same
// passes, so they follow the take with no code of their own.

export type LookKey = "off" | "A" | "B" | "C";
type Take = {
  key: LookKey; name: string; id: number;
  R: number;        // the point's radius, CSS pixels: its light falls to nothing there
  pow: number;      // how fast it falls: the point is (1 - (r / R)^2)^pow, so its width at half height is well inside R
  knee: number;     // the brightness (flux times exposure; 1 is magnitude 5 from the Sun) above which a star is a point on the scale
  white: number;    // the brightness whose point is full white in the middle
  cap: number;      // the most light the point's middle pixel gets, 1 being white
  glare: number;    // B: the glow's strength at Sirius's brightness
  glareR: number;   // B: the glow's core, CSS pixels
  bead: number;     // C: the brightness above which the point widens into a bead
  step: number;     // C: CSS pixels of radius a magnitude
  beadMax: number;  // C: the most radius a bead adds, CSS pixels
};
// Brightness here: 0.16 is magnitude 7 from the Sun, 2.5 magnitude 4, 16 magnitude 2, 100 magnitude 0, 380 Sirius.
const TAKES: Take[] = [
  { key: "off", name: "Today", id: 0, R: 0.9, pow: 2, knee: 0.16, white: 1, cap: 1, glare: 0, glareR: 1, bead: 0, step: 0, beadMax: 0 },
  // the point's blur has a long faint foot (pow 8), so a star far brighter than white lights a little more of it: the
  // only way the brightest still differ. Half-height width 0.9 CSS pixels, as in the other takes
  { key: "A", name: "Pinpricks", id: 1, R: 1.6, pow: 8, knee: 0.16, white: 16, cap: 300, glare: 0, glareR: 1, bead: 0, step: 0, beadMax: 0 },
  { key: "B", name: "Glare", id: 2, R: 1.6, pow: 8, knee: 0.16, white: 25, cap: 2, glare: 1.5, glareR: 1, bead: 0, step: 0, beadMax: 0 },
  // a crisp edge (pow 2): white from magnitude 4, then 0.22 CSS pixels of radius a magnitude
  { key: "C", name: "Beads", id: 3, R: 0.9, pow: 2, knee: 0.16, white: 2.5, cap: 1, glare: 0, glareR: 1, bead: 2.5, step: 0.22, beadMax: 1.5 },
];

// the star-field mode's numbers (see the top of the file). Sizes are the picture's own pixels (see `tall`), V is a display value (0 black, 1 white)
const EYE = {
  limit: 9.0,      // the cut-off, as a magnitude from the Sun, at the default field of view. The owner's to set: FAINT
  size: 1.0,       // every size below, times this. The owner's to set: SIZE
  mark: 9.0,       // the magnitude sizes are counted from, wherever the cut-off is
  scale: 4.44,     // magnitudes deeper for a picture ten times as large in pixels a radian: star counts rise by 10^0.45 a magnitude, so the count in a frame holds
  focal: 1039,     // the picture's scale at the default field of view: 1,200 pixels tall, 60 degrees, in pixels a radian
  tall: 1200,      // the picture's height in its own pixels: the view is drawn as a photograph this tall, fitted to it ...
  fine: 0.5,       // ... but one of its pixels is never under this many CSS pixels (nor under one of the screen's, nor over a CSS pixel)
  sure: 0.002,     // radians: an unsure star is drawn while its place on the sky is right to this
  far: [1200, 4000] as [number, number],   // parsecs from the Sun: the mode gives way to take B between these
  rise: 0.9,       // how fast a star lights up above the cut-off: its middle is V = 1 - exp(-magnitudes / rise)
  r0: 0.285,       // the disc's radius at half height at the mark ...
  grow: 1.38,      // ... times this for every magnitude above it ...
  knee: 4,         // ... up to this many magnitudes; from there on it grows by `more` a magnitude
  more: 0.4,
  edge: 0.1,       // the disc's edge: the width it falls to half in is this plus `soft` of its radius (the rest is a flat middle)
  soft: 0.25,
  rMax: 4.5,       // the widest disc
  sat: 2.3,        // the colour's saturation, times
  white: [0.2, 0.7] as [number, number],   // a star's light turns from its colour to white between these shares of its middle's value
  halo0: 4.5,      // magnitudes above the mark from which a star has a halo (in full 2.5 magnitudes on) ...
  haloV: 0.7,      // ... its display value at the star ...
  haloR: 1.7,      // ... and its radius: the disc's at first, this much more of it two magnitudes on ...
  haloMore: 0.4,   // ... and this much more of it for every magnitude after those two
  haloMax: 15,
};
// the owner's two controls: where they start, their steps and how far they go
const SIZE = { step: 0.1, min: 0.2, max: 3 }, FAINT = { step: 0.25, min: 4, max: 12 };

// the frame's uniforms for the take: 12 words after main.ts's own, then 24 for the star-field mode
export const LOOK_FRAME = /* wgsl */`
  lookId: u32, lookR: f32, lookKnee: f32, lookGamma: f32,           // the take (0: today), the point's radius in pixels, the scale's knee and slope
  lookCap: f32, lookDpr: f32, lookGlare: f32, lookGlareR: f32,
  lookBead: f32, lookStep: f32, lookBeadMax: f32, lookPow: f32,
  eyeOn: u32, eyeShare: f32, eyeCut: f32, eyeSure: f32,             // the star-field mode: on, its share of the picture (take B has the rest), the cut-off brightness, how sure a place must be
  eyeRise: f32, eyeR0: f32, eyeGrow: f32, eyeKnee: f32,
  eyeMore: f32, eyeEdge: f32, eyeSoft: f32, eyeRMax: f32,
  eyeSat: f32, eyeWhite0: f32, eyeWhite1: f32, eyeHalo0: f32,
  eyeHaloV: f32, eyeHaloR: f32, eyeHaloMax: f32, eyeHaloMore: f32,
  eyePx: f32, eyeMark: f32, eyePad0: f32, eyePad1: f32,             // the screen's pixels to one of the picture's (times the size control), the brightness sizes are counted from
`;
// eyeCut and eyeMark (words 14 and 33 of these) are brightnesses on screen at the frame's exposure: blackhole.ts,
// which draws the sky round a black hole at an exposure of its own, moves both with it
export const LOOK_WORDS = 36;

// what a star looks like in a take. b: the star's brightness in display units (flux times exposure); r: pixels from its centre
export const LOOK_WGSL = /* wgsl */`
// the light on the pixel under a star's centre: in proportion below the knee, on the magnitude scale above it
fn lookPeak(b: f32) -> f32 {
  let area = 3.14159265 * frame.lookR * frame.lookR / (frame.lookPow + 1.0);   // the point's light over its peak
  if (b <= frame.lookKnee) { return b / area; }
  return min(frame.lookKnee / area * pow(b / frame.lookKnee, frame.lookGamma), frame.lookCap);
}
// take C: how much wider than a point the star is drawn, in pixels
fn lookBead(b: f32) -> f32 {
  if (frame.lookBead <= 0.0 || b <= frame.lookBead) { return 0.0; }
  return min(frame.lookStep * 2.5 * 0.4342945 * log(b / frame.lookBead), frame.lookBeadMax) * frame.lookDpr;
}
// take B: the light in the glow. Nothing to see below about magnitude 3; from there it follows the brightness to the
// power 0.6, so its reach (the cube root of this) doubles every 6 magnitudes. It levels off at a reach of about 33 CSS
// pixels (near magnitude -9), the size of the glare the star up close (star.ts) starts with, so the one grows into the other
fn lookGlare(b: f32) -> f32 {
  let g = frame.lookGlare * pow(b / 380.0, 0.6) * b / (b + 10.0);
  return g / sqrt(1.0 + g * g / (90.0 * 90.0));
}
// how far out the glow can be seen, in pixels (to where it adds less than a display step)
fn lookGlareReach(b: f32) -> f32 {
  if (frame.lookGlare <= 0.0) { return 0.0; }
  return pow(lookGlare(b) * frame.lookGlareR / (6.2831853 * 0.0004), 0.3333333) * frame.lookDpr;
}
// the star-field mode. A star is given as display values (0 black, 1 white) and turned into light through the
// inverse of the tone map's logarithmic curve, so what is written here is what the screen shows
fn eyeLight(v: f32) -> f32 { return (pow(26.0, pow(clamp(v, 0.0, 1.0), 2.2)) - 1.0) / 25.0; }
// the light's colour: white at the star's middle, the star's own colour toward its rim, as a photograph's. part: the
// value's share of the middle's value; peak: the middle's value (a dim star keeps a little colour in the middle too)
fn eyeTint(rgb: vec3f, part: f32, peak: f32) -> vec3f {
  return mix(rgb, vec3f(1.0), smoothstep(frame.eyeWhite0, frame.eyeWhite1, part) * mix(0.65, 1.0, peak));
}
// d: magnitudes above the cut-off. The display value at the star's middle
fn eyePeak(d: f32) -> f32 { return 1.0 - exp(-max(d, 0.0) / frame.eyeRise); }
// the disc's radius at half height, in the picture's own pixels
fn eyeRadius(d: f32) -> f32 {
  return min(frame.eyeR0 * pow(frame.eyeGrow, clamp(d, 0.0, frame.eyeKnee)) + frame.eyeMore * max(d - frame.eyeKnee, 0.0), frame.eyeRMax);
}
fn lookAt(b: f32, r: f32) -> f32 {
  let q = clamp((r - lookBead(b)) / frame.lookR, 0.0, 1.0);
  var L = lookPeak(b) * pow(1.0 - q * q, frame.lookPow);
  if (frame.lookGlare > 0.0) {
    let rho = r / frame.lookDpr;
    L += lookGlare(b) * frame.lookGlareR / (6.2831853 * pow(rho * rho + frame.lookGlareR * frame.lookGlareR, 1.5));
  }
  return L;
}
`;

export function createLook() {
  const params = new URLSearchParams(location.search);
  const asked = (params.get("look") ?? "A").toLowerCase();
  let take = TAKES.find((t) => t.key.toLowerCase() === asked) ?? TAKES[1];
  let eye = params.has("eye");   // the naked-eye mode: on top of take B only
  if (eye) take = TAKES.find((t) => t.key === "B")!;
  // the mode's two controls, from the address if it has them
  const within = (v: number, k: { step: number; min: number; max: number }) => Math.min(k.max, Math.max(k.min, Math.round(v / k.step) * k.step));
  const given = (name: string) => { const v = parseFloat(params.get(name) ?? ""); return Number.isFinite(v) ? v : null; };
  EYE.size = within(given("size") ?? EYE.size, SIZE);
  EYE.limit = within(given("faint") ?? EYE.limit, FAINT);

  const style = document.createElement("style");
  style.textContent = `
    #look-pill { position: fixed; top: max(14px, env(safe-area-inset-top)); left: 50%; transform: translateX(-50%); z-index: 30; display: flex;
      flex-direction: column; align-items: center; gap: 6px; font-size: 12px; }
    #look-pill > div { display: flex; align-items: center; gap: 4px; background: rgba(6,6,6,0.92); border: 1px solid rgba(255,255,255,0.2); border-radius: 999px; padding: 4px; }
    #look-pill button { white-space: nowrap; border: none; background: none; border-radius: 999px; padding: 3px 10px; color: #aaa; cursor: pointer; touch-action: manipulation; }
    #look-pill button.on { background: #fff; color: #000; }
    #look-pill button.eye { margin-left: 6px; }
    #look-pill > div.knobs { gap: 6px; padding: 4px 6px 4px 14px; color: #aaa; }
    #look-pill > div.knobs[hidden] { display: none; }
    #look-pill .knobs span + button { margin-left: 2px; }
    #look-pill .knobs output + button + span { margin-left: 14px; }
    #look-pill .knobs output { min-width: 2.6em; text-align: center; color: #fff; font-size: 13px; font-variant-numeric: tabular-nums; }
    #look-pill .knobs button { width: 26px; height: 26px; padding: 0; border: 1px solid rgba(255,255,255,0.25); color: #fff; font-size: 15px; line-height: 1;
      -webkit-tap-highlight-color: transparent; }
    #look-pill .knobs button:active { background: rgba(255,255,255,0.25); }
    @media (hover: hover) { #look-pill .knobs button:hover { background: rgba(255,255,255,0.14); } }
    #look-pill .knobs button:disabled { opacity: 0.3; cursor: default; }
    @media (pointer: coarse) { #look-pill .knobs button { width: 38px; height: 38px; font-size: 18px; } }
    @media (max-width: 700px) { #look-pill { top: auto; bottom: calc(max(8px, env(safe-area-inset-bottom)) + 104px); flex-direction: column-reverse; } }
  `;
  document.head.append(style);
  const pill = document.createElement("div"); pill.id = "look-pill";
  const row = document.createElement("div");
  const btns = TAKES.map((t) => {
    const b = document.createElement("button");
    b.textContent = t.key === "off" ? "Off: today" : `${t.key} ${t.name}`;
    b.title = "Switch with [ and ]";
    b.onclick = () => set(t);
    row.append(b);
    return b;
  });
  const eyeBtn = document.createElement("button");
  eyeBtn.className = "eye"; eyeBtn.textContent = "Star field"; eyeBtn.title = "Switch with N";
  eyeBtn.onclick = () => setEye(!eye);
  row.append(eyeBtn);
  // the mode's controls: a name, less, the number, more
  const knobs = document.createElement("div"); knobs.className = "knobs";
  function knob(name: string, k: { step: number; min: number; max: number }, digits: number, get: () => number, put: (v: number) => void) {
    const label = document.createElement("span"); label.textContent = name;
    const less = document.createElement("button"), value = document.createElement("output"), more = document.createElement("button");
    less.textContent = "\u2212"; more.textContent = "+"; less.ariaLabel = `${name}: less`; more.ariaLabel = `${name}: more`;
    less.onclick = () => { put(within(get() - k.step, k)); show(); };
    more.onclick = () => { put(within(get() + k.step, k)); show(); };
    knobs.append(label, less, value, more);
    return () => { value.textContent = get().toFixed(digits); less.disabled = get() <= k.min; more.disabled = get() >= k.max; };
  }
  const shown = [
    knob("Size", SIZE, 1, () => EYE.size, (v) => { EYE.size = v; }),
    knob("Faintest", FAINT, 2, () => EYE.limit, (v) => { EYE.limit = v; }),
  ];
  pill.append(row, knobs);
  document.body.append(pill);
  function show() {
    btns.forEach((b, i) => b.classList.toggle("on", TAKES[i] === take));
    eyeBtn.classList.toggle("on", eye);
    knobs.hidden = !eye;
    shown.forEach((f) => f());
    // the address says what is on screen, so a pair of numbers the owner likes can be copied from it
    const p = new URLSearchParams(location.search); p.set("look", take.key);
    if (eye) { p.set("eye", ""); p.set("size", EYE.size.toFixed(1)); p.set("faint", EYE.limit.toFixed(2)); }
    else { p.delete("eye"); p.delete("size"); p.delete("faint"); }
    history.replaceState(null, "", `${location.pathname}?${p.toString().replace(/=(&|$)/g, "$1")}`);
  }
  function set(t: Take) {
    take = t;
    if (t.key !== "B") eye = false;
    show();
  }
  // the mode is built on take B: switching it on switches to B
  function setEye(on: boolean) {
    eye = on;
    if (on) take = TAKES.find((t) => t.key === "B")!;
    show();
  }
  addEventListener("keydown", (e) => {
    const tgt = e.target as HTMLElement;
    if (tgt && (tgt.tagName === "INPUT" || tgt.tagName === "TEXTAREA" || tgt.isContentEditable)) return;
    if (e.key === "[" || e.key === "]") set(TAKES[(TAKES.indexOf(take) + (e.key === "]" ? 1 : TAKES.length - 1)) % TAKES.length]);
    if ((e.key === "n" || e.key === "N") && !e.metaKey && !e.ctrlKey && !e.altKey) setEye(!eye);
  });
  show();
  return {
    get key() { return take.key; },
    set(key: string) { const t = TAKES.find((x) => x.key.toLowerCase() === key.toLowerCase()); if (t) set(t); },
    // the star up close (star.ts): how much of its glare shows, by the disc's radius on screen (pixels of a 1,000 pixel
    // tall view). Take C has no glow, so the glare stays low until the disc itself is there to carry it
    glare(R0: number) {
      if (take.key !== "C") return 1;
      const t = Math.min(1, Math.max(0, Math.log(R0 / 4) / Math.log(30 / 4)));
      return 0.3 + 0.7 * t * t * (3 - 2 * t);
    },
    // for headless checks and tuning: change the current take's numbers in place
    tune(v: Partial<Take>) { Object.assign(take, v); return { ...take }; },
    // the star-field mode
    get eye() { return eye; },
    setEye,
    tuneEye(v: Partial<typeof EYE>) { Object.assign(EYE, v); show(); return { ...EYE }; },
    // the words of the frame's uniforms, from word `at` on: the take's, then the mode's. H: the view's height in the
    // screen's own pixels; tanHalf: of half its angle; camDist: parsecs from the Sun
    write(f: Float32Array, u: Uint32Array, at: number, dpr: number, H: number, tanHalf: number, camDist: number) {
      // the point is as wide in CSS pixels on every screen, and never so narrow in the screen's own pixels that it
      // flickers as it moves across them (a half-height width of 1.9 pixels at the least)
      const half = Math.sqrt(1 - 0.5 ** (1 / take.pow));           // the half-height radius over R
      const R = Math.max(take.R * dpr, 0.95 / half), area = Math.PI * R * R / (take.pow + 1);
      u[at] = take.id; f[at + 1] = R; f[at + 2] = take.knee;
      f[at + 3] = Math.log(area / take.knee) / Math.log(take.white / take.knee);   // so the point is white at take.white
      f[at + 4] = take.cap; f[at + 5] = dpr; f[at + 6] = take.glare; f[at + 7] = take.glareR;
      f[at + 8] = take.bead; f[at + 9] = take.step; f[at + 10] = take.beadMax; f[at + 11] = take.pow;
      // the mode's share: all of the picture near the Sun, none far out, where take B has it
      const t = Math.min(1, Math.max(0, Math.log(Math.max(camDist, 1e-9) / EYE.far[0]) / Math.log(EYE.far[1] / EYE.far[0])));
      // the picture's own pixel, in CSS pixels: the view is drawn as a photograph EYE.tall pixels tall, fitted to
      // it, though never finer than the screen can show nor coarser than a CSS pixel
      const px = Math.min(1, Math.max(H / dpr / EYE.tall, EYE.fine, 1 / dpr));
      // the cut-off follows the picture's scale: more of its pixels a degree, fainter stars. So does the mark
      const deeper = EYE.scale * Math.log10(H / dpr / 2 / tanHalf / px / EYE.focal);
      const bright = (mag: number) => 100 * 10 ** (-0.4 * (mag + deeper));   // a magnitude from the Sun as a brightness on screen
      const o = at + 12;
      u[o] = eye && take.key === "B" ? 1 : 0; f[o + 1] = 1 - t * t * (3 - 2 * t); f[o + 2] = bright(EYE.limit); f[o + 3] = EYE.sure;
      f.set([EYE.rise, EYE.r0, EYE.grow, EYE.knee, EYE.more, EYE.edge, EYE.soft, EYE.rMax, EYE.sat, EYE.white[0], EYE.white[1], EYE.halo0,
        EYE.haloV, EYE.haloR, EYE.haloMax, EYE.haloMore, px * dpr * EYE.size, bright(EYE.mark), 0, 0], o + 4);
    },
  };
}
