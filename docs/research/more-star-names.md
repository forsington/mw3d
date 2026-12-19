# More star names: which lists, and how they reach the atlas

Research for ticket #20, done 2026-12-19. It builds on ticket #6 (branch `research/star-names`, `docs/research/star-names.md`), which chose the IAU Catalog of Star Names and Hipparcos Tables 4 and 6. The card prototype (`prototype/card`, `prototype/look/cards.py`) loads those three lists, keyed by Hipparcos number, and searches them on the server.

A count marked *measured* was counted on 2026-12-19 against `data/stars/stars.parquet` (16,712,768 rows). "All rows" means every row of that file. "At the default" means the rows with `measured_placement` true, which the slider's default position shows (15,716,933 rows). A count marked *stated* is quoted from the page cited. The method is at the end.

## Answer

### What the prototype should ship

Key every name to an atlas row, not to a Hipparcos number. Then any link can feed it: Hipparcos number, Gaia DR3 id or Gaia DR4 id.

**Names, in one file on the card server** (measured without item 2: 21,789 entries on 15,693 stars, 892 KB as compact JSON, 159 KB gzipped):

1. **Today's three lists**, unchanged: the IAU names, Hipparcos Table 4 (Bayer and Flamsteed) and Table 6 (informal names).
2. **53 more IAU names.** 74 IAU names have no Hipparcos number. 53 of them reach an atlas star through the exoplanet archive's Gaia ids or through their HD number, all at the default (measured). Ticket #6 needed SIMBAD for this; SIMBAD is not needed.
3. **Variable-star names: Hipparcos Table 5.** 6,348 of 6,390 names reach a star, 6,118 at the default (measured). Same catalogue, licence and link as today's lists.
4. **Gliese and GJ numbers: the Fifth Catalogue of Nearby Stars (CNS5).** 4,045 of 5,909 entries reach a star, 3,986 at the default (measured). Each entry carries its own Gaia DR3 id.
5. **Exoplanet hosts: the NASA Exoplanet Archive.** 2,970 of 4,877 host names reach a star, 2,955 at the default (measured). The archive already gives a Gaia DR4 id for 4,365 hosts.
6. **Informal and traditional names: Stellarium's international star names.** 989 of 993 reach a star, 887 at the default. 511 of them are not in today's lists (measured), such as Plaskett's Star, Przybylski's Star, Van Maanen's Star, Wega and Benetnasch. The file's licence is AGPL 3.0. That is fine on localhost; check it again before a public address.
7. **Wikipedia's name for a star: Wikidata's English label**, for stars with at least 5 Wikipedia articles. That is 3,871 atlas stars, 3,699 at the default (measured). It brings the names people use for stars no list above names, such as Ross 154, Groombridge 1618, 82 G. Eridani, VY Canis Majoris and Gaia BH1. The licence is CC0.

**Catalogue numbers, as lookup tables on the card server.** Each is read only when the typed text has the right shape (measured, zstd Parquet):

| Typed | Table | Rows | Size |
| --- | --- | --- | --- |
| `HD n` | Hipparcos Table 2, plus HD to Tycho-2 (VizieR IV/25) and Tycho-2 to Gaia DR3 | 345,729 | 2.1 MB |
| `HR n` | Hipparcos Table 3 | 9,068 | under 0.1 MB |
| `TYC a-b-c` | Gaia DR3's Tycho-2 match, then DR3 to DR4 | 2,507,656 | 20.1 MB |
| `Gaia DR3 n` | DR3 ids that differ from the DR4 id | 535,456 | 5.4 MB |

A DR3 id that matches its DR4 id needs no table; the existing DR4 lookup finds it.

**Fame, for ranking**: Wikidata's count of Wikipedia articles per star, for the 15,318 atlas stars that have at least one (measured, 48 KB gzipped).

In all, about 28 MB on the card server's disk and nothing new in the browser, because search already runs on the server (`/api/search`).

**Not in the prototype:**

- **The GCVS beyond Hipparcos.** It has no Gaia ids, so it can be matched only by position. That match recovers Table 5's own pairs with 0.9 percent wrong, and it would add 26,417 names (measured). Ticket #6 ruled out finding names by searching the sky; a 1 percent error rate on the brightest stars bears that out.
- **Names in other cultures.** Stellarium's Chinese sky culture is clean (CC BY-SA) and names 3,017 atlas stars (measured). But its names are English translations of asterism positions, such as "Northern Pole I", which would crowd search. They fit better as a line on the card, after the prototype. The other cultures are small, and some carry terms that do not fit: CC BY-ND, non-commercial, or a permission that covers Stellarium alone.
- **SIMBAD.** It is the only place for designations such as Wolf 359, which no list above carries. It could not be reached on 2026-12-19: the IDIA mirror and the CfA mirror timed out, and CDS's own TAP returned its outage page.

### How search should rank several names

1. **One suggestion per star.** Group the matches by atlas row.
2. **Lead with the star's best name**, in this order: IAU name, informal name (Table 6, Stellarium, Wikidata label), Bayer or Flamsteed, variable-star name, GJ or exoplanet host, catalogue number. If the typed name is not the best one, show it under the label ("GJ 699" under "Barnard's Star").
3. **Order the suggestions** by:
   1. how well the text matches: the whole name, then the start of the name, then the start of a later word
   2. the tier of the matched name, in the order above
   3. fame, as the number of Wikipedia articles
   4. stars shown at the current slider position before hidden ones
   5. brightness
4. **The same name on several stars is normal.** In the recommended set, 71 names sit on more than one star (measured). Most are traditional names that Stellarium puts on a different star than the IAU does, such as Algenib, Gienah, Markab and Toliman. Tier 2 lets the IAU's star win. Alpha Centauri and 61 Cygni remain several stars, as ticket #6 found.
5. **Keep case for one- and two-letter designations.** `T Tau` (a variable) and `t Tau` (a Bayer letter) are different stars, and the GCVS says lower and upper case "must be distinguished". With case folded, such pairs collide.
6. **A bare 19-digit number can be two stars.** For 2,550 atlas stars, the DR3 id is the DR4 id of a different atlas star (measured). Show both suggestions, labelled "Gaia DR4" and "Gaia DR3", DR4 first.

### Licences and access

| List | Licence or terms | Access |
| --- | --- | --- |
| Hipparcos Tables 2, 3, 5 | CC BY-NC 3.0 IGO, "Credit: ESA" (stated, ticket #6) | VizieR CfA mirror, files |
| Gaia DR3 `tycho2tdsc_merge_best_neighbour`, DR4 `dr3_neighbourhood` | CC BY-NC 3.0 IGO, "ESA/Gaia/DPAC" (stated, ticket #6) | Gaia TAP, anonymous; ESA bulk Parquet files |
| HD to Tycho-2 (IV/25, Fabricius et al. 2002) | none in the ReadMe; VizieR's licence page unreachable | VizieR CfA mirror, file |
| CNS5 (Golovin et al. 2023) | none in the ReadMe; VizieR points to its licence page, unreachable | VizieR CfA mirror, ASU query |
| GCVS 5.1 | "Whenever you use our catalogs, please, give full reference" (stated) | VizieR CfA mirror, file |
| NASA Exoplanet Archive | an acknowledgement is requested; no licence stated | its TAP, anonymous |
| Stellarium international names | AGPL 3.0 (stated in the file) | GitHub, raw files |
| Stellarium sky cultures | one licence per culture, from CC BY-SA to GPL 2 to CC BY-ND (measured from each `description.md`) | GitHub, raw files |
| Wikidata | CC0 (stated) | QLever SPARQL endpoint, anonymous |
| SIMBAD | ODbL (stated, ticket #6) | unreachable on 2026-12-19 |

Every list allows a prototype on localhost. Three need another look before a public address: Stellarium's AGPL, the non-commercial ESA terms, and the unstated terms of the VizieR catalogues.

## Findings

### Counts per list

Measured. "Entries" are rows of the list. A row reaches the atlas if its link finds an atlas row. "Stars" counts distinct atlas rows reached.

| List | Link | Entries | Reach, all rows | Reach, at default | Stars, all rows | Stars, at default |
| --- | --- | --- | --- | --- | --- | --- |
| IAU names with a Hipparcos number | HIP | 601 | 600 | 557 | 599 | 556 |
| IAU names without one | NASA Gaia id, HD | 74 | 53 | 53 | 53 | 53 |
| Hipparcos Table 4, Bayer and Flamsteed | HIP | 4,440 | 4,432 | 4,218 | 3,260 | 3,117 |
| Hipparcos Table 6, informal names | HIP | 96 | 95 | 77 | 94 | 77 |
| Hipparcos Table 5, variable-star names | HIP | 6,390 | 6,348 | 6,118 | 6,348 | 6,118 |
| Hipparcos Table 3, HR | HIP | 9,077 | 9,068 | 8,797 | 8,995 | 8,728 |
| Hipparcos Table 2, HD | HIP | 99,133 | 99,022 | 97,357 | 98,770 | 97,130 |
| HD through Tycho-2 (IV/25) | TYC, DR3 | 353,527 | 334,739 HD numbers | 328,141 | 334,625 | |
| HD, both routes together | | | 345,019 HD numbers | 337,672 | 345,386 | 338,003 |
| Tycho-2 ids | DR3 | 2,518,330 | 2,507,544 | 2,456,046 | 2,500,673 | |
| CNS5, GJ numbers | DR3, else HIP | 5,909 | 4,045 | 3,986 | 4,047 | 3,987 |
| NASA exoplanet hosts | DR4, else DR3, else HIP | 4,877 | 2,970 | 2,955 | 2,969 | 2,954 |
| GCVS, matched by position | position | 60,500 with a position | 30,845 | 23,964 | | |
| Stellarium international star names | HIP | 993 | 989 | 887 | 639 | 586 |
| Stellarium Chinese sky culture | HIP | 3,203 | 3,198 | 3,055 | 3,017 | 2,881 |
| Wikidata items with a Hipparcos code | HIP | 115,023 | 114,719 | 112,694 | 114,668 | 112,646 |
| Wikidata items with a Gaia DR3 code | DR3 | 23,172 | 15,227 | 13,803 | 15,226 | 13,802 |

Every Hipparcos number in the atlas is on exactly one row: 117,845 rows carry one (measured).

### Gaia DR3 ids

The atlas file has no DR3 id. It was filled in for this research from ESA's bulk files of `gaiadr4.dr3_neighbourhood` (1,788 Parquet files, 27.8 GB in the repository; 8 minutes to read the needed columns). The rule is a simplified form of ticket #6's: the nearest DR3 neighbour flagged `probable_match`, or else a neighbour with the same id and a G difference within −0.25 to +0.35. The second case catches binaries hit by DR4's known bug. Measured over the 16,712,393 atlas rows with a DR4 id:

| | Rows |
| --- | --- |
| With a DR3 counterpart | 16,515,379 |
| through `probable_match` | 16,463,955 |
| through the same-id fallback | 51,424 |
| DR3 id differs from the DR4 id | 535,456 (407,941 at the default) |
| No DR3 counterpart | 197,014 |
| DR3 ids that reach more than one atlas row | 969 |
| Changed DR3 id that is another atlas row's DR4 id | 2,550 (2,180 with both rows at the default) |

3.24 percent of matched atlas rows have a new id. ESA states 3.02 percent over the whole catalogue (stated, ticket #6).

Ticket #6 found no reused id in 106 changed ones. Over the whole atlas, 2,550 reuses turn up. One checked on the Gaia archive: DR3 1949013935106768384 is a probable match of DR4 1949013935110337536 (3.2 mas, ΔG 0.05). The DR4 record 1949013935106768384 is a different star, 426 mas away and 1.6 magnitudes fainter. ESA warns of this: an id "is not guaranteed to be unique across Data Releases" (stated, ticket #6).

### HD numbers beyond Hipparcos

Hipparcos Table 2 gives an HD number to 98,770 atlas stars. Fabricius et al. identified "99.8 per cent of the stars in the Henry Draper Catalogue" and 96 percent of its extensions in Tycho-2: 353,527 pairs (stated, VizieR IV/25 ReadMe). Gaia DR3's `tycho2tdsc_merge_best_neighbour` links 2,518,330 Tycho ids to Gaia (measured). Through it, 246,053 HD numbers that Hipparcos does not cover reach an atlas star, 240,342 at the default (measured).

The two routes agree for 88,052 HD numbers and disagree for 680 (measured). When both give a star, take the Hipparcos one: its link is the catalogue's own. 710 HD numbers reach more than one star, mostly the components of close pairs.

### Gliese and GJ numbers

The CNS5 (VizieR J/A+A/670/A19, Golovin et al. 2023) is a catalogue of the stars within 25 pc. Its table gives a GJ number, a component letter, and a Gaia EDR3 id, which is the DR3 id (stated, the table's column descriptions). On the mirror, 5,909 rows carry a GJ number (measured). 5,237 link through a DR3 id, 138 through a Hipparcos number only, and 534 through neither. 4,045 reach an atlas star (measured). The rest are fainter than G 14 or have no Gaia record.

The VizieR CfA mirror's file tree has no `J/` folder, but its ASU query answers for J catalogues: `https://vizier.cfa.harvard.edu/viz-bin/asu-tsv?-source=J/A%2BA/670/A19/cns5`.

SIMBAD held 5,458 GJ identifiers on 4,600 objects (measured, ticket #6), which is no more than the CNS5 gives here.

### Exoplanet hosts

The archive's `pscomppars` table has the columns `hostname`, `hd_name`, `hip_name`, `tic_id`, `gaia_dr2_id`, `gaia_dr3_id` and `gaia_dr4_id` (measured from its `TAP_SCHEMA`). Of 4,877 distinct hosts, 4,365 have a DR4 id, 171 only a DR3 id, 12 only a Hipparcos name, and 329 none (measured). 2,970 hosts reach an atlas star. Most others are fainter than G 14; TRAPPIST-1 is one. The archive asks that published work include: "This research has made use of the NASA Exoplanet Archive, which is operated by the California Institute of Technology, under contract with the National Aeronautics and Space Administration under the Exoplanet Exploration Program" (stated, <https://exoplanetarchive.ipac.caltech.edu/docs/acknowledge.html>).

The same table resolves 53 of the 74 IAU names that lack a Hipparcos number: 49 through a DR4 id, 1 through a DR3 id, and 3 through their HD number (measured). The other 21 are pulsars, nebulae, stars in dust, and Siwarha. Two of them, Heka (`HR 1880`) and Mesarthim (`γ Ari`), carry a designation that the Hipparcos tables resolve; that route was not counted.

### Variable-star names

**Hipparcos Table 5** gives 6,390 variable-star names, one Hipparcos number each (measured, ticket #6). 6,348 reach an atlas star.

**The GCVS 5.1** (VizieR B/gcvs) "contains data for 52011 individual variable objects" (stated). Its file has 60,894 rows, J2000 positions and the epoch of each position, but no Gaia or Hipparcos ids (stated, ReadMe). It names the catalogue each position came from: 6,938 Hipparcos, 6,360 Tycho-2, 5,301 Gaia DR2, 3,556 Gaia EDR3 and others (measured).

A positional match was tried: each atlas star was moved by its proper motion to the GCVS epoch, the nearest within 2 arcseconds was taken, and G had to be within 2 magnitudes of the GCVS maximum. 30,845 GCVS names pass, 23,964 at the default (measured). As a check, 4,729 Table 5 names are also in the GCVS. The match finds 4,429 of them: 4,390 on the star Table 5 gives, 39 on another star (measured). Fainter, more crowded stars will do worse. It adds 26,417 names beyond Table 5.

### Informal and traditional names

**Stellarium's international names** (`common_names.tab` in Stellarium/stellarium-skycultures) is a list of "all known sky source names, excluding the ones related to a specific sky culture", "by order of importance", each with its references (stated, file header). The file header says: "This program is licensed under the terms of the GNU AGPL v3, or alternatively under a commercial license" (stated). It has 1,010 lines keyed by Hipparcos number, and 993 of them are typed `star` (measured). 511 names on atlas stars are not in today's lists (measured). They include the owner's examples, Plaskett's Star and Przybylski's Star, plus Luyten's Star, Klemola's Star, Lacaille 9352 and many old spellings. It does not have Wolf 359 or Teegarden's Star, which have no Hipparcos number.

**Wikidata** gives each item a label, which for a star is usually its English Wikipedia title, and a count of Wikipedia articles (`wikibase:sitelinks`). 115,023 items carry a Hipparcos code and 23,172 a Gaia DR3 code (measured, through the QLever endpoint; the Wikidata Query Service timed out at 60 seconds on the same query). Its terms: "All structured data ... is released into the public domain under Creative Commons Zero" (stated, <https://www.wikidata.org/wiki/Wikidata:Licensing>). Its labels are uneven. Some atlas stars carry the name of their nebula ("Red Rectangle Nebula", "Prawn Nebula"), and many are SIMBAD-style designations ("V* CG Phe"). Above 5 articles they are mostly the names people use. Only 11 labels or aliases on items with a Hipparcos or DR3 code end in "'s Star" (measured).

**Hipparcos Table 6** still has 21 names the IAU list lacks (ticket #6). Most of them are also in Stellarium's list.

### Names in other cultures

Stellarium's sky cultures key star names by Hipparcos number in each culture's `index.json` and state a licence in its `description.md` (measured from the 40 cultures on 2026-12-19). The Chinese culture (CC BY-SA) has 3,203 names on 3,017 atlas stars, and the contemporary Chinese culture has the same count. In `index.json` they are English renderings such as "Northern Pole I" and "Crown Prince"; only 6 carry the native characters. Arabic cultures have 52 to 125 names each under CC BY-ND 4.0, with "Special permission ... granted to Stellarium Labs" (stated). Korean (69 names) is GPL 2. Hawaiian (71) and Maori (24) are CC BY-SA. The rest have fewer than 35 names each.

### What the recommended set finds

Each test name was looked up, case and accents folded, in every list above (measured):

| Typed | Found in |
| --- | --- |
| Barnard's Star | IAU, Table 6, Stellarium, Wikidata, exoplanet hosts |
| Kapteyn's Star, Luyten's Star | Table 6, Stellarium, Wikidata |
| Plaskett's Star, Van Maanen's Star, Przybylski's Star | Stellarium, Wikidata |
| Teegarden's Star | exoplanet hosts |
| Ross 128 | exoplanet hosts, Wikidata |
| Ross 154, Groombridge 1618, 82 G. Eridani, Gliese 581 | Wikidata |
| Lalande 21185 | Stellarium, Wikidata |
| GJ 699, GJ 406 | CNS5 |
| HD 209458, 51 Peg, 55 Cnc | Hipparcos, exoplanet hosts |
| Kepler-22 | exoplanet hosts |
| RR Lyr | Table 5; "RR Lyrae" spelled out through Wikidata |
| Mira | IAU and others; the star is beyond the default |
| VY Canis Majoris | Wikidata; beyond the default |
| Gaia BH1 | Wikidata |
| Wolf 359, Groombridge 34, Tabby's Star | nowhere (GJ 406, the CNS5 number of Wolf 359, is found) |
| TRAPPIST-1 | exoplanet hosts; no atlas star (fainter than G 14) |

### Sizes

Measured, as compact JSON with name, list and atlas row:

| Content | Entries | Raw | Gzipped |
| --- | --- | --- | --- |
| Today's three lists | 5,127 | 182 KB | 33 KB |
| Hipparcos Table 5 alone | 6,348 | 266 KB | 47 KB |
| CNS5 alone | 4,047 | 168 KB | 31 KB |
| Exoplanet hosts alone | 2,970 | 127 KB | 24 KB |
| Stellarium international names alone | 989 | 48 KB | 8 KB |
| Stellarium Chinese alone | 3,198 | 196 KB | 23 KB |
| The recommended set, without duplicate names | 21,789 | 892 KB | 159 KB |
| Fame: Wikipedia article counts by row | 15,318 | 146 KB | 48 KB |
| A DR3 id for every atlas row, Parquet | 16,712,393 | 132 MB | |

The last row is for comparison: storing only the changed ids (5.4 MB) does the same job.

### Services on 2026-12-19

- **SIMBAD: unreachable.** `simbad.idia.ac.za` and `simbad.cfa.harvard.edu` timed out on every try between 18:08 and 18:40 UTC. `simbad.cds.unistra.fr` served a "Page unavailable — CDS" page.
- **VizieR CfA mirror: up**, for files under `/ftp/cats/` and for ASU queries.
- **Gaia TAP: up, with limits.** An anonymous job ends after 60 seconds and returns at most 50,000 rows (measured from a job's own record, which shows `Limit 50000` appended). At times the server answered "synchronous job rejected due to maximum number of synchronous queued jobs (150) reached". The Tycho match was read in 51 pages ordered by `source_id`.
- **ESA bulk files: up.** `dr3_neighbourhood` is at `https://cdn.gea.esac.esa.int/Gaia/gdr4/Cross_match/Dr3Neighbourhood/`.
- **NASA Exoplanet Archive, GitHub, QLever: up.**

### Method

All downloads went to `data/names_research/` (outside git).

```sql
-- ESA bulk Parquet, read with DuckDB over HTTPS, one file at a time:
SELECT source_id, dr3_source_id, probable_match, angular_distance, magnitude_difference
FROM read_parquet('<Dr3Neighbourhood file>') SEMI JOIN atlas USING (source_id);

-- Gaia TAP, anonymous, paged by source_id:
SELECT TOP 50000 original_ext_source_id AS tyc, source_id
FROM gaiadr3.tycho2tdsc_merge_best_neighbour WHERE source_id > :last ORDER BY source_id;

-- NASA Exoplanet Archive TAP:
SELECT hostname, hd_name, hip_name, tic_id, gaia_dr2_id, gaia_dr3_id, gaia_dr4_id, count(*)
FROM pscomppars GROUP BY hostname, hd_name, hip_name, tic_id, gaia_dr2_id, gaia_dr3_id, gaia_dr4_id;

-- Wikidata through QLever (https://qlever.cs.uni-freiburg.de/api/wikidata):
SELECT ?item ?code ?sl ?en WHERE {
  ?item p:P528 ?st . ?st pq:P972 wd:Q537199 . ?st ps:P528 ?code .   # catalogue code, catalogue = Hipparcos
  ?item wikibase:sitelinks ?sl .
  OPTIONAL { ?item rdfs:label ?en FILTER(lang(?en) = "en") } }
-- and the same with FILTER(STRSTARTS(?code, "Gaia DR3 ")) in place of the catalogue qualifier.
```

Files: Hipparcos `ident3.doc.gz` and `ident5.doc.gz` from `https://vizier.cfa.harvard.edu/ftp/cats/I/239/version_cd/tables/`. `tyc2_hd.dat.gz` from `.../ftp/cats/IV/25/`. `gcvs_cat.dat.gz` from `.../ftp/cats/B/gcvs/`. CNS5 through the ASU query above. Stellarium's `common_names.tab` and each culture's `index.json` and `description.md` from `raw.githubusercontent.com/Stellarium/stellarium-skycultures/master/`.

The GCVS match: positions within 0.01 degrees were paired on 0.01-degree declination strips. The atlas star was moved back from 2017.5 (1991.25 for Hipparcos rows) to the GCVS epoch, or 2000.0 where none is given. The nearest within 2 arcseconds was kept if G was within 2 magnitudes of the GCVS maximum.

Duplicate names were dropped per star in this order: IAU, Table 6, Stellarium, Wikidata, Table 4, Table 5, CNS5 and exoplanet hosts. Names were compared with case and accents folded, keeping the case of a leading one- or two-letter designation.

## Unverified

- **The licences of IV/25, CNS5 and other VizieR catalogues.** Their ReadMe files state none, and VizieR's licence page (`cds.unistra.fr/vizier-org/licences_vizier.html`) could not be reached.
- **The NASA Exoplanet Archive's licence.** Its acknowledgement page asks for credit and states no licence.
- **What the archive's `gaia_dr4_id` is built from.** Its documentation was not read. Where a host has both, its DR3 and DR4 ids were not compared with `dr3_neighbourhood`.
- **The GCVS match on faint stars.** It was checked only against Table 5, which covers Hipparcos stars.
- **Whether AGPL on a data file binds the atlas.** Read the licence, not this note, before a public address.
- **SIMBAD's yield** for Wolf, Ross, Luyten, LHS, Lalande and other designations, and for names Wikidata lacks. It could not be queried.
- **Native-script names in Stellarium's Chinese culture.** They may be in its `po/` translation files, which were not read.

## Surfaced

For the map. None is settled here.

1. **For the build: key names by atlas row.** Today's `names.json` keys by Hipparcos number, so names without one cannot reach a star. Four of the lists above link by Gaia id.
2. **For the build: keep each star's DR3 id.** The fallback rule above gives one for 16,515,379 atlas rows. The search needs only the 535,456 that differ, but the card could show all of them.
3. **For search (#10): a bare 19-digit number can mean two stars.** 2,550 atlas stars have a DR3 id that is the DR4 id of a different atlas star. Ticket #6 saw none in its sample.
4. **For later: a SIMBAD pass when CDS recovers.** It is the only list for designations such as Wolf 359, and the only one that ties most of the rest together. ODbL share-alike applies to anything built from it.
5. **For later, after the prototype: names in other cultures on the card**, starting with Stellarium's Chinese culture.
