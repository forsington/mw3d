"""Checks for fetch_bulk.py: the filter of gaia_source_all and the disk guard. No network.
Run: uv run test_fetch_bulk.py"""
import tempfile
from pathlib import Path

import duckdb

import fetch_bulk as F

# --- the filter (ticket #95) ---
# parallax, parallax_error, tentative_parallax_bias, astrometry_origin, phot_g_mean_mag, distance_gspphot: kept?
ROWS = [
    ("measured, faint",                     2.0, 0.1, -0.05, "all_source_astrometry", 18.0, None, True),
    ("measured, bright",                    9.0, 0.02, -0.05, "all_source_astrometry", 11.0, 110.0, True),
    ("positive but unsure",                 0.3, 0.5, -0.05, "all_source_astrometry", 19.0, None, True),
    ("positive once the bias is removed",   -0.02, 0.5, -0.05, "all_source_astrometry", 19.0, None, True),
    ("bias in another table",               -0.03, 0.4, None, "gaia_source_environment", 19.0, None, True),
    ("not positive, with an estimate",      -0.5, 0.5, -0.05, "all_source_astrometry", 18.0, 3000.0, True),
    ("no parallax, with an estimate",       None, None, None, "all_source_astrometry", 19.5, 1200.0, True),
    ("binary without a parallax",           None, None, -0.05, "nss_acceleration_astro", 12.0, None, True),
    ("naked eye, no parallax",              None, None, None, "all_source_astrometry", 6.0, None, True),
    ("not positive, no estimate",           -0.5, 0.5, -0.05, "all_source_astrometry", 20.0, None, False),
    ("no parallax, no estimate",            None, None, None, "all_source_astrometry", 20.5, None, False),
]
con = duckdb.connect()
con.execute("CREATE TABLE rows (name VARCHAR, parallax DOUBLE, parallax_error FLOAT, tentative_parallax_bias DOUBLE, "
            "astrometry_origin VARCHAR, phot_g_mean_mag FLOAT, distance_gspphot FLOAT, kept BOOLEAN)")
con.executemany("INSERT INTO rows VALUES (?, ?, ?, ?, ?, ?, ?, ?)", ROWS)
wrong = con.execute(f"SELECT name FROM rows WHERE COALESCE(({F.GAIA_SOURCE_ALL_WHERE}), false) <> kept").fetchall()
assert not wrong, wrong
# every row of the two tables the atlas is built from today is a row of gaia_source_all, or has
# no parallax and no estimate
missed = con.execute(f"""SELECT name FROM rows
    WHERE (({F.GAIA_SOURCE_WHERE}) OR ({F.GAIA_SOURCE_UNCERTAIN_WHERE})) AND parallax > 0
      AND NOT COALESCE(({F.GAIA_SOURCE_ALL_WHERE}), false)""").fetchall()
assert not missed, missed
assert {"distance_gspphot", "mh", "ap_origin"} <= {c.strip() for c in F.GAIA_SOURCE_ALL_COLUMNS.split(",")}

# --- the filter of ap_xp: a row is kept if it has a bound or an age ---
VALUES = [column.strip() for column in F.AP_XP_VALUES.split(",")]
assert [column.strip() for column in F.AP_XP_COLUMNS.split(",")] == ["source_id", *VALUES, "flags_flame"]
con.execute(f"CREATE TABLE ap (source_id BIGINT, {', '.join(f'{column} FLOAT' for column in VALUES)}, flags_flame VARCHAR)")
con.execute(f"INSERT INTO ap (source_id, flags_flame) VALUES (1, NULL), (2, '2012')")       # nothing to keep
for number, column in enumerate(VALUES, 3):                                                 # one value each
    con.execute(f"INSERT INTO ap (source_id, {column}) VALUES ({number}, 1.5)")
kept = [row[0] for row in con.execute(f"SELECT source_id FROM ap WHERE {F.AP_XP_WHERE} ORDER BY 1").fetchall()]
assert kept == list(range(3, 3 + len(VALUES))), kept

# --- the disk guard ---
with tempfile.TemporaryDirectory() as folder:
    out = Path(folder)
    (out / "a.parquet").write_bytes(b"x" * 600)
    (out / "b.parquet.tmp").write_bytes(b"x" * 100)
    assert 700 <= F.DiskGuard(out).on_disk() < 10 ** 6      # allocated blocks: at least the files' lengths

    # no limits: every file starts
    guard = F.DiskGuard(out)
    assert guard.start(10 ** 15) and guard.reason is None

    # the limit counts what is on disk, the files being read and the file asked about
    guard = F.DiskGuard(out, max_output=1000)
    guard.on_disk = lambda: 700
    assert guard.start(200)                     # 700 + 200
    assert guard.start(100)                     # 700 + 200 + 100, exactly the limit
    assert not guard.start(1)                   # one byte past it
    assert "past the limit" in guard.reason
    guard.done(200)
    assert not guard.start(1)                   # once stopped, nothing starts again

    # a finished file gives its room back
    guard = F.DiskGuard(out, max_output=1000)
    guard.on_disk = lambda: 700
    assert guard.start(300)
    guard.done(300)
    assert guard.start(300) and guard.reason is None

    # the floor on free disk
    free = guard.free()
    guard = F.DiskGuard(out, min_free=free + 10 ** 9)
    assert not guard.start(1) and "under the floor" in guard.reason
    guard = F.DiskGuard(out, min_free=free - 10 ** 9)
    assert guard.start(1)
    assert not guard.start(2 * 10 ** 9)         # this file could take the disk under the floor

    # asked to stop: files that have not started are skipped, and nothing is fetched
    guard = F.DiskGuard(out)
    guard.stop("it was asked to stop")
    assert F.fetch_if_room(guard, "gaia_source_all", "data/none.parquet", 1, out) is None
    assert guard.being_read == 0

print("fetch_bulk: ok")
