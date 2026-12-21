// 1.2 (#58, #59): the solar system. The eight planets where JPL's orbit elements put them today, their orbits, each
// planet up close as a sphere wearing NASA's own map of it; Voyager 1 and 2 and New Horizons, and the two points where
// the Voyagers crossed the heliopause. Positions are fixed when the page opens (a planet moves a few of its own widths
// an hour, which would drift under a camera parked beside it).
import { AU_PC, KM_PC, LIGHT_HOUR_AU, PLANETS, PROBES, CROSSINGS, julian, planetPc, orbitPc, bodyAxes, probePc,
  probeKmS, eclAuToGalPc, type V3, type Planet } from "./ephem";
import { MOON_KM, MOON_SHARE, moonPc, moonOrbitPc, moonAxes } from "./moon";
import type { Op } from "./overlay";
import type { MarkerLabel } from "./structures";
import { toLens, covers, box, ellipse, polygon, outline, type Lens } from "./silhouette";
import earthUrl from "./planets/earth.jpg?url";
import moonUrl from "./planets/moon.jpg?url";
import mercuryUrl from "./planets/mercury.jpg?url";
import marsUrl from "./planets/mars.jpg?url";
import jupiterUrl from "./planets/jupiter.jpg?url";
import saturnUrl from "./planets/saturn.jpg?url";
import neptuneUrl from "./planets/neptune.jpg?url";

const len3 = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// NASA's maps, one per planet; Venus and Uranus show no markings in visible light, so they are their colour
// (what Venus's cloud tops and Uranus's haze look like to Mariner 10 and Voyager 2)
const MAPS: Record<string, string | null> = {
  Mercury: mercuryUrl, Venus: null, Earth: earthUrl, Moon: moonUrl, Mars: marsUrl, Jupiter: jupiterUrl, Saturn: saturnUrl, Uranus: null, Neptune: neptuneUrl,
};
export const MAP_CREDITS: [string, string][] = [
  ["Mercury", "MESSENGER global mosaic, PIA16298 (NASA/Johns Hopkins University Applied Physics Laboratory/Carnegie Institution of Washington)"],
  ["Earth", "Blue Marble Next Generation, December (NASA Earth Observatory, Reto Stöckli)"],
  ["Moon", "CGI Moon Kit (NASA's Scientific Visualization Studio), from Lunar Reconnaissance Orbiter images"],
  ["Mars", "NASA 3D Resources, Mars (Viking colour mosaic)"],
  ["Jupiter", "Cassini's map of Jupiter, PIA07782 (NASA/JPL/Space Science Institute)"],
  ["Saturn", "NASA 3D Resources, Saturn, its colour toned down toward Cassini's true-colour views"],
  ["Neptune", "NASA 3D Resources, Neptune (after Voyager 2)"],
  ["Venus, Uranus", "a plain colour: in visible light Venus's clouds and Uranus's haze show almost no markings"],
];

// Saturn's rings, inner and outer edge of each (km, from the planet's centre) and how much light each stops
const SATURN_RINGS: [number, number, number][] = [[74658, 92000, 0.12], [92000, 117580, 0.85], [117580, 122170, 0.08], [122170, 136775, 0.55]];
const RING_OUT = 136775 / 58232;

const crossName = (c: { probe: string }) => `Heliopause, ${c.probe}`;
export type SolarHit = { kind: "planet" | "probe" | "crossing"; i: number };
type Ctx = {
  device: GPUDevice; format: GPUTextureFormat;
  camPos: () => V3; basis: () => { f: V3; r: V3; u: V3 }; fov: () => number;
  width: () => number; height: () => number;   // CSS pixels
  pixels: () => [number, number];               // the canvas in device pixels
  fly: (target: V3, at: number) => void; face: (target: V3) => void;
  nudge: (target: V3) => void;                  // keep it clear of a phone's low panel
  star: () => { rel: V3; R: number; d: number; px: number } | null;   // the star drawn up close (#69), from the camera
  onPick: () => void;   // a solar object was picked: close the star card and the structure panel
  tag: HTMLElement;     // the small card beside a picked star; a picked planet gets the same one
};

const SHADER = /* wgsl */`
struct Ball {
  centre: vec3f, kind: f32,        // camera to the centre, in the ball's radii; kind 0 a sphere, 1 with Saturn's rings, 2 the Earth
  bx: vec3f, layer: f32,           // the body's axes in the atlas frame; layer: its map, or -1 for a plain colour
  by: vec3f, sat: f32,             // sat: how much colour to keep from the map (Saturn's is toned down)
  bz: vec3f, pad0: f32,
  sun: vec3f, pad1: f32,           // toward the Sun, from the ball
  colour: vec3f, pad2: f32,
  rect: vec4f,                     // the quad on screen, in clip space: x0, y0, x1, y1
};
struct View { r: vec4f, u: vec4f, f: vec4f, screen: vec4f };   // camera axes; screen: width, height, tan(fov/2), aspect
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> balls: array<Ball>;
@group(0) @binding(2) var maps: texture_2d_array<f32>;
@group(0) @binding(3) var samp: sampler;

struct VOut { @builtin(position) pos: vec4f, @location(0) @interpolate(flat) id: u32 };
@vertex fn vs(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> VOut {
  let c = array<vec2f, 6>(vec2f(0, 0), vec2f(1, 0), vec2f(0, 1), vec2f(0, 1), vec2f(1, 0), vec2f(1, 1))[v];
  let b = balls[i];
  var o: VOut;
  o.pos = vec4f(mix(b.rect.x, b.rect.z, c.x), mix(b.rect.y, b.rect.w, c.y), 0.0, 1.0);
  o.id = i;
  return o;
}
const PI = 3.14159265;
fn ringAlpha(r: f32) -> f32 {
  ${SATURN_RINGS.map(([a, b, k]) => `if (r >= ${(a / 58232).toFixed(5)} && r < ${(b / 58232).toFixed(5)}) { return ${k.toFixed(2)}; }`).join("\n  ")}
  return 0.0;
}
fn lin(c: vec3f) -> vec3f { return pow(c, vec3f(2.2)); }
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let b = balls[in.id];
  let ndc = vec2f(in.pos.x / view.screen.x * 2.0 - 1.0, 1.0 - in.pos.y / view.screen.y * 2.0);
  let d = normalize(view.f.xyz + ndc.x * view.screen.z * view.screen.w * view.r.xyz + ndc.y * view.screen.z * view.u.xyz);
  let c = b.centre;
  // the sphere
  let bb = dot(d, c);
  let disc = bb * bb - (dot(c, c) - 1.0);
  var ts = 1e30;
  var col = vec4f(0.0);
  if (disc > 0.0) {
    let t = bb - sqrt(disc);
    if (t > 0.0) {
      ts = t;
      let n = d * t - c;
      let nb = vec3f(dot(n, b.bx), dot(n, b.by), dot(n, b.bz));
      var albedo = b.colour;
      if (b.layer >= 0.0) {
        let lon = atan2(nb.y, nb.x);
        let lat = asin(clamp(nb.z, -1.0, 1.0));
        let uv = vec2f(fract(lon / (2.0 * PI) + 0.5), 0.5 - lat / PI);
        let tx = textureSampleLevel(maps, samp, uv, i32(b.layer), 0.0).rgb;
        let g = dot(tx, vec3f(0.299, 0.587, 0.114));
        albedo = mix(vec3f(g) * b.colour / max(dot(b.colour, vec3f(0.299, 0.587, 0.114)), 1e-3), tx, b.sat);
      }
      let lit = max(dot(n, b.sun), 0.0);
      // the shadow of Saturn's rings on the planet, roughly: light reaching this point through the ring plane
      var through = 1.0;
      if (b.kind > 0.5 && b.kind < 1.5) {
        let s = dot(b.sun, b.bz);
        if (abs(s) > 1e-4) {
          let k = -dot(n, b.bz) / s;
          if (k > 0.0) { let q = n + b.sun * k; through = 1.0 - ringAlpha(length(q)); }
        }
      }
      var lc = lin(albedo) * (lit * through * 1.15 + 0.0015);
      // the Earth's air: the map's oceans are near black, seen from space they are blue, more so toward the limb
      if (b.kind > 1.5) { lc += vec3f(0.012, 0.035, 0.11) * lit * (1.0 + 2.0 * pow(1.0 - max(dot(n, -d), 0.0), 2.0)); }
      col = vec4f(pow(lc, vec3f(1.0 / 2.2)), 1.0);
    }
  }
  // Saturn's rings, in front of or behind the planet
  if (b.kind > 0.5 && b.kind < 1.5) {
    let dn = dot(d, b.bz);
    if (abs(dn) > 1e-6) {
      let t = dot(c, b.bz) / dn;
      if (t > 0.0) {
        let p = d * t - c;
        let a = ringAlpha(length(p));
        if (a > 0.0) {
          // the planet's shadow on the rings
          let pb = dot(p, b.sun);
          let pc = dot(p, p) - 1.0;
          let sd = pb * pb - pc;
          let shade = select(1.0, 0.06, sd > 0.0 && -pb - sqrt(sd) > 0.0);
          let lit = (0.25 + 0.75 * abs(dot(b.sun, b.bz))) * shade;
          let rc = vec4f(pow(lin(vec3f(0.84, 0.78, 0.64)) * lit, vec3f(1.0 / 2.2)) * a, a);
          if (t < ts) { col = rc + col * (1.0 - a); } else if (col.a == 0.0) { col = rc; }
        }
      }
    }
  }
  if (col.a <= 0.0) { discard; }
  return col;
}`;

export function createSolar(ctx: Ctx) {
  const jd = julian(Date.now());
  // round: the middle of its orbit; a: the orbit's size, parsecs; from: how wide the orbit is on screen (CSS pixels)
  // before the body and its orbit show
  type Body = { p: Pick<Planet, "name" | "radiusKm" | "colour" | "periodYr" | "dayHours">; pos: V3; Rpc: number;
    axes: { x: V3; y: V3; z: V3 }; orbit: V3[]; round: V3; a: number; from: number };
  const planets: Body[] = PLANETS.map((p) => ({ p, pos: planetPc(p, jd), Rpc: p.radiusKm * KM_PC, axes: bodyAxes(p, jd), orbit: orbitPc(p, jd),
    round: [0, 0, 0], a: p.el[0] * AU_PC, from: 18 }));
  // the Moon, last. JPL's elements place the point the Earth and the Moon swing round, so the Earth sits a little off it
  const EARTH = PLANETS.findIndex((p) => p.name === "Earth"), MOON = PLANETS.length;
  {
    const E = planets[EARTH], m = moonPc(jd);
    E.pos = E.pos.map((v, i) => v - m[i] * MOON_SHARE) as V3;
    const at = (v: V3) => v.map((x, i) => x + E.pos[i]) as V3;
    planets.push({ p: { name: "Moon", radiusKm: MOON_KM, colour: [176, 172, 166], periodYr: 27.3217 / 365.25, dayHours: 27.3217 * 24 },
      pos: at(m), Rpc: MOON_KM * KM_PC, axes: moonAxes(jd), orbit: moonOrbitPc(jd).map(at), round: E.pos, a: 384400 * KM_PC, from: 40 });
  }
  const probes = PROBES.map((p) => ({ p, pos: probePc(p, jd) }));
  const crossings = CROSSINGS.map((c) => ({ c, pos: eclAuToGalPc(c.pos) }));
  let picked: SolarHit | null = null, more = false;
  // where the picked one is on screen, and how far out its ring reaches
  let at: { x: number; y: number; r: number } | null = null;

  // ---------- the GPU side: one quad per planet near enough to show a disc ----------
  const { device } = ctx;
  const mod = device.createShaderModule({ code: SHADER });
  const pipe = device.createRenderPipeline({
    layout: "auto",
    vertex: { module: mod, entryPoint: "vs" },
    fragment: { module: mod, entryPoint: "fs", targets: [{ format: ctx.format, blend: {
      color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
      alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" } } }] },
    primitive: { topology: "triangle-list" },
  });
  const viewBuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const BALL = 112;   // bytes per Ball
  const ballBuf = device.createBuffer({ size: BALL * planets.length, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  const withMap = planets.map((P) => P.p.name).filter((n) => MAPS[n]);
  const MW = 1024, MH = 512;
  const tex = device.createTexture({ size: [MW, MH, withMap.length], format: "rgba8unorm",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
  const samp = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "repeat" });
  const bg = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [
    { binding: 0, resource: { buffer: viewBuf } }, { binding: 1, resource: { buffer: ballBuf } },
    { binding: 2, resource: tex.createView({ dimension: "2d-array" }) }, { binding: 3, resource: samp }] });
  // the maps load the first time a planet is near enough to show a disc, not with the page
  const loaded = new Set<string>();
  let loading = false;
  async function loadMaps() {
    if (loading) return; loading = true;
    await Promise.all(withMap.map(async (name, layer) => {
      try {
        const img = await createImageBitmap(await (await fetch(MAPS[name]!)).blob(), { resizeWidth: MW, resizeHeight: MH });
        device.queue.copyExternalImageToTexture({ source: img }, { texture: tex, origin: [0, 0, layer] }, [MW, MH]);
        loaded.add(name);
      } catch { /* the planet stays its plain colour */ }
    }));
  }

  // how many CSS pixels a ball of radius R at camera distance d covers, as a radius
  const pxRadius = (R: number, d: number) => {
    const s = Math.min(R / Math.max(d, 1e-30), 0.999);
    return s / Math.sqrt(1 - s * s) / Math.tan(ctx.fov() / 2) * ctx.height() / 2;
  };
  function lens(): Lens {
    const { r, u, f } = ctx.basis(), w = ctx.width(), h = ctx.height();
    return { r, u, f, w, h, focal: h / 2 / Math.tan(ctx.fov() / 2) };
  }
  // Saturn's outline takes its rings in
  const outer = (P: (typeof planets)[number]) => P.Rpc * (P.p.name === "Saturn" ? RING_OUT : 1);
  let drawCount = 0, beyond = 0;   // beyond: how many of them lie farther than the star drawn up close
  // before the frame's render pass: which planets show a disc, and their quads
  function update() {
    const cam = ctx.camPos(), L = lens(), { r, u, f, w: W, h: H } = L;
    const th = Math.tan(ctx.fov() / 2), aspect = W / Math.max(1, H);
    const data = new ArrayBuffer(BALL * planets.length), fl = new Float32Array(data);
    let n = 0; beyond = 0;
    const star = ctx.star();
    // farthest first, so the Moon passes in front of the Earth and behind it
    const order = planets.map((P) => { const rel = sub3(P.pos, cam); return { P, rel, d: len3(rel) }; }).sort((a, b) => b.d - a.d);
    for (const { P, rel, d } of order) {
      if (pxRadius(outer(P), d) < 1.5 || d < P.Rpc * 1.0001) continue;
      // the quad: the box round the outline (the shader cuts the disc)
      const q = box(L, toLens(L, rel), outer(P));
      if (!q) continue;
      if (!loading && withMap.length) loadMaps();
      const rect = [q[0] / W * 2 - 1, 1 - q[3] / H * 2, q[2] / W * 2 - 1, 1 - q[1] / H * 2];
      const o = n * BALL / 4, k = 1 / P.Rpc, sun = len3(P.pos) > 0 ? P.pos.map((v) => -v / len3(P.pos)) : [0, 0, 1];
      const layer = withMap.indexOf(P.p.name);
      fl.set([rel[0] * k, rel[1] * k, rel[2] * k, P.p.name === "Saturn" ? 1 : P.p.name === "Earth" ? 2 : 0], o);
      fl.set([...P.axes.x, layer >= 0 && loaded.has(P.p.name) ? layer : -1], o + 4);
      fl.set([...P.axes.y, P.p.name === "Saturn" ? 0.45 : 1], o + 8);
      fl.set([...P.axes.z, 0], o + 12);
      fl.set([...sun, 0], o + 16);
      fl.set([...P.p.colour.map((c) => c / 255), 0], o + 20);
      fl.set(rect, o + 24);
      n++;
      if (star && d > star.d) beyond = n;
    }
    drawCount = n;
    if (!n) return;
    device.queue.writeBuffer(ballBuf, 0, data, 0, n * BALL);
    const [pw, ph] = ctx.pixels();
    device.queue.writeBuffer(viewBuf, 0, new Float32Array([...r, 0, ...u, 0, ...f, 0, pw, ph, th, aspect]));
  }
  // in the frame's render pass, after the stars: the ones behind the star drawn up close, then (over it) the others
  function draw(rp: GPURenderPassEncoder, side: "far" | "near") {
    const first = side === "far" ? 0 : beyond, count = side === "far" ? beyond : drawCount - beyond;
    if (!count) return;
    rp.setPipeline(pipe); rp.setBindGroup(0, bg); rp.draw(6, count, 0, first);
  }

  // ---------- the overlay: orbits, dots for planets too small to show a disc, the probes, the crossings ----------
  const css = (c: number[], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  let marks: { hit: SolarHit; x: number; y: number }[] = [];
  // the discs on screen: the overlay paints nothing inside them, and what lies behind one is not marked
  type Hole = { i: number; c: V3; R: number; d: number; poly: [number, number][]; ring?: [number, number][] };
  let holes: Hole[] = [], eye: Lens = lens();
  const hidden = (q: [number, number], d: number) => holes.some((h) => h.d < d && covers(eye, h.c, h.R, q[0], q[1], 2));
  function ops(project: (p: V3) => [number, number] | null, path: (pts: V3[]) => string, labels: MarkerLabel[]): Op[] {
    const out: Op[] = [];
    marks = [];
    const cam = ctx.camPos(), dSun = len3(cam), H = ctx.height();
    const focal = H / 2 / Math.tan(ctx.fov() / 2);
    holes = []; eye = lens();
    for (const [i, P] of planets.entries()) {
      const rel = sub3(P.pos, cam), d = len3(rel), c = toLens(eye, rel);
      if (pxRadius(P.Rpc, d) < 2.5 || !box(eye, c, outer(P))) continue;
      const h: Hole = { i, c, R: P.Rpc, d, poly: polygon(eye, outline(eye, c, P.Rpc, 0.6)) };
      // Saturn's rings hide what lies behind them too
      if (P.p.name === "Saturn") {
        const x = toLens(eye, P.axes.x), y = toLens(eye, P.axes.y), R = P.Rpc * RING_OUT;
        h.ring = polygon(eye, Array.from({ length: 180 }, (_, k) => { const g = k / 90 * Math.PI, cg = Math.cos(g) * R, sg = Math.sin(g) * R;
          return [0, 1, 2].map((j) => c[j] + x[j] * cg + y[j] * sg) as V3; }));
      }
      holes.push(h);
    }
    // the star drawn up close hides what lies behind it too, and is no planet: i is -1
    const star = ctx.star();
    if (star && star.px > 2.5) { const c = toLens(eye, star.rel); if (box(eye, c, star.R)) holes.push({ i: -1, c, R: star.R, d: star.d, poly: polygon(eye, outline(eye, c, star.R, 0.6)) }); }
    // an orbit shows once it is more than a few dozen pixels across; each planet with it
    for (const [i, P] of planets.entries()) {
      const span = P.a / Math.max(len3(sub3(P.round, cam)), 1e-30) * focal;
      if (span < P.from) continue;
      const fade = Math.min(1, (span - P.from) / 30);
      const sel = picked?.kind === "planet" && picked.i === i;
      const line = { stroke: `rgba(255,255,255,${(sel ? 0.45 : 0.24) * fade})`, width: sel ? 1.2 : 1 };
      if (i !== MOON) out.push({ t: "path", d: path(P.orbit), ...line });
      else {
        // the near half of the Moon's orbit passes in front of the Earth, the far half behind it
        const dE = len3(sub3(P.round, cam)), near = P.orbit.map((v) => len3(sub3(v, cam)) < dE);
        for (const side of [true, false]) {
          let d = "", run: V3[] = [];
          for (let k = 0; k < P.orbit.length; k++) {
            if (near[k] === side) { if (!run.length && k) run.push(P.orbit[k - 1]); run.push(P.orbit[k]); }
            else if (run.length) { d += path(run); run = []; }
          }
          d += path(run);
          out.push({ t: "path", d, ...line, front: side ? dE * (1 - 1e-9) : undefined });
        }
      }
      const q = project(P.pos); if (!q) continue;
      const relP = sub3(P.pos, cam), dc = len3(relP), disc = pxRadius(P.Rpc, dc);
      if (hidden(q, dc)) continue;
      if (disc < 2.5) out.push({ t: "circle", x: q[0], y: q[1], r: 2.6, fill: css(P.p.colour, 0.95 * fade), front: true });
      // the name sits up and to the right, just off the disc (off its ring when it is picked)
      const e = disc > 2.5 ? ellipse(eye, toLens(eye, relP), P.Rpc) : null, off = sel ? 14 : 5;
      const lx = e ? e.x + (Math.max(e.rx, e.ry) + off) * 0.72 : q[0] + 6, ly = e ? e.y - (Math.min(e.rx, e.ry) + off) * 0.72 : q[1] - 6;
      labels.push({ text: P.p.name, x: lx, y: ly, prio: 420 - i, fill: css(P.p.colour.map((c) => Math.round(c * 0.5 + 128)), 0.9 * fade), size: 12, front: true });
      marks.push({ hit: { kind: "planet", i }, x: q[0], y: q[1] });
    }
    // the probes and the heliopause crossings, once they stand clear of the Sun
    const sunQ = project([0, 0, 0]);
    // out to 1,500 AU, so they are gone by the time the view is out among the stars
    const inside = dSun < 1500 * AU_PC, sunOff = Math.max(9, pxRadius(2.2546e-8, dSun) * 0.72 + 6);
    if (sunQ && inside && dSun > 0.02 * AU_PC && !hidden(sunQ, dSun)) labels.push({ text: "Sun", x: sunQ[0] + sunOff, y: sunQ[1] - sunOff + 1, prio: 430, fill: "rgba(255,225,170,0.85)", size: 12, front: true });
    const clear = (q: [number, number]) => !sunQ || Math.hypot(q[0] - sunQ[0], q[1] - sunQ[1]) > 14;
    if (inside) {
      for (const [i, C] of crossings.entries()) {
        const q = project(C.pos); if (!q || !clear(q) || hidden(q, len3(sub3(C.pos, cam)))) continue;
        // the stretch of each Voyager's path since its crossing: dashed
        const P = probes.find((p) => p.p.name === C.c.probe)!;
        out.push({ t: "path", d: path([C.pos, P.pos]), stroke: "rgba(255,255,255,0.45)", dash: [3, 4] });
        out.push({ t: "circle", x: q[0], y: q[1], r: 4.5, stroke: "rgba(255,255,255,0.75)", width: 1.2, front: true });
        labels.push({ text: "Heliopause", x: q[0] + 8, y: q[1] + 14, prio: 380 - i, fill: "rgba(220,220,220,0.8)", size: 11, front: true });
        marks.push({ hit: { kind: "crossing", i }, x: q[0], y: q[1] });
      }
      for (const [i, P] of probes.entries()) {
        const q = project(P.pos); if (!q || !clear(q) || hidden(q, len3(sub3(P.pos, cam)))) continue;
        const s = 4;
        out.push({ t: "path", d: `M${q[0]} ${q[1] - s}L${q[0] + s} ${q[1]}L${q[0]} ${q[1] + s}L${q[0] - s} ${q[1]}Z`, fill: "rgba(255,255,255,0.95)", front: true });
        labels.push({ text: P.p.name, x: q[0] + 8, y: q[1] - 6, prio: 400 - i, fill: "rgba(240,240,240,0.9)", size: 12, front: true });
        marks.push({ hit: { kind: "probe", i }, x: q[0], y: q[1] });
      }
    }
    // the picked one, ringed like a picked star
    at = null;
    if (picked) {
      const p = posOf(picked), q = project(p);
      if (q) {
        // round a disc the ring follows its outline; from so close that the outline leaves the view there is none
        const P = picked.kind === "planet" ? planets[picked.i] : null, e = P ? ellipse(eye, toLens(eye, sub3(p, cam)), outer(P)) : null;
        const white = { stroke: "rgba(255,255,255,0.7)", width: 1.2, front: !hidden(q, len3(sub3(p, cam))) };
        at = e && e.ry > 2.5 ? { x: e.x, y: e.y, r: Math.max(e.rx, e.ry) + 10 } : { x: q[0], y: q[1], r: P && !e ? H : 12 };
        if (P && !e) { /* right on it: no ring */ }
        else if (e && e.ry > 2.5) out.push({ t: "ellipse", x: e.x, y: e.y, rx: e.rx + 10, ry: e.ry + 10, ang: e.ang, ...white });
        else out.push({ t: "circle", x: q[0], y: q[1], r: 12, ...white });
      }
    }
    return out;
  }

  // ---------- picking and the card ----------
  const posOf = (h: SolarHit): V3 => h.kind === "planet" ? planets[h.i].pos : h.kind === "probe" ? probes[h.i].pos : crossings[h.i].pos;
  const infoEl = document.getElementById("sinfo")!;
  const fmt = (v: number, d = 1) => v.toLocaleString("en", { minimumFractionDigits: d, maximumFractionDigits: d });
  const sig = (v: number, n = 3) => Number(v.toPrecision(n)).toLocaleString("en", { maximumFractionDigits: 12 });
  function lightTime(au: number) {
    const h = au / LIGHT_HOUR_AU;
    return h < 1 ? `${fmt(h * 60, 1)} light-minutes` : `${fmt(h, 1)} light-hours`;
  }
  const row = (k: string, v: string) => `<div class="sh-v"><span>${k}</span><b>${v}</b></div>`;
  const FLY = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="1.6" fill="currentColor"/><path d="M8 0v3M8 13v3M0 8h3M13 8h3"/></svg>`;
  function cardHtml(h: SolarHit) {
    const au = len3(posOf(h)) / AU_PC;
    let dot = "#fff", title = "", sub = "", rows = "", how = "", src = "";
    if (h.kind === "planet" && h.i === MOON) {
      const P = planets[MOON], km = len3(sub3(P.pos, planets[EARTH].pos)) / KM_PC;
      dot = css(P.p.colour, 1); title = P.p.name; sub = "The Earth's moon";
      rows = row("From the Earth today", `${Math.round(km).toLocaleString("en")} km`) + row("Light takes", `${fmt(km / 299792.458, 1)} seconds`) +
        row("Radius", `${P.p.radiusKm.toLocaleString("en", { maximumFractionDigits: 0 })} km`) + row("Once round the Earth", "27.3 days");
      how = "Placed for today from the theory of its orbit. It turns once each time round, so the same side always faces the Earth. Up close, NASA's map of it.";
      src = `J. Meeus, Astronomical Algorithms, after the lunar theory ELP-2000/82. Map: ${MAP_CREDITS.find(([n]) => n === "Moon")![1]}`;
    } else if (h.kind === "planet") {
      const P = planets[h.i].p;
      dot = css(P.colour, 1); title = P.name; sub = "Planet";
      rows = row("From the Sun", `${fmt(au, au < 10 ? 2 : 1)} AU`) + row("Light takes", lightTime(au).replace(/^/, "")) +
        row("Radius", `${P.radiusKm.toLocaleString("en", { maximumFractionDigits: 0 })} km`) +
        row("A year", P.periodYr < 2 ? `${Math.round(P.periodYr * 365.25)} days` : `${fmt(P.periodYr, 1)} years`) +
        row("A day", `${Math.abs(P.dayHours) < 48 ? `${fmt(Math.abs(P.dayHours), 1)} hours` : `${Math.round(Math.abs(P.dayHours) / 24)} days`}${P.dayHours < 0 ? ", turning backward" : ""}`);
      how = "Placed for today from JPL's orbit elements. Up close, NASA's map of it.";
      src = `JPL, Approximate Positions of the Planets (Standish), valid 1800 to 2050. Map: ${MAP_CREDITS.find(([n]) => n.includes(P.name))?.[1] ?? ""}`;
    } else if (h.kind === "probe") {
      const P = probes[h.i].p;
      title = P.name; sub = "Spacecraft";
      rows = row("From the Sun", `${fmt(au, 1)} AU`) + row("Light takes", lightTime(au)) +
        row("Speed", `${fmt(probeKmS(P), 1)} km/s`) + row("Launched", P.launched);
      how = "Where JPL tracked it on 20 December 2026, moved on at its measured speed.";
      src = `JPL Horizons, spacecraft ${P.id}`;
    } else {
      const C = crossings[h.i].c;
      title = "Heliopause"; sub = `Where ${C.probe} crossed it`;
      rows = row("From the Sun", `${fmt(au, 1)} AU`) + row("Crossed", C.date);
      how = "Where the Sun's wind gives way to the gas between the stars. Measured at two points only, so no surface is drawn.";
      src = `${C.ref}; position from JPL Horizons`;
    }
    return `<button class="x" title="Close (Esc)" data-solar>×</button><div class="sh-head"><span class="dot" style="background:${dot}"></span><div><h2>${title}</h2><div class="sh-sub">${sub}</div></div></div>` +
      `<div class="sh-rows">${rows}</div><h3>How it is drawn</h3><p class="dim">${how}</p><h3>Source</h3><p class="dim">${src}</p>` +
      `<div class="btns"><button class="fly" title="Fly to it (or double-click it)">${FLY}<span>Fly there</span></button></div>`;
  }
  // the small card beside it, as a star has: what it is, how far, one or two facts, More and the fly button
  function tagHtml(h: SolarHit) {
    const au = len3(posOf(h)) / AU_PC, far = `${fmt(au, au < 10 ? 2 : 1)} AU from the Sun`;
    const km = (r: number) => `${r.toLocaleString("en", { maximumFractionDigits: 0 })} km`;
    let dot = "", title = "", kind = "", lines: string[] = [];
    if (h.kind === "planet") {
      const P = planets[h.i].p, moon = h.i === MOON;
      dot = `<span class="dot" style="background:${css(P.colour, 1)}"></span>`; title = P.name; kind = moon ? "The Earth's moon" : "Planet";
      const e = len3(sub3(planets[MOON].pos, planets[EARTH].pos)) / KM_PC;
      lines = moon ? [`${km(e)} from the Earth`, `Light takes ${fmt(e / 299792.458, 1)} seconds`] : [far, `Light takes ${lightTime(au).replace("light-", "")}`];
      lines.push(`Radius ${km(P.radiusKm)}`);
    } else if (h.kind === "probe") {
      const P = probes[h.i].p;
      title = P.name; kind = "Spacecraft"; lines = [far, `Light takes ${lightTime(au).replace("light-", "")}`, `${fmt(probeKmS(P), 1)} km/s`];
    } else {
      const C = crossings[h.i].c;
      title = "Heliopause"; kind = `Where ${C.probe} crossed it`; lines = [far, C.date];
    }
    return `<button class="x" title="Close">×</button><div class="t1">${dot}<b>${title}</b></div><div class="t2 dimmer">${kind}</div>` +
      lines.map((l) => `<div class="t2">${l}</div>`).join("") +
      `<div class="tagbtns"><button class="more">More</button><button class="fly" title="Fly to it (or double-click it)">${FLY}</button></div>`;
  }
  // the small card, or after More the full panel in its place; never both, like a star's card and sheet
  function show() {
    if (!picked) return;
    const el = more ? infoEl : ctx.tag;
    if (more) ctx.tag.className = "ui hidden"; else hidePanel();
    if (more) el.classList.remove("hidden"); else el.className = "ui";
    el.innerHTML = more ? cardHtml(picked) : tagHtml(picked);
    el.querySelector<HTMLButtonElement>(".x")!.onclick = () => release();
    el.querySelector<HTMLButtonElement>(".fly")!.onclick = () => fly();
    const b = el.querySelector<HTMLButtonElement>(".more");
    if (b) b.onclick = () => { more = true; show(); if (picked) ctx.nudge(posOf(picked)); };
  }
  function select(h: SolarHit) { ctx.onPick(); picked = h; more = false; show(); }
  // only while the panel still shows this card: a structure picked since has taken it over
  function hidePanel() { if (infoEl.querySelector("[data-solar]")) infoEl.classList.add("hidden"); }
  // how close to stop: a few radii from a planet, a little off a probe or a crossing
  // a planet (with Saturn's rings) fills about a third of the screen's narrower side, on a phone as on a desktop
  function stopDist(h: SolarHit) {
    if (h.kind !== "planet") return 0.4 * AU_PC;
    const P = planets[h.i], R = P.Rpc * (P.p.name === "Saturn" ? RING_OUT : 1);
    const half = Math.atan(Math.tan(ctx.fov() / 2) * Math.min(1, ctx.width() / Math.max(1, ctx.height())));
    return R / Math.sin(Math.atan(Math.tan(half) * 0.36));
  }
  function fly() { if (picked) ctx.fly(posOf(picked), stopDist(picked)); }
  function release() {
    const had = !!picked;
    picked = null; at = null; more = false;
    if (had) { hidePanel(); ctx.tag.className = "ui hidden"; }
    return had;
  }
  // the disc (or Saturn's rings) at a point on screen: the nearest one covering it
  function discAt(x: number, y: number): Hole | null {
    let best: Hole | null = null;
    for (const h of holes) if ((!best || h.d < best.d) && (covers(eye, h.c, h.R, x, y) || (h.ring && inPoly(h.ring, x, y)))) best = h;
    return best;
  }
  // a point on a planet's disc belongs to the planet: only something in front of it can be hit there instead
  function hitAt(x: number, y: number, r: number): SolarHit | null {
    const disc = discAt(x, y), cam = ctx.camPos();
    let best: SolarHit | null = disc && disc.i >= 0 ? { kind: "planet", i: disc.i } : null, bd = r;
    for (const m of marks) {
      const d = Math.hypot(m.x - x, m.y - y);
      if (d < bd && (!disc || len3(sub3(posOf(m.hit), cam)) < disc.d)) { bd = d; best = m.hit; }
    }
    return best;
  }
  const inPoly = (p: [number, number][], x: number, y: number) => {
    let is = false;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [ax, ay] = p[i], [bx, by] = p[j];
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) is = !is;
    }
    return is;
  };

  return {
    update, draw, ops,
    // is there a planet, a probe or a crossing under the pointer? Then nothing behind it is pointed at
    over: (x: number, y: number) => !!hitAt(x, y, 12) || discAt(x, y)?.i === -1,
    // is it the close-up star's own disc there? A click on it is the star's, not what lies behind it
    onStar: (x: number, y: number) => !hitAt(x, y, 12) && discAt(x, y)?.i === -1,
    // does a disc cover any of this box on screen? A label behind it would be cut, so it is not placed
    blocks(b: [number, number, number, number]): boolean {
      return holes.some((h) => {
        const e = ellipse(eye, h.c, h.R), cx = Math.max(b[0], Math.min(b[2], e?.x ?? 0)), cy = Math.max(b[1], Math.min(b[3], e?.y ?? 0)), my = (b[1] + b[3]) / 2;
        const pts: [number, number][] = [[cx, cy], [b[0], b[1]], [b[2], b[1]], [b[0], b[3]], [b[2], b[3]], [(b[0] + b[2]) / 2, my], [b[0], my], [b[2], my]];
        return pts.some(([x, y]) => covers(eye, h.c, h.R, x, y) || (h.ring && inPoly(h.ring, x, y)));
      });
    },
    holes: () => holes.flatMap((h) => (h.ring ? [h.poly, h.ring] : [h.poly]).map((poly) => ({ poly, d: h.d }))),
    // the distance to the nearest planet's surface, the Sun or a probe: flight speed follows it near the Sun
    nearest(p: V3): number {
      let d = len3(p);
      for (const P of planets) d = Math.min(d, Math.max(len3(sub3(P.pos, p)) - P.Rpc, P.Rpc * 0.05));
      for (const P of probes) d = Math.min(d, Math.max(len3(sub3(P.pos, p)), 1e-4 * AU_PC));
      return d;
    },
    // a click or tap at x, y (CSS pixels): true when it picked a planet, a probe or a crossing
    click(x: number, y: number, r: number): boolean {
      const h = hitAt(x, y, r);
      if (!h) return false;
      select(h); ctx.face(posOf(h));
      return true;
    },
    // a double-click on the picked one flies to it
    dblclick(x: number, y: number, r: number): boolean {
      const h = hitAt(x, y, r);
      if (!h) return false;
      if (picked && h.kind === picked.kind && h.i === picked.i) fly();
      return true;   // never handed on to what lies behind it
    },
    release,
    // pick one by name (search, headless checks): its card opens and the view turns to it
    pick(name: string, then?: "fly"): boolean {
      const i = planets.findIndex((P) => P.p.name === name), j = probes.findIndex((P) => P.p.name === name), k = CROSSINGS.findIndex((C) => crossName(C) === name);
      const h: SolarHit | null = i >= 0 ? { kind: "planet", i } : j >= 0 ? { kind: "probe", i: j } : k >= 0 ? { kind: "crossing", i: k } : null;
      if (!h) return false;
      select(h);
      if (then === "fly") fly(); else ctx.face(posOf(h));
      return true;
    },
    // the picked one on screen, for the small card's place beside it
    at: () => at,
    // names for search: the planets, then the probes, then the two crossings
    names(): { name: string; kind: string }[] { return [...planets.map((P, i) => ({ name: P.p.name, kind: i === MOON ? "The Earth's moon" : "Planet" })), ...probes.map((P) => ({ name: P.p.name, kind: "Spacecraft" })),
      ...CROSSINGS.map((C) => ({ name: crossName(C), kind: "Where it crossed out of the Sun's wind" }))]; },
    escape(): boolean { return release(); },
    pivot(): V3 | null { return picked ? posOf(picked) : null; },
    stopDist(): number { return picked ? (picked.kind === "planet" ? planets[picked.i].Rpc * (planets[picked.i].p.name === "Saturn" ? 2.6 : 1.3) : 0.01 * AU_PC) : 0; },
    // the view: above the planets' plane, far enough out to see Neptune's orbit whole
    view(aspect: number): { to: V3; lookTo: V3 } {
      const north = eclAuToGalPc([0, 0, 1]), side = eclAuToGalPc([-1, -0.35, 0]);
      const nn = len3(north), sn = len3(side);
      const a = 35 * Math.PI / 180, half = Math.atan(Math.tan(30 * Math.PI / 180) * Math.min(1, aspect));
      const dist = 33 * AU_PC / Math.tan(half) * 1.08;
      const dir: V3 = [0, 1, 2].map((k) => side[k] / sn * Math.cos(a) + north[k] / nn * Math.sin(a)) as V3;
      return { to: dir.map((v) => v * dist) as V3, lookTo: [0, 0, 0] };
    },
  };
}
