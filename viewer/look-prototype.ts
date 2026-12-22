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
// "Naked eye" in the pill), the sky as the eye sees it from a dark place. Take B itself is unchanged. In the mode:
//
//   - a star is a point only if it is brighter than magnitude 6.5 as seen from where the camera is (EYE.limit),
//     fading in over the half magnitude above that;
//   - the stars fainter than that are not dropped: their light is added up on a coarse grid of the screen, blurred
//     to a degree and a half and shown as a soft glow, so the Milky Way's band is the atlas's own stars, summed;
//   - a star keeps its colour only if it is brighter than magnitude 1.5, and is white from magnitude 3 (in between
//     the colour fades), as night vision sees colour only in the brightest;
//   - the Sun is not drawn while it would outshine Sirius (the camera within about half a parsec of it);
//   - a star whose distance is too unsure for the slider is still drawn while the camera is so near the Sun that
//     its place on the sky is right to a tenth of a degree: what is unsure is its distance, not where it is seen;
//   - the exposure stays the Sun's own wherever the camera is: the eye is the same eye;
//   - the glow is as bright for the same sky on every screen, window size and zoom (EYE.gain 1 is the faint stars'
//     own light as a 900 pixel tall, 60 degree view shows it on a pixel-ratio 2 screen);
//   - while a map is on the mode waits (a map colours every star by what it is, which a white glow cannot show);
//   - round a black hole the light bent in from outside the view has the mode's points but not its glow.
//
// Not in the mode, because none of it is the atlas's data: air glow, the zodiacal light, the atmosphere, twinkling.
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
  limit: 6.5,      // the faintest magnitude seen as a point
  full: 6.0,       // brighter than this a point is at its full strength
  tint0: 1.5,      // brighter than this a star keeps its colour
  tint1: 3.0,      // fainter than this it is white
  blur: 0.7,       // the glow's blur, degrees (the sigma of a Gaussian: 1.6 degrees wide at half height). Narrower,
                   // and single stars just under the limit show as smudges in the dark parts of the sky
  gain: 1,         // the glow's strength: 1 is the faint stars' own light at the atlas's exposure, nothing added (?glow=2 to try another)
  sure: 0.002,     // radians: an unsure star is drawn while its place on the sky is right to this
  sunFrom: 0.272,  // parsecs from the Sun: nearer than this the Sun is not drawn (it would be brighter than magnitude -3)
  sunTo: 0.542,    // ... and from here on it is the star it is (magnitude -1.5, as Sirius from Earth)
  exposure: 100,   // the atlas's exposure at the Sun
};
const EYE_MARGIN = 4;   // cells of the glow's grid beyond each edge of the screen, so the glow does not darken there
// where the frame is drawn from, for the mode
export type EyeEnv = { dpr: number; W: number; H: number; tanHalf: number; camDist: number; blocked: boolean };

// the frame's uniforms for the take: 12 words after main.ts's own, then 16 for the naked-eye mode
export const LOOK_FRAME = /* wgsl */`
  lookId: u32, lookR: f32, lookKnee: f32, lookGamma: f32,           // the take (0: today), the point's radius in pixels, the scale's knee and slope
  lookCap: f32, lookDpr: f32, lookGlare: f32, lookGlareR: f32,
  lookBead: f32, lookStep: f32, lookBeadMax: f32, lookPow: f32,
  eyeOn: u32, eyeGw: u32, eyeGh: u32, eyeBase: u32,                 // the naked-eye mode; its glow grid (cells across and down) and where it starts in the light buffer
  eyeCell: f32, eyeSigma: f32, eyeLimit: f32, eyeFull: f32,         // a cell in pixels, the blur in cells, the magnitudes a point fades in between
  eyeTint0: f32, eyeTint1: f32, eyeSun: f32, eyeSure: f32,          // the magnitudes colour fades out between, the Sun's share, how sure a place must be
  eyeGain: f32, eyePad0: f32, eyePad1: f32, eyePad2: f32,
`;
export const LOOK_WORDS = 28;
export const EYE_ON_WORD = 12;   // eyeOn's place among them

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
// the naked-eye mode: the glow grid has ${EYE_MARGIN} cells beyond each edge of the screen; a cell holds the light of
// the stars in it, times this
const EYE_MARGIN = ${EYE_MARGIN}.0;
const EYE_SCALE = 65536.0;
fn eyeMag(flux: f32) -> f32 { return -1.0857362 * log(max(flux, 1e-30)); }   // flux 1 is magnitude 0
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

// the naked-eye mode's glow. The splat pass has added the faint stars' light to the grid's cells (whole numbers, after
// the picture's own in the light buffer); this pass blurs the grid and writes the light a pixel gets from it (floats,
// after the cells). main.ts puts the frame's uniforms before it
export const EYE_BLUR = /* wgsl */`
@group(0) @binding(1) var<storage, read_write> light: array<u32>;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= frame.eyeGw || id.y >= frame.eyeGh) { return; }
  let R = i32(ceil(frame.eyeSigma * 2.5));
  let k = 1.0 / (2.0 * frame.eyeSigma * frame.eyeSigma);
  var sum = 0.0; var all = 0.0;
  for (var dy = -R; dy <= R; dy++) {
    let y = i32(id.y) + dy;
    if (y < 0 || y >= i32(frame.eyeGh)) { continue; }
    for (var dx = -R; dx <= R; dx++) {
      let x = i32(id.x) + dx;
      if (x < 0 || x >= i32(frame.eyeGw)) { continue; }
      let w = exp(-f32(dx * dx + dy * dy) * k);
      sum += w * f32(light[frame.eyeBase + u32(y) * frame.eyeGw + u32(x)]);
      all += w;
    }
  }
  // the light of one pixel: a cell's light over the pixels in it
  let px = sum / all * frame.eyeGain / (EYE_SCALE * frame.eyeCell * frame.eyeCell);
  light[frame.eyeBase + frame.eyeGw * frame.eyeGh + id.y * frame.eyeGw + id.x] = bitcast<u32>(px);
}
`;
// for the tone pass: the glow's light at a pixel (pos: the fragment's position), read between the four cells round it
export const EYE_TONE = /* wgsl */`
fn eyeGlowAt(pos: vec2f) -> f32 {
  let g = (pos - 0.5) / frame.eyeCell + (EYE_MARGIN - 0.5);
  let c = clamp(floor(g), vec2f(0.0), vec2f(f32(frame.eyeGw) - 2.0, f32(frame.eyeGh) - 2.0)); let f = clamp(g - c, vec2f(0.0), vec2f(1.0));
  let k = frame.eyeBase + frame.eyeGw * frame.eyeGh + u32(c.y) * frame.eyeGw + u32(c.x);
  let a = bitcast<f32>(light[k]); let b = bitcast<f32>(light[k + 1u]);
  let d = bitcast<f32>(light[k + frame.eyeGw]); let e = bitcast<f32>(light[k + frame.eyeGw + 1u]);
  return mix(mix(a, b, f.x), mix(d, e, f.x), f.y);
}
// a smooth dark glow shows steps in eight bits: a little noise under one step hides them
fn eyeDither(pos: vec2f) -> f32 {
  return (fract(52.9829189 * fract(dot(pos, vec2f(0.06711056, 0.00583715)))) - 0.5) / 255.0;
}
`;
/** The words the light buffer needs after the picture's own, for the glow grid at its finest (cells and blurred cells). */
export function eyeWords(W: number, H: number, dpr: number) {
  return 2 * (Math.ceil(W / (3 * dpr)) + 2 * EYE_MARGIN) * (Math.ceil(H / (3 * dpr)) + 2 * EYE_MARGIN);
}

export function createLook() {
  const params = new URLSearchParams(location.search);
  const asked = (params.get("look") ?? "A").toLowerCase();
  let take = TAKES.find((t) => t.key.toLowerCase() === asked) ?? TAKES[1];
  let eye = params.has("eye");   // the naked-eye mode: on top of take B only
  if (eye) take = TAKES.find((t) => t.key === "B")!;
  if (Number(params.get("glow")) > 0) EYE.gain = Number(params.get("glow"));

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
  // the Sun's share in the mode, by the camera's distance from it in parsecs: none near it, all of it far enough out
  const sunShare = (camDist: number) => { const t = Math.min(1, Math.max(0, (camDist - EYE.sunFrom) / (EYE.sunTo - EYE.sunFrom))); return t * t * (3 - 2 * t); };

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
    /** The exposure the mode draws with, or null when it is off: the Sun's own wherever the camera is. */
    eyeExposure: () => eye ? EYE.exposure : null,
    /** In the mode the Sun is not drawn up close (star.ts) while the camera is near it. */
    eyeHidesSun: (camDist: number) => eye && sunShare(camDist) < 1,
    // the words of the frame's uniforms, from word `at` on: the take's, then the mode's. Returns the glow grid's size
    // when the mode draws this frame (blocked: a map has the stars' colours, the mode waits)
    write(f: Float32Array, u: Uint32Array, at: number, env: EyeEnv): { gw: number; gh: number } | null {
      const dpr = env.dpr;
      // the point is as wide in CSS pixels on every screen, and never so narrow in the screen's own pixels that it
      // flickers as it moves across them (a half-height width of 1.9 pixels at the least)
      const half = Math.sqrt(1 - 0.5 ** (1 / take.pow));           // the half-height radius over R
      const R = Math.max(take.R * dpr, 0.95 / half), area = Math.PI * R * R / (take.pow + 1);
      u[at] = take.id; f[at + 1] = R; f[at + 2] = take.knee;
      f[at + 3] = Math.log(area / take.knee) / Math.log(take.white / take.knee);   // so the point is white at take.white
      f[at + 4] = take.cap; f[at + 5] = dpr; f[at + 6] = take.glare; f[at + 7] = take.glareR;
      f[at + 8] = take.bead; f[at + 9] = take.step; f[at + 10] = take.beadMax; f[at + 11] = take.pow;
      // the glow's grid: the blur is a fixed angle on the sky, two cells of the grid (fewer where that would make
      // the cells smaller than three CSS pixels)
      const on = eye && take.key === "B" && !env.blocked, o = at + 12;
      const sigmaPx = EYE.blur * Math.PI / 180 * env.H / 2 / env.tanHalf;
      const cell = Math.max(3 * dpr, sigmaPx / 2);
      const gw = Math.ceil(env.W / cell) + 2 * EYE_MARGIN, gh = Math.ceil(env.H / cell) + 2 * EYE_MARGIN;
      u[o] = on ? 1 : 0; u[o + 1] = gw; u[o + 2] = gh; u[o + 3] = env.W * env.H * 3;
      f[o + 4] = cell; f[o + 5] = Math.min(2, Math.max(1, sigmaPx / cell)); f[o + 6] = EYE.limit; f[o + 7] = EYE.full;
      f[o + 8] = EYE.tint0; f[o + 9] = EYE.tint1; f[o + 10] = sunShare(env.camDist); f[o + 11] = EYE.sure;
      // how much sky a pixel gathers differs with the screen's pixel ratio, the window's size and the zoom: evened
      // out, so the same sky glows as brightly everywhere. The measure: the atlas's faint stars as a 900 CSS pixel
      // tall, 60 degree view shows them on a pixel-ratio 2 screen (1,558.8 pixels a radian)
      f[o + 12] = EYE.gain * (env.H / 2 / env.tanHalf / 1558.8) ** 2; f[o + 13] = 0; f[o + 14] = 0; f[o + 15] = 0;
      return on ? { gw, gh } : null;
    },
  };
}
