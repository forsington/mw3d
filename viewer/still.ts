// 1.4 (#100): the kept picture. The star budget limits what a device draws in one frame, not what a still picture can
// hold. While the camera rests, the stars past the budget (the pages past the cut, of tiles in view, brightest first)
// are drawn a few a frame into a picture that is kept and added to every frame's light, so left alone the picture goes
// toward every star, at the screen's own sharpness, on any device, as far as memory and the line allow. tiles.ts picks
// the pages, fades them in a batch at a time (staged) and moves a batch into the picture once in full (baked); the maps
// carry only the light of the pages in neither the cut nor the picture. How many stars a batch holds follows the GPU
// time of the picture's pass against what the frame has left of its budget.
//
// The picture holds light, at the exposure it was begun with: it is added scaled to the frame's exposure (its stars are
// faint, below the point where the star look stops being in proportion, so the scaling is exact), and a change of more
// than twice begins it again. It is stale, and fades out over a moment as a page does, when the camera moves, when the
// look, the window or the field of view changes, when a star-type map is on, and near a black hole (whose own pictures
// of the sky sharpen at rest already). Look B moves its stars every frame: it has no kept picture.
//
// Turning the head keeps it: it is shown turned with the view (each pixel read where its direction falls in the
// picture, between its four nearest pixels), and where the view has turned past its edge the maps show its pages' light
// (lightmap.ts tests each cell against the picture's view). Once the head has rested a moment, the baked pages are drawn
// again into a second picture for the new direction; when that is complete it takes over, faded in as the first fades
// out, and the picture fills on from there. The same pages are in both, so no star is counted twice and none is lost.
import type { Pool, Slab, Keep } from "./tiles";
import type { KeptView } from "./lightmap";
import { checkedBuffer } from "./gpumem";

const FADE = 1.17;              // as tiles.ts: a weight changes by at most this ratio in 1/60 s
const STILL_FRAMES = 2;         // the camera has not moved for this many frames: it rests
const TURN_FRAMES = 6;          // the head has not turned for this many frames: a picture for the new direction begins
const MARGIN = 70;              // the star pass draws stars this far past the edge: the picture holds them

const COMPOSITE = /* wgsl */`
struct C { kr: vec4f, ku: vec4f, kf: vec4f, cr: vec4f, cu: vec4f, cf: vec4f, size: vec2u, sK: f32, sN: f32, turned: u32, p0: u32, p1: u32, p2: u32 };
@group(0) @binding(0) var<uniform> c: C;
@group(0) @binding(1) var<storage, read> K: array<u32>;
@group(0) @binding(2) var<storage, read> N: array<u32>;
@group(0) @binding(3) var<storage, read_write> light: array<u32>;
fn pcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
fn px(x: i32, y: i32) -> vec3f {
  if (x < 0 || y < 0 || x >= i32(c.size.x) || y >= i32(c.size.y)) { return vec3f(0.0); }
  let k = (u32(y) * c.size.x + u32(x)) * 3u;
  return vec3f(f32(K[k]), f32(K[k + 1u]), f32(K[k + 2u]));
}
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let n = c.size.x * c.size.y;
  if (id.x >= n) { return; }
  let k = id.x * 3u;
  var v = vec3f(0.0);
  if (c.sK > 0.0) {
    if (c.turned == 0u) { v = vec3f(f32(K[k]), f32(K[k + 1u]), f32(K[k + 2u])) * c.sK; }
    else {
      // the pixel's direction now, and where it falls in the picture
      let x = f32(id.x % c.size.x); let y = f32(id.x / c.size.x);
      let nx = (x + 0.5) / f32(c.size.x) * 2.0 - 1.0; let ny = 1.0 - (y + 0.5) / f32(c.size.y) * 2.0;
      let d = c.cf.xyz + nx * c.cr.w * c.cr.xyz + ny * c.cu.w * c.cu.xyz;
      let z = dot(d, c.kf.xyz);
      if (z > 0.0) {
        let qx = dot(d, c.kr.xyz) / z / c.kr.w; let qy = dot(d, c.ku.xyz) / z / c.ku.w;
        let s = vec2f((qx * 0.5 + 0.5) * f32(c.size.x) - 0.5, (0.5 - qy * 0.5) * f32(c.size.y) - 0.5);
        let f0 = floor(s); let f = s - f0; let a = vec2i(f0);
        v = mix(mix(px(a.x, a.y), px(a.x + 1, a.y), f.x), mix(px(a.x, a.y + 1), px(a.x + 1, a.y + 1), f.x), f.y) * c.sK;
      }
    }
  }
  if (c.sN > 0.0) { v += vec3f(f32(N[k]), f32(N[k + 1u]), f32(N[k + 2u])) * c.sN; }
  if (all(v <= vec3f(0.0))) { return; }
  // rounded by a fixed pattern over the pixels, so the still picture does not shimmer
  let r = f32(pcg(id.x ^ 0x9e3779b9u)) / 4294967296.0;
  light[k] += u32(v.x + r); light[k + 1u] += u32(v.y + r); light[k + 2u] += u32(v.z + r);
}
`;

type V3 = [number, number, number];
type Pic = { buf: GPUBuffer; pos: V3; r: V3; u: V3; f: V3; tanY: number; W: number; H: number; E: number; sig: string };
/** What still.ts is told each frame. */
export type Rest = {
  pos: V3; r: V3; u: V3; f: V3; tanY: number; W: number; H: number;
  exposure: number;          // the frame's
  sig: string;               // what else the picture's light depends on: the look, its colours, the stars' colouring
  allowed: boolean;          // false near a black hole, with a star-type map on, in look B
  dt: number;
  limit: number;             // the star budget: without a GPU clock, the picture takes a quarter of it a frame
  budgetMs: number;          // the frame's GPU budget
};

export function createStill(device: GPUDevice, pool: Pool, timed: boolean) {
  const pipe = device.createComputePipeline({ layout: "auto", compute: { module: device.createShaderModule({ code: COMPOSITE }), entryPoint: "main" } });
  const uni = device.createBuffer({ size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const bakeFrame = device.createBuffer({ size: 256, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const spare: GPUBuffer[] = [];
  let pic: Pic | null = null, next: Pic | null = null;
  let a = 0, x = 0, fading = false, rebaking = false, nextBegun = 0;
  let restN = 0, turnN = 0, last: Rest | null = null;
  let allow = 1_000_000, fillMs = 0, baseMs = 0;
  let pop = 0, popAt = "";
  const stats = { pictures: 0, began: 0, full: 0, bakedStars: 0, fillFrames: 0, turns: 0, takeovers: 0 };
  const same = (p: V3, q: V3) => p[0] === q[0] && p[1] === q[1] && p[2] === q[2];
  // a picture's buffer, once the GPU has made it (checkedBuffer): until then none, and the picture waits a frame or two.
  // If the GPU cannot make one, the page goes on without kept pictures: they are the first to go (#100, Firefox)
  let making = false, off = false;
  const buffer = (W: number, H: number) => {
    const i = spare.findIndex((b) => b.size === W * H * 12);
    if (i >= 0) return spare.splice(i, 1)[0];
    if (!making && !off) {
      making = true;
      const c = checkedBuffer(device, { label: "kept picture", size: W * H * 12, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      void c.ok.then((ok) => { making = false; if (ok) free(c.buf); else off = true; });
    }
    return null;
  };
  const free = (b: GPUBuffer) => { spare.push(b); while (spare.length > 2) spare.shift()!.destroy(); };
  let clears: GPUBuffer[] = [];
  const groups = new Map<GPUBuffer, { g: GPUBindGroup; n: GPUBuffer; l: GPUBuffer }>();
  let dummy: GPUBuffer | null = null;
  const tan = (p: Pic) => [p.tanY * p.W / p.H, p.tanY] as const;

  let keep: Keep = { fill: false, rebake: false, a: 0, allowance: 0, drop: false };
  /** Once a frame, before the pool's update: what the pages may do. */
  function step(v: Rest): Keep {
    const rate = Math.pow(FADE, Math.min(v.dt, 0.1) * 60);
    const moved = !last || !same(v.pos, last.pos) || v.W !== last.W || v.H !== last.H || v.tanY !== last.tanY;
    restN = moved ? 0 : restN + 1;
    const turned = !last || !same(v.f, last.f) || !same(v.r, last.r);
    turnN = turned ? 0 : turnN + 1;
    last = v;
    let drop = false;
    if (pic) {
      const stale = !v.allowed || !same(v.pos, pic.pos) || v.W !== pic.W || v.H !== pic.H || v.tanY !== pic.tanY || v.sig !== pic.sig
        || Math.abs(Math.log(v.exposure / pic.E)) > Math.LN2;
      if (stale) fading = true;
      if (fading) {
        a /= rate;
        if (next) { free(next.buf); next = null; x = 0; rebaking = false; }
        // it leaves where its brightest star shows as one step at most, and at 1/64 at most, as a page does
        const b = pool.keptBrightest(pic.pos, v.exposure);
        if (a < Math.min(1 / 64, b > 0 ? pool.oneStep / b : 1)) {
          pool.notePop(b > 0 ? pool.shown(a * b) : 0, v.dt, "kept picture out");
          drop = true; free(pic.buf); pic = null; a = 0; fading = false;
        }
      }
    }
    if (pic && !fading) {
      const away = !same(v.f, pic.f) || !same(v.r, pic.r);
      if (away && next && turned) { free(next.buf); next = null; x = 0; rebaking = false; }   // turned again: begin again once it rests
      const nb = away && !next && turnN >= TURN_FRAMES && !off ? buffer(v.W, v.H) : null;
      if (nb) {
        next = { ...pic, buf: nb, r: [...v.r], u: [...v.u], f: [...v.f] };
        clears.push(next.buf); rebaking = true; nextBegun = 0; x = 0; stats.turns++;
      }
      if (next && rebaking && nextBegun > 1 && pool.keep.rebakeLeft === 0 && pool.keep.baking === 0) rebaking = false;   // all of it drawn
      if (next && !rebaking) {
        // the picture for the new direction comes in from where its brightest star shows as one step, as a page does
        if (!(x > 0)) { const b = pool.keptBrightest(v.pos, v.exposure); x = Math.min(1 / 64, b > 0 ? pool.oneStep / b : 1); pool.notePop(pool.shown(x * b), v.dt, "kept picture for a new direction in"); }
        else x = Math.min(1, x * rate);
        if (x >= 1) { free(pic.buf); pic = next; next = null; x = 0; stats.takeovers++; }
      }
      if (next) nextBegun++;
    }
    const pb = !pic && v.allowed && restN >= STILL_FRAMES && pool.opened && !off ? buffer(v.W, v.H) : null;
    if (pb) {
      pic = { buf: pb, pos: [...v.pos], r: [...v.r], u: [...v.u], f: [...v.f], tanY: v.tanY, W: v.W, H: v.H, E: v.exposure, sig: v.sig };
      clears.push(pic.buf); a = 1; fading = false; stats.pictures++; stats.began = performance.now(); stats.full = 0; allow = 1_000_000;
    }
    const facing = !!pic && same(v.f, pic.f) && same(v.r, pic.r);
    // what a frame has left: the picture's pass is timed apart, and the stars it may stage follow its time
    // (only while it draws stars: what it times then is what they cost; a new picture starts at a million)
    if (timed) {
      const room = v.budgetMs * 0.85 - baseMs;
      // the stars that fit in the room at what the pass's stars cost now; a batch fades in for seconds (KEEP_FADE in
      // tiles.ts), so one larger than that would hold every frame of its fade over the budget
      const n = pool.keep.drawing;
      if (n > 0) allow = Math.max(allow * 0.5, Math.min(allow * 1.5, n * room / Math.max(fillMs, 0.05)));
      allow = Math.max(65536, Math.min(64_000_000, allow));
    } else allow = Math.max(65536, v.limit / 4);
    keep = { fill: !!pic && !fading && facing && !next && a >= 1, rebake: !!next && rebaking, a, allowance: allow, drop };
    if (keep.fill) stats.fillFrames++;
    return keep;
  }
  /** After the pool's update: the picture's passes. Into the frame's light: the staged pages. Into the picture (or the
   *  one for the new direction): the pages baked this frame. Then the picture itself, added to the frame's light. */
  function encode(enc: GPUCommandEncoder, light: GPUBuffer, frameData: ArrayBuffer, exposure: number, closeAt: number, exposureAt: number,
    splat: { pipe: GPUComputePipeline; stage: (s: Slab) => GPUBindGroup; bake: (s: Slab, to: GPUBuffer) => GPUBindGroup },
    v: Rest, timing?: GPUComputePassTimestampWrites) {
    for (const b of clears) enc.clearBuffer(b);
    clears = [];
    const into = keep.rebake ? next : keep.fill ? pic : null;
    if (into && pool.keep.baking) {
      const d = frameData.slice(0), f = new Float32Array(d), u = new Uint32Array(d);
      f[exposureAt] = into.E; u[closeAt] = 0;   // the picture's exposure; no star is close enough to be the sprite's
      device.queue.writeBuffer(bakeFrame, 0, d);
    }
    const cp = enc.beginComputePass(timing ? { timestampWrites: timing } : {});
    pool.dispatch(cp, splat.pipe, splat.stage, "stage");
    if (into) pool.dispatch(cp, splat.pipe, (s) => splat.bake(s, into.buf), "bake");
    if (pic) {
      const turned = !same(v.f, pic.f) || !same(v.r, pic.r);
      const [kx, ky] = tan(pic), cx = v.tanY * v.W / v.H, s = exposure / pic.E;
      const sN = next && !rebaking ? a * x * s : 0, sK = a * (1 - (next && !rebaking ? x : 0)) * s;
      const c = new Float32Array(32), cu = new Uint32Array(c.buffer);
      c.set([...pic.r, kx, ...pic.u, ky, ...pic.f, 0, ...v.r, cx, ...v.u, v.tanY, ...v.f, 0], 0);
      cu[24] = v.W; cu[25] = v.H; c[26] = sK; c[27] = sN; cu[28] = turned ? 1 : 0;
      device.queue.writeBuffer(uni, 0, c);
      const nb = next?.buf ?? (dummy ??= device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE }));
      let g = groups.get(pic.buf);
      if (!g || g.n !== nb || g.l !== light) {
        g = { n: nb, l: light, g: device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [
          { binding: 0, resource: { buffer: uni } }, { binding: 1, resource: { buffer: pic.buf } },
          { binding: 2, resource: { buffer: nb } }, { binding: 3, resource: { buffer: light } }] }) };
        groups.set(pic.buf, g);
      }
      if (sK > 0 || sN > 0) { cp.setPipeline(pipe); cp.setBindGroup(0, g.g); cp.dispatchWorkgroups(Math.ceil(v.W * v.H / 256)); }
    }
    cp.end();
    if (pic && !stats.full && pool.keep.complete && !next) stats.full = performance.now();
  }
  return {
    step, encode, bakeFrame,
    /** The picture for the maps (lightmap.ts): where it covers and at what weight. */
    get view(): KeptView | undefined {
      if (!pic || !(a > 0)) return undefined;
      const v = last!, turned = !same(v.f, pic.f) || !same(v.r, pic.r), [kx, ky] = tan(pic);
      const mx = kx * (1 + 2 * MARGIN / pic.W), my = ky * (1 + 2 * MARGIN / pic.H);
      const xn = next && !rebaking ? x : 0;
      if (!turned) return { r: pic.r, u: pic.u, f: pic.f, tanX: mx, tanY: my, foot: 0, all: a };
      return { r: pic.r, u: pic.u, f: pic.f, tanX: mx, tanY: my, foot: a * (1 - xn), all: a * xn };
    },
    /** The picture's pass's GPU time and the rest of the frame's, once read back. */
    timing(fill: number, rest: number) { fillMs = fillMs * 0.7 + fill * 0.3; baseMs = baseMs * 0.7 + rest * 0.3; },
    get active() { return !!pic; },
    /** No kept pictures: the GPU could not make one. */
    get off() { return off; },
    get state() {
      return { picture: !!pic, a, x, fading, turning: !!next, rebaking, allow: Math.round(allow), fillMs, baseMs, pop, popAt,
        msToFull: stats.full ? stats.full - stats.began : 0, ...stats };
    },
  };
}
