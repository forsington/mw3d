"""Checks of the tile build (#100), on made-up stars.   uv run test_tiles.py"""
import json
import pathlib
import tempfile

import numpy as np

import build_tiles as T

# Small tiles and pages, so a few thousand stars make a tree several levels deep.
K, PAGE, FOLD = 512, 64, 64
rng = np.random.default_rng(100)


def made_up(n):
    """A dense clump round the Sun, a thin haze far out, and many ties in brightness."""
    stars = np.zeros(n, dtype=T.STAR)
    near = rng.random(n) < 0.8
    spread = np.where(near, 300.0, 9000.0)
    for axis in "xyz":
        stars[axis] = np.clip(rng.normal(0, 1, n) * spread, -40000, 80000).astype(np.float32)
    code = rng.integers(8000, 28000, n).astype(np.uint32) // 50 * 50          # steps of 0.05 mag: thousands of ties
    stars["p"] = code | (rng.integers(0, 256, n).astype(np.uint32) << 16) | (rng.integers(0, 256, n).astype(np.uint32) << 24)
    return stars


def tree(stars, grid=8, **kw):
    return T.maps(stars, T.sums(stars, T.build(stars, tile_stars=K, fold=FOLD, **kw), page_stars=PAGE), grid=grid)


def build_dir(out):
    """The build tiles.json names."""
    return out / json.loads((out / "tiles.json").read_text())["build"]


def from_disk(out):
    """What a reader gets from the files alone: the index, and every tile's records."""
    d = build_dir(out)
    head, tiles = T.read_index((d / "v" / "index.bin").read_bytes())
    for t in tiles:
        raw = (d / "v" / f"{t['path']}.bin").read_bytes()
        t["map"] = T.read_map(raw[:t["map_bytes"]], t["map_cells"], head["bins"])
        t["stars"] = np.frombuffer(raw, T.STAR, offset=t["map_bytes"])
    return head, tiles


def fails(what, fn, error):
    try:
        fn()
    except error:
        return
    raise SystemExit(what)


stars = made_up(20000)
# one star exactly on the root's centre planes, and one on a corner of the cube: each must land in one tile
stars[0]["x"], stars[0]["y"], stars[0]["z"] = [np.float32(c + T.CUBE_SIDE / 2) for c in T.CUBE_MIN]
stars[1]["x"], stars[1]["y"], stars[1]["z"] = T.CUBE_MIN
types = rng.integers(0, 256, len(stars)).astype(np.uint8)
objects = dict(star_count=len(stars), hosts=[[5, 0, 0, 0, "a"], [17, 0, 0, 0, "b"]], planets={"5": [], "17": []},
               white_dwarfs=[[900, 0, 0, 0], [5, 0, 0, 0]], black_holes=[dict(row=19999), dict(row=None)])
tiles = tree(stars)
T.check(stars, tiles, tile_stars=K, fold=FOLD, page_stars=PAGE)
assert len(tiles) > 8 and max(t["level"] for t in tiles) >= 2, "the made-up stars should need a tree, not one tile"

with tempfile.TemporaryDirectory() as tmp:
    out = pathlib.Path(tmp)
    summary = T.write(stars, tiles, out, types, objects, source=dict(file="made up"), tile_stars=K, fold=FOLD, page_stars=PAGE)
    d = build_dir(out)
    assert d.name == summary["build"] and T.BUILD.fullmatch(d.name)
    head, read = from_disk(out)
    assert (head["version"], head["stars"], head["page_stars"], head["tile_stars"], head["first_row"]) == (T.VERSION, len(stars), PAGE, K, 0)
    assert head["cube_min"] == T.CUBE_MIN and head["cube_side"] == T.CUBE_SIDE
    assert summary == json.loads((d / "build.json").read_text()) and summary["tiles"] == len(read)
    assert json.loads((out / "tiles.json").read_text())["stars"] == len(stars)

    # Every star in exactly one tile: the tiles' records, laid end to end, are the file's records in another order.
    laid = np.concatenate([t["stars"] for t in read])
    assert len(laid) == len(stars)
    assert np.array_equal(np.sort(laid.view(np.void)), np.sort(stars.view(np.void)))
    to_tile = np.fromfile(d / "rows" / "to-tile.bin", dtype="<u4")
    to_file = np.fromfile(d / "rows" / "to-file.bin", dtype="<u4")
    assert np.array_equal(np.sort(to_file), np.arange(len(stars)))                      # each row of the file once
    assert np.array_equal(to_tile[to_file], np.arange(len(stars)))                      # the two maps undo each other
    assert laid.tobytes() == stars[to_file].tobytes()                                   # and say where each star went
    # The rows objects.json names, in tile order: each the same star.
    rows = json.loads((d / "rows.json").read_text())
    assert rows["file"] == [5, 17, 900, 19999]
    assert all(laid[t].tobytes() == stars[f].tobytes() for f, t in zip(rows["file"], rows["tiles"]))
    # A tile's first row is the stars before it, and its star types travel with its stars.
    for t in read:
        assert np.array_equal(t["stars"], laid[t["row"]:t["row"] + t["count"]])
        assert np.array_equal(np.fromfile(d / "v" / f"{t['path']}.t", dtype=np.uint8), types[to_file[t["row"]:t["row"] + t["count"]]])

    # The light adds up, from the files alone: all tiles to the stars, each page to its tile, each tile to its parent.
    total = T.light_of(stars["p"] & 0xFFFF).sum()
    assert np.isclose(sum(T.light_of(t["stars"]["p"] & 0xFFFF).sum() for t in read), total, rtol=1e-12)
    assert np.isclose(sum(t["own"].sum() for t in read), total, rtol=1e-6)               # the index keeps single precision
    assert np.isclose(read[0]["own"].sum() + read[0]["below"].sum(), total, rtol=1e-6)
    for i, t in enumerate(read):
        s, code = t["stars"], (t["stars"]["p"] & 0xFFFF).astype(np.int64)
        o = ((s["x"] > t["centre"][0]).astype(int) | ((s["y"] > t["centre"][1]).astype(int) << 1) | ((s["z"] > t["centre"][2]).astype(int) << 2))
        assert np.allclose(np.bincount(o, weights=T.light_of(code), minlength=8), t["own"], rtol=1e-5)
        assert len(t["pages"]) == -(-t["count"] // PAGE)
        for k, (brightest, by, at) in enumerate(t["pages"]):
            part = slice(k * PAGE, (k + 1) * PAGE)
            assert brightest == code[part][0] == code[part].min()
            assert np.array_equal(at, [s["x"][part][0], s["y"][part][0], s["z"][part][0]])       # where the brightest is
            assert np.allclose(np.bincount(o[part], weights=T.light_of(code[part]), minlength=8), by, rtol=1e-5)
        assert (np.diff(code) >= 0).all()                                                # brightest first
        for a, c in zip("xyz", t["centre"]):
            assert (np.abs(s[a].astype(np.float64) - c) <= t["half"]).all()               # inside its cube
        kids = [c for c in read if c["parent"] == i]
        assert sorted(c["octant"] for c in kids) == [k for k in range(8) if t["children"] >> k & 1]
        for c in kids:
            assert c["path"] == t["path"] + str(c["octant"]) and c["level"] == t["level"] + 1 and c["half"] == t["half"] / 2
            assert np.isclose(t["below"][c["octant"]], c["own"].sum() + c["below"].sum(), rtol=1e-5)
            assert c["count"] >= FOLD                                                     # a smaller child is folded into its parent
            assert (c["stars"]["p"] & 0xFFFF).min() >= code[:K].max()                     # the parent took the brightest
        if kids:
            assert t["count"] >= K                                                        # a tile with children is full
    # Each tile's map, from the files alone: every star of its cube (its own and all below) in the cell it lies in, by
    # colour bin, to a half float's rounding; the light's place in each cell where the stars' light-weighted mean is
    G, B = head["grid"], head["bins"]
    assert (G, B) == (8, T.BINS) and all(t["map_bytes"] % 16 == 0 for t in read)
    for i, t in enumerate(read):
        inside = [t["stars"]]
        stack = [c for c in range(len(read)) if read[c]["parent"] == i]
        while stack:
            c = stack.pop(); inside.append(read[c]["stars"]); stack += [k for k in range(len(read)) if read[k]["parent"] == c]
        s = np.concatenate(inside)
        p = np.stack([s["x"], s["y"], s["z"]], 1).astype(np.float64)
        side = 2 * t["half"] / G
        ijk = np.clip(np.ceil((p - (t["centre"] - t["half"])) / side) - 1, 0, G - 1).astype(np.int64)   # upper faces in, as octants
        cell = (ijk[:, 0] * G + ijk[:, 1]) * G + ijk[:, 2]
        light, colour = T.light_of(s["p"] & 0xFFFF), ((s["p"] >> 16) & 0xFF).astype(np.int64) * B // 256
        cells, mask, place, got = t["map"]
        assert np.array_equal(cells, np.unique(cell)) and len(cells) == t["map_cells"]
        want = np.bincount(np.searchsorted(cells, cell) * B + colour, weights=light, minlength=len(cells) * B).reshape(-1, B)
        assert np.array_equal(mask, (want > 0) @ (1 << np.arange(B)))
        # a half float: 2^-11 of the value, or below 2^-14 of the scale its least step, 2^-24 of the scale
        assert np.allclose(got * t["map_scale"], want[want > 0], rtol=2 ** -11, atol=2 ** -25 * t["map_scale"])
        assert np.isclose(got.sum() * t["map_scale"], t["own"].sum() + t["below"].sum(), rtol=1e-3)
        k = np.searchsorted(cells, cell)
        mean = np.stack([np.bincount(k, weights=light * p[:, a]) for a in range(3)], 1) / np.bincount(k, weights=light)[:, None]
        corner = (t["centre"] - t["half"]) + np.stack([cells // (G * G), cells // G % G, cells % G], 1) * side
        assert (np.abs(corner + place / 255 * side - mean) <= side / 255).all()
    # The Sun is a third of the way along every cube that holds it, never near a face.
    for t in read:
        if all(abs(c) < t["half"] for c in t["centre"]):
            assert all(0.3 * t["half"] < t["half"] - abs(c) for c in t["centre"])

    # Building the same stars again gives the same files, byte for byte, in a folder of the same name.
    again = pathlib.Path(tmp) / "again"
    s2 = T.write(stars, tree(stars), again, types, objects, source=dict(file="made up"), tile_stars=K, fold=FOLD, page_stars=PAGE)
    assert s2["build"] == summary["build"]
    for f in sorted((d / "v").iterdir()):
        assert f.read_bytes() == (again / s2["build"] / "v" / f.name).read_bytes(), f.name
    # Other stars make another build: tiles.json names it, the old build goes, anything else in the folder stays.
    (again / "stars-notmine").mkdir()
    (again / "stars-0123456789abcdef").mkdir()                                            # named like a build, but no index
    s3 = T.write(stars[:3000], tree(stars[:3000]), again, tile_stars=K, fold=FOLD, page_stars=PAGE)
    assert s3["build"] != s2["build"] and build_dir(again).name == s3["build"]
    assert sorted(p.name for p in again.iterdir()) == sorted([s3["build"], "stars-notmine", "stars-0123456789abcdef", "tiles.json"])
    assert sum(t["count"] for t in from_disk(again)[1]) == 3000 and not list((build_dir(again) / "v").glob("*.t"))
    assert not (build_dir(again) / "rows.json").exists()
    # objects.json for other stars stops the build
    fails("objects.json for other stars was taken", lambda: T.write(stars[:3000], tree(stars[:3000]), again, objects=objects,
          tile_stars=K, fold=FOLD, page_stars=PAGE), ValueError)

# The index of a later version, with a longer header and longer records, is still read: the header says how long.
later = T.pack_index(tiles, len(stars), PAGE, K, header_bytes=T.HEADER.size + 24, tile_bytes=T.TILE.size + 96,
                     page_bytes=T.PAGE.size + 32, version=T.VERSION + 1, first_row=1000)
h2, t2 = T.read_index(later)
assert h2["version"] == T.VERSION + 1 and h2["first_row"] == 1000 and t2[0]["row"] == 1000
assert [(t["path"], t["count"], t["first_page"]) for t in t2] == [(t["path"], t["count"], t["first_page"]) for t in read]
assert all(np.array_equal(a["own"], b["own"]) and [p[0] for p in a["pages"]] == [p[0] for p in b["pages"]] for a, b in zip(t2, read))
for bad in (later[:-1], b"XXXX" + later[4:], later[:10]):
    fails("a broken index was read", lambda: T.read_index(bad), ValueError)

# Fewer stars than a tile holds: one tile, the root, and nothing folded or cut.
few = tree(stars[:300])
T.check(stars[:300], few, tile_stars=K, fold=FOLD, page_stars=PAGE)
assert len(few) == 1 and few[0]["path"] == "r" and len(few[0]["rows"]) == 300 and len(few[0]["pages"]) == 5
# All in one place: no cube ever splits them, so the tree stops at its deepest level with everything in the last tile.
same = made_up(2000)
same["x"], same["y"], same["z"] = 1.5, 2.5, 3.5
deep = tree(same, max_level=2)
T.check(same, deep, tile_stars=K, fold=FOLD, page_stars=PAGE)
assert [(t["level"], len(t["rows"])) for t in deep] == [(0, K), (1, K), (2, 2000 - 2 * K)]
# A star outside the cube stops the build: it would be in no tile.
out_there = stars[:10].copy()
out_there[3]["x"] = T.CUBE_MIN[0] - 1
fails("a star outside the cube was accepted", lambda: T.build(out_there), ValueError)
# The check itself fails on a star in two tiles, and on light that does not add up.
broken = tree(stars)
broken[1]["rows"] = np.concatenate([broken[1]["rows"][:-1], broken[2]["rows"][:1]])
fails("a star in two tiles passed the check", lambda: T.check(stars, broken, tile_stars=K, fold=FOLD, page_stars=PAGE), AssertionError)
broken = tree(stars)
broken[3]["own"] = broken[3]["own"] * 1.001
fails("light that does not add up passed the check", lambda: T.check(stars, broken, tile_stars=K, fold=FOLD, page_stars=PAGE), AssertionError)
# Cells that held their lower faces (floor) would put the star on the root's middle planes in one cell of the root's map
# and another of its child's: the check that a map less its stars and its children's maps is nothing fails
kept_rule = T.cell_of
T.cell_of = lambda pos, lo, side, grid: np.clip(np.floor((pos - lo) / side), 0, grid - 1).astype(np.int64)
fails("maps whose cells disagree with the octants passed the check", lambda: T.check(stars, tree(stars), tile_stars=K, fold=FOLD, page_stars=PAGE), AssertionError)
T.cell_of = kept_rule
print("tiles: ok")
