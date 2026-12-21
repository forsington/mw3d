# Milky Way Atlas after 1.0

Ideas for after the launch. Each one gets grilled, assigned to a release, then split into issues with `/to-issues`.

Sources: the owner's notes (2026-12-19) and the [prototype map](https://github.com/forsington/milkywayatlas/issues/1)'s out-of-scope list. The public address and the production setup moved from that list to [1.0](1.0.md).

## 1.1

Planned in [1.1](1.1.md) (grilled 2026-12-20): the design pass, phones and tablets, the overlay on a canvas, the expanded info panel, places to look at, the controls card, the README with a GIF.

## 1.2

Planned in [1.2](1.2.md) (grilled 2026-12-20): the solar system, the speedometer, new objects, maps, a star up close, CI, a video for browsers without WebGPU, a faster first load, and the public post.

## 1.3

More stars (the about 115 million measured), the shader and memory work, metallicity and age, the decision on estimated distances and theory, and black holes up close made sharper and faster (baked light paths, the photon ring's fine rings, light travel time, still frames that sharpen; spin and a picture to save still to decide). See [1.2](1.2.md#13). Also the look: stars as pinpricks of light until you are close, still varying in brightness ([#80](https://github.com/forsington/milkywayatlas/issues/80)).

## Later

- **Sponsors.** Dropped from 1.1 (2026-12-20). The Gaia and Hipparcos data are CC BY-NC 3.0 IGO, and ESA's archive terms ask for authorisation before any use that "directly or indirectly generates a financial gain". Only with ESA's written OK.
- **A fallback renderer for browsers without WebGPU.** 1.2 shows a video instead. A WebGL2 renderer is about four to six sessions, and keeps both in step after.
- **Visit counts in the owner's weekly review.**
- **Real extents for star-forming clouds.** Filed 2026-12-20. Today each cloud is a + and a name, because the catalogue (Zucker et al. 2020) gives a distance and a position but no size. Find a catalogue with sizes or shapes, and draw the clouds from it. Never a made-up size.
- **Pulsars with a measured parallax** (418 in the ATNF catalogue) and **star-forming regions with radio parallaxes** (about 200, Reid et al. 2019).
- **The 3D dust map** (Edenhofer et al. 2024), volume-rendered.
- **Show how different stars are in size.** Filed 2026-12-20. Stars range from red dwarfs a tenth of the Sun's size to supergiants like Betelgeuse, hundreds of times bigger. Find a way to see and compare that, for example the picked star beside the Sun at true scale, or a size scale in the star sheet. The radius each star is drawn at, from its brightness and colour, already exists in the viewer.

- **A logo.** Postponed 2026-12-21: about 30 takes around the jump to lightspeed and an A, from glowing bursts to flat wedges, and none was right. They are kept on the branch `prototype/logo` (`viewer/logos.ts`, drawn on the landing page). Until then the tab has no icon.

## New

- **An API.** The pipeline has normalised a lot of data: placements, colours, certainty, names and cross-ids for 16.7 million stars. Offering it could be useful to others.
- **Other galaxies.** Beyond the stars-only rule, so it needs its own requirements.

## More stars

- **More stars than a browser draws at once.** The about 115 million measured stars are [1.3](1.2.md#13). Beyond them, the full catalogue waits on the modelling decision.
- **Stars fainter than G 14** under the certainty slider.

## More than measured placements

- **Stars with an estimated placement.**
- **Model-based distances for uncertain stars.**
- **A layer of synthetic objects.**

## More than stars

- **Planets, moons, nebulae, gas clouds, black holes, supernovae, stellar winds.** 1.2 adds the solar system's planets, black holes and planetary nebulae. The rest wait for measured distances or the modelling decision.
- **High-definition effects** beyond a glow. 1.2 adds a star up close and bloom.
- **Stars moving over time.**

## Engineering

- **Draw the overlay in WebGPU.** Only if the canvas overlay in [1.1](1.1.md) is not enough. Lines, rings and glows as shaders; text needs a glyph atlas, the hard part. About three to five sessions. At launch, sky from the Sun with all layers on or off: Zen 80 or 120 fps, Safari 40 or 60.
