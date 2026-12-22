"""Checks for fetch_bailer_jones_all.py: the dump read in parts, the rows kept, the DR3 to DR4
step and the disk guard. No network. Run: uv run test_fetch_bailer_jones_all.py"""
import gzip
import io
import random
import tempfile
from pathlib import Path

import duckdb
import indexed_gzip
import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

import fetch_bailer_jones_all as B

# --- the dump, read in parts ---
rng = random.Random(7)
lines = []
for n in range(20_000):
    photogeo = ",".join(f"{rng.uniform(10, 9000):.6g}" for _ in range(3)) if n % 7 else ",,"
    lines.append(f"{rng.randrange(1, 2 ** 62)},{rng.uniform(10, 9000):.6g},1.5,2.5,{photogeo},\"{rng.choice(['10033', '20099'])}\"\n".encode())
csv = B.HEADER + b"\n" + b"".join(lines)
packed = gzip.compress(csv, 6)


def opened():
    return indexed_gzip.IndexedGzipFile(fileobj=io.BytesIO(packed), spacing=64 << 10)


def read_all(dump):
    """Every part in turn: a list of each part's bytes."""
    parts, k = [], 0
    while True:
        blocks, got = dump.part(k), []
        while True:
            try:
                got.append(next(blocks))
            except StopIteration as stop:
                end = stop.value
                break
        parts.append(b"".join(got))
        if end:
            return parts
        k += 1


for part_bytes, block in ((100_000, 4096), (333_333, 65_536), (len(csv) + 10, 1 << 20), (50_000, 50_000)):
    parts = read_all(B.Dump(opened(), part_bytes, block))
    assert b"".join(parts) == b"".join(lines), (part_bytes, block)
    # a part holds the lines that start in its range of bytes
    at = len(B.HEADER) + 1
    for k, part in enumerate(parts):
        for line in part.splitlines(keepends=True):
            assert k * part_bytes <= at < (k + 1) * part_bytes, (part_bytes, k, at)
            at += len(line)
    # a rerun starts at any part through the gzip index, and reads the same lines
    first = opened()
    B.Dump(first, part_bytes, block)
    first.read(len(csv) // 2)
    index = io.BytesIO()
    first.export_index(fileobj=index)
    for k in range(len(parts) - 1, -1, -max(1, len(parts) // 4)):
        again = opened()
        index.seek(0)
        again.import_index(fileobj=index)
        dump = B.Dump(again, part_bytes, block)
        blocks, got = dump.part(k), []
        for chunk in blocks:
            got.append(chunk)
        assert b"".join(got) == parts[k], (part_bytes, k)
# a header that is not the catalogue's stops the run
try:
    next(B.Dump(indexed_gzip.IndexedGzipFile(fileobj=io.BytesIO(gzip.compress(b"a,b\n1,2\n")))).part(0))
    raise SystemExit("a wrong header was read")
except AssertionError as error:
    assert "header" in str(error)

# --- the rows kept: a photogeometric distance, its bounds and the flag, as float32 and text ---
table, n = B.parse(b"".join(lines[:700]))
assert n == 700 and table.num_rows == 600, (n, table.num_rows)
assert table.column_names == B.KEPT
assert table.schema.field("r_med_photogeo").type == pa.float32() and table.schema.field("flag").type == pa.string()
assert set(table["flag"].to_pylist()) <= {"10033", "20099"}
assert table["r_lo_photogeo"].null_count == 0

# --- moved rows: a DR3 number under each DR4 star whose probable match it is ---
dr3 = np.array([5, 9, 9, 12], np.int64)          # sorted; 9 is the probable match of two DR4 stars
dr4 = np.array([50, 90, 91, 120], np.int64)
rows, targets = B.moved_rows(np.array([9, 1, 12, 5, 7], np.int64), dr3, dr4)
assert sorted(zip(rows.tolist(), targets.tolist())) == [(0, 90), (0, 91), (2, 120), (3, 50)]
rows, targets = B.moved_rows(np.array([1, 2], np.int64), dr3, dr4)
assert len(rows) == 0 and len(targets) == 0

# --- buckets: runs of whole files, and a number's bucket ---
files = [dict(name=f"f{i}", region=str(i), lo=i * 100, hi=i * 100 + 50, rows=10) for i in range(10)]
buckets, starts = B.make_buckets(files, 4)
assert sum(len(b) for b in buckets) == 10 and [f for b in buckets for f in b] == files
assert list(B.bucket_of(np.array([0, 99, starts[0], starts[-1] + 10 ** 6]), starts)) == [0, 0, 1, len(buckets) - 1]
assert B.region_of("GaiaSource_A10211_001_002.parquet") == "A10211"
assert B.region_of("Dr3Neighbourhood_000_001_001.parquet") == "000"

table = pa.table({"source_id": pa.array([5, 150, 9, 330], pa.int64()), "r_med_photogeo": pa.array([1, 2, 3, 4], pa.float32()),
                  "r_lo_photogeo": pa.array([1, 2, 3, 4], pa.float32()), "r_hi_photogeo": pa.array([1, 2, 3, 4], pa.float32()),
                  "flag": ["a", "b", "c", "d"]})
routed = B.route(table, dr3, dr4, np.array([100, 300], np.int64))
assert {b: t["source_id"].to_pylist() for b, t in routed.items()} == {0: [5, 9, 50, 90, 91], 1: [150], 2: [330]}
moved = pa.concat_tables(routed.values()).filter(pa.compute.field("moved"))
assert sorted(zip(moved["source_id"].to_pylist(), moved["dr3_source_id"].to_pylist())) == [(50, 5), (90, 9), (91, 9)]

# --- the DR3 to DR4 step, on a few stars of one region ---
# DR4 star: its probable match, or None
MATCH = {1: 1,        # keeps its number
         2: 20,       # matched to another DR3 star; DR3 star 2 also exists, and is not its row
         3: None,     # no probable match; DR3 star 3 exists, and is not its row
         4: 4,        # matched, but the catalogue has no photogeometric distance for it
         5: 50, 6: 50,    # two DR4 stars, one DR3 star
         7: 7, 8: 7}      # DR3 star 7 split in two: one keeps the number
CATALOGUE = {1: 1.0, 2: 2.0, 3: 3.0, 20: 20.0, 50: 50.0, 7: 7.0, 999: 999.0}   # 999: no atlas star
with tempfile.TemporaryDirectory() as folder:
    folder = Path(folder)
    pq.write_table(pa.table({"source_id": pa.array(sorted(MATCH), pa.int64())}), folder / "stars.parquet")
    neighbours = [(s, d, True) for s, d in MATCH.items() if d is not None] + [(3, 30, False), (1, 11, False)]
    pq.write_table(pa.table({"source_id": pa.array([r[0] for r in neighbours], pa.int64()),
                             "dr3_source_id": pa.array([r[1] for r in neighbours], pa.int64()),
                             "probable_match": [r[2] for r in neighbours]}), folder / "neighbours.parquet")
    con = duckdb.connect()
    counts = B.match_region(con, folder / "neighbours.parquet", [folder / "stars.parquet"], folder / "match.parquet")
    assert counts == dict(stars=8, matched=7, same=3, other=4, none=1), counts
    exceptions = pq.read_table(folder / "match.parquet").to_pylist()
    assert exceptions == [{"source_id": 2, "dr3_source_id": 20}, {"source_id": 3, "dr3_source_id": None},
                          {"source_id": 5, "dr3_source_id": 50}, {"source_id": 6, "dr3_source_id": 50},
                          {"source_id": 8, "dr3_source_id": 7}], exceptions

    ids = np.array(sorted(CATALOGUE), np.int64)
    values = pa.array([CATALOGUE[i] for i in ids], pa.float32())
    catalogue = pa.table({"source_id": pa.array(ids), "r_med_photogeo": values, "r_lo_photogeo": values,
                          "r_hi_photogeo": values, "flag": [f"f{i}" for i in ids]})
    m = pq.read_table(folder / "match.parquet").filter(pa.compute.is_valid(pa.compute.field("dr3_source_id")))
    order = np.argsort(m["dr3_source_id"].to_numpy(), kind="stable")
    routed = B.route(catalogue, m["dr3_source_id"].to_numpy()[order], m["source_id"].to_numpy()[order], np.array([], np.int64))
    pq.write_table(routed[0], folder / "dump.parquet")
    counts = B.key_bucket(con, [folder / "dump.parquet"], [folder / "stars.parquet"], [folder / "match.parquet"])
    got = dict(con.execute("SELECT source_id, r_med_photogeo FROM keyed ORDER BY 1").fetchall())
    assert got == {1: 1.0, 2: 20.0, 5: 50.0, 6: 50.0, 7: 7.0, 8: 7.0}, got
    assert counts == dict(own_rows=7, own_atlas=4, own_kept=2, moved_rows=4, moved_kept=4, rows=6), counts
    flags = dict(con.execute("SELECT source_id, flag FROM keyed").fetchall())
    assert flags[2] == "f20" and flags[8] == "f7"
    # without its exceptions, star 2 would have two rows: the step stops
    try:
        B.key_bucket(con, [folder / "dump.parquet"], [folder / "stars.parquet"], [])
        raise SystemExit("two rows for one star went through")
    except AssertionError as error:
        assert "two rows" in str(error)

# --- the disk guard counts the subfolders ---
with tempfile.TemporaryDirectory() as folder:
    out = Path(folder)
    (out / "a" / "b").mkdir(parents=True)
    (out / "a" / "b" / "x.parquet").write_bytes(b"x" * 5000)
    (out / "y.parquet").write_bytes(b"x" * 600)
    held = B.FolderGuard(out).on_disk()
    assert held >= 5600                                     # the file in the subfolder counts
    guard = B.FolderGuard(out, max_output=held + 5000)
    assert guard.start(1000) and not guard.start(10_000) and "past the limit" in guard.reason

print("fetch_bailer_jones_all: all checks pass")
