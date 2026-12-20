# Milky Way Atlas

A 3D atlas of the Milky Way drawn from real star measurements only. It holds 16.7 million stars: every star brighter than Gaia magnitude 14 with a positive parallax, each placed by its own parallax. Hipparcos fills in the brightest stars, which Gaia cannot measure well. It runs in the browser on WebGPU at <https://milkywayatlas.space>.

Words follow [`GLOSSARY.md`](GLOSSARY.md). Release plans are in [`releases/`](releases/).

## Parts

- `pipeline/`: the data side. It fetches the catalogues and turns each row into a placement, a colour and a brightness, with checks against known stars. Python, astropy, DuckDB, Parquet. See [`pipeline/README.md`](pipeline/README.md).
- `viewer/`: the atlas. TypeScript and plain WebGPU, served by Vite, with a small Python server (`cards.py`) for star cards and search.

Catalogue data never enters git. Everything is written under `data/`, which is ignored.

## Build and run

Needs [uv](https://docs.astral.sh/uv/), [pnpm](https://pnpm.io/), `make`, and a browser with WebGPU (Chrome, Edge, Safari 26, or Firefox on Windows and Apple Silicon Macs).

1. **Build the stars.** Follow [`pipeline/README.md`](pipeline/README.md). It fetches from ESA's archive with no account, about 2 hours once, and writes `data/stars/`.
2. **Run the atlas.** `make atlas`, then open <http://localhost:5177>.

The first `make atlas` builds the viewer's files under `data/look/` (`make files` rebuilds them). It then starts the card server on port 5178 and the viewer on port 5177. The card server fetches the star-name lists itself the first time.

The structure markers read `data/structures/`, which the [structure-markers research](https://github.com/forsington/milkywayatlas/blob/research/structure-markers/docs/research/structure-markers.md) fetched. The scripts that fetch it are not in the repo yet.

`make check` runs the type check and the recipe tests.

In the atlas, the `i` button explains everything on screen.

## Disk

To serve the atlas: 3.5 GB, in `data/look/` and `data/structures/`. Of that, the star cards are 3.3 GB, `stars.bin` 255 MB, the names 0.8 MB and the structures 84 KB. The browser downloads `stars.bin` and the structures. The cards and names stay on the server and answer through `/api`.

To build from scratch: about 400 GB read over the network, of which 6.3 GB is kept in `data/` (3.1 GB of fetched rows and 3.2 GB of stars). Add the 3.5 GB above. The build also needs about 9 GB of working files for a while; `uv run build_stars.py clean` deletes them.

## Licence

The code is under the [MIT licence](LICENSE). It covers the code only. Each catalogue and dataset the atlas uses keeps its own licence. Gaia and Hipparcos data, for example, are CC BY-NC 3.0 IGO, and the constellation figures are CC BY-SA 4.0.

## Credits

The [credits page](https://milkywayatlas.space/credits.html) ([`viewer/credits.html`](viewer/credits.html)) lists every catalogue and dataset, with its authors, a link and its licence.

## History

The 2022 proof of concept in Go and g3n is tagged `poc-2022-g3n`.
