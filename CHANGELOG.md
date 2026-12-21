# Changelog

What changed in each release of the Milky Way Atlas, newest first. Plans for each release are in [`releases/`](releases/).

## Unreleased

- **Maps.** A Maps button in the dock colours the stars by temperature, as always, or by star type: main sequence, subgiants, giants and white dwarfs, corrected for dust. Click a type, or drag a box on the colour and brightness chart, to single those stars out.
- **A star up close.** Fly to a star and its surface churns: dark filaments, white-hot active regions with loops above them, a glowing edge and eruptions, the way the Sun looks in extreme ultraviolet. Every star in the atlas has it. Colour and size are the star's own; where the size is not known it is drawn at the size its brightness and colour suggest, and its card still says N/A. The detail keeps growing as you come nearer.
- A shorter README. The disk figures moved to the pipeline README.

## 1.1 (2026-12-20)

### New

- **A new look.** A dock at the bottom holds search, five views, Places and the menu. The controls are black and white, and colour is kept for what is drawn in space. The type is Oxanium.
- **Five views:** Sky, Neighbourhood, Galaxy, Top and Side.
- **Phones and tablets.** Touch controls: one finger turns, a pinch moves, two fingers slide, a tap picks and a double tap flies. Phones that cannot hold all 16.7 million stars draw the brightest 8.4 million and say so.
- **Places.** Thirteen places to fly to, from Proxima Centauri to the galactic centre.
- **The star sheet.** One pane: the star next to the Sun at true scale, then its size, temperature and light against the Sun's, then every fact in one column.
- **Star sizes.** Worked out from each star's light and temperature (Torres 2010). Where that cannot be done, a published size: measured discs from the JMDC catalogue, or a published radius, such as Betelgeuse's from Joyce et al. 2020.
- **About this atlas.** One panel with five charts drawn from the atlas's own data.
- **A controls card** on the first visit, and a ? button to open it again.

### Changed

- Distance error is coloured green to red, so it can't be mistaken for a star's colour.
- Every scale reads low on the left and high on the right.
- Lines and labels are drawn on a canvas, which is faster than SVG.
- On phones, panels sit low and leave what they describe in view.
- The camera stops 200,000 light-years from the Sun.
- The address bar keeps only what you changed.

### Fixed

- A double-click flies to the star you clicked, not to the one picked before.
- Dragging circles the picked star only while it is on screen.
- Searching for a star's name finds the star before a structure of the same name (Polaris).
- The star's tag no longer covers its star.

## 1.0 (2026-12-20)

The first public release, at [milkywayatlas.space](https://milkywayatlas.space).

- 16.7 million stars from Gaia DR4 and Hipparcos, each placed by its own measured parallax, in WebGPU.
- A landing page with a picture rendered from the real stars, and a credits page listing every catalogue and its licence.
- Layers: constellations, globular and open clusters, young associations, star-forming clouds, the Radcliffe Wave, the Local Bubble, and the spiral arms and bar.
- Search by name or catalogue number, and a card for every star.
- A certainty slider that hides stars whose distance is less sure.
- Slower computers draw fewer stars, brightest first, so the view stays smooth.
