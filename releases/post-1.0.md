# Milky Way Atlas after 1.0

Ideas for after the launch. Each one gets grilled, assigned to a release, then split into issues with `/to-issues`.

Sources: the owner's notes (2026-12-19) and the [prototype map](https://github.com/forsington/milkywayatlas/issues/1)'s out-of-scope list. The public address and the production setup moved from that list to [1.0](1.0.md).

## 1.1

Moved out of 1.0 so it can launch sooner (grilled 2026-12-19).

- **Explanation page with visuals.** The info panel is text only. Move it to a page with pictures and charts.
- **Interesting things to look at.** A list to jump to.
- **Buy me a coffee.** A link on the landing and credits pages only, never inside the atlas. The owner picks the service.
- **Phone support.** Touch controls and a phone-sized layout (added 2026-12-20, moved up from Later).
- **Instructions.** How to use it and what the controls are.
- **An AI-tells pass.** Take out what reads as machine-made in the page and its copy.
- **A UX pass.** Align the sliders, improve the side panel, a general pass over the controls.

## Later

- **A louder launch.** A public post. Before it: check the server's bandwidth, and consider a smaller download or a CDN.
- **A fallback for browsers without WebGPU.**
- **Visit counts in the owner's weekly review.**

## New

- **An API.** The pipeline has normalised a lot of data: placements, colours, certainty, names and cross-ids for 16.7 million stars. Offering it could be useful to others.
- **Other galaxies.** Beyond the stars-only rule, so it needs its own requirements.

## More stars

- **More stars than a browser draws at once.** The full catalogue, streaming, levels of detail. `stars.bin` is already at the 256 MiB default size of one WebGPU buffer, so more stars means splitting it.
- **Stars fainter than G 14** under the certainty slider.
- **Search that also finds stars that cannot be placed.**

## More than measured placements

- **Stars with an estimated placement.**
- **Model-based distances for uncertain stars.**
- **A layer of synthetic objects.**

## More than stars

- **Planets, moons, nebulae, gas clouds, black holes, supernovae, stellar winds.**
- **High-definition effects** beyond a glow.
- **Stars moving over time.**

## Engineering

- **Draw the overlay on the GPU.** Labels, structure outlines and constellation lines are an SVG rebuilt every frame, and painting it is the remaining cost. Sky from the Sun at launch, all layers on / off: Zen 80 / 120 fps, Safari 40 / 60. Off, both run at their ceiling. Draw the lines and labels in WebGPU (or at least only when the camera moves) to close that gap.
- **CI for the pipeline and the viewer.** Tests and checks on every pull request. Today pull requests merge without it.
