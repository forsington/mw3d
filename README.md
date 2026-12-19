# mw3d

A 3D atlas of the Milky Way drawn from real star measurements only: every star brighter than Gaia magnitude 14 with a positive parallax, 16.7 million of them, each placed by its own parallax. Plus Hipparcos for the brightest stars, which Gaia cannot measure well.

The prototype passed its go or no-go on 2026-12-19 ([the map](https://github.com/forsington/mw3d/issues/1)). It is being readied for launch. Words follow [`GLOSSARY.md`](GLOSSARY.md).

## Parts

- `pipeline/`: the data side, kept and documented. It fetches the catalogues and turns each row into a placement, a colour and a brightness, with checks against known stars. Python, `astropy`, DuckDB, Parquet. See [`pipeline/README.md`](pipeline/README.md).
- `viewer/`: the atlas in the browser, kept (owner, 2026-12-19). TypeScript and plain WebGPU, served by Vite, with a small Python card server for star cards and search.

Catalogue data never enters git: everything is written under `data/`, which is ignored.

## Run it

Needs [uv](https://docs.astral.sh/uv/), [pnpm](https://pnpm.io/) and Microsoft Edge or another browser with WebGPU.

1. Get the stars onto disk: follow `pipeline/README.md` (about 2 hours of fetching, once).
2. `make atlas`, then open <http://localhost:5177>.

`make atlas` builds the viewer's files under `data/look/` the first time (`make files` rebuilds them). It then starts the card server on port 5178 and the viewer on port 5177. The structure markers read `data/structures/`, which the [structure-markers research](https://github.com/forsington/mw3d/blob/research/structure-markers/docs/research/structure-markers.md) fetched.

In the atlas, the `i` button explains everything on screen: the numbers, where the stars come from, how sure each distance is, colour, dust, and the keys.

## History

The 2022 proof of concept in Go and g3n is tagged `poc-2022-g3n`.
