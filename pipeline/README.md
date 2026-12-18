# Pipeline: catalogue rows to the atlas's stars

The data side of mw3d. It fetches rows from the catalogues, decides which stars have a measured placement, and works out each star's placement, colour and brightness. The viewer reads what this writes.

Words follow [`GLOSSARY.md`](../GLOSSARY.md). Catalogue data never enters git: everything here writes under `data/`, which is ignored.

## Run it

Needs [uv](https://docs.astral.sh/uv/). No account anywhere.

```sh
cd pipeline
uv run fetch_bulk.py gaia_source              # 2,813 files, 194 GB read, 2.9 GB kept; 36 min at 88 MB/s
uv run fetch_bulk.py nss_acceleration_astro   # binaries, small
uv run fetch_bulk.py nss_two_body_orbit       # binaries, small
uv run fetch_hipparcos.py                     # two queries to the ESA archive; minutes when it is busy
uv run build_stars.py prepare                 # repair binaries, list stars that lack a bias value
uv run fetch_bulk.py all_source_astrometry    # the bias value for those stars; 43 GB read, 8 min
uv run build_stars.py build                   # cut, duplicates, merge, recipe; 80 s
uv run checks.py                              # the check table
uv run build_stars.py clean                   # optional: delete data/build, 9 GB of working files
```

Every fetch can be stopped and run again; it skips the files it already has. The sizes and times are from the run of 2026-12-18. After it, `data/` holds 6.3 GB: 3.4 GB of fetched rows and 2.8 GB of stars.

## What comes out

In `data/stars/`:

| File | Holds |
| --- | --- |
| `stars.parquet` | One row per star drawn, brightest first. |
| `hipparcos_objects.parquet` | Every Hipparcos star: its Gaia record if it has one, and which of the two is drawn. |
| `naked_eye_unmeasured.parquet` | Naked-eye stars that pass neither catalogue's bar. Not drawn. Kept for the open question on famous stars ([#13](https://github.com/forsington/mw3d/issues/13)), each placed by the better of its two parallaxes where it has one. |
| `summary.json` | The counts. |
| `checks.md` | The check table from the last run of `checks.py`. |

Columns of `stars.parquet`:

- **Which record.** `catalogue` names the catalogue the star is drawn from. `source_id` is its Gaia DR4 record and `hip` its Hipparcos number. A star in both has both; the one that is not `catalogue` is the record that was set aside.
- **What is drawn.** `x`, `y`, `z`: the placement, in parsecs from the Sun, x towards the galactic centre, y along the galaxy's rotation, z towards the north galactic pole. `temperature_k` and `colour_index` (BP−RP) give the colour. `v_mag` is the brightness seen from the Sun and `abs_mag_v` the brightness from 10 parsecs.
- **How it was worked out.** `distance_pc` with `distance_near_pc` and `distance_far_pc` (one stated error either way), `parallax_used` (after the bias is removed), `parallax_allowed_error` (the error the cut allows it: every star's `parallax_used` is at least 10 times this), `bias` and `bias_from`, `parallax_from` (the table the parallax came from), `colour_from`, `v_from`, `ra_used` and `dec_used` (the direction at J2017.5).
- **What the catalogue published.** Gaia's columns under their own names; Hipparcos's with the prefix `hip_`.

## The steps and where each was decided

| Step | What | Decided in |
| --- | --- | --- |
| Fetch | ESA's bulk Parquet files, read column by column with DuckDB. A superset of the cut is kept so the cut can move without a second fetch. | [#2](https://github.com/forsington/mw3d/issues/2), [#8](https://github.com/forsington/mw3d/issues/8) |
| Repair | Binaries that DR4 left without a parallax take theirs from the binary-star tables. | [#3](https://github.com/forsington/mw3d/issues/3) |
| Bias | `tentative_parallax_bias` from `gaia_source`; where that is empty, the same star's value in `all_source_astrometry`. | [#4](https://github.com/forsington/mw3d/issues/4), [#8](https://github.com/forsington/mw3d/issues/8) |
| Cut | Two tests. Corrected parallax at least 13 times its stated error, 26 times if the single-star fit was poor, not flagged unreliable, G < 14. And the parallax the star is placed with at least 10 times its allowed error: the stated error times 1.3 (or 2.6), with 7 microarcseconds added in quadrature because the bias correction is itself uncertain. | [#3](https://github.com/forsington/mw3d/issues/3), [#14](https://github.com/forsington/mw3d/issues/14) |
| Duplicates | Rows within 120 mas of each other are one object; the smaller parallax error stays. | [#8](https://github.com/forsington/mw3d/issues/8) |
| Merge | One record per star across Gaia and Hipparcos, matched by position and brightness. | [#5](https://github.com/forsington/mw3d/issues/5) |
| Recipe | `recipe.py`: distance, placement, colour, brightness. | [#4](https://github.com/forsington/mw3d/issues/4) |

## Two things to know before changing the fetch

- DuckDB keeps every byte it reads from a remote file in memory unless told not to. `fetch_bulk.py` switches that off, limits DuckDB to 4 GB and stops itself if the process holds more than 8 GB. The first run without this held 41 GB and pushed the Mac out of memory.
- The ESA archive's query service can return part of a result with status OK. `fetch_hipparcos.py` counts first and refuses a fetch that does not match.

## Credit

Gaia data: ESA/Gaia/DPAC, [CC BY-NC 3.0 IGO](https://creativecommons.org/licenses/by-nc/3.0/igo/). Hipparcos data: ESA, same licence. Values are selected and transformed as described above. `CIE_xyz_1931_2deg.csv` is the CIE 1931 colour matching functions, used by the colour test.
