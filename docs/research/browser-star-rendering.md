# What draws millions of stars in a browser at 60 fps?

Research for ticket #7, 2026-12-17. Every claim links to the page it comes from. Numbers marked *measured* come from a throwaway benchmark run for this ticket on the target machine; the method is under [Measured on the target machine](#measured-on-the-target-machine). Distances are in parsecs (1 pc = 3.26 light-years), the unit the placements are stored in.

## Answer

**Stack and browser.** Edge (or Chrome, same engine), plain WebGPU from TypeScript, no rendering library. A frame is two steps: a compute pass in which every star adds its light into a per-pixel buffer of 32-bit integers, then one full-screen pass that applies the tone curve and writes the canvas. Reason: on the target Mac the GPU's ordinary drawing of points, which is what three.js, deck.gl, regl and bare WebGL 2 all come down to, stops holding 60 fps between 4 and 5 million stars in view, in WebGL 2 and WebGPU alike. The compute pass draws 20 million in 5 to 12 ms. It is one compute pipeline, one full-screen pipeline and about 35 lines of shader for the stars. Edge because it is installed and is where this was measured; Safari 26 and Firefox 147 also ship WebGPU but were not run.

**A star's data.** 16 bytes: three 32-bit floats for the placement (x, y, z in parsecs from the Sun), then one 32-bit word for brightness and colour. One flat file, star *i* at byte 16 × *i*. The row number is the star's key everywhere: picking, search, the card. 20 million stars are 320 MB, fetched once into one GPU buffer. Reason: it is the layout that was measured, it needs no decoding, and memory is not the constraint (40 million, 640 MB, also ran).

**Brightness.** The shader works out each star's apparent brightness every frame, as absolute brightness over distance squared times an exposure setting, because flight changes it. Light is summed linearly and exactly, so a pixel holding a thousand faint stars is a thousand times brighter than a pixel holding one. Each star's light goes into the 2×2 pixels round its position, split by where it falls between them. A star too bright for a pixel gets the surplus as a round glow that widens with brightness. The full-screen pass maps the sums to the display. This is the pattern Stellarium, Celestia and Gaia Sky share. The dials (exposure, where glow starts, how fast it grows, the tone curve, colour strength) are taste, for ticket #9.

**Picking.** On a click, one pass on the CPU over all placements, in a worker: keep the stars within a few pixels of the click, return the one that looks brightest from where the camera is. 35 to 122 ms for 20 million (*measured*). The index it returns is the row number. Reason: pulled out, a click a few pixels wide covers hundreds of thousands of stars, so "the star under the pointer" needs a rule, and brightest-looking is the rule that matches what the eye sees. A GPU pass that draws star ids is faster (11 to 42 ms) but returns whichever star was drawn last in that pixel.

**Precision.** Placements stay 32-bit. Out to 8 000 pc their steps are at most 0.0005 pc, far below the measurement error. The camera position is kept in 64-bit in JavaScript. Each frame: round it to 32-bit ("high"), let the shader compute star minus high, and fold the leftover into the matrix as a small translation. *Measured*: with the camera 0.01 pc from a star 11 000 pc from the Sun, this puts the star on the right pixel. The usual variant, two subtractions in the shader, does not on this machine. No depth buffer: adding light does not depend on order.

**Star count at 60 fps.** All 20 million. *Measured* at 3024×1964 with every point loaded: 5.0 to 11.9 ms a frame against a budget of 16.7, and 7.5 to 13.7 ms with a heavy load of glows. 40 million took 8.2 to 21.4 ms, so the ceiling is about 30 million (my estimate, by straight-line scaling of the worst view). The same 20 million through the GPU's point drawing took 19 to 105 ms. The measurement used random test points in a headless browser on the real GPU. It has not been repeated with the real catalogue in a visible window.

## Findings

### Browsers today

- **Chromium (Edge, Chrome):** WebGPU on by default on macOS since version 113 ([Chrome release post](https://developer.chrome.com/blog/webgpu-release), [WebGPU group status page](https://github.com/gpuweb/gpuweb/wiki/Implementation-Status)). The Mac has Edge 159.0.4402.55.
- **Safari:** WebGPU ships in Safari 26 on macOS 26 ([WebKit post](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/)).
- **Firefox:** on Apple Silicon, version 145 on macOS 26 and version 147 on all macOS versions ([status page](https://github.com/gpuweb/gpuweb/wiki/Implementation-Status)).
- web.dev's summary, 2025-11-25: [WebGPU is now supported in major browsers](https://web.dev/blog/webgpu-supported-major-browsers).
- **WebGL 2** is the fallback everywhere. In Edge on this Mac it runs on Apple's Metal through ANGLE (*measured*: the renderer string reads "ANGLE Metal Renderer: Apple M5 Pro").

The prototype has to run in one browser, so nothing here constrains it.

### What the interfaces allow

- **WebGPU points are one pixel.** "A single FragmentDestination is selected within the pixel containing the framebuffer coordinates of the point" ([WebGPU §23.2.5.1](https://www.w3.org/TR/webgpu/#point-rasterization), Candidate Recommendation Draft of 2026-11-16). three.js says the same in its code: "WebGPU only supports point primitives with a pixel size of `1`", and sends anything larger through instanced quads ([PointsNodeMaterial.js](https://github.com/mrdoob/three.js/blob/3fd1b8ca6599f9df1a47e546dfc985fd2ac21a8e/src/materials/nodes/PointsNodeMaterial.js)).
- **WebGL points have a size, with an implementation-defined maximum.** The size is "clamped to the implementation-dependent point size range" and "the maximum point size supported must be at least one" ([OpenGL ES 3.0.6 §3.4](https://registry.khronos.org/OpenGL/specs/es/3.0/es_spec_3.0.pdf)). *Measured* here: `ALIASED_POINT_SIZE_RANGE` is 1 to 511.
- **Floating-point colour targets.** WebGPU: `rgba16float` can be rendered to and blended without any feature flag; 32-bit float blending needs `float32-blendable` ([WebGPU §26.1.1](https://www.w3.org/TR/webgpu/#plain-color-formats)). WebGL 2: [`EXT_color_buffer_float`](https://registry.khronos.org/webgl/extensions/EXT_color_buffer_float/) makes `RGBA16F` renderable and [`EXT_float_blend`](https://registry.khronos.org/webgl/extensions/EXT_float_blend/) allows blending into 32-bit float. All of these are present on this Mac (*measured*).
- **Default WebGPU limits are below 320 MB.** `maxBufferSize` is 256 MiB and `maxStorageBufferBindingSize` is 128 MiB by default ([WebGPU §3.6.2](https://www.w3.org/TR/webgpu/#limits)). Higher limits are asked for in `requestDevice({ requiredLimits })` from `adapter.limits` ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/GPUSupportedLimits)). *Measured*: the adapter here offers 4 294 967 292 bytes for both.
- **Compute.** A workgroup holds at most 256 invocations and a dispatch at most 65 535 workgroups per dimension by default ([WebGPU §3.6.2](https://www.w3.org/TR/webgpu/#limits)), so 20 million stars need a two-dimensional dispatch (the benchmark used 1024 × 77 workgroups of 256). Atomic integers live in storage buffers with read-write access and `atomicAdd` adds to one ([WGSL](https://www.w3.org/TR/WGSL/#atomic-types), [`atomicAdd`](https://www.w3.org/TR/WGSL/#atomic-rmw)).
- **Brighter than white.** Since Chrome 129 a WebGPU canvas configured with `format: "rgba16float"` and `toneMapping: { mode: "extended" }` can show values above white on a high-dynamic-range screen ([Chrome post](https://developer.chrome.com/blog/new-in-webgpu-129)). Optional, and not tried.

### Measured on the target machine

Set-up: Apple M5 Pro laptop, 48 GB, macOS 26.6, built-in 3024×1964 panel. Edge 159 was driven headless by a script from a page on localhost. The browser reported the real GPU, not a software renderer: WebGL "ANGLE Metal Renderer: Apple M5 Pro", WebGPU adapter vendor `apple`, architecture `metal-3`, `isFallbackAdapter` false. Drawing target 3024×1964.

Test data: *N* random points (not catalogue data), 16 bytes each, in a flattened cloud 8 000 pc across and a few hundred thick, denser towards the middle. File order random, and separately sorted along a Morton curve so that neighbours in space are neighbours in the file.

Four views: from the Sun's position looking along the plane (20% of points in view), inside the cloud (55%), pulled out so the cloud spans over half the screen height (100%), and far out so it shrinks to a patch about 340 pixels across (100%).

The paths drawing points with the rasteriser blend additively into a 16-bit float target, then tone-map. The compute path is as in the Answer, except that the benchmark kept that float target and so ran two full-screen passes (sums into the float target, then tone-map) where one is enough. A frame time is the time from submitting a frame until the GPU reports it finished, median of 24 frames. Intervals between animation frames, with the canvas on the page for 3 seconds, were recorded as a cross-check; the headless browser's own loop ticks at 60 Hz.

Median milliseconds per frame, 20 million points, random file order unless noted:

| Method | From the Sun | Inside | Pulled out | Far out |
| --- | ---: | ---: | ---: | ---: |
| WebGL 2 `POINTS`, 1 pixel | 18.7 | 50.7 | 90.5 | 64.6 |
| WebGL 2 `POINTS`, 4 pixels | 20.7 | 55.7 | 96.5 | 84.7 |
| WebGL 2 `POINTS`, 1 pixel, Morton order | 5.2 | 8.8 | 22.6 | 84.7 |
| WebGPU `point-list` | 19.3 | 53.2 | 105.3 | 68.9 |
| WebGPU instanced quads, 2 pixels | 30.1 | 60.9 | 95.6 | 108.1 |
| WebGPU compute, shader below | 7.1 | 11.9 | 9.8 | 5.0 |
| WebGPU compute, shader below, Morton order | 4.6 | 5.8 | 2.7 | 2.5 |
| WebGPU compute, glows looped in the same pass | 7.5 | 12.5 | 13.7 | 13.5 |

What the numbers say:

- **The rasteriser is limited by how many points are in view, not by their size.** Going from 1 to 4 pixels added 7 to 31%. With every point in view the cost was 3.5 to 4.5 ns a point at every *N* (17.3, 37.1, 90.5, 166.8 ms for 5, 10, 20, 40 million pulled out). 16.7 ms is crossed between 4 and 5 million points in view. Points outside the view cost almost nothing.
- **WebGPU does not help by itself.** Its point primitive performs like WebGL's, and one quad per star is slower.
- **File order matters to the rasteriser.** Morton order made it up to 6 times faster in three views and 1.3 times slower far out; the paper below found the same sensitivity on other hardware. Neither order brings the pulled-out views under 16.7 ms.
- **The compute pass is 2.6 to 14 times faster** than point primitives at 20 million. Its slowest single frame was 12.8 ms, and all animation-frame intervals stayed at 16.7 ms (maximum 16.8) in all four views. The rasteriser paths at 20 million, pulled out, ran at median intervals of 67 to 167 ms in random order and 17 to 67 ms in Morton order, where the best of them (WebGPU `point-list`) still missed frames.
- **Scaling is close to linear.** An earlier variant of the compute shader, with a fixed brightness per point instead of the division by distance squared, took 3.8, 6.2, 11.0 and 19.2 ms in its worst view for 5, 10, 20 and 40 million. The shader below took 21.4 ms in its worst view at 40 million.
- **Glows are affordable either way** (both tested on the earlier variant). Drawing 100 000 extra glows 9 pixels across as instanced quads on top added 0.3 to 0.4 ms. Looping over a glow's pixels inside the compute pass, with about 340 000 points wider than 2 pixels and 70 000 wider than 16, gave the last row of the table.
- An empty frame (clear the 71 MB integer buffer, resolve, tone-map) is 1.0 ms. Copying 320 MB into a GPU buffer took 0.15 to 0.9 s.

The compute shader as measured. The full-screen pass that follows reads the three sums for its pixel, divides by the scale (65 536 here) and applies the tone curve. In the benchmark that pass divided by 4 096 and the exposure carried the remaining factor of 16.

```wgsl
struct Frame {
  viewProj: mat4x4f,  // rotation and projection, plus the small leftover of the camera position
  camHigh: vec3f,     // camera position rounded to 32-bit
  exposure: f32,
  screen: vec2f,      // width and height in pixels
  count: u32,         // number of stars
  row: u32,           // stars per row of the dispatch
};
struct Star { pos: vec3f, packed: u32 };                                    // 16 bytes
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> stars: array<Star>;
@group(0) @binding(2) var<storage, read_write> light: array<atomic<u32>>;   // three sums per pixel

fn add(x: i32, y: i32, rgb: vec3f) {
  if (x < 0 || y < 0 || x >= i32(frame.screen.x) || y >= i32(frame.screen.y)) { return; }
  let k = (u32(y) * u32(frame.screen.x) + u32(x)) * 3u;
  let v = vec3u(rgb);
  atomicAdd(&light[k], v.r); atomicAdd(&light[k + 1u], v.g); atomicAdd(&light[k + 2u], v.b);
}

@compute @workgroup_size(256)
fn splat(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x + id.y * frame.row;
  if (i >= frame.count) { return; }
  let rel = stars[i].pos - frame.camHigh;
  let clip = frame.viewProj * vec4f(rel, 1.0);
  if (clip.w <= 0.0) { return; }                                   // behind the camera
  let ndc = clip.xy / clip.w;
  if (any(abs(ndc) >= vec2f(1.0))) { return; }                     // off screen
  let p = (ndc * 0.5 + 0.5) * frame.screen - 0.5;
  let cell = floor(p); let f = p - cell; let x = i32(cell.x); let y = i32(cell.y);
  let c = unpack4x8unorm(stars[i].packed);                         // here: red, green, blue, brightness
  let rgb = min(c.rgb * c.a * frame.exposure * 65536.0 / dot(rel, rel), vec3f(1.0e6));
  add(x, y, rgb * (1.0 - f.x) * (1.0 - f.y));  add(x + 1, y, rgb * f.x * (1.0 - f.y));
  add(x, y + 1, rgb * (1.0 - f.x) * f.y);      add(x + 1, y + 1, rgb * f.x * f.y);
}
```

### Published ceilings

None of these is for Apple hardware, which is why the benchmark exists.

- **Compute against the rasteriser.** Schütz, Kerbl and Wimmer render point clouds with compute shaders that "outperform the hardware pipeline by up to an order of magnitude", peaking at 796 million points at 62 to 64 fps on an RTX 3090. Their Table 4 gives `GL_POINTS` on the same card: 47 million points in 5.0 to 15.0 ms and 145 million in 8.2 to 32.1 ms depending on file order, with Morton order shuffled in small batches the fastest ([arXiv 2104.07526](https://arxiv.org/abs/2104.07526)). A follow-up reaches two billion points in real time ([arXiv 2204.01287](https://arxiv.org/abs/2204.01287)). Those renderers keep the nearest point per pixel; stars only need a sum, which is simpler.
- **The same idea in a browser.** A TU Wien bachelor's thesis rasterises 136 million points with WebGPU compute shaders at 1280×720 and reports 45 to 145 fps across five desktop and laptop GPUs, 71 fps on an RTX 2060 ([Bauer 2025](https://www.cg.tuwien.ac.at/research/publications/2025/BAUER-2025-PCW/BAUER-2025-PCW-.pdf)).
- **Gaia Sky** (desktop OpenGL): a GTX 1070 "is able to pull between 150 and 200 fps with 5 million stars on screen" ([Sagristà et al. 2019](https://vcg.iwr.uni-heidelberg.de/static/publications/Sagrista2019gaiaSky.pdf), section 5).
- **deck.gl**: "renders fluidly at 60 FPS during pan and zoom operations up to about 1M (one million) data items" on 2015 MacBook Pros, and 10 million "with reasonable frame rates on recent GPUs" ([performance guide](https://deck.gl/docs/developer-guide/performance)).
- **A web atlas of stars**: Google's 100,000 Stars draws 119 617 stars as particles with a three.js shader material ([case study](https://web.dev/case-studies/100000stars)).

Apple GPUs process a render pass's geometry tile by tile and blend "in draw call order" ([Apple](https://developer.apple.com/documentation/metal/tailor-your-apps-for-apple-gpus-and-tile-based-deferred-rendering)). That the per-point cost measured above comes from this design is my inference.

### The candidates

- **three.js with its WebGL renderer** (0.187.0): `Points` with a custom shader material is the least code. It gives the camera, controls, half-float targets and bloom, and it draws with `gl_PointSize` ([points shader](https://github.com/mrdoob/three.js/blob/3fd1b8ca6599f9df1a47e546dfc985fd2ac21a8e/src/renderers/shaders/ShaderLib/points.glsl.js)). It inherits the rasteriser's ceiling of 4 to 5 million.
- **three.js with its WebGPU renderer**: points are one pixel, larger ones are instanced quads ([same file as above](https://github.com/mrdoob/three.js/blob/3fd1b8ca6599f9df1a47e546dfc985fd2ac21a8e/src/materials/nodes/PointsNodeMaterial.js)); the renderer falls back to WebGL 2 where WebGPU is missing ([docs](https://threejs.org/docs/pages/WebGPURenderer.html)). Both routes were measured above and are no faster.
- **deck.gl** (9.4.2): built for maps. Its picking "can only distinguish between 16M items per layer" ([performance guide](https://deck.gl/docs/developer-guide/performance)), and its WebGPU support "is not production ready" ([WebGPU guide](https://deck.gl/docs/developer-guide/webgpu)).
- **regl, twgl**: thin wrappers over WebGL ([regl](https://github.com/regl-project/regl), last published 2024-11; [twgl](https://twgljs.org/), "a tiny WebGL helper library"). They save typing, bring no camera, and have the same ceiling.
- **Bare WebGL 2**: same ceiling, no compute shaders.
- **Bare WebGPU**: the only route to the compute pass. The cost is writing the camera and the device set-up by hand; a small matrix helper and the `@webgpu/types` typings cover most of it.

For up to about 4 million stars, three.js `Points` would be the least work. For 20 million, bare WebGPU is the only candidate that was measured to hold 60 fps.

### Brightness: how star renderers do it

- **Stellarium** turns magnitude into a radius through a model of the adapted eye. Below a radius of 1.2 pixels the star keeps that size and is dimmed instead (`luminance = r³ / 1.728`), below 0.3 it is dropped, above 8 the growth is damped to a square root, and the brightest get an extra halo. Blending is additive, `GL_ONE, GL_ONE` ([`computeRCMag` in StelSkyDrawer.cpp](https://github.com/Stellarium/stellarium/blob/6606bb0826f0bd45d401fe003757fca1dec7f45e/src/core/StelSkyDrawer.cpp)).
- **Stellarium Web Engine** does the same in the browser: a tone mapper turns magnitude into a display value, the radius is a power of it, stars under the minimum radius of 0.6 are enlarged to it and dimmed quadratically, under 0.25 skipped, capped at 50 ([`core_get_point_for_mag` in core.c](https://github.com/Stellarium/stellarium-web-engine/blob/e7ed3c82f3deefc22fc9ad830c0b03f18cfb7c10/src/core.c)). Stars are WebGL points with a bright core and a faint halo ([points.glsl](https://github.com/Stellarium/stellarium-web-engine/blob/e7ed3c82f3deefc22fc9ad830c0b03f18cfb7c10/data/shaders/points.glsl)).
- **Celestia** computes an opacity from the logarithm of a star's irradiance plus an exposure. Once opacity passes 1 the surplus enlarges the disc and adds a glare sprite ([`legacyPointAppearance` in pointstarrenderer.cpp](https://github.com/CelestiaProject/Celestia/blob/0fbdfd81a17144f460da00f42dcab1ad6c356954/src/celengine/pointstarrenderer.cpp)).
- **Gaia Sky** stores a pseudo-size per star derived from its absolute magnitude ([Star rendering](https://gaia.ari.uni-heidelberg.de/gaiasky/docs/master/Star-rendering.html)). Its shader subtracts the camera position, divides the pseudo-size by the distance each frame to get an apparent size, maps that to an opacity, then raises it to a "brightness power" and clamps it to get the size of the quad. Each star is an instanced quad with a soft texture and a white core ([vertex](https://github.com/langurmonkey/gaiasky/blob/57b06507241a3b0002a1a0162f240d293eb5b891/assets/shader/star.group.quad.vertex.glsl) and [fragment](https://github.com/langurmonkey/gaiasky/blob/57b06507241a3b0002a1a0162f240d293eb5b891/assets/shader/star.group.quad.fragment.glsl) shaders, GitHub mirror of the Codeberg repository). Its sliders are star brightness, magnitude multiplier, glow factor, point size and base star level ([visual settings](https://gaia.ari.uni-heidelberg.de/gaiasky/docs/master/quickstart/Qs-visual-settings.html)). Bloom and light glow are optional post-processing ([performance page](https://gaia.ari.uni-heidelberg.de/gaiasky/docs/master/Graphics-performance.html)).

The shared pattern, and the one to copy: brightness is recomputed from distance every frame; a faint star keeps a minimum size and gets dimmer rather than smaller; a bright star stops getting brighter at white and grows a glow instead; an exposure dial sits in front of it all.

Two things the compute pass does better than a float target. A 16-bit float has a 10-bit mantissa ([OpenGL ES 3.0.6 §2.1.2](https://registry.khronos.org/OpenGL/specs/es/3.0/es_spec_3.0.pdf)), 11 significant bits, so a contribution under about 1/2000 of what a pixel already holds is rounded away, which is the pulled-out view exactly. Integer sums are exact up to 4.29 billion units. The integers have a floor instead: whatever the scale (65 536 units to display white in the shader above), a star worth less than one unit adds nothing, so it needs rounding up or down at random in proportion for crowds of faint stars to still add up.

### Memory and loading

- 20 million × 16 bytes is 320 MB on the GPU, plus 71 MB for the integer buffer at 3024×1964, plus the same 320 MB kept in JavaScript for picking. Edge allocated a single `ArrayBuffer` of 8 GiB and refused 16 GiB (*measured*). MDN gives 8 GiB as Firefox's limit ([MDN](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Errors/Invalid_array_length)).
- Loading is `fetch`, `arrayBuffer()`, one copy into the GPU buffer. To show stars as they arrive, read the body in chunks ([MDN streams](https://developer.mozilla.org/en-US/docs/Web/API/Streams_API/Using_readable_streams)) and write each at its offset.
- Quantising placements to fewer bits buys nothing at this size.
- The 32-bit word: the benchmark packed red, green, blue and an 8-bit brightness. Real stars span far more than 8 bits of brightness, so a likely packing is a 16-bit absolute magnitude, an 8-bit index into a small colour table and 8 bits spare (my proposal, not tested).
- File order is free: random order was the worst case for the compute pass and it holds. Brightest first is a useful choice, because a lower star budget then becomes a smaller count with no other change. Gaia Sky's levels of detail are ordered by absolute magnitude for the same reason ([Sagristà et al.](https://vcg.iwr.uni-heidelberg.de/static/publications/Sagrista2019gaiaSky.pdf), section 3.1).

### Picking

- **CPU pass** (*measured*, Node 24 on the same CPU, same JavaScript engine as Edge): for each star, the distance along the click ray and the angle off it; among stars within 8 device pixels, keep the largest brightness over distance squared. Median 35 ms pulled out, 43 ms far out, 63 ms inside, 122 ms from the Sun. The radius held 860 test points from the Sun, 283 000 pulled out and 942 000 far out, which is why a ranking rule is needed.
- **GPU id pass** (*measured*, WebGL 2): draw all points with their index as colour into a 32-bit integer target, restricted to a 9×9 pixel box, and read the box back: 11 to 42 ms. Where several points share a pixel it returns the last one drawn. In WebGPU the read-back is asynchronous ([`mapAsync`](https://developer.mozilla.org/en-US/docs/Web/API/GPUBuffer/mapAsync)).
- **Library picking does not fit.** three.js tests every point in a loop against a threshold "in world units", not pixels ([Raycaster](https://threejs.org/docs/pages/Raycaster.html), [Points.js](https://github.com/mrdoob/three.js/blob/3fd1b8ca6599f9df1a47e546dfc985fd2ac21a8e/src/objects/Points.js)). deck.gl's colour picking stops at 16 million a layer.
- **From index to record.** Gaia's record id is "a 64-bit integer" ([Gaia DR3 data model](https://gea.esac.esa.int/archive/documentation/GDR3/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html)), beyond what a JavaScript number holds exactly. Simplest is to keep ids and all card values on the data side and have the viewer ask for row *i*.

### Precision and depth

- **Stored placements.** A 32-bit float has 24 significant bits ([WGSL](https://www.w3.org/TR/WGSL/#floating-point-types): `f32` is IEEE-754 binary32). Neighbouring values are 0.00006 pc apart at 512 to 1 024 pc and 0.0005 pc (about 100 astronomical units) at 4 096 to 8 192 pc. Gaia's median parallax uncertainty is 0.02 to 0.03 milliarcseconds for stars brighter than magnitude 15 ([Gaia DR3](https://www.cosmos.esa.int/web/gaia/dr3)), which at 1 000 pc is 20 to 30 pc. Storage is not the problem.
- **The camera.** The problem is subtracting two large, nearly equal numbers in 32-bit when the camera is near a star far from the Sun. The classic cure is to subtract the camera in two parts, high and low ([Ohlarik, "Precisions, Precisions"](https://help.agi.com/STKComponents/html/BlogPrecisionsPrecisions.htm)). Gaia Sky keeps the camera at the origin by adding "a translation to the transformation matrices", sends stars "as VBOs of float attributes", and treats the few stars close to the camera separately ([Sagristà et al.](https://vcg.iwr.uni-heidelberg.de/static/publications/Sagrista2019gaiaSky.pdf), sections 3.2 and 4.4.5).
- **Measured check.** One star at (8 000, 8 000, 0) pc, camera 0.01 pc in front of it and 0.0001 pc to the side, a shift smaller than a 32-bit step at 8 000. The star should land 17 pixels from the centre. With `(star - high) - low` in the shader it landed at the centre in WebGL 2 and in WebGPU compute, exactly where it lands with the low part left out, and the WebGPU point primitive lit no pixel in either case: the low part was lost. With `star - high` in the shader and the low part folded into the matrix on the CPU in 64-bit, it landed 17 pixels right of centre, as expected, in all three and with the shader above.
- **Depth.** With blend factors one and one the result is the sum of what was drawn ([WebGPU blending](https://www.w3.org/TR/webgpu/#blend-state)), whatever the order, and `atomicAdd` is a sum by construction. No depth attachment, no sorting. Markers go in an ordinary pass afterwards.

## Unverified

- **The real catalogue.** Random test points are not the sky. The far-out view and the two file orders bracket crowding and ordering, but real stars were not drawn.
- **A visible window.** Everything ran headless, where the browser's loop ticks at 60 Hz. Not confirmed on the panel itself, on battery, after a long run, or with other apps using the GPU.
- **Other browsers.** Only Edge 159 was run. Chrome, Safari 26 and Firefox 147 were not. Firefox's status is from the WebGPU group's page, not Mozilla's release notes.
- **Causes.** Why the rasteriser costs 4 ns a point on this GPU, and why the two-subtraction scheme loses its low part (probably the shader compiler regrouping the arithmetic), are inferences. Only the outcomes were measured.
- **The glow load.** The glow counts and sizes tested are stand-ins. Real ones depend on taste settings not yet made. The looped glows and the division by distance squared were measured in separate shaders, not together.
- **Proposed, not tested:** rounding at random for stars worth less than one unit; the 16-bit magnitude and colour-index packing (the benchmark packed red, green, blue and an 8-bit brightness); the brighter-than-white canvas mode; picking in a worker (measured in Node, not in a worker in the page).
- **Download time** of 320 MB from localhost was not measured; only the copy to the GPU was.
- **Not checked in code:** whether regl supports WebGL 2; how deck.gl's point layers draw.
- Stellarium, Celestia and Gaia Sky were read at the commits linked. Their constants are tuning and may change.

## Surfaced

- **The map's open point "whether about 20 million stars hold 60 fps" is answered yes, on one condition:** the viewer is built on the compute pass. Built on three.js `Points` or any library route, the answer becomes 4 to 5 million, which is a requirement change.
- **Risk to the time-box.** Bare WebGPU means no library to lean on for camera and controls. A cheap guard: make the first thing built a page that draws the real file with the shader above in a visible window and shows its frame time. If that fails, the fallback is fewer stars, and that goes to the owner.
- **For "how the stars reach the browser":** the proposal here is one flat file of 16-byte rows, the row number as the key, ids and card values staying on the data side and served by row. The search box then needs a way from a name or id to a row number and a placement.
- **The data side has to supply two derived values per star** in that file: an absolute brightness, which needs the distance, and a colour. Both are derived, so how they were derived belongs to the star's provenance. This touches the open dust question.
- **For ticket #9:** one exposure cannot serve both the sky from the Sun and the pulled-out view, where all the light lands in a small patch. Whether exposure follows the camera by itself or is a control is a taste call.
- **A behaviour to confirm:** in crowded views a click resolves to the brightest-looking star within a few pixels. Pulled out, that is one star out of hundreds of thousands under the pointer. "Click any star" is literally true only when zoomed in far enough to separate them.
- **Headroom.** 40 million points took 8 to 21 ms, so a later map that wants more stars has room up to about 30 million before any level-of-detail work.
