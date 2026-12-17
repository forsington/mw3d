# Which stars have a measured placement, and how many

Research for [ticket #3](https://github.com/forsington/mw3d/issues/3). Everything was read and measured on 2026-12-17, anonymously, against the ESA Gaia archive (`https://gea.esac.esa.int/tap-server/tap`). The prototype uses Gaia DR4 ([ticket #2](https://github.com/forsington/mw3d/blob/research/gaia-release-and-access/docs/research/gaia-release-and-access.md)), so the cut and the counts are given for DR4; DR3 figures are kept for comparison. Gaia calls an object a "source"; that word appears below only in Gaia's own table and column names. "Measured" means counted against the archive (a full count unless it says sample); "from the literature" means stated at the cited source.

## Answer

**The cut.** A star has a measured placement when its parallax, after Gaia's own bias correction, is at least 13 times its stated error, and Gaia has not flagged the solution as unreliable. If Gaia's single-star fit to the star was poor (`ruwe` of 1.4 or more), the parallax must be at least 26 times its error. Each part has one reason:

- *13 times the error.* Below a 10 percent true error, distance is simply 1 / parallax; above it, that inversion is biased and the distance has to lean on a model of the galaxy, which is what the glossary calls an estimated placement (Luri et al. 2018; Bailer-Jones et al. 2021). The literature's line is therefore "parallax over error at least 10". But ESA states that DR4's errors are too small by a factor of 1.03 to 1.3. Ten times the true error is up to 13 times the stated error. Moving from 10 to 13 costs 2 percent of the prototype's stars.
- *The bias correction.* DR4 parallaxes read too small by a median of 46 microarcseconds. Uncorrected, a star 1 kpc away comes out about 5 percent too far, and the cut is applied to the wrong number. DR4 ships the correction per star as `tentative_parallax_bias`.
- *Twice the bar when `ruwe` ≥ 1.4.* Such a star does not move like a single point, usually because it is an unresolved binary, and its real parallax scatter is about twice its stated error (measured below). Demanding twice the ratio keeps the same 10 percent true error. Dropping these stars outright would lose 8 percent of the stars brighter than G = 10, which the sky from the Sun needs most.
- *Not flagged unreliable.* `unreliable_astrometry` marks solutions at higher risk of being wrong. ESA asks for discretion with it. Here it removes about 23,000 stars that would otherwise be among the prototype's 15.8 million, so the price is small.
- *Binaries with a missing parallax.* A known DR4 bug leaves about 3.5 million binary stars without a parallax in `gaia_source`. Their parallax is taken from the binary-star tables, where every one of them passes the same test.

**How many.** About **115 million** DR4 stars have a measured placement: 111.9 ± 0.1 million from `gaia_source` (a 2 percent random sample) plus 3.54 million binaries filled in from the binary tables. DR3 under its own version of the cut has 96.0 million (full count).

**The second limit: brightness, G < 14.** It gives **15.8 million stars** (15,829,985; full counts). A brightness limit keeps the sky from the Sun whole: every patch of sky keeps its share of the stars down to the limit, and no sky cell of 3.4 square degrees has fewer than 214 stars. A distance limit (a ball around the Sun) would instead drop every star beyond the edge, however bright: half of the G < 14 stars lie beyond 1.1 kpc, and a 500 pc ball keeps only 2.8 million of them. G < 14 also matches the scale of Gaia Sky's main DR4 set (14.7 million stars) and leaves 4 million of headroom under 20 million for the brightest stars from Hipparcos. The dial: G < 13 gives 7.1 million, G < 13.5 gives 10.7 million, G < 14.5 gives 22.9 million.

The cut, in ADQL against `gaiadr4.gaia_source`:

```sql
WHERE phot_g_mean_mag < 14
  AND (unreliable_astrometry IS NULL OR unreliable_astrometry = 'false')
  AND (
        (tentative_parallax_bias IS NOT NULL
         AND parallax - tentative_parallax_bias >= 13 * parallax_error
         AND (astrometry_origin <> 'all_source_astrometry'
              OR ruwe < 1.4
              OR parallax - tentative_parallax_bias >= 26 * parallax_error))
     OR (tentative_parallax_bias IS NULL
         AND parallax >= 13 * parallax_error)
      )
```

and for the binaries without a parallax (ESA's repair join, with the same test):

```sql
SELECT gs.source_id, a.parallax, a.parallax_error, a.pmra, a.pmdec
FROM gaiadr4.gaia_source AS gs
JOIN gaiadr4.nss_acceleration_astro AS a ON a.source_id = gs.source_id
WHERE gs.astrometry_origin = 'nss_acceleration_astro' AND gs.parallax IS NULL
  AND a.solution_type = 'JerkColour' AND gs.phot_g_mean_mag < 14
  AND a.parallax - gs.tentative_parallax_bias >= 13 * a.parallax_error
-- and the same against gaiadr4.nss_two_body_orbit, with
-- solution_type IN ('OrbitalPoorlyConstrained', 'AstroSpectroSB2')
```

The second branch of the first query covers rows with no bias value (from the source-environment and crowded-field pipelines). It uses the uncorrected parallax, which is the stricter test because the correction makes parallaxes larger; the distance for those stars should use the bias computed with ESA's [correction code](https://github.com/esa/gaia-dr4-parallax-bias-correction).

**On ticket #4's "`parallax_over_error` ≥ 10".** Agreed on the principle: 10 percent true error is where inversion stops being safe, for the reason #4 gives. Disagreed on the column. In DR4, `parallax_over_error` is the uncorrected parallax over an error ESA calls too small, and it is null for the 3.5 million repaired binaries. The test has to be made on the corrected parallax, with the error allowed for, which is the 13 above.

## Findings

### 1. What decides "measured"

**Relative parallax error.** Inverse parallax "is unbiased for vanishingly small values of f, but it rapidly becomes significantly biased for values of f beyond 0.1", f being the fractional parallax error ([Luri et al. 2018, Sect. 3.2](https://arxiv.org/abs/1804.09376)). Bailer-Jones et al. write that below 0.1 "the inverse parallax is often a reasonably good distance estimate for many purposes (when using a suitable parallax zeropoint)" ([Bailer-Jones et al. 2021](https://arxiv.org/abs/2012.05220)); ticket #4 measured the same against their distances ([row-to-star recipe](https://github.com/forsington/mw3d/blob/research/row-to-star-recipe/docs/research/row-to-star-recipe.md)).

**Stated errors are too small.** "As in previous Gaia data releases the standard uncertainties on the astrometric parameters are generally underestimated, for the AGIS astrometry in Gaia DR4 by factors of 1.03 to 1.3 ... No general prescription can be given for the correction terms" ([Gaia Collaboration 2026, Sect. 5.2](https://arxiv.org/abs/2612.06191)). The astrometry paper says "usually in the range 1.05 to 1.3" ([Hernández et al. 2026, Sect. 7.4](https://arxiv.org/abs/2612.03167)). The cut takes the top of that range because the paper does not say which stars get which factor.

**The bias.** "The median parallax bias for Gaia DR4 is −46 µas", stored per star as `tentative_parallax_bias`, which "should be subtracted from the parallax value" ([Gaia Collaboration 2026, Sect. 5.1](https://arxiv.org/abs/2612.06191); [ESA bias page](https://www.cosmos.esa.int/web/gaia/dr4-parallax-bias-correction)). Among stars brighter than G = 14 its median is −60 µas *(measured, sample of 67,422 stars)*. What remains after correction varies over the sky by 7 to 8 µas RMS on scales above a degree (same paper, Sect. 5.1), small against the errors that matter here.

**RUWE.** A goodness-of-fit number for the single-star model; "Values above about 1.4 indicate potential problems" ([El-Badry et al. 2021](https://arxiv.org/abs/2101.05282)), the convention Gaia's own validation uses ([Fabricius et al. 2021](https://arxiv.org/abs/2012.06242)). DR4 redefined it and calls `astrometric_gof_al` "probably more useful" ([DR4 data model](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html)). The 1.4 line still flags the same stars: among 60,639 stars brighter than G = 14 matched between the releases, 8.7 percent have DR3 `ruwe` ≥ 1.4 and 8.4 percent have DR4 `ruwe` ≥ 1.4 *(measured)*. Gaia Sky also kept 1.4 for its DR4 RUWE set ([gaiasky-catgen](https://codeberg.org/gaiasky/gaiasky-catgen)). In DR4 `ruwe` is null for every solution that is not a single-star AGIS fit (same data model page), so the RUWE test applies only to `astrometry_origin = 'all_source_astrometry'`.

**How much worse high-RUWE parallaxes are** *(measured)*. For 63,006 DR3 stars brighter than G = 14 with parallax over error ≥ 10 and a DR4 match, the spread of (DR4 − DR3 parallax), in units of the DR3 stated error, is 1.42 for `ruwe` < 1.4 and 2.82 for `ruwe` ≥ 1.4. DR4 parallaxes differ from DR3 by more than 10 percent for 4.7 percent of the first group and 23.5 percent of the second. A high-RUWE star at 20 to 30 times its error disagrees about as often as a low-RUWE star at 10 to 15 times. Hence the doubled bar.

**`unreliable_astrometry`.** "Set to true when there is a risk (higher than usual) that the solution is wrong ... raised for many perfectly reasonable and useful solutions, and it must therefore be used with discretion"; it is evaluated only for six-parameter single-star solutions and set for unmatched source-environment solutions, "whose astrometric solution errors cannot be trusted" ([DR4 data model](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html)). Of stars with G < 16 only 0.6 percent are flagged ([Hernández et al. 2026, Sect. 4.5](https://arxiv.org/abs/2612.03167)). Measured: 871,000 flagged single-star rows and 5.29 million flagged source-environment rows have parallax over error ≥ 10; in the G < 14 set the flag removes about 23,000 stars (0.15 percent) that would otherwise pass.

**Which pipeline gave the parallax.** DR4's `gaia_source` collects the best solution per star from several pipelines and `astrometry_origin` names it ([DR4 data model](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html)). Rows with `parallax_over_error` ≥ 10, all magnitudes *(measured, full count)*:

| `astrometry_origin` | Flag false or null | Flag true | Has bias value | Has `ruwe` |
| --- | --- | --- | --- | --- |
| `all_source_astrometry` (single star) | 122,573,472 | 870,575 | all | all |
| `gaia_source_environment` (close pairs) | 5,019,343 | 5,286,329 | none | none |
| `nss_two_body_orbit` (orbits) | 3,515,230 | – | all | none |
| `nss_multiple_orbits`, `nss_vim_fl`, `nss_acceleration_astro`, `crowded_field_source` | 16,694 | – | all but 14 | none |

**The binaries with no parallax.** "Due to a bug ... about 3 million sources having their astrometry selected from the non-single-star pipeline appear in 'gaia_source' with no parallax nor proper motion": 2,995,624 JerkColour, 539,790 OrbitalPoorlyConstrained and 1,108 AstroSpectroSB2 solutions, recoverable by a join ([known issues](https://www.cosmos.esa.int/web/gaia/dr4-known-issues#MissingPMParallax)). Measured in the binary tables: every JerkColour solution has parallax over error of at least 20.0 (minimum 20.00001, mean 97.7, 3,365,820 rows), and every OrbitalPoorlyConstrained and AstroSpectroSB2 solution passes 13. So all 3.54 million pass the cut; 964,108 of them are brighter than G = 14. They have a bias value in `gaia_source`, so their corrected parallax can be formed the same way.

**Spurious parallaxes: the mirror test.** A true parallax cannot be negative, so the number of stars at −13 times their error or worse estimates how many wrong solutions sit at +13 or better. Under the full cut, the 2 percent sample has no star with G < 16 on the negative side, against 1,116,788 on the positive side *(measured)*. Without the RUWE rule there are 7 (about 350 when scaled). Among the rows without a bias value, 490 lie at −13 or worse against 299,940 at +13 or better for G < 14 *(measured, full count)*, about 0.2 percent. For the DR3 version of the cut the mirror count is 9 against 14.9 million at G < 14 *(measured, full count)*. The DR3-era classifier `fidelity_v2` ([Rybizki et al. 2022](https://arxiv.org/abs/2101.11641)) agrees: 0.06 percent of DR3 stars passing parallax over error ≥ 10 and `ruwe` < 1.4 score below 0.5 *(measured, sample of 5,253)*. No such classifier exists for DR4.

### 2. Counts

DR4: `gaia_source` has 2,000,033,276 rows, 1,852,748,614 with a parallax. DR3: 1,811,709,771 and 1,467,744,818 *(measured, full counts)*.

All magnitudes:

| Cut | DR4 | DR3 |
| --- | --- | --- |
| `parallax_over_error` ≥ 5 | 257,385,506 | 192,208,856 |
| `parallax_over_error` ≥ 10 | 137,281,643 | 98,346,996 |
| `parallax_over_error` ≥ 10 and `ruwe` < 1.4 | – | 93,110,362 |
| The cut above (DR4); DR3 version: `parallax_over_error` ≥ 10 and (`ruwe` < 1.4 or ≥ 20), no bias | 111.9 ± 0.1 million + 3.54 million binaries | 96,038,636 |

DR4 counts in the first two rows are full counts. The DR4 cut is from a 2 percent random sample (`random_index` < 40,000,000; error is one standard deviation of a Poisson count). DR3 counts are full counts.

By brightness limit:

| G < | DR4, the cut | of which `gaia_source` | of which repaired binaries | DR3 version of the cut |
| --- | --- | --- | --- | --- |
| 10 | 458,000 | 417,800 | 40,308 | 463,224 |
| 12 | 2,971,000 | 2,764,000 | 206,851 | 2,866,304 |
| 13 | 7,087,000 | 6,620,000 | 466,845 | 6,741,923 |
| 13.5 | 10,678,000 | 10,000,000 | 677,898 | 10,104,078 |
| **14** | **15,829,985** | **14,865,877** | **964,108** | 14,883,693 |
| 14.5 | 22,932,000 | 21,598,000 | 1,333,574 | 21,386,690 |
| 15 | 32,420,000 | 30,635,000 | 1,784,793 | 29,923,085 |

The G < 14 row and the binary column are full counts. Other `gaia_source` figures combine a 2 percent sample (± 0.2 to 0.5 percent) with full counts of the rows without a bias value. Using 10 and 20 in place of 13 and 26 would give 16.1 million at G < 14.

By distance limit (DR4 `gaia_source`, the cut, all magnitudes; 2 percent sample; excludes rows without a bias value and the repaired binaries): 100 pc 0.30 million, 200 pc 2.0 million, 300 pc 5.4 million, 400 pc 10.2 million, 500 pc 15.5 million, 600 pc 20.9 million, 1 kpc 42.7 million.

### 3. Brightness or distance

The prototype has three views: the sky from the Sun, free flight among the stars, and pulling out to see the whole observed cloud (map #1).

- **Sky from the Sun.** A brightness limit is what the eye sees: every star down to G = 14 that has a measured placement is there, in every direction. Measured on 12,288 sky cells of 3.4 square degrees, the G < 14 set (without the repaired binaries) holds 214 to 11,961 stars per cell, none empty, and 0.90 of all DR4 stars with G < 14 in the median cell (0.80 or more in 99 percent of cells). The lowest shares are where stars are too far to measure or too crowded: the Large Magellanic Cloud (0.57), the Small Magellanic Cloud (0.63) and the galactic centre (0.77 within 5 degrees). These are honest gaps: those stars have no measured placement. A distance limit cuts the sky instead: within 300 pc only 20 percent of the measured stars are brighter than G = 14, and beyond it every star is gone, so the bright, distant stars that make up the naked-eye sky are missing.
- **Free flight.** A distance limit gives an even ball; a brightness limit gives a cloud that is dense near the Sun and thins out with distance, because only luminous stars are bright enough far away. Near the Sun the brightness-limited set is the sparser one: 1.1 million stars within 300 pc against 5.4 million in the full measured set.
- **Pulling out.** The G < 14 set reaches far: half its stars lie within 1.1 kpc, 90 percent within 3.5 kpc, 99 percent within 6.6 kpc *(measured, sample)*. That is the shape of what Gaia observed. A 500 pc ball would show a small sphere.

G = 14 is not special. It is the round brightness at which the count lands in the middle of the allowed 2 to 20 million, with room for the brightest stars from the second catalogue (ticket #5). The very brightest stars are mostly absent from `gaia_source` (DR4 puts 49 of the 51 brightest in a separate table, [ticket #2](https://github.com/forsington/mw3d/blob/research/gaia-release-and-access/docs/research/gaia-release-and-access.md)); only 6,112 stars of the DR3 version of the set are brighter than G = 6 *(measured)*. That gap is ticket #5's.

### 4. Gaia Sky

Gaia Sky's main DR4 set "Gaia DR4 14M" holds 14,693,932 stars: "all Gaia DR4 stars with relative parallax errors of at most 20% for bright stars and 1% for faint stars. The boundary between the bright- and faint-star selections is at magnitude 13.1. All Hipparcos stars are also included" ([Gaia Sky datasets](https://gaiasky.space/resources/datasets/)). Its generator config (`plxerrbright` 0.2, `plxerrfaint` 0.01) and acceptance code confirm the rule: below G = 13.1 the parallax must be at least 5 times its error, above it at least 100 times; there is no RUWE test in this set; the parallax is corrected by subtracting `tentative_parallax_bias`, or nothing if the value is missing ([gaiasky-catgen `conf/catalogs-dr4rc3.json`, `src/load.rs`](https://codeberg.org/gaiasky/gaiasky-catgen)). The generator script describes itself as building from DR4 "rc3", a pre-release candidate.

So Gaia Sky solves a different problem: a pleasing sky at a fixed size. Its bright half admits stars at 5 to 10 times their error, which by section 1 are estimated placements; its faint half keeps only very precise, mostly nearby stars. It is a brightness split, as recommended here, with a looser bar for bright stars and a much stricter one for faint stars. Its DR3 sets worked the same way (`plxerrbright` 0.2, `plxerrfaint` 0.015 for "default").

### 5. Method

All queries were anonymous background jobs at ESA. A job is stopped after 60 seconds, so full-table counts were possible only for simple filters; complex counts were made on `random_index` < 40,000,000 (2.0 percent; `random_index` is "a random permutation of the numbers from 0 to N − 1", [DR4 data model](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html)), scaled by 50.0008, or in brightness slices. The full count at G < 14 (14,865,877) agrees with the sample estimate (14,853,082 ± 27,000). Main queries, in shortened form:

- Origins: `SELECT astrometry_origin, unreliable_astrometry, COUNT(*), COUNT(tentative_parallax_bias), COUNT(ruwe) ... WHERE parallax_over_error >= 10 GROUP BY 1, 2`.
- Sample: `SELECT FLOOR(phot_g_mean_mag*4), astrometry_origin, unreliable_astrometry, LEAST(FLOOR(ruwe/1.4),1), FLOOR((parallax - tentative_parallax_bias)/parallax_error), COUNT(*) ... WHERE random_index < 40000000 AND phot_g_mean_mag < 16 ...`; a second sample query applies the full cut and groups by brightness and `FLOOR(10/(parallax - tentative_parallax_bias))`.
- Rows without a bias value: full count by brightness and `FLOOR(parallax_over_error)` for G < 15.
- Binaries: the join above, grouped by brightness and corrected parallax over error, in three brightness slices for the orbit table.
- Sky cells: `GAIA_HEALPIX_INDEX(5, source_id)` with the cut and G < 14, and with G < 14 alone.
- DR3 against DR4: DR3 stars (`random_index` < 8,000,000, G < 14.5, parallax over error ≥ 4) joined through `gaiadr4.dr3_neighbourhood` to DR4.

A trap for anyone repeating this: the archive's `LEAST` and `GREATEST` ignore nulls, so `LEAST(FLOOR(ruwe/1.4), 1)` returns 1 where `ruwe` is null. ESA's ADQL accepts neither `COALESCE` nor `CASE`.

## Unverified

- Whether the binary-table parallaxes are as trustworthy as single-star ones. They pass the test on their stated errors; nothing here checks those errors, and ESA's 1.03 to 1.3 is stated for the single-star solutions only.
- That the source-environment rows not flagged unreliable have honest errors. ESA says this of the flagged, secondary ones only; their mirror count (0.2 percent) is higher than the single-star rows'.
- The DR4 version of "twice the bar for high RUWE". The factor of two was measured on DR3 against DR4; no later release exists to measure DR4 against.
- Which stars carry an error factor of 1.3 rather than 1.05. The papers give the range, not the map; the cut assumes the worst.
- The distance-limit counts exclude rows without a bias value (3.7 million all-sky) and the repaired binaries.
- 118,920 pairs of rows in `gaia_source` are duplicates of one object ([known issues](https://www.cosmos.esa.int/web/gaia/dr4-known-issues#DuplicateSources)). How many fall inside the cut was not counted; it is at most 1.5 percent of 15.8 million.
- The paper behind `tentative_parallax_bias` (Lindegren et al. 2026) was not read; only ESA's page and the overview papers.

## Surfaced

- **No conflict with the map's requirements.** The measured set is far larger than 20 million (about 115 million); a brightness limit brings it into range without holes. The requirement "a few million up to about 20 million" holds at G < 14 with room for ticket #5.
- **For ticket #4 (recipe).** The recipe's threshold should read "corrected parallax ≥ 13 × `parallax_error`", with the RUWE and flag rules above, not "`parallax_over_error` ≥ 10". Rows without a bias value need ESA's correction code, not a constant. The 3.5 million repaired binaries take parallax and proper motion from the binary tables.
- **For ticket #8 (fetch).** The fetch is two parts: `gaia_source` with the cut, and the join for the binaries without a parallax (964,108 stars at G < 14). To avoid a second pass if the cut moves, fetch the superset `parallax - tentative_parallax_bias >= 10 * parallax_error` (or no bias value and `parallax >= 10 * parallax_error`), G < 14.5, and apply the final cut locally; drop exact duplicates by position.
- **For ticket #5 (brightest stars).** The measured set thins out above G ≈ 6 and is nearly empty above G ≈ 3. The overlap rule ("Gaia row with a parallax that passes, else Hipparcos") should use this cut for the Gaia side.
- **For the star card (ticket #10).** `astrometry_origin` says which pipeline gave the placement; repaired binaries take their parallax from a second table, which the card should name.
