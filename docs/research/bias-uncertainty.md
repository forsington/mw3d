# Should the cut allow for the uncertainty of the bias correction?

Research for [ticket #14](https://github.com/forsington/mw3d/issues/14), written 2026-12-18. The cut is [ticket #3](https://github.com/forsington/mw3d/blob/research/measured-cut-and-counts/docs/research/measured-cut-and-counts.md)'s, the distance recipe [ticket #4](https://github.com/forsington/mw3d/blob/research/row-to-star-recipe/docs/research/row-to-star-recipe.md)'s, and the stars are the 15,830,209 that [ticket #8](https://github.com/forsington/mw3d/issues/8) put in `data/stars/stars.parquet`. Gaia calls an object a "source"; the word appears below only in Gaia's table and column names and in quotations.

How to read the numbers: a number followed by a link or a section was read at that source. A number marked *(measured)* was measured for this document from the files on disk (`data/stars/stars.parquet`, `data/gaia_source/*.parquet`) with DuckDB, or with ESA's own bias code. µas is microarcseconds; 1 mas = 1000 µas.

## Answer

**Yes. Add a floor of 7 µas in quadrature to the allowed error.** A Gaia star has a measured placement when

    corrected parallax  >=  10 * sqrt( (k * parallax_error)^2 + (0.007 mas)^2 )

with k = 1.3, or 2.6 when the single-star fit was poor (`astrometry_origin = 'all_source_astrometry'` and `ruwe >= 1.4`), the corrected parallax being `parallax - tentative_parallax_bias`, and the other conditions of #3 unchanged (not flagged `unreliable_astrometry`, G < 14). Hipparcos rows carry no bias correction and are not affected. The floor does not depend on magnitude or colour.

**What it leaves.** 15,716,600 Gaia stars plus the 333 from Hipparcos, 15,716,933 in all; 113,276 Gaia stars (0.72 percent) fail *(measured)*. The farthest star left is Gaia DR4 5306655913553710464 at 10.78 kpc (G = 12.21, parallax 0.0333 ± 0.0046 mas, bias −0.0595 mas, corrected 0.0928 mas, 10.1 times its new allowed error). Before, the farthest was 15.84 kpc. Half the stars still lie within 1.01 kpc, 90 percent within 3.28 kpc and 99 percent within 6.02 kpc (before: 1.02, 3.37 and 6.50) *(measured)*.

**Why.** A measured placement means a true parallax error of 10 percent or less (#3). The bias correction is part of the corrected parallax, so its own error is part of the true error. Where the bias is half the corrected parallax, as it is beyond 8 kpc, that error is the same size as the stated one, and #3's cut ignores it. Three things fix the size:

1. *The bias paper's own figure, as Gaia's black-hole paper applies it.* "We added a Gaussian noise of 7 µas to the parallax to take the uncertainty on the parallax bias into account, which according to Lindegren et al. (2026) has a formal uncertainty of 2 µas and a systematic error of about 5 µas" ([Gaia Collaboration, Mazeh et al. 2026, Sect. 2.1](https://arxiv.org/abs/2612.04279)). Lindegren is a co-author of that paper. A second DR4 paper follows it: "7 µas is added in quadrature to the parallax uncertainty" ([arXiv:2612.10109, Sect. 3.3](https://arxiv.org/abs/2612.10109)). Gaia's overview paper tells users to correct the uncertainties by "quadratic addition of a constant uncertainty term" ([Gaia Collaboration 2026, Sect. 5.2](https://arxiv.org/abs/2612.06191)).
2. *Twelve globular clusters, measured here.* For 3,633 member stars at G < 14, picked by sky position and proper motion only, the mean corrected parallax of each cluster was compared with its distance from methods other than Gaia parallaxes ([Baumgardt & Vasiliev 2021, Table 2](https://arxiv.org/abs/2105.09526), "Lit. dist."). The clusters disagree with the literature by more than their errors allow: an extra 4.5 µas per cluster (68 percent range 3.3 to 6.1) around a common offset of +5.2 µas, or 7.0 µas (5.5 to 9.0) if the literature distance scale is taken as exact *(measured)*. The common offset cannot be told apart from a 2 percent error in the literature scale, so the honest per-star figure is somewhere from 4.5 to 7.
3. *The formal part is small.* ESA's code gives the bias a formal uncertainty of 1.0 to 1.7 µas for 90 percent of the drawn stars *(measured)*, and says of it: "eZ and covZ are formal quantities from the least-squares fit and do not represent the actual uncertainties of Z; they do not include modelling errors, which are considerable" ([ESA bias code, `calcZ.py`](https://github.com/esa/gaia-dr4-parallax-bias-correction)). So the floor is mostly the modelling error, which only an outside comparison like point 2 can size.

7 µas is the top of what the sources and the clusters support, as #3 took 1.3, the top of ESA's error-inflation range, because the papers do not say which stars get which value. Five would follow the bias paper's systematic term alone and fail 57,125 stars; 7 also covers the common offset the clusters show. The Magellanic Clouds give no extra evidence either way: no drawn star in their direction has a parallax anywhere near theirs (Findings 4).

**Applying it** is one constant in `pipeline/build_stars.py`: the allowed error becomes `sqrt(power(k * parallax_error, 2) + power(0.007, 2))`, and `MEASURED` tests the corrected parallax against 10 times that allowed error, in place of 13 and 26 times the stated error. The merge with Hipparcos (#5) and the star card already use the allowed error, so they follow. No new fetch.

**No requirement in the map changes.** The rule makes "measured placement" hold where it was failing; the count stays inside "a few million up to about 20 million". It does shorten the pull-out view's reach (Surfaced).

## Findings

### 1. What the primary sources say

**The bias paper itself was not read.** "Gaia Data Release 4: A tentative recipe for the parallax bias versus magnitude, colour, and position" (Lindegren, Torra, Ramos-Lerate et al. 2026) is not on arXiv. ESA's [DR4 papers page](https://www.cosmos.esa.int/web/gaia/dr4-papers) links it only to A&A's table of contents, and A&A (`aanda.org/articles/aa/pdf/forth/aa61211-26.pdf`) answers automated requests with a bot check. Its Section 6.3 is known here only through the four DR4 papers below that quote it. See Unverified.

**What ESA's bias page says.** The code computes "the formal uncertainties of the estimates, as well as their formal covariance matrix"; "the formal uncertainties do not reflect the contributions by unmodelled systematics, e.g. on short (< 10 deg) angular scales. See Section 6.3 in the above-mentioned paper for a discussion of the systematic errors of the bias estimate" ([ESA bias page](https://www.cosmos.esa.int/web/gaia/dr4-parallax-bias-correction)).

**Section 6.3, as other DR4 papers quote it.**

- "The uncertainty on the parallax bias was taken from Sect. 6.3 of Lindegren et al. (2026), and is between 2 and 4.8 µas depending on the ecliptic latitude" ([Gaia Collaboration 2026, nearest stars, Sect. 2.1](https://arxiv.org/abs/2612.03619)). Their sample is the stars within 10 pc, so bright stars; the bias for them "is typically −60 µas, with values ranging between −75 and −18 µas".
- "Lindegren et al. (2026) quote a formal uncertainty of 2 µas and a systematic uncertainty of about 5 µas on the bias. Following Gaia Collaboration et al. (2026b), 7 µas is added in quadrature to the parallax uncertainty" ([arXiv:2612.10109, Sect. 3.3](https://arxiv.org/abs/2612.10109)); Gaia Collaboration 2026b is the black-hole paper quoted in the Answer ([arXiv:2612.04279](https://arxiv.org/abs/2612.04279)).
- The LMC parallax paper summarises the bias paper's treatment of what the correction leaves: "the correction does not remove small-scale (≲ 10°) bias variations, which (depending on sky location) could have an amplitude exceeding 10 µas for faint (G > 19 mag) sources at low ecliptic latitudes, |β| < 45°. Statistics of the remaining parallax systematics are characterised in that study by means of angular covariance functions estimated using quasars (on scales from a few to several tens of degrees) and the Magellanic Clouds (on scales below a few degrees). The amplitude of these variations increases steeply for G ≳ 19 mag and varies over the sky as a consequence of Gaia's scanning law" ([Gaia Collaboration 2026, LMC parallax, Sect. 2.2](https://arxiv.org/abs/2612.14073)).
- The astrometry paper: "Appendix E of the latter reference [Lindegren et al. 2026] also provides recipes for estimating the RMS values and angular covariances of the parallax systematics remaining after debiasing" ([Hernández et al. 2026, Sect. 7.6](https://arxiv.org/abs/2612.03167)).

Together: per star, a few µas, larger at low ecliptic latitude, much larger only for stars far fainter than the atlas's G = 14. None of the quotations gives a dependence on magnitude or colour within G < 14.

**Hernández et al. 2026, Sect. 7.4 to 7.6, and Table 11/12.** The overview paper cites the RMS table as Table 11; in the arXiv HTML version of the astrometry paper it is numbered Table 12. Parallax RMS for quasars: 7.1 µas on scales > 10°, 7.5 (> 7°), 7.7 (> 5°), 8.0 (> 3°, > 2°, > 1°); for LMC stars on 0.1° to 4.5°: 2.9 µas at G = 16 to 18 and 3.5 µas at G = 18 to 20. The LMC values "may not be representative for the small-scale variations of parallax bias in other parts of the sky", because the LMC lies near the ecliptic pole, "more favourable ... than the situation in most of the sky, in particular for ecliptic latitudes |β| ≲ 45°". The bias function covers "the main dependencies on large angular scales (≳ 30°)". Formal errors "are generally underestimated by a moderate factor, usually in the range 1.05 to 1.3"; this is "typically accounted for by applying a multiplicative factor (inflation factor) on the uncertainties, or sometimes by quadratically adding some constant uncertainty, or by a combination of both. It is not possible to give a general prescription". And: "Except for the overall negative bias (by several tens of µas) of the parallaxes, systematics are in general believed to be small in comparison with the random errors of the individual sources" (all [Hernández et al. 2026](https://arxiv.org/abs/2612.03167), Sect. 7.4, 7.5, 7.6). The atlas's far fringe is where that belief does not hold: there the stated error is 4 to 6 µas.

**Before or after the correction?** The 7 to 8 µas are RMS values of smoothed maps of quasar parallaxes, and the text says of them that "the amplitude of the dominant dipole-like pattern is not much reduced" from DR3. Neither the paper nor the DR4 documentation (4.6.3.1, which repeats the table as Table 4.9) says the bias was subtracted, and a dipole is exactly what the bias function's large-scale terms model. So the 7 to 8 µas describe the parallaxes before correction, and the part between 1° and 10°, about √(8.0² − 7.1²) = 3.7 µas, is the part the correction does not model. This is a reading of the text, not a statement in it.

**Gaia Collaboration 2026, Sect. 5.1 and 5.2.** "The root mean square (RMS) variation of the systematic errors is reduced by factors of 0.7 – 0.9 to 7 – 8 µas for parallaxes on angular scales larger than one degree, while for small angular scales reduction factors of up to 0.3 – 0.4 are achieved (3 – 4 µas RMS)", citing Hernández et al.'s figures and table, so the same numbers as above. Sect. 5.2: standard uncertainties are underestimated "by factors of 1.03 to 1.3 ... Users of the Gaia DR4 data should keep this in mind and correct the uncertainties by applying an appropriate inflation factor and/or quadratic addition of a constant uncertainty term. No general prescription can be given for the correction terms" ([arXiv:2612.06191](https://arxiv.org/abs/2612.06191)).

**Catalogue validation.** "It is tentative in the sense, that the reason behind the bias is not well understood and that it can therefore be modelled in many different ways, and may depend on other parameters as well. Users are therefore encouraged to consider other ways to estimate the bias" ([Fabricius et al. 2026, Sect. 4.1.1](https://arxiv.org/abs/2612.02792)). Their open-cluster test (2,043 clusters, 125,000 members, star minus cluster median, bias subtracted): "discontinuities in the zero point at the bright end, G < 10.5, (of the order of 0.015 mas) for very red sources at G_BP − G_RP ∼ 2 − 2.5. For G > 10.5 the zero point stays close to zero with fluctuations for stars brighter than G ∼ 12" (Sect. 4.2). That test is relative within each cluster, so it sees magnitude and colour trends, not an overall offset.

**Known issues.** The one about corrected parallaxes coming out about 100 µas negative concerns "subsets of the CRF4 sources (or other sources classified as quasars or galaxies)" selected by statistics "sensitive to source structure"; "The underlying property seems to be the presence of significant flux from the host galaxy" ([DR4 known issues](https://www.cosmos.esa.int/web/gaia/dr4-known-issues#LargeNegativeParallaxes)). It is about galaxies, not stars, and does not bear on the atlas.

**Proximity bias.** "The maximum size of the effect is about 13 µas for separations of less than 1 arcsec; it is much smaller for separations ≳ 2 arcsec and may be absent at all separations for G* < 13" ([Hernández et al. 2026, Sect. 7.5](https://arxiv.org/abs/2612.03167); also DR4 documentation 4.6.3.1). The floor does not cover it; see Surfaced.

**A precedent from DR3.** For EDR3, Vasiliev & Baumgardt found "evidence for spatially correlated small scale systematic errors of order 0.01 mas" in globular clusters, and an offset suggesting the EDR3 correction was "over-correcting the Gaia EDR3 parallaxes by ∆ϖ ∼ 0.007 mas" ([Baumgardt & Vasiliev 2021, Sect. 1](https://arxiv.org/abs/2105.09526)). The same test on DR4 is Findings 3.

### 2. The formal uncertainty, from ESA's code *(measured)*

ESA's `calcZ` (solution `A48_CY31`, the one in `tentative_parallax_bias`, #4) returns the bias Z and its formal uncertainty eZ. Run on every 200th drawn Gaia star (78,723 stars, colour input from `bp_rp` as in #4), eZ has a median of 1.33 µas, 5th to 95th percentile 1.03 to 1.68, maximum 2.48. It is larger near the ecliptic (median 1.44 µas at |β| < 30°, 1.11 at |β| > 60°) and almost flat in G (1.48 at G < 11, 1.30 at G 13 to 14). For the 34,645 stars beyond 8 kpc the median is 1.23 µas. The recomputed Z matches the column to a median of 0.08 µas. This is the "formal uncertainty of 2 µas" of the quotations, at most; the code's own docstring says the modelling errors are "considerable" and not included.

### 3. Globular clusters against distances that do not use Gaia parallaxes *(measured)*

**Method.** For each cluster: stars in `data/gaia_source/` within an annulus from 1.5 arcminutes (to skip the crowded core) to 9 to 30 arcminutes of the centre, with proper motion within 1.0 mas/yr of the cluster's (1.5 for 47 Tuc, ω Cen, M4, NGC 6397), G < 14, a single-star solution (`all_source_astrometry`), `ruwe` < 1.4 and not flagged unreliable. Centres and proper motions are from the [Baumgardt globular cluster database](https://people.smp.uq.edu.au/HolgerBaumgardt/globular/orbits.html). No star was chosen by its parallax. The files on disk hold only rows whose corrected parallax is at least 10 times the stated error; to keep that from biasing the mean, only stars whose stated error is at most 1/16 of the literature parallax are used, so a member would need a 4.6-sigma downward error (at 1.3 times the stated error) to be missing. Each cluster's corrected parallax is the weighted mean (weights 1/(1.3 σ)², symmetric 4-sigma clipping). The literature distance is the "Lit. dist." column of [Baumgardt & Vasiliev 2021, Table 2](https://arxiv.org/abs/2105.09526): the average of published determinations from colour-magnitude fitting, RR Lyrae, eclipsing binaries and the like, none from Gaia parallaxes. Its quoted error becomes the parallax error below.

| Cluster | G range | Stars | Literature parallax (µas) | DR4 corrected (µas) | DR4 − literature (µas) | Scatter / stated error |
| --- | --- | --- | --- | --- | --- | --- |
| NGC 104 (47 Tuc) | 10.6–14.0 | 1,178 | 221.6 ± 2.0 (4.512 kpc) | 228.2 ± 0.3 | +6.5 ± 2.0 | 1.33 |
| NGC 5139 (ω Cen) | 10.7–14.0 | 1,021 | 182.9 ± 1.9 (5.468 kpc) | 185.3 ± 0.3 | +2.4 ± 1.9 | 1.29 |
| NGC 6121 (M4) | 9.4–14.0 | 280 | 543.8 ± 5.9 (1.839 kpc) | 549.6 ± 0.8 | +5.8 ± 6.0 | 1.21 |
| NGC 6397 | 9.4–14.0 | 279 | 398.1 ± 3.8 (2.512 kpc) | 414.8 ± 0.7 | +16.7 ± 3.9 | 1.20 |
| NGC 6752 | 10.2–14.0 | 202 | 239.5 ± 2.9 (4.176 kpc) | 252.9 ± 0.7 | +13.4 ± 3.0 | 1.14 |
| NGC 6656 (M22) | 10.1–14.0 | 330 | 300.6 ± 4.4 (3.327 kpc) | 303.2 ± 0.7 | +2.7 ± 4.5 | 1.35 |
| NGC 3201 | 11.1–14.0 | 75 | 210.6 ± 2.0 (4.749 kpc) | 216.0 ± 1.0 | +5.4 ± 2.3 | 1.09 |
| NGC 6809 (M55) | 11.2–13.7 | 99 | 186.2 ± 1.9 (5.370 kpc) | 197.3 ± 1.2 | +11.1 ± 2.2 | 1.17 |
| NGC 6254 (M10) | 11.2–13.8 | 61 | 198.0 ± 2.7 (5.051 kpc) | 197.0 ± 1.6 | −0.9 ± 3.2 | 0.99 |
| NGC 6838 (M71) | 10.8–14.0 | 33 | 251.4 ± 3.4 (3.977 kpc) | 249.5 ± 1.9 | −1.9 ± 3.8 | 0.98 |
| NGC 6218 (M12) | 10.8–14.0 | 49 | 194.7 ± 2.0 (5.136 kpc) | 197.8 ± 1.6 | +3.1 ± 2.5 | 1.23 |
| NGC 362 | 12.0–13.6 | 26 | 114.0 ± 1.5 (8.770 kpc) | 113.3 ± 1.4 | −0.7 ± 2.0 | 1.04 |

NGC 288 and NGC 7099 (M30) have no member bright and precise enough. The last column is the spread of the members about their cluster mean in units of the stated error: 0.98 to 1.35, the inflation range ESA states (1.03 to 1.3), a little above it in the three most crowded fields.

**The floor from the twelve.** Fitting residual = μ + noise, with each cluster's variance its error squared plus s², by maximum likelihood: μ = +5.2 µas and s = 4.5 µas (68 percent range 3.3 to 6.1, 95 percent 2.4 to 8.2). Holding μ = 0, that is trusting the literature distance scale: s = 7.0 µas (5.5 to 9.0). The plain RMS of the residuals about zero is 7.7 µas, of which the literature errors account for some. Note that s also absorbs any error the literature distances understate, so it is if anything an overestimate of the bias error.

**Robustness.** Splitting each cluster into G < 12.5 and 12.5 ≤ G < 14, the two halves agree within 2.4 µas in nine clusters and within 4.8 µas in M10 and M71 (M12 has 2 stars in its bright half). Narrowing the proper-motion window to 0.6 of the above moves no cluster by more than 0.2 µas; widening the skipped core to 3.6 arcminutes moves none by more than 0.7 µas, except M71 (4.0 µas, 10 stars left). So no magnitude dependence shows within G < 14, and contamination does not drive the result.

**What it shows.** The bias correction is right to within a few µas for bright stars: twelve sky positions, residuals from −1.9 to +16.7 µas. The positive mean, if real, says the correction is slightly too large at G 10 to 14, which makes distances slightly too short (2 percent at 47 Tuc); DR3 showed the same sign ([Baumgardt & Vasiliev 2021](https://arxiv.org/abs/2105.09526)), and the LMC paper finds Gaia's LMC distances "shorter" than the eclipsing binaries' by 2 to 5 percent ([arXiv:2612.14073, Sect. 7](https://arxiv.org/abs/2612.14073)). It is within what a 2 percent error in the literature scale would produce, so the cut allows for it as an uncertainty and does not shift the correction. The two largest residuals (NGC 6397 and NGC 6752, 14° apart, plus M55 at +11) sit in one part of the southern sky, as spatially correlated errors would.

### 4. The Magellanic Clouds *(measured)*

The LMC lies at 49.59 ± 0.09 (statistical) ± 0.54 (systematic) kpc from eclipsing binaries ([Pietrzyński et al. 2019, as quoted in arXiv:2612.14073, Sect. 1](https://arxiv.org/abs/2612.14073)), a parallax of 20.2 µas. Its stars cannot reach a corrected parallax of 10 times an allowed error of at least 6 µas without an error of 7 sigma or more, so none should be drawn.

- Within 8° of the LMC centre, 86 drawn stars move within 0.5 mas/yr of the LMC's proper motion (1.85, 0.30 mas/yr). The smallest corrected parallax among them is 76.6 µas, 3.8 times the LMC's: the star is drawn at 13.0 kpc. For the SMC (4°, 0.5 mas/yr), 9 stars, the farthest at 2.4 kpc.
- Some of these have radial velocities like the LMC's (80 of the 86 have one; 11 lie between 100 and 400 km/s). That alone does not make them members: a star of the Galaxy's halo in that direction also has a large positive radial velocity, from the Sun's own motion.
- The test that settles it is how the far stars are spread on the sky. If the cut let LMC stars through, the drawn stars beyond 5 kpc would crowd towards the LMC centre, where its stars are densest. They do not: 2.55 per square degree within 2° of the centre, 2.04 to 3.18 from 2° to 16°, rising further out only because those rings reach towards the Galactic plane. Those with the LMC's proper motion: 0.16 per square degree within 2°, 0.07 to 0.13 outside.

So the cut, with or without the floor, draws no Magellanic star; the drawn stars in that direction are foreground. What this cannot do is size the floor: it would need the parallaxes of the LMC stars that fail, which are not on disk, and the archive (below) was down.

### 5. What each floor costs *(measured)*

On `stars.parquet`, with the allowed error `sqrt((k σ)² + s²)` and the test "corrected parallax ≥ 10 times the allowed error". The ticket's figures for 5, 8, 10 and 15 µas are reproduced exactly.

| Floor s | Stars that fail | Farthest left | 99th percentile of distance |
| --- | --- | --- | --- |
| 0 (now) | 0 | 15.84 kpc | 6.50 kpc |
| 3 µas | 20,274 | 14.93 kpc | 6.41 kpc |
| 5 µas | 57,125 | 12.40 kpc | 6.25 kpc |
| **7 µas** | **113,276** | **10.78 kpc** | **6.02 kpc** |
| 8 µas | 148,823 | 10.10 kpc | 5.88 kpc |
| 10 µas | 233,730 | 8.65 kpc | 5.56 kpc |
| 15 µas | 514,335 | 6.23 kpc | 4.74 kpc |

At 7 µas, by brightness: 188 of the failures have G < 11, 1,211 have G 11 to 12, 17,097 G 12 to 13 and 94,780 G 13 to 14. By distance: 25,505 of the 34,645 stars beyond 8 kpc fail and 9,140 stay; 81,004 of 487,324 between 5 and 8 kpc; 5,673 between 2 and 5 kpc; 1,094 within 2 kpc. The near ones sat exactly on #3's line, where any change at all tips them. None of the 964,108 repaired binaries fails. Among the stars that stay beyond 8 kpc, the bias is still 53 percent of the corrected parallax in the median; it is now allowed for.

Ten failing stars have a Hipparcos number; none passes Hipparcos's own bar (`hipparcos_usable` false), so the merge would not draw them from Hipparcos either. Two are brighter than V = 6.5: HIP 6242 (V 4.97, 2.8 kpc; 10.17 times its allowed error before, 9.98 after) and HIP 9655 (V 6.47, 280 pc; 10.0014 before, 9.9995 after).

### 6. Method notes

- DuckDB on the local Parquet files, memory limit 4 GB; nothing written to `data/` or `pipeline/`. ESA's bias code was run from its repository files unchanged.
- The ESA archive's query service (`gea.esac.esa.int/tap-server/tap/sync`) returned HTTP 503 ("temporarily unable to service your request due to maintenance downtime or capacity problems") on every attempt during this work, so nothing here comes from the archive.
- Cluster selection and all numbers in sections 2 to 5 can be repeated from `data/` with the criteria above; the scripts were throwaway and are not kept.

## Unverified

- **Section 6.3 of the bias paper, read directly.** Its numbers here come through four DR4 papers, two of them with Lindegren as co-author (2 and about 5 µas; 2 to 4.8 µas by ecliptic latitude). The paper is at A&A only; fetching it hit a bot check, and getting past that with a scripted browser was refused in this session. Whether the 2 to 4.8 µas and the "about 5 µas" are one statement or two, and whether Section 6.3 gives the latitude dependence as a formula, are open. If it does, the constant floor could become a function of ecliptic latitude; the clusters cannot tell.
- **Whether Hernández et al.'s 7 to 8 µas are before or after the correction.** Read here as before (Findings 1); not stated.
- **The common offset of +5.2 µas.** It may be the bias correction overshooting at G 10 to 14, or the literature distance scale; twelve clusters cannot separate the two. A sharper test would use clusters or galaxies with distances good to well under 1 percent.
- **Literature errors.** Baumgardt & Vasiliev's "Lit. dist." errors are averages over published values with their own added systematic term; if they are too small, the 4.5 µas scatter is partly theirs, which would make the floor smaller, not larger.
- **The Magellanic test is one-sided.** It shows no LMC or SMC star is drawn; it does not measure the parallaxes of the members that fail. That needs about 50,000 rows from the archive, which was down.
- **The floor for repaired binaries and for stars whose bias was read from `all_source_astrometry`.** Applied the same; both use the same bias function (#8). Not tested separately; none of the repaired binaries is near the line.

## Surfaced

- **For the map (issue #1): no requirement changes.** The rule enforces "measured placement" as defined; 15.72 million stars stay in the "few million up to about 20 million" range.
- **For the owner, as taste: the pull-out reaches less far.** The farthest star moves from 15.8 to 10.8 kpc and the 99th percentile from 6.5 to 6.0 kpc; stars beyond 8 kpc drop from 34,645 to 9,140. The galactic centre is at 8.1 kpc (#4), so the drawn cloud still reaches it but thins sharply there. This is the honest edge of what Gaia measures to 10 percent at G < 14, not a choice.
- **For ticket #13 (naked-eye stars).** Two stars brighter than V = 6.5, HIP 6242 and HIP 9655, move from drawn to the not-measured list; HIP 9655 fails by 0.0005 of its allowed error.
- **For the star card (ticket #10).** The card's distance range should use the allowed error with the floor, `1000 / (corrected parallax ± allowed error)`, and say that 7 µas of it is the bias correction's own uncertainty, with this document as the source.
- **For ticket #5 (merge).** The merge compares Gaia's allowed error with Hipparcos's; adding 7 µas changes Gaia's by at most 0.007 mas, far below any Hipparcos error, so no merge choice moves among the ten stars above. Not rechecked for all 118,218.
- **Proximity bias, not covered.** Up to 13 µas for stars with a neighbour closer than 1 arcsecond, possibly absent for G < 13 (Hernández et al. 2026, Sect. 7.5). Stars at G 13 to 14 with a close neighbour could carry it. The neighbours are mostly fainter than anything on disk, so this was not counted. If it matters, it is a separate rule (for example, a larger floor when a neighbour lies within 2 arcseconds), and a separate ticket.
- **Ticket #3's "13" is replaced, not kept beside the floor.** 13 = 10 × 1.3 was the same test written without the floor; the rule above is that test with the floor. Anyone reading #3 should know the cut has moved.
