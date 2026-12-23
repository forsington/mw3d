"""Cut the atlas's stars into tiles, so the viewer can hold and draw a part of them (#100).

Run from pipeline/:  uv run build_tiles.py      (after viewer/export.py, viewer/star_types.py and viewer/objects.py)
Reads <look>/stars.bin, <look>/star-types.bin if it is there, and viewer/objects.json. Writes into the folder in
ATLAS_TILES, by default <data>/tiles:

  tiles.json                    which build is current, and its numbers: the one file a reader asks for first
  stars-<build>/v/index.bin     the tree, see INDEX below
  stars-<build>/v/<path>.bin    one tile: the 16-byte records of stars.bin, unchanged, brightest first
  stars-<build>/v/<path>.t      the tile's bytes of star-types.bin, in the same order (only with star-types.bin)
  stars-<build>/rows.json       the tile-order row of every star viewer/objects.json names by its row of stars.bin
  stars-<build>/rows/to-tile.bin   uint32 per star: its row in stars.bin -> its row in tile order
  stars-<build>/rows/to-file.bin   the other way. The server translates with these two while the cards are kept by
                                   row of stars.bin; they are not served
  stars-<build>/build.json      what was built, from which files, and the checks it passed

<build> is a hash of everything in the folder, so a file's URL names its content and can be cached for good. A new
build goes into a new folder; tiles.json is switched to it last, and older builds are then removed.

v is the set of stars with a measured placement; the estimated layer becomes a second tree beside it, e.

The tree. One cube holds every star. A tile keeps the TILE_STARS brightest stars of its cube, by absolute magnitude,
that no tile above it took, and hands the rest to its eight children. A child that would get fewer than FOLD stars is
not made: its stars stay in the parent, after the brightest. So every star is in exactly one tile, a tile's stars are
in order of brightness, and a tile is read and drawn in pages of PAGE_STARS from its start.

A star's row in tile order is its place when the tiles are laid end to end in index order (a parent before its
children, children by octant). A tile's path names its octants from the root: r, r3, r35. An octant's bit 0 is set
when x is above the cube's centre, bit 1 for y, bit 2 for z; a star on the centre plane is below it.

The cube is not centred on the Sun or on the galactic centre: the Sun sits a third of the way along each edge, and so
a third of the way along the edge of every cube that holds it (a third is 0.010101... in binary), never on a face or
a corner. On a corner, eight tiles at every level would touch the camera where it opens. A third of the way along
asks for a cube of 131,072 pc to hold the stars 25 kpc from the Sun on every side.

INDEX (little-endian). The header gives the size of its own records, so a reader takes the fields it knows and steps
over the rest: sums of light for each class of certainty can be added to the records later, with a new version,
without touching a tile's star file.
  header   "MWTI", u32 version, u32 header bytes, u32 tile record bytes, u32 page record bytes, u32 tiles, u32 pages,
           u32 PAGE_STARS, u64 stars, u64 the tree's first row, f32 x3 the cube's lowest corner, f32 its side,
           u32 TILE_STARS, u32 0
  tile     u32 parent (0xffffffff: the root), u8 octant, u8 level, u8 which children exist, u8 0, u32 stars,
           u32 its first page, f32 x8 its own stars' light by octant, f32 x8 the light of everything below it by octant
  page     u32 the magnitude code of its brightest star (as in a star's record), f32 x8 its light by octant,
           f32 x3 where its brightest star is (version 2: how bright the page can look from the camera, and when a
           page still to come would show)
A tile's first row is the tree's first row and the stars of the tiles before it. Light is 10^(-0.4 M) from the
magnitude in the star's record, the number the viewer draws with.
"""
import hashlib
import json
import os
import pathlib
import re
import shutil
import struct
import sys

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[1]

VERSION = 2
MAGIC = b"MWTI"
TILE_STARS = 65536
PAGE_STARS = 8192
FOLD = 8192                      # one page: a smaller child is not worth a file
# the Sun at 43,690 of 131,072 pc along each edge: a third, to the nearest parsec, so every cube's edge is a whole number
CUBE_MIN = (-43690.0, -43690.0, -43690.0)
CUBE_SIDE = 131072.0
MAX_LEVEL = 20                   # a cube of an eighth of a parsec: nothing is cut finer
HEADER = struct.Struct("<4s7IQQ4f2I")
TILE = struct.Struct("<I4B2I16f")
PAGE = struct.Struct("<I8f3f")
STAR = np.dtype([("x", "<f4"), ("y", "<f4"), ("z", "<f4"), ("p", "<u4")])
BUILD = re.compile(r"stars-[0-9a-f]{16}")


def light_of(code):
    """10^(-0.4 M) for a record's magnitude code, round((M + 15) * 1000)."""
    return np.power(10.0, -0.4 * (np.asarray(code, np.float64) / 1000.0 - 15.0))


def octants(stars, rows, centre):
    return ((stars["x"][rows] > centre[0]).astype(np.uint8) | ((stars["y"][rows] > centre[1]).astype(np.uint8) << 1)
            | ((stars["z"][rows] > centre[2]).astype(np.uint8) << 2))


def build(stars, tile_stars=TILE_STARS, fold=FOLD, cube_min=CUBE_MIN, cube_side=CUBE_SIDE, max_level=MAX_LEVEL):
    """The tree for these records. Returns the tiles in index order, each a dict with parent, octant, level, path, the
    cube's centre and half side, and rows: the stars it keeps, as rows of the input, brightest first."""
    n = len(stars)
    lo = np.array(cube_min, np.float64)
    pos = np.stack([stars["x"], stars["y"], stars["z"]], axis=1)
    if n and not ((pos >= lo).all() and (pos <= lo + cube_side).all() and np.isfinite(pos).all()):
        raise ValueError("a star lies outside the cube: build with a larger one")
    code = (stars["p"] & 0xFFFF).astype(np.int64)
    tiles = []

    def brightest_first(rows):
        return rows[np.lexsort((rows, code[rows]))]      # ties by row, so two builds of one file agree

    def cut(rows, parent, octant, level, centre, half, path):
        me = len(tiles)
        tile = dict(parent=parent, octant=octant, level=level, path=path, centre=centre, half=half, children=0)
        tiles.append(tile)
        rows = brightest_first(rows)
        if len(rows) <= tile_stars or level >= max_level:
            tile["rows"] = rows
            return
        keep, rest = rows[:tile_stars], rows[tile_stars:]
        o = octants(stars, rest, centre)
        down = []
        for k in range(8):
            sel = rest[o == k]
            if len(sel) >= fold:
                down.append((k, sel))
            elif len(sel):
                keep = np.concatenate([keep, sel])
        tile["rows"] = brightest_first(keep) if len(keep) > tile_stars else keep
        for k, sel in down:
            tile["children"] |= 1 << k
            step = np.array([1 if k & 1 else -1, 1 if k & 2 else -1, 1 if k & 4 else -1]) * (half / 2)
            cut(sel, me, k, level + 1, centre + step, half / 2, path + str(k))

    cut(np.arange(n, dtype=np.int64), -1, 0, 0, lo + cube_side / 2, cube_side / 2, "r")
    return tiles


def sums(stars, tiles, page_stars=PAGE_STARS):
    """Adds to each tile: own (its stars' light by octant), below (the light of every tile under it, by the octant the
    child is in), pages (per page: the brightest magnitude code, the light by octant and where its brightest star is),
    and row (its first row in
    tile order)."""
    code = (stars["p"] & 0xFFFF).astype(np.int64)
    row = 0
    for t in tiles:
        rows = t["rows"]
        light = light_of(code[rows])
        o = octants(stars, rows, t["centre"]).astype(np.int64)
        page = np.arange(len(rows)) // page_stars
        n_pages = -(-len(rows) // page_stars)
        by = np.bincount(page * 8 + o, weights=light, minlength=n_pages * 8).reshape(n_pages, 8)
        first = rows[::page_stars]
        at = np.stack([stars["x"][first], stars["y"][first], stars["z"][first]], axis=1).astype(np.float64)
        t["pages"] = [(int(code[first[k]]), by[k], at[k]) for k in range(n_pages)]
        t["own"] = by.sum(axis=0) if n_pages else np.zeros(8)
        t["below"] = np.zeros(8)
        t["row"] = row
        row += len(rows)
    for t in reversed(tiles):                             # a child comes after its parent, so its sums are done first
        if t["parent"] >= 0:
            tiles[t["parent"]]["below"][t["octant"]] += t["own"].sum() + t["below"].sum()
    return tiles


def pack_index(tiles, n_stars, page_stars=PAGE_STARS, tile_stars=TILE_STARS, cube_min=CUBE_MIN, cube_side=CUBE_SIDE,
               first_row=0, tile_bytes=TILE.size, page_bytes=PAGE.size, header_bytes=HEADER.size, version=VERSION):
    """The bytes of index.bin. Larger record sizes than this version's leave zeros after each record: what a later
    version's index looks like to this one's reader."""
    n_pages = sum(len(t["pages"]) for t in tiles)
    head = HEADER.pack(MAGIC, version, header_bytes, tile_bytes, page_bytes, len(tiles), n_pages, page_stars, n_stars,
                       first_row, *cube_min, cube_side, tile_stars, 0)
    out = [head + bytes(header_bytes - HEADER.size)]
    first = 0
    for t in tiles:
        rec = TILE.pack(t["parent"] & 0xFFFFFFFF, t["octant"], t["level"], t["children"], 0, len(t["rows"]), first,
                        *t["own"], *t["below"])
        out.append(rec + bytes(tile_bytes - TILE.size))
        first += len(t["pages"])
    for t in tiles:
        for brightest, by, at in t["pages"]:
            out.append(PAGE.pack(brightest, *by, *at) + bytes(page_bytes - PAGE.size))
    return b"".join(out)


def read_index(data):
    """index.bin back into a header and its tiles, taking the record sizes from the header. A later version, whose
    records are longer, is read as far as this one knows it."""
    if len(data) < HEADER.size:
        raise ValueError("not a tile index")
    magic, version, header_bytes, tile_bytes, page_bytes, n_tiles, n_pages, page_stars, n_stars, first_row, x, y, z, side, \
        tile_stars, _ = HEADER.unpack_from(data, 0)
    if magic != MAGIC:
        raise ValueError("not a tile index")
    if header_bytes < HEADER.size or tile_bytes < TILE.size or page_bytes < PAGE.size \
            or len(data) != header_bytes + n_tiles * tile_bytes + n_pages * page_bytes:
        raise ValueError("the tile index is cut short or its records are smaller than this reader knows")
    head = dict(version=version, tiles=n_tiles, pages=n_pages, page_stars=page_stars, stars=n_stars, first_row=first_row,
                cube_min=(x, y, z), cube_side=side, tile_stars=tile_stars)
    tiles, at_pages, row = [], header_bytes + n_tiles * tile_bytes, first_row
    for i in range(n_tiles):
        f = TILE.unpack_from(data, header_bytes + i * tile_bytes)
        parent = -1 if f[0] == 0xFFFFFFFF else f[0]
        if parent < 0:
            path, half = "r", side / 2
            centre = np.array([x, y, z], np.float64) + half
        else:
            p = tiles[parent]
            path, half = p["path"] + str(f[1]), p["half"] / 2
            centre = p["centre"] + np.array([1 if f[1] & 1 else -1, 1 if f[1] & 2 else -1, 1 if f[1] & 4 else -1]) * half
        pages = []
        for k in range(-(-f[5] // page_stars)):
            g = PAGE.unpack_from(data, at_pages + (f[6] + k) * page_bytes)
            pages.append((g[0], np.array(g[1:9]), np.array(g[9:12])))
        tiles.append(dict(parent=parent, octant=f[1], level=f[2], children=f[3], count=f[5], first_page=f[6], path=path,
                          centre=centre, half=half, own=np.array(f[7:15]), below=np.array(f[15:23]), pages=pages, row=row))
        row += f[5]
    return head, tiles


def check(stars, tiles, tile_stars=TILE_STARS, fold=FOLD, page_stars=PAGE_STARS):
    """Every star in exactly one tile, the light adds up, and the tree keeps its rules. Raises AssertionError."""
    n = len(stars)
    code = (stars["p"] & 0xFFFF).astype(np.int64)
    order = np.concatenate([t["rows"] for t in tiles]) if tiles else np.zeros(0, np.int64)
    assert len(order) == n, f"{len(order):,} stars in the tiles, {n:,} in the file"
    assert (np.bincount(order, minlength=n) == 1).all(), "a star is in no tile or in two"
    total = light_of(code).sum()
    own = sum(t["own"].sum() for t in tiles)
    assert np.isclose(own, total, rtol=1e-9), f"the tiles hold {own} of light, the stars {total}"
    assert np.isclose(tiles[0]["own"].sum() + tiles[0]["below"].sum(), total, rtol=1e-9), "the root and what is below it do not add up to the stars' light"
    kids = {}
    for i, t in enumerate(tiles):
        kids.setdefault(t["parent"], []).append(i)
    for i, t in enumerate(tiles):
        rows = t["rows"]
        assert len(rows), f"tile {t['path']} is empty"
        assert (np.diff(code[rows]) >= 0).all(), f"tile {t['path']} is not brightest first"
        for a, c in zip("xyz", t["centre"]):
            assert (np.abs(stars[a][rows].astype(np.float64) - c) <= t["half"]).all(), f"tile {t['path']} holds a star outside its cube"
        assert len(t["pages"]) == -(-len(rows) // page_stars)
        assert np.allclose(sum(by for _, by, _ in t["pages"]), t["own"], rtol=1e-9), f"tile {t['path']}: its pages' light is not its own"
        assert [b for b, _, _ in t["pages"]] == [int(code[rows[k]]) for k in range(0, len(rows), page_stars)]
        if t["parent"] >= 0:
            p = tiles[t["parent"]]
            assert p["children"] >> t["octant"] & 1 and t["parent"] < i
            assert len(rows) >= min(fold, tile_stars), f"tile {t['path']} is smaller than a tile may be"
            # the parent took its cube's brightest first: nothing here is brighter than the last of those
            assert code[rows[0]] >= code[p["rows"][:tile_stars]].max(), f"tile {t['path']} holds a star brighter than its parent's"
        mine = [tiles[c] for c in kids.get(i, [])]
        assert sorted(c["octant"] for c in mine) == [k for k in range(8) if t["children"] >> k & 1]
        for c in mine:
            assert np.isclose(t["below"][c["octant"]], c["own"].sum() + c["below"].sum(), rtol=1e-9)


def object_rows(objects):
    """Every row of stars.bin that viewer/objects.json names: planet hosts, white dwarfs, black holes' companions."""
    rows = {h[0] for h in objects["hosts"]} | {int(r) for r in objects["planets"]} | {w[0] for w in objects["white_dwarfs"]}
    rows |= {b["row"] for b in objects["black_holes"] if b.get("row") is not None}
    return sorted(rows)


def write(stars, tiles, out, types=None, objects=None, source=None, tile_stars=TILE_STARS, fold=FOLD,
          page_stars=PAGE_STARS, cube_min=CUBE_MIN, cube_side=CUBE_SIDE):
    """The files of a build, into a new folder in out named by their content; then tiles.json names it and older builds
    are removed. Returns the build's summary (build.json)."""
    out = pathlib.Path(out)
    out.mkdir(parents=True, exist_ok=True)
    n = len(stars)
    new = out / "stars.new"
    if new.exists():
        shutil.rmtree(new)
    (new / "v").mkdir(parents=True)
    (new / "rows").mkdir()
    digest = hashlib.sha256()
    order = np.concatenate([t["rows"] for t in tiles]) if tiles else np.zeros(0, np.int64)
    for t in tiles:
        b = stars[t["rows"]].tobytes()
        (new / "v" / f"{t['path']}.bin").write_bytes(b)
        digest.update(t["path"].encode() + b)
        if types is not None:
            b = types[t["rows"]].tobytes()
            (new / "v" / f"{t['path']}.t").write_bytes(b)
            digest.update(t["path"].encode() + b".t" + b)
    index = pack_index(tiles, n, page_stars, tile_stars, cube_min, cube_side)
    (new / "v" / "index.bin").write_bytes(index)
    digest.update(index)
    to_tile = np.empty(n, np.uint32)
    to_tile[order] = np.arange(n, dtype=np.uint32)
    to_tile.astype("<u4").tofile(new / "rows" / "to-tile.bin")
    order.astype("<u4").tofile(new / "rows" / "to-file.bin")
    rows = None
    if objects is not None:
        if objects["star_count"] != n:
            raise ValueError(f"objects.json was built for {objects['star_count']:,} stars, stars.bin has {n:,}: rerun objects.py")
        named = object_rows(objects)
        rows = dict(file=named, tiles=[int(to_tile[r]) for r in named])
        b = json.dumps(rows, separators=(",", ":")).encode()
        (new / "rows.json").write_bytes(b)
        digest.update(b"rows.json" + b)

    # read back what was written: the files, not the arrays in memory, are what the viewer gets
    head, back = read_index((new / "v" / "index.bin").read_bytes())
    assert head["stars"] == n and len(back) == len(tiles) and head["version"] == VERSION
    laid = []
    for t, b in zip(tiles, back):
        assert (b["path"], b["count"], b["row"]) == (t["path"], len(t["rows"]), t["row"])
        got = np.fromfile(new / "v" / f"{b['path']}.bin", dtype=STAR)
        assert got.tobytes() == stars[t["rows"]].tobytes(), f"tile {b['path']} on disk is not the stars it should hold"
        laid.append(got)
    laid = np.concatenate(laid) if laid else np.zeros(0, STAR)
    back_file = np.fromfile(new / "rows" / "to-file.bin", dtype="<u4")
    back_tile = np.fromfile(new / "rows" / "to-tile.bin", dtype="<u4")
    assert laid.tobytes() == stars[back_file].tobytes(), "the row map does not say where each star went"
    assert np.array_equal(back_tile[back_file], np.arange(n)), "the two row maps do not undo each other"
    light = light_of(laid["p"] & 0xFFFF).sum()
    assert np.isclose(light, light_of(stars["p"] & 0xFFFF).sum(), rtol=1e-12), "the tile files' light is not the stars'"

    name = "stars-" + digest.hexdigest()[:16]
    sizes = np.array([len(t["rows"]) for t in tiles])
    summary = dict(
        build=name, version=VERSION, stars=n, tiles=len(tiles), pages=int(sum(len(t["pages"]) for t in tiles)),
        tile_stars=tile_stars, page_stars=page_stars, fold=fold, cube_min=list(cube_min), cube_side=cube_side,
        levels=int(max(t["level"] for t in tiles)) + 1, smallest_cube_pc=float(min(t["half"] for t in tiles) * 2),
        tile_stars_median=int(np.median(sizes)), tile_stars_largest=int(sizes.max()), tile_stars_smallest=int(sizes.min()),
        tile_bytes=int(sizes.sum() * 16), index_bytes=len(index), star_types=types is not None,
        object_rows=len(rows["file"]) if rows else 0, light=float(light), source=source,
        checks=["every star in exactly one tile", "the tiles' light adds up to the stars', by tile, page and octant",
                "each tile brightest first and inside its cube", "the files read back equal the stars", "the row maps undo each other"])
    (new / "build.json").write_text(json.dumps(summary, indent=1))
    final = out / name
    if final.exists():
        shutil.rmtree(final)                              # the same content built again
    new.rename(final)
    pointer = out / "tiles.json.new"
    pointer.write_text(json.dumps({k: summary[k] for k in ("build", "version", "stars", "tiles", "pages", "page_stars", "star_types")}))
    pointer.replace(out / "tiles.json")
    for old in out.iterdir():                             # only folders this step wrote: named so, holding an index
        if old != final and old.is_dir() and BUILD.fullmatch(old.name) and (old / "v" / "index.bin").exists():
            shutil.rmtree(old)
    return summary


def sha(path):
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 24), b""):
            digest.update(block)
    return digest.hexdigest()[:16]


def main():
    data = pathlib.Path(os.environ.get("ATLAS_DATA") or ROOT / "data").resolve()
    look = pathlib.Path(os.environ.get("ATLAS_LOOK") or data / "look").resolve()
    out = pathlib.Path(os.environ.get("ATLAS_TILES") or data / "tiles").resolve()
    src = look / "stars.bin"
    stars = np.fromfile(src, dtype=STAR)
    print(f"{len(stars):,} stars from {src.name}")
    types = None
    if (look / "star-types.bin").exists():
        types = np.fromfile(look / "star-types.bin", dtype=np.uint8)
        if len(types) != len(stars):
            sys.exit(f"star-types.bin is for {len(types):,} stars, stars.bin has {len(stars):,}: rerun star_types.py")
    objects = json.loads((ROOT / "viewer" / "objects.json").read_text())
    tiles = sums(stars, build(stars))
    check(stars, tiles)
    source = dict(file=src.name, bytes=src.stat().st_size, sha256=sha(src))
    if types is not None:
        source["star_types_sha256"] = sha(look / "star-types.bin")
    s = write(stars, tiles, out, types, objects, source=source)
    print(f"{s['tiles']:,} tiles, {s['pages']:,} pages, {s['levels']} levels, smallest cube {s['smallest_cube_pc']:g} pc; "
          f"a tile holds {s['tile_stars_smallest']:,} to {s['tile_stars_largest']:,} stars (median {s['tile_stars_median']:,}); "
          f"index {s['index_bytes']:,} bytes; {s['object_rows']:,} rows of objects.json; written to {out.name}/{s['build']}/")
    print("checks passed:", "; ".join(s["checks"]))


if __name__ == "__main__":
    main()
