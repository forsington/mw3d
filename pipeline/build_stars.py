"""Turn the fetched catalogue rows into the atlas's stars.

    uv run build_stars.py prepare    # repair binaries; list the stars that still lack a bias value
    uv run fetch_bulk.py all_source_astrometry             # or, to top up an earlier fetch:
    uv run fetch_bulk.py all_source_astrometry_uncertain
    uv run build_stars.py build      # cut, duplicates, Hipparcos merge, recipe -> data/stars/
    uv run build_stars.py clean      # after checks.py: delete data/build (9 GB); prepare + build recreate it

ATLAS_BUILD and ATLAS_STARS put data/build and data/stars elsewhere, to build beside today's atlas;
ATLAS_DUCKDB_MEMORY (6GB) and ATLAS_DERIVE_ROWS (1,000,000) bound its memory: 2GB and 200,000 hold
the whole build under 2.5 GB of footprint (2026-12-23, three minutes).

What each step does and where it was decided:

  repair      DR4 left about 3.5 million binaries without a parallax in gaia_source; theirs is
              taken from the binary-star tables (tickets #2, #3).
  bias        the parallax bias is gaia_source's own column; where that is empty, the same
              star's value in all_source_astrometry (ticket #4).
  cut         a star has a measured placement when it passes two tests. Ticket #3's: its
              corrected parallax is at least 13 times its stated error, 26 times if the
              single-star fit was poor, and Gaia has not flagged the solution. Ticket #14's: the
              parallax it is placed with is at least 10 times its allowed error, which is the
              stated error times 1.3 (or 2.6), with 7 microarcseconds added in quadrature for the
              bias correction's own uncertainty.
  certainty   every star with a positive corrected parallax is drawn, with its certainty: allowed
              error over corrected parallax, the factor 2.6 also for flagged rows. The stars with a
              measured placement are the certainty slider's default (tickets #13, #15). Stars
              brighter than G = 14 are drawn; stars placed more than 25 kpc from the galactic centre
              are left out and counted.
  duplicates  rows within 120 mas of each other are one object (ESA's known issues); a row with a
              measured placement stays over one without, then the smaller parallax error.
  merge       one record per star across Gaia and Hipparcos (ticket #5): a measured record over an
              uncertain one, then the parallax that is the larger multiple of its allowed error (#99 far
              stars; before, the smaller allowed error). A variable star the brightness window leaves
              without a Gaia record takes the nearest within 0.5 arcseconds and 3 magnitudes.
  naked eye   a naked-eye star (V below 6.5) that misses the bar (#99 far stars): at 1000 / parallax
              when the allowed error is smaller than the parallax (its range has a far end); else at
              Bailer-Jones' estimate where its Gaia record has one; else left out and listed. The
              column placement says which: measured, uncertain or estimated (any other star that
              misses the bar: uncertain, drawn at its parallax behind the certainty slider, as before).
  recipe      recipe.py: distance, placement, colour, brightness (ticket #4).

Output, in data/stars/:

  stars.parquet                 one row per star drawn, brightest first
  hipparcos_objects.parquet     every Hipparcos star: its Gaia record if any, and which one is drawn
  naked_eye_unmeasured.parquet  naked-eye stars that pass neither catalogue's bar: their row in
                                stars.parquet, or, for the few not drawn (no positive parallax in
                                any record, or no far end and no estimate), their Hipparcos values
                                and no placement
  summary.json                  the counts
"""
import json
import os
import shutil
import sys
import time
from pathlib import Path

import duckdb
import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

import recipe as R

DATA = Path(__file__).resolve().parent.parent / "data"
# ATLAS_BUILD and ATLAS_STARS put the working files and the output elsewhere (a build beside today's, #99 far stars)
BUILD = Path(os.environ.get("ATLAS_BUILD") or DATA / "build")
STARS = Path(os.environ.get("ATLAS_STARS") or DATA / "stars")
BAILER_JONES = DATA / "bailer_jones"   # Bailer-Jones' distance estimates, for the naked-eye stars that miss the bar
DUCKDB_MEMORY = os.environ.get("ATLAS_DUCKDB_MEMORY") or "6GB"
DERIVE_ROWS = int(os.environ.get("ATLAS_DERIVE_ROWS") or 1_000_000)   # rows the recipe takes at once: fewer, less memory

G_LIMIT = 14.0                 # ticket #3
NAKED_EYE_V = 6.5              # ticket #5
SUN_TEMPERATURE = 5772.0       # for a star with no colour at all (ticket #4)
SUN_COLOUR = 0.82              # BP-RP of the Sun, used with it

BIAS_FLOOR_MAS = R.BIAS_FLOOR_MAS   # ticket #14
GALACTOCENTRIC_LIMIT_PC = R.GALACTOCENTRIC_LIMIT_PC   # ticket #13
CERTAINTY_STEPS = (0.01, 0.02, 0.05, 0.10, 0.20, 0.50, 1.00)   # for the counts in summary.json

# The error a parallax is allowed for, in mas: ESA says DR4's stated errors are too small by up
# to 1.3, and a poor single-star fit doubles the real scatter (ticket #3), as does a solution Gaia
# flags unreliable (ticket #13); the bias correction is itself uncertain by about 7
# microarcseconds, added in quadrature (ticket #14).
ALLOWED_ERROR = f"""sqrt(pow((CASE WHEN (astrometry_origin = 'all_source_astrometry' AND ruwe >= 1.4)
                                       OR COALESCE(unreliable_astrometry, false) THEN 2.6 ELSE 1.3 END)
                             * CAST(parallax_error AS DOUBLE), 2) + pow({BIAS_FLOOR_MAS}, 2))"""

# Ticket #3's test, on gaia_source's own columns. A row without a bias value there is tested
# on the uncorrected parallax, which is the stricter test. Its counts are the ones ticket #3
# took from the archive, so they also show the fetch is whole.
STATED_ERROR_TEST = """(
    parallax IS NOT NULL AND parallax_error IS NOT NULL
    AND NOT COALESCE(unreliable_astrometry, false)
    AND (CASE WHEN tentative_parallax_bias IS NOT NULL THEN parallax - tentative_parallax_bias ELSE parallax END)
        >= (CASE WHEN astrometry_origin = 'all_source_astrometry' AND ruwe >= 1.4 THEN 26 ELSE 13 END) * parallax_error
)"""

# Ticket #14's test, on the parallax the star is placed with (bias from gaia_source or from
# all_source_astrometry): at least 10 times its allowed error. A star with no bias fails it.
ALLOWED_ERROR_TEST = "(bias IS NOT NULL AND parallax - bias >= 10 * allowed_error)"

# Ticket #15: a star can be placed when its corrected parallax is positive.
PLACEABLE = "(bias IS NOT NULL AND parallax IS NOT NULL AND parallax - bias > 0)"

# Angle between two nearby directions, in arcseconds.
SEPARATION = """(3600 * sqrt(pow((((a.ra - b.ra + 540) % 360) - 180) * cos(radians(a.dec)), 2)
                            + pow(a.dec - b.dec, 2)))"""


def database():
    BUILD.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect(str(BUILD / "work.duckdb"))
    con.execute(f"SET memory_limit = '{DUCKDB_MEMORY}'")
    con.execute("SET threads = 8")
    con.execute(f"SET temp_directory = '{BUILD / 'tmp'}'")
    con.execute("SET preserve_insertion_order = false")
    return con


def fetched(table):
    """The globs of a fetched table and of its top-up (`<table>_uncertain`), where those exist."""
    return [f"{DATA / name}/*.parquet" for name in (table, f"{table}_uncertain") if any((DATA / name).glob("*.parquet"))]


def one(con, sql):
    return con.execute(sql).fetchall()[0][0]


def step(name):
    print(f"[{time.strftime('%H:%M:%S')}] {name}", flush=True)


# --------------------------------------------------------------------------------------- prepare

def prepare():
    con = database()
    step("load gaia_source rows and repair the binaries without a parallax")
    for table, kinds in (("nss_acceleration_astro", "'JerkColour'"),
                         ("nss_two_body_orbit", "'OrbitalPoorlyConstrained', 'AstroSpectroSB2'")):
        con.execute(f"""
            CREATE OR REPLACE TABLE {table} AS
            SELECT * FROM read_parquet('{DATA / table}/*.parquet')
            WHERE solution_type IN ({kinds})
            QUALIFY ROW_NUMBER() OVER (PARTITION BY source_id ORDER BY parallax_error) = 1""")
    con.execute(f"""
        CREATE OR REPLACE TABLE gaia AS
        SELECT g.* EXCLUDE (parallax, parallax_error, pmra, pmdec, pmra_error, pmdec_error),
               CASE WHEN g.parallax IS NOT NULL THEN g.parallax       WHEN a.source_id IS NOT NULL THEN a.parallax       ELSE o.parallax END       AS parallax,
               CASE WHEN g.parallax IS NOT NULL THEN g.parallax_error WHEN a.source_id IS NOT NULL THEN a.parallax_error ELSE o.parallax_error END AS parallax_error,
               CASE WHEN g.parallax IS NOT NULL THEN g.pmra           WHEN a.source_id IS NOT NULL THEN a.pmra           ELSE o.pmra END           AS pmra,
               CASE WHEN g.parallax IS NOT NULL THEN g.pmdec          WHEN a.source_id IS NOT NULL THEN a.pmdec          ELSE o.pmdec END          AS pmdec,
               CASE WHEN g.parallax IS NOT NULL THEN g.pmra_error     WHEN a.source_id IS NOT NULL THEN a.pmra_error     ELSE o.pmra_error END     AS pmra_error,
               CASE WHEN g.parallax IS NOT NULL THEN g.pmdec_error    WHEN a.source_id IS NOT NULL THEN a.pmdec_error    ELSE o.pmdec_error END    AS pmdec_error,
               CASE WHEN g.parallax IS NOT NULL THEN 'gaia_source'
                    WHEN a.source_id IS NOT NULL THEN 'nss_acceleration_astro'
                    WHEN o.source_id IS NOT NULL THEN 'nss_two_body_orbit' END AS parallax_from
        FROM read_parquet({fetched('gaia_source')}) AS g
        LEFT JOIN nss_acceleration_astro AS a
               ON a.source_id = g.source_id AND g.parallax IS NULL AND g.astrometry_origin = 'nss_acceleration_astro'
        LEFT JOIN nss_two_body_orbit AS o
               ON o.source_id = g.source_id AND g.parallax IS NULL AND g.astrometry_origin = 'nss_two_body_orbit'""")
    rows, ids = con.execute("SELECT COUNT(*), COUNT(DISTINCT source_id) FROM gaia").fetchall()[0]
    if rows != ids:
        sys.exit(f"gaia_source rows are not unique: {rows:,} rows, {ids:,} record ids")
    counts = con.execute("SELECT parallax_from, COUNT(*) FROM gaia GROUP BY 1 ORDER BY 2 DESC").fetchall()
    print(f"  {rows:,} rows; parallax from: " + ", ".join(f"{k or 'nowhere'} {v:,}" for k, v in counts))

    step("list the stars with no bias value in gaia_source")
    con.execute(f"""COPY (SELECT source_id FROM gaia WHERE tentative_parallax_bias IS NULL AND parallax IS NOT NULL)
                    TO '{BUILD / 'needs_bias.parquet'}' (FORMAT parquet)""")
    print(f"  {one(con, f"SELECT COUNT(*) FROM '{BUILD / 'needs_bias.parquet'}'"):,} stars")
    if any((DATA / "all_source_astrometry").glob("*.parquet")):
        # An earlier fetch of all_source_astrometry covered the rows of its day; list the rest.
        con.execute(f"""COPY (SELECT source_id FROM '{BUILD / 'needs_bias.parquet'}'
                              WHERE source_id NOT IN (SELECT source_id FROM read_parquet('{DATA}/all_source_astrometry/*.parquet')))
                        TO '{BUILD / 'needs_bias_uncertain.parquet'}' (FORMAT parquet)""")
        print(f"  {one(con, f"SELECT COUNT(*) FROM '{BUILD / 'needs_bias_uncertain.parquet'}'"):,} of them not in "
              f"data/all_source_astrometry; next: uv run fetch_bulk.py all_source_astrometry_uncertain")
    else:
        print("  next: uv run fetch_bulk.py all_source_astrometry")


# ----------------------------------------------------------------------------------------- build

def gaia_columns(batch):
    """The recipe on one batch of Gaia rows (a dict of numpy columns). Returns the derived columns."""
    plx, err, bias = batch["parallax"], batch["parallax_error"], batch["bias"]
    distance = R.distance_pc(plx, bias)
    xyz = R.placement(batch["ra"], batch["dec"], distance)
    with np.errstate(divide="ignore", invalid="ignore"):
        far = np.where(plx - bias - err > 0, 1000.0 / (plx - bias - err), np.inf)
    colour = batch["bp_rp"].astype(float)
    colour_from = np.full(len(colour), "bp_rp", dtype=object)
    no_bp_rp = ~np.isfinite(colour)
    from_wavenumber = R.colour_from_wavenumber(batch["pseudocolour"].astype(float))
    use_pseudo = no_bp_rp & np.isfinite(from_wavenumber)
    colour[use_pseudo] = from_wavenumber[use_pseudo]
    colour_from[use_pseudo] = "pseudocolour"
    none = ~np.isfinite(colour)
    colour_from[none] = "none"
    temperature = np.where(none, SUN_TEMPERATURE, R.temperature(np.where(none, SUN_COLOUR, colour)))
    v = R.v_mag(batch["phot_g_mean_mag"].astype(float), np.where(none, SUN_COLOUR, colour))
    return dict(
        x=xyz[:, 0].astype(np.float32), y=xyz[:, 1].astype(np.float32), z=xyz[:, 2].astype(np.float32),
        distance_pc=distance,
        distance_near_pc=1000.0 / (plx - bias + err), distance_far_pc=far,
        galactocentric_pc=np.linalg.norm(R.galactocentric(xyz), axis=1),
        colour_index=colour.astype(np.float32), colour_from=colour_from,
        temperature_k=temperature.astype(np.float32),
        v_mag=v.astype(np.float32), v_from=np.full(len(v), "g_and_colour", dtype=object),
        abs_mag_v=R.absolute_mag(v, distance).astype(np.float32),
        parallax_used=plx - bias, ra_used=batch["ra"], dec_used=batch["dec"])


def hipparcos_columns(batch):
    """The recipe on Hipparcos rows already moved to J2017.5 (ticket #5: no bias, V from the 1997 catalogue).
    work_plx and work_e_plx are the parallax to use and its stated error."""
    plx, err = batch["work_plx"].astype(float), batch["work_e_plx"].astype(float)
    distance = R.distance_pc(plx, 0.0)
    xyz = R.placement(batch["ra_2017"], batch["dec_2017"], distance)
    v_i = np.where(np.isfinite(batch["v_i"]), batch["v_i"], batch["v_i_1997"]).astype(float)
    colour = R.colour_from_v_i(v_i)
    none = ~np.isfinite(colour)
    colour_from = np.where(none, "none", "v_i").astype(object)
    temperature = np.where(none, SUN_TEMPERATURE, R.temperature(np.where(none, SUN_COLOUR, colour)))
    catalogue_v = batch["vmag"].astype(float)
    from_hp = R.v_mag(R.g_from_hp(batch["hp_mag"].astype(float), np.where(none, 0.0, v_i)),
                      np.where(none, SUN_COLOUR, colour))
    v = np.where(np.isfinite(catalogue_v), catalogue_v, from_hp)
    v_from = np.where(np.isfinite(catalogue_v), "catalogue_1997", "hp_and_v_i").astype(object)
    with np.errstate(divide="ignore", invalid="ignore"):
        far = np.where(plx - err > 0, 1000.0 / (plx - err), np.inf)
    return dict(
        x=xyz[:, 0].astype(np.float32), y=xyz[:, 1].astype(np.float32), z=xyz[:, 2].astype(np.float32),
        distance_pc=distance, distance_near_pc=1000.0 / (plx + err), distance_far_pc=far,
        galactocentric_pc=np.linalg.norm(R.galactocentric(xyz), axis=1),
        colour_index=colour.astype(np.float32), colour_from=colour_from,
        temperature_k=temperature.astype(np.float32),
        v_mag=v.astype(np.float32), v_from=v_from,
        abs_mag_v=R.absolute_mag(v, distance).astype(np.float32),
        parallax_used=plx.astype(float), ra_used=batch["ra_2017"], dec_used=batch["dec_2017"])


PLACEMENT_NAMES = {R.MEASURED: "measured", R.ESTIMATED: "estimated", R.UNCERTAIN: "uncertain", R.LEFT_OUT: "left_out"}


def place(cols, batch, ra, dec):
    """#99 far stars: what each row's distance rests on, and a naked-eye star that misses the bar moved to it
    (recipe.naked_eye_kind). placement: 'measured'; 'estimated', at Bailer-Jones' estimate, its range the estimate's
    16th and 84th percentiles; 'uncertain', at 1000 / parallax (a naked-eye star only when its range has a far end; any
    other star, as before, drawn behind the certainty slider); 'left_out', not written. The brightness at 10 pc follows the
    distance."""
    measured = np.asarray(batch["measured_placement"], bool)
    naked = np.asarray(batch["hip_naked_eye"], bool) | (cols["v_mag"] < NAKED_EYE_V)
    kind = np.where(measured, R.MEASURED, R.UNCERTAIN).astype(np.uint8)
    est, lo, hi = (np.asarray(batch[k], float) for k in ("est_pc", "est_lo", "est_hi"))
    kind[naked] = R.naked_eye_kind(measured[naked], np.asarray(batch["allowed_relative_error"], float)[naked], est[naked])
    e = kind == R.ESTIMATED
    if e.any():
        xyz = R.placement(np.asarray(ra, float)[e], np.asarray(dec, float)[e], est[e])
        for i, k in enumerate("xyz"):
            cols[k][e] = xyz[:, i]
        cols["distance_pc"][e], cols["distance_near_pc"][e], cols["distance_far_pc"][e] = est[e], lo[e], hi[e]
        cols["galactocentric_pc"][e] = np.linalg.norm(R.galactocentric(xyz), axis=1)
        cols["abs_mag_v"][e] = R.absolute_mag(cols["v_mag"][e].astype(float), est[e])
    cols["naked_eye"] = naked
    cols["placement"] = np.array([PLACEMENT_NAMES[k] for k in kind], dtype=object)
    cols["estimate_from"] = np.where(e, "bailer_jones", None).astype(object)
    return cols


def gaia_columns_placed(batch):
    return place(gaia_columns(batch), batch, batch["ra"], batch["dec"])


def hipparcos_columns_placed(batch):
    return place(hipparcos_columns(batch), batch, batch["ra_2017"], batch["dec_2017"])


def bailer_jones(con, ids):
    """Bailer-Jones' photogeometric estimates of these Gaia DR4 ids, where it has them: a table of source_id, est_pc,
    est_lo and est_hi (the 16th and 84th percentiles). Only the files whose ids can hold them are read (their footers
    say), and those by DuckDB, within its memory limit."""
    ids = np.unique(np.asarray(ids, np.int64))
    files = sorted(BAILER_JONES.glob("*.parquet"))
    if len(ids) and not files:
        sys.exit(f"no Bailer-Jones files in {BAILER_JONES}: the naked-eye stars that miss the bar need them")
    pick = []
    for f in files:
        md = pq.ParquetFile(f).metadata
        col = md.schema.to_arrow_schema().get_field_index("source_id")
        for g in range(md.num_row_groups):
            st = md.row_group(g).column(col).statistics
            if st is None or not st.has_min_max or np.searchsorted(ids, st.max, "right") > np.searchsorted(ids, st.min):
                pick.append(str(f))
                break
    con.register("wanted_ids", pa.table({"source_id": ids}))
    sql = f"""SELECT source_id, CAST(r_med_photogeo AS DOUBLE) AS est_pc, CAST(r_lo_photogeo AS DOUBLE) AS est_lo,
                     CAST(r_hi_photogeo AS DOUBLE) AS est_hi
              FROM read_parquet({pick}) WHERE r_med_photogeo IS NOT NULL AND source_id IN (SELECT source_id FROM wanted_ids)"""
    con.execute("CREATE OR REPLACE TABLE estimate AS " + (sql if pick else
                "SELECT 0::BIGINT AS source_id, 0::DOUBLE AS est_pc, 0::DOUBLE AS est_lo, 0::DOUBLE AS est_hi WHERE false"))
    con.unregister("wanted_ids")
    return len(pick)


def derive(con, sql, columns_of, out_dir, rows_per_batch=None):
    """Run the recipe over a query's rows, batch by batch, writing Parquet parts."""
    shutil.rmtree(out_dir, ignore_errors=True)
    out_dir.mkdir(parents=True)
    reader = con.sql(sql).to_arrow_reader(rows_per_batch or DERIVE_ROWS)
    total = 0
    for index, batch in enumerate(reader):
        table = pa.Table.from_batches([batch])
        columns = {name: table.column(name).to_numpy(zero_copy_only=False) for name in table.column_names}
        for name, values in columns.items():           # nulls in numeric columns become NaN
            if values.dtype == object and pa.types.is_floating(table.schema.field(name).type):
                columns[name] = np.array([np.nan if v is None else v for v in values], float)
        for name, values in columns_of(columns).items():
            table = table.append_column(name, pa.array(values))
        pq.write_table(table, out_dir / f"part-{index:04d}.parquet", compression="zstd")
        total += table.num_rows
    return total


def match_hipparcos(con):
    """Hipparcos stars to Gaia records (ticket #5, #99 far stars), on the tables hip (ra_2017, dec_2017, hp_mag,
    hp_mag_1997, varflag, zone_two) and star (source_id, ra, dec, phot_g_mean_mag, duplicate_of, zone_two): makes
    hip_match (hip, source_id, separation_arcsec), one record a star and one star a record. Returns how many records two
    stars claimed (they go to neither) and how many variables step 1b matched outside step 1's window."""
    # Step 1 of ticket #5: the nearest fetched Gaia record within 2 arcseconds whose G lies between
    # 3 magnitudes brighter and 1 magnitude fainter than Hp. Parallaxes play no part.
    con.execute(f"""
        CREATE OR REPLACE TABLE hip_match AS
        WITH a AS (SELECT hip, ra_2017 AS ra, dec_2017 AS dec, COALESCE(hp_mag, hp_mag_1997) AS hp_mag, zone_two FROM hip),
        candidate AS (
            SELECT a.hip, b.source_id, {SEPARATION} AS separation_arcsec
            FROM a CROSS JOIN (VALUES (-1), (0), (1)) AS k(d)
            JOIN star AS b ON b.zone_two = a.zone_two + k.d
            WHERE b.duplicate_of IS NULL
              AND b.phot_g_mean_mag - a.hp_mag > -3 AND b.phot_g_mean_mag - a.hp_mag < 1
              AND {SEPARATION} < 2.0),
        nearest AS (SELECT * FROM candidate QUALIFY ROW_NUMBER() OVER (PARTITION BY hip ORDER BY separation_arcsec) = 1)
        SELECT *, ROW_NUMBER() OVER (PARTITION BY source_id ORDER BY separation_arcsec) AS claim FROM nearest""")
    claimed_twice = one(con, "SELECT COUNT(*) FROM hip_match WHERE claim > 1")
    con.execute("DELETE FROM hip_match WHERE claim > 1")
    # Step 1b (#99 far stars): a variable star (the 1997 catalogue's coarse variability flag set) that step 1 left
    # without a record takes the nearest unclaimed one within 0.5 arcseconds whose G lies within 3 magnitudes of Hp.
    # Gaia's G is a mean over 2014 to 2019, Hp one over 1989 to 1993: R CrB, in a long minimum for much of Gaia's
    # mission, is 1.7 magnitudes fainter in G and fell outside step 1's window, so it was drawn twice, from Hipparcos'
    # 0.04 mas at 25 kpc and from its own Gaia record. Doubles, whose Hp holds both stars, are left to step 1.
    con.execute(f"""
        INSERT INTO hip_match BY NAME
        WITH a AS (SELECT hip, ra_2017 AS ra, dec_2017 AS dec, COALESCE(hp_mag, hp_mag_1997) AS hp_mag, zone_two FROM hip
                   WHERE varflag IS NOT NULL AND hip NOT IN (SELECT hip FROM hip_match)),
        candidate AS (
            SELECT a.hip, b.source_id, {SEPARATION} AS separation_arcsec
            FROM a CROSS JOIN (VALUES (-1), (0), (1)) AS k(d)
            JOIN star AS b ON b.zone_two = a.zone_two + k.d
            WHERE b.duplicate_of IS NULL AND b.source_id NOT IN (SELECT source_id FROM hip_match)
              AND abs(b.phot_g_mean_mag - a.hp_mag) < 3
              AND {SEPARATION} < 0.5),
        nearest AS (SELECT * FROM candidate QUALIFY ROW_NUMBER() OVER (PARTITION BY hip ORDER BY separation_arcsec) = 1)
        SELECT *, ROW_NUMBER() OVER (PARTITION BY source_id ORDER BY separation_arcsec) AS claim FROM nearest""")
    con.execute("DELETE FROM hip_match WHERE claim > 1")
    wider = one(con, """
        SELECT COUNT(*) FROM hip_match AS m JOIN hip AS h USING (hip) JOIN star AS s ON s.source_id = m.source_id
        WHERE NOT (s.phot_g_mean_mag - COALESCE(h.hp_mag, h.hp_mag_1997) > -3 AND s.phot_g_mean_mag - COALESCE(h.hp_mag, h.hp_mag_1997) < 1)""")
    return claimed_twice, wider


def build():
    con = database()
    summary = {}

    step("bias: gaia_source's column, else the same star's value in all_source_astrometry")
    con.execute(f"""
        CREATE OR REPLACE TABLE twin AS
        SELECT source_id, tentative_parallax_bias AS twin_bias, parallax AS twin_parallax
        FROM read_parquet({fetched('all_source_astrometry')})
        WHERE tentative_parallax_bias IS NOT NULL
        QUALIFY ROW_NUMBER() OVER (PARTITION BY source_id ORDER BY parallax_error) = 1""")
    con.execute(f"""
        CREATE OR REPLACE TABLE star AS
        SELECT g.*,
               COALESCE(g.tentative_parallax_bias, t.twin_bias) AS bias,
               CASE WHEN g.tentative_parallax_bias IS NOT NULL THEN 'gaia_source'
                    WHEN t.twin_bias IS NOT NULL THEN 'all_source_astrometry' END AS bias_from,
               t.twin_parallax,
               {STATED_ERROR_TEST} AS passes_stated_error_test,
               {ALLOWED_ERROR} AS allowed_error,
               CAST(floor(g.dec * 7200) AS BIGINT) AS zone_half,     -- 0.5 arcsecond rings, for duplicates
               CAST(floor(g.dec * 1800) AS BIGINT) AS zone_two       -- 2 arcsecond rings, for Hipparcos
        FROM gaia AS g LEFT JOIN twin AS t USING (source_id)""")
    summary["gaia_rows_fetched"] = one(con, "SELECT COUNT(*) FROM star")
    summary["bias_floor_mas"] = BIAS_FLOOR_MAS
    bright = f"phot_g_mean_mag < {G_LIMIT}"
    summary["gaia_stated_error_test_g14_from_gaia_source"] = one(
        con, f"SELECT COUNT(*) FROM star WHERE passes_stated_error_test AND {bright} AND parallax_from = 'gaia_source'")
    summary["gaia_stated_error_test_g14_repaired_binaries"] = one(
        con, f"SELECT COUNT(*) FROM star WHERE passes_stated_error_test AND {bright} AND parallax_from <> 'gaia_source'")
    summary["gaia_stated_error_test_g14_without_any_bias"] = one(
        con, f"SELECT COUNT(*) FROM star WHERE passes_stated_error_test AND {bright} AND bias IS NULL")
    # Measured = a measured placement: passes both tests. Placeable = a positive corrected parallax.
    con.execute("ALTER TABLE star ADD COLUMN measured BOOLEAN")
    con.execute("ALTER TABLE star ADD COLUMN placeable BOOLEAN")
    con.execute(f"""UPDATE star SET measured = COALESCE(passes_stated_error_test AND {ALLOWED_ERROR_TEST}, false),
                                    placeable = COALESCE({PLACEABLE}, false)""")
    summary["gaia_measured_any_brightness"] = one(con, "SELECT COUNT(*) FROM star WHERE measured")
    summary["gaia_measured_g14"] = one(con, f"SELECT COUNT(*) FROM star WHERE measured AND {bright}")
    summary["gaia_measured_g14_from_gaia_source"] = one(
        con, f"SELECT COUNT(*) FROM star WHERE measured AND {bright} AND parallax_from = 'gaia_source'")
    summary["gaia_measured_g14_repaired_binaries"] = one(
        con, f"SELECT COUNT(*) FROM star WHERE measured AND {bright} AND parallax_from <> 'gaia_source'")
    summary["bias_from"] = dict(con.execute(
        f"SELECT bias_from, COUNT(*) FROM star WHERE measured AND {bright} GROUP BY 1").fetchall())
    summary["gaia_g14"] = dict(zip(
        ("rows", "with_positive_corrected_parallax", "no_parallax_in_any_table", "no_bias_in_any_table",
         "corrected_parallax_not_positive"),
        con.execute(f"""SELECT COUNT(*), COUNT(*) FILTER (WHERE placeable), COUNT(*) FILTER (WHERE parallax IS NULL),
                               COUNT(*) FILTER (WHERE parallax IS NOT NULL AND bias IS NULL),
                               COUNT(*) FILTER (WHERE parallax - bias <= 0)
                        FROM star WHERE {bright}""").fetchall()[0]))

    step("duplicates: rows within 120 mas are one object; a measured row stays, then the smaller parallax error")
    con.execute(f"""
        CREATE OR REPLACE TABLE duplicate AS
        WITH c AS (SELECT source_id, ra, dec, parallax_error, measured, zone_half FROM star WHERE placeable),
        pair AS (
            SELECT a.source_id AS first, b.source_id AS second,
                   (a.measured AND NOT b.measured) OR (a.measured = b.measured AND a.parallax_error <= b.parallax_error) AS first_stays,
                   {SEPARATION} AS separation_arcsec
            FROM c AS a CROSS JOIN (VALUES (-1), (0), (1)) AS k(d)
            JOIN c AS b ON b.zone_half = a.zone_half + k.d
            WHERE a.source_id < b.source_id AND {SEPARATION} < 0.120)
        SELECT CASE WHEN first_stays THEN second ELSE first END AS source_id,
               CASE WHEN first_stays THEN first ELSE second END AS kept_source_id,
               separation_arcsec
        FROM pair""")
    con.execute("ALTER TABLE star ADD COLUMN duplicate_of BIGINT")
    con.execute("""UPDATE star SET duplicate_of = d.kept_source_id
                   FROM (SELECT source_id, MIN(kept_source_id) AS kept_source_id FROM duplicate GROUP BY 1) AS d
                   WHERE star.source_id = d.source_id""")
    summary["duplicate_rows_dropped_any_brightness"] = one(con, "SELECT COUNT(*) FROM star WHERE duplicate_of IS NOT NULL")
    summary["duplicate_rows_dropped_g14"] = one(
        con, f"SELECT COUNT(*) FROM star WHERE duplicate_of IS NOT NULL AND phot_g_mean_mag < {G_LIMIT}")
    summary["duplicate_rows_dropped_measured"] = one(con, "SELECT COUNT(*) FROM star WHERE duplicate_of IS NOT NULL AND measured")
    summary["duplicate_pairs_at_zero_separation"] = one(con, "SELECT COUNT(*) FROM duplicate WHERE separation_arcsec = 0")

    step("Hipparcos: move to J2017.5, match by position and brightness, pick one record per star")
    con.execute(f"""
        CREATE OR REPLACE TABLE hip_raw AS
        SELECT COALESCE(n.hip, c.hip) AS hip, n.hip IS NOT NULL AS in_new_reduction,
               n.* EXCLUDE (hip),
               c.vmag, c.r_vmag, c.varflag, c.v_i AS v_i_1997, c.e_v_i, c.hvartype,
               c.ccdm, c.ncomp, c.multflag, c.hd, c.sptype,
               c.hpmag AS hp_mag_1997, c.ra AS ra_1997, c.de AS dec_1997, c.plx AS plx_1997, c.e_plx AS e_plx_1997,
               c.pmra AS pm_ra_1997, c.pmde AS pm_de_1997
        FROM read_parquet('{DATA}/hipparcos/new_reduction.parquet') AS n
        FULL JOIN read_parquet('{DATA}/hipparcos/catalogue_1997.parquet') AS c ON c.hip = n.hip""")
    # 263 stars are in the 1997 catalogue and not in the new reduction (mostly components of multiple
    # stars). Their parallax, where they have one, is the 1997 catalogue's; it never gives a measured
    # placement. They are kept so that their Gaia record, if any, carries the Hipparcos number, and so
    # that none goes missing.
    moved = con.execute("""SELECT hip, COALESCE(ra, ra_1997) AS ra, COALESCE(dec, dec_1997) AS dec,
                                  COALESCE(pm_ra, pm_ra_1997, 0) AS pm_ra, COALESCE(pm_de, pm_de_1997, 0) AS pm_de
                           FROM hip_raw WHERE COALESCE(ra, ra_1997) IS NOT NULL AND COALESCE(dec, dec_1997) IS NOT NULL""").fetchnumpy()
    ra_2017, dec_2017 = R.propagate(moved["ra"], moved["dec"], moved["pm_ra"], moved["pm_de"])
    con.register("moved", pa.table({"hip": moved["hip"], "ra_2017": ra_2017, "dec_2017": dec_2017}))
    con.execute("""CREATE OR REPLACE TABLE hip AS
                   SELECT h.*, m.ra_2017, m.dec_2017, CAST(floor(m.dec_2017 * 1800) AS BIGINT) AS zone_two,
                          CASE WHEN h.in_new_reduction THEN h.plx ELSE h.plx_1997 END AS hip_work_plx,
                          CASE WHEN h.in_new_reduction THEN h.e_plx ELSE h.e_plx_1997 END AS hip_work_e_plx
                   FROM hip_raw AS h LEFT JOIN moved AS m USING (hip)""")
    con.unregister("moved")
    claimed_twice, wider = match_hipparcos(con)
    summary["hipparcos_stars"] = one(con, "SELECT COUNT(*) FROM hip")
    summary["hipparcos_stars_only_in_1997_catalogue"] = one(con, "SELECT COUNT(*) FROM hip WHERE NOT in_new_reduction")
    summary["hipparcos_gaia_records_claimed_twice"] = claimed_twice
    summary["hipparcos_variables_matched_wider"] = wider
    # Steps 2 and 3: which records are usable, and which one wins (recipe.better_record): a record with a measured
    # placement wins over one without, as before ticket #15; then, since #99 far stars, the record whose parallax is the
    # larger multiple of its allowed error, among records with a positive parallax (before: the smaller allowed error).
    con.execute(f"""
        CREATE OR REPLACE TABLE hip_o AS
        WITH o AS (
            SELECT h.* EXCLUDE (zone_two),
                   COALESCE(h.vmag < {NAKED_EYE_V}, false) AS naked_eye,
                   COALESCE(h.plx >= 20 * h.e_plx, false) AS hipparcos_usable,
                   COALESCE(h.hip_work_plx > 0 AND h.hip_work_e_plx > 0 AND h.ra_2017 IS NOT NULL, false) AS hipparcos_placeable,
                   2 * h.hip_work_e_plx AS hipparcos_allowed_error,
                   m.source_id AS gaia_source_id, m.separation_arcsec AS gaia_separation_arcsec,
                   s.phot_g_mean_mag AS gaia_g, s.parallax AS gaia_parallax, s.parallax_error AS gaia_parallax_error,
                   s.bias AS gaia_bias, s.parallax_from AS gaia_parallax_from, s.astrometry_origin AS gaia_astrometry_origin,
                   s.ruwe AS gaia_ruwe, COALESCE(s.measured, false) AS gaia_usable, COALESCE(s.placeable, false) AS gaia_placeable,
                   s.allowed_error AS gaia_allowed_error
            FROM hip AS h LEFT JOIN hip_match AS m USING (hip) LEFT JOIN star AS s ON s.source_id = m.source_id)
        SELECT * FROM o""")
    o = con.execute("""SELECT hip, gaia_usable, hipparcos_usable,
                              CASE WHEN gaia_placeable THEN (gaia_parallax - gaia_bias) / gaia_allowed_error END AS gaia_ratio,
                              CASE WHEN hipparcos_placeable THEN hip_work_plx / hipparcos_allowed_error END AS hip_ratio
                       FROM hip_o""").fetchnumpy()
    nan = lambda c: np.asarray(o[c].filled(np.nan) if hasattr(o[c], "filled") else o[c], float)
    drawn = R.better_record(o["gaia_usable"], nan("gaia_ratio"), o["hipparcos_usable"], nan("hip_ratio"))
    con.register("choice", pa.table({"hip": np.asarray(o["hip"]), "drawn_from": drawn.astype(str)}))
    con.execute("""CREATE OR REPLACE TABLE hip_object AS
                   SELECT o.*, c.drawn_from,
                          CASE c.drawn_from WHEN 'gaia' THEN o.gaia_usable WHEN 'hipparcos' THEN o.hipparcos_usable ELSE false END
                              AS measured_placement
                   FROM hip_o AS o JOIN choice AS c USING (hip)""")
    con.unregister("choice")
    # what the new rule changed, against the old one (the smaller allowed error)
    summary["hipparcos_record_changed_by_better_parallax"] = one(con, """
        SELECT COUNT(*) FROM hip_object WHERE drawn_from <> CASE
            WHEN gaia_usable AND hipparcos_usable THEN CASE WHEN gaia_allowed_error <= hipparcos_allowed_error THEN 'gaia' ELSE 'hipparcos' END
            WHEN gaia_usable THEN 'gaia' WHEN hipparcos_usable THEN 'hipparcos'
            WHEN gaia_placeable AND hipparcos_placeable THEN CASE WHEN gaia_allowed_error <= hipparcos_allowed_error THEN 'gaia' ELSE 'hipparcos' END
            WHEN gaia_placeable THEN 'gaia' WHEN hipparcos_placeable THEN 'hipparcos' ELSE 'neither' END""")
    con.execute("ALTER TABLE star ADD COLUMN hip INTEGER")
    con.execute("ALTER TABLE star ADD COLUMN hip_drawn_from VARCHAR")
    con.execute("ALTER TABLE star ADD COLUMN hip_naked_eye BOOLEAN")
    con.execute("""UPDATE star SET hip = o.hip, hip_drawn_from = o.drawn_from, hip_naked_eye = o.naked_eye
                   FROM hip_object AS o WHERE star.source_id = o.gaia_source_id""")
    # Which catalogue gives a measured placement ('neither' = no measured placement), and which is drawn.
    measured_from = "CASE WHEN measured_placement THEN drawn_from ELSE 'neither' END"
    summary["hipparcos_all"] = dict(con.execute(f"SELECT {measured_from}, COUNT(*) FROM hip_object GROUP BY 1").fetchall())
    summary["hipparcos_naked_eye"] = dict(con.execute(
        f"SELECT {measured_from}, COUNT(*) FROM hip_object WHERE naked_eye GROUP BY 1").fetchall())
    summary["hipparcos_all_drawn_from"] = dict(con.execute("SELECT drawn_from, COUNT(*) FROM hip_object GROUP BY 1").fetchall())
    summary["hipparcos_naked_eye_drawn_from"] = dict(con.execute(
        "SELECT drawn_from, COUNT(*) FROM hip_object WHERE naked_eye GROUP BY 1").fetchall())
    summary["hipparcos_naked_eye_stars"] = one(con, "SELECT COUNT(*) FROM hip_object WHERE naked_eye")
    summary["hipparcos_naked_eye_with_gaia_record"] = one(
        con, "SELECT COUNT(*) FROM hip_object WHERE naked_eye AND gaia_source_id IS NOT NULL")
    summary["hipparcos_naked_eye_with_gaia_parallax"] = one(
        con, "SELECT COUNT(*) FROM hip_object WHERE naked_eye AND gaia_parallax IS NOT NULL")

    step("recipe over the Gaia stars drawn")
    published = """source_id, hip, ra, dec, ra_error, dec_error, parallax, parallax_error, pmra, pmdec, pmra_error,
                   pmdec_error, tentative_parallax_bias, astrometry_origin, astrometric_params, unreliable_astrometry,
                   ruwe, pseudocolour, phot_g_mean_mag, phot_bp_mean_mag, phot_rp_mean_mag, bp_rp,
                   phot_g_mean_flux_over_error, phot_bp_mean_flux_over_error, phot_rp_mean_flux_over_error,
                   unreliable_g_photometry, g_photometry_origin, colour_origin, phot_variable_flag,
                   radial_velocity, radial_velocity_error, teff, ag, ebpminrp,
                   parallax_from, bias, bias_from, allowed_error AS parallax_allowed_error,
                   allowed_error / (parallax - bias) AS allowed_relative_error, measured AS measured_placement"""
    drawn = f"""placeable AND duplicate_of IS NULL AND COALESCE(hip_drawn_from, 'gaia') = 'gaia'
                AND (phot_g_mean_mag < {G_LIMIT} OR hip IS NOT NULL)"""
    # #99 far stars: Bailer-Jones' estimates of the naked-eye stars that miss the bar (V below 6.5 needs G below 6.5)
    step("Bailer-Jones' estimates of the naked-eye stars without a measured placement")
    wanted = con.execute(f"""SELECT source_id FROM star WHERE {drawn} AND NOT measured
                                 AND (phot_g_mean_mag < {NAKED_EYE_V} OR COALESCE(hip_naked_eye, false))
                             UNION SELECT gaia_source_id FROM hip_object
                             WHERE drawn_from = 'hipparcos' AND naked_eye AND NOT measured_placement AND gaia_source_id IS NOT NULL""").fetchnumpy()["source_id"]
    files = bailer_jones(con, wanted)
    summary["naked_eye_estimates"] = dict(asked=len(wanted), files_read=files, found=one(con, "SELECT COUNT(*) FROM estimate"))
    naked = "COALESCE(hip_naked_eye, false) AS hip_naked_eye, est_pc, est_lo, est_hi"
    derive(con, f"SELECT 'Gaia DR4' AS catalogue, {published}, {naked} FROM star LEFT JOIN estimate USING (source_id) WHERE {drawn}",
           gaia_columns_placed, BUILD / "gaia_derived")

    step("recipe over the Hipparcos stars drawn")
    hip_published = """hip, gaia_source_id AS source_id, ra AS hip_ra, dec AS hip_dec, e_ra_rad AS hip_e_ra, e_de_rad AS hip_e_dec,
                       plx AS hip_plx, e_plx AS hip_e_plx, pm_ra AS hip_pm_ra, pm_de AS hip_pm_de, e_pm_ra AS hip_e_pm_ra,
                       e_pm_de AS hip_e_pm_de, sn AS hip_sn, hp_mag AS hip_hp_mag, e_hp_mag AS hip_e_hp_mag, b_v AS hip_b_v,
                       v_i AS hip_v_i, vmag AS hip_vmag, sptype AS hip_sptype, hd AS hip_hd, ccdm AS hip_ccdm,
                       multflag AS hip_multflag, plx_1997 AS hip_plx_1997, e_plx_1997 AS hip_e_plx_1997"""
    hip_catalogue = "CASE WHEN in_new_reduction THEN 'Hipparcos, new reduction' ELSE 'Hipparcos, 1997 catalogue' END"
    # Columns the recipe works on; dropped again before writing.
    working = "work_plx, work_e_plx, ra_2017, dec_2017, v_i, v_i_1997, vmag, hp_mag, hip_naked_eye, est_pc, est_lo, est_hi"
    derive(con, f"""SELECT {hip_catalogue} AS catalogue,
                           CASE WHEN in_new_reduction THEN 'hipparcos_newreduction' ELSE 'hipparcos_1997' END AS parallax_from,
                           {hip_published},
                           hipparcos_allowed_error AS parallax_allowed_error,
                           hipparcos_allowed_error / hip_work_plx AS allowed_relative_error, measured_placement,
                           hip_work_plx AS work_plx, hip_work_e_plx AS work_e_plx, ra_2017, dec_2017, v_i, v_i_1997, vmag,
                           COALESCE(hp_mag, hp_mag_1997) AS hp_mag, naked_eye AS hip_naked_eye, est_pc, est_lo, est_hi
                    FROM hip_object LEFT JOIN estimate ON estimate.source_id = hip_object.gaia_source_id
                    WHERE drawn_from = 'hipparcos'""", hipparcos_columns_placed, BUILD / "hip_derived")

    step(f"leave out stars placed more than {GALACTOCENTRIC_LIMIT_PC / 1000:.0f} kpc from the galactic centre; write data/stars")
    derived = f"read_parquet(['{BUILD}/gaia_derived/*.parquet', '{BUILD}/hip_derived/*.parquet'], union_by_name = true)"
    beyond = f"galactocentric_pc > {GALACTOCENTRIC_LIMIT_PC}"
    summary["left_out_beyond_25_kpc_from_galactic_centre"] = one(con, f"SELECT COUNT(*) FROM {derived} WHERE {beyond}")
    summary["left_out_beyond_25_kpc_from_galactic_centre_measured"] = one(
        con, f"SELECT COUNT(*) FROM {derived} WHERE {beyond} AND measured_placement")
    # Stars brighter than G 14 with no positive corrected parallax: Gaia records that no Hipparcos
    # record stands in for, and Hipparcos stars with neither record placeable and no such Gaia record.
    left = f"{bright} AND NOT placeable AND duplicate_of IS NULL AND COALESCE(hip_drawn_from, 'neither') = 'neither'"
    no_parallax = dict(zip(
        ("gaia_no_parallax_in_any_table", "gaia_no_bias_in_any_table", "gaia_corrected_parallax_not_positive"),
        con.execute(f"""SELECT COUNT(*) FILTER (WHERE parallax IS NULL),
                               COUNT(*) FILTER (WHERE parallax IS NOT NULL AND bias IS NULL),
                               COUNT(*) FILTER (WHERE parallax - bias <= 0) FROM star WHERE {left}""").fetchall()[0]))
    no_parallax["hipparcos_without_such_gaia_record"] = one(
        con, f"SELECT COUNT(*) FROM hip_object WHERE drawn_from = 'neither' AND (gaia_source_id IS NULL OR NOT COALESCE(gaia_g < {G_LIMIT}, false))")
    no_parallax["total"] = sum(no_parallax.values())
    summary["left_out_no_positive_parallax"] = no_parallax
    # #99 far stars: where the naked-eye stars that miss the bar are placed, and those left out
    summary["naked_eye_placement"] = dict(con.execute(
        f"SELECT placement, COUNT(*) FROM {derived} WHERE naked_eye AND NOT measured_placement GROUP BY 1 ORDER BY 1").fetchall())
    summary["placement"] = dict(con.execute(
        f"SELECT placement, COUNT(*) FROM {derived} WHERE NOT {beyond} GROUP BY 1 ORDER BY 1").fetchall())
    drop = f"({beyond} OR placement = 'left_out')"

    STARS.mkdir(parents=True, exist_ok=True)
    # Written beside the file and moved over it, so a reader never sees half a file.
    con.execute(f"""
        COPY (SELECT * EXCLUDE ({working}, galactocentric_pc) FROM {derived} WHERE NOT {drop} ORDER BY v_mag)
        TO '{STARS / 'stars.parquet.tmp'}' (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 500000)""")
    os.replace(STARS / "stars.parquet.tmp", STARS / "stars.parquet")
    con.execute(f"COPY (SELECT * FROM hip_object ORDER BY hip) TO '{STARS / 'hipparcos_objects.parquet'}' (FORMAT parquet, COMPRESSION zstd)")
    # Naked-eye stars that pass neither catalogue's bar (ticket #13): kept aside until ticket #15, then
    # drawn at their certainty, since #99 far stars by a parallax whose range has a far end, else at an
    # estimate (recipe.naked_eye_kind). The file lists them with their row in stars.parquet, and those not
    # drawn (no positive parallax in any record, or neither) with their Hipparcos values, their parallax,
    # no placement.
    extra = "gaia_g, gaia_parallax, gaia_parallax_error, gaia_bias, gaia_allowed_error, hipparcos_allowed_error"
    con.execute(f"""COPY (WITH k AS (SELECT * FROM hip_object WHERE naked_eye AND NOT measured_placement),
                               s AS (SELECT * FROM '{STARS / 'stars.parquet'}' WHERE hip IN (SELECT hip FROM k))
                          SELECT s.*, true AS drawn, {', '.join('k.' + c.strip() for c in extra.split(','))}
                          FROM s JOIN k USING (hip)
                          UNION ALL BY NAME
                          SELECT {hip_catalogue} AS catalogue, {hip_published}, false AS drawn, {extra},
                                 CASE WHEN drawn_from <> 'neither' THEN 'left_out' END AS placement,
                                 CASE drawn_from WHEN 'gaia' THEN gaia_parallax - gaia_bias WHEN 'hipparcos' THEN hip_work_plx END AS parallax_used
                          FROM k WHERE hip NOT IN (SELECT hip FROM s)
                          ORDER BY v_mag NULLS LAST, hip_vmag)
                    TO '{STARS / 'naked_eye_unmeasured.parquet'}' (FORMAT parquet, COMPRESSION zstd)""")
    summary["naked_eye_unmeasured"] = dict(zip(("stars", "drawn", "not_drawn"), con.execute(
        f"SELECT COUNT(*), COUNT(*) FILTER (WHERE drawn), COUNT(*) FILTER (WHERE NOT drawn) FROM '{STARS / 'naked_eye_unmeasured.parquet'}'").fetchall()[0]))

    file = f"'{STARS / 'stars.parquet'}'"
    summary["stars"] = one(con, f"SELECT COUNT(*) FROM {file}")
    summary["stars_by_catalogue"] = dict(con.execute(f"SELECT catalogue, COUNT(*) FROM {file} GROUP BY 1 ORDER BY 2 DESC").fetchall())
    summary["stars_with_measured_placement"] = one(con, f"SELECT COUNT(*) FROM {file} WHERE measured_placement")
    summary["stars_with_measured_placement_by_catalogue"] = dict(con.execute(
        f"SELECT catalogue, COUNT(*) FROM {file} WHERE measured_placement GROUP BY 1 ORDER BY 2 DESC").fetchall())
    steps = ", ".join(f"COUNT(*) FILTER (WHERE allowed_relative_error <= {s})" for s in CERTAINTY_STEPS)
    counts = con.execute(f"SELECT {steps}, COUNT(*) FROM {file}").fetchall()[0]
    summary["stars_by_certainty"] = {f"<= {round(100 * s)}%": n for s, n in zip(CERTAINTY_STEPS, counts)} | {"all": counts[-1]}
    # Stars within 10 percent that ticket #3's test keeps out of the measured set, so out of the default view.
    summary["within_10_percent_without_measured_placement"] = dict(zip(
        ("flagged_unreliable_astrometry", "fail_stated_error_test_otherwise"),
        con.execute(f"""SELECT COUNT(*) FILTER (WHERE COALESCE(unreliable_astrometry, false)),
                               COUNT(*) FILTER (WHERE NOT COALESCE(unreliable_astrometry, false))
                        FROM {file} WHERE allowed_relative_error <= 0.1 AND NOT measured_placement""").fetchall()[0]))
    summary["built"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    (STARS / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps(summary, indent=2))
    for leftover in ("tmp", "gaia_derived", "hip_derived"):
        shutil.rmtree(BUILD / leftover, ignore_errors=True)


if __name__ == "__main__":
    if len(sys.argv) != 2 or sys.argv[1] not in ("prepare", "build", "clean"):
        sys.exit(__doc__)
    if sys.argv[1] == "clean":
        shutil.rmtree(BUILD, ignore_errors=True)
    else:
        prepare() if sys.argv[1] == "prepare" else build()
