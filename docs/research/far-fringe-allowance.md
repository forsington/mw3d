# Should the far-fringe allowance vary with ecliptic latitude or close neighbours?

Research for [ticket #22](https://github.com/forsington/mw3d/issues/22), written 2026-12-19. It follows [ticket #14](https://github.com/forsington/mw3d/issues/14) ([findings](https://github.com/forsington/mw3d/blob/research/bias-uncertainty/docs/research/bias-uncertainty.md)), which added a flat 7 µas in quadrature to every Gaia star's allowed parallax error. The cut is [#3](https://github.com/forsington/mw3d/issues/3)'s with #14's second test. The stars are the 16,712,768 in `data/stars/stars.parquet` (16,711,976 Gaia, 792 Hipparcos), of which 15,716,933 have a measured placement (15,716,600 Gaia).

How to read the numbers: a number followed by a link or a section was read at that source. A number marked *(measured)* was counted for this document with DuckDB on the files on disk, or on Gaia's public bulk files. µas is microarcseconds.

## Answer

**No to both, for the prototype. Keep the flat 7 µas.**

1. **Ecliptic latitude.** Section 6.3 of the bias paper is still unread: it is not on arXiv and A&A shows a bot check. The only figure known from it is "between 2 and 4.8 µas depending on the ecliptic latitude", as another DR4 paper quotes it. Every value in that range is below 7, so a latitude-dependent floor could only loosen the cut. It would let back 13,000 to 104,000 far-fringe stars, depending on the form chosen *(measured)*. The globular clusters argue against loosening. The nine clusters at |β| < 45° need an extra 5.1 µas around a +5.8 µas offset, or 7.8 µas if the literature distances are taken as exact. Both are more than 4.8 *(measured, from #14's table)*. The three clusters at higher latitude need less (2.5 to 4.4 µas), which is the direction Section 6.3 describes. Three clusters cannot fix a number, though.
2. **Close neighbours.** Gaia's own documentation describes a "proximity bias" of "about 13 µas for separations less than 1 arcsec", which "may be absent at all separations for G* < 13". Of the 8,650,009 measured stars at G 13 to 14, 642,104 (7.4 percent) have another Gaia source between 0.12 and 1 arcsecond *(measured)*. Giving those stars 13 µas more allowance, in quadrature with the 7, would remove 13,120 measured placements (0.08 percent of the atlas). Counting only neighbours within 3 magnitudes of the star, it would remove 2,105 *(measured)*. The farthest star stays at 10.78 kpc. The stars lost sit at the far fringe: median 5.5 kpc, and 2,155 of the 9,140 beyond 8 kpc. The effect is a "may" in the sources. It is a difference between pair components, and its source (an appendix of the same bias paper) is also unread. The DR4 validation paper reports that an in-prep study ties it to orbital motion, not to the astrometry. Building it would mean a 2.8-billion-row positional join on every build. That is not worth it for a prototype, which looks the same either way.

**What would change this.** If someone reads Section 6.3 and it gives a formula, check it against the clusters before using it. If the proximity bias is confirmed for G 13 to 14 stars, the rule would be: allowed error `sqrt((k σ)² + 0.007² + 0.013²)` mas for G 13 to 14 stars with any Gaia source within 1 arcsecond. It costs one extra fetch (about 17 minutes, measured here). Neither change touches a requirement in the map.

## Findings

### 1. Section 6.3 of the bias paper: where it is and what is known of it

**Not readable here.** "Gaia Data Release 4: A tentative recipe for the parallax bias versus magnitude, colour, and position" (Lindegren et al. 2026) has no arXiv, DOI or PDF link on ESA's [DR4 papers page](https://www.cosmos.esa.int/web/gaia/dr4-papers), only A&A's topic page. The arXiv API finds no paper with that title or with Lindegren as author on DR4 parallax bias (queried 2026-12-19). A&A's PDF, full-text HTML and abstract pages for `aa61211-26` all answered an anonymous request with HTTP 403 and "Please enable JS and disable any ad blocker". That is a bot check, and it was not bypassed. ESA's [public DPAC documents](https://www.cosmos.esa.int/web/gaia/public-dpac-documents) list the precursor note "Parallax bias in AGIS-04.8 (provisional estimate)", GAIA-C3-TN-LU-LL-139, with a BibTeX entry but no document link. ESA's [bias code](https://github.com/esa/gaia-dr4-parallax-bias-correction) returns only formal uncertainties. ESA's [bias page](https://www.cosmos.esa.int/web/gaia/dr4-parallax-bias-correction) says: "the formal uncertainties do not reflect the contributions by unmodelled systematics, e.g. on short (< 10 deg) angular scales. See Section 6.3 in the above-mentioned paper for a discussion of the systematic errors of the bias estimate."

**What other DR4 papers quote from it.**

- "The uncertainty on the parallax bias was taken from Sect. 6.3 of Lindegren et al. (2026), and is between 2 and 4.8 µas depending on the ecliptic latitude" ([Gaia Collaboration 2026, nearest stars, Sect. 2.1](https://arxiv.org/abs/2612.03619)). Lindegren is an author of that paper.
- "Lindegren et al. (2026) quote a formal uncertainty of 2 µas and a systematic uncertainty of about 5 µas on the bias" ([arXiv:2612.10109, Sect. 3.3](https://arxiv.org/abs/2612.10109)). The black-hole paper uses 7 µas ([arXiv:2612.04279, Sect. 2.1](https://arxiv.org/abs/2612.04279)).
- The astrometry paper: "Appendix E of the latter reference also provides recipes for estimating the RMS values and angular covariances of the parallax systematics remaining after debiasing" ([Hernández et al. 2026, Sect. 7.6](https://arxiv.org/abs/2612.03167)).

The likely reading: the systematic part rises towards the ecliptic to "about 5" (4.8), and 2 is either the polar value or the formal part. This is an inference, not a quotation. Either way, no value attributed to Section 6.3 is above 4.8 µas.

**Why latitude matters at all.** Gaia's documentation, Sect. 4.6.3.1 ([DR4 documentation](https://gea.esac.esa.int/archive/documentation/GDR4/Data_processing/chap_cu3ast/sec_cu3ast_results/sec_cu3ast_syst.html)), discusses the small LMC value. "The LMC's location close to the ecliptic pole (β ≃ −85°) permits a rather uniform distribution of scans across the object, more favourable for reducing the amplitude of spatial variations than the situation in most of the sky, in particular for ecliptic latitudes |β| ≲ 45°." The DR3 bias paper found the bias "depend[s] in a non-trivial way on (at least) the magnitude, colour, and ecliptic latitude of the source". On its uncertainty it said: "It is difficult to quantify uncertainties in Z5 and Z6. In the region of parameter space well populated by the quasars (essentially G ≳ 16 and 1.4 ≲ νeff ≲ 1.7 µm⁻¹), they may be as small as a few µas, but beyond that region uncertainties are bound to be greater because of the indirect methods used" ([Lindegren et al. 2021, abstract and Sect. 8](https://arxiv.org/abs/2012.01742)). Every atlas star is brighter than G 14, so it lies outside the quasar region. A figure derived from quasars and LMC stars is then a lower bound for the atlas.

### 2. The clusters split by ecliptic latitude *(measured)*

#14's twelve globular clusters ([table](https://github.com/forsington/mw3d/blob/research/bias-uncertainty/docs/research/bias-uncertainty.md#3-globular-clusters-against-distances-that-do-not-use-gaia-parallaxes-measured)) were placed in ecliptic latitude with astropy (barycentric mean ecliptic). For each group, the same maximum-likelihood fit as #14 gives the extra scatter s beyond the stated errors.

| Group | Clusters (β) | RMS of residuals about 0 | s, free offset μ | s, offset held at 0 |
| --- | --- | --- | --- | --- |
| \|β\| < 45° | M22 (−0.7), M4 (−4.9), M55 (−9.4), M10 (18.4), M12 (20.3), NGC 6397 (−30.3), ω Cen (−35.2), NGC 6752 (−37.2), M71 (38.8) | 8.4 µas | 5.1 µas (μ = +5.8) | 7.8 µas |
| \|β\| ≥ 45° | NGC 3201 (−51.5), 47 Tuc (−62.4), NGC 362 (−64.5) | 4.9 µas | 2.5 µas (μ = +3.6) | 4.4 µas |

The direction matches Section 6.3: more error near the ecliptic. The size does not support lowering the floor where most stars are. At low latitude the clusters need 5 to 8 µas for G 10 to 14 stars, more than 4.8. At high latitude three clusters are too few to set 4.4 against 7 with any confidence.

### 3. What a latitude-dependent floor would change *(measured)*

On `stars.parquet`, Gaia rows. A star is measured when it passes #3's stated-error test (unchanged) and its corrected parallax is at least 10 times `sqrt((k σ)² + f²)`. β is computed from `ra`, `dec` with the obliquity 23.4392911°. The first row matches the file exactly: 15,716,600, with 9,140 beyond 8 kpc.

| Floor f | Measured Gaia stars | Gained | Farthest | 99th percentile | Beyond 8 kpc |
| --- | --- | --- | --- | --- | --- |
| 7 µas flat (now) | 15,716,600 | 0 | 10.78 kpc | 6.02 kpc | 9,140 |
| 7 at \|β\| < 45°, 4.8 above | 15,729,941 | 13,341 | 12.82 kpc | 6.09 kpc | 17,000 |
| 5 flat | 15,772,751 | 56,151 | 12.40 kpc | 6.25 kpc | 19,899 |
| 4.8 flat (Section 6.3's top) | 15,777,366 | 60,766 | 12.82 kpc | 6.27 kpc | 20,980 |
| 4.8 at \|β\| < 45°, 2 above | 15,786,050 | 69,450 | 15.24 kpc | 6.32 kpc | 27,441 |
| 4.8 at β = 0 falling linearly to 2 at the poles | 15,792,141 | 75,541 | 15.24 kpc | 6.35 kpc | 27,088 |
| 2 flat | 15,820,830 | 104,230 | 15.24 kpc | 6.46 kpc | 32,069 |

No variant loses a star, because none goes above 7. Measured stars by latitude: 3,356,818 at |β| < 15°, 6,927,072 at 15 to 45°, 3,471,758 at 45 to 60°, 1,960,952 above 60°. Those beyond 5 kpc number 103,177, 156,339, 110,966 and 44,978.

### 4. Proximity bias: what the sources say

- Gaia DR4 documentation, Sect. 4.6.3.1 ([link](https://gea.esac.esa.int/archive/documentation/GDR4/Data_processing/chap_cu3ast/sec_cu3ast_results/sec_cu3ast_syst.html)), and [Hernández et al. 2026, Sect. 7.5](https://arxiv.org/abs/2612.03167), with the same wording: "A peculiar effect noted only in Gaia DR4 is the 'proximity bias' described in Appendix C.6 [B.6 in the arXiv paper] of Lindegren et al. (2026). It was discovered as a systematic difference in parallax between the components of resolved binaries having a separation less than about 4 arcsec, but it is likely present whenever two sources are sufficiently close on the sky as a parallax bias in either or both sources. The maximum size of the effect is about 13 µas for separations less than 1 arcsec; it is much smaller for separations ≳ 2 arcsec and may be absent at all separations for G* < 13."
- G* is "equal to phot_g_mean_mag for the 99.4% of high-confidence astrometry sources where this quantity is available", otherwise the raw IDU magnitude ([Hernández et al. 2026, Sect. 7](https://arxiv.org/abs/2612.03167)). So the atlas's `phot_g_mean_mag` is the right magnitude to test. The text does not say whether G* is the star's own or its neighbour's.
- The same paper's Sect. 7.6: "A further systematic effect specific to DR4 is the proximity bias observed for sources separated by less than a few arcseconds."
- Catalogue validation: "The wide binary test sees the proximity bias described in Appendix B.6 of Lindegren and et al. (2026) but Babusiaux and et al. (2026) shows that the issue does not seem to be due to an issue with the epoch astrometry but could be more related to the presence of orbital signal in the sample" ([Fabricius et al. 2026, Sect. 4.2](https://arxiv.org/abs/2612.02792)). Babusiaux et al. 2026 is "in prep." in that paper's references.

So 13 µas is a maximum, measured as a difference between two components. It is not a per-star standard deviation, it is not known which component carries it, and its cause is disputed. The appendix that describes it is in the same unreadable paper.

### 5. How many atlas stars have a close neighbour *(measured)*

**Method.** All 2,817 files of Gaia DR4's `all_source_astrometry` (2,793,009,568 rows, every source with astrometry) were read anonymously from ESA's CDN with DuckDB. Only `source_id`, `ra`, `dec` and `raw_g_mean_mag` were read; this took 1,000 s. Each atlas Gaia star was matched to every source within 4 arcseconds in the same file, by 4-arcsecond declination zones. Only the 38.8 million pairs were kept, under `data/` (not in git). Pairs closer than 0.12 arcsec (492,636) were left out: that is Gaia DR4's minimum resolved separation (documentation Sect. 4.6.4), and the pipeline merges rows within 120 mas as duplicates. A neighbour across a file boundary is missed; the files cover several degrees each, so this loses about 0.1 percent (estimated).

**Counts.** Of all 16,711,976 Gaia stars in the file, 2,484,579 have a neighbour within 1 arcsecond, 7,392,191 within 2 and 10,641,213 within 4. By magnitude, among stars with a measured placement:

| G | Measured | Neighbour < 1″ | Neighbour 1–2″ |
| --- | --- | --- | --- |
| 10–11 | 740,999 | 207,719 | 437,317 |
| 11–12 | 1,774,761 | 455,217 | 1,013,719 |
| 12–13 | 4,083,817 | 763,143 | 1,441,414 |
| 13–14 | 8,650,009 | 642,104 | 1,533,724 |

Brighter than G 10 the share climbs to 90 percent (12,579 of 14,032 at G 6 to 7). The share within 1″ drops from about 26 percent to 13 percent at G 12.5, then to 7.4 percent at G 13 to 14. Steps like these follow Gaia's window sizes and spurious detections around bright stars more than real companions. The documentation notes that brighter sources get wider windows: "1.1 vs. 0.7" arcsec at G 16 ([Fabricius et al. 2026, Sect. 3.1](https://arxiv.org/abs/2612.02792)). So "any source within 1″" overcounts. Among the 642,104 at G 13 to 14, the brightest neighbour has a median G of 17.1 (10th to 90th percentile 13.4 to 20.2). 133,674 of the 642,104 already take their astrometry from Gaia's source-environment pipeline (`astrometry_origin = 'gaia_source_environment'`).

### 6. What a neighbour allowance would change *(measured)*

Test: corrected parallax ≥ 10 × `sqrt((k σ)² + f²)` for the stars named, everything else unchanged.

| Rule | Measured stars it touches | Placements lost | Left beyond 8 kpc (of 9,140) |
| --- | --- | --- | --- |
| G 13–14, any neighbour < 1″, 13 µas in quadrature with 7 (f = 14.8) | 642,104 | 13,120 | 6,985 |
| same, 13 µas in place of 7 | 642,104 | 9,579 | 6,985 |
| same, only if the brightest neighbour has G < 18 | 376,366 | 3,046 | 7,085 |
| same, only if a neighbour is within 3 mag of the star | 285,024 | 2,105 | 7,085 |
| same, within 1.5 mag | 203,146 | 1,605 | 7,085 |
| any G, any neighbour < 1″, in quadrature | 2,294,598 | 33,433 | 4,560 |
| G 13–14, any neighbour < 2″, in quadrature | 2,175,828 | 79,152 | 6,268 |

For the first rule, the lost stars split 5,422 at G 13 to 13.5 and 7,698 at 13.5 to 14. Their distances are 1.6, 5.5 and 7.2 kpc at the 5th, 50th and 95th percentiles; 918 lie within 2 kpc. The farthest star drawn stays at 10.78 kpc in every row, because it has no close neighbour. Under the slider, the same rule moves 14,371 G 13 to 14 stars from within 10 percent to above it, and 3,598 across 20 percent. The median allowed relative error of the affected stars goes from 3.0 to 3.5 percent.

### 7. Method notes

- DuckDB in `pipeline/`'s uv environment, read-only on `data/stars/stars.parquet`. The neighbour pairs and throwaway scripts are in `data/far_fringe_research/` (gitignored). Nothing in `pipeline/` was changed.
- The recomputed measured flag matches the file's `measured_placement` for every Gaia row (15,716,600).
- Hipparcos rows carry no bias correction and are untouched by either rule. A Gaia star that lost its measured placement could in principle fall back to Hipparcos in the merge (#5). This was not rechecked; Hipparcos stars are bright, and the proximity rule applies only at G 13 to 14.

## Unverified

- **Section 6.3, Appendix E and the proximity appendix of Lindegren et al. 2026**, read directly. Behind A&A's bot check, not on arXiv. Gaia's documentation calls the proximity appendix C.6; the arXiv astrometry paper and the validation paper call it B.6.
- **The form of the latitude dependence.** Only the end points, 2 and 4.8 µas, are known, and only through a quotation. The rows in Findings 3 are bracketing guesses, not Section 6.3's formula.
- **How many of the close neighbours are real.** `all_source_astrometry` includes faint and possibly spurious sources. The rows with brightness limits in Findings 6 bracket the real count: 2,105 to 13,120 lost.
- **The proximity bias's sign and which component carries it.** Not stated in any source read. Treating it as an extra uncertainty is the conservative reading.

## Surfaced

- **For the map (#1): no requirement changes,** and no fog closes beyond this ticket's two points.
- **For the card (#10):** if the owner wants to be candid, a G 13 to 14 star with a neighbour within 1″ could say "may carry up to 13 µas more bias (proximity bias, Gaia DR4 documentation 4.6.3.1)". That needs the neighbour flag, which is not in `stars.parquet`. Probably not worth it.
- **For whoever can read A&A:** Section 6.3, Appendix E and Appendix B.6/C.6 of Lindegren et al. 2026 settle both points. If Section 6.3 gives about 7 µas or more near the ecliptic, a latitude floor could be revisited; the clusters say it would need to.
