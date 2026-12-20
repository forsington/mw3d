# Milky Way Atlas after 1.0

Ideas for after the launch. Each one gets grilled, assigned to a release, then split into issues with `/to-issues`.

Sources: the owner's notes (2026-12-19) and the [prototype map](https://github.com/forsington/milkywayatlas/issues/1)'s out-of-scope list. The public address and the production setup moved from that list to [1.0](1.0.md).

## 1.1

Planned in [1.1](1.1.md) (grilled 2026-12-20): the design pass, phones and tablets, the overlay on a canvas, the expanded info panel, places to look at, the controls card, the README with a GIF.

## Later

- **Sponsors.** Dropped from 1.1 (2026-12-20). The Gaia and Hipparcos data are CC BY-NC 3.0 IGO, and ESA's archive terms ask for authorisation before any use that "directly or indirectly generates a financial gain". Only with ESA's written OK.
- **A louder launch.** A public post. Before it: check the server's bandwidth, and consider a smaller download or a CDN.
- **A fallback for browsers without WebGPU.**
- **Visit counts in the owner's weekly review.**
- **Real extents for star-forming clouds.** Filed 2026-12-20. Today each cloud is a + and a name, because the catalogue (Zucker et al. 2020) gives a distance and a position but no size. Find a catalogue with sizes or shapes, and draw the clouds from it. Never a made-up size.
- **Show how different stars are in size.** Filed 2026-12-20. Stars range from red dwarfs a tenth of the Sun's size to supergiants like Betelgeuse, hundreds of times bigger. Find a way to see and compare that, for example the picked star beside the Sun at true scale, or a size scale in the star sheet. The radius each star is drawn at, from its brightness and colour, already exists in the viewer.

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

- **Draw the overlay in WebGPU.** Only if the canvas overlay in [1.1](1.1.md) is not enough. Lines, rings and glows as shaders; text needs a glyph atlas, the hard part. About three to five sessions. At launch, sky from the Sun with all layers on or off: Zen 80 or 120 fps, Safari 40 or 60.
- **CI for the pipeline and the viewer.** Tests and checks on every pull request. Today pull requests merge without it.
