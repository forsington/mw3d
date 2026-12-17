# Which Gaia release, and how the stars get out of it

Research for [ticket #2](https://github.com/forsington/mw3d/issues/2). Every page was read and every measurement taken on 2026-12-17. Measurements were made anonymously, from the machine the prototype will run on. Gaia calls an object a "source"; that word appears below only in Gaia's own table and column names.

## Answer

**Release: Gaia Data Release 4 (DR4).** It has been public since 2 December 2026. Its parallaxes are more precise than DR3's at every brightness (errors about 0.7 times DR3's, or better), so more stars get a measured placement and the observed cloud reaches further. In a test slice of faint stars, 301,764 pass a 10 percent parallax cut in DR4 against 172,751 in DR3. Its main table also holds, per star, the best solution Gaia has (including binary-star solutions), a ready-made parallax correction and reliability flags. Gaia Sky has already rebuilt its star sets on DR4. The costs: DR4 is two weeks old; a known bug leaves about 3.5 million binary stars without a parallax in the main table, which a join against two small tables repairs; and DR4 ships no cross-match to other catalogues, so Hipparcos and star names are reached through DR3 record ids.

**Route: ESA's bulk files, read in place with DuckDB.** ESA publishes the DR4 main table as 2,813 Parquet files (581 GB) on a public file server. DuckDB reads just the columns we name, over HTTPS, keeps the rows that pass the cut and writes them to local Parquet. There is no query service in the way, so no row cap, no job limit and no queue, and it is the stack the data side keeps anyway. The ESA query service is the obvious alternative, but it now gives anonymous users 50,000 rows per query, and it was turning anonymous requests away at times during this research.

**Time and disk.** For 25 columns DuckDB has to read about 29 percent of each file: about 168 GB passes over the network and is not stored. At the speed measured here (about 12.7 MB/s on one connection) that is about 3.7 hours; DuckDB reads several files at once, so probably less. Kept on disk: about 104 bytes per star, so about 2 GB for 20 million stars and 0.5 GB for 5 million, plus under 4 GB for the two binary-star tables. That fits the 48 GB free many times over. The time is an extrapolation from small tests, not a full run.

**Account: none.** The owner does not have to create anything. An account at the ESA archive (free, a name and an e-mail address) is needed only for the fallback: if 168 GB of transfer turns out to be a problem, a signed-in query at the archive returns the same rows as a download of about 6 GB.

The call is reversible. DR3 stays served by the same archive under its own schema, and the query-service route works for either release.

## Findings

### 1. DR4 is public

ESA's Gaia news page carries the item "2026-12-02 Gaia Data Release 4 today!" ([news](https://www.cosmos.esa.int/web/gaia/news)), the release scenario lists "Gaia DR4 (based on 66 months of data) 2 December 2026" ([release scenario](https://www.cosmos.esa.int/web/gaia/release)), and the archive's release notes for version 4.0, dated 2026-12-02, say "Published the Gaia DR4 TAP tables" ([release notes](https://www.cosmos.esa.int/web/gaia-users/archive/release-notes)). The archive's table list holds a `gaiadr4` schema with 120 tables next to `gaiadr3` with 91 ([table list](https://gea.esac.esa.int/tap-server/tap/tables)), and an anonymous `SELECT TOP 10` against `gaiadr4.gaia_source` returned rows in 2.5 seconds.

ESA's pages are not fully in step with each other. The release scenario still calls DR4 "upcoming" in one sentence, and the content page says "The content of Gaia DR4, pending one final update, is described here" ([DR4 content](https://www.cosmos.esa.int/web/gaia/dr4)).

DR5 is scheduled "not before the end of 2030" ([release scenario](https://www.cosmos.esa.int/web/gaia/release)), so there is nothing nearer to wait for.

### 2. What DR4 changes against DR3

**Size and span.** DR4 rests on 66 months of observation (25 July 2014 to 20 January 2020) against DR3's 34 months. Positions are given for epoch J2017.5 against DR3's J2016.0. DR4 publishes every processed object, about 2.8 billion; its main table `gaia_source` holds the 2,000,033,276 "considered to have both high-quality astrometry and photometry" ([DR4 content](https://www.cosmos.esa.int/web/gaia/dr4)). DR3 has 1,811,709,771 objects ([DR3 content](https://www.cosmos.esa.int/web/gaia/dr3)).

**Parallax.** The DR4 overview paper states that "the expected reduction in the uncertainties by factors of 0.72 and 0.38 for parallaxes and proper motions (from the longer time baseline of the observations) is achieved or exceeded across the entire magnitude range" (Gaia Collaboration 2026, Sect. 5.2, [arXiv:2612.06191](https://arxiv.org/abs/2612.06191)). The astrometry paper gives the median parallax uncertainty as "around 0.01 mas at magnitude G = 9 to 14 and around 0.4 mas at G = 20" (Hernández et al. 2026, [arXiv:2612.03167](https://arxiv.org/abs/2612.03167)). DR3's page gives 0.02 to 0.03 mas for G < 15 and 0.5 mas at G = 20 ([DR3 content](https://www.cosmos.esa.int/web/gaia/dr3)). The same overview paper warns that the stated uncertainties are still underestimated, "by factors of 1.03 to 1.3".

Measured on the archive, in three narrow brightness slices of the two main tables:

| G slice | Release | Rows | With a parallax | Mean parallax error (mas) | `parallax_over_error > 10` |
| --- | --- | --- | --- | --- | --- |
| 12.00 to 12.05 | DR3 | 140,151 | 139,127 | 0.0251 | 131,679 |
| | DR4 | 138,654 | 129,538 | 0.0130 | 127,703 |
| 15.00 to 15.02 | DR3 | 566,725 | 562,666 | 0.0356 | 401,215 |
| | DR4 | 561,966 | 542,460 | 0.0251 | 422,947 |
| 17.00 to 17.01 | DR3 | 1,077,328 | 1,067,453 | 0.0812 | 172,751 |
| | DR4 | 1,066,051 | 1,061,895 | 0.0567 | 301,764 |

The mean error falls to 0.52, 0.70 and 0.70 of DR3's. The number of stars passing the cut changes by -3 percent, +5 percent and +75 percent. The gain grows towards faint stars, which is where a release adds stars with a measured placement. The loss in the bright slice is the bug described next, not worse data.

**The main table is now assembled from several pipelines.** Through DR3 all the astrometry in `gaia_source` came from one pipeline, and binary-star solutions sat in separate tables. In DR4 "the 'best' source parameters are now collected in gaia_source in the sense that these parameters were derived from the best suited model or analysis method applied to a given source", and so "the gaia_source data is inhomogeneous" (Gaia Collaboration 2026, Sect. 3.2, [arXiv:2612.06191](https://arxiv.org/abs/2612.06191)). The column `astrometry_origin` names the table the solution came from ([data model](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html)). Among DR4 stars brighter than G = 10, 95,162 of 474,739 (20 percent) have their placement from a binary-star solution (measured, query in section 8).

**Known bug: binaries without a parallax.** "Due to a bug in the generation of the Gaia Data Release 4 table 'gaia_source', about 3 million sources having their astrometry selected from the non-single-star pipeline appear in 'gaia_source' with no parallax nor proper motion": 2,995,624 + 539,790 + 1,108 objects. "These parameters can be still be found in the respective 'nss_acceleration_astro' and 'nss_two_body_orbit' tables", and the page gives the join ([known issues](https://www.cosmos.esa.int/web/gaia/dr4-known-issues#MissingPMParallax)). Measured: of the 474,739 stars brighter than G = 10, 40,450 (8.5 percent) have no parallax in the main table; 34,161 of them point to `nss_acceleration_astro` and 6,147 to `nss_two_body_orbit`. Without the join, DR4 yields fewer bright stars with a good parallax than DR3 (432,157 against 470,561 at G < 10 and `parallax_over_error > 10`). The two tables are 1.2 GB and 2.7 GB in the bulk repository ([sizes](https://cdn.gea.esac.esa.int/Gaia/gdr4/_catalogue_sizes.txt)).

**Other known issues that touch the star set.** 118,920 pairs of rows in `gaia_source` lie within 120 milliarcseconds of each other and are duplicates of one object; about 8,000 of those pairs have identical positions ([known issues](https://www.cosmos.esa.int/web/gaia/dr4-known-issues#DuplicateSources)).

**New columns that replace outside recipes.** `tentative_parallax_bias` is "the parallax bias correction computed based on the recipe in Lindegren et al. (2026). This correction is to be subtracted from parallax to get the corrected parallax." `unreliable_astrometry` flags solutions at higher risk of being wrong; it is true for 441 million rows and "is raised for many perfectly reasonable and useful solutions, and it must therefore be used with discretion" ([data model](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html)). DR3's `astrometric_params_solved`, `phot_bp_rp_excess_factor`, `bp_g` and `g_rp` are gone; DR4's table has 123 columns against DR3's 152 (compared from the [table list](https://gea.esac.esa.int/tap-server/tap/tables)).

**Colour and brightness.** In the G band "the uncertainty improves by the expected factor of √2 for all but the faintest magnitudes, and for stars at G < 13 the improvement is significantly better at factors of 2–3". In BP and RP, the two bands that give the colour, the same gain holds between about G = 10 and 19, "but the median performance is worse than Gaia DR3 at bright magnitudes", traced to a miscalibration "which causes an artificial floor of 40–50 mmag on the uncertainties" (Gaia Collaboration 2026, Sect. 7.2, [arXiv:2612.06191](https://arxiv.org/abs/2612.06191)). A twentieth of a magnitude does not change a colour on a screen, but the card will show it as the published error.

**The very brightest stars.** DR4 adds a table `bright_source_astrometry` with 49 of the 51 brightest stars in the sky (G ≲ 2), observed in a special mode. 21 have a full solution with parallax, 20 have positions only, and Alpha Centauri A and B are missing (Gaia Collaboration 2026, Sect. 6.1, [arXiv:2612.06191](https://arxiv.org/abs/2612.06191)).

### 3. What DR4 does not have

**No cross-match to other catalogues.** "Differently form earlier Gaia releases, Gaia DR4 does not contain cross-matches with external catalogues. However, Gaia DR3 best neighbour cross-match tables can still be used relying on dr3_neighbourhood, which is itself a cross-match between Gaia DR4 and Gaia DR3" ([DR4 documentation, chapter 20](https://gea.esac.esa.int/archive/documentation/GDR4/Catalogue_consolidation/chap_crossmatch/)). So the Hipparcos link runs DR4 record id → `gaiadr4.dr3_neighbourhood` → `gaiadr3.hipparcos2_best_neighbour`. All three tables are in the archive ([table list](https://gea.esac.esa.int/tap-server/tap/tables)); `dr3_neighbourhood` is 29 GB in bulk ([sizes](https://cdn.gea.esac.esa.int/Gaia/gdr4/_catalogue_sizes.txt)). The same chapter says that among objects matched to three large outside catalogues, 2.9 to 3.6 percent carry a different record id in DR4 than in DR3, and ESA states that "the source list for Gaia DR4 should be treated as independent from Gaia DR3" ([DR4 content](https://www.cosmos.esa.int/web/gaia/dr4)).

**No published distance estimates.** The archive's `external` schema holds `gaiaedr3_distance` (Bailer-Jones et al., built on EDR3) and nothing for DR4 ([table list](https://gea.esac.esa.int/tap-server/tap/tables)). A web search found no DR4 edition. The prototype draws measured placements only, so this does not block it. DR4's own `distance_gspphot` column is a distance "inferred by GSP-Phot Aeneas from BP/RP spectra, apparent G magnitude and parallax" with a prior ([data model](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html)): it leans on stellar models, so it does not give a measured placement.

**Partner sites are not all caught up.** ESA's list of partner data centres says of CDS (the home of VizieR and SIMBAD): "Currently unavailable. No Gaia DR4 are yet served" ([data access](https://www.cosmos.esa.int/web/gaia/data-access)). CDS itself reports "a cybersecurity incident" that leaves SIMBAD, VizieR and its cross-match service "currently degraded", in a notice last updated 7 December 2026, and points to mirrors; the SIMBAD mirror at Harvard "contains data ingested up to 2026-10-14" ([CDS](https://cds.unistra.fr/)).

### 4. The routes

**ESA archive query service.** It answers queries written in ADQL at `https://gea.esac.esa.int/tap-server/tap`. Its limits were changed in October and December 2026 ([news](https://www.cosmos.esa.int/web/gaia/news), [release notes](https://www.cosmos.esa.int/web/gaia-users/archive/release-notes)). The current table ([user quotas](https://www.cosmos.esa.int/web/gaia-users/archive/collaborate#GaiaArchiveUserQuotas)):

| | Anonymous | Signed in |
| --- | --- | --- |
| Time-out, immediate query | 60 s | 60 s |
| Time-out, background job | 1 min | 120 min |
| Rows returned per query | 50,000 | unlimited |
| Queries running at once | 100, shared by all anonymous users | 5 |
| Job kept for | 24 h | unlimited |
| Stored query results | not offered | 20 GB |

"Anybody can self-register for a Gaia ESA Archive user account" (same page), and "the only information needed are a name and your email address" ([register](https://www.cosmos.esa.int/web/gaia-users/register)). Measured: an anonymous request for 60,000 rows came back with exactly 50,000. Six of 28 anonymous queries sent during this research were refused with "Server overloaded: synchronous job rejected due to maximum number of synchronous queued jobs (150) reached"; every one went through within two retries, 20 to 25 seconds apart. An older help page still quotes 3,000,000 rows and 90 minutes for anonymous users ([extract data](https://www.cosmos.esa.int/web/gaia-users/archive/extract-data)); the measured cap shows it is out of date.

**ESA bulk files.** "The bulk-download repository is a public file folder that contains, except for the six most voluminous epoch products (see below), all products of the Gaia DR4 dataset (as well as of all previous data releases)", served "through a content delivery network" and "identical to the files that have been ingested in and are served through the Gaia archive". ESA names the use we intend: "for instance using a DuckDB database on a local (partial) download" ([DR4 documentation, 23.2.3](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_archive/sec_cu9arch_changes_compared_with_previous_version/ssec_cu9arch_bulk_download.html)).

- Layout: `https://cdn.gea.esac.esa.int/Gaia/gdr4/GaiaSource/data/region=<tile>/sector_<n>/GaiaSource_<tile>_<n>_<m>.parquet`. The sky is cut into 1,788 tiles of unequal size ("regions"), finer where stars are dense; files have "a size of up to ~ 300 MB" ([FAQ](https://www.cosmos.esa.int/web/gaia/faqs#dr4_bulk_download)).
- The main table is 2,813 files, 580.7 GB in total, median 238 MB (summed from the repository's own [file list](https://cdn.gea.esac.esa.int/Gaia/gdr4/GaiaSource/_data_file_sizes.txt); checksums are in [`_MD5SUM.txt`](https://cdn.gea.esac.esa.int/Gaia/gdr4/GaiaSource/_MD5SUM.txt)).
- Format: "VOParquet files. These files are regular Apache Parquet files with Virtual Observatory (VO) compatible metadata" ([readme](https://cdn.gea.esac.esa.int/Gaia/gdr4/_readme.txt)).
- ESA's own download script offers "--parallel 16" ([FAQ](https://www.cosmos.esa.int/web/gaia/faqs#bulk-download-2020)), so several connections at once is expected use.
- Caveat from ESA: the files "do not constitute a reference for Gaia DR4. The only authoritative reference for the Gaia DR4 data and metadata is the Gaia Archive", though "every effort has been made to ensure that the contents are identical (at the numerical precision level)" ([disclaimer](https://cdn.gea.esac.esa.int/Gaia/gdr4/_disclaimer.txt)). Three rows read from a bulk file matched the archive's values digit for digit (section 8).
- The DR3 bulk files, for comparison, are 3,386 gzipped CSV files, 753 GB by listing the repository (ESA's own [size file](https://cdn.gea.esac.esa.int/Gaia/gdr3/_catalogue_sizes.txt) says 757 GB). CSV cannot be read column by column, so DR3 has no equivalent of this route.

**Mirrors.** ESA's list ([data access](https://www.cosmos.esa.int/web/gaia/data-access)) and what each site showed:

- ARI Heidelberg serves the full DR4 main table (same 123 columns) through an anonymous query service at `https://gaia.ari.uni-heidelberg.de/tap`, with a table bridging record ids across releases ([ARI news](https://gaia.ari.uni-heidelberg.de/news.html)) and a copy of Hipparcos ([ARI tables](https://gaia.ari.uni-heidelberg.de/tap/tables)). Its declared limits are 10,000,000 rows per query and 4 hours per job ([capabilities](https://gaia.ari.uni-heidelberg.de/tap/capabilities)). In the one like-for-like test its count took 333 s against ESA's 27 s (section 8), and it was offline from November 2025 to 27 January 2026 after an attack on its university ([ARI news](https://gaia.ari.uni-heidelberg.de/news.html)).
- GAVO (`https://dc.g-vo.org/tap`) serves `gaia.dr4lite`: 25 fixed columns, 16,000,000 rows per query at most ([capabilities](https://dc.g-vo.org/tap/capabilities)). It lacks `tentative_parallax_bias` and `astrometry_origin`, so it cannot carry the repair for the binaries.
- AIP Potsdam: "All Gaia DR4 data are served" per ESA. Its query service answered "no available server" on three attempts.
- Flatiron Institute and DZA: bulk files only; Flatiron's bulk access needs a Globus login ([Flatiron](https://users.flatironinstitute.org/~gaia/), [DZA](https://gaia.dzastro.de/)).
- CDS: no DR4, and degraded (section 3). NOIRLab's Astro Data Lab lists schemas up to `gaia_dr3` only (queried at `https://datalab.noirlab.edu/tap`).

### 5. The extract: size, time, split

**What DuckDB has to read.** A Parquet file stores each column separately, so a reader can fetch some columns and skip the rest. For a set of 25 columns (record id, position, parallax, proper motion, their errors, the parallax correction, the origin and reliability flags, three magnitudes, colour, temperature, extinction, radial velocity) those columns make up 28.9 to 29.0 percent of the bytes in three files of different sizes, read from the index at the end of each file. 29 percent of 580.7 GB is about 168 GB. A lean set of 14 columns comes to 16 percent, about 93 GB. Each 8-byte column dropped saves about 13 GB, each 4-byte column about 6.5 GB.

The cut cannot shrink the read. Rows in a file are ordered by record id, which follows position on the sky, and every block in the files inspected spans the full range of brightness, so no block can be skipped on brightness or parallax quality.

**It works end to end.** DuckDB 2.0.1 read the 25 columns of one 6.1 MB file (20,743 rows) over HTTPS, applied `parallax_over_error > 10`, and wrote 506 rows to local Parquet in 0.3 seconds, transferring 1.7 MiB in 14 requests. The statement, with `<url>` one file and `<columns>` the list:

```sql
COPY (SELECT <columns> FROM read_parquet('<url>') WHERE parallax_over_error > 10)
TO 'stars.parquet' (FORMAT parquet, COMPRESSION zstd);
```

**Time.** Two range requests of 4 MiB each ran at 12.0 and 13.4 MB/s. 168 GB at 12.7 MB/s is 3.7 hours on a single connection. DuckDB opens several connections, so the real figure should be lower, bounded by the connection.

**Disk.** The 506 rows took 52,594 bytes, 104 bytes per star for 25 columns. 20 million stars: about 2.1 GB. 5 million: about 0.5 GB. Gaia Sky's own 14.7-million-star DR4 set is 1.9 GiB ([Gaia Sky star sets](https://gaiasky.space/resources/datasets/)), the same order. Add 3.9 GB if the two binary-star tables are downloaded whole.

**Split.** The 2,813 files are the units: each is read, filtered and written on its own, so a run can stop and resume from a list of finished files. The list of files comes from `_data_file_sizes.txt`. The repository "is an object store", so tools that crawl folders do not work on it ([DR4 documentation, 23.2.3](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_archive/sec_cu9arch_changes_compared_with_previous_version/ssec_cu9arch_bulk_download.html)).

**The fallback, sized.** Through a query service the same 25 columns come to 314 bytes per row as CSV (measured on 5,000 rows; 135 bytes gzipped), about 6.3 GB for 20 million rows. Signed in at ESA that fits the 20 GB allowance, as one job or as a few split on `random_index` (a random number per row that ESA provides "to select smaller subsets of the data that are still representative", [data model](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html)) or on brightness bands. Anonymous at ESA it would take more than 400 queries of 50,000 rows against a shared, at times overloaded queue: not a route. At ARI it would take at least two jobs under the 10-million-row cap.

| Route | Account | Passes over the network | Kept | Time | Limits |
| --- | --- | --- | --- | --- | --- |
| ESA bulk files with DuckDB (chosen) | no | about 168 GB | about 2 GB | about 3.7 h or less, extrapolated | none stated |
| ESA query service, signed in (fallback) | yes, the owner | about 6 GB | about 6 GB, then 2 GB as Parquet | not measurable without an account | 120 min per job, 20 GB |
| ARI query service | no | about 6 GB | same | hours; 1,300 to 2,100 rows per second measured | 10 million rows and 4 h per job |
| ESA query service, anonymous | no | about 6 GB in 400+ pieces | same | not sensible | 50,000 rows, 60 s |

### 6. Terms

"Gaia data are distributed under the CC BY-NC 3.0 IGO license" ([licence](https://www.cosmos.esa.int/web/gaia-users/license)). The licence lets anyone "copy and redistribute" and "remix, transform, and build upon the material", on two conditions: "You must give appropriate credit, provide a link to the license, and indicate if changes were made" and "You may not use the material for commercial purposes" ([deed](https://creativecommons.org/licenses/by-nc/3.0/igo/deed.en)).

ESA's terms for its science archives add: commercial use, "including any use or application that directly or indirectly generates a financial gain", needs a request to ESA beforehand; the data must not be used "to state or imply the endorsement by ESA"; and the credit line for Gaia is "Credit: ESA, Gaia DPAC", for Hipparcos "Credit: ESA" ([terms](https://www.cosmos.esa.int/web/esdc/terms-and-conditions)). The DR4 documentation words it: "The Gaia data are open and free to use, provided credit is given to 'ESA/Gaia/DPAC'" ([credit and citation](https://gea.esac.esa.int/archive/documentation/GDR4/Miscellaneous/sec_credit_and_citation_instructions/)).

For research use ESA asks for this acknowledgement (same page):

> This work has made use of data from the European Space Agency (ESA) mission Gaia (https://www.cosmos.esa.int/gaia), processed by the Gaia Data Processing and Analysis Consortium (DPAC, https://www.cosmos.esa.int/web/gaia/dpac/consortium). Funding for the DPAC has been provided by national institutions, in particular the institutions participating in the Gaia Multilateral Agreement.

and for citations of the mission paper (Gaia Collaboration 2016) and the release paper (Gaia Collaboration 2026, "Gaia Data Release 4: content and properties"). The release has a DOI: [10.57780/esa-da4c46f](https://doi.org/10.57780/esa-da4c46f).

The same terms say of the archive services that they "are intended for scientific research and educational use and are not designed to support operational dependencies", with no guarantee of availability. That fits a one-time fetch; it argues against a viewer that depends on calling the archive while it runs.

For an atlas that shows the data, that comes to: the credit "ESA/Gaia/DPAC" visible, a link to the licence, a note that values were selected and transformed, and no commercial use without asking ESA. The pages read here ask for no registration and no notice before publishing a view.

### 7. Gaia Sky

Gaia Sky's current star sets are built on DR4 and replace its DR3 sets: among them "Gaia DR4 14M", 14,693,932 stars, 1.9 GiB, "all Gaia DR4 stars with relative parallax errors of at most 20% for bright stars and 1% for faint stars", boundary at magnitude 13.1, with "All Hipparcos stars are also included" ([Gaia Sky star sets](https://gaiasky.space/resources/datasets/)). Its files are dated September 2026, before the public release; Gaia Sky is ARI's software ([ARI](https://gaia.ari.uni-heidelberg.de/index.html)), and ARI is one of the consortium's partner data centres ([data access](https://www.cosmos.esa.int/web/gaia/data-access)). Its documentation says distance is taken as 1000 / parallax, with "all parallaxes ... zero-point corrected as instructed in the official DR documentation", and that for stars in both catalogues "the official Gaia-Hipparcos crossmatch is used" and "the parallax is taken from the source that has the smaller parallax error" ([star catalogue format](https://gaia.ari.uni-heidelberg.de/gaiasky/docs/master/Format-star-catalog.html); that page still describes the DR3 sets). It does not say how the catalogue files are obtained: its generator takes "Location of the input catalog" on disk, a Hipparcos file, and a two-column cross-match file of Gaia record id and Hipparcos number ([gaiasky-catgen](https://codeberg.org/gaiasky/gaiasky-catgen)).

### 8. Measurements

All anonymous, 2026-12-17. `E` is `https://gea.esac.esa.int/tap-server/tap`, `A` is `https://gaia.ari.uni-heidelberg.de/tap`.

- `SELECT TOP 10 source_id, ra, dec, parallax, parallax_error, phot_g_mean_mag, bp_rp FROM gaiadr4.gaia_source` at E: 10 rows, 2.5 s. Same on `gaiadr3.gaia_source`: 3.8 s. At A, with `random_index` and `tentative_parallax_bias` added: 0.3 s.
- `SELECT TOP 60000 source_id, parallax FROM gaiadr4.gaia_source` at E: 50,000 rows, 3.5 s.
- `SELECT COUNT(*) FROM gaiadr4.gaia_source WHERE phot_g_mean_mag < 10 AND parallax_over_error > 10`: 432,157 at E in 26.7 s; 432,157 at A in 333 s as a background job. With `< 8` at A: 55,932 in 26.5 s. Two earlier immediate-mode attempts at A were abandoned after 170 s with no answer and may have slowed the 333 s run.
- The same count on `gaiadr3.gaia_source` at E: 470,561 in 20 s. `COUNT(*), COUNT(parallax)` for G < 10 on DR3: 482,106 and 477,502.
- `SELECT astrometry_origin, COUNT(*), COUNT(parallax) FROM gaiadr4.gaia_source WHERE phot_g_mean_mag < 10 GROUP BY astrometry_origin` at E, 59.8 s: `all_source_astrometry` 370,392 and 370,250; `nss_two_body_orbit` 58,247 and 52,100; `nss_acceleration_astro` 34,165 and 4; `gaia_source_environment` 9,185 and 9,185; `nss_multiple_orbits` 2,701 and 2,701; `nss_vim_fl` 49 and 49.
- The slice table in section 2: `COUNT(*), COUNT(parallax), AVG(parallax_error)` and a second count with `parallax_over_error > 10`, for `phot_g_mean_mag` in the three ranges, on both releases at E; 7 to 31 s each.
- 5,000 rows of the 25 columns at E as CSV: 1,569,501 bytes, 17 s.
- Bulk files: column sizes read from the indexes of `GaiaSource_0010_001_001`, `GaiaSource_000_001_001` and `GaiaSource_B332_001_001`; the end-to-end read on `GaiaSource_702310_001_002`; range requests on `GaiaSource_000_001_001`.
- Three rows of `GaiaSource_702310_001_002` (record ids 4137103818853450112, 4137103853213184896, 4137103853213188864) compared with E on position, parallax, parallax error, correction, G, colour and origin: identical.

## Unverified

- The 3.7 hours. It is extrapolated from two 4 MiB requests and one 6 MB file. Nobody has run the full read, and whether the file server slows a client that makes sustained parallel requests is not documented.
- The 104 bytes per star rests on 506 rows from one dense field.
- The speed of the signed-in ESA route. It cannot be tested without an account.
- Whether the bulk files hold exactly the archive's 2,000,033,276 rows. ESA says the files are identical; three rows were checked.
- ARI's speed in normal conditions, given the note in section 8, and whether its copy is complete beyond the one count that matched.
- What "pending one final update" on ESA's content page refers to.
- That no DR4 edition of the Bailer-Jones distance estimates exists. None was found; that is not proof. GAVO's description of its DR4 table mentions a table `gedr4dist.main`, but its service lists no such table, and the text reads like the DR3 description with the digit changed.
- ESA's numbers disagree in places: the October news item gives each user a queue of 50 jobs, the quota table says 150; the service's own capabilities document declares a 3,600 s execution limit.
- AIP's limits and whether it needs an account: its query service was unreachable. The AIP, Flatiron and DZA pages were read through a summarising page reader, not line by line.
- That SIMBAD's mirrors carry no DR4 record ids. This is inferred from the Harvard mirror's ingestion date of 2026-10-14; it was not queried.

## Surfaced

For the map and the neighbouring tickets. None of these changes a requirement.

- **Binaries need a join (tickets #3, #8, #10).** Counting or fetching from `gaia_source` alone silently drops about 3.5 million stars with good measurements, 8.5 percent of those brighter than G = 10. The fetch has to pull `nss_acceleration_astro` and `nss_two_body_orbit` and fill the gaps. On the card, the published values for those stars come from a second table; `astrometry_origin` says which.
- **Hipparcos and names go through DR3 (tickets #5, #6).** DR4 has no cross-match tables and its record ids are new. The bridge is `gaiadr4.dr3_neighbourhood` (29 GB in bulk), or one anonymous query per 50,000 rows at the ESA archive, which is enough for a catalogue the size of Hipparcos (117,955 rows in GAVO's copy). Hipparcos itself is in the ESA archive (`public.hipparcos`, `public.hipparcos_newreduction`), at ARI and at GAVO.
- **CDS is degraded (tickets #5, #6).** SIMBAD and VizieR have been impaired since a security incident; mirrors exist, the Harvard SIMBAD mirror stops at 2026-10-14. Any recipe that leans on SIMBAD for names should name a mirror.
- **The premise "which Gaia cannot measure" is now partly out of date (ticket #5).** DR4 measures 49 of the 51 brightest stars in a separate table, 21 of them with a parallax. A second catalogue is still needed; the gap it fills is smaller.
- **The recipe has DR4-specific inputs (tickets #3, #4).** The parallax correction is a column. Positions are for epoch J2017.5. Stated uncertainties are underestimated by 1.03 to 1.3. `unreliable_astrometry` is not a clean cut. Published colour errors for bright stars have a floor of 40 to 50 mmag.
- **Counting is constrained (ticket #3).** Anonymous counts at ESA must finish in 60 seconds: slices work, whole-catalogue counts do not. Counts can instead be made from the bulk files by reading only the cut columns (three columns are about 3 percent, about 19 GB).
- **The licence is non-commercial.** Irrelevant on localhost. If "a public address" is ever taken up, the atlas needs the credit line, a licence link and a note of changes, and commercial use needs ESA's consent first.
- **One practical precondition for ticket #8.** The chosen route moves about 168 GB. If the connection is metered or slow, the fallback needs the owner to register at the ESA archive. The fetch should time its first files and stop if the projection is unacceptable. Fetching a superset (a looser cut than ticket #3 settles on) avoids a second pass if the cut moves.
- **A link to the official record (ticket #10).** The archive's single-object tool ([release notes](https://www.cosmos.esa.int/web/gaia-users/archive/release-notes)) and ARI's single-star search ([ARI news](https://gaia.ari.uni-heidelberg.de/news.html)) both gained DR4 support, but whether either offers a stable link per record id was not checked.
