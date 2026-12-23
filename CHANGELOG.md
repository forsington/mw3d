# Changelog

What changed in each release of the Milky Way Atlas, newest first. Plans for each release are in [`releases/`](releases/).

## 1.4 (unreleased)

### New

- **Two new maps, Metallicity and Age,** from Gaia DR4. Each has its scale, with how many stars are where on it, and the colour and brightness chart in its colours. Drag along the scale, or a box on the chart, to single stars out. Stars without a value are dimmed. Star sheets show both, with the Sun marked; a star's age comes with the range it lies in.
- **Light, Measured and Full: a switch under the star counter.** Light, where the first visit opens, is today's 16.7 million stars, 255 MB read once; after that the atlas opens on the stars you picked last, or on Light if streaming failed. Measured streams 111.7 million stars, each placed by its own parallax, as you fly. Full adds 983 million Estimated ones, whose parallax alone is too unsure: their distance is Bailer-Jones et al. 2021's estimate, and their card says so and shows the range it may lie in. The first time you pick Measured or Full, the atlas says how much it streams. The camera and the star you picked stay as they were, and the counter follows the switch.
- **Any star by its Gaia DR4 id,** in Measured and Full the new ones included. Searching for an Estimated star offers Full.

### Changed

- **Exposure keeps rising as you pull out,** to the top of its slider 100,000 light-years from the Sun. It used to stop rising about 50,000 light-years out, a little more than half as bright as it is there now.

### Fixed

- **Star clusters and nearby galaxies are drawn where they are, not as streaks pointing at the Sun.** A star whose motion across the sky and parallax agree with a globular cluster's, a large open cluster's more than 1,600 light-years away, or a galaxy's, is drawn at that object's distance, which is known far better than its own; its card names the object. A cluster or galaxy whose stars cannot be told from the field stars around it (more than a fifth of those that agree with it would be field stars) is left as it was. The Magellanic Clouds are now blobs 160,000 and 200,000 light-years away, and Sagittarius's core and the dwarf galaxies whose stars Gaia can tell from the Milky Way's are at their own distances, out to Leo I at 830,000 light-years: the camera can now go a million light-years from the Sun. Before, their faint stars were put where a model of the Milky Way has stars, 15,000 to 50,000 light-years out, as fans above and below the disc.
- **R Coronae Borealis is about 4,200 light-years away, not 81,500.** It was placed by Hipparcos's parallax, 0.04 ± 0.37 milliarcseconds, which bounds nothing, and called Measured. It now uses Gaia's parallax, which is good to within 43 percent. A naked-eye star whose parallax misses the bar of ten times its error is now labelled Uncertain, with its range. If its range has no far end, it goes to its Bailer-Jones estimate, labelled Estimated, or is left out (one star). A Hipparcos star takes whichever record, Hipparcos or Gaia, has the parallax that is the larger multiple of its error. Variable stars that Gaia saw fainter than Hipparcos did are matched to their Gaia record, so 19 of them are no longer drawn twice.

## 1.3 (2026-12-23)

### New

- **Real pictures of stars.** The star sheets of Betelgeuse, Antares, π¹ Gruis and R Doradus show the star's surface as telescopes have seen it, with its credit. R Doradus's is a film from ALMA. Two words at the top of the sheet switch between the picture and the star drawn beside the Sun.
- **A sheet for the Sun,** with five pictures from NASA's Solar Dynamics Observatory, each in a different light. Step through them with the arrows beside the picture, a tap on it or the arrow keys. Its distance through the year, size, brightness, light, mass, age, rotation and what it is made of, drawn as every star's values are, with the published figures and their sources below.
- **Jets from black holes.** GRS 1915+105, Cygnus X-1, V404 Cygni and MAXI J1820+070 throw out jets, a steady beam with knots travelling out along it, pointing the way radio telescopes have seen them.
- **A star counter** at the top right: how many stars are in view, and how many there are in all.
- **Fly to a star from its sheet,** with the same button as on the small card.
- **Variable stars by name.** Search finds R Doradus, RR Lyrae and some 6,000 more by their names as variable stars, and their sheets are titled by them.
- **A logo:** the Sun as a white dot in a black circle with 33 rays. It stands beside the title, in browser tabs and on phone home screens.

### Changed

- **Stars look more like the night sky.** They are points of light whose brightness follows their magnitude, with a faint glow round the brightest, in every view. The bloom and lens of 1.2 are gone, and with them the two Glow dials. The landing page's picture and the film for browsers without WebGPU show the new look.
- **Black holes up close are sharper and faster.** Light that has gone all the way round a hole shows as a thin ring at the edge of its shadow. The far side of a disc of gas shows as it was a moment earlier, because its light takes longer to arrive. When you hold still, the picture sharpens.
- **The film for browsers without WebGPU** is sharp on Retina screens and flies between the views instead of cutting. Phones get a smaller copy.
- R Doradus and π¹ Gruis have a published size in place of N/A.
- The credits page lists each picture, the jets' sources and the Sun's published values.

### Fixed

- Safari no longer stands still for seconds on the way to Cygnus X-1.
- The gas round Sagittarius A* looks the same below its plane as above. Seen side on, it was cut off at a level line.
- A structure's name no longer comes up over the star sheet when the sky moves under a resting mouse.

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
