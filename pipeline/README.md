# Pipeline: catalogue rows to the atlas's stars

The data side of the Milky Way Atlas. It fetches rows from the catalogues, decides which stars have a measured placement and how certain every other star's distance is, and works out each star's placement, colour and brightness. The viewer reads what this writes.

Words follow [`GLOSSARY.md`](../GLOSSARY.md). Catalogue data never enters git: everything here writes under `data/`, which is ignored.

## Run it

Needs [uv](https://docs.astral.sh/uv/). No account anywhere.

```sh
cd pipeline
uv run fetch_bulk.py gaia_source              # 2,813 files, 194 GB read, 2.9 GB kept; 36 min at 88 MB/s
uv run fetch_bulk.py gaia_source_uncertain    # the rest of G < 14, same files again: 194 GB read, 69 MB kept; 58 min at 56 MB/s
uv run fetch_bulk.py nss_acceleration_astro   # binaries, small
uv run fetch_bulk.py nss_two_body_orbit       # binaries, small
uv run fetch_hipparcos.py                     # two queries to the ESA archive; minutes when it is busy
uv run build_stars.py prepare                 # repair binaries, list stars that lack a bias value
uv run fetch_bulk.py all_source_astrometry    # the bias value for those stars; 43 GB read, 8 min
uv run build_stars.py build                   # cut, certainty, duplicates, merge, recipe; 100 s
uv run checks.py                              # the check table
uv run build_stars.py clean                   # optional: delete data/build, 9 GB of working files
```

Every fetch can be stopped and run again; it skips the files it already has. The sizes and times are from the runs of 2026-12-18 and, for the uncertain stars, 2026-12-19. After them, `data/` holds 6.3 GB: 3.1 GB of fetched rows and 3.2 GB of stars.

For 1.4 ([#95](https://github.com/forsington/milkywayatlas/issues/95)) there are two more tables. Nothing is built from them yet, and each writes only to its own folder, `data/gaia_source_all/` and `data/ap_xp/`:

```sh
uv run fetch_bulk.py gaia_source_all --max-output-gb 250 --min-free-gb 150   # 2,813 files, 202 GB read, 164 GB kept; 62 min at 55 MB/s
uv run fetch_bulk.py ap_xp --max-output-gb 60 --min-free-gb 150              # 2,000 files, 22 GB read, 23 GB kept; 7 min at 52 MB/s
```

`gaia_source_all` reads the same files as `gaia_source` and keeps every star with a parallax or a distance estimate, at every brightness, with DR4's distance estimate and metallicity added to the columns: 1,546,659,762 of 2,000,033,276 rows, 992,124,238 of them with an estimate, at 106 bytes a row.

`ap_xp` reads `Astrophysical_parameters/ApXp` for what `GaiaSource` lacks: the estimate's lower and upper bounds, and two ages in gigayears with their bounds, `age_gspphot` and `age_flame`. A lower and an upper bound are the 16 and 84 percent levels. `flags_flame` is the quality flag of the second age. 998,981,564 rows, joined to `gaia_source_all` on `source_id`: every star with an estimate has its row here, with the estimate inside its bounds, and an `age_gspphot`; 521,560,279 have an `age_flame`. 6,857,326 rows have no star in `gaia_source_all`.

Both were fetched on 2026-12-22 and read back: every file opened, every column read, the row counts equal to the manifests', no `source_id` twice. The sizes are file lengths; on disk the two folders stood at 202 GB after the fetch, because a file just written takes more than its length.

The estimated layer's catalogue, Bailer-Jones et al. 2021, photogeometric ([#105](https://github.com/forsington/milkywayatlas/issues/105)), writes only to `data/bailer_jones/`. The file of each `gaia_source_all` file has the same name, and the same stars sorted by `source_id`, with a distance and its bounds; the header of `fetch_bailer_jones_all.py` explains the layout:

```sh
caffeinate -i uv run fetch_bailer_jones_all.py    # GAVO's dump, 53.5 GB read as a stream; 1,214,541,326 rows, 16.4 GB kept; 59 min
```

It reads GAVO's full table dump and keeps no copy of it. The dump has 1,467,744,818 rows, 1,346,621,631 of them with a photogeometric distance; both are the published counts. The rows go to DR4 through `Dr3Neighbourhood`'s probable match:
- 1,181,989,289 rows go to an atlas star of the same number;
- 32,552,037 go to an atlas star of another number;
- 132,084,178 catalogue rows are no atlas star's match;
- 3,873 DR3 stars are the match of two atlas stars.

The rows of the thinned sample are identical to the TAP fetch's. An estimate is held by 97.6% of the atlas stars brighter than G 17, 93.8% from 17 to 19 and 69.0% fainter. Fetched on 2026-12-23. A rerun skips what is done and checks it again.

For 1.4's prototype ([#99](https://github.com/forsington/milkywayatlas/issues/99)) there is a thinned sample of those two tables: one star in 53 (`source_id % 53 = 0`) of every star the atlas could place, by a measured placement or by a distance estimate, at three depths. It is written to `data/sample-1.4/` and nowhere else, and a depth is a data folder today's viewer and server draw. `build_sample.py` says who is in and what a depth's folder holds.

```sh
uv run build_sample.py thin                                                              # 29,187,818 and 18,855,967 rows; 2 min
uv run fetch_bulk.py sample_lmc_smc_members --max-output-gb 6 --min-free-gb 150          # 25 files, 4 GB read
uv run fetch_bulk.py sample_all_source_astrometry --max-output-gb 8 --min-free-gb 150    # 2,817 files, 42 GB read; 14 min
uv run fetch_bulk.py sample_dr3_neighbourhood --max-output-gb 6 --min-free-gb 150        # 1,788 files, 28 GB read; 8 min
uv run fetch_bailer_jones.py                                                             # 493 queries to GAVO's TAP service; 53 min
uv run build_sample.py build                             # data/sample-1.4/gspphot/{g17,g19,all}; 3 min
uv run build_sample.py build --estimates bailer_jones    # data/sample-1.4/bailer_jones/{g17,g19,all}; 4 min
uv run compare_estimates.py                              # the two catalogues of estimates against the parallaxes; 2 min, 3 GB
```

| stars (each stands for 53) | G < 17 | G < 19 | every brightness |
| --- | --- | --- | --- |
| estimates from Gaia DR4's `distance_gspphot` | 2,819,980 | 9,654,198 | 15,835,039 |
| estimates from Bailer-Jones et al. 2021, photogeometric | 2,814,343 | 9,616,068 | 20,648,359 |
| of them with a measured placement, in both | 1,617,304 | 2,057,048 | 2,090,500 |

The sample holds 19.4 GB with both sets built, under its limit of 20 GB; `compare_estimates.py` needs 3 GB of that for its own table, so run it before the second set or remove its table after.

`data/all_source_astrometry` was fetched on 2026-12-18, before `gaia_source_uncertain` existed. To top it up instead of fetching it again, run `uv run fetch_bulk.py all_source_astrometry_uncertain` after `prepare`: it reads the same files for the stars `prepare` lists as still missing (42 GB read, 4 min). A fresh run needs only `all_source_astrometry`.

## What comes out

In `data/stars/`:

| File | Holds |
| --- | --- |
| `stars.parquet` | One row per star drawn, brightest first: every star brighter than G 14 with a positive corrected parallax, measured or uncertain. |
| `hipparcos_objects.parquet` | Every Hipparcos star: its Gaia record if it has one, and which of the two is drawn. |
| `naked_eye_unmeasured.parquet` | Naked-eye stars that pass neither catalogue's bar ([#13](https://github.com/forsington/milkywayatlas/issues/13)). Drawn at their certainty since [#15](https://github.com/forsington/milkywayatlas/issues/15): each has its row from `stars.parquet` and `drawn` true. The few with no positive parallax in any record have only their Hipparcos values and `drawn` false. |
| `summary.json` | The counts. |
| `checks.md` | The check table from the last run of `checks.py`. |

Columns of `stars.parquet`:

- **Which record.** `catalogue` names the catalogue the star is drawn from: Gaia DR4, the Hipparcos new reduction, or, for a few stars missing from it, the 1997 Hipparcos catalogue. `source_id` is its Gaia DR4 record and `hip` its Hipparcos number. A star in both has both; the one that is not `catalogue` is the record that was set aside.
- **How certain.** `allowed_relative_error` is the star's certainty, the number the certainty slider sets: its allowed error over the parallax it is placed with, 0.1 being 10 percent. `measured_placement` is true for the stars with a measured placement, the slider's default. Every one of them is at 10 percent or less; a few stars at 10 percent or less are not measured placements (see the steps below), so the default view is `measured_placement`, not `allowed_relative_error <= 0.1`.
- **What is drawn.** `x`, `y`, `z`: the placement, in parsecs from the Sun, x towards the galactic centre, y along the galaxy's rotation, z towards the north galactic pole. `temperature_k` and `colour_index` (BP−RP) give the colour. `v_mag` is the brightness seen from the Sun and `abs_mag_v` the brightness from 10 parsecs.
- **How it was worked out.** `distance_pc` with `distance_near_pc` and `distance_far_pc` (one stated error either way; the far end is infinite where the parallax minus its error is not positive), `parallax_used` (after the bias is removed), `parallax_allowed_error` (the allowed error: a measured placement's `parallax_used` is at least 10 times this), `bias` and `bias_from`, `parallax_from` (the table the parallax came from), `colour_from`, `v_from`, `ra_used` and `dec_used` (the direction at J2017.5).
- **What the catalogue published.** Gaia's columns under their own names; Hipparcos's with the prefix `hip_`.

## The steps and where each was decided

| Step | What | Decided in |
| --- | --- | --- |
| Fetch | ESA's bulk Parquet files, read column by column with DuckDB. A superset of the cut is kept so the cut can move without a second fetch. A second pass keeps every other row brighter than G 14. | [#2](https://github.com/forsington/milkywayatlas/issues/2), [#8](https://github.com/forsington/milkywayatlas/issues/8), [#15](https://github.com/forsington/milkywayatlas/issues/15) |
| Repair | Binaries that DR4 left without a parallax take theirs from the binary-star tables. | [#3](https://github.com/forsington/milkywayatlas/issues/3) |
| Bias | `tentative_parallax_bias` from `gaia_source`; where that is empty, the same star's value in `all_source_astrometry`. | [#4](https://github.com/forsington/milkywayatlas/issues/4), [#8](https://github.com/forsington/milkywayatlas/issues/8) |
| Cut | Two tests. Corrected parallax at least 13 times its stated error, 26 times if the single-star fit was poor, not flagged unreliable, G < 14. And the parallax the star is placed with at least 10 times its allowed error: the stated error times 1.3 (or 2.6), with 7 microarcseconds added in quadrature because the bias correction is itself uncertain. | [#3](https://github.com/forsington/milkywayatlas/issues/3), [#14](https://github.com/forsington/milkywayatlas/issues/14) |
| Certainty | Every star with a positive corrected parallax is drawn, with its allowed error over that parallax. The allowed error is the one above, with the factor 2.6 also for rows Gaia flags `unreliable_astrometry` (Hipparcos: twice the stated error). Stars with a measured placement are the slider's default. Stars at 10 percent or less that fail the first test (flagged rows, and rows whose bias comes from `all_source_astrometry` and which fail it on the uncorrected parallax) are not measured placements, so the default set stays the one of [#14](https://github.com/forsington/milkywayatlas/issues/14). Stars placed more than 25 kpc from the galactic centre are left out. | [#13](https://github.com/forsington/milkywayatlas/issues/13), [#15](https://github.com/forsington/milkywayatlas/issues/15) |
| Duplicates | Rows within 120 mas of each other are one object; a row with a measured placement stays over one without, then the smaller parallax error. | [#8](https://github.com/forsington/milkywayatlas/issues/8) |
| Merge | One record per star across Gaia and Hipparcos, matched by position and brightness. A measured record wins over an uncertain one; then the smaller allowed error wins. | [#5](https://github.com/forsington/milkywayatlas/issues/5), [#15](https://github.com/forsington/milkywayatlas/issues/15) |
| Recipe | `recipe.py`: distance, placement, colour, brightness. | [#4](https://github.com/forsington/milkywayatlas/issues/4) |

## Tiles (1.4)

For 1.4's streaming engine ([#100](https://github.com/forsington/milkywayatlas/issues/100)), `build_tiles.py` cuts today's `stars.bin` into an octree of tiles: each keeps the 65,536 brightest stars of its cube that no tile above it took, brightest first, and is read and drawn in pages of 8,192. It writes the tile files, their index, the star types a tile, and the row maps between a row of `stars.bin` and a row in tile order, into a folder named by a hash of its content, and checks on the way that every star is in exactly one tile, that the light of the tiles adds up to the light of the stars (by tile, page and octant), and that the files read back equal the stars. The viewer reads them with `?stars=tiles`, fetching pages as its cut wants them; the file's header at the top of `build_tiles.py` says what each file holds. The index is at version 3: each tile's file starts with its light map, the summed light of the catalogued stars in its cube, its own and all below it, in cells of a grid 16 a side by colour (`ATLAS_MAP_GRID` sets the grid), so a build from before has to be made again. The check adds that every tile's map less its own stars and its children's maps is nothing but rounding: every star counted once.

```sh
ATLAS_TILES=../data/tiles uv run build_tiles.py     # 16,712,768 stars: 447 tiles, 2,267 pages, 11 levels, 1.6M map cells; 1.5 min, 417 MB
uv run test_tiles.py                                # the rules, on made-up stars
```

The viewer's dev server and the card server read the same folder from `ATLAS_TILES` (by default `data/tiles`); the viewer's `/api` goes to `ATLAS_API` (by default the card server on 5178).

## Three things to know before changing the fetch

- DuckDB keeps every byte it reads from a remote file in memory unless told not to. `fetch_bulk.py` switches that off, limits DuckDB to 4 GB and stops itself if the process holds more than 8 GB. The first run without this held 41 GB and pushed the Mac out of memory.
- A fetch can be given two limits, and a large one should be: `--max-output-gb` stops the run before the table's folder takes more than that on disk, `--min-free-gb` before the disk has less than that free. The run finishes the files it is reading, ends its log with a line that starts `STOPPED:` and resumes when run again. `kill` stops it the same way. A file just written takes up to a tenth more disk than its length for a while, and the limit counts that.
- The ESA archive's query service can return part of a result with status OK. `fetch_hipparcos.py` counts first and refuses a fetch that does not match.

## Disk

Catalogue data never enters git: everything is written under `data/`, which is ignored.

To serve the atlas: 3.5 GB, in `data/look/` and `data/structures/`. Of that, the star cards are 3.3 GB, `stars.bin` 255 MB, the names 0.8 MB and the structures 84 KB. The browser downloads `stars.bin` and the structures. The cards and names stay on the server and answer through `/api`.

To build from scratch: about 400 GB read over the network, of which 6.3 GB is kept in `data/` (3.1 GB of fetched rows and 3.2 GB of stars). Add the 3.5 GB above. The build also needs about 9 GB of working files for a while; `uv run build_stars.py clean` deletes them.

The structure markers read `data/structures/`, which the [structure-markers research](https://github.com/forsington/milkywayatlas/blob/research/structure-markers/docs/research/structure-markers.md) fetched. The scripts that fetch it are not in the repo yet.

## Credit

Gaia data: ESA/Gaia/DPAC, [CC BY-NC 3.0 IGO](https://creativecommons.org/licenses/by-nc/3.0/igo/). Hipparcos data: ESA, same licence. Distances of Bailer-Jones et al. 2021 (AJ 161, 147), from GAVO's data centre: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Values are selected and transformed as described above. `CIE_xyz_1931_2deg.csv` is the CIE 1931 colour matching functions, used by the colour test.
