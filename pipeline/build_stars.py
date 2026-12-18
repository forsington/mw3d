"""Turn the fetched catalogue rows into the atlas's stars.

    uv run build_stars.py prepare    # repair binaries; list the stars that still lack a bias value
    uv run fetch_bulk.py all_source_astrometry
    uv run build_stars.py build      # cut, duplicates, Hipparcos merge, recipe -> data/stars/
    uv run build_stars.py clean      # after checks.py: delete data/build (9 GB); prepare + build recreate it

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
              bias correction's own uncertainty. Stars brighter than G = 14 are drawn.
  duplicates  rows within 120 mas of each other are one object (ESA's known issues); the row
              with the smaller parallax error stays.
  merge       one record per star across Gaia and Hipparcos (ticket #5).
  recipe      recipe.py: distance, placement, colour, brightness (ticket #4).

Output, in data/stars/:

  stars.parquet                 one row per star drawn, brightest first
  hipparcos_objects.parquet     every Hipparcos star: its Gaia record if any, and which one is drawn
  naked_eye_unmeasured.parquet  naked-eye stars that pass neither catalogue's bar; not in
                                stars.parquet, kept for ticket #13, each placed by the better of
                                its two parallaxes where it has one
  summary.json                  the counts
"""
import json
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
BUILD = DATA / "build"
STARS = DATA / "stars"

G_LIMIT = 14.0                 # ticket #3
NAKED_EYE_V = 6.5              # ticket #5
SUN_TEMPERATURE = 5772.0       # for a star with no colour at all (ticket #4)
SUN_COLOUR = 0.82              # BP-RP of the Sun, used with it

BIAS_FLOOR_MAS = R.BIAS_FLOOR_MAS   # ticket #14

# The error a parallax is allowed for, in mas: ESA says DR4's stated errors are too small by up
# to 1.3, and a poor single-star fit doubles the real scatter (ticket #3); the bias correction is
# itself uncertain by about 7 microarcseconds, added in quadrature (ticket #14).
ALLOWED_ERROR = f"""sqrt(pow((CASE WHEN astrometry_origin = 'all_source_astrometry' AND ruwe >= 1.4 THEN 2.6 ELSE 1.3 END)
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

# Angle between two nearby directions, in arcseconds.
SEPARATION = """(3600 * sqrt(pow((((a.ra - b.ra + 540) % 360) - 180) * cos(radians(a.dec)), 2)
                            + pow(a.dec - b.dec, 2)))"""


def database():
    BUILD.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect(str(BUILD / "work.duckdb"))
    con.execute("SET memory_limit = '6GB'")
    con.execute("SET threads = 8")
    con.execute(f"SET temp_directory = '{BUILD / 'tmp'}'")
    con.execute("SET preserve_insertion_order = false")
    return con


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
        FROM read_parquet('{DATA}/gaia_source/*.parquet') AS g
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
    print(f"  {one(con, f"SELECT COUNT(*) FROM '{BUILD / 'needs_bias.parquet'}'"):,} stars; "
          f"next: uv run fetch_bulk.py all_source_astrometry")


# ----------------------------------------------------------------------------------------- build

def gaia_columns(batch):
    """The recipe on one batch of Gaia rows (a dict of numpy columns). Returns the derived columns."""
    plx, err, bias = batch["parallax"], batch["parallax_error"], batch["bias"]
    distance = R.distance_pc(plx, bias)
    xyz = R.placement(batch["ra"], batch["dec"], distance)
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
        distance_near_pc=1000.0 / (plx - bias + err), distance_far_pc=1000.0 / (plx - bias - err),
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
        colour_index=colour.astype(np.float32), colour_from=colour_from,
        temperature_k=temperature.astype(np.float32),
        v_mag=v.astype(np.float32), v_from=v_from,
        abs_mag_v=R.absolute_mag(v, distance).astype(np.float32),
        parallax_used=plx.astype(float), ra_used=batch["ra_2017"], dec_used=batch["dec_2017"])


def derive(con, sql, columns_of, out_dir, rows_per_batch=1_000_000):
    """Run the recipe over a query's rows, batch by batch, writing Parquet parts."""
    shutil.rmtree(out_dir, ignore_errors=True)
    out_dir.mkdir(parents=True)
    reader = con.sql(sql).to_arrow_reader(rows_per_batch)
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


def build():
    con = database()
    summary = {}

    step("bias: gaia_source's column, else the same star's value in all_source_astrometry")
    con.execute(f"""
        CREATE OR REPLACE TABLE twin AS
        SELECT source_id, tentative_parallax_bias AS twin_bias, parallax AS twin_parallax
        FROM read_parquet('{DATA}/all_source_astrometry/*.parquet')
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
    # Usable = a measured placement: passes both tests.
    con.execute("ALTER TABLE star ADD COLUMN usable BOOLEAN")
    con.execute(f"UPDATE star SET usable = COALESCE(passes_stated_error_test AND {ALLOWED_ERROR_TEST}, false)")
    summary["gaia_measured_any_brightness"] = one(con, "SELECT COUNT(*) FROM star WHERE usable")
    summary["gaia_measured_g14"] = one(con, f"SELECT COUNT(*) FROM star WHERE usable AND {bright}")
    summary["gaia_measured_g14_from_gaia_source"] = one(
        con, f"SELECT COUNT(*) FROM star WHERE usable AND {bright} AND parallax_from = 'gaia_source'")
    summary["gaia_measured_g14_repaired_binaries"] = one(
        con, f"SELECT COUNT(*) FROM star WHERE usable AND {bright} AND parallax_from <> 'gaia_source'")
    summary["bias_from"] = dict(con.execute(
        f"SELECT bias_from, COUNT(*) FROM star WHERE usable AND {bright} GROUP BY 1").fetchall())

    step("duplicates: rows within 120 mas are one object; the smaller parallax error stays")
    con.execute(f"""
        CREATE OR REPLACE TABLE duplicate AS
        WITH c AS (SELECT source_id, ra, dec, parallax_error, zone_half FROM star WHERE usable),
        pair AS (
            SELECT a.source_id AS first, b.source_id AS second, a.parallax_error AS first_error,
                   b.parallax_error AS second_error, {SEPARATION} AS separation_arcsec
            FROM c AS a CROSS JOIN (VALUES (-1), (0), (1)) AS k(d)
            JOIN c AS b ON b.zone_half = a.zone_half + k.d
            WHERE a.source_id < b.source_id AND {SEPARATION} < 0.120)
        SELECT CASE WHEN first_error <= second_error THEN second ELSE first END AS source_id,
               CASE WHEN first_error <= second_error THEN first ELSE second END AS kept_source_id,
               separation_arcsec
        FROM pair""")
    con.execute("ALTER TABLE star ADD COLUMN duplicate_of BIGINT")
    con.execute("""UPDATE star SET duplicate_of = d.kept_source_id
                   FROM (SELECT source_id, MIN(kept_source_id) AS kept_source_id FROM duplicate GROUP BY 1) AS d
                   WHERE star.source_id = d.source_id""")
    summary["duplicate_rows_dropped_any_brightness"] = one(con, "SELECT COUNT(*) FROM star WHERE duplicate_of IS NOT NULL")
    summary["duplicate_rows_dropped_g14"] = one(
        con, f"SELECT COUNT(*) FROM star WHERE duplicate_of IS NOT NULL AND phot_g_mean_mag < {G_LIMIT}")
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
    # stars). They have no new-reduction parallax, so Hipparcos cannot place them; they are kept so
    # that their Gaia record, if any, carries the Hipparcos number, and so that none goes missing.
    moved = con.execute("""SELECT hip, COALESCE(ra, ra_1997) AS ra, COALESCE(dec, dec_1997) AS dec,
                                  COALESCE(pm_ra, pm_ra_1997, 0) AS pm_ra, COALESCE(pm_de, pm_de_1997, 0) AS pm_de
                           FROM hip_raw WHERE COALESCE(ra, ra_1997) IS NOT NULL AND COALESCE(dec, dec_1997) IS NOT NULL""").fetchnumpy()
    ra_2017, dec_2017 = R.propagate(moved["ra"], moved["dec"], moved["pm_ra"], moved["pm_de"])
    con.register("moved", pa.table({"hip": moved["hip"], "ra_2017": ra_2017, "dec_2017": dec_2017}))
    con.execute("""CREATE OR REPLACE TABLE hip AS
                   SELECT h.*, m.ra_2017, m.dec_2017, CAST(floor(m.dec_2017 * 1800) AS BIGINT) AS zone_two
                   FROM hip_raw AS h LEFT JOIN moved AS m USING (hip)""")
    con.unregister("moved")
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
    summary["hipparcos_stars"] = one(con, "SELECT COUNT(*) FROM hip")
    summary["hipparcos_stars_only_in_1997_catalogue"] = one(con, "SELECT COUNT(*) FROM hip WHERE NOT in_new_reduction")
    summary["hipparcos_gaia_records_claimed_twice"] = one(con, "SELECT COUNT(*) FROM hip_match WHERE claim > 1")
    con.execute("DELETE FROM hip_match WHERE claim > 1")
    # Steps 2 and 3: which records are usable, and which one wins.
    con.execute(f"""
        CREATE OR REPLACE TABLE hip_object AS
        SELECT h.* EXCLUDE (zone_two),
               COALESCE(h.vmag < {NAKED_EYE_V}, false) AS naked_eye,
               COALESCE(h.plx >= 20 * h.e_plx, false) AS hipparcos_usable,
               2 * h.e_plx AS hipparcos_allowed_error,
               m.source_id AS gaia_source_id, m.separation_arcsec AS gaia_separation_arcsec,
               s.phot_g_mean_mag AS gaia_g, s.parallax AS gaia_parallax, s.parallax_error AS gaia_parallax_error,
               s.bias AS gaia_bias, s.parallax_from AS gaia_parallax_from, s.astrometry_origin AS gaia_astrometry_origin,
               s.ruwe AS gaia_ruwe, COALESCE(s.usable, false) AS gaia_usable, s.allowed_error AS gaia_allowed_error,
               CASE WHEN COALESCE(s.usable, false) AND COALESCE(h.plx >= 20 * h.e_plx, false)
                         THEN CASE WHEN s.allowed_error <= 2 * h.e_plx THEN 'gaia' ELSE 'hipparcos' END
                    WHEN COALESCE(s.usable, false) THEN 'gaia'
                    WHEN COALESCE(h.plx >= 20 * h.e_plx, false) THEN 'hipparcos'
                    ELSE 'neither' END AS drawn_from
        FROM hip AS h LEFT JOIN hip_match AS m USING (hip) LEFT JOIN star AS s ON s.source_id = m.source_id""")
    con.execute("ALTER TABLE star ADD COLUMN hip INTEGER")
    con.execute("ALTER TABLE star ADD COLUMN hip_drawn_from VARCHAR")
    con.execute("""UPDATE star SET hip = o.hip, hip_drawn_from = o.drawn_from
                   FROM hip_object AS o WHERE star.source_id = o.gaia_source_id""")
    summary["hipparcos_all"] = dict(con.execute("SELECT drawn_from, COUNT(*) FROM hip_object GROUP BY 1").fetchall())
    summary["hipparcos_naked_eye"] = dict(con.execute(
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
                   parallax_from, bias, bias_from, allowed_error AS parallax_allowed_error"""
    drawn = f"""usable AND duplicate_of IS NULL AND COALESCE(hip_drawn_from, 'gaia') = 'gaia'
                AND (phot_g_mean_mag < {G_LIMIT} OR hip IS NOT NULL)"""
    summary["stars_from_gaia"] = derive(
        con, f"SELECT 'Gaia DR4' AS catalogue, {published} FROM star WHERE {drawn}", gaia_columns, BUILD / "gaia_derived")

    step("recipe over the Hipparcos stars drawn")
    hip_published = """hip, gaia_source_id AS source_id, ra AS hip_ra, dec AS hip_dec, e_ra_rad AS hip_e_ra, e_de_rad AS hip_e_dec,
                       plx AS hip_plx, e_plx AS hip_e_plx, pm_ra AS hip_pm_ra, pm_de AS hip_pm_de, e_pm_ra AS hip_e_pm_ra,
                       e_pm_de AS hip_e_pm_de, sn AS hip_sn, hp_mag AS hip_hp_mag, e_hp_mag AS hip_e_hp_mag, b_v AS hip_b_v,
                       v_i AS hip_v_i, vmag AS hip_vmag, sptype AS hip_sptype, hd AS hip_hd, ccdm AS hip_ccdm,
                       multflag AS hip_multflag"""
    # Columns the recipe works on; dropped again before writing.
    working = "work_plx, work_e_plx, ra_2017, dec_2017, v_i, v_i_1997, vmag, hp_mag"
    summary["stars_from_hipparcos"] = derive(
        con, f"""SELECT 'Hipparcos, new reduction' AS catalogue, 'hipparcos_newreduction' AS parallax_from, {hip_published},
                        2 * e_plx AS parallax_allowed_error,
                        plx AS work_plx, e_plx AS work_e_plx, ra_2017, dec_2017, v_i, v_i_1997, vmag, hp_mag
                 FROM hip_object WHERE drawn_from = 'hipparcos'""", hipparcos_columns, BUILD / "hip_derived")

    step("naked-eye stars that pass neither bar: kept aside for ticket #13")
    # Not drawn. Each gets the better of its two parallaxes (the larger parallax over allowed error), so
    # that whichever way ticket #13 goes there is a placement to mark as uncertain.
    summary["naked_eye_unmeasured"] = derive(
        con, f"""WITH o AS (
                     SELECT *, COALESCE(plx, plx_1997) AS h_plx, COALESCE(e_plx, e_plx_1997) AS h_err,
                            gaia_parallax - gaia_bias AS g_plx
                     FROM hip_object WHERE drawn_from = 'neither' AND naked_eye),
                 p AS (
                     SELECT *, COALESCE(g_plx > 0 AND gaia_allowed_error > 0
                                        AND (NOT COALESCE(h_plx > 0, false) OR g_plx / gaia_allowed_error > h_plx / (2 * h_err)),
                                        false) AS use_gaia
                     FROM o)
                 SELECT CASE WHEN in_new_reduction THEN 'Hipparcos, new reduction' ELSE 'Hipparcos, 1997 catalogue' END AS catalogue,
                        CASE WHEN use_gaia THEN gaia_parallax_from WHEN in_new_reduction THEN 'hipparcos_newreduction'
                             ELSE 'hipparcos_1997' END AS parallax_from,
                        {hip_published},
                        plx_1997 AS hip_plx_1997, e_plx_1997 AS hip_e_plx_1997,
                        gaia_g, gaia_parallax, gaia_parallax_error, gaia_bias, gaia_allowed_error, hipparcos_allowed_error,
                        CASE WHEN use_gaia THEN gaia_allowed_error / g_plx ELSE 2 * h_err / h_plx END AS allowed_relative_error,
                        CASE WHEN use_gaia THEN g_plx ELSE h_plx END AS work_plx,
                        CASE WHEN use_gaia THEN gaia_parallax_error ELSE h_err END AS work_e_plx,
                        ra_2017, dec_2017, v_i, v_i_1997, vmag, COALESCE(hp_mag, hp_mag_1997) AS hp_mag
                 FROM p WHERE (CASE WHEN use_gaia THEN g_plx ELSE h_plx END) > 0 AND ra_2017 IS NOT NULL""",
        hipparcos_columns, BUILD / "unmeasured_derived")
    summary["naked_eye_neither"] = one(con, "SELECT COUNT(*) FROM hip_object WHERE drawn_from = 'neither' AND naked_eye")

    step("write data/stars")
    STARS.mkdir(parents=True, exist_ok=True)
    con.execute(f"""
        COPY (SELECT * EXCLUDE ({working})
              FROM read_parquet(['{BUILD}/gaia_derived/*.parquet', '{BUILD}/hip_derived/*.parquet'], union_by_name = true)
              ORDER BY v_mag)
        TO '{STARS / 'stars.parquet'}' (FORMAT parquet, COMPRESSION zstd, ROW_GROUP_SIZE 500000)""")
    con.execute(f"COPY (SELECT * FROM hip_object ORDER BY hip) TO '{STARS / 'hipparcos_objects.parquet'}' (FORMAT parquet, COMPRESSION zstd)")
    # The kept-aside list holds every naked-eye star that passes neither bar. A few have no positive
    # parallax in any record and so no placement at all; they are listed with empty placement columns.
    con.execute(f"""COPY (SELECT * EXCLUDE ({working}) FROM read_parquet('{BUILD}/unmeasured_derived/*.parquet')
                          UNION ALL BY NAME
                          SELECT CASE WHEN in_new_reduction THEN 'Hipparcos, new reduction' ELSE 'Hipparcos, 1997 catalogue' END AS catalogue,
                                 {hip_published}, plx_1997 AS hip_plx_1997, e_plx_1997 AS hip_e_plx_1997,
                                 gaia_g, gaia_parallax, gaia_parallax_error, gaia_bias, gaia_allowed_error, hipparcos_allowed_error
                          FROM hip_object
                          WHERE drawn_from = 'neither' AND naked_eye
                            AND hip NOT IN (SELECT hip FROM read_parquet('{BUILD}/unmeasured_derived/*.parquet'))
                          ORDER BY v_mag NULLS LAST, hip_vmag)
                    TO '{STARS / 'naked_eye_unmeasured.parquet'}' (FORMAT parquet, COMPRESSION zstd)""")
    summary["naked_eye_neither_without_any_placement"] = one(
        con, f"SELECT COUNT(*) FROM '{STARS / 'naked_eye_unmeasured.parquet'}' WHERE x IS NULL")
    summary["stars"] = one(con, f"SELECT COUNT(*) FROM '{STARS / 'stars.parquet'}'")
    summary["stars_by_catalogue"] = dict(con.execute(
        f"SELECT catalogue, COUNT(*) FROM '{STARS / 'stars.parquet'}' GROUP BY 1").fetchall())
    summary["built"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    (STARS / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(json.dumps(summary, indent=2))
    for leftover in ("tmp", "gaia_derived", "hip_derived", "unmeasured_derived"):
        shutil.rmtree(BUILD / leftover, ignore_errors=True)


if __name__ == "__main__":
    if len(sys.argv) != 2 or sys.argv[1] not in ("prepare", "build", "clean"):
        sys.exit(__doc__)
    if sys.argv[1] == "clean":
        shutil.rmtree(BUILD, ignore_errors=True)
    else:
        prepare() if sys.argv[1] == "prepare" else build()
