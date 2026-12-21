<h1 align="center">Milky Way Atlas</h1>

<p align="center"><img src="docs/atlas.gif" alt="The atlas flying out from the Sun: the sky with its constellations, the stars around the Sun, the whole galaxy, then the galaxy side on" width="640"></p>

<p align="center">A 3D map of the Milky Way built from 16.7 million measured stars, in the browser.<br><a href="https://milkywayatlas.space"><b>milkywayatlas.space</b></a></p>

The atlas holds every star brighter than Gaia magnitude 14 with a positive parallax, each placed by its own parallax. Hipparcos fills in the brightest stars, which Gaia cannot measure well. No star is made up. Up close, a star's size and colour come from its data, and its surface is drawn as a star of that kind looks. It runs on WebGPU: Chrome, Edge, Safari 26, Firefox on Windows and Apple Silicon Macs, and phones with WebGPU.

### Run it locally

```sh
make atlas   # then open http://localhost:5177
```

You need [uv](https://docs.astral.sh/uv/), [pnpm](https://pnpm.io/), `make` and a browser with WebGPU. The stars come from the [pipeline](pipeline/README.md), which fetches the catalogues from ESA's archive with no account: about 2 hours, once. `make check` runs the type check and the recipe tests.

### Documentation

- [The pipeline](pipeline/README.md): catalogue rows to placed stars, and the disk it needs
- [Glossary](GLOSSARY.md): the words the code and docs use
- [Releases](releases/): what each release holds and what comes next
- [Credits](https://milkywayatlas.space/credits.html): every catalogue and dataset, with its authors and licence

The 2022 proof of concept in Go and g3n is tagged `poc-2022-g3n`.

### Licence

- The code: [MIT](LICENSE)
- The data: each catalogue keeps its own licence. Gaia and Hipparcos are CC BY-NC 3.0 IGO, the constellation figures CC BY-SA 4.0.
