"""The check table for the stars on disk. Run after build_stars.py.

    uv run checks.py

Prints one line per check and writes data/stars/checks.md. Exits non-zero if a check fails.
"Expected" values are from the research tickets (#3, #4, #5), which measured them against
the ESA archive or took them from the literature; none of them was produced by this pipeline.
"""
import json
import subprocess
import sys
from pathlib import Path

import duckdb
import numpy as np

import recipe as R

HERE = Path(__file__).resolve().parent
DATA = HERE.parent / "data"
STARS = DATA / "stars" / "stars.parquet"
HIP = DATA / "stars" / "hipparcos_objects.parquet"
UNMEASURED = DATA / "stars" / "naked_eye_unmeasured.parquet"
CDN = "https://cdn.gea.esac.esa.int/Gaia/gdr4"

results = []


def check(name, computed, expected, passed):
    results.append((name, str(computed), str(expected), "pass" if passed else "FAIL"))
    print(f"{'pass' if passed else 'FAIL'}  {name}: {computed}  (expected {expected})", flush=True)


def note(name, computed, expected):
    results.append((name, str(computed), str(expected), "noted"))
    print(f"note  {name}: {computed}  ({expected})", flush=True)


def manifest(table):
    """Files listed by ESA, files fetched, rows read."""
    listed = [line.split()[0].removeprefix("./")
              for line in (DATA / table / "_data_file_sizes.txt").read_text().splitlines() if line.strip()]
    records = {}
    for line in (DATA / table / "_manifest.jsonl").read_text().splitlines():
        record = json.loads(line)
        records[record["file"]] = record
    present = [f for f in listed if f in records and (DATA / table / f"{Path(f).stem}.parquet").exists()]
    return len(listed), len(present), sum(records[f]["rows_in"] for f in present), sum(records[f]["bytes_read"] for f in present)


def main():
    con = duckdb.connect()
    con.execute("SET memory_limit = '4GB'")
    con.execute("SET enable_external_file_cache = false")
    work = duckdb.connect(str(DATA / "build" / "work.duckdb"), read_only=True)
    work.execute("SET memory_limit = '4GB'")
    summary = json.loads((DATA / "stars" / "summary.json").read_text())
    q = lambda sql: con.execute(sql).fetchall()

    # ---- the fetch
    listed, present, rows_in, bytes_read = manifest("gaia_source")
    check("gaia_source bulk files read", f"{present:,} of {listed:,}", "2,813 of 2,813", present == listed == 2813)
    check("rows in those files", f"{rows_in:,}", "2,000,033,276 (ESA's count of gaia_source)", rows_in == 2_000_033_276)
    note("read over the network for gaia_source", f"{bytes_read / 1e9:.1f} GB", "about 168 GB projected in ticket #2")
    for table, files in (("nss_acceleration_astro", 1788), ("nss_two_body_orbit", 1788), ("all_source_astrometry", 2817)):
        listed, present, _, _ = manifest(table)
        check(f"{table} bulk files read", f"{present:,} of {listed:,}", f"{files:,} of {files:,}", present == listed == files)
    new, old = (q(f"SELECT COUNT(*) FROM '{DATA}/hipparcos/{name}.parquet'")[0][0] for name in ("new_reduction", "catalogue_1997"))
    check("Hipparcos rows, new reduction and 1997 catalogue", f"{new:,} and {old:,}", "117,955 and 118,218", (new, old) == (117_955, 118_218))

    # ---- the cut and the counts (tickets #3 and #14)
    got = summary["gaia_stated_error_test_g14_from_gaia_source"]
    check("ticket #3's test alone, G < 14, parallax in gaia_source", f"{got:,}", "14,865,877 (archive count)", abs(got - 14_865_877) <= 0.001 * 14_865_877)
    got = summary["gaia_stated_error_test_g14_repaired_binaries"]
    check("ticket #3's test alone, G < 14, binaries repaired from the binary tables", f"{got:,}", "964,108 (archive count)", abs(got - 964_108) <= 0.001 * 964_108)
    drawn_from_gaia = q(f"SELECT COUNT(*) FROM '{STARS}' WHERE catalogue = 'Gaia DR4'")[0][0]
    check(f"Gaia stars drawn, with the floor of {1000 * summary['bias_floor_mas']:.0f} microarcseconds on the allowed error", f"{drawn_from_gaia:,}",
          "15,716,600 (ticket #14: 113,276 fewer than without the floor)", abs(drawn_from_gaia - 15_716_600) <= 0.001 * 15_716_600)
    below = q(f"SELECT COUNT(*) FILTER (WHERE NOT parallax_used >= 10 * parallax_allowed_error), COUNT(*) FILTER (WHERE parallax_allowed_error IS NULL) FROM '{STARS}'")[0]
    check("stars drawn whose parallax is below 10 times its allowed error, or that have no allowed error", f"{below[0]:,}, {below[1]:,}", "0, 0", below == (0, 0))
    sample = work.execute("""SELECT parallax, parallax_error, tentative_parallax_bias, bias, astrometry_origin, ruwe,
                                    unreliable_astrometry, usable FROM star USING SAMPLE 2000000 ROWS""").fetchnumpy()
    numbers = {k: np.ma.filled(np.ma.asarray(sample[k], float), np.nan) for k in ("parallax", "parallax_error", "tentative_parallax_bias", "bias", "ruwe")}
    unreliable = np.ma.filled(np.ma.asarray(sample["unreliable_astrometry"]), False).astype(bool)
    by_recipe = R.is_measured(numbers["parallax"], numbers["parallax_error"], numbers["tentative_parallax_bias"], numbers["bias"],
                              np.asarray(sample["astrometry_origin"], dtype=object), numbers["ruwe"], unreliable)
    by_sql = np.ma.filled(np.ma.asarray(sample["usable"]), False).astype(bool)
    check("the cut in SQL against recipe.is_measured, 2,000,000 fetched rows", f"{int((by_recipe != by_sql).sum())} disagree", "0", bool((by_recipe == by_sql).all()))
    no_bias = q(f"SELECT COUNT(*) FROM '{STARS}' WHERE catalogue = 'Gaia DR4' AND (bias IS NULL OR bias_from IS NULL)")[0][0]
    check("Gaia stars drawn without a bias value", f"{no_bias:,}", "0", no_bias == 0)
    note("stars that pass ticket #3's test but are left out because no table gives their bias", f"{summary['gaia_stated_error_test_g14_without_any_bias']:,}", "0 expected from ticket #4's sample")
    note("bias value from", summary["bias_from"], "gaia_source's column, else all_source_astrometry")
    note("duplicate rows dropped (within 120 mas), G < 14", f"{summary['duplicate_rows_dropped_g14']:,}", "at most 118,920 pairs in all of gaia_source")

    # ---- the recipe (ticket #4)
    test = subprocess.run([sys.executable, str(HERE / "test_recipe.py"), str(HERE / "CIE_xyz_1931_2deg.csv")], capture_output=True, text=True)
    check("recipe unit tests", test.stdout.strip() or test.stderr.strip()[-200:], "all checks passed", test.returncode == 0)
    for name, source_id, hip, expected in (("Proxima Centauri", 5853498713190525696, 70890, 1.3019),
                                           ("Barnard's Star", 4472832822427129472, 87937, 1.8282),
                                           ("tau Ceti", 2452378776434477184, 8102, 3.6503),
                                           ("61 Cygni A", 1872046609345556480, 104214, 3.4961)):
        rows = q(f"SELECT catalogue, distance_pc FROM '{STARS}' WHERE source_id = {source_id} OR hip = {hip}")
        ok = len(rows) == 1 and abs(rows[0][1] - expected) / expected < 0.005
        check(f"{name}: drawn once, distance", "; ".join(f"{d:.4f} pc from {c}" for c, d in rows) or "not drawn", f"{expected} pc", ok)
    con.execute("INSTALL httpfs")
    con.execute("LOAD httpfs")
    lb = con.execute(f"SELECT ra, dec, l, b FROM read_parquet('{CDN}/GaiaSource/data/region=0010/sector_001/GaiaSource_0010_001_001.parquet')").fetchnumpy()
    xyz = R.placement(lb["ra"], lb["dec"], np.ones(len(lb["ra"])))
    dl = (np.degrees(np.arctan2(xyz[:, 1], xyz[:, 0])) - lb["l"] + 180) % 360 - 180
    db = np.degrees(np.arcsin(xyz[:, 2])) - lb["b"]
    worst = float(max(np.abs(dl * np.cos(np.radians(lb["b"]))).max(), np.abs(db).max()) * 3.6e6)
    check(f"placement against the catalogue's own l and b, {len(dl):,} rows of one bulk file", f"largest difference {worst:.1e} mas", "below 1e-5 mas", worst < 1e-5)
    pleiades = q(f"""SELECT COUNT(*), MEDIAN(distance_pc) FROM '{STARS}' WHERE catalogue = 'Gaia DR4' AND phot_g_mean_mag < 13
                     AND sqrt(pow((ra - 56.75) * cos(radians(24.12)), 2) + pow(dec - 24.12, 2)) < 1.5
                     AND sqrt(pow(pmra - 19.997, 2) + pow(pmdec + 45.548, 2)) < 2.5""")[0]
    check(f"Pleiades, {pleiades[0]} stars chosen by position and proper motion: median distance", f"{pleiades[1]:.1f} pc", "135.4 pc (ticket #4); 136.2 ± 1.2 pc by radio interferometry", abs(pleiades[1] - 136.2) < 2.5)
    hyades = q(f"""WITH m AS (SELECT x, y, z, distance_pc FROM '{STARS}' WHERE catalogue = 'Gaia DR4' AND phot_g_mean_mag < 12
                              AND ra BETWEEN 62 AND 72 AND dec BETWEEN 11 AND 21 AND pmra BETWEEN 75 AND 135 AND pmdec BETWEEN -60 AND -5),
                        c AS (SELECT MEDIAN(x) AS cx, MEDIAN(y) AS cy, MEDIAN(z) AS cz FROM m)
                   SELECT COUNT(*), MEDIAN(distance_pc) FROM m, c WHERE sqrt(pow(x - cx, 2) + pow(y - cy, 2) + pow(z - cz, 2)) < 15""")[0]
    check(f"Hyades, {hyades[0]} stars chosen the same way: median distance", f"{hyades[1]:.1f} pc", "46.5 pc (ticket #4); 46.34 ± 0.27 and 47.03 ± 0.20 pc in the literature", abs(hyades[1] - 46.7) < 1.0)
    bad = q(f"""SELECT COUNT(*) FROM '{STARS}' WHERE NOT (isfinite(x) AND isfinite(y) AND isfinite(z) AND distance_pc > 0)
                OR abs(sqrt(x * x + y * y + z * z) / distance_pc - 1) > 1e-5
                OR abs(abs_mag_v + 5 * log10(distance_pc / 10) - v_mag) > 1e-3
                OR temperature_k IS NULL OR v_mag IS NULL OR isnan(v_mag) OR isnan(temperature_k)""")[0][0]
    check("every star: finite placement at its distance, a colour, and a brightness that returns the catalogue magnitude from the Sun", f"{bad:,} fail", "0", bad == 0)
    note("colour taken from", dict(q(f"SELECT colour_from, COUNT(*) FROM '{STARS}' GROUP BY 1 ORDER BY 2 DESC")), "bp_rp, else pseudocolour, else V-I (Hipparcos), else none")

    # ---- one record per star (ticket #5)
    twice = q(f"""SELECT (SELECT COUNT(*) - COUNT(DISTINCT source_id) FROM '{STARS}' WHERE catalogue = 'Gaia DR4')
                       + (SELECT COUNT(*) - COUNT(DISTINCT hip) FROM '{STARS}' WHERE hip IS NOT NULL)
                       + (SELECT COUNT(*) FROM '{STARS}' AS s JOIN '{HIP}' AS h ON h.gaia_source_id = s.source_id
                          WHERE s.catalogue = 'Gaia DR4' AND h.drawn_from <> 'gaia')""")[0][0]
    check("no record drawn twice, no star drawn from both catalogues", f"{twice:,}", "0", twice == 0)
    naked = summary["hipparcos_naked_eye"]
    total = summary["hipparcos_naked_eye_stars"]
    check("naked-eye Hipparcos stars (V < 6.5)", f"{total:,}", "8,789", total == 8789)
    note("naked-eye stars drawn from Gaia / from Hipparcos / from neither", f"{naked.get('gaia', 0):,} / {naked.get('hipparcos', 0):,} / {naked.get('neither', 0):,}",
         "8,286 / 234 / 269 in ticket #5, counted on part of the sky")
    figures = {"Big Dipper": {54061: "Dubhe", 53910: "Merak", 58001: "Phecda", 59774: "Megrez", 62956: "Alioth", 65378: "Mizar", 67301: "Alkaid"},
               "Orion": {27989: "Betelgeuse", 24436: "Rigel", 25336: "Bellatrix", 25930: "Mintaka", 26311: "Alnilam", 26727: "Alnitak", 27366: "Saiph"}}
    for figure, members in figures.items():
        drawn = dict(q(f"SELECT hip, catalogue FROM '{STARS}' WHERE hip IN ({', '.join(map(str, members))})"))
        missing = [name for hip, name in members.items() if hip not in drawn]
        text = f"{len(drawn)} of {len(members)} drawn" + (f"; not drawn: {', '.join(missing)}" if missing else "")
        if figure == "Big Dipper":
            check("Big Dipper", text, "7 of 7 (ticket #5)", not missing)
        else:
            note("Orion", text, "ticket #5: Rigel, Betelgeuse and the belt fail both bars; ticket #13 decides")
    for name, hip, expected in (("Sirius", 32349, 2.64), ("Vega", 91262, 7.68)):
        rows = q(f"SELECT catalogue, distance_pc FROM '{STARS}' WHERE hip = {hip}")
        ok = len(rows) == 1 and rows[0][0].startswith("Hipparcos") and abs(rows[0][1] - expected) < 0.01
        check(f"{name}: drawn from Hipparcos, distance", "; ".join(f"{d:.2f} pc from {c}" for c, d in rows) or "not drawn", f"{expected} pc", ok)

    # ---- the set as a whole
    count = q(f"SELECT COUNT(*) FROM '{STARS}'")[0][0]
    check("stars drawn", f"{count:,} ({summary['stars_by_catalogue']})", "a few million up to about 20 million (the requirement); 15.7 million in ticket #14", 2e6 < count < 20e6)
    cells = q(f"""WITH c AS (SELECT CAST(floor((sin(radians(dec_used)) + 1) * 48) AS INT) AS band, CAST(floor(ra_used / 360 * 128) AS INT) AS slice, COUNT(*) AS n
                             FROM '{STARS}' GROUP BY 1, 2)
                  SELECT COUNT(*), MIN(n), MAX(n) FROM c""")[0]
    check("sky from the Sun: 12,288 equal cells of 3.4 square degrees, none empty", f"{cells[0]:,} cells hold stars; fewest {cells[1]:,}, most {cells[2]:,}", "12,288; fewest 214 in ticket #3", cells[0] == 12288)
    far = q(f"SELECT quantile_cont(distance_pc, [0.5, 0.9, 0.99]), MAX(distance_pc) FROM '{STARS}'")[0]
    note("distance of the median, 90th and 99th percentile star; farthest", f"{far[0][0]:.0f}, {far[0][1]:.0f}, {far[0][2]:.0f} pc; {far[1]:.0f} pc", "1,010, 3,280 and 6,020 pc; 10,780 pc in ticket #14")
    unmeasured = q(f"SELECT COUNT(*) FROM '{UNMEASURED}'")[0][0]
    in_both = q(f"SELECT COUNT(*) FROM '{UNMEASURED}' AS u JOIN '{STARS}' AS s USING (hip)")[0][0]
    check("naked-eye stars that pass neither bar: all kept aside for ticket #13, none drawn", f"{unmeasured:,} of {naked.get('neither', 0):,} kept aside; {in_both} drawn",
          "all, none; 269 in ticket #5", unmeasured == naked.get("neither", 0) and in_both == 0)
    placed = q(f"SELECT COUNT(*) FILTER (WHERE x IS NOT NULL), COUNT(*) FILTER (WHERE x IS NULL), MEDIAN(allowed_relative_error) FROM '{UNMEASURED}'")[0]
    note("of those: with a placement from their better parallax / with no positive parallax in any record", f"{placed[0]:,} / {placed[1]:,}; median allowed error {100 * placed[2]:.0f} percent of the parallax",
         "a measured placement needs 10 percent or less")

    lines = ["| Check | Computed | Expected | Result |", "| --- | --- | --- | --- |"]
    lines += [f"| {n} | {c} | {e} | {r} |" for n, c, e, r in results]
    (DATA / "stars" / "checks.md").write_text("\n".join(lines) + "\n")
    failed = [r for r in results if r[3] == "FAIL"]
    print(f"\n{len(results) - len(failed)} of {len(results)} lines pass or are notes; {len(failed)} fail")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
