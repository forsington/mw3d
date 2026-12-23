"""1.4's two layers of stars as two tile trees: v, the Measured layer, and e, the Estimated layer (#99, #100).

    uv run build_layers.py needs                    # 1. the stars that need their bias from all_source_astrometry
    uv run fetch_bulk.py layers_all_source_astrometry --max-output-gb 6 --min-free-gb 172
    uv run fetch_bulk.py lmc_smc_members            # 2. Gaia's list of the Magellanic Clouds' members, whole
    uv run build_layers.py build --g 17             # 3. the stars brighter than G 17
    uv run build_layers.py build                    #    every star

A stopped build resumes: run the same command again. Each pass keeps what it has finished (the classify pass in
groups of files, the dedup by band, the trees one at a time) and skips it on the next run; --fresh starts over.

Reads data/gaia_source_all, data/bailer_jones (its files are named as gaia_source_all's, with the same stars),
data/lmc_smc_members, the fetched bias rows, and today's atlas: data/stars/stars.parquet, data/look/stars.bin,
data/look/star-types.bin and viewer/objects.json (ATLAS_STARS and ATLAS_LOOK: another data/stars and data/look). Writes only inside data/layers-1.4: the build into
data/layers-1.4/g17 (or all), its working files into data/layers-1.4/work-g17 (or work-all), removed at the end.
It stops before the disk would have less than FREE_FLOOR free, and says what it would need.

WHO IS IN WHICH LAYER. Words as in GLOSSARY.md.

  Measured (v)   a star the recipe's measured test passes (recipe.is_measured, recipe.placement_kind), from the full
                 fetch; and every star of today's atlas that passes it, or misses it and is a naked-eye star (V
                 below 6.5, a Hipparcos star's by its Hipparcos V: today's column naked_eye), with today's record
                 unchanged. Since #99's far stars that record places a naked-eye star that misses the bar by its
                 parallax when the allowed error is smaller than it, else at its Bailer-Jones estimate, and its
                 card says which (today's column placement: uncertain or estimated); a naked-eye star with neither
                 is not in today's file (build_stars.py, recipe.naked_eye_kind). Before, they kept any
                 parallax: R CrB stood at 25 kpc, 19 kpc above the disc, called Measured. Today's Hipparcos stars
                 stay as they are; the Gaia record a Hipparcos star stands in for is not drawn again.
  Estimated (e)  a star that is not Measured, has a Bailer-Jones photogeometric distance and a positive corrected
                 parallax, as build_sample.py has it: placed at the estimate, within 25 kpc of the galactic centre,
                 with a G magnitude, and not a member of a Magellanic Cloud (Gaia's own list, probability 0.5 or
                 more). Its record is made by today's recipe (build_stars.gaia_columns, viewer/export.py pack) with
                 the estimate as its distance; its certainty byte still says how well the parallax alone would
                 place it. A star of today's atlas that misses the bar and is not naked-eye goes here, where the
                 catalogue has it, whatever its own row of the full fetch says.
  Members        a star of a cluster or galaxy of clusters.csv (clusters.py: its proper motion and parallax agree with
                 the object's, or Gaia's list puts it in a Magellanic Cloud) is drawn at the object's distance, with
                 its depth, and carries the object's range: in v when its own parallax passes the bar, else in e,
                 whatever its estimate says, and whether or not it has one. The 25 kpc limit and the Cloud rule below
                 are for the other stars: a galaxy's members are drawn out to Leo I, 254 kpc away. Today's stars of v
                 that are members are moved along their line of sight to the object (members pass, then moved()).
  Left out       everything else, counted by reason: no parallax, no bias in either table, a corrected parallax not
                 positive, not measured and no estimate, a Cloud member (on Gaia's list, outside the Clouds'
                 cones), beyond 25 kpc, no G magnitude, behind the bulge (only with --behind-bulge), and a duplicate.
  Duplicates     rows within 120 mas of each other are one object (ESA's known issues, as build_stars.py): of two
                 stars of either layer closer than that, a star of today's atlas stays over a new one, then a
                 measured one over an estimated one, then the smaller parallax error, then the smaller source_id.
                 Every star that loses a pair is dropped. Stars fainter than the build's limit take part, so a
                 brighter build is the deeper build's stars brighter than its limit, exactly.
  G limit        --g L keeps the stars with G below L: Gaia's phot_g_mean_mag, for a Hipparcos record its Hp.

THE PASSES. Before them, the members pass (members_pass) reads the row groups of gaia_source_all that a cluster's or
galaxy's cone can reach and keeps its members by source_id. None holds a layer in memory: every pass works on a file, a sky band or a piece of a band of brightness
at a time, and each stops itself past its cap of memory (WORKER_CAP, DEDUP_CAP, TREE_CAP), counted as the footprint:
compressed and swapped memory included. The whole build stays under 8 GB (measured at G 17, 2026-12-23: the main
process 1.1 GB with today's stars, a classify worker 0.3, a dedup worker 0.6, the tree pass 0.1 more).

  classify   each file of gaia_source_all with its Bailer-Jones file, in parallel: the recipe, which layer or why
             left out (a code a row, kept compressed until the dedup is done), and the records of the placed stars
             brighter than the limit, appended to partitions on disk by tree and by magnitude code. Today's stars
             of v are added from today's files.
  dedup      bands of declination, chosen so a band's stars brighter than the limit fit in memory, each with a
             margin of 120 mas; the band's files are read again for the fainter stars, which are only looked up
             against the brighter ones. Pairs are found on a grid of 120 mas cells over the unit sphere and
             tested on the angle between the two directions.
  tree       per tree, twice through the partitions in order of brightness (magnitude code, then the short card's
             id), TREE_CHUNK rows at a time. A star arriving at a tile that holds fewer than TILE_STARS stars stays there, else it goes on to
             the child of its octant: the same tree build_tiles.build makes, tile for tile, as the stars arrive
             brightest first. The first time through counts the stars that reach each tile, so a child that would
             get fewer than FOLD stars is folded into its parent; the second appends each star to its tile's files
             on disk and sums the pages and light by octant.
  write      each tile's file is its map, then its records; then the index; the folder is named by a hash of it all.
             The maps are made here, children before their parent: a tile's own stars and its children's sums.
  check      every tile read back from disk: brightest first, inside its cube, the pages, the light by octant and
             the maps against the stars (build_tiles.check's rules), the counts against the partitions; no id
             twice in the two trees (the ids on disk, a part at a time); today's stars where the row map says, with
             today's records.

THE SHORT CARD. Beside each tile's <path>.bin and <path>.t, <path>.c holds 12 bytes a star, in the tile's order:
  u64  the star's Gaia DR4 source_id; for a record drawn from Hipparcos, its Hipparcos number with bit 63 set
  u16  near: the nearer bound over the star's distance d, times 65535, rounded (1 to 65535; 0: none)
  u16  far: d over the farther bound, times 65535, rounded (1 to 65535; 0: no far limit)
  (little-endian). d is the length of the star's position in its record, sqrt(x^2 + y^2 + z^2) of its three float32,
  so near = d * near / 65535 and far = d * 65535 / far. The bounds are its distance range (GLOSSARY.md): measured
  (and a naked-eye star placed by its parallax), 1000 / (corrected parallax +- its allowed error), as viewer/range.ts;
  estimated (a naked-eye star of v at its estimate too), Bailer-Jones' 16th and 84th percentiles. A full card of today's atlas is found by the id: today's cards hold the source_id and the hip.

THE BUILD FOLDER, in build_tiles.py's layout, with a second tree:

  tiles.json                       today's fields, for v; trees: ["v", "e"], as the viewer reads them; layers: each
                                   tree's numbers; today_stars: the stars of today's stars.bin the row maps are for;
                                   cards: the short card's format
  stars-<build>/v/, e/             each index.bin, and per tile <path>.bin, <path>.t and <path>.c. e's rows follow
                                   v's: its index's first row is v's count
  stars-<build>/rows.json          for the rows of today's stars.bin that viewer/objects.json names: file and tiles
                                   (rows in tile order, of either tree); left_out, the rows not drawn
  stars-<build>/rows/to-tile.bin   uint32 per row of today's stars.bin: its row in tile order, 0xffffffff when it is
                                   left out. Not served
  stars-<build>/rows/tile-file.bin the other way, for today's stars only: uint32 pairs (row in tile order, row of
                                   stars.bin), sorted. A row not in it is a star new in 1.4, with a short card only.
                                   Not served
  stars-<build>/build.json         what was built from what, the counts, the bytes and the checks

Names are kept by the star's ids: names.json and today's cards hold the Hipparcos number, the short card the Gaia id
(or the Hipparcos number), so a named star is found as today.
"""
import argparse
import hashlib
import json
import multiprocessing as mp
import os
import pickle
import shutil
import sys
import time
import zlib
from pathlib import Path

import duckdb
import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq

import build_stars as B
import build_tiles as T
import fetch_bulk as F
import recipe as R
import clusters as S

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "viewer"))
import export  # noqa: E402
import star_types  # noqa: E402

DATA = F.DATA
LAYERS = DATA / F.LAYERS
INPUTS = LAYERS / "inputs"
WORK = LAYERS / "work"
GAIA, BJ, CLOUD_LIST = DATA / "gaia_source_all", DATA / "bailer_jones", DATA / "lmc_smc_members"
# today's atlas: ATLAS_STARS and ATLAS_LOOK name a rebuilt one beside it (#99 far stars), as for build_stars.py and export.py
TODAY_STARS = Path(os.environ.get("ATLAS_STARS") or DATA / "stars")
TODAY_LOOK = Path(os.environ.get("ATLAS_LOOK") or DATA / "look")
TWIN = INPUTS / "all_source_astrometry"

LIMIT_BYTES = None                 # data/layers-1.4, working files included (--max-gb); none: the floor alone
FREE_FLOOR = 80 * 2 ** 30          # the disk's free space, never less (the owner, 2026-12-23: was 120 GiB)
GROUP_FILES = 32                   # files of gaia_source_all a classify job takes: what a stopped run keeps
WORKERS = 4                        # classify and check processes: 4 x WORKER_CAP + the main process's 2 GB = 8 GB at most
BAND_WORKERS = 2                   # dedup processes: each holds at most about 1.1 GB (DEDUP_CAP stops it at 2.5)
WORKER_CAP = 1.5e9                 # a classify worker's memory (footprint); the largest group's measured 1.14 GB
BAND_STARS = 3_000_000             # stars brighter than the limit in a band of the dedup: what a band holds whole
BAND_BATCH = 250_000               # rows of a file the dedup reads at once: the fainter stars go through in these
DEDUP_CAP = 2.5e9                  # a dedup worker's memory (its footprint, compressed and swapped included)
TREE_CHUNK = 250_000               # rows of a partition the tree pass holds at once: about 1.2 KB a row at its peak
SPILL_PARTS = 256                  # the check's ids on disk, in this many files
TREE_CAP = 1e9                     # what the tree pass adds to the main process (footprint): measured 0.35 GB at most
NAKED_EYE_V = 6.5
HIP_MARK = 1 << 63
DUPLICATE_ARCSEC = 0.120

# A row's code: which layer, or why it is left out (low six bits), and two flags.
V, E, TODAY_V, TODAY_HIP = 0, 1, 2, 3
NO_PARALLAX, NO_BIAS, NOT_POSITIVE, NO_ESTIMATE, CLOUDS, BEYOND, NO_G, BEHIND = 10, 11, 12, 13, 14, 15, 16, 17
BRIGHT, TODAY = 0x40, 0x80        # brighter than the limit; a star of today's atlas
REASONS = {NO_PARALLAX: "no_parallax", NO_BIAS: "no_bias_in_either_table", NOT_POSITIVE: "corrected_parallax_not_positive",
           NO_ESTIMATE: "not_measured_and_no_estimate", CLOUDS: "magellanic_clouds", BEYOND: "beyond_25_kpc",
           NO_G: "no_g_magnitude", BEHIND: "behind_the_bulge"}
# Behind the bulge (#99 far stars, off unless --behind-bulge): an estimated star within BULGE_L and BULGE_B degrees of
# the galactic centre's direction, whose corrected parallax is under its error (Bailer-Jones' prior alone places it),
# placed farther than BULGE_DIST_PC: there the prior's bulge and the dust put faint stars behind the centre
BEHIND_BULGE = os.environ.get("ATLAS_BEHIND_BULGE") == "1"     # read again by each spawned worker
BULGE_L, BULGE_B, BULGE_DIST_PC = 20.0, 15.0, 10000.0
# today's status of a Gaia id
TV, THIP, TE = 1, 2, 3            # in v from today's record; the record a Hipparcos star of v stands in for; leaves v

PART = np.dtype([("x", "<f4"), ("y", "<f4"), ("z", "<f4"), ("p", "<u4"), ("id", "<u8"), ("near", "<u2"), ("far", "<u2"),
                 ("t", "u1")])
SHORT = np.dtype([("id", "<u8"), ("near", "<u2"), ("far", "<u2")])
STAR = T.STAR
BUCKET_SHIFT = 6                   # partitions by magnitude code >> 6: 1,024 a tree
G_BINS = (17.0, 19.0)              # counts are also kept by G: below 17, 17 to 19, 19 and fainter, none
MEMBERS = ("member_ids", "member_obj", "member_dist", "member_near", "member_far")
GAIA_COLUMNS = ["source_id", "ra", "dec", "parallax", "parallax_error", "tentative_parallax_bias", "astrometry_origin",
                "ruwe", "bp_rp", "pseudocolour", "phot_g_mean_mag", "unreliable_astrometry", "ag", "ebpminrp"]


def step(name):
    print(f"[{time.strftime('%H:%M:%S')}] {name}", flush=True)


def held(folder=LAYERS):
    """What a folder takes on disk, in allocated blocks."""
    total = 0
    for root, _, files in os.walk(folder):
        for f in files:
            try:
                s = os.stat(os.path.join(root, f))
            except FileNotFoundError:
                continue
            total += max(s.st_size, s.st_blocks * 512)
    return total


class Room:
    """Stops the build before data/layers-1.4 holds more than LIMIT_BYTES or the disk has less than FREE_FLOOR free;
    keeps the most it held."""
    peak = 0

    @classmethod
    def check(cls, where=""):
        h, free = held(), shutil.disk_usage(LAYERS).free
        cls.peak = max(cls.peak, h)
        if (LIMIT_BYTES and h > LIMIT_BYTES) or free < FREE_FLOOR:
            sys.exit(f"STOPPED{where}: {LAYERS.name} holds {h / 1e9:.2f} GB (limit "
                     f"{LIMIT_BYTES / 1e9 if LIMIT_BYTES else 'none'}), {free / 2 ** 30:.0f} GiB free (floor {FREE_FLOOR / 2 ** 30:.0f})")
        return h

    @classmethod
    def ahead(cls, more, what):
        """Stops before a pass that would add more bytes than the disk can give and keep the floor."""
        free = shutil.disk_usage(LAYERS).free
        h = held()
        if free - more < FREE_FLOOR or (LIMIT_BYTES and h + more > LIMIT_BYTES):
            sys.exit(f"STOPPED before {what}: it needs about {more / 1e9:.1f} GB more; {free / 2 ** 30:.0f} GiB free, "
                     f"floor {FREE_FLOOR / 2 ** 30:.0f} GiB; {LAYERS.name} holds {h / 1e9:.2f} GB")
        print(f"  {what}: about {more / 1e9:.1f} GB more; {free / 2 ** 30:.0f} GiB free, floor {FREE_FLOOR / 2 ** 30:.0f} GiB", flush=True)


def footprint():
    """This process's memory, compressed and swapped included: macOS's footprint; on Linux resident plus swapped."""
    f = F.footprint_bytes()
    if f or not Path("/proc/self/status").exists():
        return f
    kb = {line.split(":")[0]: int(line.split()[1]) for line in Path("/proc/self/status").read_text().splitlines()
          if line.startswith(("VmRSS:", "VmSwap:"))}
    return 1024 * sum(kb.values())


# ------------------------------------------------------------------------------------------------ the short card

def short_card(ids, rec, near_pc, far_pc):
    """The short card of these stars (SHORT): their ids and their bounds over the distance their record gives."""
    d = np.sqrt(rec["x"].astype(np.float64) ** 2 + rec["y"].astype(np.float64) ** 2 + rec["z"].astype(np.float64) ** 2)
    near_pc, far_pc = np.asarray(near_pc, np.float64), np.asarray(far_pc, np.float64)
    out = np.zeros(len(d), SHORT)
    out["id"] = ids
    with np.errstate(invalid="ignore", divide="ignore"):
        u, v = near_pc / d, d / far_pc
    ok = np.isfinite(u) & (u > 0)
    out["near"] = np.where(ok, np.clip(np.round(np.nan_to_num(u) * 65535), 1, 65535), 0)
    ok = np.isfinite(v) & (v > 0)
    out["far"] = np.where(ok, np.clip(np.round(np.nan_to_num(v) * 65535), 1, 65535), 0)
    return out


def read_short(card, rec):
    """The bounds back from a short card and its record: near and far in pc (NaN: none; inf: no far limit)."""
    d = np.sqrt(rec["x"].astype(np.float64) ** 2 + rec["y"].astype(np.float64) ** 2 + rec["z"].astype(np.float64) ** 2)
    with np.errstate(divide="ignore"):
        near = np.where(card["near"] > 0, d * card["near"] / 65535, np.nan)
        far = np.where(card["far"] > 0, d * 65535 / card["far"].astype(np.float64), np.inf)
    return near, far


def measured_bounds(corrected, allowed):
    """A measured star's distance range: 1000 / (corrected parallax +- its allowed error), no far limit (inf) when the
    allowed error is not smaller than the parallax (viewer/range.ts)."""
    corrected, allowed = np.asarray(corrected, np.float64), np.asarray(allowed, np.float64)
    with np.errstate(divide="ignore", invalid="ignore"):
        return 1000.0 / (corrected + allowed), np.where(allowed < corrected, 1000.0 / (corrected - allowed), np.inf)


# ------------------------------------------------------------------------------------------------ classify

def star_rows(g, bias, measured, estimate, member=None):
    """The PART rows of placed stars: g their gaia_source_all columns, bias the bias used, measured which are measured
    (the others are placed at estimate = (pc, lower, upper)). As build_sample.sample_columns, then viewer/export.py
    and viewer/star_types.py. member: (object, distance, near, far) from member_lookup; a member (object >= 0) is
    drawn at its distance, with its object's range, whatever its own parallax or estimate says (clusters.py)."""
    est, lo, hi = estimate
    if member is not None and (member[0] >= 0).any():
        m = member[0] >= 0
        est, lo, hi = (np.where(m, member[i + 1], a) for i, a in enumerate((est, lo, hi)))
    else:
        m = np.zeros(len(est), bool)
    plx, err = g["parallax"], g["parallax_error"]
    with np.errstate(invalid="ignore", divide="ignore"):   # a member's parallax may not be positive: its object places it
        cols = B.gaia_columns(dict(ra=g["ra"], dec=g["dec"], parallax=plx, parallax_error=err, bias=bias, bp_rp=g["bp_rp"],
                                   pseudocolour=g["pseudocolour"], phot_g_mean_mag=g["phot_g_mean_mag"]))
    estimated = ~measured | m
    distance = np.where(estimated, est, cols["distance_pc"])
    xyz = R.placement(g["ra"], g["dec"], distance)
    abs_mag_v = R.absolute_mag(cols["v_mag"].astype(float), distance).astype(np.float32)
    origin, ruwe, unreliable = g["astrometry_origin"], g["ruwe"], g["unreliable_astrometry"]
    rel = R.allowed_relative_error(plx, bias, err, origin, ruwe, unreliable)
    rel = np.where(np.isfinite(rel), rel, 3.1)            # a member whose parallax is not positive: the least certain
    rec = export.pack(xyz[:, 0].astype(np.float32), xyz[:, 1].astype(np.float32), xyz[:, 2].astype(np.float32),
                      abs_mag_v, cols["colour_index"], rel, measured)
    types = star_types.type_bytes(rec["p"], np.nan_to_num(g["ag"].astype(np.float64)),
                                  np.nan_to_num(g["ebpminrp"].astype(np.float64)), abs_mag_v, cols["colour_index"])[0]
    m_near, m_far = measured_bounds(plx - bias, R.allowed_error(err, origin, ruwe, unreliable))
    card = short_card(g["source_id"].astype(np.uint64), rec, np.where(measured & ~m, m_near, lo), np.where(measured & ~m, m_far, hi))
    out = np.empty(len(rec), PART)
    for k in STAR.names:
        out[k] = rec[k]
    for k in SHORT.names:
        out[k] = card[k]
    out["t"] = types
    return out


def classify(g, estimate, twin_bias, in_clouds, today, g_limit, member=None):
    """Which layer each row of gaia_source_all goes to, or why it is left out. g: the row's columns (GAIA_COLUMNS, as
    numpy: floats NaN where null, astrometry_origin as strings, unreliable_astrometry as bool); estimate: the
    Bailer-Jones (pc, lower, upper), NaN where none; twin_bias: all_source_astrometry's bias, NaN where none;
    in_clouds: on Gaia's list of Cloud members; today: today's status of the id (0, TV, THIP or TE); member: the row's
    object and where it is drawn (member_lookup), none: no row is a member.
    Returns the codes, the PART rows of the placed stars brighter than the limit as {0: v, 1: e}, and what the
    recipe says of today's rows (for the checks)."""
    plx, err, tz = g["parallax"], g["parallax_error"], g["tentative_parallax_bias"]
    bias = np.where(np.isfinite(tz), tz, twin_bias)
    corrected = plx - bias
    origin, ruwe, unreliable = g["astrometry_origin"], g["ruwe"], g["unreliable_astrometry"]
    by_recipe = R.is_measured(plx, err, tz, bias, origin, ruwe, unreliable)
    measured = by_recipe & (today != TE)                          # a star of today's atlas that left v is not measured
    est = estimate[0]
    kind = R.placement_kind(measured, corrected, est)
    with np.errstate(divide="ignore", invalid="ignore"):
        distance = np.where(kind == R.ESTIMATED, est, 1000.0 / corrected)
    placed = kind != R.LEFT_OUT
    gc = np.full(len(plx), np.nan)
    if placed.any():
        gc[placed] = np.linalg.norm(R.galactocentric(R.placement(g["ra"][placed], g["dec"][placed], distance[placed])), axis=1)
    G = g["phot_g_mean_mag"]
    member = member if member is not None else (np.full(len(plx), -1),) + tuple(np.full(len(plx), np.nan) for _ in range(3))
    is_m = member[0] >= 0
    code = np.where(kind == R.MEASURED, V, E).astype(np.uint8)
    with np.errstate(invalid="ignore"):
        code[placed & ~np.isfinite(G)] = NO_G
        code[placed & (gc > R.GALACTOCENTRIC_LIMIT_PC)] = BEYOND
        code[(kind == R.ESTIMATED) & in_clouds] = CLOUDS
        if BEHIND_BULGE:
            l, b = _lb(g["ra"], g["dec"])
            code[(kind == R.ESTIMATED) & (np.abs((l + 180) % 360 - 180) < BULGE_L) & (np.abs(b) < BULGE_B)
                 & ~(corrected > err) & (distance > BULGE_DIST_PC)] = BEHIND
        code[~placed] = NO_ESTIMATE
        code[~(corrected > 0)] = NOT_POSITIVE
        code[~np.isfinite(bias)] = NO_BIAS
        code[~np.isfinite(plx)] = NO_PARALLAX
        # a member of a cluster or galaxy is drawn at its object's distance whatever its parallax or estimate says:
        # in v when its own parallax passes the bar, else in e (clusters.py)
        code[is_m] = np.where(measured[is_m], V, E)
        code[is_m & ~np.isfinite(G)] = NO_G
        bright = (G < g_limit) if g_limit is not None else np.isfinite(G)
    code[today == TV] = TODAY_V
    code[today == THIP] = TODAY_HIP
    take = (code <= E) & bright
    rows = {}
    if take.any():
        sub = {k: v[take] for k, v in g.items()}
        part = star_rows(sub, bias[take], code[take] == V, tuple(a[take] for a in estimate), tuple(a[take] for a in member))
        for tree in (V, E):
            rows[tree] = part[code[take] == tree]
    code = code | np.where(bright, BRIGHT, 0).astype(np.uint8) | np.where(today > 0, TODAY, 0).astype(np.uint8)
    return code, rows, dict(by_recipe=by_recipe, bias=bias, member=is_m & ((code & 0x3F) <= E))


def _lb(ra, dec):
    """Galactic longitude and latitude, degrees."""
    u = R.placement(ra, dec, np.ones(len(ra)))
    return np.degrees(np.arctan2(u[:, 1], u[:, 0])), np.degrees(np.arcsin(np.clip(u[:, 2], -1, 1)))


def read_gaia(path):
    """A file of gaia_source_all as numpy columns (classify's g)."""
    t = pq.read_table(path, columns=GAIA_COLUMNS)
    g = {}
    for name in GAIA_COLUMNS:
        col = t.column(name)
        if name == "astrometry_origin":
            g[name] = np.where(pc.equal(col, "all_source_astrometry").fill_null(False).to_numpy(), "all_source_astrometry", "")
        elif name == "unreliable_astrometry":
            g[name] = col.fill_null(False).to_numpy()
        elif name == "source_id":
            g[name] = col.to_numpy()
        else:
            g[name] = col.to_numpy(zero_copy_only=False).astype(np.float32 if name == "ruwe" else np.float64)
    return g


def lookup(ids, keys, values, missing):
    """values[k] for each id equal to keys[k] (keys sorted), else missing."""
    out = np.full(len(ids), missing, dtype=np.asarray(values).dtype)
    if len(keys) == 0 or len(ids) == 0:
        return out
    at = np.clip(np.searchsorted(keys, ids), 0, len(keys) - 1)
    hit = keys[at] == ids
    out[hit] = values[at[hit]]
    return out


class Parts:
    """Appends PART rows to data/layers-1.4/work-*/parts/<tree>/<bucket>-w<worker>.bin, buffered. The files stay open
    until close(): opening a file again to append to it is slow on some disks. With pending, they are written as
    .bin.part and only commit() names them .bin, so the rows of a job that did not finish are never read."""

    def __init__(self, folder, worker, limit=256 << 20, pending=False):
        self.folder, self.worker, self.limit, self.buf, self.size = Path(folder), worker, limit, {}, 0
        self.files, self.pending = {}, pending

    def name(self, key):
        return self.folder / "ve"[key[0]] / f"{key[1]:04d}-w{self.worker}.bin"

    @staticmethod
    def forget(folder, worker):
        """Removes what a job of this worker left, finished or not."""
        for f in Path(folder).glob(f"*/*-w{worker}.bin*"):
            f.unlink()

    def add(self, tree, rows):
        if not len(rows):
            return
        b = (rows["p"] & 0xFFFF) >> BUCKET_SHIFT
        order = np.argsort(b, kind="stable")
        rows, b = rows[order], b[order]
        cuts = np.flatnonzero(np.diff(b)) + 1
        for chunk in np.split(rows, cuts):
            self.buf.setdefault((tree, int((chunk["p"][0] & 0xFFFF) >> BUCKET_SHIFT)), []).append(chunk)
        self.size += rows.nbytes
        if self.size > self.limit:
            self.flush()

    def flush(self):
        for key, chunks in self.buf.items():
            if key not in self.files:
                f = self.name(key)
                f.parent.mkdir(parents=True, exist_ok=True)
                self.files[key] = open(f.with_name(f.name + ".part") if self.pending else f, "wb")
            for c in chunks:
                self.files[key].write(c.tobytes())
        self.buf, self.size = {}, 0

    def close(self):
        self.flush()
        for f in self.files.values():
            f.close()
        if self.pending:
            for key in self.files:
                f = self.name(key)
                os.replace(f.with_name(f.name + ".part"), f)
        self.files = {}


def g_bin(G):
    with np.errstate(invalid="ignore"):
        return np.where(~np.isfinite(G), 3, np.where(G < G_BINS[0], 0, np.where(G < G_BINS[1], 1, 2)))


def blank():
    """What the classify pass reports, summed over files."""
    return dict(files=0, rows=0, counts=np.zeros(1024, np.int64), hist=np.zeros(3600, np.int64), dec={},
                light={V: 0.0, E: 0.0}, written={V: 0, E: 0}, idsum={V: 0, E: 0}, today_found=[], te_recipe_measured=0,
                tv=dict(rows=0, recipe_not_measured=0, record_same=0, types_same=0), differs=[], not_measured=[],
                differs_in={}, peak=0, members={V: 0, E: 0})


def merge(a, b):
    """b's report added to a's."""
    for k in ("files", "rows", "te_recipe_measured"):
        a[k] += b[k]
    a["counts"] += b["counts"]
    a["hist"] += b["hist"]
    a["dec"].update(b["dec"])
    for t in (V, E):
        a["light"][t] += b["light"][t]
        a["written"][t] += b["written"][t]
        a["idsum"][t] ^= b["idsum"][t]
    for k in ("today_found", "differs", "not_measured"):
        a[k] += b[k]
    for k, v in b["tv"].items():
        a["tv"][k] += v
    for k, v in b["differs_in"].items():
        a["differs_in"][k] = a["differs_in"].get(k, 0) + v
    a["peak"] = max(a["peak"], b["peak"])
    for t in (V, E):
        a["members"][t] += b.get("members", {}).get(t, 0)
    return a


def classify_group(args):
    """One job of the classify pass: a group of files of gaia_source_all. Writes their codes and partitions, and last
    its report, reports/g<group>.pkl: a group with a report is finished, and a run that starts again skips it."""
    gi, names, g_limit, work = args
    lk = {k: np.load(work / "lookups" / f"{k}.npy", mmap_mode="r") for k in
          ("twin_ids", "twin_bias", "cloud_ids", "today_ids", "today_status", "today_row") + MEMBERS}
    today_bin = np.memmap(TODAY_LOOK / "stars.bin", STAR, "r")
    today_types = np.memmap(TODAY_LOOK / "star-types.bin", np.uint8, "r")
    tag = f"g{gi:04d}"
    Parts.forget(work / "parts", tag)
    parts = Parts(work / "parts", tag, pending=True)
    rep = blank()
    for name in names:
        g = read_gaia(GAIA / name)
        ids = g["source_id"]
        n = len(ids)
        b = pq.read_table(BJ / name, columns=["source_id", "r_med_photogeo", "r_lo_photogeo", "r_hi_photogeo"])
        at = np.searchsorted(ids, b.column("source_id").to_numpy())
        estimate = tuple(np.full(n, np.nan) for _ in range(3))
        for a, c in zip(estimate, ("r_med_photogeo", "r_lo_photogeo", "r_hi_photogeo")):
            a[at] = b.column(c).to_numpy()
        lo, hi = np.searchsorted(lk["twin_ids"], [ids[0], ids[-1] + 1])
        twin = lookup(ids, np.asarray(lk["twin_ids"][lo:hi]), np.asarray(lk["twin_bias"][lo:hi]), np.nan)
        lo, hi = np.searchsorted(lk["cloud_ids"], [ids[0], ids[-1] + 1])
        clouds = np.isin(ids, np.asarray(lk["cloud_ids"][lo:hi]))
        lo, hi = np.searchsorted(lk["today_ids"], [ids[0], ids[-1] + 1])
        t_ids = np.asarray(lk["today_ids"][lo:hi])
        today = lookup(ids, t_ids, np.asarray(lk["today_status"][lo:hi]), 0).astype(np.uint8)
        today_row = lookup(ids, t_ids, np.asarray(lk["today_row"][lo:hi]), -1)
        member = member_lookup(ids, lk)
        code, rows, info = classify(g, estimate, twin, clouds, today, g_limit, member)
        for tree, r in rows.items():
            parts.add(tree, r)
        (work / "codes" / (name + ".z")).write_bytes(zlib.compress(code.tobytes(), 1))
        low = code & 0x3F
        placed = (low <= TODAY_V) & (low != TODAY_HIP)
        dec = g["dec"][placed]
        bright = placed & (code & BRIGHT > 0)
        r = blank()
        r.update(files=1, rows=n, counts=np.bincount((code.astype(np.int64) << 2) | g_bin(g["phot_g_mean_mag"]), minlength=1024),
                 dec={name: (float(dec.min()), float(dec.max()))} if len(dec) else {},
                 hist=np.bincount(np.clip(((g["dec"][bright] + 90) * 20).astype(np.int64), 0, 3599), minlength=3600),
                 today_found=[ids[today > 0]], te_recipe_measured=int(((today == TE) & info["by_recipe"]).sum()),
                 members={t: int((info["member"] & ((code & 0x3F) == t) & (code & BRIGHT > 0)).sum()) for t in (V, E)})
        for t, x in rows.items():
            r["light"][t] = float(T.light_of(x["p"] & 0xFFFF).sum())
            r["written"][t] = len(x)
            r["idsum"][t] = int(np.bitwise_xor.reduce(x["id"])) if len(x) else 0
        # today's stars of v that the full fetch also has: does the recipe on that row give today's record?
        tv = np.flatnonzero(today == TV)
        if len(tv):
            ok = info["by_recipe"][tv]
            sub = {k: v[tv[ok]] for k, v in g.items()}
            same = np.zeros(0, bool)
            if ok.any():
                again = star_rows(sub, info["bias"][tv[ok]], np.ones(ok.sum(), bool), tuple(a[tv[ok]] for a in estimate))
                rr = today_row[tv[ok]]
                old = today_bin[rr]
                pos = (again["x"] == old["x"]) & (again["y"] == old["y"]) & (again["z"] == old["z"])
                same = pos & (again["p"] == old["p"])
                r["tv"]["types_same"] = int((again["t"] == today_types[rr]).sum())
                r["differs_in"] = {"position": int((~pos).sum()),
                                   "magnitude": int(((again["p"] ^ old["p"]) & 0xFFFF > 0).sum()),
                                   "colour": int(((again["p"] ^ old["p"]) >> 16 & 0xFF > 0).sum()),
                                   "certainty": int(((again["p"] ^ old["p"]) >> 24 > 0).sum())}
            r["tv"].update(rows=len(tv), recipe_not_measured=int((~ok).sum()), record_same=int(same.sum()))
            r["differs"] = [today_row[tv[ok]][~same]]
            r["not_measured"] = [today_row[tv[~ok]]]
        r["peak"] = footprint()
        merge(rep, r)
        del g, b, estimate, code, rows, info
        pa.default_memory_pool().release_unused()
        if rep["peak"] > WORKER_CAP:
            raise MemoryError(f"group {gi} holds {rep['peak'] / 1e9:.1f} GB, over a worker's cap of {WORKER_CAP / 1e9:.1f}")
    parts.close()
    for k in ("today_found", "differs", "not_measured"):
        rep[k] = [np.concatenate(rep[k])] if rep[k] else []
    out = work / "reports" / f"{tag}.pkl"
    out.with_suffix(".tmp").write_bytes(pickle.dumps(rep))
    os.replace(out.with_suffix(".tmp"), out)
    return gi, rep


# ------------------------------------------------------------------------------------------------ inputs

def database(threads=4, memory="4GB"):
    (WORK / "duck_tmp").mkdir(parents=True, exist_ok=True)
    con = duckdb.connect()
    con.execute(f"SET memory_limit='{memory}'")
    con.execute(f"SET threads={threads}")
    con.execute(f"SET temp_directory='{WORK / 'duck_tmp'}'")
    con.execute("SET max_temp_directory_size='4GB'")
    con.execute("SET preserve_insertion_order=false")
    return con


def needs():
    """The stars of gaia_source_all with a parallax and no bias there, sorted, for fetch_bulk.py layers_all_source_astrometry."""
    INPUTS.mkdir(parents=True, exist_ok=True)
    con = database()
    tmp = F.LAYERS_NEEDS_BIAS.with_suffix(".tmp")
    step("stars with a parallax and no bias in gaia_source_all")
    con.execute(f"""COPY (SELECT source_id FROM read_parquet('{GAIA}/*.parquet')
                          WHERE tentative_parallax_bias IS NULL AND parallax IS NOT NULL ORDER BY source_id)
                    TO '{tmp}' (FORMAT parquet, ROW_GROUP_SIZE 100000, COMPRESSION zstd)""")
    tmp.rename(F.LAYERS_NEEDS_BIAS)
    n = con.execute(f"SELECT COUNT(*) FROM '{F.LAYERS_NEEDS_BIAS}'").fetchone()[0]
    print(f"  {n:,} stars")
    shutil.rmtree(WORK / "duck_tmp", ignore_errors=True)


def today_table():
    """Today's stars, in the rows of today's stars.bin (stars.parquet's file order): who stays in v with today's
    record, and the ids by which the build knows them. Read in batches into arrays made once (reading the columns whole
    held some 6 GB for a while); parallax_from is a code into t["parallax_from_names"]."""
    names = ["source_id", "hip", "catalogue", "measured_placement", "v_mag", "phot_g_mean_mag", "hip_hp_mag", "parallax_used",
             "parallax_allowed_error", "allowed_relative_error", "ra_used", "dec_used", "parallax_from", "naked_eye",
             "placement", "distance_near_pc", "distance_far_pc"]
    f = pq.ParquetFile(TODAY_STARS / "stars.parquet")
    missing = [c for c in ("naked_eye", "placement") if c not in f.schema_arrow.names]
    if missing:
        sys.exit(f"data/stars/stars.parquet has no {', '.join(missing)}: it predates #99's far stars (R CrB at 25 kpc). "
                 "Rebuild it with build_stars.py, then viewer/export.py, star_types.py and cards.py --build")
    n = f.metadata.num_rows
    kinds = dict(has_sid=bool, source_id=np.int64, hip=np.int64, from_hip=bool, measured=bool, v_mag=np.float64,
                 parallax_used=np.float64, parallax_allowed_error=np.float64, allowed_relative_error=np.float64,
                 ra_used=np.float64, dec_used=np.float64, g=np.float64, parallax_from=np.int16, naked_eye=bool,
                 estimated=bool, near_pc=np.float64, far_pc=np.float64)
    t = {k: np.empty(n, v) for k, v in kinds.items()}
    labels = {}
    at = 0
    for b in f.iter_batches(batch_size=500_000, columns=names, use_threads=False):
        col = lambda c, fill=np.nan: b.column(c).fill_null(fill).to_numpy(zero_copy_only=False)
        s_ = slice(at, at + b.num_rows)
        t["has_sid"][s_] = b.column("source_id").is_valid().to_numpy(zero_copy_only=False)
        t["source_id"][s_] = col("source_id", 0)
        t["hip"][s_] = col("hip", 0)
        t["from_hip"][s_] = pc.starts_with(b.column("catalogue"), "Hipparcos").fill_null(False).to_numpy(zero_copy_only=False)
        t["measured"][s_] = col("measured_placement", False)
        for k in ("v_mag", "parallax_used", "parallax_allowed_error", "allowed_relative_error", "ra_used", "dec_used"):
            t[k][s_] = col(k)
        t["naked_eye"][s_] = col("naked_eye", False)
        t["estimated"][s_] = pc.equal(b.column("placement"), "estimated").fill_null(False).to_numpy(zero_copy_only=False)
        t["near_pc"][s_], t["far_pc"][s_] = col("distance_near_pc"), col("distance_far_pc")
        g = col("phot_g_mean_mag").astype(np.float64)
        t["g"][s_] = np.where(np.isfinite(g), g, col("hip_hp_mag").astype(np.float64))
        pf = pc.dictionary_encode(b.column("parallax_from").cast("string").fill_null("None"))
        here = np.array([labels.setdefault(x, len(labels)) for x in pf.dictionary.to_pylist()], np.int16)
        t["parallax_from"][s_] = here[pf.indices.to_numpy(zero_copy_only=False)]
        at += b.num_rows
    assert at == n
    pa.default_memory_pool().release_unused()            # Arrow keeps what the batches used, else
    t["parallax_from_names"] = np.array(sorted(labels, key=labels.get))
    has_sid = t["has_sid"]
    # #99 far stars: a naked-eye star (by its Hipparcos V where it is a Hipparcos star, as build_stars.py has it) that
    # misses the bar is in today's file at its estimate or at a bounded parallax, or not at all
    t["in_v"] = t["measured"] | t["naked_eye"]
    # the id a star of v carries: a Hipparcos record its number, marked; any other its Gaia id
    t["card_id"] = np.where(t["in_v"] & t["from_hip"], HIP_MARK | t["hip"].astype(np.uint64),
                            np.where(has_sid, t["source_id"].astype(np.uint64), 0)).astype(np.uint64)
    return t


def lookups(work):
    """The sorted lookups the classify pass shares: the fetched bias, the Cloud members, today's ids."""
    out = work / "lookups"
    out.mkdir(parents=True, exist_ok=True)
    con = database()
    step("lookups: the bias from all_source_astrometry, Gaia's list of Cloud members, today's stars")
    twin = con.sql(f"""SELECT source_id, tentative_parallax_bias FROM read_parquet('{TWIN}/*.parquet')
                       WHERE tentative_parallax_bias IS NOT NULL
                       QUALIFY ROW_NUMBER() OVER (PARTITION BY source_id ORDER BY parallax_error) = 1
                       ORDER BY source_id""").fetchnumpy()
    np.save(out / "twin_ids.npy", twin["source_id"].astype(np.int64))
    np.save(out / "twin_bias.npy", twin["tentative_parallax_bias"].astype(np.float64))
    cl = con.sql(f"""SELECT source_id, max(CASE WHEN NOT isnan(probability_lmc) AND probability_lmc >= 0.5 THEN 1 ELSE 2 END)
                     AS which FROM read_parquet('{CLOUD_LIST}/*.parquet')
                     WHERE {build_sample_cloud_member()} GROUP BY source_id ORDER BY source_id""").fetchnumpy()
    clouds = cl["source_id"]
    np.save(out / "cloud_ids.npy", clouds.astype(np.int64))
    np.save(out / "cloud_which.npy", cl["which"].astype(np.int8))    # 1 the LMC, 2 the SMC (clusters.py)
    n_twin, n_clouds = len(twin["source_id"]), len(clouds)
    con.close()                                           # its memory back before today's table is read
    del twin, clouds
    t = today_table()
    sid = t["has_sid"]
    status = np.where(~t["in_v"], TE, np.where(t["from_hip"], THIP, TV)).astype(np.uint8)
    rows = np.flatnonzero(sid)
    order = np.argsort(t["source_id"][rows], kind="stable")
    np.save(out / "today_ids.npy", t["source_id"][rows][order])
    np.save(out / "today_status.npy", status[rows][order])
    np.save(out / "today_row.npy", rows[order].astype(np.int64))
    print(f"  {n_twin:,} bias values, {n_clouds:,} Cloud members, {len(t['in_v']):,} stars of today "
          f"({int(t['in_v'].sum()):,} stay in v)")
    shutil.rmtree(WORK / "duck_tmp", ignore_errors=True)
    return t


def members_pass(work, names, workers):
    """The stars of the clusters and galaxies of clusters.csv (clusters.py says who is a member and where it is
    drawn), by source_id, sorted, into the lookups: classify and today's rows of v both draw a member there. Reads only
    the row groups of gaia_source_all a cone can reach (their footers' ra and dec)."""
    out = work / "lookups"
    if (out / "members.json").exists():
        return json.loads((out / "members.json").read_text())
    table = S.load()
    step(f"members: the stars of {len(table['name']):,} clusters and galaxies (clusters.csv), {workers} processes")
    t0 = time.time()
    parts = []
    n_in, n_field = np.zeros(len(table["name"])), np.zeros(len(table["name"]))
    with mp.get_context("spawn").Pool(workers) as pool:
        for k, r in enumerate(pool.imap(S._members_of_file, [(GAIA / n, S.TABLE, out) for n in names], chunksize=4)):
            parts.append(r[:6])
            n_in += r[6][0]
            n_field += r[6][1]
            if (k + 1) % 200 == 0:
                print(f"  {k + 1:,}/{len(names):,} files, {sum(len(p[0]) for p in parts):,} members, {time.time() - t0:.0f} s", flush=True)
    ids, obj, dist, near, far, listed = (np.concatenate([p[i] for p in parts]) for i in range(6))
    # an object is kept when its members are mostly its own: the stars that pass its tests in its field, scaled to its
    # cone, are at most a fifth of those that pass in its cone (clusters.py, PURITY_MIN). Gaia's list of the Clouds'
    # members counts whatever the purity of the Clouds' other members
    with np.errstate(divide="ignore", invalid="ignore"):
        purity = np.where(n_in > 0, 1 - n_field / n_in, 0.0)
    kept = purity >= S.PURITY_MIN
    stay = kept[obj] | listed
    ids, obj, dist, near, far = ids[stay], obj[stay], dist[stay], near[stay], far[stay]
    order = np.argsort(ids, kind="stable")
    ids, obj, dist, near, far = ids[order], obj[order], dist[order], near[order], far[order]
    keep = np.r_[True, ids[1:] != ids[:-1]]           # an id in two files (none expected): its first
    for name, a in zip(MEMBERS, (ids, obj, dist, near, far)):
        np.save(out / f"{name}.npy", a[keep])
    obj = obj[keep]
    per = np.bincount(obj, minlength=len(table["name"]))
    kinds = ("globular", "open", "galaxy")
    summary = dict(objects=len(per), members=int(len(obj)), seconds=round(time.time() - t0), purity_min=S.PURITY_MIN,
                   by_kind={k: int(per[table["kind"] == k].sum()) for k in kinds},
                   objects_kept={k: int((kept & (table["kind"] == k)).sum()) for k in kinds},
                   objects_dropped={k: int((~kept & (table["kind"] == k)).sum()) for k in kinds},
                   cloud_list_members=int(listed.sum()), cloud_list=int(len(np.load(out / "cloud_ids.npy", mmap_mode="r"))),
                   largest={str(table["name"][i]): int(per[i]) for i in np.argsort(per)[::-1][:25]},
                   galaxies={str(table["name"][i]): dict(members=int(per[i]), purity=round(float(purity[i]), 3))
                             for i in np.flatnonzero(table["kind"] == "galaxy")},
                   dropped_largest={str(table["name"][i]): dict(passed=int(n_in[i]), field=round(float(n_field[i])),
                                                                purity=round(float(purity[i]), 3))
                                    for i in np.argsort(np.where(kept, -1, n_in))[::-1][:25] if not kept[i]})
    (out / "members.json").write_text(json.dumps(summary, indent=1))
    print(f"  {summary['members']:,} members: {summary['by_kind']}; objects kept {summary['objects_kept']}, dropped "
          f"{summary['objects_dropped']} (purity under {S.PURITY_MIN}); {summary['seconds']} s; Gaia's Cloud list "
          f"{summary['cloud_list_members']:,} of {summary['cloud_list']:,} members within the Clouds' cones", flush=True)
    return summary


def member_lookup(ids, lk):
    """For each id: its object (-1: none), and where it is drawn (distance, near, far, pc)."""
    lo, hi = np.searchsorted(lk["member_ids"], [ids.min(), ids.max() + 1]) if len(ids) else (0, 0)
    keys = np.asarray(lk["member_ids"][lo:hi])
    obj = lookup(ids, keys, np.asarray(lk["member_obj"][lo:hi]), -1)
    vals = tuple(lookup(ids, keys, np.asarray(lk[k][lo:hi]), np.nan) for k in ("member_dist", "member_near", "member_far"))
    return (obj,) + vals


def build_sample_cloud_member():
    import build_sample
    return build_sample.CLOUD_MEMBER


def today_v_rows(t, g_limit, lk=None):
    """The PART rows of today's stars that stay in v: today's records, types and the short card. A member of a cluster
    or galaxy (lk: the members lookups) is moved along its line of sight to where clusters.py draws it, its absolute
    magnitude and type made again for that distance, and its card given its object's range."""
    rec = np.memmap(TODAY_LOOK / "stars.bin", STAR, "r")
    types = np.memmap(TODAY_LOOK / "star-types.bin", np.uint8, "r")
    assert len(rec) == len(types) == len(t["in_v"]), "today's stars.bin, star-types.bin and stars.parquet differ in length"
    with np.errstate(invalid="ignore"):
        bright = (t["g"] < g_limit) if g_limit is not None else np.ones(len(rec), bool)
    keep = np.flatnonzero(t["in_v"] & bright)
    out = np.empty(len(keep), PART)
    moved_n = 0
    for a in range(0, len(keep), 1 << 21):                # in slices: what it holds beside out stays small
        k_ = keep[a:a + (1 << 21)]
        plx = t["parallax_used"][k_]
        allowed = np.where(np.isfinite(t["parallax_allowed_error"][k_]), t["parallax_allowed_error"][k_],
                           t["allowed_relative_error"][k_] * plx)
        near, far = measured_bounds(plx, allowed)
        est = t["estimated"][k_]                          # a naked-eye star at its estimate: the estimate's bounds
        near, far = np.where(est, t["near_pc"][k_], near), np.where(est, t["far_pc"][k_], far)
        r_ = np.asarray(rec[k_])
        card = short_card(t["card_id"][k_], r_, near, far)
        o = out[a:a + len(k_)]
        for k in STAR.names:
            o[k] = r_[k]
        for k in SHORT.names:
            o[k] = card[k]
        o["t"] = types[k_]
        if lk is not None:
            sid = np.where(t["has_sid"][k_], t["source_id"][k_], -1)
            obj, dist, m_near, m_far = member_lookup(sid, lk)
            mm = np.flatnonzero(obj >= 0)
            if len(mm):
                o[mm] = moved(o[mm], dist[mm], m_near[mm], m_far[mm])
                moved_n += len(mm)
    return out, keep, int((t["in_v"] & ~bright).sum()), moved_n


def moved(rows, dist, near, far):
    """PART rows moved along their lines of sight to these distances: the magnitude code and the type made again for
    the new distance (star_types.type_bytes's dust kept), the card given these bounds."""
    rows = rows.copy()
    d = np.sqrt(rows["x"].astype(np.float64) ** 2 + rows["y"].astype(np.float64) ** 2 + rows["z"].astype(np.float64) ** 2)
    f = dist / d
    for k in "xyz":
        rows[k] = (rows[k] * f).astype(np.float32)
    m = (rows["p"] & 0xFFFF) / 1000.0 - 15.0 - 5 * np.log10(f)
    m16 = np.clip(np.round((m + 15.0) * 1000.0), 0, 65535).astype(np.uint32)
    rows["p"] = (rows["p"] & np.uint32(0xFFFF0000)) | m16
    k = rows["t"] >> 2
    red = star_types.REDDEST * (k / 63.0) ** 2
    c = ((rows["p"] >> 16) & 0xFF) / 255.0 * 5.6 - 0.6
    m = (m16 / 1000.0 - 15.0)
    rows["t"] = (star_types.star_type(m - star_types.DIM_PER_RED * red, c - red) | (k << 2)).astype(np.uint8)
    card = short_card(rows["id"], rows, near, far)
    rows["near"], rows["far"] = card["near"], card["far"]
    return rows


# ------------------------------------------------------------------------------------------------ dedup

CELL = np.radians(DUPLICATE_ARCSEC / 3600.0)
# The grid's cells are twice the pair distance: a unit vector's component over GRID is then within +-860,000, which with
# OFF fits the 21 bits each axis has in a key. Cells of the pair distance itself (+-1.7 million) overflowed into the next
# axis's bits, and pairs were missed wherever a component passed 0.61. Pairs are still found in neighbouring cells and
# decided by their angle
GRID = 2 * CELL
OFF = 1 << 20


def unit(ra, dec):
    ra, dec = np.radians(ra), np.radians(dec)
    return np.stack([np.cos(dec) * np.cos(ra), np.cos(dec) * np.sin(ra), np.sin(dec)], axis=1)


def cell_key(u):
    ijk = np.floor(u / GRID).astype(np.int64) + OFF
    assert (ijk >= 0).all() and (ijk < 1 << 21).all(), "a cell outside the key's 21 bits"
    return (ijk[:, 0] << 42) | (ijk[:, 1] << 21) | ijk[:, 2]


NEIGHBOURS = [(a << 42) + (b << 21) + c for a in (-1, 0, 1) for b in (-1, 0, 1) for c in (-1, 0, 1)]
HALF = [0] + [k for k in NEIGHBOURS if k > 0]     # within one set, each pair of cells once


def cells(ua):
    """ua's cells, sorted, and the order that sorts them: made once for a band's bright stars, used for every batch."""
    ka = cell_key(ua)
    order = np.argsort(ka, kind="stable")
    return ka[order], order, ka


def pairs(ua, ub=None, index=None):
    """Pairs closer than DUPLICATE_ARCSEC: within ua (i < j), or between ua and ub. index: cells(ua), if made.
    Returns index arrays (i into ua, j into ua or ub)."""
    ks, order, ka = index if index is not None else cells(ua)
    q = ua if ub is None else ub
    kq = ka if ub is None else cell_key(ub)
    I, J = [], []
    for off in (HALF if ub is None else NEIGHBOURS):
        nk = kq + off
        lo, hi = np.searchsorted(ks, nk, "left"), np.searchsorted(ks, nk, "right")
        cnt = hi - lo
        for r in range(int(cnt.max()) if len(cnt) else 0):
            sel = np.flatnonzero(cnt > r)
            i_ = order[lo[sel] + r]
            if ub is None and off == 0:          # the same cell: each pair once, and not a star with itself
                keep = i_ < sel
                i_, sel = i_[keep], sel[keep]
            I.append(i_)
            J.append(sel)
    if not I:
        return np.zeros(0, np.int64), np.zeros(0, np.int64)
    i, j = np.concatenate(I), np.concatenate(J)
    chord = np.linalg.norm(ua[i] - q[j], axis=1)
    near = 2 * np.arcsin(np.minimum(chord / 2, 1.0)) < CELL
    return i[near], j[near]


def loses(a, b):
    """For pairs of stars given as dicts of today (bool), measured (bool), perr, id: True where a loses to b."""
    ka = (~a["today"], ~a["measured"], a["perr"], a["id"])
    kb = (~b["today"], ~b["measured"], b["perr"], b["id"])
    out = np.zeros(len(a["id"]), bool)
    decided = np.zeros(len(a["id"]), bool)
    for x, y in zip(ka, kb):
        gt, lt = x > y, x < y
        out |= ~decided & gt
        decided |= gt | lt
    return out


STAR_COLS = ("id", "ra", "dec", "perr", "today", "measured")


def band_rows(name, lo, hi, work, bright):
    """The placed stars of a file with dec in [lo, hi), brighter than the limit or not, in pieces of at most
    BAND_BATCH rows of the file: id, ra, dec, perr, today, measured. The file is read a piece at a time."""
    code = np.frombuffer(zlib.decompress((work / "codes" / (name + ".z")).read_bytes()), np.uint8)
    at = 0
    for b in pq.ParquetFile(GAIA / name).iter_batches(batch_size=BAND_BATCH, columns=["source_id", "ra", "dec", "parallax_error"]):
        c = code[at:at + b.num_rows]
        at += b.num_rows
        low = c & 0x3F
        dec = b.column(2).to_numpy()
        sel = np.flatnonzero((low <= TODAY_V) & (low != TODAY_HIP) & ((c & BRIGHT > 0) == bright) & (dec >= lo) & (dec < hi))
        if len(sel):
            yield dict(id=b.column(0).to_numpy()[sel].astype(np.uint64), ra=b.column(1).to_numpy()[sel], dec=dec[sel],
                       perr=b.column(3).to_numpy(zero_copy_only=False)[sel].astype(np.float64), today=c[sel] & TODAY > 0,
                       measured=(low[sel] == V) | (low[sel] == TODAY_V))
    assert at == len(code), f"{name}: {at:,} rows read, {len(code):,} codes"


def band_inject(work, lo, hi, bright):
    """Today's stars the full fetch does not have (work/inject.npz), with dec in [lo, hi)."""
    z = np.load(work / "inject.npz")
    s = np.flatnonzero((z["dec"] >= lo) & (z["dec"] < hi) & (z["bright"] == bright))
    return {k: z[k][s] for k in STAR_COLS}


class Cap:
    """A pass's check on its own memory: it stops past its cap, before the machine does, and keeps its peak."""

    def __init__(self, cap, relative=False):
        self.cap, self.peak = cap, 0
        self.base = footprint() if relative else 0          # relative: only what is added from here on counts

    def __call__(self, where):
        f = footprint()
        self.peak = max(self.peak, f)
        if self.cap and f - self.base > self.cap:
            raise MemoryError(f"at {f / 1e9:.2f} GB {where} ({(f - self.base) / 1e9:.2f} GB of it its own), over the cap "
                              f"of {self.cap / 1e9:.2f} GB")


def dedup_band(args, cap=DEDUP_CAP):
    """One band of the dedup: the stars brighter than the limit with dec in [lo - m, hi + m), held whole (at most about
    BAND_STARS), and the fainter ones in [lo, hi), read a piece at a time and looked up against them; a fainter star is
    never held longer than its piece. Returns the ids of the bright stars that lose a pair, and counts."""
    lo, hi, names, work = args
    m = DUPLICATE_ARCSEC / 3600.0 * 1.001
    check = Cap(cap)
    got = [band_inject(work, lo - m, hi + m, True)]
    for name in names:
        got.extend(band_rows(name, lo - m, hi + m, work, True))
        check(f"reading the bright stars of {name}")
    A = {k: np.concatenate([g[k] for g in got]) for k in STAR_COLS}
    del got
    ua = unit(A["ra"], A["dec"])
    index = cells(ua)
    check("with the band's bright stars")
    i, j = pairs(ua, index=index)
    pick = lambda d, k: {f: d[f][k] for f in ("today", "measured", "perr", "id")}
    both_today = A["today"][i] & A["today"][j]
    first_loses = loses(pick(A, i), pick(A, j))
    lose = [np.where(first_loses, A["id"][i], A["id"][j])[~both_today]]
    counts = dict(pairs_bright=len(i), pairs_today_today=int(both_today.sum()), pairs_with_fainter=0,
                  bright_lost_to_fainter=0, fainter=0, pieces=0)

    def fainter(Bf):
        bi, bj = pairs(ua, unit(Bf["ra"], Bf["dec"]), index=index)
        bl = loses(pick(A, bi), pick(Bf, bj))
        lose.append(A["id"][bi][bl])
        counts["pairs_with_fainter"] += len(bi)
        counts["bright_lost_to_fainter"] += int(bl.sum())
        counts["fainter"] += len(Bf["id"])
        counts["pieces"] += 1

    fainter(band_inject(work, lo, hi, False))
    for name in names:
        for Bf in band_rows(name, lo, hi, work, False):
            fainter(Bf)
            check(f"with a piece of the fainter stars of {name}")
    lose = np.unique(np.concatenate(lose))
    # what stays: no pair of it closer than the rule allows but pairs of today's stars (taking stars away makes no
    # new pair, so these are the pairs above whose stars both stay)
    core = (A["dec"] >= lo) & (A["dec"] < hi)
    gone = np.isin(A["id"], lose)
    left = ~gone[i] & ~gone[j] & ~both_today
    counts["pairs_left_in_core"] = int((left & (core[i] | core[j])).sum())
    counts["stars"] = int(core.sum())
    check("at the end")
    counts["peak"] = check.peak
    return lose, counts


def dedup_job(args):
    """dedup_band for band k, kept in dedup/b<k>.npz: a band already there is read, not made again."""
    k, job = args
    f = job[3] / "dedup" / f"b{k:04d}.npz"
    if f.exists():
        z = np.load(f, allow_pickle=False)
        return z["ids"], json.loads(str(z["counts"]))
    ids, counts = dedup_band(job)
    tmp = f.with_name(f.stem + ".tmp.npz")
    np.savez(tmp, ids=ids, counts=json.dumps(counts))
    os.replace(tmp, f)
    return ids, counts


def bands(hist, target):
    """Band edges in dec (degrees) from a histogram of 0.05 degree bins: each band at most target stars, or one bin."""
    edges, acc = [-90.0], 0
    for k, c in enumerate(hist):
        if acc and acc + c > target:
            edges.append(-90.0 + k * 0.05)
            acc = 0
        acc += c
    edges.append(90.0 + 1e-9)
    return edges


# ------------------------------------------------------------------------------------------------ the tree

class Grow:
    """The tree as stars arrive brightest first: a star stays in the first tile on its way down that holds fewer than
    tile_stars, else goes on to the child of its octant (made when first needed). Nodes are numbered as made."""

    def __init__(self, tile_stars=T.TILE_STARS, max_level=T.MAX_LEVEL, cube_min=T.CUBE_MIN, cube_side=T.CUBE_SIDE):
        self.k, self.max_level = tile_stars, max_level
        self.n = 1
        cap = 1024
        self.parent = np.full(cap, -1, np.int64)
        self.octant = np.zeros(cap, np.int64)
        self.level = np.zeros(cap, np.int64)
        self.centre = np.zeros((cap, 3))
        self.half = np.zeros(cap)
        self.child = np.full((cap, 8), -1, np.int64)
        self.taken = np.zeros(cap, np.int64)
        self.arrived = np.zeros(cap, np.int64)
        self.centre[0] = np.array(cube_min, np.float64) + cube_side / 2
        self.half[0] = cube_side / 2

    def _room(self, need):
        cap = len(self.parent)
        if need <= cap:
            return
        new = max(need, 2 * cap)
        for name, fill in (("parent", -1), ("octant", 0), ("level", 0), ("half", 0), ("taken", 0), ("arrived", 0)):
            a = getattr(self, name)
            b = np.full(new, fill, a.dtype)
            b[:cap] = a
            setattr(self, name, b)
        c = np.zeros((new, 3))
        c[:cap] = self.centre
        self.centre = c
        ch = np.full((new, 8), -1, np.int64)
        ch[:cap] = self.child
        self.child = ch

    def add(self, pos):
        """The node each of these stars stays in; pos (n, 3) float64, in order of arrival."""
        n = len(pos)
        out = np.empty(n, np.int64)
        idx = np.arange(n)
        cur = np.zeros(n, np.int64)
        while len(idx):
            order = np.argsort(cur, kind="stable")
            sc = cur[order]
            starts = np.flatnonzero(np.r_[True, sc[1:] != sc[:-1]])
            counts = np.diff(np.r_[starts, len(sc)])
            uniq = sc[starts]
            rank = np.empty(len(sc), np.int64)
            rank[order] = np.arange(len(sc)) - np.repeat(starts, counts)
            room = np.where(self.level[uniq] >= self.max_level, np.iinfo(np.int64).max, self.k - self.taken[uniq])
            self.arrived[uniq] += counts
            self.taken[uniq] += np.minimum(counts, room)
            room_star = np.empty(len(sc), np.int64)
            room_star[order] = np.repeat(room, counts)
            stay = rank < room_star
            out[idx[stay]] = cur[stay]
            go = ~stay
            idx, cur = idx[go], cur[go]
            if not len(idx):
                break
            p = pos[idx]
            c = self.centre[cur]
            o = (p[:, 0] > c[:, 0]).astype(np.int64) | ((p[:, 1] > c[:, 1]).astype(np.int64) << 1) | ((p[:, 2] > c[:, 2]).astype(np.int64) << 2)
            ch = self.child[cur, o]
            miss = ch < 0
            if miss.any():
                new = np.unique(cur[miss] * 8 + o[miss])
                first = self.n
                self._room(first + len(new))
                ids = np.arange(first, first + len(new))
                par, octs = new // 8, new % 8
                self.parent[ids], self.octant[ids], self.level[ids] = par, octs, self.level[par] + 1
                self.half[ids] = self.half[par] / 2
                step3 = np.stack([np.where(octs & 1, 1.0, -1.0), np.where(octs & 2, 1.0, -1.0), np.where(octs & 4, 1.0, -1.0)], axis=1)
                self.centre[ids] = self.centre[par] + step3 * self.half[ids][:, None]
                self.child[par, octs] = ids
                self.n += len(new)
                ch = self.child[cur, o]
            cur = ch
        return out

    def fold(self, fold=T.FOLD):
        """Each node's tile: itself, or, when fewer than fold stars reach it (or its parent is folded), its parent's."""
        n = self.n
        final = np.arange(n)
        folded = np.zeros(n, bool)
        for i in range(1, n):
            p = self.parent[i]
            if folded[p] or self.arrived[i] < fold:
                folded[i] = True
                final[i] = final[p]
        return final, folded


def tile_order(grow, folded):
    """The tiles (nodes not folded) in index order: a parent before its children, children by octant. Returns the
    node of each tile and the tile of each such node."""
    kids = {}
    for i in range(1, grow.n):
        if not folded[i]:
            kids.setdefault(int(grow.parent[i]), []).append(i)
    order, stack = [], [0]
    while stack:
        i = stack.pop()
        order.append(i)
        stack.extend(sorted(kids.get(i, []), key=lambda c: -grow.octant[c]))
    of = np.full(grow.n, -1, np.int64)
    of[order] = np.arange(len(order))
    return np.array(order, np.int64), of


def bucket_files(folder):
    """The partition files of a tree, by bucket, in order of brightness."""
    by = {}
    for f in sorted(Path(folder).glob("*.bin")):
        by.setdefault(int(f.name.split("-")[0]), []).append(f)
    return [by[b] for b in sorted(by)]


def bucket_chunks(files, drop, chunk=None):
    """A partition's rows less the duplicates, brightest first, then by id, in pieces of at most about chunk rows (a
    piece ends where the magnitude code changes, so the pieces in turn are the partition in order). The files are read
    as maps: what is held is the piece and two bytes a row of the partition. Yields (rows, dropped), dropped being the
    count, light and xor of ids of the piece's rows that were duplicates."""
    chunk = chunk or TREE_CHUNK
    held_ = [np.memmap(f, PART, "r") for f in files if f.stat().st_size]
    codes = [(m["p"] & 0xFFFF).astype(np.uint16) for m in held_]
    if not codes:
        return
    hist = np.zeros(65536, np.int64)
    for c in codes:
        hist += np.bincount(c, minlength=65536)
    # pieces: runs of whole codes up to chunk rows; a code with more than chunk rows alone is split by id ranges
    pieces, c0, acc = [], None, 0
    for c in np.flatnonzero(hist):
        c = int(c)
        if hist[c] > chunk:
            if c0 is not None:
                pieces.append((c0, c, None))
            k = -(-int(hist[c]) // chunk)
            step = max(1, int(hist[c]) // (64 * k))
            sample = np.sort(np.concatenate([m["id"][np.flatnonzero(cc == c)[::step]] for m, cc in zip(held_, codes)]))
            cuts = np.unique(sample[(np.arange(1, k) * len(sample)) // k])
            bounds = [None, *map(int, cuts), None]
            pieces += [(c, c + 1, (lo, hi)) for lo, hi in zip(bounds[:-1], bounds[1:])]
            c0, acc = None, 0
            continue
        if c0 is not None and acc + hist[c] > chunk:
            pieces.append((c0, c, None))
            c0, acc = None, 0
        if c0 is None:
            c0 = c
        acc += hist[c]
    if c0 is not None:
        pieces.append((c0, 65536, None))
    for c0, c1, ids in pieces:
        take = []
        for m, cc in zip(held_, codes):
            at = np.flatnonzero((cc >= c0) & (cc < c1))
            if ids is not None and len(at):
                i = m["id"][at]
                keep = np.ones(len(at), bool)
                if ids[0] is not None:
                    keep &= i >= ids[0]
                if ids[1] is not None:
                    keep &= i < ids[1]
                at = at[keep]
            take.append(m[at])
        rows = np.concatenate(take)
        del take
        dropped = (0, 0.0, 0)
        if len(drop):
            gone = lookup(rows["id"], drop, np.ones(len(drop), bool), False)
            g = rows[gone]
            dropped = (len(g), float(T.light_of(g["p"] & 0xFFFF).sum()), int(np.bitwise_xor.reduce(g["id"])) if len(g) else 0)
            rows = rows[~gone]
        code = (rows["p"] & 0xFFFF).astype(np.int64)
        yield rows[np.lexsort((rows["id"], code))], dropped


def build_tree(folder, out, drop, today_ids, today_rows, tree, tile_stars=T.TILE_STARS, fold=T.FOLD,
               page_stars=T.PAGE_STARS, grid=T.GRID, bins=T.BINS, cube_min=T.CUBE_MIN, cube_side=T.CUBE_SIDE,
               max_level=T.MAX_LEVEL, keep_parts=False, row0=0, log=print, cap=None, chunk=None):
    """One tree from its partitions (folder): its tiles' files into out (<path>.bin, .t, .c) and index.bin, its rows
    starting at row0 (the trees before it). Returns the tiles (for pack_index), the summary numbers, and today's rows
    found in it: (today row, row in tile order).

    What it holds does not grow with the stars or the tiles but by a few hundred bytes a tile: the partitions are read
    in pieces (bucket_chunks), each tile's records go to its own files on disk as they come, and the light maps are
    made at the end, tile by tile with the children before their parent, from the tile's own stars and its children's
    sums, which are let go once the parent has them. It stops itself past cap (TREE_CAP) of footprint."""
    started = time.time()
    check = Cap(TREE_CAP if cap is None else cap, relative=True)
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    buckets = bucket_files(folder)
    # first time through: how many stars reach each node
    grow = Grow(tile_stars, max_level, cube_min, cube_side)
    n_in = dropped = 0
    dropped_light, dropped_xor = 0.0, 0
    lo = np.array(cube_min)
    for files in buckets:
        for rows, d in bucket_chunks(files, drop, chunk):
            dropped += d[0]
            dropped_light += d[1]
            dropped_xor ^= d[2]
            n_in += len(rows)
            pos = np.stack([rows["x"], rows["y"], rows["z"]], axis=1).astype(np.float64)
            if len(pos) and not ((pos >= lo).all() and (pos <= lo + cube_side).all() and np.isfinite(pos).all()):
                raise ValueError("a star lies outside the cube: build with a larger one")
            grow.add(pos)
            check(f"in tree {tree}, counting")
    final, folded = grow.fold(fold)
    nodes, tile_of_node = tile_order(grow, folded)
    nt = len(nodes)
    count = np.bincount(tile_of_node[final[:grow.n]], weights=grow.taken[:grow.n], minlength=nt).astype(np.int64)
    first_row = np.r_[0, np.cumsum(count)[:-1]]
    n_pages = -(-count // page_stars)
    first_page = np.r_[0, np.cumsum(n_pages)[:-1]]
    t_first = time.time() - started
    log(f"  {tree}: {n_in:,} stars ({dropped:,} dropped as duplicates), {nt:,} tiles; counted in {t_first:.0f} s")
    level = grow.level[nodes]
    centre, half = grow.centre[nodes], grow.half[nodes]
    parent_tile = np.where(nodes == 0, -1, tile_of_node[np.maximum(grow.parent[nodes], 0)])
    depth = int(level.max()) + 1
    own = np.zeros((nt, 8))
    page_code = np.zeros(int(n_pages.sum()), np.int64)
    page_light = np.zeros((int(n_pages.sum()), 8))
    page_at = np.zeros((int(n_pages.sum()), 3))
    filled = np.zeros(nt, np.int64)
    tmp = out / "parts"
    tmp.mkdir(exist_ok=True)
    # unbuffered: an open file costs a few hundred bytes, not a buffer, however many tiles there are
    sinks = [tuple(open(tmp / f"{t}{ext}", "wb", buffering=0) for ext in (".rec", ".t", ".c")) for t in range(nt)]
    found_today = []
    # second time through: each star to its tile, in order of brightness
    grow2 = Grow(tile_stars, max_level, cube_min, cube_side)
    for files in buckets:
        for rows, _ in bucket_chunks(files, drop, chunk):
            if not len(rows):
                continue
            pos = np.stack([rows["x"], rows["y"], rows["z"]], axis=1).astype(np.float64)
            tile = tile_of_node[final[grow2.add(pos)]]
            order = np.argsort(tile, kind="stable")
            st = tile[order]
            starts = np.flatnonzero(np.r_[True, st[1:] != st[:-1]])
            cnt = np.diff(np.r_[starts, len(st)])
            rank = np.empty(len(st), np.int64)
            rank[order] = np.arange(len(st)) - np.repeat(starts, cnt)
            at_tile = filled[tile] + rank                         # each star's place in its tile
            srt = rows[order]
            rec_b = np.empty(len(srt), STAR)
            for k in STAR.names:
                rec_b[k] = srt[k]
            card_b = np.empty(len(srt), SHORT)
            for k in SHORT.names:
                card_b[k] = srt[k]
            types_b = srt["t"].copy()
            del srt
            for s_, c in zip(starts, cnt):
                f = sinks[st[s_]]
                f[0].write(rec_b[s_:s_ + c].tobytes())
                f[1].write(types_b[s_:s_ + c].tobytes())
                f[2].write(card_b[s_:s_ + c].tobytes())
            del rec_b, card_b, types_b
            filled[st[starts]] += cnt
            light = T.light_of(rows["p"] & 0xFFFF)
            c3 = centre[tile]
            o = (pos[:, 0] > c3[:, 0]).astype(np.int64) | ((pos[:, 1] > c3[:, 1]).astype(np.int64) << 1) | ((pos[:, 2] > c3[:, 2]).astype(np.int64) << 2)
            own += np.bincount(tile * 8 + o, weights=light, minlength=nt * 8).reshape(nt, 8)
            page = first_page[tile] + at_tile // page_stars
            page_light += np.bincount(page * 8 + o, weights=light, minlength=len(page_light) * 8).reshape(-1, 8)
            head = at_tile % page_stars == 0
            page_code[page[head]] = rows["p"][head] & 0xFFFF
            page_at[page[head]] = pos[head]
            if today_ids is not None and len(today_ids):
                hit = lookup(rows["id"], today_ids, today_rows, -1)
                h = hit >= 0
                found_today.append(np.stack([hit[h], row0 + first_row[tile[h]] + at_tile[h]], axis=1))
            check(f"in tree {tree}, placing")
        if not keep_parts:
            for f in files:
                f.unlink()
    for f in sinks:
        for x in f:
            x.close()
    del sinks
    assert (filled == count).all(), "the second time through put other stars in the tiles than the first"
    t_second = time.time() - started - t_first
    # each tile's file: its map, then its records; its types and short cards beside it. Children before their parent
    # (the index in reverse): a tile's map is its own stars' light plus its children's sums, each child cell in the
    # cell of the parent that holds it (as build_tiles.leftover and the viewer take them)
    paths = []
    for t in range(nt):
        node = nodes[t]
        paths.append("r" if node == 0 else paths[parent_tile[t]] + str(grow.octant[node]))
    kids = [[] for _ in range(nt)]
    for t in range(1, nt):
        kids[parent_tile[t]].append(t)
    g3, h = grid ** 3, grid // 2
    i_ = np.arange(g3)
    x_, y_, z_ = i_ // (grid * grid), i_ // grid % grid, i_ % grid
    up = [((o & 1) * h + x_ // 2) * grid * grid + ((o >> 1 & 1) * h + y_ // 2) * grid + (o >> 2 & 1) * h + z_ // 2 for o in range(8)]
    pending = {}                                              # a done tile's sums, until its parent takes them
    tiles, made = [None] * nt, {}
    for t in reversed(range(nt)):
        recs = (tmp / f"{t}.rec").read_bytes()
        assert len(recs) == count[t] * STAR.itemsize
        stars = np.frombuffer(recs, STAR)
        pos = np.stack([stars["x"], stars["y"], stars["z"]], axis=1).astype(np.float64)
        ijk = T.cell_of(pos, centre[t] - half[t], 2 * half[t] / grid, grid)
        cell = (ijk[:, 0] * grid + ijk[:, 1]) * grid + ijk[:, 2]
        light = T.light_of(stars["p"] & 0xFFFF)
        colour = ((stars["p"] >> 16) & 0xFF).astype(np.int64) * bins // 256
        L = np.bincount(cell * bins + colour, weights=light, minlength=g3 * bins).reshape(g3, bins)
        P = np.stack([np.bincount(cell, weights=light * pos[:, k], minlength=g3) for k in range(3)], axis=1)
        for c in kids[t]:
            cl, cp = pending.pop(c)
            o = int(grow.octant[nodes[c]])
            np.add.at(L, up[o], cl)
            np.add.at(P, up[o], cp)
        dense = L.reshape(-1)
        keys = np.flatnonzero(dense)
        cells = np.unique(keys // bins)
        cl_ = np.bincount(np.searchsorted(cells, keys // bins), weights=dense[keys], minlength=len(cells))
        mean = P[cells] / cl_[:, None]
        m = T.encode_map(cells, keys, dense[keys], mean, centre[t] - half[t], 2 * half[t] / grid, grid, bins, paths[t])
        if t:
            pending[t] = (L, P)
        (out / f"{paths[t]}.bin").write_bytes(m["map"] + recs)
        (tmp / f"{t}.rec").unlink()
        for ext in (".t", ".c"):
            os.replace(tmp / f"{t}{ext}", out / f"{paths[t]}{ext}")
        made[t] = hashlib.sha256(m["map"] + recs).digest()
        pages = [(int(page_code[first_page[t] + k]), page_light[first_page[t] + k], page_at[first_page[t] + k])
                 for k in range(n_pages[t])]
        tiles[t] = dict(parent=int(parent_tile[t]), octant=int(grow.octant[nodes[t]]), level=int(level[t]),
                        path=paths[t], centre=centre[t], half=float(half[t]), count=int(count[t]), row=int(first_row[t]),
                        own=own[t], below=np.zeros(8), pages=pages, map_cells=m["map_cells"], map_len=len(m["map"]),
                        map_scale=m["map_scale"], map_grid=grid, map_light=m["map_light"], children=0)
        del recs, stars, pos
        check(f"in tree {tree}, writing")
    assert not pending
    tmp.rmdir()
    for t in reversed(tiles):
        if t["parent"] >= 0:
            p = tiles[t["parent"]]
            p["children"] |= 1 << t["octant"]
            p["below"][t["octant"]] += t["own"].sum() + t["below"].sum()
    index = T.pack_index(tiles, int(count.sum()), page_stars, tile_stars, cube_min, cube_side, first_row=row0, grid=grid, bins=bins)
    (out / "index.bin").write_bytes(index)
    # the tree's digest: its index, then each tile's files in index order
    digest = hashlib.sha256(f"{tree}/index.bin".encode() + index)
    for t in range(nt):
        digest.update(f"{tree}/{paths[t]}".encode() + made[t])
        for ext in (".t", ".c"):
            with open(out / f"{paths[t]}{ext}", "rb") as f:
                digest.update(hashlib.file_digest(f, "sha256").digest())
    check(f"in tree {tree}, at the end")
    sizes = count
    summary = dict(stars=int(count.sum()), first_row=row0, dropped_as_duplicates=dropped, dropped_light=dropped_light,
                   dropped_xor=dropped_xor, tiles=nt, pages=int(n_pages.sum()),
                   levels=depth, smallest_cube_pc=float(2 * half.min()),
                   tile_stars_median=int(np.median(sizes)), tile_stars_largest=int(sizes.max()), tile_stars_smallest=int(sizes.min()),
                   star_bytes=int(count.sum()) * 16, map_bytes=int(sum(t["map_len"] for t in tiles)),
                   map_cells=int(sum(t["map_cells"] for t in tiles)), type_bytes=int(count.sum()),
                   card_bytes=int(count.sum()) * SHORT.itemsize, index_bytes=len(index),
                   light=float(own.sum()), seconds=dict(count=round(t_first), place=round(t_second),
                                                         write=round(time.time() - started - t_first - t_second)),
                   peak_memory=check.peak, digest=digest.hexdigest())
    found = np.concatenate(found_today) if found_today else np.zeros((0, 2), np.int64)
    return tiles, summary, found


# ------------------------------------------------------------------------------------------------ check, read back

def check_tile(args):
    """build_tiles.check's rules for one tile, read back from its files. Returns (light, count, id xor) or raises."""
    d, i, t, kids, parent_last, tile_stars, fold, page_stars, bins = args
    raw = (d / f"{t['path']}.bin").read_bytes()
    stars = np.frombuffer(raw, STAR, offset=t["map_bytes"])
    card = np.fromfile(d / f"{t['path']}.c", SHORT)
    types = np.fromfile(d / f"{t['path']}.t", np.uint8)
    assert len(stars) == len(card) == len(types) == t["count"], f"{t['path']}: its three files differ in length"
    code = (stars["p"] & 0xFFFF).astype(np.int64)
    assert len(stars), f"{t['path']} is empty"
    order = np.lexsort((card["id"], code))
    assert (order == np.arange(len(order))).all(), f"{t['path']} is not brightest first (then by id)"
    for a, c in zip("xyz", t["centre"]):
        assert (np.abs(stars[a].astype(np.float64) - c) <= t["half"]).all(), f"{t['path']} holds a star outside its cube"
    light = T.light_of(code)
    o = T.octants(stars, np.arange(len(stars)), t["centre"]).astype(np.int64)
    assert np.allclose(np.bincount(o, weights=light, minlength=8), t["own"], rtol=1e-5, atol=1e-30), f"{t['path']}: own light"
    assert len(t["pages"]) == -(-len(stars) // page_stars)
    for k, (brightest, by, at) in enumerate(t["pages"]):
        s = slice(k * page_stars, (k + 1) * page_stars)
        assert brightest == code[s][0], f"{t['path']}: page {k}'s brightest"
        assert np.allclose(np.bincount(o[s], weights=light[s], minlength=8), by, rtol=1e-5, atol=1e-30)
        assert np.allclose(at, [stars["x"][s][0], stars["y"][s][0], stars["z"][s][0]])
    if t["parent"] >= 0:
        assert len(stars) >= min(fold, tile_stars), f"{t['path']} is smaller than a tile may be"
        assert code[0] >= parent_last, f"{t['path']} holds a star brighter than its parent's"
    g = t["grid"]
    cell, mask, place, values = T.read_map(raw[:t["map_bytes"]], t["map_cells"], bins)
    me = dict(map_grid=g, rows=np.arange(len(stars)), centre=t["centre"], half=t["half"],
              map_keys=None, map_values=None)

    def as_read(c_, m_, v_, scale):
        bits = ((m_[:, None].astype(np.int64) >> np.arange(bins)) & 1).astype(bool)
        return (c_[:, None] * bins + np.arange(bins))[bits], v_ * scale
    me["map_keys"], me["map_values"] = as_read(cell, mask, values, t["map_scale"])
    total = me["map_values"].sum()
    assert np.isclose(total, t["own"].sum() + t["below"].sum(), rtol=1e-3), f"{t['path']}: its map is not the light of its cube"
    kd = []
    for c in kids:
        craw = (d / f"{c['path']}.bin").read_bytes()[:c["map_bytes"]]
        cc, cm, _, cv = T.read_map(craw, c["map_cells"], bins)
        k_, v_ = as_read(cc, cm, cv, c["map_scale"])
        kd.append(dict(octant=c["octant"], map_grid=g, map_keys=k_, map_values=v_))
    left, full = T.leftover(stars, me, kd, bins)
    assert (np.abs(left) <= 2 ** -10 * full + 2 ** -24 * t["map_scale"] * 4).all(), f"{t['path']}: map less stars and children"
    return float(light.sum()), len(stars), int(np.bitwise_xor.reduce(card["id"])), card["id"].copy()


class IdSpill:
    """Ids to disk in SPILL_PARTS files by a hash of the id, so that no_id_twice holds one file's at a time, not all."""

    def __init__(self, folder):
        self.folder = Path(folder)
        shutil.rmtree(self.folder, ignore_errors=True)
        self.folder.mkdir(parents=True)
        self.files = [open(self.folder / f"{k:03d}.u8", "wb") for k in range(SPILL_PARTS)]

    def add(self, ids):
        ids = np.asarray(ids, np.uint64)
        part = ((ids * np.uint64(0x9E3779B97F4A7C15)) >> np.uint64(56)).astype(np.int64) % SPILL_PARTS
        order = np.argsort(part, kind="stable")
        bounds = np.searchsorted(part[order], np.arange(SPILL_PARTS + 1))
        for k in np.flatnonzero(np.diff(bounds)):
            self.files[k].write(ids[order[bounds[k]:bounds[k + 1]]].tobytes())

    def no_id_twice(self):
        """How many ids came more than once; the files are removed."""
        for f in self.files:
            f.close()
        twice = 0
        for k in range(SPILL_PARTS):
            ids = np.fromfile(self.folder / f"{k:03d}.u8", np.uint64)
            ids.sort()
            twice += int((ids[1:] == ids[:-1]).sum())
        shutil.rmtree(self.folder)
        return twice


def check_tree(d, tile_stars=T.TILE_STARS, fold=T.FOLD, page_stars=T.PAGE_STARS, workers=WORKERS, keep_ids=True, spill=None):
    """Every tile of a tree read back from disk and checked. Returns the light, the count, the xor of the ids and the
    ids (if keep_ids). With spill (an IdSpill) the ids go to disk instead, for no_id_twice."""
    head, tiles = T.read_index((Path(d) / "index.bin").read_bytes())
    kids = {}
    for i, t in enumerate(tiles):
        kids.setdefault(t["parent"], []).append(t)
        t["grid"] = head["grid"]
    last = {}
    for t in tiles:   # the faintest of a tile's first tile_stars: nothing in a child is brighter
        if t["children"]:
            raw = np.fromfile(Path(d) / f"{t['path']}.bin", np.uint8)[t["map_bytes"]:].view(STAR)
            last[t["path"]] = int((raw["p"][:tile_stars] & 0xFFFF).max())
    parent_last = [0 if t["parent"] < 0 else last[tiles[t["parent"]]["path"]] for t in tiles]
    jobs = [(Path(d), i, t, kids.get(i, []), parent_last[i], tile_stars, fold, page_stars, head["bins"]) for i, t in enumerate(tiles)]
    light = count = x = 0
    ids = []
    pool = mp.get_context("spawn").Pool(workers) if workers > 1 else None
    for lt, n, xi, i_ in (pool.imap(check_tile, jobs, chunksize=4) if pool else map(check_tile, jobs)):
        light, count, x = light + lt, count + n, x ^ xi
        if keep_ids:
            ids.append(i_)
        if spill is not None:
            spill.add(i_)
    if pool:
        pool.close()
        pool.join()
    for t in tiles:
        if t["parent"] >= 0:
            assert tiles[t["parent"]]["children"] >> t["octant"] & 1
    return dict(light=light, count=count, xor=x, tiles=len(tiles), head=head), (np.concatenate(ids) if ids else None)


# ------------------------------------------------------------------------------------------------ the build

def build(g_limit, out=None, workers=WORKERS, limit_files=None, fresh=False):
    started = time.time()
    seconds = {}
    label = f"g{g_limit:g}" if g_limit is not None else "all"
    out = Path(out) if out else LAYERS / label
    work = LAYERS / f"work-{label}"
    if fresh and work.exists():
        shutil.rmtree(work)
    if fresh and (out / "stars.new").exists():     # a stopped build's unfinished trees; never a finished stars-<build>
        shutil.rmtree(out / "stars.new")
    for sub in ("codes", "parts", "reports", "dedup"):
        (work / sub).mkdir(parents=True, exist_ok=True)
    Room.check(" before the build")
    for need in (TWIN, CLOUD_LIST, GAIA, BJ):
        if not any(Path(need).glob("*.parquet")):
            sys.exit(f"{need} holds no files: see the steps at the top")
    names = sorted(p.name for p in GAIA.glob("*.parquet"))[:limit_files]
    plan = dict(g_limit=g_limit, files=len(names), first=names[0], last=names[-1], group_files=GROUP_FILES,
                behind_bulge=BEHIND_BULGE, clusters=hashlib.sha256(S.TABLE.read_bytes()).hexdigest()[:16])
    if (work / "plan.json").exists() and json.loads((work / "plan.json").read_text()) != plan:
        sys.exit(f"{work} holds a stopped build of other files or another limit: run with --fresh")
    (work / "plan.json").write_text(json.dumps(plan))

    if (work / "lookups" / "done").exists():
        today = today_table()
    else:
        today = lookups(work)
        (work / "lookups" / "done").write_text("")
    seconds["lookups"] = round(time.time() - started)

    members = members_pass(work, names, workers)
    lk = {k: np.load(work / "lookups" / f"{k}.npy", mmap_mode="r") for k in MEMBERS}
    seconds["members"] = members["seconds"]

    step("today's stars of v, with today's records (a member of a cluster or galaxy moved to it)")
    tv_rows, tv_keep, tv_faint, tv_moved = today_v_rows(today, g_limit, lk)
    if not (work / "parts" / "today.done").exists():
        Parts.forget(work / "parts", "today")
        parts = Parts(work / "parts", "today", pending=True)
        parts.add(V, tv_rows)
        parts.close()
        (work / "parts" / "today.done").write_text("")
    print(f"  {len(tv_rows):,} stars ({tv_faint:,} fainter than the limit; {tv_moved:,} moved to their cluster or galaxy)")
    # what the summary needs of them, and nothing more held while the classify workers run
    tv = dict(n=len(tv_rows), light=float(T.light_of(tv_rows["p"] & 0xFFFF).sum()),
              xor=int(np.bitwise_xor.reduce(tv_rows["id"])) if len(tv_rows) else 0,
              measured=int(today["measured"][tv_keep].sum()), unmeasured=int((~today["measured"][tv_keep].astype(bool)).sum()))
    del tv_rows, tv_keep
    for k in ("parallax_used", "parallax_allowed_error", "allowed_relative_error"):
        del today[k]

    groups = [names[i:i + GROUP_FILES] for i in range(0, len(names), GROUP_FILES)]
    done_before = {int(f.stem[1:]) for f in (work / "reports").glob("g*.pkl")}
    todo = [(gi, g, g_limit, work) for gi, g in enumerate(groups) if gi not in done_before]
    step(f"classify: {len(names):,} files of gaia_source_all in {len(groups)} groups, {len(done_before)} done before; "
         f"{workers} processes")
    t0 = time.time()
    ctx = mp.get_context("spawn")
    if todo:
        held0, files0, k = held(work), sum(len(groups[gi]) for gi in done_before), 0
        files_before = files0
        with ctx.Pool(workers) as pool:
            for gi, r in pool.imap_unordered(classify_group, todo):
                k += 1
                files0 += r["files"]
                h = Room.check(" in classify")
                if k == min(2 * workers, len(todo)) and k < len(todo):    # the first slice says what the whole takes
                    # its partitions (parts/) and codes per file read, for the files still to read; then the trees,
                    # which hold each row again as a record, a type byte and a short card, while the partitions stay
                    # until the end (the tree pass' own Room.ahead checks again with the rows counted)
                    rate = (held(work) - held0) / (files0 - files_before)
                    parts_now = held(work / "parts")
                    parts_all = parts_now * len(names) / files0
                    trees = 1.1 * parts_all * (STAR.itemsize + 1 + SHORT.itemsize) / PART.itemsize
                    Room.ahead(rate * (len(names) - files0) + trees, "the rest of the classify pass and both trees")
                if k % 10 == 0 or k == len(todo):
                    print(f"  {k}/{len(todo)} groups, {files0:,}/{len(names):,} files, {time.time() - t0:.0f} s; "
                          f"{LAYERS.name} holds {h / 1e9:.2f} GB", flush=True)
    rep = blank()
    for f in sorted((work / "reports").glob("g*.pkl")):
        merge(rep, pickle.loads(f.read_bytes()))
    assert rep["files"] == len(names), f"the reports cover {rep['files']:,} files of {len(names):,}"
    counts, hist, dec_range = rep["counts"], rep["hist"], rep["dec"]
    light, written, idx = rep["light"], rep["written"], rep["idsum"]
    light[V] += tv["light"]
    written[V] += tv["n"]
    idx[V] ^= tv["xor"]
    tvc = dict(rep["tv"], te_recipe_measured=rep["te_recipe_measured"])
    differs, not_measured, differs_in = rep["differs"], rep["not_measured"], rep["differs_in"]
    seconds["classify"] = round(time.time() - t0)
    peak_classify = rep["peak"] * workers                 # each worker's largest, times the workers: an upper bound

    # today's stars the full fetch does not have: in the dedup with their own place
    found = np.unique(np.concatenate(rep["today_found"])) if rep["today_found"] else np.zeros(0, np.int64)
    sid = today["source_id"]
    in_fetch = np.isin(sid, found) & today["has_sid"]
    inject_rows = np.flatnonzero(today["in_v"] & (today["from_hip"] | ~in_fetch))
    with np.errstate(invalid="ignore"):
        inj_bright = (today["g"][inject_rows] < g_limit) if g_limit is not None else np.ones(len(inject_rows), bool)
    inject = dict(id=today["card_id"][inject_rows], ra=today["ra_used"][inject_rows], dec=today["dec_used"][inject_rows],
                  perr=np.zeros(len(inject_rows)), today=np.ones(len(inject_rows), bool),
                  measured=np.ones(len(inject_rows), bool), bright=inj_bright)
    np.savez(work / "inject.npz", **inject)              # the dedup's workers read it from here
    te_not_in_fetch = int((~today["in_v"] & ~in_fetch).sum())

    t0 = time.time()
    edges = bands(hist, BAND_STARS)
    if (work / "drop.npy").exists():
        drop = np.load(work / "drop.npy")
        dcounts = json.loads((work / "dedup.json").read_text())
        step(f"dedup: done before, {len(drop):,} stars lose a pair")
    else:
        step("dedup: pairs closer than 120 mas, by bands of declination")
        m = DUPLICATE_ARCSEC / 3600.0 * 1.001
        jobs = []
        for lo, hi in zip(edges[:-1], edges[1:]):
            names_in = [n for n, (a, b) in dec_range.items() if b >= lo - m and a < hi + m]
            jobs.append((lo, hi, names_in, work))
        print(f"  {len(jobs)} bands, {len(list((work / 'dedup').glob('b*.npz')))} done before; files read "
              f"{sum(len(j[2]) for j in jobs):,} times", flush=True)
        lost, dcounts = [], {}
        with ctx.Pool(BAND_WORKERS) as pool:
            for k, (ids, c) in enumerate(pool.imap_unordered(dedup_job, list(enumerate(jobs)))):
                lost.append(ids)
                for key, v in c.items():
                    dcounts[key] = max(dcounts.get(key, 0), v) if key == "peak" else dcounts.get(key, 0) + v
                if (k + 1) % 10 == 0:
                    print(f"  {k + 1}/{len(jobs)} bands, {time.time() - t0:.0f} s", flush=True)
        drop = np.unique(np.concatenate(lost)) if lost else np.zeros(0, np.uint64)
        dcounts["bands"] = len(jobs)
        (work / "dedup.json").write_text(json.dumps(dcounts))
        np.save(work / "drop.tmp.npy", drop)
        os.replace(work / "drop.tmp.npy", work / "drop.npy")
        print(f"  {len(drop):,} stars brighter than the limit lose a pair; {dcounts}", flush=True)
    seconds["dedup"] = round(time.time() - t0)
    shutil.rmtree(work / "codes", ignore_errors=True)
    shutil.rmtree(work / "dedup", ignore_errors=True)
    Room.check(" after dedup")

    # the trees, one at a time; a tree that is done is kept (<tree>.done.pkl) and its partitions removed
    new = out / "stars.new"
    new.mkdir(parents=True, exist_ok=True)
    card_ids = today["card_id"]
    has = card_ids > 0
    order = np.argsort(card_ids[has])
    t_ids, t_rows = card_ids[has][order], np.flatnonzero(has)[order]
    trees, summaries, found_today = {}, {}, {}
    row0 = 0
    for tree in (V, E):
        name = "ve"[tree]
        marker = new / f"{name}.done.pkl"
        if marker.exists():
            trees[name], summaries[name], found_today[name] = pickle.loads(marker.read_bytes())
            step(f"tree {name}: done before, {summaries[name]['stars']:,} stars")
        else:
            step(f"tree {name}")
            t0 = time.time()
            if (new / name).exists():
                shutil.rmtree(new / name)
            Room.ahead(int(1.1 * written[tree] * (STAR.itemsize + 1 + SHORT.itemsize)), f"tree {name}")
            tiles, s_, f_ = build_tree(work / "parts" / name, new / name, drop, t_ids, t_rows, name, keep_parts=True,
                                       row0=row0, log=print)
            s_["seconds_all"] = round(time.time() - t0)
            assert s_["stars"] + s_["dropped_as_duplicates"] == written[tree], \
                f"tree {name}: {s_['stars']:,} stars in, {written[tree]:,} written"
            marker.with_suffix(".tmp").write_bytes(pickle.dumps((tiles, s_, f_)))
            os.replace(marker.with_suffix(".tmp"), marker)
            trees[name], summaries[name], found_today[name] = tiles, s_, f_
            shutil.rmtree(work / "parts" / name, ignore_errors=True)
        seconds[f"tree_{name}"] = summaries[name].get("seconds_all", 0)
        row0 += summaries[name]["stars"]
        Room.check(f" after tree {name}")

    # rows.json and today's rows
    n_today = len(today["in_v"])
    v_stars = summaries["v"]["stars"]
    assert row0 < 0xFFFFFFFF, "more rows than a uint32 holds"
    to_tile = np.full(n_today, 0xFFFFFFFF, np.uint32)
    pairs_ = np.concatenate([found_today["v"], found_today["e"]]).astype(np.int64)
    to_tile[pairs_[:, 0]] = pairs_[:, 1].astype(np.uint32)
    (new / "rows").mkdir(exist_ok=True)
    to_tile.astype("<u4").tofile(new / "rows" / "to-tile.bin")
    pairs_ = pairs_[np.argsort(pairs_[:, 1])]
    np.stack([pairs_[:, 1], pairs_[:, 0]], axis=1).astype("<u4").tofile(new / "rows" / "tile-file.bin")
    del pairs_
    objects = json.loads((ROOT / "viewer" / "objects.json").read_text())
    if objects["star_count"] != n_today:
        sys.exit(f"objects.json was built for {objects['star_count']:,} stars, today's stars.bin has {n_today:,}")
    named = T.object_rows(objects)
    rows = dict(file=[], tiles=[], left_out=[])
    for r in named:
        v = int(to_tile[r])
        if v == 0xFFFFFFFF:
            rows["left_out"].append(r)
        else:
            rows["file"].append(r)
            rows["tiles"].append(v)
    b = json.dumps(rows, separators=(",", ":")).encode()
    (new / "rows.json").write_bytes(b)
    digest = hashlib.sha256((summaries["v"]["digest"] + summaries["e"]["digest"]).encode() + b"rows.json" + b)
    build_name = "stars-" + digest.hexdigest()[:16]

    # check: every tile read back
    step("check: every tile of both trees read back from disk")
    t0 = time.time()
    checked = {}
    spill = IdSpill(work / "ids")
    for tree in ("v", "e"):
        c, _ = check_tree(new / tree, keep_ids=False, spill=spill)
        checked[tree] = c
        k = "ve".index(tree)
        s_ = summaries[tree]
        assert c["count"] == s_["stars"], f"tree {tree}: {c['count']:,} stars read back, {s_['stars']:,} placed"
        assert np.isclose(c["light"], light[k] - s_["dropped_light"], rtol=1e-9), f"tree {tree}: the light read back is not the light written"
        assert c["xor"] ^ s_["dropped_xor"] == idx[k], f"tree {tree}: the ids read back are not the ids written"
    twice = spill.no_id_twice()
    assert twice == 0, f"{twice:,} ids in two tiles"
    # today's stars of v: where the row map says, with today's records
    rec_today = np.fromfile(TODAY_LOOK / "stars.bin", STAR)
    types_today = np.fromfile(TODAY_LOOK / "star-types.bin", np.uint8)
    readback = read_rows(new / "v", found_today["v"][:, 1])
    # what each should hold: today's record, or, for a member of a cluster or galaxy, today's record moved to it
    tr = found_today["v"][:, 0]
    want = np.zeros(len(tr), PART)
    for k_ in STAR.names:
        want[k_] = rec_today[tr][k_]
    want["t"] = types_today[tr]
    obj_, dist_, mn_, mf_ = member_lookup(np.where(today["has_sid"][tr], today["source_id"][tr], -1), lk)
    mm_ = np.flatnonzero(obj_ >= 0)
    want[mm_] = moved(want[mm_], dist_[mm_], mn_[mm_], mf_[mm_])
    want_rec = np.empty(len(tr), STAR)
    for k_ in STAR.names:
        want_rec[k_] = want[k_]
    same = (readback["rec"].tobytes() == want_rec.tobytes())
    same_t = (readback["t"].tobytes() == want["t"].tobytes())
    del want, want_rec
    in_v_today = today["in_v"]
    with np.errstate(invalid="ignore"):
        bright_today = (today["g"] < g_limit) if g_limit is not None else np.ones(n_today, bool)
    missing_v = int((in_v_today & bright_today & (to_tile == 0xFFFFFFFF)).sum())
    seconds["check"] = round(time.time() - t0)

    # counts
    c4 = counts.reshape(256, 4)
    by = lambda codes_, bright_=None, today_=None: int(sum(c4[c].sum() for c in range(256)
                                                       if (c & 0x3F) in codes_ and (bright_ is None or bool(c & BRIGHT) == bright_)
                                                       and (today_ is None or bool(c & TODAY) == today_)))
    by_g = lambda codes_: {lab: int(sum(c4[c, j] for c in range(256) if (c & 0x3F) in codes_))
                           for j, lab in enumerate(("g_below_17", "g_17_to_19", "g_19_and_fainter", "no_g"))}
    left_reasons = {name_: by([code_], True) for code_, name_ in REASONS.items()}
    left_reasons["duplicate"] = summaries["v"]["dropped_as_duplicates"] + summaries["e"]["dropped_as_duplicates"]
    left_reasons_any = {name_: by_g([code_]) for code_, name_ in REASONS.items()}
    named_hips = {e_["hip"] for e_ in json.loads((TODAY_LOOK / "names.json").read_text()) if e_.get("hip")}
    hip_rows = np.flatnonzero(np.isin(today["hip"], list(named_hips)))
    fate = lambda rows_: dict(v=int((to_tile[rows_] < v_stars).sum()),
                              e=int(((to_tile[rows_] != 0xFFFFFFFF) & (to_tile[rows_] >= v_stars)).sum()),
                              left_out=int((to_tile[rows_] == 0xFFFFFFFF).sum()))
    te_rows = np.flatnonzero(~today["in_v"])
    differs = np.concatenate(differs) if differs else np.zeros(0, np.int64)
    not_measured = np.concatenate(not_measured) if not_measured else np.zeros(0, np.int64)
    tally = lambda rows_: {str(today["parallax_from_names"][k_]): int(v_)
                           for k_, v_ in zip(*np.unique(today["parallax_from"][rows_], return_counts=True))}
    summary = dict(
        build=build_name, version=T.VERSION, g_limit=g_limit, page_stars=T.PAGE_STARS, tile_stars=T.TILE_STARS, fold=T.FOLD,
        cube_min=list(T.CUBE_MIN), cube_side=T.CUBE_SIDE, map_grid=T.GRID, map_bins=T.BINS,
        source=dict(gaia_source_all=dict(files=len(names), rows=int(counts.sum())), bailer_jones="photogeometric, r_med_photogeo "
                    "with r_lo_photogeo and r_hi_photogeo", bias="gaia_source_all, else all_source_astrometry (smallest parallax error)",
                    clouds="Gaia DR4 LmcSmcMembers, probability 0.5 or more", today=dict(stars=n_today,
                    stars_bin_sha256=T.sha(TODAY_LOOK / "stars.bin"), star_types_sha256=T.sha(TODAY_LOOK / "star-types.bin"))),
        layers=dict(v=summaries["v"]["stars"], e=summaries["e"]["stars"]),
        clusters=dict(members, drawn=dict(v=rep["members"][V] + tv_moved, e=rep["members"][E], today_v_moved=tv_moved),
                      table=S.TABLE.name, behind_bulge=BEHIND_BULGE),
        v=dict(new_from_full_fetch=by([V], True), today_kept=tv["n"], today_kept_measured=tv["measured"],
               today_kept_naked_eye_unmeasured=tv["unmeasured"],
               dropped_as_duplicates=summaries["v"]["dropped_as_duplicates"]),
        e=dict(new_from_full_fetch=by([E], True, False), today_moved_here=by([E], True, True),
               dropped_as_duplicates=summaries["e"]["dropped_as_duplicates"]),
        left_out=left_reasons,
        every_brightness=dict(measured=by_g([V]), estimated=by_g([E]), today_v=by_g([TODAY_V]), left_out=left_reasons_any,
                              note="before the dedup, which only the deepest build makes for every star"),
        today=dict(stars=n_today, stay_in_v=int(in_v_today.sum()), fainter_than_the_limit=tv_faint,
                   leave_v=len(te_rows), leave_v_to_e=fate(te_rows)["e"], leave_v_left_out=fate(te_rows)["left_out"],
                   leave_v_not_in_full_fetch=te_not_in_fetch,
                   leave_v_left_out_by_reason={REASONS[c_]: by([c_], None, True) for c_ in REASONS},
                   v_rows_full_fetch_has=tvc["rows"], v_rows_recipe_on_full_fetch_not_measured=tvc["recipe_not_measured"],
                   v_records_recipe_on_full_fetch_same=tvc["record_same"], v_types_same=tvc["types_same"],
                   v_records_differ_by_parallax_from=tally(differs), v_records_differ_in=differs_in,
                   v_recipe_on_full_fetch_not_measured_by_parallax_from=tally(not_measured),
                   v_recipe_on_full_fetch_not_measured_naked_eye=int((today["v_mag"][not_measured] < NAKED_EYE_V).sum()),
                   leave_v_recipe_on_full_fetch_says_measured=tvc["te_recipe_measured"],
                   named_stars=fate(hip_rows), objects_json=dict(v=int((np.array(rows["tiles"], np.int64) < v_stars).sum()),
                                                            e=int((np.array(rows["tiles"], np.int64) >= v_stars).sum()),
                                                            left_out=len(rows["left_out"]))),
        dedup=dict(rule="within 120 mas: today's star over a new one, measured over estimated, smaller parallax error, smaller source_id",
                   dropped=int(len(drop)), **{k_: v_ for k_, v_ in dcounts.items() if k_ != "peak"}),
        trees={k_: {kk: vv for kk, vv in s_.items() if kk not in ("digest",)} for k_, s_ in summaries.items()},
        cards=dict(file=".c", bytes=SHORT.itemsize, layout="u64 id (Gaia DR4 source_id; a Hipparcos record: its number with "
                   "bit 63 set), u16 near = round(nearer bound / d * 65535) (0: none), u16 far = round(d / farther bound * 65535) "
                   "(0: no far limit), little-endian; d = |(x, y, z)| of the star's record"),
        rows=dict(rows_json="file and tiles: rows of today's stars.bin that objects.json names, and their rows in tile order "
                  "(e's follow v's); left_out: those not drawn",
                  to_tile="rows/to-tile.bin: uint32 per row of today's stars.bin: its row in tile order, 0xffffffff left out",
                  tile_file="rows/tile-file.bin: uint32 pairs (row in tile order, row of today's stars.bin), sorted, today's stars only"),
        checks=dict(passed=["every tile read back: brightest first (then by id), inside its cube, its pages, its light by octant",
                            "each map holds the light of its cube, and less its stars and its children's maps leaves only rounding",
                            "the trees hold the stars the classify pass wrote, less the duplicates, light for light",
                            "no id in two tiles of the two trees",
                            "today's stars of v read back with today's records and star types (a member moved to its object)"],
                    today_v_records_same=bool(same), today_v_types_same=bool(same_t), today_v_missing=missing_v,
                    pairs_left_closer_than_120_mas=dcounts.get("pairs_left_in_core", 0)),
        seconds=seconds, peak_memory=dict(classify_workers_sum=peak_classify, dedup_band_worker=dcounts.get("peak", 0),
                                         tree_v=summaries["v"]["peak_memory"], tree_e=summaries["e"]["peak_memory"]),
        peak_held_bytes=Room.peak, built=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
    assert same and same_t and missing_v == 0, "today's stars of v are not all there with today's records"
    (new / "build.json").write_text(json.dumps(summary, indent=1, default=int))
    final = out / build_name
    if final.exists():
        shutil.rmtree(final)
    new.rename(final)
    pointer = dict(build=build_name, version=T.VERSION, stars=summaries["v"]["stars"], tiles=summaries["v"]["tiles"],
                   pages=summaries["v"]["pages"], page_stars=T.PAGE_STARS, star_types=True, map_grid=T.GRID,
                   trees=["v", "e"], today_stars=n_today,
                   layers={k_: dict(layer="Measured" if k_ == "v" else "Estimated", stars=s_["stars"], first_row=s_["first_row"],
                                    tiles=s_["tiles"], pages=s_["pages"]) for k_, s_ in summaries.items()},
                   cards=dict(file=".c", bytes=SHORT.itemsize))
    (out / "tiles.json.new").write_text(json.dumps(pointer))
    (out / "tiles.json.new").replace(out / "tiles.json")
    for old in out.iterdir():
        if old != final and old.is_dir() and T.BUILD.fullmatch(old.name) and (old / "v" / "index.bin").exists():
            shutil.rmtree(old)
    shutil.rmtree(work)
    seconds["all"] = round(time.time() - started)
    (final / "build.json").write_text(json.dumps(summary | dict(seconds=seconds), indent=1, default=int))
    print(json.dumps(summary | dict(seconds=seconds), indent=1, default=int))
    return summary


def read_rows(d, rows):
    """The records and types of these rows in tile order of a tree."""
    head, tiles = T.read_index((Path(d) / "index.bin").read_bytes())
    starts = np.array([t["row"] for t in tiles])
    which = np.searchsorted(starts, rows, "right") - 1
    rec = np.empty(len(rows), STAR)
    ty = np.empty(len(rows), np.uint8)
    for t in np.unique(which):
        sel = np.flatnonzero(which == t)
        tile = tiles[t]
        stars = np.frombuffer((Path(d) / f"{tile['path']}.bin").read_bytes(), STAR, offset=tile["map_bytes"])
        types = np.fromfile(Path(d) / f"{tile['path']}.t", np.uint8)
        at = rows[sel] - tile["row"]
        rec[sel], ty[sel] = stars[at], types[at]
    return dict(rec=rec, t=ty)


if __name__ == "__main__":
    # macOS keeps freed large blocks in malloc's large cache, still dirty and counted in the footprint (a test held 0.67
    # GB of freed arrays); Arrow's own pool keeps what it used too (0.9 GB over today's table). Without the cache, and
    # with Arrow on the system's malloc, freed memory goes back at once. Both are read when a process starts: so run
    # again with them, and the workers, started fresh, have them too
    want = dict(MallocLargeCache="0", ARROW_DEFAULT_MEMORY_POOL="system")
    if sys.platform == "darwin" and any(os.environ.get(k) != v for k, v in want.items()):
        os.environ.update(want)
        os.execv(sys.executable, [sys.executable, *sys.argv])
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("stage", choices=("needs", "build"))
    parser.add_argument("--g", type=float, help="keep the stars with G below this; none: every star")
    parser.add_argument("--out", help="the build's folder, by default data/layers-1.4/g<limit> or all")
    parser.add_argument("--files", type=int, help="only the first this many files of gaia_source_all (to time a run)")
    parser.add_argument("--fresh", action="store_true", help="start over: forget what a stopped run finished")
    parser.add_argument("--max-gb", type=float, help="stop before data/layers-1.4 holds more than this")
    parser.add_argument("--workers", type=int, default=WORKERS)
    parser.add_argument("--behind-bulge", action="store_true", help="leave out the estimated stars behind the bulge "
                        "that Bailer-Jones' prior alone places there (off by default; #99 far stars)")
    args = parser.parse_args()
    if args.max_gb:
        LIMIT_BYTES = args.max_gb * 1e9
    if args.behind_bulge:
        os.environ["ATLAS_BEHIND_BULGE"] = "1"
        BEHIND_BULGE = True
    needs() if args.stage == "needs" else build(args.g, args.out, workers=args.workers, limit_files=args.files, fresh=args.fresh)
