# Star names: which lists, and how a name reaches a star

Research for ticket #6, done 2026-12-17. A count marked *measured* was counted that day from the file or the anonymous query named beside it. A count marked *stated* is quoted from the page cited. The queries are listed at the end.

## Answer

### The lists to load

Three lists, all keyed by Hipparcos number, built into one file. Together they are 5,159 entries: 91 KB as JSON, 29 KB gzipped (measured).

1. **Proper names: the IAU Catalog of Star Names**, the live table kept by the IAU Working Group on Star Names. It holds 675 names today, 601 of them with a Hipparcos number (measured). Reason: it is the one authoritative list, its names are public domain, and it already gives the Hipparcos number.
2. **Bayer and Flamsteed designations: Table 4 of the Hipparcos Catalogue's own identification tables.** 4,440 designations for 3,264 stars, each already tied to a Hipparcos number (measured). Reason: it ships with Hipparcos, the catalogue planned for the brightest stars, it needs no join through a third numbering, and it agrees with the IAU list on every star the two can be compared on (472 of 472). It replaces the Bright Star Catalogue, which has no Hipparcos numbers and whose terms of use NASA's archive says it cannot clarify.
3. **A handful of informal names: Table 6 of the same Hipparcos tables**, for the entries the IAU list lacks (Kapteyn's star, Luyten's star, Groombridge 1830, Kruger 60, Van Maanen 2, and old spellings such as Agena and Rigil Kent). 21 entries.

Catalogue numbers are not a list to ship. `HIP 87937`, `HD 48915`, `HR 2491` and `Gaia DR3 4472832130942575872` are recognised by their shape and looked up among record ids the atlas already holds. HD and HR numbers reach a Hipparcos number through Hipparcos Tables 2 and 3 (99,133 HD numbers, 9,077 HR numbers, measured).

Left out of the first file, with where they would come from: variable-star names such as RR Lyrae (Hipparcos Table 5, 6,390 names, 37 KB more gzipped), and Gliese numbers, exoplanet-host designations and the remaining informal names (SIMBAD's identifier table).

### The matching route

A name resolves in two steps: **name to Hipparcos number**, which the list itself gives, then **Hipparcos number to atlas object**, which is one table built once on the data side.

That table says, for each Hipparcos star, which object stands for it. A Gaia DR3 record is a candidate if either of two places names it: SIMBAD's identifier table (one SIMBAD object carrying both `HIP n` and `Gaia DR3 m`) or the Gaia archive's `gaiadr3.hipparcos2_best_neighbour`. Take SIMBAD's candidate first and the archive's second, and accept a candidate only when it is plainly the same star: its Gaia parallax agrees with the Hipparcos parallax, or, where Gaia has no parallax, its G magnitude is within 1.5 of the Hipparcos magnitude. If no candidate passes, or the one that passes has no Gaia parallax, the name resolves to the Hipparcos record.

Reason for using both: neither is complete or clean alone. SIMBAD ties 114,113 of the 118,218 Hipparcos stars to a Gaia DR3 id; the archive table ties 99,525. Where they name different records (135 stars), SIMBAD's has the right brightness in 120 cases and the archive's in 14. The archive table gives Alpha Centauri B a record of magnitude 20.9, and misses Alcor, which Gaia DR3 does hold. SIMBAD in turn hangs some names on a whole system that has no Gaia id (Mizar).

Two rules the route depends on:

- **Never resolve a name by sky position.** The nearest Gaia DR3 record to Sirius is Sirius B; to Polaris, Polaris B; to Rigel, Rigel B.
- **A name may reach more than one star.** "Alpha Centauri" is three objects in these lists; "61 Cygni" is two.

What the route yields for the 600 stars with an IAU name and a Hipparcos number (measured): 460 have a Gaia DR3 record whose parallax agrees with Hipparcos; 62 have a Gaia DR3 record with no parallax or one that disagrees; 77 have no Gaia DR3 id at all; 1 has only a false match. So 140 of the 600, including all 48 that are brighter than magnitude 2, land on the Hipparcos record. The 74 IAU names without a Hipparcos number are mostly faint hosts of exoplanets; SIMBAD gives a Gaia DR3 id for 60 of them.

### The terms

| List | Terms | What that asks of mw3d |
| --- | --- | --- |
| IAU names | Names are "free to use and not subject to copyright", "belong to the public domain". The etymology texts and images are CC BY. | Name the IAU Working Group on Star Names as the provenance of the name. Do not copy etymology text without credit. |
| Hipparcos identification tables | CC BY-NC 3.0 IGO. | "Credit: ESA"; cite ESA 1997, SP-1200. Non-commercial. |
| `gaiadr3.hipparcos2_best_neighbour` | Gaia data: CC BY-NC 3.0 IGO. | Credit "ESA/Gaia/DPAC". Non-commercial. |
| SIMBAD identifiers | Open Database License (ODbL). | Credit CDS/SIMBAD and cite Wenger et al. 2000. A cross-identification table derived from it, if ever published, is published under ODbL. |

All four allow a prototype on localhost. Non-commercial and share-alike start to matter only at a public address, which the map puts out of scope.

## Findings

### The IAU list

The IAU's own site points to the working group's table as the catalogue: its news item of 12 February 2026, "IAU Selects New Star Names to Reflect Global Astronomical Culture", says the IAU "has adopted 59 new names into the IAU Catalog of Star Names" and links to <https://exopla.net/star-names/modern-iau-star-names/> (<https://iau.org/IAU/News/Ann2026/New-Star-Names-2026.aspx>).

That page carries one HTML table headed "IAU-Catalog of Star Names (always up to date)". Measured from the page:

- 675 names. The newest adoption date is 2026-11-30, and 145 names were adopted in 2026.
- Columns: proper names, NEC+, Designation, HIP, Bayer ID, Simbad spelling, Constellation, Origin, Language, Reference, Date of Adoption, image, image_source, RA, DEC, mag, band.
- 601 rows have a Hipparcos number, for 600 distinct stars: Izar and Pulcherrima, the two components of Epsilon Bootis, share HIP 72105.
- 511 rows have a Bayer or Flamsteed designation.
- 74 rows have no Hipparcos number: hosts of exoplanets known by survey names (WASP-121, HAT-P-26), pulsars, young stars in dust, and companions such as Siwarha, the companion of Betelgeuse, which has no designation.
- No download is offered. The table is in the page's HTML and parses with a plain HTML parser.

Older copies are stale and should not be used. The text file at <https://www.pas.rochester.edu/~emamajek/WGSN/IAU-CSN.txt> says "Last updated 2022-04-04" and has 451 rows (measured). The address it cites for the official copy, `https://www.iau.org/public/themes/naming_stars/`, returns 404.

Terms, from the table's page: "IAU-star names are free to use and not subject to copyright or intellectual property licensing; they are scientific standards (like the unit of measure 'meter' or 'light-year'), belong to the public domain and are not owned by anybody (neither the IAU nor WGSN)." Texts and images of the etymology "would have to respect a Creative Commons license (CC BY normally, with a few exceptions that are CC0)".

Rules that shape matching, from <https://exopla.net/star-names/wgsn-guidelines/>: "In known multiple star system the name is applied to the primary star and components would usually append 'A' or 'B'"; "there will be exactly one name per star in the IAU-CSN"; "Names as proposed must not contain any diacritical marks"; "Names are limited to a maximum length of 16 characters". The table does not hold to the last two: 23 names contain non-ASCII letters (Mönch, Axólotl, Dìwö) and the longest is 18 characters (measured).

### Bayer and Flamsteed designations

**Hipparcos identification tables.** The Hipparcos Catalogue (ESA 1997) was published with six cross-identification tables. Volume 1, section 2.10.2 describes them: Table 2 "allows the HIP number corresponding to a given HD number to be located", Table 3 the same for HR numbers, Table 4 "gives the HIP number for stars known under a Bayer and/or Flamsteed name", Table 5 gives variable-star names, Table 6 common names (<https://vizier.cfa.harvard.edu/ftp/cats/I/239/version_cd/docs/vol1/sect2_10.pdf>). The files are plain text, `name | HIP`, in the catalogue's CD-ROM tree (<https://vizier.cfa.harvard.edu/ftp/cats/I/239/version_cd/tables/>). Measured from those files:

| Table | File | Rows | Distinct Hipparcos stars |
| --- | --- | --- | --- |
| 2, HD numbers | `ident2.doc` | 99,133 | 98,880 |
| 3, HR numbers | `ident3.doc` | 9,077 | 9,001 |
| 4, Bayer and Flamsteed | `ident4.doc` | 4,440 | 3,264 |
| 5, variable-star names | `ident5.doc` | 6,390 | 6,390 |
| 6, common names | `ident6.doc` | 96 | 95 |

Table 4 holds 1,552 Greek-letter designations, 357 Latin-letter ones and 2,531 Flamsteed numbers, over all 88 constellation abbreviations. It writes them as `alf_CMa`, `9_CMa`, `gam01_And`, `61_Cyg_A`, `alf_Cen_C`. 71 rows carry a component letter, 3 designations point at two Hipparcos stars, and 1,149 stars have more than one designation. Its stars run from magnitude -1.44 to 11.01, median 5.11.

Check against the IAU list: 506 IAU rows have both a Hipparcos number and a Bayer or Flamsteed designation. For 472 the same designation in Table 4 gives the same Hipparcos number, and for none a different one. 19 are spelled differently in Table 4 (it has `alf01_Cen`, `alf02_Cen` and `alf_Cen_C` where the IAU table says "α Cen" three times). 15 are not in a form a parser reads: the IAU column mixes "ν2 Draconis", "109 Virginis", variable-star names, and letter variants (ϵ, ϕ and the micro sign µ in place of ε, φ, μ).

Table 6 dates from 1997. 75 of its 96 names are in the IAU list with the same spelling and Hipparcos number. The other 21 are older spellings, informal names, and two that are not stars (Cyg X-1, 3C 273). ESA shows the same table at <https://www.cosmos.esa.int/web/hipparcos/common-star-names>.

Terms: "The Hipparcos and Tycho Catalogues are distributed under the CC BY-NC 3.0 IGO licence and the Terms and Conditions for the use of these data require users to acknowledge ESA using 'Credit: ESA'"; the reference is "ESA, 1997, The Hipparcos and Tycho Catalogues, ESA SP-1200" (<https://www.cosmos.esa.int/web/hipparcos/catalogues>). The catalogue's ReadMe at CDS carries the line "License: CC-BY-NC-3.0 IGO" (<https://vizier.cfa.harvard.edu/ftp/cats/I/239/ReadMe>).

**Bright Star Catalogue (VizieR V/50), not recommended for names.** Its ReadMe states 9,110 rows of which 9,096 are stars, with a `Name` field, "generally Bayer and/or Flamsteed name", and HD and HR numbers (<https://vizier.cfa.harvard.edu/ftp/cats/V/50/ReadMe>). It was published in 1991 and has no Hipparcos column. Measured from the file: 3,144 stars have a designation (1,564 with a Greek letter, 2,555 with a Flamsteed number), and 64 designation strings are used by more than one row. Joined to Hipparcos through the HD number, 3,083 of them reach a Hipparcos star. So it finds fewer stars than Table 4, by a longer route. Its terms are unclear: NASA's HEASARC, which distributes it, writes that it "does not own the copyright" and that "it is possible that Yale University Observatory and/or the authors listed in the References section still retain the copyright and intellectual property rights on this 5th edition" (<https://heasarc.gsfc.nasa.gov/W3Browse/star-catalog/bsc5p.html>).

**Other compilations, not needed.** The HD-DM-GC-HR-HIP-Bayer-Flamsteed Cross Index (VizieR IV/27A) has 3,690 rows, 3,569 with a Hipparcos number (measured), but takes that number from the Hipparcos Input Catalogue and states no licence (<https://vizier.cfa.harvard.edu/ftp/cats/IV/27A/ReadMe>). HYG (119,614 stars, stated) and AT-HYG ("over 2.5 million stars") are one person's merges of Hipparcos, the Bright Star Catalogue, Gliese, Tycho-2 and Gaia DR3 under CC BY-SA 4.0 (<https://codeberg.org/astronexus/hyg>, <https://codeberg.org/astronexus/athyg>). They are a second-hand copy of the lists above.

### Catalogue numbers

- **HIP.** The Hipparcos main catalogue has 118,218 rows (stated, <https://vizier.cfa.harvard.edu/ftp/cats/I/239/ReadMe>).
- **HD.** 98,880 Hipparcos rows carry an HD number, in field H71 of the main catalogue and in Table 2 (measured both ways). 59 HD numbers are shared by more than one Hipparcos row. The HD catalogue with its extensions runs to number 359,083 (the range the ReadMe gives for H71), so just over a quarter of all HD numbers reach a Hipparcos star. The rest are fainter stars that only SIMBAD ties to a Gaia DR3 id; it holds 366,331 HD identifiers (measured).
- **HR.** 9,077 HR numbers in Table 3.
- **Gaia DR3.** The record id itself. The archive documentation warns that it belongs to one release: "the integer source identifier source_id is not guaranteed to be unique across Data Releases; moreover it is not guaranteed that the same astronomical source will always have the same source_id in different Data Releases" (<https://gea.esac.esa.int/archive/documentation/GDR3/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html>). A typed `Gaia DR2 ...` or `Gaia DR4 ...` id must not be looked up as a DR3 id.

### Names only SIMBAD has

SIMBAD's `ident` table holds every identifier of every object it knows, one row each, with `oidref` pointing at the object (<https://simbad.idia.ac.za/simbad/sim-tap/>). Measured on the mirror, among objects that carry a Hipparcos number: 425 `NAME ...` identifiers on 372 objects, 5,183 Bayer or Flamsteed identifiers (`* alf CMa`) on 3,738 objects, 6,964 variable-star identifiers (`V* RR Lyr`) on 6,940 objects. It also holds 5,458 Gliese identifiers (`GJ 699`) on 4,600 objects.

SIMBAD is not a substitute for the IAU list. It files IAU names under two prefixes, `NAME` and `NAME-IAU`, and on the mirror 533 of the 675 are present; of the 142 missing, 123 were adopted in 2026. Where a name is present and the IAU list gives a Hipparcos number, SIMBAD's object carries the same number in 458 cases and none in 4, because the name sits on the system (Acrab, Alya, Marsic) or on a component (Bodu).

Terms, from the SIMBAD home page: "Use of SIMBAD service is free without any registration under ODbL licence. We request that users cite the original paper reference", and the acknowledgement "This research has made use of the SIMBAD database, operated at CDS, Strasbourg, France", citing Wenger et al., 2000, A&AS 143, 9 (<https://simbad.idia.ac.za/simbad/>). The CDS terms add that data "must be cited in any work or product that uses them ... at least: 'CDS/SIMBAD'" (<https://cds.unistra.fr/legals/>). ODbL lets anyone copy, use and adapt, provided they credit it, publish any adapted version under ODbL, and keep it open (<https://opendatacommons.org/licenses/odbl/summary/>).

### From a Hipparcos number to a Gaia DR3 record

**The archive's table.** `gaiadr3.hipparcos2_best_neighbour` "lists each matched external catalogue object with its best neighbour in Gaia"; the match "is positional and exploits the full 5 parameters covariance matrix of Gaia astrometric solution" and "is a trade-off between multiple requirements, in particular between completeness and correctness" (<https://gea.esac.esa.int/archive/documentation/GDR3/Gaia_archive/chap_datamodel/sec_dm_cross-matches/ssec_dm_hipparcos2_best_neighbour.html>). It was matched against the 2007 re-reduction of Hipparcos, which keeps the same numbers: "Hipparcos-2 contains 117 955 sources" (<https://gea.esac.esa.int/archive/documentation/GDR3/Catalogue_consolidation/chap_crossmatch/sec_crossmatch_externalCat/ssec_crossmatch_hipparcos.html>). Measured: 99,525 rows, one per Hipparcos number and one per Gaia id, which is 84% of the catalogue. Of the Gaia records it names, 1,521 have no parallax and 125 differ from the Hipparcos V magnitude by more than 3.

**SIMBAD's identifiers.** Measured on the mirror: 118,559 `HIP` identifiers; 114,113 Hipparcos numbers share an object with a `Gaia DR3` identifier, which is 97% of the catalogue. A further 166 identifiers have a component letter (`HIP 65378A`).

**The two compared** over the 118,218 Hipparcos stars (measured):

| | Stars |
| --- | --- |
| Both name a Gaia DR3 record, the same one | 96,290 |
| Both name one, different ones | 135 |
| Only SIMBAD names one | 17,688 |
| Only the archive table names one | 3,100 |
| Neither | 1,005 |

In the 135 disagreements, SIMBAD's record is within 1 magnitude of the Hipparcos magnitude in 120 and the archive's in 14. In a random 800 of the stars only SIMBAD matches, 785 are within 1 magnitude and 753 have a Gaia parallax within five standard errors of the Hipparcos one; 43 have no Gaia parallax. So SIMBAD's extra matches are real, and it is the more reliable of the two, but not sufficient alone.

**By brightness** (Hipparcos V magnitude; stars with a Gaia DR3 id from the archive table, from SIMBAD, from either):

| V | Hipparcos stars | Archive | SIMBAD | Either |
| --- | --- | --- | --- | --- |
| below 1.5 | 22 | 1 (false) | 0 | 1 (false) |
| 1.5 to 3 | 150 | 60 | 91 | 99 |
| 3 to 4 | 344 | 223 | 325 | 334 |
| 4 to 5 | 1,092 | 832 | 1,030 | 1,074 |
| 5 to 6 | 3,387 | 2,802 | 3,260 | 3,357 |
| 6 to 7 | 10,409 | 8,587 | 10,032 | 10,317 |

**For the named stars**, applying the acceptance rule from the Answer (measured):

| | IAU names with a Hipparcos number | Stars in Table 4 |
| --- | --- | --- |
| Stars | 600 | 3,264 |
| Gaia DR3 record, parallax agrees with Hipparcos | 460 | 2,966 |
| Gaia DR3 record, same brightness, no agreeing parallax | 62 (58 with no Gaia parallax) | 175 (164) |
| Only a false match | 1 | 5 |
| No Gaia DR3 id | 77 | 118 |

The 77 are the stars people type first: Sirius, Canopus, Arcturus, Rigil Kentaurus, Vega, Capella, Rigel, Procyon, Achernar, Betelgeuse, Hadar, Altair, Acrux, Aldebaran, Spica, Antares, Pollux, Fomalhaut, Deneb, Regulus, Polaris and 56 more. Of the 48 IAU-named stars brighter than magnitude 2, 43 have no Gaia DR3 id, 4 have a record without a parallax and 1 has the false match; of the 149 brighter than magnitude 3, 46 have a Gaia DR3 record with an agreeing parallax. The acceptance rule is the one tried here, not a tuned one.

### Pitfalls

- **A name for a system.** The IAU names one component: Rigil Kentaurus is Alpha Centauri A (HIP 71683), Toliman is B (HIP 71681), Proxima Centauri is C (HIP 70890). The Bayer designation covers all three. SIMBAD keeps a separate object for the system, `* alf Cen`, with no Hipparcos number and no Gaia id.
- **One Hipparcos number, two stars.** HIP 65378 is Mizar. Gaia DR3 holds Mizar A (1563590579347125632, G 2.28) and Mizar B (1563590510627624064, G 3.91) separately; the archive table picks A. SIMBAD puts `HIP 65378` on the system and `HIP 65378A` with the Gaia id on the component, so a plain lookup of HIP 65378 in SIMBAD finds no Gaia id.
- **A false match at the bright end.** The archive table gives HIP 71681, Alpha Centauri B, the record 5877748442128924544: magnitude 20.9, no parallax, 0.47 arcseconds away.
- **A missing match for a star Gaia holds.** Alcor (HIP 65477) is Gaia DR3 1565090003967879424, G 3.97, parallax 40.47 against 40.19 from Hipparcos. The archive table has no row for it; SIMBAD does.
- **A bright companion.** The only Gaia DR3 record near Sirius is Sirius B (2947050466531873024, G 8.52), near Polaris it is Polaris B (576402619921510144, G 8.63), near Rigel it is Rigel B (3206991473643150464, G 6.60). Each is a real star and none is the one named.
- **A record without a parallax.** Rasalhague, Sadr, Alioth, Alkaid, Mintaka and 53 other IAU-named stars have a Gaia DR3 record with no parallax. That record cannot give a measured placement; the Hipparcos record can.
- **Different dates.** Hipparcos sky positions are for 1991.25 and Gaia DR3's for 2016.0. Between them Alpha Centauri moved 92 arcseconds and Barnard's Star 256. Any match by position has to move the star first.
- **Names with no record.** Siwarha has no catalogue record. Some IAU names are pulsars (Lich, Geminga). The atlas cannot draw them.

### Test: twelve famous names

Each name was looked up in the IAU table for its Hipparcos number, then in the archive table and in SIMBAD for a Gaia DR3 id, then checked by listing every Gaia DR3 record within 20 arcseconds of where Hipparcos puts the star in 2016. Run 2026-12-17 with anonymous queries.

| Name | HIP | Archive table | SIMBAD | Within 20 arcseconds in Gaia DR3 | Resolves to |
| --- | --- | --- | --- | --- | --- |
| Sirius | 32349 | none | none | only Sirius B, 7.3 away | Hipparcos record; no Gaia DR3 record |
| Canopus | 30438 | none | none | nothing | Hipparcos record; no Gaia DR3 record |
| Rigil Kentaurus | 71683 | none | none | two faint records without parallax | Hipparcos record; no Gaia DR3 record |
| Toliman | 71681 | 5877748442128924544, G 20.9, no parallax | none | nothing | Hipparcos record; the archive match is false |
| Proxima Centauri | 70890 | 5853498713190525696 | same | that record, G 8.98, parallax 768.07 (Hipparcos 772.33) | Gaia DR3 5853498713190525696 |
| Vega | 91262 | none | none | nothing | Hipparcos record; no Gaia DR3 record |
| Betelgeuse | 27989 | none | none | nothing | Hipparcos record; no Gaia DR3 record |
| Polaris | 11767 | none | none | only Polaris B, 18.3 away | Hipparcos record; no Gaia DR3 record |
| Barnard's Star | 87937 | 4472832130942575872 | same | that record, G 8.19, parallax 546.98 (Hipparcos 549.01) | Gaia DR3 4472832130942575872 |
| Mizar | 65378 | 1563590579347125632 | none on the system; the id is on `HIP 65378A` | Mizar A, G 2.28, parallax 40.21 (Hipparcos 41.73), and Mizar B 14.5 away | Gaia DR3 1563590579347125632 (Mizar A) |
| Alcor | 65477 | none | 1565090003967879424 | that record, G 3.97, parallax 40.47 (Hipparcos 40.19) | Gaia DR3 1565090003967879424, through SIMBAD only |
| Aldebaran | 21421 | none | none | one background record, G 16.1 | Hipparcos record; no Gaia DR3 record |

Eight of the twelve have no Gaia DR3 record. The route gets all twelve right; either half of it alone gets one wrong (Toliman by the archive table, Alcor without SIMBAD).

### What people type, and what the box has to fold

There is no primary evidence here on what people type; this is judgement. Likely: a proper name (Sirius, Betelgeuse, North Star), a Bayer designation spelled out (Alpha Centauri, Tau Ceti), a Flamsteed one (61 Cygni, 51 Pegasi), a catalogue id pasted from elsewhere (HD 209458, HIP 87937, a 19-digit Gaia id), a nearby star (Wolf 359, Gliese 581), a variable (RR Lyrae), a host of exoplanets (TRAPPIST-1), and things that are not stars in the atlas (Sun, Andromeda, Pleiades).

What the lists show needs folding (measured from the lists):

- Case, and accents: 23 IAU names have non-ASCII letters. The table's "Simbad spelling" column gives an ASCII form but leaves three unfolded (Arcalís, Rosalíadecastro, Dìwo), so fold by Unicode rule.
- Spaces, hyphens, apostrophes: 42 IAU names contain a space, 5 a hyphen, 1 an apostrophe (Barnard's Star).
- Greek letters in four spellings: the letter (α), the word (alpha), the three-letter form the Hipparcos tables, the IAU text file and SIMBAD use (`alf bet gam del eps zet eta the iot kap lam mu. nu. ksi omi pi. rho sig tau ups phi chi psi ome`; SIMBAD writes `tet` for theta), and the form the Bright Star Catalogue uses (`Alp ... The ... Xi ... Ome`). Also the letter variants ϵ, ϕ and µ.
- Index numbers: θ1, `the01`, "Theta-1".
- Constellation as abbreviation (CMa), genitive (Canis Majoris), and the nominative people use by mistake (Canis Major).
- Component letters: Alpha Centauri A, 61 Cyg B.
- Catalogue prefixes with or without a space, and synonyms: HIP, HD, HR or BS, GJ or Gl or Gliese, Gaia DR3.

### Size of the file

Measured by building the files:

| Content | Entries | Raw | Gzipped |
| --- | --- | --- | --- |
| IAU names (with accent-free variants), the Table 6 extras and Table 4, as JSON | 5,159 | 91 KB | 29 KB |
| The same plus variable-star names (Table 5) | 11,549 | 205 KB | 66 KB |
| HR number to Hipparcos number (Table 3), binary | 9,077 | 54 KB | 34 KB |
| HD number to Hipparcos number (Table 2), binary | 99,133 | 793 KB | 362 KB |
| Hipparcos number to Gaia DR3 id, both routes merged, binary | 117,213 | 1.4 MB | 1.0 MB |

The first row is the file the prototype needs. The HD table is the only large one and can load when someone types "HD".

### The state of the services on 2026-12-17

- **CDS is degraded.** Its home page, last updated 2026-12-07, says: "CDS is experiencing a cybersecurity incident within its network of servers located in Strasbourg ... access to SIMBAD, VizieR, Aladin image surveys, X-Match and other services hosted on our main site cds.unistra.fr is currently degraded" (<https://cds.unistra.fr/>). `simbad.cds.unistra.fr` returned 404 for every query tried, and `cdsarc.cds.unistra.fr` for every catalogue file. The notice names mirrors; the SIMBAD queries here ran on the one at IDIA (<https://simbad.idia.ac.za/simbad/sim-tap/>), and the ReadMe files and Hipparcos tables came from the VizieR mirror at CfA Harvard. The Harvard SIMBAD mirror returned 503.
- **The Gaia archive is unaffected** and answers anonymous queries (<https://gea.esac.esa.int/tap-server/tap>). An asynchronous query stopped at 50,000 rows until `MAXREC` was set.
- **Gaia DR4 is in the archive.** See Surfaced.

### The queries

Gaia archive, anonymous:

```sql
SELECT COUNT(*) FROM gaiadr3.hipparcos2_best_neighbour;                  -- 99525
SELECT b.original_ext_source_id AS hip, b.source_id, g.phot_g_mean_mag, g.parallax
FROM gaiadr3.hipparcos2_best_neighbour AS b
JOIN gaiadr3.gaia_source AS g ON g.source_id = b.source_id;              -- async, MAXREC set
SELECT hip, hd, vmag, hpmag, ra, de, plx, e_plx, pmra, pmde FROM public.hipparcos;  -- 118218
```

SIMBAD, anonymous, on the IDIA mirror:

```sql
SELECT h.id AS hip, g.id AS gaia
FROM ident AS h JOIN ident AS g ON g.oidref = h.oidref
WHERE h.id LIKE 'HIP %' AND g.id LIKE 'Gaia DR3 %';                      -- 114280 rows
```

## Unverified

- **Whether a Hipparcos star with no Gaia DR3 id is truly absent from Gaia DR3.** Shown by direct search only for the eight test stars. For the other 69 IAU-named stars without an id it is the two routes' silence, not proof; a few are close pairs (Tegmine, Alrakis) that Gaia DR3 may hold unmatched.
- **How current the SIMBAD mirror is.** Its home page shows release "SIMBAD4 1.8 - 2026-04" and statistics dated 2026.04.02. The 142 IAU names it lacks may be in the main SIMBAD, which could not be reached.
- **The licence VizieR attaches to V/50 and IV/27A.** The page with VizieR's rules of usage (`https://cds.unistra.fr/vizier-org/licences_vizier.html`) returned 404 during the incident. Neither catalogue is in the recommendation.
- **What people type.** Judgement, not measured.
- **The acceptance thresholds** (five standard errors, 1.5 magnitudes). Tried on the named stars and on samples of 800, not tuned or tested against a known-good set.
- **A list of the 88 constellations with their genitives**, needed to read "Canis Majoris". The IAU's constellation page could not be reached. The 88 abbreviations are all present in Hipparcos Table 4.
- **A current list for Gliese numbers.** SIMBAD has them. The Third Catalogue of Nearby Stars (VizieR V/70A, 3,803 rows stated) predates Hipparcos; the Fifth was not on the mirror.
- **That the IAU page keeps its present shape.** It is a web page with a table, not a published file; a copy with its fetch date should be kept.

## Surfaced

For the map. None of these is settled here.

1. **Gaia DR4 is public in the archive, and it changes two premises.** The archive's schema list includes `gaiadr4`, `gaiadr4.gaia_source` answers anonymous queries, and an archive paper was posted on 2026-12-01 (<https://arxiv.org/abs/2612.02808>). `gaiadr4.bright_source_astrometry` is described as "the astrometric parameters obtained for 49 of the 51 brightest stellar sources in the sky"; it has 49 rows, 21 with a parallax, including rows at Sirius, Canopus, Vega, Betelgeuse and Aldebaran and none at Alpha Centauri A or B (measured). The map's Notes say Gaia cannot measure the brightest stars; in DR4 it partly can. For this ticket: there is no Hipparcos cross-match table under `gaiadr4` today, so on DR4 the route would run through DR3 and `gaiadr4.dr3_neighbourhood`, and SIMBAD's ids are DR3 ids. Belongs to #2 and #5.
2. **Most famous names land on Hipparcos, and 62 named stars sit in between.** They have a Gaia DR3 record but no usable Gaia parallax. If the second catalogue is taken only for stars Gaia lacks, those 62 have no measured placement, are not drawn, and the search finds a name with nothing to jump to. The rule that keeps search whole: a Hipparcos star is represented by its Gaia DR3 record only when that record passes the acceptance rule and has a parallax, and every star in the name file is in the atlas whatever cut is applied to the rest. Belongs to #3, #5 and #8.
3. **The table from Hipparcos number to atlas object is shared work.** Names need it, and so does keeping a star from being drawn twice, once from each catalogue. It should be built once, in the kept data side, with the route above. Belongs to #5 and #8.
4. **A name can match several stars, or none in the atlas.** "Alpha Centauri" is three objects, "61 Cygni" two. Some names are known but have no object: the Sun, which is a marker and not a catalogued object; Siwarha; pulsars; anything outside the stars loaded. The requirement says the box "jumps to a star and opens its card" and does not say what happens in these cases. The owner's call, on #10.
5. **A name has provenance too.** The card can say which list gave the name and under which id (IAU Catalog of Star Names; Hipparcos Table 4), and whether the object was reached through SIMBAD or the archive table. The name file should carry that per entry. For #10.
6. **Searching by Gaia DR3 id needs the ids within reach of the browser.** For up to 20 million objects that is 160 MB of ids if shipped whole. It bears on the open item "How the stars reach the browser".
7. **SIMBAD is half of the route and is degraded.** The build should fetch the identifier pairs once, keep the file outside git with its date and mirror, and never call SIMBAD at run time.
8. **Gaia's licence page reads CC BY-NC 3.0 IGO today** (<https://www.cosmos.esa.int/web/gaia-users/license>), and SIMBAD's ODbL is share-alike. Neither touches a localhost prototype. Both matter for a public address, which is out of scope. For #2.
