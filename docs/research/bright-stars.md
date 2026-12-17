# How the brightest stars get in

Research for [ticket #5](https://github.com/forsington/mw3d/issues/5), done 2026-12-17. The prototype uses Gaia DR4 (ticket #2). A count marked *measured* was counted that day from anonymous queries to the ESA Gaia archive (`https://gea.esac.esa.int/tap-server/tap`); a count marked *stated* is quoted from the page cited. "Naked-eye" means the 8,789 Hipparcos stars brighter than V = 6.5. Star names are labels only.

## Answer

**Catalogue: Hipparcos, in its 2007 new reduction.** Direction, parallax and proper motion come from the new reduction (van Leeuwen 2007, VizieR I/311), which also carries the Hipparcos magnitude Hp and the colours B−V and V−I. The original 1997 catalogue (ESA 1997, VizieR I/239), joined on the same Hipparcos number, adds Johnson V, the spectral type and the double-star flags for the card. Reason: it is the only all-sky catalogue with a measured parallax for the stars Gaia lacks. It is complete to V = 7.3 to 9.0, so it holds every naked-eye star, and it is ESA's, on the same archive and under the same licence as Gaia. Tycho-2 has no parallaxes. The Bright Star Catalogue's parallaxes are older, some dynamical, and its terms are unclear. HYG and AT-HYG are second-hand merges of these catalogues.

**DR4's own bright-star table is not used for drawing.** `gaiadr4.bright_source_astrometry` holds 49 rows for 48 of the brightest stars, 21 with a parallax. In 19 of those 21 the Hipparcos parallax error is smaller (median: the DR4 error is 1.9 times Hipparcos's). The table has no brightness and no colour, so a star taken from it would still need Hipparcos for both. ESA itself calls its precision "much lower" than usual. Using it would change no star's drawn or not-drawn status at a 10 or 20 percent cut. It is listed on the card as a second measurement where it exists.

**Route: two anonymous queries to the ESA Gaia archive.** `public.hipparcos_newreduction` (117,955 rows) and `public.hipparcos` (118,218 rows), each in one synchronous query with `MAXREC=200000`. Measured: both came back whole, in 8 and 37 seconds, about 17 MB each as CSV. No account. The 50,000-row cap for anonymous users did not apply to these.

**Merge rule: one record per star, the one with the smaller parallax error.**

1. *Same star or not.* After the DR4 fetch, each Hipparcos star is moved to DR4's epoch, J2017.5, with its own proper motion and matched locally against the fetched DR4 stars: the nearest within 2 arcseconds whose G is between 3 magnitudes brighter and 1 magnitude fainter than Hp. Parallaxes are not part of this test. Matching against the fetched set, rather than the whole of DR4, is enough: only fetched records can be drawn twice.
2. *Gaia's parallax.* From `gaia_source`, or for the binaries hit by the DR4 bug, from `nss_acceleration_astro` or `nss_two_body_orbit`. A DR4 record without a parallax, or a row in the bright-star table, counts as Gaia lacking one.
3. *Which record wins.* Of the two, the one that has a parallax with the smaller stated error. The whole object comes from that record: direction, parallax, brightness, colour. The other record is suppressed and shown on the card as "also catalogued as". This is Gaia Sky's rule too.
4. *Then the cut.* The measured-placement threshold (ticket #3) applies to the winning parallax. A star that fails is not drawn from either catalogue.

The Hipparcos-to-atlas-object table that ticket #6 needs is the output of steps 1 to 3: Hipparcos number, matched DR4 id (or none), DR3 id (from #6's route), winner.

**How provenance reads**, for a star that comes from Hipparcos, Betelgeuse:

- Catalogue: Hipparcos, the New Reduction (van Leeuwen 2007); record HIP 27989.
- Published: position α 88.792871°, δ +7.407037° (ICRS, epoch J1991.25); parallax 6.55 ± 0.83 mas; proper motion +27.54, +11.30 mas/yr; Hp 0.4997; B−V 1.500; V−I 2.32; solution type 1 (stochastic). From the 1997 catalogue: V 0.45, spectral type M2Ib.
- Derived: position moved to J2017.5 with its proper motion; distance 1 / parallax = 153 pc, 498 light-years; G = −0.59 and BP−RP = 2.50 from Hp and V−I by the relations in the Gaia DR3 documentation.
- Also catalogued: Gaia DR4 bright-star table (position only).
- Link: ESA's Hipparcos catalogue page for HIP 27989.

**How many stars from each.** Of the 8,789 naked-eye stars, DR4 has a record with a parallax for 8,685; Hipparcos wins for 255 (48 of the 49 brighter than V = 2, all but Alkaid; and 155 stars where DR4 has a parallax but Hipparcos's is more precise); 4 have no parallax in either. At a 10 percent cut 8,723 are drawn, 8,500 from DR4 and 223 from Hipparcos; at 20 percent 8,768, 8,521 and 247. Over the whole Hipparcos catalogue, at most about 5,100 stars (10 percent cut) or 11,600 (20 percent) are drawn from Hipparcos; the true number is lower, see Findings.

**For the owner, not settled here.** Some famous stars have a Hipparcos parallax too poor to count as measured, and the Sun is in no catalogue. See Surfaced.

## Findings

### Where Gaia's bright end lies

**DR3.** ESA gives "a bright limit of about G ≈ 3" ([DR3](https://www.cosmos.esa.int/web/gaia/dr3)). The EDR3 validation paper: "For bright sources, detection efficiency starts to drop at G∼3 mag due to saturation that is too strong ... 20% of the stars brighter than magnitude 3 do not have an entry in Gaia EDR3", and "a few bright stars which were present in Gaia DR2 with rather dubious solutions, such as Polaris, are also missing" ([Fabricius et al. 2021](https://arxiv.org/abs/2012.06242), Sect. 2.2). The astrometric solution relaxed its quality limit "for G < 6 to accommodate the sharply rising uncertainty for the brightest sources" ([Lindegren et al. 2021](https://arxiv.org/abs/2012.03380), Sect. 4.4).

**DR4.** The bright-star table holds "the astrometric parameters obtained for 48 of the 50 brightest stellar sources in the sky", from a special mode that ran for "only 13 months of time in total"; "the astrometric data in this table are of much lower precision than usually delivered by Gaia"; the pre-launch bright limit "was G = 5.7 mag, while the sources in the present table range from G ≃ 2.2 mag to G ≃ −1.4 mag"; α Cen A and B have no solution; and "the table has 49 lines for 48 stars" because the observations meant for α Cru B recorded α Cru A ([data model](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_bright_stars/ssec_dm_bright_source_astrometry.html)). The archive's own table description says "49 of the 51". Its rows have a separate numbering and none is in `gaia_source`; `matched_source_id` points into `all_source_astrometry` (same page).

**Measured, by Hipparcos V.** For each naked-eye star: does the release hold a record that matches it (position and brightness, step 1 of the rule), and does that record have a parallax. DR4 counts include the parallaxes repaired from the binary tables; the bright-star table is not counted. DR3 counts are the previous agent's, by the same test against DR3 at J2016.0.

| V | Stars | DR4 parallax | DR4 no parallax | DR4 none | DR3 parallax | DR3 no parallax | DR3 none | Hipparcos error smaller than DR4's |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| below 1 | 15 | 0 | 0 | 15 | 0 | 0 | 15 | 0 |
| 1 to 2 | 34 | 8 | 5 | 21 | 0 | 3 | 31 | 7 |
| 2 to 3 | 123 | 108 | 7 | 8 | 59 | 38 | 26 | 46 |
| 3 to 4 | 344 | 338 | 2 | 4 | 306 | 36 | 2 | 22 |
| 4 to 5 | 1,092 | 1,079 | 1 | 12 | 1,045 | 43 | 4 | 34 |
| 5 to 6 | 3,387 | 3,381 | 0 | 6 | 3,279 | 103 | 5 | 33 |
| 6 to 6.5 | 3,794 | 3,771 | 0 | 23 | 3,685 | 108 | 1 | 13 |
| all | 8,789 | 8,685 | 15 | 89 | 8,374 | 331 | 84 | 155 |

So DR4's practical bright limit for a usable parallax is about V = 2: below it, 8 of 49 stars; from V = 3 on, nearly all. The 23 stars "none" at V 6 to 6.5 are mostly stars whose DR4 G is fainter than the G < 7 set used here; see Unverified.

**The 104 naked-eye stars without a DR4 parallax**, 58 of them with an IAU name: Sirius, Canopus, Arcturus, Rigil Kentaurus, Vega, Capella, Rigel, Procyon, Betelgeuse, Achernar, Hadar, Altair, Acrux, Aldebaran, Spica, Antares, Pollux, Fomalhaut, Mimosa, Deneb, Toliman, Regulus, Adhara, Castor, Gacrux, Shaula, Bellatrix, Elnath, Alnilam, Alnair, Alnitak, Kaus Australis, Dubhe, Wezen, Sargas, Avior, Menkalinan, Atria, Alhena, Peacock, Hamal, Algieba, Diphda, Mirach, Tiaki, Almach, Suhail, Dschubba, Scheat, Acrab, Gienah, Ascella, Rasalgethi, Paikauhale, Ashlesha, Alula Australis, Marfik, Alrescha.

**Where Hipparcos is more precise although DR4 has a parallax**: 155 naked-eye stars, among them Polaris, Alioth, Merak, Mirfak, Kochab, Eltanin, Schedar, Saiph, Mintaka, Algol, Alpheratz, Rasalhague and Miaplacidus. A rule of "Gaia first, Hipparcos only where Gaia has nothing" would give these stars the less precise distance.

### The DR4 bright-star table against Hipparcos

Measured: all 49 rows lie within 2.3 arcseconds of a Hipparcos star brighter than Hp = 4.5 after moving Hipparcos to J2017.5; both Acrux rows fall on HIP 60718. 28 rows have a position only (`astrometric_params` 3), 21 a parallax (95). Of the 21, the DR4 error is smaller only for Wezen (1.46 ± 0.29 against 2.03 ± 0.38 mas) and Mimosa (9.93 ± 0.75 against 11.71 ± 0.98). Elsewhere it is larger, for example Achernar 23.32 ± 0.97 against 23.39 ± 0.57, Deneb 2.14 ± 0.45 against 2.31 ± 0.32, Canopus 14.62 ± 1.56 against 10.55 ± 0.56. Three of the 21 differ from Hipparcos by more than three combined standard errors (Alnair, Tiaki, HIP 39953). The table's columns (read from the archive's table list) carry no G, BP or RP magnitude; the only colour is `pseudocolour`, an effective wavenumber. 20 rows have a `matched_source_id`; ticket #6 found 10 of those also in `gaia_source` (Eltanin and Alioth among them). Those `gaia_source` records are caught by step 1 of the rule like any other, so nothing is drawn twice.

### Same star or not: why position and brightness, not parallax

**ESA's route is incomplete at the bright end.** DR4 has no cross-match to outside catalogues: "Gaia DR3 best neighbour cross-match tables can still be used relying on dr3_neighbourhood" ([DR4 documentation, chapter 20](https://gea.esac.esa.int/archive/documentation/GDR4/Catalogue_consolidation/chap_crossmatch/)). Measured, the whole chain `gaiadr3.hipparcos2_best_neighbour` → `gaiadr4.dr3_neighbourhood` in 21 slices of Hipparcos numbers: 123,068 rows; 99,489 Hipparcos stars reach some DR4 neighbour, 96,313 a probable match (none more than one). For the naked-eye stars:

| | Stars |
| --- | --- |
| Own match (step 1) | 8,700 |
| ESA route with `probable_match` | 6,842 |
| Both, same DR4 record | 6,823 |
| Both, different records | 7 |
| Own match only | 1,870 |
| ESA route only | 12 |

At V < 3 the ESA route finds 57 of 172 stars, the own match 128. The DR3 best-neighbour table never matched many bright stars, and the chain cannot recover them. The binary bug also reaches `dr3_neighbourhood`: ESA estimates "less than 20 sources" lose their match ([known issues](https://www.cosmos.esa.int/web/gaia/dr4-known-issues)), but ticket #6's fallback (same id or no parallax, G within −0.25 to +0.35) adds 2,612 Hipparcos stars here (measured). The route stays useful for recording each object's DR3 id and as a cross-check; the 7 disagreements should be looked at by hand.

**Parallax agreement must not decide identity.** Ticket #6 accepts a DR4 record as the same star only if its parallax agrees with Hipparcos within five standard errors. For drawing, that test is unsafe. Measured: 237 naked-eye stars have a DR4 record within 0.75 arcseconds and the right brightness whose parallax differs from Hipparcos by more than five combined errors (212 if DR4's errors are inflated by 1.3, the upper end of ESA's stated underestimate). In 218 of them both parallaxes pass a 10 percent cut. Under an agreement test those 218 stars would be drawn twice, once from each catalogue, at two distances. Examples: Aljanah (Hipparcos 44.86 ± 0.12, DR4 37.00 ± 1.00 mas), Tarazed (8.26 ± 0.17 against 6.70 ± 0.13), Kornephoros, Lesath, Kaus Borealis, Miaplacidus. About half (122 of 237) are known doubles, have a DR4 solution from the binary pipeline, or have RUWE above 1.4. For names (#6) the agreement test is a reasonable confidence check; for the atlas, identity comes from position and brightness, and a disagreement is a flag on the card.

**The rule's weak spot.** "Smaller stated error wins" trusts both catalogues' error bars. Two naked-eye figure stars show the cost: HIP 31978 in Monoceros (Hipparcos 3.55 ± 0.50; DR4 −1.63 ± 0.41, RUWE 4.4) and HIP 73334 in Centaurus (8.51 ± 0.54; DR4 2.70 ± 0.54, RUWE 1.4). DR4 wins both by a hair and the stars drop out. A refinement (for example, ignore a DR4 parallax with RUWE above 1.4 when Hipparcos has one) would keep them; it is left to the recipe ticket.

### Whole Hipparcos catalogue

For stars beyond the G < 7 set, the ESA route (with #6's fallback) stood in for the own match. Measured: of 118,218 Hipparcos stars, 19,406 have an own match, 82,819 a DR4 record through the route, 15,993 neither. With the smaller-error rule, at a 10 percent cut 99,471 Hipparcos stars are drawn, 94,387 as DR4 records and 5,084 as Hipparcos records; at 20 percent 106,204, 94,575 and 11,629. These Hipparcos counts are upper bounds: 3,482 (10 percent) of them have no DR4 record found only because neither route reached one, and 1,439 have a DR4 record whose parallax is missing because of the binary bug and was not repaired here. Run against the fetched DR4 set (ticket #8), step 1 settles this. Most Hipparcos-drawn stars outside the naked-eye set are V 6.5 to 9.

### What the recipe must add for Hipparcos rows

For the recipe ticket, beyond what Gaia rows need:

- **Epoch.** Hipparcos positions are for J1991.25 ([catalogue summary](https://www.cosmos.esa.int/web/hipparcos/catalogue-summary)); DR4's are for J2017.5 ([DR4](https://www.cosmos.esa.int/web/gaia/dr4)). Move them 26.25 years with the Hipparcos proper motions (astropy's `apply_space_motion`, as here). Hipparcos gives no radial velocity, so perspective acceleration is ignored; for the few nearest fast stars this is arcseconds at most, invisible at atlas scale.
- **Frame.** Both are ICRS. Hipparcos coincides with it "± 0.6 mas" and its proper motions are inertial to "± 0.25 mas/yr" (same summary page), under 7 mas after 26 years. Nothing to do.
- **Parallax.** DR4's `tentative_parallax_bias` correction is for DR4 parallaxes only. Hipparcos parallaxes are used as published.
- **Brightness and colour.** The Gaia DR3 documentation publishes G − Hp as a polynomial in V − I (coefficients 0.01546, −0.4308, −0.01872, scatter 0.082) and BP − RP as one in V − I (−0.01612, 1.274, −0.08143, scatter 0.082), valid for −0.25 < V−I < 5.0 and −0.5 < V−I < 3.5 ([photometric relationships, Table 5.8 and 5.10](https://gea.esac.esa.int/archive/documentation/GDR3/Data_processing/chap_cu5pho/cu5pho_sec_photSystem/cu5pho_ssec_photRelations.html)). The previous agent checked them on 8,738 matched naked-eye stars against DR3: median residual 0.000 in G and 0.000 in BP−RP, robust scatter 0.025 and 0.034 magnitudes. 4 naked-eye stars have no V − I (use the B − V relation), 12 fall outside the V − I range.
- **Errors.** Hipparcos's `e_plx` is the formal error; the new reduction "claims accuracies for nearly all stars brighter than magnitude Hp=8 to be better, by up to a factor 4" ([I/311 ReadMe](https://vizier.cfa.harvard.edu/ftp/cats/I/311/ReadMe)).
- **Solution type.** `sn` says whether the star needed a stochastic, acceleration or orbital solution; worth showing on the card.

### Columns used

From `public.hipparcos_newreduction` (I/311): `hip`; `ra`, `dec` (degrees, "ICRS, Ep=1991.25"); `plx`, `e_plx` (mas); `pm_ra`, `pm_de` (mas/yr); `hp_mag`; `b_v`; `v_i`; `sn`. From `public.hipparcos` (I/239): `vmag`, `sptype`, `hd`, `ccdm`, `multflag`. Units and descriptions as read from the archive's `tap_schema.columns` and the [I/239 ReadMe](https://vizier.cfa.harvard.edu/ftp/cats/I/239/ReadMe). Hipparcos is distributed under CC BY-NC 3.0 IGO with "Credit: ESA" ([Hipparcos catalogues](https://www.cosmos.esa.int/web/hipparcos/catalogues)), the same terms as Gaia.

### Gaia Sky, for comparison

Gaia Sky's DR4 star sets state "All Hipparcos stars are also included" ([datasets](https://gaiasky.space/resources/datasets/)); for stars in both "the official Gaia-Hipparcos crossmatch is used" and "the parallax is taken from the source that has the smaller parallax error" ([star catalogue format](https://gaia.ari.uni-heidelberg.de/gaiasky/docs/master/Format-star-catalog.html)). mw3d differs in two places: it matches by position against what it draws, because the official chain misses 1,870 naked-eye stars, and it takes the whole record from the winner, not only the parallax, so that every value on the card comes from one named record.

### Queries

All anonymous, ESA archive, 2026-12-17:

```sql
SELECT hip, sn, ra, dec, plx, e_plx, pm_ra, pm_de, hp_mag, b_v, v_i FROM public.hipparcos_newreduction;  -- MAXREC=200000: 117,955 rows, 8 s
SELECT hip, vmag, b_v, e_b_v, v_i, hpmag, sptype, hd, ccdm, multflag FROM public.hipparcos;           -- 118,218 rows, 37 s
SELECT * FROM gaiadr4.bright_source_astrometry;                                                       -- 49 rows, joined to gaia_source on source_id and matched_source_id
SELECT <25 columns> FROM gaiadr4.gaia_source WHERE phot_g_mean_mag < 7;                              -- 20,872 rows; see Unverified
-- binary repair, as ESA's known-issues page gives it, restricted to phot_g_mean_mag < 8: 5,261 rows
SELECT x.original_ext_source_id AS hip, x.source_id AS dr3_id, nb.*, g.phot_g_mean_mag, g.parallax, g.parallax_error, g.astrometry_origin
FROM gaiadr3.hipparcos2_best_neighbour AS x JOIN gaiadr4.dr3_neighbourhood AS nb ON nb.dr3_source_id = x.source_id
LEFT JOIN gaiadr4.gaia_source AS g ON g.source_id = nb.source_id WHERE <hip slice>;                  -- 21 slices, 123,068 rows
```

A query on brightness over the whole of DR4's `gaia_source` now times out for anonymous users (HTTP 408 after about 115 s); the same cut sliced by `source_id`, which follows the sky, answers in seconds per slice.

## Unverified

- **The DR4 set behind the naked-eye counts is G < 7** (20,872 rows, complete against an archive count), taken from ticket #6's working files. Hipparcos stars near V = 6.5 whose DR4 G is above 7 count as "none"; that is most of the 23 in the faintest bin. A G < 8 set was being fetched at the time of writing.
- **Whole-catalogue counts** are upper bounds for the reasons given.
- **The photometric relations** were derived and checked on DR3 photometry. That they hold for DR4's G and BP−RP to the same accuracy was not checked.
- **The 7 stars where ESA's route and the own match name different DR4 records** were not inspected.
- **The identity test's thresholds** (2 arcseconds; G − Hp from −3 to +1) are the previous agent's, not tuned. Every accepted match lay within 2 arcseconds; no DR4 record was claimed by two Hipparcos stars.
- **The link to the official record.** ESA's Hipparcos page per star (`https://hipparcos-tools.cosmos.esa.int/cgi-bin/HIPcatalogueSearch.pl?hipId=<n>`) answered for HIP 32349 and shows the 1997 catalogue, not the new reduction. No per-record page for the new reduction was found.
- **Names** in this document come from an IAU list file dated 2022-04-04; ticket #6 has the current list. They label stars here and change no count.

## Surfaced

1. **Famous stars without a measured placement.** Of all stars that draw a constellation figure (913 stars in Stellarium's modern figures, [index.json](https://github.com/Stellarium/stellarium/blob/master/skycultures/modern/index.json), data CC BY-SA 4.0), the best available parallax fails:
   - *a 10 percent cut* for 20 naked-eye figure stars, holes in 10 figures: Orion 5 (Betelgeuse 12.7 percent, Alnilam 27, Alnitak 14, Mintaka 12, HIP 28716), Scorpius 4 (Antares 17, Shaula 13, Sargas 14, Dschubba 13), Canis Major 2 (Wezen 19, Aludra 14), Cygnus 2 (Deneb 14, Sadr 12), Centaurus 2, and one each in Andromeda (Almach), Carina, Monoceros, Sagittarius (Polis) and Vela. Also Rasalgethi and Hatysa, named but not in a figure line. Rigel passes at 9.0 percent.
   - *a 20 percent cut* for 2: Alnilam, the middle of Orion's Belt, and HIP 31978 in Monoceros (lost to the rule's weak spot above).
   - Every Big Dipper star passes either cut.
   The requirement says measured placements only. A 10 percent cut takes Betelgeuse and two of the three belt stars out of Orion, which fails the Truth test as the owner would see it; a 20 percent cut still leaves a gap in the belt. The choice of cut is #3's, and the trade (holes, or a looser cut for these stars, or estimated placements for a named handful) is the owner's.
2. **The Sun.** It is in no star catalogue, so it has no record, no published values and no measured parallax; its placement is the origin by definition. It can be drawn as a marker (visibly schematic, as the glossary allows) or as an object whose provenance names a non-catalogue source for its brightness and colour. The requirement "every star drawn is a real catalogued object" does not cover it either way. The owner's call.
3. **For #6: the acceptance test.** Parallax agreement should not decide which record represents a star in the atlas; it would draw about 218 naked-eye stars twice. Identity by position and brightness against the fetched set, with disagreements flagged, is what this ticket recommends. #6's test remains fine for deciding how much to trust a name's link.
4. **For #8: build the Hipparcos table after the fetch.** Step 1 needs the fetched DR4 rows, including the repaired binary parallaxes. It needs no further archive queries.
5. **For #3 or #4: the merge rule's weak spot** (stated error decides even when DR4's RUWE is high) and the 237 naked-eye stars where the two catalogues disagree by more than five errors. The card should show both values for those.
