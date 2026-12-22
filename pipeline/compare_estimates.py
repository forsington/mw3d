"""The two catalogues of distance estimates, checked on the thinned stars (ticket #99): Gaia DR4's
distance_gspphot and Bailer-Jones et al. 2021's photogeometric distance.

    uv run compare_estimates.py     # after the steps of build_sample.py, fetch_bailer_jones.py included

Prints, as Markdown tables:
1. against the stars with a measured placement: the estimate over the parallax distance, by distance and by G
2. how often the parallax distance lies inside the estimate's bounds
3. the stars without a measured placement: one estimate over the other, by G
4. toward the galactic centre, off the plane: where each catalogue puts its stars along the line of sight
5. the parallaxes of the stars without a measured placement, taken together: one such parallax says
   little, the mean of many says how far the group is, and so which catalogue has the group right
Writes data/sample-1.4/work/compare.parquet, the table the numbers are counted from, and thinned_lb.parquet beside it.
"""
import re

import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

import build_stars as B
import recipe as R
from build_sample import FETCHED, WORK, database

KPC = (0, 0.5, 1, 2, 3, 5, 8, 100)                 # bins of the parallax distance
G = (0, 13, 15, 17, 19, 30)                        # bins of G
ALONG = (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 1000)   # bins along the line of sight toward the centre, kpc
CATALOGUES = (("GSP-Phot", "gsp"), ("Bailer-Jones", "bj"))


def table(con, title, header, sql):
    print(f"\n**{title}**\n\n| " + " | ".join(header) + " |\n|" + "---|" * len(header))
    for row in con.execute(sql).fetchall():
        print("| " + " | ".join(cell(v) for v in row) + " |")


def cell(v):
    """A count with commas, a distance in whole pc, a ratio or a share to three figures; a bin without its sort number."""
    if v is None:
        return ""
    if isinstance(v, str):
        return re.sub(r"^\d+ ", "", v)
    if isinstance(v, int) or abs(v) >= 100:
        return f"{v:,.0f}"
    return f"{v:.3g}"


def bins(column, edges, unit=""):
    return "CASE " + " ".join(f"WHEN {column} < {hi} THEN '{i} {lo:g} to {hi:g}{unit}'"
                              for i, (lo, hi) in enumerate(zip(edges, edges[1:]))) + " ELSE '9 not given' END"


if __name__ == "__main__":
    con = database()
    thinned = f"'{WORK / 'thinned.parquet'}'"
    # Galactic longitude and latitude, by the recipe's own rotation.
    sky = pq.read_table(WORK / "thinned.parquet", columns=["source_id", "ra", "dec"])
    unit = R.placement(sky.column("ra").to_numpy(), sky.column("dec").to_numpy(), 1.0)
    pq.write_table(pa.table({"source_id": sky.column("source_id"), "l": np.degrees(np.arctan2(unit[:, 1], unit[:, 0])) % 360,
                             "b": np.degrees(np.arcsin(unit[:, 2]))}), WORK / "thinned_lb.parquet")
    del sky, unit
    # One join at a time, into a database on disk: the four tables at once do not fit in memory.
    work = WORK / "compare.duckdb"
    work.unlink(missing_ok=True)
    con.execute(f"ATTACH '{work}' AS work")
    con.execute("USE work")
    con.execute(f"""
        CREATE TABLE star AS
        WITH twin AS (SELECT source_id, tentative_parallax_bias AS twin_bias
                      FROM read_parquet('{FETCHED}/all_source_astrometry/*.parquet')
                      WHERE tentative_parallax_bias IS NOT NULL
                      QUALIFY ROW_NUMBER() OVER (PARTITION BY source_id ORDER BY parallax_error) = 1),
             star AS (SELECT g.source_id, g.parallax, g.parallax_error, g.tentative_parallax_bias, g.unreliable_astrometry,
                             g.astrometry_origin, g.ruwe, g.phot_g_mean_mag, g.bp_rp, g.distance_gspphot,
                             COALESCE(g.tentative_parallax_bias, t.twin_bias) AS bias,
                             {B.STATED_ERROR_TEST} AS passes_stated_error_test, {B.ALLOWED_ERROR} AS allowed_error
                      FROM {thinned} AS g LEFT JOIN twin AS t USING (source_id))
        SELECT source_id, phot_g_mean_mag AS g, bp_rp,
               COALESCE(passes_stated_error_test AND {B.ALLOWED_ERROR_TEST}, false) AS measured,
               parallax - bias AS plx, parallax_error AS plx_error, 1000 / (parallax - bias) AS plx_pc,
               distance_gspphot AS gsp
        FROM star WHERE bias IS NOT NULL AND parallax IS NOT NULL""")   # a corrected parallax of either sign, for table 5
    con.execute(f"CREATE TABLE with_sky AS SELECT * FROM star JOIN '{WORK / 'thinned_lb.parquet'}' USING (source_id)")
    con.execute(f"""CREATE TABLE with_bounds AS
                    SELECT s.*, a.distance_gspphot_lower AS gsp_lo, a.distance_gspphot_upper AS gsp_hi
                    FROM with_sky AS s LEFT JOIN '{WORK / 'thinned_ap.parquet'}' AS a USING (source_id)""")
    con.execute(f"""COPY (SELECT s.*, e.r_med_photogeo AS bj, e.r_lo_photogeo AS bj_lo, e.r_hi_photogeo AS bj_hi, e.r_med_geo AS bj_geo
                          FROM with_bounds AS s LEFT JOIN '{WORK / 'bailer_jones.parquet'}' AS e USING (source_id))
                    TO '{WORK / 'compare.parquet'}' (FORMAT parquet, COMPRESSION zstd)""")
    con.execute("USE memory")
    con.execute("DETACH work")
    work.unlink()
    every = f"'{WORK / 'compare.parquet'}'"
    c = f"(SELECT * FROM {every} WHERE plx > 0)"      # the stars the atlas can place
    table(con, "The thinned stars with a positive corrected parallax", ["stars", "measured", "with GSP-Phot", "with Bailer-Jones", "with both"],
          f"SELECT COUNT(*), COUNT(*) FILTER (measured), COUNT(gsp), COUNT(bj), COUNT(*) FILTER (gsp IS NOT NULL AND bj IS NOT NULL) FROM {c}")
    table(con, "The measured stars", ["measured", "with GSP-Phot", "with Bailer-Jones", "with both"],
          f"SELECT COUNT(*), COUNT(gsp), COUNT(bj), COUNT(*) FILTER (gsp IS NOT NULL AND bj IS NOT NULL) FROM {c} WHERE measured")

    for by, column, edges, suffix in (("parallax distance", "plx_pc / 1000", KPC, " kpc"), ("G", "g", G, "")):
        for name, e in CATALOGUES:
            table(con, f"{name} over the parallax distance, measured stars, by {by}",
                  [by, "stars", "median", "16%", "84%", "more than 20% off", "parallax distance inside the bounds", "below them", "above them",
                   "bounds, half width over estimate"],
                  f"""SELECT COALESCE({bins(column, edges, suffix)}, 'all') AS bin, COUNT(*), median({e} / plx_pc),
                             quantile_cont({e} / plx_pc, 0.16), quantile_cont({e} / plx_pc, 0.84),
                             AVG(CAST(abs({e} / plx_pc - 1) > 0.2 AS DOUBLE)),
                             AVG(CAST(plx_pc BETWEEN {e}_lo AND {e}_hi AS DOUBLE)), AVG(CAST(plx_pc < {e}_lo AS DOUBLE)),
                             AVG(CAST(plx_pc > {e}_hi AS DOUBLE)), median(({e}_hi - {e}_lo) / 2 / {e})
                      FROM {c} WHERE measured AND {e} IS NOT NULL GROUP BY ROLLUP ({bins(column, edges, suffix)}) ORDER BY 1""")

    table(con, "Stars without a measured placement that have both estimates: GSP-Phot over Bailer-Jones, by G",
          ["G", "stars", "median GSP-Phot, pc", "median Bailer-Jones, pc", "median of the ratio", "16%", "84%",
           "GSP-Phot under half of Bailer-Jones", "bounds overlap"],
          f"""SELECT {bins('g', G)} AS bin, COUNT(*), median(gsp), median(bj), median(gsp / bj), quantile_cont(gsp / bj, 0.16),
                     quantile_cont(gsp / bj, 0.84), AVG(CAST(gsp < bj / 2 AS DOUBLE)),
                     AVG(CAST(gsp_lo <= bj_hi AND bj_lo <= gsp_hi AS DOUBLE))
              FROM {c} WHERE NOT measured AND gsp IS NOT NULL AND bj IS NOT NULL GROUP BY ALL ORDER BY 1""")
    table(con, "The same, by the Bailer-Jones distance", ["Bailer-Jones", "stars", "median GSP-Phot, pc", "median of the ratio", "16%", "84%"],
          f"""SELECT {bins('bj / 1000', KPC, ' kpc')} AS bin, COUNT(*), median(gsp), median(gsp / bj), quantile_cont(gsp / bj, 0.16),
                     quantile_cont(gsp / bj, 0.84)
              FROM {c} WHERE NOT measured AND gsp IS NOT NULL AND bj IS NOT NULL GROUP BY ALL ORDER BY 1""")

    # Toward the galactic centre, off the plane where the bulge shows through the dust.
    centre = "(l < 5 OR l > 355) AND abs(b) BETWEEN 2 AND 5"
    for name, e in CATALOGUES + (("Parallax alone (measured stars)", "plx_pc"),):
        where = f"{centre} AND {e} IS NOT NULL" + (" AND measured" if e == "plx_pc" else " AND NOT measured")
        table(con, f"Toward the centre (within 5 degrees in longitude, 2 to 5 degrees off the plane): {name}",
              ["G", "stars", "10%", "25%", "median, pc", "75%", "90%", "nearer than 4 kpc", "6 to 10 kpc", "beyond 10 kpc"],
              f"""SELECT COALESCE({bins('g', (0, 16, 18, 30))}, 'all') AS bin, COUNT(*), quantile_cont({e}, 0.1), quantile_cont({e}, 0.25),
                         median({e}), quantile_cont({e}, 0.75), quantile_cont({e}, 0.9), AVG(CAST({e} < 4000 AS DOUBLE)),
                         AVG(CAST({e} BETWEEN 6000 AND 10000 AS DOUBLE)), AVG(CAST({e} > 10000 AS DOUBLE))
                  FROM {c} WHERE {where} GROUP BY ROLLUP ({bins('g', (0, 16, 18, 30))}) ORDER BY 1""")
    table(con, "Toward the centre: stars without a measured placement along the line of sight, share in each stretch",
          ["distance", "GSP-Phot", "Bailer-Jones", "GSP-Phot, stars with both", "Bailer-Jones, stars with both"],
          f"""WITH w AS (SELECT * FROM {c} WHERE {centre} AND NOT measured),
                   h AS (SELECT {bins('gsp / 1000', ALONG, ' kpc')} AS bin, COUNT(*) AS n, COUNT(bj) AS n_both, 0 AS m, 0 AS m_both FROM w WHERE gsp IS NOT NULL GROUP BY 1
                         UNION ALL
                         SELECT {bins('bj / 1000', ALONG, ' kpc')}, 0, 0, COUNT(*), COUNT(gsp) FROM w WHERE bj IS NOT NULL GROUP BY 1)
              SELECT bin, SUM(n) / SUM(SUM(n)) OVER (), SUM(m) / SUM(SUM(m)) OVER (),
                     SUM(n_both) / SUM(SUM(n_both)) OVER (), SUM(m_both) / SUM(SUM(m_both)) OVER ()
              FROM h GROUP BY 1 ORDER BY CAST(split_part(bin, ' ', 1) AS INTEGER)""")

    # The mean parallax of a group, each star weighted by 1 / error squared, against the mean of 1000 / distance
    # with the same weights. Every star with a corrected parallax counts, negative ones too, or the mean would lean.
    both = "NOT measured AND gsp IS NOT NULL AND bj IS NOT NULL"
    weigh = lambda value: f"SUM(({value}) / pow(plx_error, 2)) / SUM(1 / pow(plx_error, 2))"      # noqa: E731
    means = f"COUNT(*), {weigh('plx')}, sqrt(1 / SUM(1 / pow(plx_error, 2))), {weigh('1000 / gsp')}, {weigh('1000 / bj')}"
    header = ["stars", "mean parallax, mas", "its error", "GSP-Phot says", "Bailer-Jones says"]
    stretch = (0, 2, 4, 6, 10, 1000)
    for where, place in ((both, "all sky"), (f"{both} AND {centre}", "toward the centre")):
        table(con, f"Mean parallax of the stars without a measured placement, {place}, by G", ["G"] + header,
              f"SELECT {bins('g', G)} AS bin, {means} FROM {every} WHERE {where} GROUP BY 1 ORDER BY 1")
        for name, e in CATALOGUES:
            table(con, f"The same, {place}, by where {name} puts the star", [name] + header,
                  f"SELECT {bins(e + ' / 1000', stretch, ' kpc')} AS bin, {means} FROM {every} WHERE {where} GROUP BY 1 ORDER BY 1")
