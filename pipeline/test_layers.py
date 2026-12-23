"""Checks of the build of the two layers (build_layers.py), on made-up stars and rows.   uv run test_layers.py"""
import json
import tempfile
from pathlib import Path

import numpy as np

import build_layers as L
import build_sample as S
import build_tiles as T
import recipe as R

rng = np.random.default_rng(99)
K, PAGE, FOLD, GRID = 512, 64, 64, 8


# --- the tree: the same, tile for tile and byte for byte, as build_tiles builds it in memory ---
def made_up(n):
    stars = np.zeros(n, dtype=T.STAR)
    near = rng.random(n) < 0.8
    spread = np.where(near, 300.0, 9000.0)
    for axis in "xyz":
        stars[axis] = np.clip(rng.normal(0, 1, n) * spread, -40000, 80000).astype(np.float32)
    code = rng.integers(8000, 28000, n).astype(np.uint32) // 50 * 50          # thousands of ties
    stars["p"] = code | (rng.integers(0, 256, n).astype(np.uint32) << 16) | (rng.integers(0, 256, n).astype(np.uint32) << 24)
    return stars


def as_parts(stars, folder, ids=None):
    rows = np.zeros(len(stars), L.PART)
    for k in T.STAR.names:
        rows[k] = stars[k]
    rows["id"] = np.arange(len(stars), dtype=np.uint64) if ids is None else ids
    rows["t"] = np.arange(len(stars)) % 7
    parts = L.Parts(folder, 0, limit=1 << 12)          # small buffers: many appends to each partition
    for chunk in np.array_split(rows[rng.permutation(len(rows))], 5):
        parts.add(L.V, chunk)
    parts.close()
    return rows


def same_as_build_tiles(stars):
    with tempfile.TemporaryDirectory() as d:
        d = Path(d)
        tiles = T.maps(stars, T.sums(stars, T.build(stars, tile_stars=K, fold=FOLD), page_stars=PAGE), grid=GRID)
        T.check(stars, tiles, tile_stars=K, fold=FOLD, page_stars=PAGE)
        T.write(stars, tiles, d / "ref", tile_stars=K, fold=FOLD, page_stars=PAGE)
        ref = d / "ref" / json.loads((d / "ref" / "tiles.json").read_text())["build"] / "v"
        rows = as_parts(stars, d / "parts")
        mine, summary, _ = L.build_tree(d / "parts" / "v", d / "out" / "v", np.zeros(0, np.uint64), None, None, "v",
                                        tile_stars=K, fold=FOLD, page_stars=PAGE, grid=GRID, log=lambda *a: None)
        assert not list((d / "parts" / "v").glob("*.bin")), "the partitions are not removed as they are read"
        assert (d / "out" / "v" / "index.bin").read_bytes() == (ref / "index.bin").read_bytes(), "the index differs"
        for t in tiles:
            a = (d / "out" / "v" / f"{t['path']}.bin").read_bytes()
            assert a == (ref / f"{t['path']}.bin").read_bytes(), f"tile {t['path']} differs"
            card = np.fromfile(d / "out" / "v" / f"{t['path']}.c", L.SHORT)
            assert (card["id"] == t["rows"]).all(), f"tile {t['path']}: its short cards are not its stars'"
            assert (np.fromfile(d / "out" / "v" / f"{t['path']}.t", np.uint8) == rows["t"][t["rows"]]).all()
        got, ids = L.check_tree(d / "out" / "v", tile_stars=K, fold=FOLD, page_stars=PAGE, workers=1)
        assert got["count"] == len(stars) and np.isclose(got["light"], T.light_of(stars["p"] & 0xFFFF).sum())
        assert np.array_equal(np.sort(ids), np.arange(len(stars)))
        assert summary["tiles"] == len(tiles) and summary["levels"] == max(t["level"] for t in tiles) + 1
        return len(tiles), max(t["level"] for t in tiles)


n_tiles, depth = same_as_build_tiles(made_up(30_000))
assert n_tiles > 20 and depth >= 3, (n_tiles, depth)
same_as_build_tiles(made_up(300))                       # one tile
one = made_up(5000)
one["x"], one["y"], one["z"] = 1.0, 2.0, 3.0            # all in one place: down to the deepest level, which keeps all
same_as_build_tiles(one)

# the tree read in small pieces (whole codes, and codes split by id) is the same tree, byte for byte
with tempfile.TemporaryDirectory() as d:
    d = Path(d)
    stars = made_up(20_000)
    outs = {}
    for chunk in (None, 500, 37):
        as_parts(stars, d / f"p{chunk}")
        _, s, _ = L.build_tree(d / f"p{chunk}" / "v", d / f"o{chunk}", np.array([7, 8, 19_999], np.uint64), None, None, "v",
                               tile_stars=K, fold=FOLD, page_stars=PAGE, grid=GRID, log=lambda *a: None, chunk=chunk)
        outs[chunk] = {f.name: f.read_bytes() for f in sorted((d / f"o{chunk}").iterdir())}
        assert s["stars"] == 19_997 and s["dropped_xor"] == 7 ^ 8 ^ 19_999
    assert outs[None] == outs[500] == outs[37], "the tree depends on the size of the pieces it was read in"
    rows = np.zeros(1000, L.PART)
    rows["p"] = 9000                                     # one code: split by id
    rows["id"] = rng.permutation(1000)
    np.concatenate([rows[:600], rows[600:]]).tofile(d / "one.bin")
    got = list(L.bucket_chunks([d / "one.bin"], np.zeros(0, np.uint64), chunk=100))
    assert len(got) >= 8 and all(len(r) <= 200 for r, _ in got), [len(r) for r, _ in got]
    assert np.array_equal(np.concatenate([r["id"] for r, _ in got]), np.arange(1000))

# the check finds an id in two tiles, holding a part of the ids at a time
with tempfile.TemporaryDirectory() as d:
    sp = L.IdSpill(Path(d) / "ids")
    sp.add(np.arange(100_000, dtype=np.uint64))
    sp.add(np.array([5, 1 << 63 | 5], np.uint64))
    assert sp.no_id_twice() == 1 and not (Path(d) / "ids").exists()
    sp = L.IdSpill(Path(d) / "ids")
    sp.add(rng.permutation(50_000).astype(np.uint64))
    assert sp.no_id_twice() == 0

# the duplicates are left out of the tree, and the light and ids that went say so
with tempfile.TemporaryDirectory() as d:
    d = Path(d)
    stars = made_up(4000)
    as_parts(stars, d / "parts")
    drop = np.array([5, 17, 3999], np.uint64)
    _, s, _ = L.build_tree(d / "parts" / "v", d / "out", drop, None, None, "v", tile_stars=K, fold=FOLD, page_stars=PAGE,
                           grid=GRID, log=lambda *a: None)
    assert s["stars"] == 3997 and s["dropped_as_duplicates"] == 3 and s["dropped_xor"] == 5 ^ 17 ^ 3999
    got, ids = L.check_tree(d / "out", tile_stars=K, fold=FOLD, page_stars=PAGE, workers=1)
    assert not np.isin(drop, ids).any()

    # a damaged tile is caught
    path = next((d / "out").glob("r?.bin"))
    raw = bytearray(path.read_bytes())
    raw[-4:] = (0).to_bytes(4, "little")                # the last star becomes the brightest there is
    path.write_bytes(bytes(raw))
    try:
        L.check_tree(d / "out", tile_stars=K, fold=FOLD, page_stars=PAGE, workers=1)
        raise SystemExit("a tile out of order was not caught")
    except AssertionError:
        pass


# --- the short card ---
rec = np.zeros(4, T.STAR)
rec["x"], rec["y"], rec["z"] = [100.0, 3000.0, 25.0, 8000.0], [0, 4000.0, 0, 0], 0
d = np.sqrt(rec["x"].astype(float) ** 2 + rec["y"].astype(float) ** 2)
near, far = np.array([99.99, 2000.0, 20.0, np.nan]), np.array([100.01, np.inf, 40.0, 9000.0])
card = L.short_card(np.array([1, 2, L.HIP_MARK | 32349, 4], np.uint64), rec, near, far)
assert card.dtype.itemsize == 12 and card["id"][2] >> 63 == 1 and card["id"][2] & 0xFFFFFF == 32349
n2, f2 = L.read_short(card, rec)
assert np.allclose(n2[:3], near[:3], rtol=2e-5) and np.isnan(n2[3])
assert np.isclose(f2[0], 100.01, rtol=2e-5) and np.isinf(f2[1]) and np.isclose(f2[3], 9000.0, rtol=2e-5)
assert n2[0] < d[0] < f2[0], "a range a hundredth of a percent wide keeps its two ends apart"
# a measured star's range is 1000 / (parallax +- the allowed error), with no far limit when the error is the larger
a, b = L.measured_bounds([10.0, 1.0], [1.0, 2.0])
assert np.allclose(a, [1000 / 11, 1000 / 3]) and np.isclose(b[0], 1000 / 9) and np.isinf(b[1])


# --- who is in which layer ---
def rows(**over):
    """Made-up rows of gaia_source_all: by default a measured star at 100 pc."""
    n = len(next(iter(over.values())))
    g = dict(source_id=np.arange(1, n + 1, dtype=np.int64) * 1000, ra=np.full(n, 45.0), dec=np.full(n, 20.0),
             parallax=np.full(n, 10.0), parallax_error=np.full(n, 0.02), tentative_parallax_bias=np.full(n, -0.02),
             astrometry_origin=np.full(n, "all_source_astrometry"), ruwe=np.full(n, 1.0, np.float32), bp_rp=np.full(n, 0.8),
             pseudocolour=np.full(n, np.nan), phot_g_mean_mag=np.full(n, 12.0), unreliable_astrometry=np.zeros(n, bool),
             ag=np.full(n, 0.1), ebpminrp=np.full(n, 0.05))
    est = [np.full(n, np.nan), np.full(n, np.nan), np.full(n, np.nan)]
    extra = dict(twin=np.full(n, np.nan), clouds=np.zeros(n, bool), today=np.zeros(n, np.uint8))
    for k, v in over.items():
        if k in g:
            g[k] = np.asarray(v, g[k].dtype)
        elif k == "estimate":
            est = [np.asarray(e, float) for e in v]
        else:
            extra[k] = np.asarray(v, extra[k].dtype)
    return g, tuple(est), extra


nan = np.nan
CASES = [  # name, overrides of one row, expected code
    ("measured", {}, L.V),
    ("unsure, with an estimate", dict(parallax_error=[2.0], estimate=([1500.0], [1200.0], [1900.0])), L.E),
    ("unsure, no estimate", dict(parallax_error=[2.0]), L.NO_ESTIMATE),
    ("no parallax", dict(parallax=[nan], estimate=([1500.0], [1200.0], [1900.0])), L.NO_PARALLAX),
    ("no bias anywhere", dict(tentative_parallax_bias=[nan]), L.NO_BIAS),
    ("the bias from all_source_astrometry", dict(tentative_parallax_bias=[nan], twin=[-0.02]), L.V),
    ("corrected parallax not positive", dict(parallax=[-0.5], parallax_error=[0.5], estimate=([9000.0], [7000.0], [12000.0])), L.NOT_POSITIVE),
    ("a Cloud's member, estimated", dict(parallax=[0.02], parallax_error=[0.03], estimate=([50000.0], [40000.0], [60000.0]),
                                         clouds=[True], ra=[80.9], dec=[-69.8]), L.CLOUDS),
    ("a Cloud's member, measured", dict(clouds=[True]), L.V),
    ("estimated beyond 25 kpc", dict(parallax=[0.02], parallax_error=[0.03], estimate=([40000.0], [30000.0], [50000.0]),
                                     ra=[266.4], dec=[-29.0]), L.BEYOND),
    ("no G", dict(phot_g_mean_mag=[nan]), L.NO_G),
    ("today's, kept in v", dict(today=[L.TV]), L.TODAY_V),
    ("the Gaia record of today's Hipparcos star", dict(today=[L.THIP]), L.TODAY_HIP),
    ("today's, left v, with an estimate", dict(today=[L.TE], estimate=([101.0], [99.0], [103.0])), L.E),
    ("today's, left v, no estimate", dict(today=[L.TE]), L.NO_ESTIMATE),
]
for name, over, want in CASES:
    g, est, x = rows(**{k: v for k, v in over.items()}) if over else rows(parallax=[10.0])
    code, part, _ = L.classify(g, est, x["twin"], x["clouds"], x["today"], 17.0)
    assert code[0] & 0x3F == want, (name, code[0] & 0x3F, want)
    assert bool(code[0] & L.TODAY) == bool(x["today"][0]), name
    assert sum(len(p) for p in part.values()) == (want in (L.V, L.E)), name

# a brightness limit keeps the brighter stars, and the same records
g, est, x = rows(phot_g_mean_mag=[10.0, 16.9, 17.0, 18.5, 20.0], parallax_error=[0.02, 2.0, 2.0, 0.02, 2.0],
                 estimate=([nan] * 5, [nan] * 5, [nan] * 5))
est = (np.array([nan, 900.0, 900.0, nan, 900.0]), np.array([nan, 800.0, 800.0, nan, 800.0]), np.array([nan, 1000.0, 1000.0, nan, 1000.0]))
c17, p17, _ = L.classify(g, est, x["twin"], x["clouds"], x["today"], 17.0)
call, pall, _ = L.classify(g, est, x["twin"], x["clouds"], x["today"], None)
assert ((c17 & 0x3F) == (call & 0x3F)).all() and list(c17 & L.BRIGHT > 0) == [True, True, False, False, False]
for tree in (L.V, L.E):
    assert set(p17[tree]["id"]) <= set(pall[tree]["id"])
    assert p17[tree].tobytes() == pall[tree][np.isin(pall[tree]["id"], p17[tree]["id"])].tobytes()

# a star's record is the sample's: build_sample's recipe, then viewer/export.py's packing
n = 2000
g, est, x = rows(parallax=rng.uniform(0.05, 20, n), parallax_error=rng.uniform(0.005, 0.6, n),
                 ra=rng.uniform(0, 360, n), dec=rng.uniform(-80, 80, n), bp_rp=rng.uniform(-0.3, 3.5, n),
                 phot_g_mean_mag=rng.uniform(5, 16.9, n), ruwe=rng.uniform(0.8, 2.0, n))
d_est = rng.uniform(100, 5000, n)
est = (d_est, d_est * 0.8, d_est * 1.2)
g["bp_rp"][::17] = nan
g["pseudocolour"][::17] = 1.5
code, part, _ = L.classify(g, est, x["twin"], x["clouds"], x["today"], 17.0)
batch = dict(g, bias=g["tentative_parallax_bias"], estimate_pc=est[0], estimate_lower_pc=est[1], estimate_upper_pc=est[2],
             unreliable=g["unreliable_astrometry"])
cols = S.sample_columns(batch)
for tree in (L.V, L.E):
    sel = np.flatnonzero((code & 0x3F) == tree)
    assert len(sel) > 100
    assert (cols["placement_kind"][sel] == (R.MEASURED if tree == L.V else R.ESTIMATED)).all()
    want = L.export.pack(cols["x"][sel], cols["y"][sel], cols["z"][sel], cols["abs_mag_v"][sel], cols["colour_index"][sel],
                         cols["allowed_relative_error"][sel], cols["measured_placement"][sel])
    got = part[tree]
    assert got[["x", "y", "z", "p"]].tobytes() == want.tobytes() or all((got[k] == want[k]).all() for k in "xyzp"), tree
    near, far = L.read_short(got[["id", "near", "far"]], want)
    want_near = np.where(tree == L.V, 1000 / (g["parallax"][sel] - batch["bias"][sel] + R.allowed_error(
        g["parallax_error"][sel], g["astrometry_origin"][sel], g["ruwe"][sel])), est[1][sel])
    assert np.allclose(near, want_near, rtol=3e-5)


# --- duplicates ---
ra = np.array([10.0, 10.0 + 0.1 / 3600 / np.cos(np.radians(30.0)), 10.0 + 0.13 / 3600 / np.cos(np.radians(30.0)), 200.0, 200.0])
dec = np.array([30.0, 30.0, 30.0, 89.9999, 89.9999 + 0.05 / 3600])
i, j = L.pairs(L.unit(ra, dec))
assert sorted(zip(i, j)) == [(0, 1), (1, 2), (3, 4)], sorted(zip(i, j))       # 100 and 30 mas apart; 130 mas is not
# all over the sky: a star 100 mas from each of 20,000 others is found, and one 140 mas off is not
n = 20_000
ra0, dec0 = rng.uniform(0, 360, n), np.degrees(np.arcsin(rng.uniform(-1, 1, n)))
pa_ = rng.uniform(0, 2 * np.pi, n)
step_ = lambda mas: (ra0 + mas / 3.6e6 * np.sin(pa_) / np.cos(np.radians(dec0)), dec0 + mas / 3.6e6 * np.cos(pa_))
u0 = L.unit(ra0, dec0)
i, j = L.pairs(u0, L.unit(*step_(100.0)))
assert len(i) == n and (i == j).all(), f"{n - len(i)} of {n} pairs 100 mas apart missed"
i, j = L.pairs(u0, L.unit(*step_(140.0)))
assert not ((i == j)).any()
i, j = L.pairs(np.concatenate([u0, L.unit(*step_(100.0))]))
assert len(i) == n
qa, qb = L.pairs(L.unit(ra[:1], dec[:1]), L.unit(ra[1:3], dec[1:3]))
assert list(zip(qa, qb)) == [(0, 0)]
star = lambda today, measured, perr, id_: dict(today=np.array([today]), measured=np.array([measured]),
                                              perr=np.array([perr]), id=np.array([id_], np.uint64))
assert L.loses(star(False, True, 0.01, 1), star(True, False, 0.5, 2))[0]        # today's star stays
assert L.loses(star(False, False, 0.01, 1), star(False, True, 0.5, 2))[0]       # then a measured one
assert L.loses(star(False, True, 0.02, 1), star(False, True, 0.01, 2))[0]       # then the smaller error
assert L.loses(star(False, True, 0.01, 2), star(False, True, 0.01, 1))[0]       # then the smaller id
assert not L.loses(star(False, True, 0.01, 1), star(False, True, 0.01, 2))[0]

# bands hold at most the target, or one bin of 0.05 degrees
h = np.zeros(3600, np.int64)
h[1800:1810] = [5, 5, 5, 30, 1, 1, 1, 1, 1, 1]
e = L.bands(h, 10)
assert e[0] == -90.0 and e[-1] > 90 and all(sum(h[int(round((a + 90) * 20)):int(round((b + 90) * 20))]) <= 10 or
                                             int(round((b + 90) * 20)) - int(round((a + 90) * 20)) == 1
                                             for a, b in zip(e[:-1], e[1:]))

# --- a stopped run: a job's partitions count only once it has finished ---
with tempfile.TemporaryDirectory() as d:
    d = Path(d)
    stars = made_up(3000)
    rows_ = np.zeros(len(stars), L.PART)
    for k in T.STAR.names:
        rows_[k] = stars[k]
    rows_["id"] = np.arange(len(stars), dtype=np.uint64)
    half = L.Parts(d / "parts", "g0001", limit=1 << 12, pending=True)
    half.add(L.V, rows_[:1000])
    half.flush()                                          # stopped here: written, not finished
    assert not L.bucket_files(d / "parts" / "v"), "a job that did not finish is read"
    L.Parts.forget(d / "parts", "g0001")                  # the job again, from its start
    assert not list((d / "parts").glob("*/*"))
    whole = L.Parts(d / "parts", "g0001", limit=1 << 12, pending=True)
    whole.add(L.V, rows_)
    whole.close()
    assert sum(len(np.fromfile(f, L.PART)) for b in L.bucket_files(d / "parts" / "v") for f in b) == len(stars)
    # a second tree's rows follow the first's: its index says where it starts, and today's rows found in it say so too
    _, s, found = L.build_tree(d / "parts" / "v", d / "out", np.zeros(0, np.uint64), np.array([7, 2999], np.uint64),
                               np.array([70, 80]), "e", tile_stars=K, fold=FOLD, page_stars=PAGE, grid=GRID, row0=5000,
                               log=lambda *a: None)
    head, tiles = T.read_index((d / "out" / "index.bin").read_bytes())
    assert head["first_row"] == 5000 and s["first_row"] == 5000 and tiles[0]["row"] == 5000
    got = L.read_rows(d / "out", found[:, 1])
    assert sorted(found[:, 0]) == [70, 80] and (found[:, 1] >= 5000).all()
    want = {70: 7, 80: 2999}
    for (today_row, row), rec in zip(found, got["rec"]):
        assert rec.tobytes() == stars[want[int(today_row)]].tobytes(), "a found row is not that star's"

# the dedup keeps each band it has done, and a run that starts again reads it rather than making it again
with tempfile.TemporaryDirectory() as d:
    d = Path(d)
    (d / "dedup").mkdir()
    np.savez(d / "dedup" / "b0003.npz", ids=np.array([5, 9], np.uint64), counts=json.dumps(dict(stars=2)))
    ids, c = L.dedup_job((3, (0.0, 1.0, [], d)))
    assert list(ids) == [5, 9] and c == {"stars": 2}

# a band of the dedup: the fainter stars go through in pieces, and the answer does not depend on their size
import zlib  # noqa: E402
import pyarrow as pa  # noqa: E402
import pyarrow.parquet as pq  # noqa: E402
with tempfile.TemporaryDirectory() as d:
    d = Path(d)
    (d / "gaia").mkdir()
    (d / "codes").mkdir()
    near = 0.08 / 3600
    # file a: a bright pair (the larger error loses), a bright star with a fainter measured twin (the bright estimated
    # one loses to it), a fainter pair (no bright star in it: nothing to do), a lone star, one outside the band
    ra = [10.0, 10.0 + near, 20.0, 20.0 + near, 30.0, 30.0 + near, 40.0, 50.0]
    dec = [1.0, 1.0, 1.5, 1.5, 1.2, 1.2, 1.7, 5.0]
    perr = [0.05, 0.02, 0.01, 0.01, 0.1, 0.1, 0.1, 0.1]
    codes = [L.V | L.BRIGHT, L.V | L.BRIGHT, L.E | L.BRIGHT, L.V, L.E, L.E, L.V | L.BRIGHT, L.V | L.BRIGHT]
    # file b: a bright star whose twin across the files is today's (today's stays), and rows that are left out
    ra_b, dec_b = [60.0, 60.0 + near, 70.0], [1.1, 1.1, 1.1]
    codes_b = [L.V | L.BRIGHT, L.TODAY_V | L.TODAY | L.BRIGHT, L.NO_ESTIMATE]
    for name, r, de, pe, co, first in (("a.parquet", ra, dec, perr, codes, 1), ("b.parquet", ra_b, dec_b, [0.01] * 3, codes_b, 100)):
        pq.write_table(pa.table(dict(source_id=np.arange(first, first + len(r), dtype=np.int64), ra=r, dec=de, parallax_error=pe)),
                       d / "gaia" / name, row_group_size=2)
        (d / "codes" / (name + ".z")).write_bytes(zlib.compress(np.array(co, np.uint8).tobytes()))
    np.savez(d / "inject.npz", **{k: np.zeros(0, t) for k, t in (("id", np.uint64), ("ra", float), ("dec", float), ("perr", float),
                                                                    ("today", bool), ("measured", bool), ("bright", bool))})
    kept = L.GAIA, L.BAND_BATCH
    try:
        L.GAIA = d / "gaia"
        answers = []
        for batch in (1, 3, 1000):
            L.BAND_BATCH = batch
            ids, c = L.dedup_band((0.0, 2.0, ["a.parquet", "b.parquet"], d), cap=0)
            answers.append((list(ids), c["pairs_bright"], c["pairs_with_fainter"], c["fainter"]))
        assert answers[0] == answers[1] == answers[2], answers
        assert answers[0][:3] == ([1, 3, 100], 2, 1) and answers[0][3] == 3, answers[0]
        try:
            L.dedup_band((0.0, 2.0, ["a.parquet"], d), cap=1)
            raise SystemExit("a dedup worker over its cap went on")
        except MemoryError:
            pass
    finally:
        L.GAIA, L.BAND_BATCH = kept

print("layers: ok")
