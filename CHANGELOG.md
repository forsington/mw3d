# Changelog

What changed in each release of the Milky Way Atlas, newest first. Plans for each release are in [`releases/`](releases/).

## 1.2.1 (2026-12-21)

### New

- **A handle on the small card** at the top of the screen, to drag it out of the way. It goes back to its place when you pick something else.
- **The version** in a corner of the landing page, linking to this changelog.

### Changed

- The stars download from a content delivery network: faster for most visitors, and many can arrive at once. If it fails, the atlas falls back to its own server.
- The solar system is the second view in the dock, after the sky. The keys follow: 1 Sky, 2 Solar system, 3 Neighbourhood, 4 Galaxy, 5 Top, 6 Side.

### Fixed

- A long flight, to Cygnus X-1 for example, no longer pauses with the camera looking sideways and then swings round. It turns toward where it is going from the start.
- The atlas no longer stalls the first time you come near a black hole.
- The page no longer scrolls on phones.

## 1.2 (2026-12-21)

### New

- **A star up close.** Fly to a star and its surface churns: dark filaments, white-hot active regions with loops above them, a glowing edge and eruptions, the way the Sun looks in extreme ultraviolet. Every star has it, in its own size and colour. The surface itself is drawn, not measured. Where a star's size is not known, it is drawn at the size its brightness and colour suggest, and its card says N/A.
- **Black holes up close.** Thirty of them, from Gaia BH21, 650 light-years away, to Sagittarius A* at the centre. Each is drawn at the size its mass gives it and bends the light of the atlas's own stars around it. The ones known to feed have a disc of hot gas.
- **The solar system.** A sixth view: the Sun, the eight planets where they are today, the Moon, Voyager 1 and 2, New Horizons, and the points where the Voyagers crossed the heliopause. Up close the planets and the Moon wear NASA's image maps.
- **Maps.** A Maps button colours the stars by temperature, as always, or by star type: main sequence, subgiants, giants and white dwarfs, corrected for dust. Click a type, or drag a box on the colour and brightness chart, to single those stars out.
- **More kinds of objects:** 2,917 stars with planets, with their 3,948 planets listed in the star sheets, 148 white dwarfs and 403 planetary nebulae.
- **A speedometer** under the distance: your speed as a multiple of the speed of light, and stars that stretch into streaks as you go faster.
- **Places in groups,** 21 of them now, with seven black holes, Voyager 1 and the Helix Nebula.
- **Search finds stars that cannot be placed,** and says why.
- **A short film of the atlas** on the landing page for browsers without WebGPU.

### Changed

- The atlas opens close to the Sun, with the Sun as a disc.
- Flying to a star lands at the same distance from every star up to ten times as wide as the Sun, so you can compare their sizes. Bigger stars are seen from farther back, and the largest do not fit the screen.
- The atlas opens after the brightest 8.4 million stars, half the download. The rest arrive while you look around.
- What you have picked stays still on the screen while you circle it, and the wheel moves smoothly.
- A star with no measured colour shows N/A for its size and temperature.

### Fixed

- Clicking a star in a constellation picks the star, not the constellation.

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
