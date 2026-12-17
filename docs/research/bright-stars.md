# How the brightest stars get in

Research for [ticket #5](https://github.com/forsington/mw3d/issues/5), done 2026-12-17. The prototype uses Gaia DR4 ([ticket #2](https://github.com/forsington/mw3d/blob/research/gaia-release-and-access/docs/research/gaia-release-and-access.md)) and ticket #3's test for a measured placement ([ticket #3](https://github.com/forsington/mw3d/blob/research/measured-cut-and-counts/docs/research/measured-cut-and-counts.md)). A count marked *measured* was counted that day from anonymous queries to the ESA Gaia archive (`https://gea.esac.esa.int/tap-server/tap`); a count marked *stated* is quoted from the page cited. "Naked-eye" means the 8,789 Hipparcos stars brighter than V = 6.5. Star names are labels only.

## Answer

**Catalogue: Hipparcos, in its 2007 new reduction.** Direction, parallax and proper motion come from the new reduction (van Leeuwen 2007, VizieR I/311). It also carries the Hipparcos magnitude Hp and the colours B−V and V−I. The original 1997 catalogue (ESA 1997, VizieR I/239), joined on the Hipparcos number, adds Johnson V, the spectral type and the double-star flags for the card. Reason: it is the only all-sky catalogue with a measured parallax for the stars Gaia lacks. It is complete to V = 7.3 to 9.0, so it holds every naked-eye star. It is ESA's, served by the same archive under the same licence as Gaia. Tycho-2 has no parallaxes. The Bright Star Catalogue's parallaxes predate Hipparcos, some are dynamical, and its terms are unclear. HYG and AT-HYG are second-hand merges of these catalogues.

**DR4's own bright-star table is not drawn from.** `gaiadr4.bright_source_astrometry` has 49 rows for 48 of the brightest stars, 21 with a parallax. Reasons: Hipparcos's parallax error is smaller in 19 of those 21; the table has no brightness and no colour, so a star taken from it would still need Hipparcos for both; ESA calls its precision "much lower" than usual and states no correction for its errors. Taking it would save one star (γ² Velorum, at the 20 percent bar only). It appears on the card as a second measurement.

**Route: two anonymous queries to the ESA Gaia archive.** `public.hipparcos_newreduction` (117,955 rows) and `public.hipparcos` (118,218 rows), each one synchronous query with `MAXREC=200000`. Measured: both came back whole, in 8 and 37 seconds, about 17 MB each as CSV. No account needed.

**The bar for a Hipparcos parallax: at least 20 times its stated error.** The principle is ticket #3's: a measured placement needs a true parallax error under 10 percent. Hipparcos's stated errors are too small. Measured against 19,809 Hipparcos stars for which DR4 is at least five times more precise, Hipparcos's parallaxes scatter 1.4 times their stated errors overall and 1.9 to 2.0 times for Hp 4 to 6, where most naked-eye stars are. Brandt (2018) found the same for Hipparcos proper motions: the "formal uncertainties underestimate the residual scatter, especially for the bright stars with precise measurements". So the allowance is 2, as #3 took the top of DR4's stated range: parallax ≥ 20 × `e_plx`. Hipparcos has no bias column and no reliability flag to apply.

**Merge rule: one record per star.**

1. *Same star or not.* After the DR4 fetch, each Hipparcos star is moved to DR4's epoch, J2017.5, with its own proper motion. It is matched locally against the fetched DR4 stars: the nearest within 2 arcseconds whose G lies between 3 magnitudes brighter and 1 magnitude fainter than Hp. Parallaxes play no part here. Matching against the fetched set, not all of DR4, is enough, because only fetched records can be drawn twice.
2. *Which records are usable.* The DR4 record is usable if it passes #3's test (bias-corrected parallax ≥ 13 × error, 26 × for `all_source_astrometry` with RUWE ≥ 1.4, not flagged unreliable, buggy binaries repaired from the binary tables). The Hipparcos record is usable if its parallax is ≥ 20 × `e_plx`. A DR4 record without a parallax, and a row in the bright-star table, count as Gaia lacking one.
3. *Which one wins.* If one is usable, that one. If both are, the one with the smaller allowed error (1.3 or 2.6 × `parallax_error` against 2 × `e_plx`). The whole object comes from the winner: direction, parallax, brightness, colour. The other record is suppressed and shown on the card as "also catalogued as".
4. *If neither is usable, the star is not drawn.* This is the requirement as it stands; see Surfaced.

The Hipparcos-to-atlas-object table that ticket #6 needs is the output of steps 1 to 3: Hipparcos number, matched DR4 id or none, DR3 id from #6's route, winner.

**How provenance reads**, for a star that comes from Hipparcos, Vega:

- Catalogue: Hipparcos, the New Reduction (van Leeuwen 2007); record HIP 91262.
- Published: position α 279.234108°, δ +38.782993° (ICRS, epoch J1991.25); parallax 130.23 ± 0.36 mas; proper motion +200.94, +286.23 mas/yr; Hp 0.0868; B−V −0.001; V−I −0.01; solution type 1 (stochastic). From the 1997 catalogue: V 0.03, spectral type A0Vvar, HD 172167.
- Derived: position moved to J2017.5 with its proper motion; distance 1 / parallax = 7.68 pc, 25.0 light-years; G = 0.11 and BP−RP = −0.03 from Hp and V−I by the relations in the Gaia DR3 documentation. Passes the Hipparcos bar (parallax 362 times its stated error, 181 times the allowed one).
- Also catalogued: Gaia DR4 bright-star table, record 2097893839636294656, parallax 130.01 ± 0.67 mas.
- Link: ESA's Hipparcos catalogue page for HIP 91262.

**How many stars from each.** Of the 8,789 naked-eye stars, DR4 has a matched record with a parallax for 8,694. At the 10 percent bar, 8,286 are drawn from DR4, 234 from Hipparcos, and 269 from neither. At a 20 percent bar (half the ratios), 8,422, 288 and 79. Over the whole Hipparcos catalogue at 10 percent, about 800 stars are drawn from Hipparcos, an upper bound; at 20 percent about 2,900.

**For the owner, not settled here.** Many famous stars fail both catalogues' bars, among them Betelgeuse and all three stars of Orion's belt even at 20 percent. And the Sun is in no catalogue. See Surfaced.

## Findings

### Where Gaia's bright end lies

**DR3.** ESA gives "a bright limit of about G ≈ 3" ([DR3](https://www.cosmos.esa.int/web/gaia/dr3)). The EDR3 validation paper: "For bright sources, detection efficiency starts to drop at G∼3 mag due to saturation that is too strong ... 20% of the stars brighter than magnitude 3 do not have an entry in Gaia EDR3", and some bright stars "such as Polaris, are also missing" ([Fabricius et al. 2021](https://arxiv.org/abs/2012.06242), Sect. 2.2).

**DR4.** The bright-star table holds "the astrometric parameters obtained for 48 of the 50 brightest stellar sources in the sky", from a special mode active for "only 13 months of time in total". ESA writes that "the astrometric data in this table are of much lower precision than usually delivered by Gaia", and that the pre-launch bright limit "was G = 5.7 mag, while the sources in the present table range from G ≃ 2.2 mag to G ≃ −1.4 mag". α Cen A and B have no solution, and "the table has 49 lines for 48 stars" because the observations meant for α Cru B recorded α Cru A ([data model](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_bright_stars/ssec_dm_bright_source_astrometry.html)). The archive's own table description says "49 of the 51".

**Measured, by Hipparcos V.** For each naked-eye star: does the release hold a record matching it by step 1 of the rule, and does that record have a parallax. DR4 counts include parallaxes repaired from the binary tables and leave out the bright-star table. DR3 counts are the previous agent's, by the same test against DR3 at J2016.0.

| V | Stars | DR4 parallax | DR4 no parallax | DR4 none | DR3 parallax | DR3 no parallax | DR3 none |
| --- | --- | --- | --- | --- | --- | --- | --- |
| below 1 | 15 | 0 | 0 | 15 | 0 | 0 | 15 |
| 1 to 2 | 34 | 8 | 5 | 21 | 0 | 3 | 31 |
| 2 to 3 | 123 | 108 | 7 | 8 | 59 | 38 | 26 |
| 3 to 4 | 344 | 338 | 2 | 4 | 306 | 36 | 2 |
| 4 to 5 | 1,092 | 1,079 | 1 | 12 | 1,045 | 43 | 4 |
| 5 to 6 | 3,387 | 3,381 | 0 | 6 | 3,279 | 103 | 5 |
| 6 to 6.5 | 3,794 | 3,780 | 0 | 14 | 3,685 | 108 | 1 |
| all | 8,789 | 8,694 | 15 | 80 | 8,374 | 331 | 84 |

So DR4's practical bright limit for a parallax is about V = 2: below it, 8 of 49 stars have one; from V = 3 on, nearly all. 95 naked-eye stars have no DR4 parallax, 58 of them with an IAU name: Sirius, Canopus, Arcturus, Rigil Kentaurus, Vega, Capella, Rigel, Procyon, Achernar, Betelgeuse, Hadar, Altair, Acrux, Aldebaran, Spica, Antares, Pollux, Fomalhaut, Deneb, Mimosa, Toliman, Regulus, Adhara, Castor, Gacrux, Shaula, Bellatrix, Elnath, Alnilam, Alnair, Alnitak, Kaus Australis, Dubhe, Wezen, Avior, Sargas, Menkalinan, Atria, Alhena, Peacock, Algieba, Hamal, Diphda, Tiaki, Mirach, Almach, Suhail, Dschubba, Scheat, Acrab, Gienah, Ascella, Rasalgethi, Paikauhale, Ashlesha, Alula Australis, Marfik, Alrescha.

### The DR4 bright-star table against Hipparcos

Measured: all 49 rows lie within 2.3 arcseconds of a Hipparcos star brighter than Hp = 4.5 after moving Hipparcos to J2017.5; both Acrux rows fall on HIP 60718. 28 rows have a position only, 21 a parallax. Of the 21, the DR4 error is smaller only for Wezen (1.46 ± 0.29 against 2.03 ± 0.38 mas) and Mimosa (9.93 ± 0.75 against 11.71 ± 0.98). Elsewhere it is larger: Achernar 23.32 ± 0.97 against 23.39 ± 0.57, Deneb 2.14 ± 0.45 against 2.31 ± 0.32, Canopus 14.62 ± 1.56 against 10.55 ± 0.56. The median DR4 error is 1.9 times Hipparcos's. The table's columns (read from the archive's table list) include no G, BP or RP magnitude; the only colour is `pseudocolour`, an effective wavenumber.

**Can #3's test be applied to these rows?** Mechanically, yes: there is a parallax, an error and a RUWE (12 of the 20 stars have RUWE ≥ 1.4), but no `tentative_parallax_bias` and no `unreliable_astrometry`. A bias of about 0.05 mas is negligible against errors of 0.2 to 1.6 mas. What is missing is the error allowance: ESA's 1.03 to 1.3 is stated for the main astrometric solution, and the page for this table gives none. Applied with 1.3, 9 of the 20 stars pass the 10 percent bar, and all 9 also pass on Hipparcos. At 20 percent it would add one star that fails Hipparcos: HIP 39953, γ² Velorum (DR4 4.51 ± 0.43, Hipparcos 2.92 ± 0.30 mas).

**Double records.** 20 rows have a `matched_source_id` into `all_source_astrometry`; ticket #6 found 10 of those also in `gaia_source` (Eltanin and Alioth among them). Since the table is not drawn from, those `gaia_source` records are handled by step 1 like any other, and nothing is drawn twice.

### Hipparcos's stated errors

Measured: for 19,809 Hipparcos stars with a DR4 match, a DR4 parallax from the main solution, RUWE below 1.4, no Hipparcos double-star entry, and a DR4 error (times 1.3) under a fifth of the Hipparcos error, the difference Hipparcos minus bias-corrected DR4, divided by the Hipparcos error, has a robust spread of 1.41 (median +0.15). By brightness: 1.89 at Hp 4 to 5 (174 stars), 1.99 at Hp 5 to 6 (1,520), 1.58 at Hp 6 to 7 (4,789), 1.32 at Hp 7 to 8.5 (12,735). By stated error: 1.75 below 0.4 mas, 1.47 at 0.4 to 0.6, 1.33 at 0.6 to 0.8, 1.22 above. The most precise, brightest stars are the most underestimated, as Brandt reported for proper motions ([Brandt 2018](https://arxiv.org/abs/1811.07283), Sect. 3). Brighter than Hp = 4 only 10 stars can be tested this way. van Leeuwen's own claim was that "the formal errors on the parallaxes for the new catalogue are confirmed", with "a small amount of additional noise" not ruled out ([Hipparcos-2 cross-match page](https://gea.esac.esa.int/archive/documentation/GDR3/Catalogue_consolidation/chap_crossmatch/sec_crossmatch_externalCat/ssec_crossmatch_hipparcos.html), quoting the catalogue abstract).

The allowances also pass a second check. Among the 8,694 naked-eye stars with both parallaxes, 234 differ by more than five combined stated errors. With DR4's errors times 1.3 and Hipparcos's times 2, 13 do.

### Same star or not: position and brightness, not parallax

**ESA's route is incomplete at the bright end.** DR4 has no cross-match to outside catalogues; "Gaia DR3 best neighbour cross-match tables can still be used relying on dr3_neighbourhood" ([DR4 documentation, chapter 20](https://gea.esac.esa.int/archive/documentation/GDR4/Catalogue_consolidation/chap_crossmatch/)). Measured, the whole chain `gaiadr3.hipparcos2_best_neighbour` → `gaiadr4.dr3_neighbourhood` in 21 slices of Hipparcos numbers gave 123,068 rows: 99,489 Hipparcos stars reach some DR4 neighbour and 96,313 a probable match (none more than one). Ticket #6's fallback for the binary bug (same id or no parallax, G within −0.25 to +0.35) adds 2,612. For the naked-eye stars:

| | Stars |
| --- | --- |
| Own match (step 1) | 8,709 |
| ESA route, `probable_match` | 6,842 |
| Both, same DR4 record | 6,826 |
| Both, different records | 9 |
| Own match only | 1,874 |
| ESA route only | 7 |

At V < 3 the ESA route finds 57 of 172 stars, the own match 128. The DR3 best-neighbour table never matched many bright stars, and the chain cannot recover them. Of the disagreements, 7 were inspected: in each the ESA route gives a fainter companion or an unrelated star (for HIP 95447, V = 5.2, a record of G = 19.8), and the own match the star itself. The route remains the way to record each object's DR3 id.

**Parallax agreement must not decide identity.** Ticket #6 accepts a DR4 record as the same star only if its parallax agrees with Hipparcos within five stated standard errors. For drawing, that is unsafe: 181 naked-eye stars have a DR4 record within 0.75 arcseconds and of the right brightness, both records usable at the 10 percent bar, and parallaxes more than five stated errors apart. Under an agreement test each would be drawn twice, at two distances. With the allowances above, 8 such stars remain. Examples: Aljanah (Hipparcos 44.86 ± 0.12, DR4 37.00 ± 1.00 mas), Tarazed (8.26 ± 0.17 against 6.70 ± 0.13). For names (#6) the agreement test is a fair confidence check; for the atlas, identity comes from position and brightness, and a disagreement is shown on the card.

### Whole Hipparcos catalogue

For stars beyond the DR4 set fetched here, the ESA route with #6's fallback (and binary parallaxes repaired for 8,438 records) stood in for step 1. Measured: of 118,218 Hipparcos stars, 35,635 have an own match, 69,089 a record through the route only, 13,494 neither. At the 10 percent bar, 103,581 are drawn from DR4, 809 from Hipparcos, 13,828 from neither; at 20 percent, 104,111, 2,911 and 11,196. Of the Hipparcos-drawn, 578 (10 percent) and 2,609 (20 percent) have no DR4 record only because neither route reached one; many of those may be in DR4, so the Hipparcos counts are upper bounds. Run against the fetched DR4 set (ticket #8), step 1 settles them.

### What the recipe must add for Hipparcos rows

- **Epoch.** Hipparcos positions are for J1991.25 ([catalogue summary](https://www.cosmos.esa.int/web/hipparcos/catalogue-summary)); DR4's are for J2017.5 ([DR4](https://www.cosmos.esa.int/web/gaia/dr4)). Move them 26.25 years with the Hipparcos proper motions (astropy's `apply_space_motion`, as here). Hipparcos gives no radial velocity, so perspective acceleration is ignored; for the few nearest fast stars that is arcseconds at most.
- **Frame.** Both are ICRS. Hipparcos coincides with it "± 0.6 mas" and its proper motions are inertial to "± 0.25 mas/yr" (same summary page): under 7 mas after 26 years. Nothing to do.
- **Parallax.** DR4's `tentative_parallax_bias` is for DR4 only. Hipparcos parallaxes are used as published, with the allowance of 2 on their errors for the bar.
- **Brightness and colour.** The Gaia DR3 documentation gives G − Hp as a polynomial in V − I (0.01546, −0.4308, −0.01872; scatter 0.082) and BP − RP likewise (−0.01612, 1.274, −0.08143; scatter 0.082), valid for −0.25 < V−I < 5.0 and −0.5 < V−I < 3.5 ([photometric relationships, Tables 5.8 and 5.10](https://gea.esac.esa.int/archive/documentation/GDR3/Data_processing/chap_cu5pho/cu5pho_sec_photSystem/cu5pho_ssec_photRelations.html)). Measured against DR4 on matched naked-eye stars without a double-star entry or variability flag: G from Hp and V−I minus DR4's G has median −0.010 and robust spread 0.022 (4,731 stars); BP−RP from V−I minus DR4's has median +0.015 and spread 0.031 (2,600). 4 naked-eye stars have no V − I (use the B − V relation in the same table); 12 fall outside the V − I range.
- **Solution type.** `sn` says whether a star needed a stochastic, acceleration or orbital solution, and whether it is double ([I/311 ReadMe](https://vizier.cfa.harvard.edu/ftp/cats/I/311/ReadMe), note 1). Worth showing on the card.

### Columns used

From `public.hipparcos_newreduction` (I/311): `hip`; `ra`, `dec` (degrees, "ICRS, Ep=1991.25"); `plx`, `e_plx` (mas); `pm_ra`, `pm_de` (mas/yr); `hp_mag`; `b_v`; `v_i`; `sn`. From `public.hipparcos` (I/239): `vmag`, `sptype`, `hd`, `ccdm`, `multflag`. Units and descriptions as read from the archive's `tap_schema.columns` and the [I/239 ReadMe](https://vizier.cfa.harvard.edu/ftp/cats/I/239/ReadMe). Hipparcos is distributed under CC BY-NC 3.0 IGO with "Credit: ESA" ([Hipparcos catalogues](https://www.cosmos.esa.int/web/hipparcos/catalogues)), the same terms as Gaia.

### Gaia Sky, for comparison

Gaia Sky's DR4 star sets state "All Hipparcos stars are also included" ([datasets](https://gaiasky.space/resources/datasets/)); for stars in both, "the official Gaia-Hipparcos crossmatch is used" and "the parallax is taken from the source that has the smaller parallax error" ([star catalogue format](https://gaia.ari.uni-heidelberg.de/gaiasky/docs/master/Format-star-catalog.html)). mw3d differs in three places. It matches by position against what it draws, because the official chain misses 1,874 naked-eye stars. It requires each record to pass its catalogue's bar before comparing errors, and compares allowed errors, not stated ones. And it takes the whole record from the winner, so every value on the card comes from one named record.

### Queries

All anonymous, ESA archive, 2026-12-17:

```sql
SELECT hip, sn, ra, dec, plx, e_plx, pm_ra, pm_de, hp_mag, b_v, v_i FROM public.hipparcos_newreduction;  -- MAXREC=200000: 117,955 rows, 8 s
SELECT hip, vmag, b_v, e_b_v, v_i, hpmag, sptype, hd, ccdm, multflag FROM public.hipparcos;           -- 118,218 rows, 37 s
SELECT b.*, m.phot_g_mean_mag, m.bp_rp, m.parallax FROM gaiadr4.bright_source_astrometry AS b
  LEFT JOIN gaiadr4.gaia_source AS m ON m.source_id = b.matched_source_id;                            -- 49 rows
SELECT <21 columns> FROM gaiadr4.gaia_source
  WHERE source_id >= <lo> AND source_id < <hi> AND phot_g_mean_mag < 8;                               -- sky slices, see Unverified
-- binary repair as on ESA's known-issues page, with gs.phot_g_mean_mag < 8: 5,261 rows;
-- and by source_id lists for the route's records: 8,438 rows
SELECT x.original_ext_source_id AS hip, x.source_id AS dr3_id, nb.*, g.phot_g_mean_mag, g.parallax, g.parallax_error, g.astrometry_origin
FROM gaiadr3.hipparcos2_best_neighbour AS x JOIN gaiadr4.dr3_neighbourhood AS nb ON nb.dr3_source_id = x.source_id
LEFT JOIN gaiadr4.gaia_source AS g ON g.source_id = nb.source_id WHERE <hip slice>;                  -- 21 slices, 123,068 rows
```

A brightness cut over the whole of DR4's `gaia_source` times out for anonymous users (HTTP 408, "Job timeout/aborted"); the same cut sliced by `source_id`, which follows the sky, answered in seconds per slice when the archive was not busy.

## Unverified

- **The DR4 set behind the counts is G < 8 for 58 percent of the sky and G < 7 for the rest.** The archive slowed during the fetch and the remaining sky slices did not finish; the G < 7 rows for the rest (20,872 in all, complete against an archive count) come from ticket #6's working files, and agree row for row with the G < 8 slices where both exist. A few Hipparcos stars near V = 6.5 whose DR4 G is above 7 may be counted "none" in that 42 percent.
- **The allowance of 2 for the brightest stars.** It is measured down to Hp = 4; brighter than that only 10 stars could be tested, and none brighter than V = 2, where DR4 has no main-solution parallax.
- **The bright-star table's error allowance.** Not stated by ESA; 1.3 is assumed above.
- **Whole-catalogue counts** are upper bounds, as stated.
- **The identity test's thresholds** (2 arcseconds; G − Hp from −3 to +1) were not tuned. Every accepted match lay within 2 arcseconds, and no DR4 record was claimed by two Hipparcos stars.
- **The 9 stars where ESA's route and the own match disagree**: 7 inspected, 2 not.
- **The link to the official record.** ESA's per-star page (`https://hipparcos-tools.cosmos.esa.int/cgi-bin/HIPcatalogueSearch.pl?hipId=<n>`) answered for HIP 32349 and shows the 1997 catalogue, not the new reduction. No per-record page for the new reduction was found.
- **Names** here come from an IAU list file dated 2022-04-04; ticket #6 has the current list.

## Surfaced

1. **Famous stars without a measured placement (owner's question).** Figure membership from Stellarium's modern figures (913 stars; [index.json](https://github.com/Stellarium/stellarium/blob/master/skycultures/modern/index.json), data CC BY-SA 4.0).
   - *At the 10 percent bar* (#3's principle), 269 naked-eye stars fail both catalogues, 51 of them stars that draw a figure, leaving holes in 27 figures: Scorpius 8 (Antares, Shaula, Sargas, Dschubba, Acrab, Paikauhale, Xamidimura, HIP 87073), Orion 6 (Rigel, Betelgeuse, Alnilam, Alnitak, Mintaka, HIP 28716), Centaurus 4 (Hadar and three others), Canis Major 3 (Wezen, Aludra, HIP 33977), Carina 3 (Canopus, Avior, HIP 54463), Cetus 3 (Mira among them), Gemini 3 (Castor, Alhena, Propus), Cygnus 2 (Deneb, Sadr), and one each in Andromeda (Almach), Crux (Mimosa), Virgo (Spica), Ursa Major (Alkaphrah), Vela (γ² Velorum) and 14 more. Rasalgethi and Hatysa fail too.
   - *At 20 percent*, 79 fail, 15 of them figure stars: Betelgeuse, Alnilam, Alnitak and Mintaka (Orion keeps neither its belt nor its red shoulder), Antares, Shaula, Sargas and Dschubba (Scorpius loses its heart and tail), Deneb, Wezen, Almach, γ² Velorum and three fainter.
   - Every Big Dipper star passes both bars. Rigel, Canopus, Spica and Castor pass at 20 percent.
   - If Hipparcos's stated errors were taken at face value (no allowance), 174 would fail at 10 percent (28 figure stars, still including Betelgeuse, Antares, Deneb and Alnilam) and 36 at 20 percent (only Alnilam among figure stars).
   The Truth test asks for Orion where it should be; at either bar it has holes. The options (holes; a looser bar for these few stars; estimated placements for a named handful, which the requirement now forbids) change a requirement, so they are the owner's.
2. **The Sun.** It is in no star catalogue: no record, no published values, no parallax; its placement is the origin by definition. It could be drawn as a marker (visibly schematic, as the glossary allows) or as an object whose provenance names a non-catalogue source for its brightness and colour. The requirement "every star drawn is a real catalogued object" covers neither. The owner's call.
3. **For #6: the acceptance test.** Parallax agreement on stated errors should not decide which record represents a star; it would draw about 181 naked-eye stars twice. Identity by position and brightness against the fetched set, with disagreements flagged, is the rule here. #6's test is fine as a confidence check on a name's link.
4. **For #3: "Gaia row that passes, else Hipparcos" is not quite the rule.** Where both pass, the smaller allowed error wins. That gives 109 naked-eye stars their Hipparcos distance although the Gaia one also passes (Miaplacidus, Alphard, Alpheratz, Rasalhague, Schedar and Enif among the bright ones).
5. **For #8: build the Hipparcos table after the fetch.** Step 1 needs the fetched DR4 rows, including the repaired binaries, and no further archive queries. The fetch should also keep each object's DR3 id (#6).
