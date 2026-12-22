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
// The owner picked take B (2026-12-22). On top of it, a second prototype: the naked-eye mode (?look=B&eye, the N key,
// "Naked eye" in the pill). It is take B minus every star the eye could not see, and nothing else:
//
//   - a star is drawn only if it is brighter than magnitude 6.5 as seen from where the camera is (EYE.limit), fading
//     in over the half magnitude above that. What is drawn is drawn as take B draws it: the same point, glow, colour;
//   - a star whose distance is too unsure for the slider is still drawn while the camera is so near the Sun that
//     its place on the sky is right to a tenth of a degree: what is unsure is its distance, not where it is seen.
//     Betelgeuse and Rigel are among these.
//
// A first try also summed the faint stars' light into a soft glow, turned all but the brightest stars white and hid
// the Sun. The owner rejected it (the glow read as mist over the whole sky), so none of that is here.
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

// the naked-eye mode's numbers (see the top of the file)
const EYE = {
  limit: 6.5,      // the faintest magnitude the eye sees from a dark place: a star fainter than this is not drawn
  full: 6.0,       // ... and from here up it is drawn in full: in between it fades, so the limit is not a hard edge
  sure: 0.002,     // radians: an unsure star is drawn while its place on the sky is right to this
};

// the frame's uniforms for the take: 12 words after main.ts's own, then 4 for the naked-eye mode
export const LOOK_FRAME = /* wgsl */`
  lookId: u32, lookR: f32, lookKnee: f32, lookGamma: f32,           // the take (0: today), the point's radius in pixels, the scale's knee and slope
  lookCap: f32, lookDpr: f32, lookGlare: f32, lookGlareR: f32,
  lookBead: f32, lookStep: f32, lookBeadMax: f32, lookPow: f32,
  eyeOn: u32, eyeLimit: f32, eyeFull: f32, eyeSure: f32,            // the naked-eye mode: the magnitudes a star fades in between, how sure its place must be
`;
export const LOOK_WORDS = 16;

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
// the naked-eye mode: a star's magnitude from its flux (flux 1 is magnitude 0)
fn eyeMag(flux: f32) -> f32 { return -1.0857362 * log(max(flux, 1e-30)); }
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

  const style = document.createElement("style");
  style.textContent = `
    #look-pill { position: fixed; top: max(14px, env(safe-area-inset-top)); left: 50%; transform: translateX(-50%); z-index: 30; display: flex; gap: 4px;
      background: rgba(6,6,6,0.92); border: 1px solid rgba(255,255,255,0.2); border-radius: 999px; padding: 4px; font-size: 12px; }
    #look-pill button { white-space: nowrap; border: none; background: none; border-radius: 999px; padding: 3px 10px; color: #aaa; cursor: pointer; }
    #look-pill button.on { background: #fff; color: #000; }
    #look-pill button.eye { margin-left: 6px; }
    @media (max-width: 700px) { #look-pill { top: auto; bottom: calc(max(8px, env(safe-area-inset-bottom)) + 104px); } }
  `;
  document.head.append(style);
  const pill = document.createElement("div"); pill.id = "look-pill";
  const btns = TAKES.map((t) => {
    const b = document.createElement("button");
    b.textContent = t.key === "off" ? "Off: today" : `${t.key} ${t.name}`;
    b.title = "Switch with [ and ]";
    b.onclick = () => set(t);
    pill.append(b);
    return b;
  });
  const eyeBtn = document.createElement("button");
  eyeBtn.className = "eye"; eyeBtn.textContent = "Naked eye"; eyeBtn.title = "Switch with N";
  eyeBtn.onclick = () => setEye(!eye);
  pill.append(eyeBtn);
  document.body.append(pill);
  function show() {
    btns.forEach((b, i) => b.classList.toggle("on", TAKES[i] === take));
    eyeBtn.classList.toggle("on", eye);
    const p = new URLSearchParams(location.search); p.set("look", take.key);
    if (eye) p.set("eye", ""); else p.delete("eye");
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
    // the naked-eye mode
    get eye() { return eye; },
    setEye,
    tuneEye(v: Partial<typeof EYE>) { Object.assign(EYE, v); return { ...EYE }; },
    // the words of the frame's uniforms, from word `at` on: the take's, then the mode's
    write(f: Float32Array, u: Uint32Array, at: number, dpr: number) {
      // the point is as wide in CSS pixels on every screen, and never so narrow in the screen's own pixels that it
      // flickers as it moves across them (a half-height width of 1.9 pixels at the least)
      const half = Math.sqrt(1 - 0.5 ** (1 / take.pow));           // the half-height radius over R
      const R = Math.max(take.R * dpr, 0.95 / half), area = Math.PI * R * R / (take.pow + 1);
      u[at] = take.id; f[at + 1] = R; f[at + 2] = take.knee;
      f[at + 3] = Math.log(area / take.knee) / Math.log(take.white / take.knee);   // so the point is white at take.white
      f[at + 4] = take.cap; f[at + 5] = dpr; f[at + 6] = take.glare; f[at + 7] = take.glareR;
      f[at + 8] = take.bead; f[at + 9] = take.step; f[at + 10] = take.beadMax; f[at + 11] = take.pow;
      u[at + 12] = eye && take.key === "B" ? 1 : 0; f[at + 13] = EYE.limit; f[at + 14] = EYE.full; f[at + 15] = EYE.sure;
    },
  };
}
