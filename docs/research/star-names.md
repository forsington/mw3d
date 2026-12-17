# Star names: which lists, and how a name reaches a star

Research for ticket #6, done 2026-12-17. The atlas takes its stars from Gaia DR4 (ticket #2). A count marked *measured* was counted that day from the file or the anonymous query named beside it. A count marked *stated* is quoted from the page cited. The queries are listed at the end.

## Answer

### The lists to load

Three lists, all keyed by Hipparcos number, built into one file. Together they are 5,159 entries: 91 KB as JSON, 29 KB gzipped (measured).

1. **Proper names: the IAU Catalog of Star Names.** This is the live table kept by the IAU Working Group on Star Names. Today it holds 675 names, and 601 of them have a Hipparcos number (measured). Reason: it is the one authoritative list, its names are public domain, and it already gives the Hipparcos number.
2. **Bayer and Flamsteed designations: Table 4 of the Hipparcos Catalogue's own identification tables.** It has 4,440 designations for 3,264 stars, each already tied to a Hipparcos number (measured). Reason: it ships with Hipparcos, the catalogue for the brightest stars, and needs no join through a third numbering. It agrees with the IAU list on every star where the two can be compared (472 of 472). It replaces the Bright Star Catalogue, which has no Hipparcos numbers and has unclear terms.
3. **A few informal names: Table 6 of the same Hipparcos tables.** These are 21 entries the IAU list lacks, such as Kapteyn's Star, Groombridge 1830, Van Maanen 2, and old spellings such as Agena and Rigil Kent.

Catalogue numbers are not a list to ship. `HIP 87937`, `HD 48915`, `HR 2491` and `Gaia DR3 4472832130942575872` are recognised by their shape and looked up among record ids the atlas already holds. HD and HR numbers reach a Hipparcos number through Hipparcos Tables 2 and 3 (99,133 HD numbers and 9,077 HR numbers, measured).

Left out of the first file: variable-star names such as RR Lyrae (Hipparcos Table 5, 6,390 names, 37 KB more gzipped), Gliese numbers, and exoplanet-host designations (SIMBAD's identifier table).

### The matching route

A name resolves in two steps. **Name to Hipparcos number** comes from the list itself. **Hipparcos number to atlas object** comes from the table that ticket #5 owns, built once on the data side. #5 also decides which record represents a star that is in both catalogues. This ticket gives #5 the candidate Gaia DR4 record for each Hipparcos star, and the evidence on how far each kind of match can be trusted.

The candidate DR4 record for a Hipparcos star is found like this:

1. **Hipparcos to Gaia DR3.** DR4 has no cross-match to any outside catalogue, so the link starts in DR3. Two places name a DR3 record for a Hipparcos star: SIMBAD's identifier table (one SIMBAD object that carries both `HIP n` and `Gaia DR3 m`) and the archive's `gaiadr3.hipparcos2_best_neighbour`. Try SIMBAD's record first and the archive's second.
2. **DR3 to DR4, through `gaiadr4.dr3_neighbourhood`.** Of the DR3 record's DR4 neighbours, take the one with `probable_match` true. If none has it, take the neighbour within the probable-match brightness band (G changed by −0.25 to +0.35) that keeps the same record id or has no parallax or proper motion in DR4. This second step catches the binary stars that a known DR4 bug leaves unflagged. If that also fails, take the nearest neighbour within 60 milliarcseconds, which is ESA's own looser variant.
3. **Accept only the same star.** The DR4 record must have a parallax that agrees with Hipparcos within five standard errors. That parallax comes from `gaia_source`, or for the binaries hit by the bug, from `nss_acceleration_astro` or `nss_two_body_orbit`. If no record passes, there is no DR4 candidate.
4. **Several DR4 records.** If more than one passes, take the one whose parallax agrees, then the nearest. If a DR3 record has split into two DR4 records and neither is flagged, there is no DR4 candidate.
5. **The 48 brightest stars.** Their DR4 values are in `gaiadr4.bright_source_astrometry`, which links to no other catalogue. Its 49 rows were matched to Hipparcos once, by position and by hand. All 49 fall within 2.3 arcseconds of a Hipparcos star brighter than magnitude 3.

Two rules the route depends on:

- **Never resolve a name by searching the sky near it.** The nearest Gaia DR3 record to Sirius is Sirius B, to Polaris it is Polaris B, and to Rigel it is Rigel B. A companion has the same parallax as its star, so only the brightness tells them apart.
- **A name may reach more than one star.** "Alpha Centauri" is three objects in these lists, and "61 Cygni" is two.

### What the names reach

The 600 stars with an IAU name and a Hipparcos number (measured):

| Reaches | Stars |
| --- | --- |
| A DR4 record in `gaia_source` whose parallax agrees with Hipparcos | 511 |
| A row in the DR4 bright-star table with a parallax | 18 |
| A row in the DR4 bright-star table with a position only | 28 |
| Hipparcos only | 43 |

Of the 511, 499 come through a single probable match. 10 come through the bug fallback and take their parallax from `nss_acceleration_astro`. 2 come through the other fallbacks. None of the 600 has more than one probable DR4 match. 20 of the 511 have a different record id in DR4 than in DR3. So Hipparcos gives the only parallax for 71 of the 600 named stars, and every one of the 600 has at least a Hipparcos record. Among the 48 named stars brighter than magnitude 2, 2 have a DR4 record in `gaia_source`, 14 have a bright-table parallax, 23 have a bright-table position only, and 9 have Hipparcos only.

The 74 IAU names without a Hipparcos number are mostly faint hosts of exoplanets. SIMBAD gives a Gaia DR3 id for 57 of them, and all 57 reach exactly one DR4 record; the name file keys these 57 by DR3 id instead of Hipparcos number. The other 17 reach no Gaia record: neutron stars (Lich, Geminga, Calvera), young stars and nebulae in dust, Siwarha, the Pistol Star, Mazaalai, four names with accents that the SIMBAD mirror does not hold, and Heka and Mesarthim, which the IAU table gives no Hipparcos number but SIMBAD files on a system with one (HIP 26207, HIP 8832).

DR4 does better than DR3. With the same test, DR3 gave 460 of the 600 IAU-named stars and 2,966 of the 3,264 stars in Table 4; DR4 gives 511 and 3,093. Of the 62 IAU-named stars whose DR3 record had no usable parallax, 51 have one in DR4.

### When someone types a DR3 id

Most published sources still quote Gaia DR3 ids. The data side should keep, for each atlas object, the DR3 id that the step above ties to it. The search box then finds `Gaia DR3 n` in that column. Without it, 3 percent of typed DR3 ids would miss their star, because ESA states that 3.02 percent of DR3 records with a probable match carry a different id in DR4. Barnard's Star is one: DR3 4472832130942575872 is DR4 4472832822427129472. A bare 19-digit number is looked up as a DR4 id and as a DR3 id. In this research no changed DR3 id came back as the id of another DR4 object (0 of 106, measured), but ESA does not promise that. A DR3 id with no DR4 counterpart has no object in the atlas, and the box should say so instead of guessing a nearby record.

### The terms

| List | Terms | What that asks of mw3d |
| --- | --- | --- |
| IAU names | Names are "free to use and not subject to copyright" and "belong to the public domain". The etymology texts and images are CC BY. | Name the IAU Working Group on Star Names as the provenance of the name. Do not copy etymology text without credit. |
| Hipparcos identification tables | CC BY-NC 3.0 IGO. | "Credit: ESA"; cite ESA 1997, SP-1200. Non-commercial. |
| `gaiadr3.hipparcos2_best_neighbour`, `gaiadr4.dr3_neighbourhood`, `gaiadr4.bright_source_astrometry` | Gaia data: CC BY-NC 3.0 IGO. | Credit "ESA/Gaia/DPAC". Non-commercial. |
| SIMBAD identifiers | Open Database License (ODbL). | Credit CDS/SIMBAD and cite Wenger et al. 2000. A cross-identification table derived from it, if ever published, is published under ODbL. |

All four allow a prototype on localhost. Non-commercial and share-alike terms start to matter only at a public address, which the map puts out of scope.

## Findings

### The IAU list

The IAU's own site points to the working group's table as the catalogue. Its news item "IAU Selects New Star Names to Reflect Global Astronomical Culture" says the IAU "has adopted 59 new names into the IAU Catalog of Star Names" and links to <https://exopla.net/star-names/modern-iau-star-names/> (<https://iau.org/IAU/News/Ann2026/New-Star-Names-2026.aspx>).

That page has one HTML table headed "IAU-Catalog of Star Names (always up to date)". Measured from the page, fetched twice on 2026-12-17 with identical content:

- 675 names. The newest adoption date is 2026-11-30, and 145 names were adopted in 2026.
- Columns: proper names, NEC+, Designation, HIP, Bayer ID, Simbad spelling, Constellation, Origin, Language, Reference, Date of Adoption, image, image_source, RA, DEC, mag, band.
- 601 rows have a Hipparcos number, for 600 distinct stars. Izar and Pulcherrima, the two components of Epsilon Bootis, share HIP 72105.
- 511 rows have a Bayer or Flamsteed designation.
- No download is offered. The table is in the page's HTML and a plain HTML parser reads it.

Older copies are out of date. The text file at <https://www.pas.rochester.edu/~emamajek/WGSN/IAU-CSN.txt> says "Last updated 2022-04-04" and has 451 rows (measured). The address it cites for the official copy, `https://www.iau.org/public/themes/naming_stars/`, returns 404.

Terms, from the table's page: "IAU-star names are free to use and not subject to copyright or intellectual property licensing; they are scientific standards (like the unit of measure "meter" or "light-year"), belong to the public domain and are not owned by anybody (neither the IAU nor WGSN)." Etymology texts and images fall under "CC BY normally, with a few exceptions that are CC0".

Rules that shape matching, from <https://exopla.net/star-names/wgsn-guidelines/>: "In known multiple star system the name is applied to the primary star and components would usually append "A" or "B""; "there will be exactly one name per star in the IAU-CSN"; "Names are limited to a maximum length of 16 characters"; "Names as proposed must not contain any diacritical marks". The table does not keep to the last two rules. 23 names contain non-ASCII letters (Mönch, Axólotl, Dìwö), and three are longer than 16 characters, the longest at 18 (measured).

### Bayer and Flamsteed designations

**Hipparcos identification tables.** The Hipparcos Catalogue (ESA 1997) was published with cross-identification tables. Volume 1, section 2.10.2 describes them. Table 2 "allows the HIP number corresponding to a given HD number to be located", Table 3 does the same for HR numbers, and Table 4 "gives the HIP number for stars known under a Bayer and/or Flamsteed name". Table 5 gives variable-star names and Table 6 common names (<https://vizier.cfa.harvard.edu/ftp/cats/I/239/version_cd/docs/vol1/sect2_10.pdf>). The files are plain text, `name | HIP`, in the catalogue's CD-ROM tree (<https://vizier.cfa.harvard.edu/ftp/cats/I/239/version_cd/tables/>). Measured from those files:

| Table | File | Rows | Distinct Hipparcos stars |
| --- | --- | --- | --- |
| 2, HD numbers | `ident2.doc` | 99,133 | 98,880 |
| 3, HR numbers | `ident3.doc` | 9,077 | 9,001 |
| 4, Bayer and Flamsteed | `ident4.doc` | 4,440 | 3,264 |
| 5, variable-star names | `ident5.doc` | 6,390 | 6,390 |
| 6, common names | `ident6.doc` | 96 | 95 |

Table 4 writes designations as `alf_CMa`, `9_CMa`, `gam01_And`, `61_Cyg_A` and `alf_Cen_C`, over all 88 constellation abbreviations. 71 rows carry a component letter, and 1,149 stars have more than one designation.

Checked against the IAU list: 506 IAU rows have both a Hipparcos number and a Bayer or Flamsteed designation. For 472 of them, the same designation in Table 4 gives the same Hipparcos number, and for none does it give a different one. 19 are spelled differently in Table 4: where the IAU table says "α Cen" three times, Table 4 has `alf01_Cen`, `alf02_Cen` and `alf_Cen_C`. 15 are in a form a parser cannot read, because the IAU column mixes forms such as "ν2 Draconis" and "109 Virginis", variable-star names, and look-alike letters (ϵ, ϕ and the micro sign µ in place of ε, φ, μ).

Table 6 dates from 1997. 75 of its 96 names are in the IAU list with the same spelling and Hipparcos number; two of the other 21 are not stars (Cyg X-1, 3C 273).

Terms: "The Hipparcos and Tycho Catalogues are distributed under the CC BY-NC 3.0 IGO licence and the Terms and Conditions for the use of these data require users to acknowledge ESA using "Credit: ESA"". The reference is ESA, 1997, The Hipparcos and Tycho Catalogues, ESA SP-1200 (<https://www.cosmos.esa.int/web/hipparcos/catalogues>). The catalogue's ReadMe has the line "License: CC-BY-NC-3.0 IGO" (<https://vizier.cfa.harvard.edu/ftp/cats/I/239/ReadMe>).

**Bright Star Catalogue (VizieR V/50): not used.** It has HD and HR numbers but no Hipparcos column (<https://vizier.cfa.harvard.edu/ftp/cats/V/50/ReadMe>). Joined to Hipparcos through the HD number, 3,083 of its designated stars reach a Hipparcos star (measured), fewer than Table 4 gives directly. Its terms are unclear. NASA's HEASARC, which distributes it, says it "does not own the copyright and, therefore, does not control the licensing for commercial usage, nor can we clarify its terms of use beyond its usage in scientific research" (<https://heasarc.gsfc.nasa.gov/W3Browse/star-catalog/bsc5p.html>).

**Compilations: not needed.** HYG and AT-HYG are second-hand merges of the lists above under CC BY-SA 4.0 (<https://codeberg.org/astronexus/hyg>, <https://codeberg.org/astronexus/athyg>).

### Catalogue numbers

- **HIP.** The Hipparcos main catalogue has 118,218 rows (stated, <https://vizier.cfa.harvard.edu/ftp/cats/I/239/ReadMe>).
- **HD.** 98,880 Hipparcos rows carry an HD number (measured). Fainter HD stars reach Gaia only through SIMBAD.
- **HR.** 9,077 HR numbers are in Table 3.
- **Gaia ids.** A Gaia id belongs to one release. The DR4 documentation warns: "the integer source identifier source_id is not guaranteed to be unique across Data Releases; moreover it is not guaranteed that the same astronomical source will always have the same source_id in different Data Releases" (<https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_bright_stars/ssec_dm_bright_source_astrometry.html>). The search box should read the prefix (`Gaia DR3`, `Gaia DR4`) when someone types one.

### SIMBAD as a list of names

SIMBAD's `ident` table holds every identifier of every object it knows, one row each (<https://simbad.idia.ac.za/simbad/sim-tap/>). It is not a substitute for the IAU list. It files IAU names under two prefixes, `NAME` and `NAME-IAU`. On the mirror, 533 of the 675 names are present, and 123 of the 142 missing were adopted in 2026 (measured). It also holds 5,458 Gliese identifiers (`GJ 699`) on 4,600 objects (measured), which makes it the place to get Gliese numbers later.

Terms, from the SIMBAD home page: "Use of SIMBAD service is free without any registration under ODbL licence. We request that users cite the original paper reference". The requested acknowledgement is "This research has made use of the SIMBAD database, operated at CDS, Strasbourg, France", citing Wenger et al., 2000, A&AS 143, 9 (<https://simbad.idia.ac.za/simbad/>). ODbL lets anyone copy, use and adapt the data, provided they credit it, publish any adapted version under ODbL, and keep it open (<https://opendatacommons.org/licenses/odbl/summary/>).

### From a Hipparcos number to a Gaia DR3 record

**The archive's table.** `gaiadr3.hipparcos2_best_neighbour` "lists each matched external catalogue object with its best neighbour in Gaia". The match "is positional and exploits the full 5 parameter covariance matrix of the Gaia astrometric solution when available" and "is a trade-off between multiple requirements, in particular between completeness and correctness" (<https://gea.esac.esa.int/archive/documentation/GDR3/Gaia_archive/chap_datamodel/sec_dm_cross-matches/ssec_dm_hipparcos2_best_neighbour.html>). It matches against the 2007 reduction of Hipparcos, which keeps the same numbers; "Hipparcos-2 contains 117 955 sources" (<https://gea.esac.esa.int/archive/documentation/GDR3/Catalogue_consolidation/chap_crossmatch/sec_crossmatch_externalCat/ssec_crossmatch_hipparcos.html>). It has 99,525 rows, one per Hipparcos number (measured).

**SIMBAD's identifiers.** 114,113 Hipparcos numbers share a SIMBAD object with a `Gaia DR3` identifier (measured on the mirror).

**The two compared** over the 118,218 Hipparcos stars (measured):

| | Stars |
| --- | --- |
| Both name a Gaia DR3 record, the same one | 96,290 |
| Both name one, different ones | 135 |
| Only SIMBAD names one | 17,688 |
| Only the archive table names one | 3,100 |
| Neither | 1,005 |

In the 135 disagreements, SIMBAD's record is within 1 magnitude of the Hipparcos magnitude in 120 cases and the archive's in 14. In a random 800 of the stars that only SIMBAD matches, 785 are within 1 magnitude, and 753 have a Gaia parallax within five standard errors of the Hipparcos one. So SIMBAD's extra matches are real, and it is the more reliable of the two, but it is not enough alone. Two examples: the archive table gives Alpha Centauri B a record of magnitude 20.9, and it misses Alcor, which Gaia DR3 holds. SIMBAD hangs `HIP 65378` (Mizar) on the system, which has no Gaia id, and puts the Gaia id on `HIP 65378A`.

### From Gaia DR3 to Gaia DR4

The DR4 documentation says: "Differently form earlier Gaia releases, Gaia DR4 does not contain cross-matches with external catalogues. However, Gaia DR3 best neighbour cross-match tables can still be used relying on dr3_neighbourhood, which is itself a cross-match between Gaia DR4 and Gaia DR3" (<https://gea.esac.esa.int/archive/documentation/GDR4/Catalogue_consolidation/chap_crossmatch/>).

`gaiadr4.dr3_neighbourhood` lists, for each DR4 record, the DR3 records within 2 arcseconds, after moving the DR4 position back to 2016.0 with its proper motion. Its flag `probable_match` is true when the two are within 60 milliarcseconds and "−0.25 ≤ G DR4 − G DR3 ≤ 0.35". ESA calls the thresholds "arbitrary and conservative, but they should not be trusted blindly", and notes that "non-linear movements beyond proper motion such as acceleration, jerk, orbital motion ... are not considered" (<https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_cross_match/ssec_dm_dr3_neighbourhood.html>, <https://gea.esac.esa.int/archive/documentation/GDR4/Catalogue_consolidation/chap_cu9dr3xm/sec_cu9dr3xm_table_generation/>). Over the whole catalogue, ESA states that 98.76 percent of DR3 records have a probable match, 3.02 percent of them under a different id, and 33,639 DR3 records have two probable matches (<https://gea.esac.esa.int/archive/documentation/GDR4/Catalogue_consolidation/chap_cu9dr3xm/sec_cu9dr3xm_quick_inspection/>).

**A known bug reaches this table.** About 3.5 million binary stars appear in DR4's `gaia_source` "with no parallax nor proper motion"; the values are in `nss_acceleration_astro` and `nss_two_body_orbit`. ESA adds: "This error also had a colateral effect in the construction of table 'dr3_neighbourhood' ... In the case where the missing proper motion was high, the epoch propagation could not be done properly, leading to apparently unmatched sources. We estimate that this affects less than 20 sources." (<https://www.cosmos.esa.int/web/gaia/dr4-known-issues>). The effect is larger than that for named stars. 10 of the 600 IAU-named stars have a DR4 record with the same id and the same G as their DR3 record, 67 to 517 milliarcseconds away, not flagged as a probable match (measured). Koeia, Ulfskeptr, Lusitânia and Danfeng are among them. Each has a parallax in `nss_acceleration_astro` that agrees with Hipparcos. Step 2's fallback in the route recovers them.

**What the fallback does not recover** among the 600 IAU-named stars (measured):

- 8 DR3 records have no DR4 counterpart. 5 of them have no DR4 neighbour at all (Castor, Ashlesha, Acrab, Ascella and Alnair), and Castor and Alnair are in the bright-star table instead. Diadem has split into two DR4 records, 88 and 174 milliarcseconds away, and neither is flagged. In the other two cases, Marfik and Enduri Senggu, the DR4 neighbour has a new id and sits outside the 60-milliarcsecond limit.
- Lembu and Aljanah reach a DR4 record whose parallax disagrees with Hipparcos (24.05 against 17.27, and 37.00 against 45.26 milliarcseconds). Paikauhale reaches one with no parallax. Toliman reaches only the false magnitude-20.9 record.

### The DR4 bright-star table

ESA describes `gaiadr4.bright_source_astrometry` as holding "the astrometric parameters obtained for 48 of the 50 brightest stellar sources in the sky", "of much lower precision than usually delivered by Gaia". "For two of the selected 50 stars, α Cen A and α Cen B, it was not possible to derive AGIS solutions". It also says: "the table has 49 lines for 48 stars ... all the observations intended to be on α Cru B in fact recorded its companion α Cru A" (<https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_bright_stars/ssec_dm_bright_source_astrometry.html>). Its record ids are a separate numbering, and none of the 49 appears in `gaia_source` (measured). Its column `matched_source_id` points into `all_source_astrometry`; 20 rows have one, and 10 of those are also in `gaia_source` (measured), so for those stars DR4 has two records.

Measured: 21 of the 49 rows have a parallax. All 49 match a Hipparcos star within 2.3 arcseconds after moving Hipparcos to DR4's 2017.5. They cover 48 stars, 47 of them IAU-named, and both Acrux rows match HIP 60718. Every bright-table parallax agrees with Hipparcos within five standard errors; Canopus differs most (14.62 ± 1.56 against 10.43 ± 0.53).

### Pitfalls

- **A name for a system.** The IAU names one component: Rigil Kentaurus is Alpha Centauri A (HIP 71683), Toliman is B (HIP 71681), and Proxima Centauri is C (HIP 70890). The Bayer designation covers all three, and SIMBAD keeps a separate object for the system with no Hipparcos number and no Gaia id.
- **Different dates.** Hipparcos positions are for 1991.25, Gaia DR3's for 2016.0, and DR4's for 2017.5. Between 1991.25 and 2016.0, Alpha Centauri moved 92 arcseconds and Barnard's Star 256. Any match by position has to move the star first.
- **Names with no record.** Siwarha has no catalogue record, and some IAU names are pulsars (Lich, Geminga). The atlas cannot draw them.

### Test: twelve famous names

Each name was looked up in the IAU table for its Hipparcos number and taken through the route above, with anonymous queries on 2026-12-17. "DR3 record" is what SIMBAD and the archive table give. "DR4 main" is the record from `gaia_source` reached through `dr3_neighbourhood`. "Bright table" is the row matched by position.

| Name | HIP | DR3 record | DR4 main | Bright table | Parallax that agrees with Hipparcos |
| --- | --- | --- | --- | --- | --- |
| Sirius | 32349 | none | none | 2947050483698634624, no parallax | Hipparcos only |
| Canopus | 30438 | none | none | 5500822438579043584, 14.62 ± 1.56 | Bright table and Hipparcos |
| Rigil Kentaurus | 71683 | none | none | none | Hipparcos only |
| Toliman | 71681 | 5877748442128924544, false (G 20.9) | same id, false | none | Hipparcos only |
| Proxima Centauri | 70890 | 5853498713190525696 | same id, 768.02 ± 0.01 | none | DR4 main |
| Vega | 91262 | none | none | 2097893839636294656, 130.01 ± 0.67 | Bright table and Hipparcos |
| Betelgeuse | 27989 | none | none | 3322962514118973952, no parallax | Hipparcos only |
| Polaris | 11767 | none | none | none | Hipparcos only |
| Barnard's Star | 87937 | 4472832130942575872 | 4472832822427129472 (new id), 546.94 ± 0.02 | none | DR4 main |
| Mizar | 65378 | 1563590579347125632 (Mizar A) | same id, 40.06 ± 0.18 | none | DR4 main |
| Alcor | 65477 | 1565090003967879424, through SIMBAD only | same id, 40.59 ± 0.06 | none | DR4 main |
| Aldebaran | 21421 | none | none | 3313069967485704576, no parallax | Hipparcos only |

Parallaxes are in milliarcseconds. Every name reaches the right star. Four reach a DR4 record in `gaia_source`, two a bright-table parallax, and six have only a Hipparcos parallax. With the archive table alone, Toliman gets a false record, which the acceptance test rejects, and Alcor gets none. A search of Gaia DR3 within 20 arcseconds of the eight stars with no DR3 record found only Sirius B, Polaris B and faint background records.

### What people type, and what the box has to fold

There is no primary evidence here on what people type; this is judgement. Likely searches are a proper name (Sirius, North Star), a Bayer designation spelled out (Alpha Centauri, Tau Ceti), a Flamsteed one (61 Cygni), a catalogue id pasted from elsewhere (HD 209458, HIP 87937, a 19-digit Gaia id), a nearby star (Wolf 359, Gliese 581), a variable (RR Lyrae), and things that are not stars in the atlas (Sun, Andromeda, Pleiades).

What the lists show needs folding (measured from the lists):

- Case and accents. 23 IAU names have non-ASCII letters. The table's "Simbad spelling" column gives an ASCII form but leaves three unfolded (Arcalís, Rosalíadecastro, Dìwo), so fold by Unicode rule.
- Spaces, hyphens and apostrophes. 42 IAU names contain a space, 5 a hyphen and 1 an apostrophe (Barnard's Star).
- Greek letters in four spellings: the letter (α), the word (alpha), the three-letter form the Hipparcos tables and SIMBAD use (`alf bet gam ...`, where SIMBAD writes `tet` and Hipparcos `the` for theta), and the Bright Star Catalogue form (`Alp ... The`). Also the look-alike letters ϵ, ϕ and µ.
- Index numbers: θ1, `the01`, "Theta-1".
- Constellation as abbreviation (CMa), genitive (Canis Majoris), and the nominative people use by mistake (Canis Major).
- Component letters: Alpha Centauri A, 61 Cyg B.
- Catalogue prefixes with or without a space, and synonyms: HIP, HD, HR or BS, GJ or Gl or Gliese, Gaia DR3, Gaia DR4.

### Size of the file

Measured by building the files:

| Content | Entries | Raw | Gzipped |
| --- | --- | --- | --- |
| IAU names (with accent-free variants), Table 6 extras and Table 4, as JSON | 5,159 | 91 KB | 29 KB |
| The same plus variable-star names (Table 5) | 11,549 | 205 KB | 66 KB |
| HR number to Hipparcos number (Table 3), binary | 9,077 | 54 KB | 34 KB |
| HD number to Hipparcos number (Table 2), binary | 99,133 | 793 KB | 362 KB |

The first row is the file the prototype needs. The HD table is the only large one, and it can load when someone types "HD".

### The services on 2026-12-17

- **CDS is degraded.** Its home page, updated December 7, 2026, says: "access to SIMBAD, VizieR, Aladin image surveys, X-Match and other services hosted on our main site cds.unistra.fr is currently degraded" (<https://cds.unistra.fr/>). The SIMBAD queries here ran on the IDIA mirror (<https://simbad.idia.ac.za/simbad/sim-tap/>). The Hipparcos tables and ReadMe files came from the VizieR mirror at CfA Harvard.
- **The Gaia archive answers anonymous queries.** It refused queries at times. In the DR4 run, 9 queries came back with HTTP 503, and every one went through when retried 25 seconds later.

### The queries

Gaia archive, anonymous (<https://gea.esac.esa.int/tap-server/tap>), in batches of 500 ids:

```sql
SELECT source_id, dr3_source_id, angular_distance, magnitude_difference, probable_match
FROM gaiadr4.dr3_neighbourhood WHERE dr3_source_id IN (...);            -- 3,246 DR3 ids
SELECT source_id, phot_g_mean_mag, parallax, parallax_error, astrometry_origin, ruwe
FROM gaiadr4.gaia_source WHERE source_id IN (...);                       -- 3,442 DR4 ids
SELECT source_id, solution_type, parallax, parallax_error
FROM gaiadr4.nss_acceleration_astro WHERE source_id IN (...);            -- and nss_two_body_orbit
SELECT * FROM gaiadr4.bright_source_astrometry;                          -- 49 rows
SELECT b.original_ext_source_id AS hip, b.source_id, g.phot_g_mean_mag, g.parallax
FROM gaiadr3.hipparcos2_best_neighbour AS b
JOIN gaiadr3.gaia_source AS g ON g.source_id = b.source_id;              -- 99,525
SELECT hip, hd, vmag, hpmag, ra, de, plx, e_plx, pmra, pmde FROM public.hipparcos;  -- 118,218
```

SIMBAD, anonymous, on the IDIA mirror:

```sql
SELECT h.id AS hip, g.id AS gaia
FROM ident AS h JOIN ident AS g ON g.oidref = h.oidref
WHERE h.id LIKE 'HIP %' AND g.id LIKE 'Gaia DR3 %';                      -- 114,280 rows
```

## Unverified

- **Whether a Hipparcos star with no Gaia record is truly absent from Gaia.** For DR3 this was shown by direct search only for the eight test stars. For DR4, the brightest records (G < 7, 20,872 of them) were checked around the named stars, but fainter close pairs were not.
- **The acceptance thresholds** (five standard errors, 1.5 magnitudes, the DR4 fallbacks). They were tried on the named stars and on samples, not tuned against a known-good set.
- **How current the SIMBAD mirror is.** Its statistics are dated 2026-04-02. The IAU names it lacks may be in the main SIMBAD, which could not be reached.
- **What people type.** This is judgement, not measurement.
- **A list of the 88 constellations with their genitives**, needed to read "Canis Majoris". The IAU's constellation page could not be reached. The 88 abbreviations are all in Hipparcos Table 4.
- **That the IAU page keeps its present shape.** It is a web page with a table, not a published file, so a copy with its fetch date should be kept.

## Surfaced

For the map. None of these is settled here.

1. **For #5: most famous names have no Gaia parallax.** 71 of the 600 IAU-named stars have only a Hipparcos parallax, including Sirius, Rigil Kentaurus, Polaris and Betelgeuse. Another 18 have a parallax only in the DR4 bright-star table. If the bright end takes Hipparcos only for stars Gaia lacks, the rule has to count a bright-table row without a parallax, or a `gaia_source` record without one, as "Gaia lacks it". Otherwise those stars have no measured placement, are not drawn, and the search finds a name with nothing to jump to.
2. **For #5 and #8: a bright star can have two DR4 records.** 10 bright-table rows point to a record that is also in `gaia_source`, such as Eltanin and Alioth. Drawing both would draw the star twice.
3. **For #8: the fetch should keep each object's DR3 id.** The search needs it for typed DR3 ids, and the route needs it to reach Hipparcos. It comes from the same `dr3_neighbourhood` join with the fallback above, not from `probable_match` alone.
4. **For #10: a name can match several stars, or none in the atlas.** "Alpha Centauri" is three objects and "61 Cygni" two. Some names have no object: the Sun, which is a marker; Siwarha; pulsars; and anything outside the stars loaded. The requirement says the box "jumps to a star and opens its card" and does not say what happens in these cases. That is the owner's call.
5. **For #10: a name has provenance too.** The card can say which list gave the name and under which id, and which link tied it to the object (SIMBAD or the archive table, then `dr3_neighbourhood`). The name file should carry that for each entry.
6. **Searching by Gaia id needs the ids within reach of the browser.** For up to 20 million objects that is 160 MB of DR4 ids, plus DR3 ids where they differ, if shipped whole. This bears on the open item "How the stars reach the browser".
7. **SIMBAD is half of the route and is degraded.** The build should fetch the identifier pairs once, keep the file outside git with its date and mirror, and never call SIMBAD while the atlas runs.
