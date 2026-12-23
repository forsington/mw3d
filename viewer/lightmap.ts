// 1.4 (#100): the light maps' light, drawn. tiles.ts keeps, for each tile that is in, the light of each cell of its
// map that its drawn stars do not yet show (the remainder); here that light goes on the screen, before the tone step.
//
// A cell is not drawn into the full-size light buffer as a disc: that costs the pixels it covers. Each cell's light is
// added, at the place in the cell where its light sits, to one of a few light buffers, each half the size of the one
// before, the one in which the cell is about one pixel wide (the full-size buffer itself for a cell narrower than a
// pixel). It goes to the four pixels round that place, in proportion to how near each is, so the light of neighbouring
// cells joins without a seam. Then each buffer is enlarged into the next finer one, two times each way, by the same
// weights, the coarsest first, and the finest into the frame's own light buffer, where the tone step finds it with the
// stars' light. A cell costs one thread and four adds, however much sky it covers.
//
// The coarsest buffer's pixel is about 10 degrees across (COARSEST): a cell drawn as one point there puts its light at
// its light's mean place, which errs, on today's stars from the Sun, by 0.2 % of the cell's light in cells 10 to 20
// degrees wide (at most 1.4 %), and 0.6 % in cells 20 to 40 degrees wide (at most 5 %). A cell wider than about 14
// degrees, past what the coarsest buffer draws as a point, is spread over the angle it covers in that buffer. The cell
// the camera is in is left out: seen from inside, its light has no place (tiles.ts counts it as late). A cell is drawn
// over two pixels a side at least, so on a small window a cell that shrinks to a pixel does not light that one pixel
// alone (the pop of a map's light is counted in light a pixel).
//
// The kept picture (still.ts): each cell also carries its baked pages' light, by bin. Where the picture covers the
// cell (its direction within the picture's view and margin), that light is taken off at the picture's weight; outside,
// as when the head has turned past the picture's edge, the map shows it.
//
// Colour: a cell's light comes in bins of colour index; each bin is drawn in the colour of the middle of its bin by the
// look's own table, so a look's colours apply. Where the stars are coloured by something other than their colour (the
// distance error, the star type maps) the map's light is drawn neutral, as bright as it is.
import type { Pool } from "./tiles";

const LEVELS = 8;                        // the most buffers below the full-size one
const COARSEST = Math.tan(10 * Math.PI / 180);   // the coarsest buffer's pixel: about 10 degrees at the middle of the view
const WIDE = 64;                         // a wide cell's reach in the coarsest buffer's pixels, at most

const SHARED = /* wgsl */`
struct Pyr { levels: u32, neutral: u32, fpx: f32, bins: u32, chunks: u32, p0: u32, p1: u32, p2: u32,
  kr: vec4f, ku: vec4f, kf: vec4f, kg: vec4f,   // the kept picture: its camera's axes (.w: tan of the half-view across and up, margin in); kg.x weight where it covers, kg.y everywhere, kg.z its batch's
  size: array<vec4u, ${LEVELS + 1}> };
fn pcg(v: u32) -> u32 {
  let s = v * 747796405u + 2891336453u;
  let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
  return (w >> 22u) ^ w;
}
fn rnd(v: u32) -> f32 { return f32(pcg(v)) / 4294967296.0; }
`;

const CELLS = SHARED + /* wgsl */`
struct Chunk { start: u32, count: u32, side: f32, grid: u32, lo: vec4f };
struct Cell { pos: vec3f, id: u32, a: vec4f, b: vec4f, k: vec4u, s: vec4u };
@group(0) @binding(1) var<storage, read> chunks: array<Chunk>;
@group(0) @binding(2) var<storage, read> cells: array<Cell>;
@group(0) @binding(3) var<storage, read> colours: array<vec4f, 256>;
@group(0) @binding(4) var<storage, read_write> light: array<atomic<u32>>;
@group(0) @binding(5) var<storage, read_write> pyr: array<atomic<u32>>;
@group(0) @binding(6) var<uniform> P: Pyr;

fn project(p: vec3f) -> vec3f {   // pixel x, y and w (w <= 0: behind), as main.ts's splat
  let clip = frame.viewProj * vec4f(exact(p - frame.camHigh), 1.0);
  if (clip.w <= 0.0) { return vec3f(0.0, 0.0, -1.0); }
  let ndc = clip.xy / clip.w;
  return vec3f(vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5) * frame.screen - 0.5, clip.w);
}
// light to pixel (x, y) of buffer j, rounded at random in proportion, the same way every frame
fn add(j: u32, x: i32, y: i32, rgb: vec3f, salt: u32) {
  let s = P.size[j];
  if (x < 0 || y < 0 || x >= i32(s.x) || y >= i32(s.y)) { return; }
  let k = s.z + (u32(y) * s.x + u32(x)) * 3u;
  let u = vec3u(min(rgb * 4096.0, vec3f(2.0e8)) + vec3f(rnd(salt), rnd(salt + 1u), rnd(salt + 2u)));
  if (j == 0u) {
    if (u.r > 0u) { atomicAdd(&light[k], u.r); }
    if (u.g > 0u) { atomicAdd(&light[k + 1u], u.g); }
    if (u.b > 0u) { atomicAdd(&light[k + 2u], u.b); }
  } else {
    if (u.r > 0u) { atomicAdd(&pyr[k], u.r); }
    if (u.g > 0u) { atomicAdd(&pyr[k + 1u], u.g); }
    if (u.b > 0u) { atomicAdd(&pyr[k + 2u], u.b); }
  }
}

@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wg: vec3u, @builtin(local_invocation_index) li: u32) {
  let ci = wg.x + wg.y * 65535u;
  if (ci >= P.chunks) { return; }
  let c = chunks[ci];
  if (li >= c.count) { return; }
  let slot = c.start + li;
  let cell = cells[slot];
  var a = cell.a; var b = cell.b;
  // the kept picture's part, taken off where the picture covers the cell
  var g = P.kg.y;
  if (P.kg.x > 0.0) {
    let rk = fromCam(cell.pos); let z = dot(rk, P.kf.xyz);
    if (z > 0.0 && abs(dot(rk, P.kr.xyz)) <= z * P.kr.w && abs(dot(rk, P.ku.xyz)) <= z * P.ku.w) { g += P.kg.x; }
  }
  if (g > 0.0 && any(cell.k != vec4u(0u))) {
    let s = c.lo.w * g;
    let k0 = unpack2x16float(cell.k.x); let k1 = unpack2x16float(cell.k.y); let k2 = unpack2x16float(cell.k.z); let k3 = unpack2x16float(cell.k.w);
    a = max(a - vec4f(k0, k1) * s, vec4f(0.0)); b = max(b - vec4f(k2, k3) * s, vec4f(0.0));
  }
  // and the part of the batch fading in toward the picture, at the batch's weight
  if (P.kg.z > 0.0 && any(cell.s != vec4u(0u))) {
    let s = c.lo.w * P.kg.z;
    let s0 = unpack2x16float(cell.s.x); let s1 = unpack2x16float(cell.s.y); let s2 = unpack2x16float(cell.s.z); let s3 = unpack2x16float(cell.s.w);
    a = max(a - vec4f(s0, s1) * s, vec4f(0.0)); b = max(b - vec4f(s2, s3) * s, vec4f(0.0));
  }
  let total = dot(a, vec4f(1.0)) + dot(b, vec4f(1.0));
  if (total <= 0.0) { return; }
  // the cell the camera is in: left out
  let G = c.grid;
  let corner = c.lo.xyz + vec3f(f32(cell.id / (G * G)), f32((cell.id / G) % G), f32(cell.id % G)) * c.side;
  let r = fromCam(corner);
  if (all(r <= vec3f(0.0)) && all(r + c.side > vec3f(0.0))) { return; }
  let rc = fromCam(cell.pos);
  let d2 = max(dot(rc, rc), 1e-30);
  var rgb = vec3f(1.0);
  if (P.neutral == 0u) {
    rgb = vec3f(0.0);
    let B = P.bins;
    for (var k = 0u; k < B; k++) {
      let L = select(b[k & 3u], a[k & 3u], k < 4u);
      rgb += L * colours[(k * 256u + 128u) / B].rgb;
    }
    rgb /= total;
  }
  let col = rgb * (total * 100.0 / d2 * frame.exposure);
  let s = project(cell.pos);
  if (s.z <= 0.0) { return; }
  let spx = c.side * P.fpx / sqrt(d2);
  let K = P.levels;
  let lv = i32(round(log2(max(spx, 1e-6))));
  let salt = pcg(slot * 977u);
  if (lv > i32(K)) {
    // wide: over the angle it covers, in the coarsest buffer, smoothly to nothing at its edge
    let sc = 1.0 / f32(1u << K);
    let q = (s.xy + 0.5) * sc - 0.5;
    let R = min(0.6 * spx * sc, ${WIDE}.0);
    let lo = vec2i(ceil(q - R)); let hi = vec2i(floor(q + R));
    var sum = 0.0;
    for (var y = lo.y; y <= hi.y; y++) { for (var x = lo.x; x <= hi.x; x++) {
      let t = 1.0 - dot(vec2f(f32(x), f32(y)) - q, vec2f(f32(x), f32(y)) - q) / (R * R);
      if (t > 0.0) { sum += t * t; }
    } }
    if (sum <= 0.0) { return; }
    let sz = P.size[K];
    for (var y = max(lo.y, 0); y <= min(hi.y, i32(sz.y) - 1); y++) { for (var x = max(lo.x, 0); x <= min(hi.x, i32(sz.x) - 1); x++) {
      let t = 1.0 - dot(vec2f(f32(x), f32(y)) - q, vec2f(f32(x), f32(y)) - q) / (R * R);
      if (t > 0.0) { add(K, x, y, col * (t * t / sum), salt + u32(y * 131 + x) * 3u); }
    } }
    return;
  }
  let j = u32(max(lv, 1));   // two pixels a side at least
  let q = (s.xy + 0.5) / f32(1u << j) - 0.5;
  let sz = P.size[j];
  if (q.x < -1.0 || q.y < -1.0 || q.x > f32(sz.x) || q.y > f32(sz.y)) { return; }
  let f0 = floor(q); let f = q - f0;
  let x = i32(f0.x); let y = i32(f0.y);
  add(j, x, y, col * ((1.0 - f.x) * (1.0 - f.y)), salt);
  add(j, x + 1, y, col * (f.x * (1.0 - f.y)), salt + 7u);
  add(j, x, y + 1, col * ((1.0 - f.x) * f.y), salt + 13u);
  add(j, x + 1, y + 1, col * (f.x * f.y), salt + 19u);
}
`;

// each buffer from the coarsest, its own light plus the coarser one's enlarged, as floats in place; then the finest
// into the frame's light buffer
const COLLAPSE = SHARED + /* wgsl */`
struct Lv { j: u32, p0: u32, p1: u32, p2: u32 };
@group(0) @binding(0) var<uniform> P: Pyr;
@group(0) @binding(1) var<storage, read_write> pyr: array<u32>;
@group(0) @binding(2) var<storage, read_write> light: array<u32>;
@group(0) @binding(3) var<uniform> L: Lv;
fn at(j: u32, x: i32, y: i32) -> vec3f {
  let s = P.size[j];
  let k = s.z + (u32(clamp(y, 0, i32(s.y) - 1)) * s.x + u32(clamp(x, 0, i32(s.x) - 1))) * 3u;
  return vec3f(bitcast<f32>(pyr[k]), bitcast<f32>(pyr[k + 1u]), bitcast<f32>(pyr[k + 2u]));
}
// buffer j's light at pixel (x, y) of the buffer twice as fine: a quarter of it to each of the four, so it adds up
fn up(j: u32, x: i32, y: i32) -> vec3f {
  let q = vec2f(f32(x), f32(y)) * 0.5 - 0.25;
  let f0 = floor(q); let f = q - f0;
  let a = i32(f0.x); let b = i32(f0.y);
  return mix(mix(at(j, a, b), at(j, a + 1, b), f.x), mix(at(j, a, b + 1), at(j, a + 1, b + 1), f.x), f.y) * 0.25;
}
@compute @workgroup_size(256)
fn collapse(@builtin(global_invocation_id) id: vec3u) {
  let j = L.j; let s = P.size[j];
  if (id.x >= s.x * s.y) { return; }
  let k = s.z + id.x * 3u;
  var v = vec3f(f32(pyr[k]), f32(pyr[k + 1u]), f32(pyr[k + 2u]));
  if (j < P.levels) { v += up(j + 1u, i32(id.x % s.x), i32(id.x / s.x)); }
  pyr[k] = bitcast<u32>(v.x); pyr[k + 1u] = bitcast<u32>(v.y); pyr[k + 2u] = bitcast<u32>(v.z);
}
@compute @workgroup_size(256)
fn finish(@builtin(global_invocation_id) id: vec3u) {
  let s = P.size[0];
  if (id.x >= s.x * s.y) { return; }
  let v = up(1u, i32(id.x % s.x), i32(id.x / s.x));
  let k = id.x * 3u;
  // rounded by a fixed pattern over the pixels, so a still picture does not shimmer
  let d = rnd(pcg(id.x));
  light[k] += u32(v.x + d); light[k + 1u] += u32(v.y + d); light[k + 2u] += u32(v.z + d);
}
`;

/** A picture the maps are drawn into: its frame uniform, its light buffer, its size and the focal length in pixels. */
export type Target = { frame: GPUBuffer; light: GPUBuffer; w: number; h: number; fpx: number };
/** The kept picture, for the maps: its camera's axes, the tangents of its half-view (margin in), and its weight where it
 *  covers a cell and everywhere. */
export type KeptView = { r: number[]; u: number[]; f: number[]; tanX: number; tanY: number; foot: number; all: number };

export function createLightMap(device: GPUDevice, common: string, pool: Pool, colours: GPUBuffer) {
  const compute = (code: string, entryPoint: string) =>
    device.createComputePipeline({ layout: "auto", compute: { module: device.createShaderModule({ code }), entryPoint } });
  const cellsPipe = compute(common + CELLS, "main");
  // one layout for both entries of COLLAPSE: each leaves a binding unused, which an automatic layout would drop
  const kinds: GPUBufferBindingType[] = ["uniform", "storage", "storage", "uniform"];
  const collapseLayout = device.createBindGroupLayout({ entries: kinds.map((type, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type } })) });
  const collapseModule = device.createShaderModule({ code: COLLAPSE });
  const piped = (entryPoint: string) => device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [collapseLayout] }), compute: { module: collapseModule, entryPoint } });
  const collapsePipe = piped("collapse"), finishPipe = piped("finish");
  const levelBufs = Array.from({ length: LEVELS + 1 }, (_, j) => {
    const b = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(b, 0, new Uint32Array([j, 0, 0, 0]));
    return b;
  });
  type Own = { light: GPUBuffer; w: number; h: number; pyr: GPUBuffer; uni: GPUBuffer; sizes: number[][]; version: number;
    cellsBG: GPUBindGroup; collapseBG: GPUBindGroup[]; finishBG: GPUBindGroup };
  const own = new Map<GPUBuffer, Own>();   // by the frame uniform it is drawn with
  const entries = (b: Record<number, GPUBuffer>) => Object.entries(b).map(([k, buffer]) => ({ binding: Number(k), resource: { buffer } }));
  function setUp(t: Target): Own {
    let o = own.get(t.frame);
    const c = pool.cells;
    if (o && o.light === t.light && o.w === t.w && o.h === t.h && o.version === c.version) return o;
    if (!o || o.w !== t.w || o.h !== t.h) {
      o?.pyr.destroy();
      const sizes = [[t.w, t.h, 0]];
      let words = 0;
      for (let j = 1; j <= LEVELS; j++) {
        const w = Math.ceil(t.w / 2 ** j), h = Math.ceil(t.h / 2 ** j);
        sizes.push([w, h, words]); words += w * h * 3;
      }
      const pyr = device.createBuffer({ size: words * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
      const uni = o?.uni ?? device.createBuffer({ size: 96 + (LEVELS + 1) * 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      o = { light: t.light, w: t.w, h: t.h, pyr, uni, sizes, version: -1 } as Own;
    }
    o.light = t.light; o.version = c.version;
    o.cellsBG = device.createBindGroup({ layout: cellsPipe.getBindGroupLayout(0), entries: entries({ 0: t.frame, 1: c.list, 2: c.buffer, 3: colours, 4: t.light, 5: o.pyr, 6: o.uni }) });
    o.collapseBG = levelBufs.map((lb) => device.createBindGroup({ layout: collapseLayout, entries: entries({ 0: o!.uni, 1: o!.pyr, 2: t.light, 3: lb }) }));
    o.finishBG = device.createBindGroup({ layout: collapseLayout, entries: entries({ 0: o.uni, 1: o.pyr, 2: t.light, 3: levelBufs[0] }) });
    own.set(t.frame, o);
    return o;
  }
  return {
    /** The levels below the full-size buffer for a picture: the coarsest a pixel of about COARSEST. */
    levels: (fpx: number) => Math.max(1, Math.min(LEVELS, Math.round(Math.log2(fpx * COARSEST)))),
    /** The maps' light into the target's light buffer, in a pass of its own: of the tiles in view, or of every tile
     *  (whole, the black holes' pictures of the sky all round). */
    encode(enc: GPUCommandEncoder, t: Target, whole: boolean, neutral: boolean, timing?: GPUComputePassTimestampWrites, kept?: KeptView) {
      const c = pool.cells, n = whole ? c.all : c.inView;
      if (!n) {   // no light left to draw (every star drawn): nothing to add, but the timestamps still close
        if (timing) enc.beginComputePass({ timestampWrites: timing }).end();
        return;
      }
      const o = setUp(t), K = this.levels(t.fpx);
      const u = new ArrayBuffer(96 + (LEVELS + 1) * 16), uu = new Uint32Array(u), uf = new Float32Array(u);
      uu[0] = K; uu[1] = neutral ? 1 : 0; uf[2] = t.fpx; uu[3] = pool.trees[0].index.bins; uu[4] = n;
      if (kept) { uf.set([...kept.r, kept.tanX, ...kept.u, kept.tanY, ...kept.f, 0, kept.foot, kept.all, 0, 0], 8); }
      if (!whole) uf[22] = pool.stagedWeight;
      o.sizes.forEach((s, j) => uu.set([s[0], s[1], s[2], 0], 24 + j * 4));
      device.queue.writeBuffer(o.uni, 0, u);
      const used = o.sizes[K][2] + o.sizes[K][0] * o.sizes[K][1] * 3;
      enc.clearBuffer(o.pyr, 0, used * 4);
      const cp = enc.beginComputePass(timing ? { timestampWrites: timing } : {});
      cp.setPipeline(cellsPipe); cp.setBindGroup(0, o.cellsBG);
      cp.dispatchWorkgroups(Math.min(n, 65535), Math.ceil(n / 65535));
      cp.setPipeline(collapsePipe);
      for (let j = K; j >= 1; j--) { cp.setBindGroup(0, o.collapseBG[j]); cp.dispatchWorkgroups(Math.ceil(o.sizes[j][0] * o.sizes[j][1] / 256)); }
      cp.setPipeline(finishPipe); cp.setBindGroup(0, o.finishBG); cp.dispatchWorkgroups(Math.ceil(t.w * t.h / 256));
      cp.end();
    },
  };
}
