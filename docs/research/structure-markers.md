# Structure markers: what can be marked, and where positions and sizes come from

Research for ticket #18, done 2026-12-19. Markers are schematic and can be switched off, and nothing here places a star (map #1). Two kinds of count appear below. A count marked *measured* was counted that day, either from `data/stars/stars.parquet` (16,712,768 rows) or from the file or query named beside it. A count marked *stated* is quoted from the cited page. "Default slider" means the rows with `measured_placement`. "Slider end" means all rows. "Inside the cloud" means within 25 kpc of the galactic centre, using the atlas's R0 = 8122 pc and Z_SUN = 20.8 pc. The farthest measured star is 10.8 kpc from the Sun, so that distance is counted too.

## Answer

### Which kinds can be marked

Each kind has an anonymous catalogue that gives a placement, and nearly every kind also gives a size. All counts in this table are measured.

| Kind | Catalogue | Gives | Entries | Inside the cloud | Within 10.8 kpc of the Sun |
| --- | --- | --- | --- | --- | --- |
| Globular clusters | Baumgardt et al., database v4 (2023) | distance with error, half-mass and tidal radius in pc | 167 | 150 | 105 |
| Open clusters | Hunt & Reffert 2024, type `o` | distance, r50, King tidal and Jacobi radius in pc, members by Gaia DR3 id | 5,647 | 5,647 | 5,639 |
| Moving groups | Hunt & Reffert 2024, type `m` | the same | 1,309 | 1,309 | 1,307 |
| Young associations within 150 pc | BANYAN Σ (Gagné et al. 2018) | a 6D Gaussian per group: centre and covariance in Sun-centred galactic XYZ | 29 | 29 | 29 |
| OB associations | Mel'nik & Dambis 2017 | mean l, b, distance; no size | 91 | 91 | 91 |
| Young structures ("Theia" groups) | Kounkel et al. 2020 | distance, XYZ | 8,293 | 8,293 | 8,293 |
| Star-forming clouds | Zucker et al. 2020 | distance along 326 sightlines, 94 cloud names; no size | 94 | 94 | 94 |
| Young clusters | Kuhn et al. 2019 | distance, half-mass radius | 33 | 33 | 33 |
| Radcliffe Wave | Alves et al. 2020; Konietzka et al. 2024 | a 3D curve, 1,600 and 1,500 points | 1 | 1 | 1 |
| Local Bubble | Pelgrims et al. 2020 | distance to the inner edge of the shell, all-sky map | 1 | 1 | 1 |
| Gould Belt | Perrot & Grenier 2003 | an ellipse: centre, semi-axes, tilt | 1 | 1 | 1 |
| Spiral arms | Reid et al. 2019, Table 2 | seven log-periodic arm segments; model | 7 | 7 | some |
| Bar and bulge | Wegg et al. 2015; Wegg & Gerhard 2013 | half-length, angle, scale lengths; model | 2 | 2 | 0 |
| Constellations | Stellarium sky culture `modern_iau` | 88 stick figures by Hipparcos number, plus the IAU boundaries | 88 | | |

### The first set for the prototype

This is one JSON file. Placements are worked out beforehand in the atlas's frame: Sun-centred galactic parsecs, through `recipe.placement` and `recipe.galactocentric`. Constellation lines name Hipparcos numbers, so they attach to the atlas's own stars.

| Layer | Source | Entries | Drawn as |
| --- | --- | --- | --- |
| Constellations | Stellarium `modern_iau` (the Sky & Telescope figures the IAU publishes) | 88 figures, 745 stars, 843 segments | lines between atlas stars |
| Globular clusters | Baumgardt v4 | 150 (those inside the cloud) | label, sphere at the half-mass radius, faint shell at the tidal radius |
| Open clusters | Hunt & Reffert 2024, type `o`, with a Messier, NGC, IC or Melotte name | 429 | label, sphere at r50, faint shell at the tidal radius |
| Young associations | BANYAN Σ | 29 | ellipsoid from the spatial covariance |
| Radcliffe Wave | Konietzka et al. 2024 best fit, every 15th point | 1 curve, 100 points | line |
| Local Bubble | Pelgrims et al. 2020, inner edge smoothed to l ≤ 10, resampled to HEALPix nside 16 | 1 surface, 3,072 radii | translucent surface |
| Star-forming clouds | Zucker et al. 2020, sightlines grouped by name | 94 | label only |
| Spiral arms and bar | Reid et al. 2019; Wegg et al. 2015 | 7 segments, 1 bar | shown only when pulled out, labelled as a model |

**Weight, measured from a draft build:** 55 KB raw and 22 KB gzipped. The IAU boundaries add 46 KB raw and 11 KB gzipped if the owner wants them. All 5,647 open clusters instead of the 429 named ones would add about 85 KB gzipped. Per-entry provenance and a sources block are not yet in the draft. They are short strings, so expect the file to stay under 30 KB gzipped.

Left out of the first set, with reasons:
- The Gould Belt, because Alves et al. 2020 dispute it (below). It belongs in the info panel, not on screen.
- The OB associations, because they have no sizes and their memberships date from 1989.
- The 8,293 Kounkel groups and the 1,309 moving groups, because there are too many labels.
- The 676 young clusters of Prisinzano et al. 2022, for the same reason.

### Licences

| Source | Terms | What that asks of mw3d |
| --- | --- | --- |
| Stellarium `modern_iau` and `modern` sky cultures | "CC BY-SA 4.0" (the culture's `description.md`). Stellarium's code is GPL-2.0. | Credit Stellarium. A file derived from it, if ever published, is CC BY-SA 4.0. |
| Hunt & Reffert 2024 (VizieR J/A+A/686/A42) | The paper is CC BY 4.0 on arXiv. VizieR data are "free of usage in a scientific context"; commercial use "depending of the origin". | Cite the paper and VizieR. |
| Baumgardt database v4 | No licence. The page says "(C) Holger Baumgardt, Antonio Sollima, Michael Hilker, Andrea Bellini, Eugene Vasiliev, Vincent Henault-Brunet & Nolan Dickson, March 2023". | Fine on localhost with citation. A public address needs their consent, or the parameters from the papers through VizieR. |
| BANYAN Σ model file | MIT (repository licence). | Keep the copyright notice. |
| Radcliffe Wave and Local Bubble (Harvard Dataverse) | CC0 1.0. | None. Citation is courtesy. |
| Spiral arms, bar, bulge, Gould Belt | A few numbers quoted from papers. Reid 2019 is under arXiv's non-exclusive licence. | Cite the papers. |
| Zucker 2020, Kuhn 2019, Mel'nik 2017, Harris (VizieR) | VizieR general terms, as above. | Cite. |
| IAU boundaries | In the Stellarium file, so CC BY-SA 4.0 there. Also VizieR VI/49 (Davenhall & Leggett 1989), whose ReadMe states no licence. | Either works. |

All of these allow a prototype on localhost. The share-alike term on the constellations and the missing licence on Baumgardt matter only at a public address, which the map puts out of scope.

## Findings

### Globular clusters

**Baumgardt database v4.** "This is the 4th (Mar. 2023) version of our globular cluster database ... 168 Galactic globular clusters". It uses "the cluster distances derived in Baumgardt & Vasiliev (2021)" (<https://people.smp.uq.edu.au/HolgerBaumgardt/globular/>). The structural table, `parameter.html`, gives R☉ with its error, rc, rh,l, rh,m and rt in parsecs for "165 globular clusters" (stated); 167 rows parsed (measured). The orbit table `orbits.html` covers 164 clusters (stated). For the showcase clusters:

| Cluster | R☉ (kpc) | Half-mass radius (pc) | Tidal radius (pc) |
| --- | --- | --- | --- |
| M13 (NGC 6205) | 7.42 ± 0.08 | 5.21 | 130.3 |
| M92 (NGC 6341) | 8.50 ± 0.07 | 3.59 | 113.0 |
| Omega Centauri (NGC 5139) | 5.43 ± 0.05 | 10.42 | 208.6 |
| 47 Tucanae (NGC 104) | 4.52 ± 0.03 | 6.44 | 124.6 |

Of the 167 rows, 150 lie inside the cloud, 105 within 10.8 kpc of the Sun, and 3 within 3 kpc (measured). No globular cluster is within 1 kpc.

**Other sources, not chosen.** VizieR VII/202 is the Harris catalogue. Its title reads "Globular Clusters in the Milky Way (Harris, 1997)" and it has 147 rows, 145 of them with a distance (measured). It is the old edition, with distances older than Gaia. Vasiliev & Baumgardt 2021 (J/MNRAS/505/5978) gives Gaia EDR3 mean parallaxes and a scale radius for 170 clusters, but not the adopted distances. Baumgardt & Vasiliev 2021 (J/MNRAS/505/5957) is not on the CfA mirror. Hunt & Reffert list 132 globular clusters as type `g` (measured), but **47 Tucanae is missing from them**, so they cannot be the source for this kind.

### Open clusters and moving groups

**Hunt & Reffert 2024** ("Improving the open cluster census. III", A&A 686, A42; VizieR J/A+A/686/A42). The abstract says "only 5647 (79%) of the clusters from our previous catalogue are compatible with bound open clusters" and "3530 open clusters are in a strongly cut high quality sample" (<https://arxiv.org/abs/2403.05143>). The main table has 7,167 rows. They split by `Type` into 5,647 `o`, 1,309 `m`, 132 `g`, 62 `d` and 17 `r` (measured).

For each cluster the table gives:
- a centre at epoch 2016.0
- a distance as 16th, 50th and 84th percentiles
- heliocentric X, Y, Z
- r50, rc, rt and rtot in degrees and in parsecs
- a Jacobi radius `rJpc` with its probability `probJ`
- a mass and an age

The `members` table gives each member's Gaia DR3 `source_id`, a membership probability, and flags for inside the tidal radius and inside the Jacobi radius. The `d` and `r` rows all lie beyond the cloud or are few, and the ReadMe note that defines them could not be reached (the mirror has no ReadMe for `J/` catalogues).

Of the 5,647 open clusters, all lie inside the cloud, 731 within 1 kpc and 4,075 within 3 kpc (measured). Of these, 429 carry a Messier, NGC, IC or Melotte name, and 178 of those are within 1.5 kpc.

The Orion Nebula Cluster is not in Hunt & Reffert either. The nearest entry, NGC 1980, lies half a degree south. The ONC comes from **Kuhn et al. 2019** (J/ApJ/870/32), which gives 403 +7/−6 pc in table 1 and a log half-mass radius of −0.05, that is 0.89 pc, in the `fig16` table (measured). The table covers 33 young systems.

### Young associations and moving groups near the Sun

**BANYAN Σ** (Gagné et al. 2018) describes each young association as a multivariate Gaussian in Sun-centred galactic XYZUVW. The paper's model file, `src/banyan_sigma/data/as_bsigma_paper/banyan_sigma_parameters.fits`, has 39 rows: 29 named groups and 10 field components (measured). The 29 are:

118TAU, ABDMG, BPMG, CAR, CARN, CBER, COL, CRA, EPSC, ETAC, HYA, IC2391, IC2602, LCC, OCT, PL8, PLE, ROPH, TAU, THA, THOR, TWA, UCL, UCRA, UMA, USCO, XFOR, VCA, ARG.

All 29 lie within 150 pc of the Sun. The spatial 3×3 block of each covariance gives an ellipsoid. The one-sigma semi-axes run from 0.5 pc (Eta Chamaeleontis) to 81 pc (Octans) (measured). The repository's current model file has 11,998 rows over many more groups, such as `ALES1`. That set is newer and its paper was not traced here. Licence: MIT (<https://github.com/jgagneastro/banyan_sigma>).

**OB associations.** Mel'nik & Dambis 2017 (J/MNRAS/472/3887) gives "Kinematic parameters for 91 OB-associations": mean l, b and heliocentric distance. The associations are those of Blaha & Humphreys 1989. There is no size column. All 91 are inside the cloud and 23 are within 1 kpc (measured).

**Kounkel.** Kounkel & Covey 2019 (J/AJ/158/122) has 1,640 structures within 1 kpc. Kounkel et al. 2020 (J/AJ/160/279) has 8,293 groups within about 3 kpc, with ages (measured). Both are built on Gaia DR2.

### Large local structures

**Radcliffe Wave.** Alves et al. 2020 found "a narrow and coherent 2.7 kpc arrangement of dense gas in the Solar neighborhood that contains many of the clouds thought to be associated with the Gould Belt. This finding is inconsistent with the notion that these clouds are part of a ring, disputing the Gould Belt model." The wave has "an average period of about 2 kpc and a maximum amplitude of about 160 pc" (<https://arxiv.org/abs/2001.08748>).

The best-fit curve is on Harvard Dataverse as heliocentric galactic x, y, z in pc. Two versions exist:
- Alves et al. 2020: doi:10.7910/DVN/OE51SZ, 1,600 points.
- Konietzka et al. 2024: doi:10.7910/DVN/F98QHY, 1,500 points with vertical velocity.

Both are CC0 1.0 (measured from the Dataverse API).

**Local Bubble.** Pelgrims et al. 2020 give "full-sky map of the distances from the Sun to the 'inner edge' of the shell of the Local Bubble", derived from the Lallement et al. 2019 dust map (doi:10.7910/DVN/RHPVNC, CC0 1.0). The file `L19_map-inner_final.fits` is a HEALPix map, nside 128, RING ordering, 14 MB. It holds the raw edge and smoothed versions to l_max 2, 4, 6, 8, 10, 20, 30 and 40. Smoothed to l_max 10, the edge lies 77 to 312 pc from the Sun, with a median of 216 pc (measured). Resampled to nside 16 it is 3,072 numbers, 4 KB gzipped (measured).

O'Neill et al. 2024 ("The Local Bubble is a Local Chimney") is the newer model, from the Edenhofer 2023 map (doi:10.7910/DVN/INB1RB, CC0). Its tables are 138 MB each and its grid 1.1 GB. It was not reduced here.

**Gould Belt.** Perrot & Grenier 2003 fit "semi-axes of (373 ± 5) pc and (233 ± 5) pc, and an inclination of 17.2° ± 0.5°". The centre is "(104 ± 4) pc away from the Sun, in the direction l = 180.4° ± 2.0°", with "the ascending node longitude ... l_Ω = 296.1° ± 2.0°" (<https://arxiv.org/abs/astro-ph/0303516>). Alves et al. 2020 dispute that the ring is real (above).

### Star-forming regions and nebulae with distances

Zucker et al. 2020 (J/A+A/633/A51) give cloud distances along 326 sightlines, grouped under 94 cloud names (measured). Examples are Orion (17 sightlines, 394 to 522 pc, median 420 pc), Taurus and Perseus. A sightline has a distance but no size, so the clouds are labels only.

Prisinzano et al. 2022 (J/A+A/664/A175) list 676 star-forming regions and young clusters, each with a distance and r50 (measured). Kuhn et al. 2019 is above.

Nebula catalogues that carry no distance were not counted.

### Spiral arms, bar and bulge

These come from models, not catalogued objects. They should appear only as schematics.

**Spiral arms.** Reid et al. 2019, Table 2, fits log-periodic spirals to masers. The fit is ln(R/R_kink) = −(β − β_kink) tan ψ, with a different pitch angle on each side of the kink. The table gives these parameters (measured from <https://ar5iv.labs.arxiv.org/html/1910.03357>):

| Arm | β range (deg) | β_kink | R_kink (kpc) | ψ< | ψ> | Width (kpc) |
| --- | --- | --- | --- | --- | --- | --- |
| 3-kpc | 15 to 18 | 15 | 3.52 | −4.2 | −4.2 | 0.18 |
| Norma | 5 to 54 | 18 | 4.46 | −1.0 | 19.5 | 0.14 |
| Scutum-Centaurus | 0 to 104 | 23 | 4.91 | 14.1 | 12.1 | 0.23 |
| Sagittarius-Carina | 2 to 97 | 24 | 6.04 | 17.1 | 1.0 | 0.27 |
| Local | −8 to 34 | 9 | 8.26 | 11.4 | 11.4 | 0.31 |
| Perseus | −23 to 115 | 40 | 8.87 | 10.3 | 8.7 | 0.35 |
| Outer | −16 to 71 | 18 | 12.24 | 3.0 | 9.4 | 0.65 |

The fit uses R0 = 8.15 kpc, against the atlas's 8.122; the difference of 28 pc is invisible at that scale.

**Bar.** Wegg et al. 2015 find "a bar half length of 5.0 ± 0.2 kpc". The long bar has "an angle to the line-of-sight in the range (28–33)deg", with "a ~180pc thin bar component" (<https://arxiv.org/abs/1504.01401>).

**Bulge.** Wegg & Gerhard 2013 measure "the angle of the bar-bulge to the line-of-sight to be (27 ± 2)deg". The density falls off with "axis ratios (10:6.3:2.6) and exponential scale-lengths (0.70:0.44:0.18) kpc" (<https://arxiv.org/abs/1308.0593>).

### Matching members to the atlas's DR4 objects

Members can be matched, through `gaiadr4.dr3_neighbourhood` exactly as ticket #6 describes. The test used Hunt & Reffert's members of five showcase clusters brighter than DR3 G 14.5: 4,119 stars. Of these, 4,073 have a probable DR4 match, which is 98.9% (measured). Among the probable matches, 6.5% have a different id in DR4 (measured), twice ESA's catalogue-wide 3.02%.

Hunt & Reffert give members for open clusters and for 132 globular clusters, but not for 47 Tucanae or the ONC. Vasiliev & Baumgardt 2021 published globular cluster members separately, outside VizieR.

**A trap, measured:** a 19-digit Gaia id read into a floating-point column loses its last digits. In pandas, a left join that leaves gaps turns an integer column into floating point. This silently halved the Hyades match before it was caught. Ids must stay 64-bit integers end to end.

### The showcase objects

"Sphere" counts the atlas stars whose placement lies within the radius of the catalogued centre in 3D. "Cone" counts the atlas stars in that direction on the sky, at any distance. "Members" counts catalogue members brighter than DR3 G 14.5, matched to DR4, that are in the atlas. All counts are measured. Pairs are given as default slider / slider end.

| Object | Distance | Inner radius | In inner sphere | Tidal radius | In tidal sphere | In tidal cone | Members in atlas | Members placed inside tidal radius | Members' distances, 5th to 95th percentile |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M13 | 7,420 pc | 5.2 pc | 3 / 3 | 130 pc | 31 / 47 | 645 / 785 | 118 / 216 | 31 / 44 | 4.5 to 9.2 kpc |
| M92 | 8,500 pc | 3.6 pc | 1 / 1 | 113 pc | 10 / 13 | 425 / 526 | 50 / 116 | 10 / 12 | 4.6 to 11.6 kpc |
| Omega Centauri | 5,430 pc | 10.4 pc | 5 / 6 | 209 pc | 661 / 763 | 10,793 / 12,135 | 1,186 / 1,637 | 584 / 644 | 4.3 to 6.9 kpc |
| 47 Tucanae | 4,520 pc | 6.4 pc | 6 / 8 | 125 pc | 485 / 528 | 2,792 / 3,787 | (no member list) | | |
| Pleiades | 135 pc | 2.7 pc (r50) | 143 / 144 | 11.1 pc | 508 / 513 | 16,100 / 16,689 | 436 / 436 | 357 / 357 | 125 to 153 pc |
| Hyades | 47 pc | 3.5 pc (r50) | 127 / 129 | 8.6 pc | 380 / 394 | 66,808 / 69,204 | 464 / 466 | 264 / 266 | 37 to 74 pc |
| Orion Nebula Cluster | 403 pc | 0.89 pc (half-mass) | 2 / 2 | none given | | 85 / 93 (half-mass cone) | (no member list) | | |

Read this way:
- **A globular cluster's sphere is almost empty.** M13's half-mass sphere holds 3 atlas stars. Its 216 member stars in the atlas are spread from 4.5 to 9.2 kpc along the line of sight. The marker shows where the cluster is; the spike of stars stays, because every star keeps its own placement.
- **Nearby clusters fill their marker.** Most Pleiades members in the atlas lie inside the tidal sphere, as do about 150 non-member field stars. The Hyades' members reach 74 pc because the member list includes the tidal tails.

### Constellations

**Stellarium.** The sky cultures are JSON files in the Stellarium repository (`skycultures/<name>/index.json`), and figure lines are lists of Hipparcos numbers. The licence, in each culture's `description.md`, is "CC BY-SA 4.0" (`modern_iau`), or "Text and data: CC BY-SA 4.0 / Illustrations: Free Art License" (`modern`).

Two cultures cover all 88 constellations:
- `modern_iau` uses "constellation figures ... produced in collaboration with "Sky and Telescope" magazine (Roger Sinnott and Rick Fienberg) and published at IAU official website".
- `modern` is Stellarium's own default set.

Both files also carry the IAU boundaries as 781 edges in B1875 coordinates, `edges_source: https://pbarbier.com/constellations/edges_18.txt` (measured). The edges must be precessed to J2000 before drawing.

**d3-celestial** (BSD-3-Clause) gives its lines as RA/Dec coordinates in 89 features, not Hipparcos numbers (measured). Its lines would not attach to the atlas's stars, so it is not used.

**IAU boundaries elsewhere.** VizieR VI/49 (Davenhall & Leggett 1989) has the Delporte boundaries for B1875 (1,565 records) and J2000 (12,948 records) (stated in its ReadMe).

**Endpoints that reach a drawn star.** Measured by joining each figure's Hipparcos numbers to `stars.parquet`'s `hip` column. That column holds 117,845 distinct numbers, each on one row.

| Culture | Stars | Segments | Stars drawn, default | Stars drawn, end | Segments with both ends drawn, default | Same, end | Complete figures, default | Same, end |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `modern_iau` | 745 | 843 | 688 (92%) | 744 | 724 (86%) | 842 | 60 of 88 | 87 of 88 |
| `modern` | 711 | 696 | 659 (93%) | 711 | 602 (86%) | 696 | 61 of 88 | 88 of 88 |

At the slider's end, the one star missing in `modern_iau` is HIP 55203, Alula Australis in Ursa Major, a close binary.

At the default slider, the bright stars go first, because their placements come from Hipparcos with errors above 10 percent:
- Orion loses 7 of its 22 stars: Rigel, Betelgeuse, Alnilam, Alnitak and Mintaka among them.
- Scorpius loses 9, including Antares, Shaula and Sargas.
- Ursa Major loses one.

### The services on 2026-12-19

- The CfA VizieR mirror answered every table query. It has no ReadMe files for `J/` catalogues; a ReadMe request is redirected to the degraded main CDS site. VizieR's licence page was read from the Internet Archive's copy of 2025-12-18, because <https://cds.unistra.fr/vizier-org/licences_vizier.html> returned "Page unavailable".
- The Gaia archive answered anonymous queries, with one HTTP 503 that went through on retry.
- Harvard Dataverse, GitHub and arXiv all answered.

### The queries

VizieR, CfA mirror, `https://vizier.cfa.harvard.edu/viz-bin/asu-tsv?-out.max=unlimited&-source=<table>`, with these tables:
- `J/A+A/686/A42/clusters`
- `J/A+A/686/A42/members&Name=<cluster>`
- `VII/202/catalog`
- `J/MNRAS/505/5978/tablea1`
- `J/MNRAS/472/3887/table1`
- `J/A+A/633/A51/handbook`
- `J/AJ/158/122/table2`
- `J/AJ/160/279/table2`
- `J/ApJ/870/32/table1`
- `J/ApJ/870/32/fig16`
- `J/A+A/664/A175/table3`
- `VI/49/bound_20`

Gaia archive, anonymous (<https://gea.esac.esa.int/tap-server/tap>), in batches of 500 ids:

```sql
SELECT source_id, dr3_source_id, angular_distance, magnitude_difference, probable_match
FROM gaiadr4.dr3_neighbourhood WHERE dr3_source_id IN (...);   -- 4,119 member ids, 21,808 rows back
```

Atlas, DuckDB over `data/stars/stars.parquet`. Sphere and cone for a centre c with unit vector u and radius r at distance d:

```sql
SELECT count(*) FILTER (WHERE measured_placement AND (x-cx)^2+(y-cy)^2+(z-cz)^2 <= r*r),
       count(*) FILTER (WHERE (x-cx)^2+(y-cy)^2+(z-cz)^2 <= r*r),
       count(*) FILTER (WHERE measured_placement AND x*ux+y*uy+z*uz >= cos(asin(r/d))*sqrt(x*x+y*y+z*z)),
       count(*) FILTER (WHERE x*ux+y*uy+z*uz >= cos(asin(r/d))*sqrt(x*x+y*y+z*z))
FROM 'data/stars/stars.parquet';
SELECT hip, bool_or(measured_placement) FROM 'data/stars/stars.parquet' WHERE hip IS NOT NULL GROUP BY hip;
```

Other files:
- Baumgardt's `parameter.html` and `orbits.html`.
- The BANYAN Σ FITS files from GitHub raw.
- Stellarium's `skycultures/modern_iau/index.json` and `skycultures/modern/index.json` from GitHub raw.
- Dataverse files 5258284, 8954305 and 6477817, through `/api/access/datafile/<id>`.

## Unverified

- **What Hunt & Reffert's `d` and `r` types mean.** The ReadMe note was not reachable.
- **Whether the Baumgardt database may be redistributed.** No licence is given.
- **The Pelgrims map's coordinate frame.** Its header does not state one. Galactic is assumed, from the paper's use.
- **The figures in `modern_iau` against the IAU's own charts.** The IAU site was not checked.
- **BANYAN Σ's newer 11,998-row model file**: its source and whether it supersedes the paper's 29 groups.
- **The ONC's outer radius.** Only Kuhn's half-mass radius was found.

## Surfaced

For the map. None of these is settled here.

1. **Constellations look broken at the default slider.** Orion loses Betelgeuse, Rigel and its belt; 14% of segments lose an end. The Truth test reads the sky at the slider's end, where 842 of 843 segments are whole. How to draw a segment whose star is hidden is a taste call: hide it, dash it, or draw it to the star's direction on the sky.
2. **A globular cluster marker sits apart from its stars.** The sphere is empty and the members stretch thousands of parsecs toward the Sun. That is the point of the marker, and it deserves a line in the info panel.
3. **The Gould Belt is disputed.** Marking it would show something the evidence now argues against. Put it in the info panel, or mark it as historical.
4. **Licences before any public address.** The constellations are share-alike, and the Baumgardt data has no licence.
5. **For the build: Gaia ids must stay 64-bit integers.** A floating-point column corrupts them silently (see above).
6. **Zone size is a choice.** The choices are one or two sigma for the BANYAN ellipsoids, and r50 or tidal or Jacobi radius for the clusters. This is a taste call for the owner.
