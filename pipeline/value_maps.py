"""1.4's two value maps, Metallicity and Age (releases/1.4.md, Maps; #99), and the same values on the star sheet.

    uv run value_maps.py today                                    # today's stars.bin: data/maps-1.4/today
    uv run value_maps.py tiles ../data/layers-1.4/g17 ../data/maps-1.4/g17     # a tile build's side files

Reads data/gaia_source_all (mh, ap_origin) and data/ap_xp (age_flame, its bounds and flags_flame), joined on
source_id. Writes only into its output folder; the build it reads is not touched. DuckDB at 2 GB and 4 threads; the
process stops itself past CAP of memory, counted as the footprint (compressed and swapped memory included). A stopped
run resumes: run the same command again (--fresh starts over).

WHICH VALUES. The reasons, from the Gaia DR4 documentation (Chapters 16.3.3 GSP-Phot and 16.3.5 FLAME, 16.4.2,
known issues), are in #99.
  metallicity  gaia_source's mh, the [M/H] of the module ap_origin names, where that is GSP-Phot (ap_xp), GSP-Spec
               (ap_rvs) or the RR Lyrae light curves (vari_rrlyrae). Not ESP-HS (ap_hot) or ESP-CS (ap_emission):
               the [Fe/H] of hot and emission-line stars, which spectra this coarse hardly constrain; DR4's known
               issue of 71,213 stars wrongly given ESP-HS's values is among them. DR4 gives mh no bounds in gaia_source.
  age          FLAME's age_flame with its 16th and 84th percentiles: BaSTI models fitted to GSP-Phot's parameters and
               FLAME's own luminosity. Not where flags_flame's third digit is 2 or 3: under half the Sun's mass, whose
               age FLAME calls very uncertain. Not age_gspphot: its bounds are "systematically too small and not
               trustworthy" and its ages pile up at the edge of its models' grid.

PER STAR, 8 bytes (u16 x4, little-endian), the sheet's values; the maps' bytes are made from them:
  u16  origin << 14 | round((mh + 5) x 1000): origin 0 none, 1 GSP-Phot, 2 GSP-Spec, 3 RR Lyrae
  u16  age, Myr (65535: none)          u16  its lower bound, Myr          u16  its upper bound, Myr
A map's byte: 0 no value, else 1 + round(254 t), t the star's place on the map's scale (MH_*, AGE_*).

TODAY'S FILES, data/maps-1.4/today (the viewer reads them at /values/, server/serve.py and vite from ATLAS_VALUES):
  mh.bin, age.bin       a map's byte per star, in stars.bin's order
  values.json           per map: its scale, how many stars have a value, a histogram along the scale, and the colour
                        and brightness chart (star_types.py's grid) with each cell's mean place on the scale
  card-values.parquet   row, mh, mh_from, age, age_lo, age_hi: the sheet's values, which viewer/cards.py adds to a card

A TILE BUILD'S SIDE FILES, <out>/<build>/: beside each tile's <path>.bin, .t and .c, in the tile's order, made from
the ids of its short cards (.c), so the trees are not built again. Copied next to the tiles to serve them.
  <tree>/<path>.m   metallicity, a byte a star          <tree>/<path>.a   age, a byte a star
  <tree>/<path>.p   the 8 bytes above, a star: read one star at a time by the sheet
  maps.json         as values.json, for every star of the build, and each tree's counts
"""
import argparse
import base64
import json
import os
import pathlib
import shutil
import sys
import threading
import time

import duckdb
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[1]
DATA = pathlib.Path(os.environ.get("ATLAS_DATA") or ROOT / "data").resolve()
sys.path.insert(0, str(ROOT / "viewer"))
from star_types import C0, C1, DIM_PER_RED, M0, M1, NX, NY, REDDEST, type_bytes

from build_tiles import read_index
from fetch_bulk import footprint_bytes

CAP = 3.8e9               # the process's memory, footprint
SLICE = 16                # files of gaia_source_all a bucket
CHUNK = 8_000_000         # stars a part of the tiles' write
# the scales: low on the left. Metallicity in dex, linear; age in Gyr, logarithmic, so the young stars are not one end
MH_LO, MH_HI = -1.0, 0.5
AGE_LO, AGE_HI = 0.1, 14.0
ORIGINS = {"ap_xp": 1, "ap_rvs": 2, "vari_rrlyrae": 3}
ORIGIN_NAMES = {1: "GSP-Phot", 2: "GSP-Spec", 3: "RR Lyrae"}
NONE16 = 65535
HIST = 96


def con():
    c = duckdb.connect()
    c.execute("SET memory_limit='2GB'; SET threads=4; SET preserve_insertion_order=false")
    return c


def watchdog():
    """Stop the process past CAP: a run that grows is stopped, not left to push the Mac into swap."""
    def run():
        while True:
            f = footprint_bytes()
            if f > CAP:
                print(f"stopped: footprint {f / 1e9:.2f} GB, over {CAP / 1e9:.1f}", flush=True)
                os._exit(3)
            time.sleep(2)
    threading.Thread(target=run, daemon=True).start()


# ---------- the values ----------
def encode(mh, origin, age, lo, hi, flags):
    """The 8 bytes of each star (see the top), from the columns as numpy arrays (NaN or None where there is none)."""
    n = len(mh)
    mh = np.asarray(mh, np.float64)
    org = np.array([ORIGINS.get(o, 0) if isinstance(o, str) else 0 for o in origin], np.uint16) if n else np.zeros(0, np.uint16)
    org[~np.isfinite(mh)] = 0
    p = np.empty((n, 4), np.uint16)
    p[:, 0] = np.where(org > 0, (org << 14) | np.clip(np.round((np.nan_to_num(mh) + 5) * 1000), 0, 16383).astype(np.uint16), 0)
    light = np.array([isinstance(f, str) and len(f) >= 3 and f[2] in "23" for f in flags], bool) if n else np.zeros(0, bool)
    age = np.asarray(age, np.float64)
    ok = np.isfinite(age) & (age > 0) & ~light
    for k, v in ((1, age), (2, np.asarray(lo, np.float64)), (3, np.asarray(hi, np.float64))):
        p[:, k] = np.where(ok & np.isfinite(v), np.clip(np.round(np.nan_to_num(v) * 1000), 0, NONE16 - 1), NONE16)
    return p


def decode(p):
    """mh (NaN: none) and its origin code, age in Gyr (NaN: none), from the 8 bytes."""
    org = p[:, 0] >> 14
    mh = np.where(org > 0, (p[:, 0] & 16383) / 1000.0 - 5, np.nan)
    age = np.where(p[:, 1] != NONE16, p[:, 1] / 1000.0, np.nan)
    return mh, org, age


def places(p):
    """Each map's place on its scale, 0 to 1 (NaN: no value)."""
    mh, _, age = decode(p)
    t_mh = np.clip((mh - MH_LO) / (MH_HI - MH_LO), 0, 1)
    with np.errstate(divide="ignore", invalid="ignore"):
        t_age = np.clip(np.log(age / AGE_LO) / np.log(AGE_HI / AGE_LO), 0, 1)
    return {"mh": t_mh, "age": t_age}


def byte_of(t):
    return np.where(np.isfinite(t), 1 + np.round(np.nan_to_num(t) * 254), 0).astype(np.uint8)


class Stats:
    """The histogram along each scale and the chart's cells, summed as the stars go by."""
    def __init__(self):
        self.n = 0
        self.dens = np.zeros(NX * NY, np.int64)
        self.m = {k: {"count": 0, "hist": np.zeros(HIST, np.int64), "num": np.zeros(NX * NY), "cnt": np.zeros(NX * NY, np.int64)}
                  for k in ("mh", "age")}

    def add(self, t, chart_m, chart_c):
        cy = np.floor((chart_m - M0) / (M1 - M0) * NY)
        cx = np.floor((chart_c - C0) / (C1 - C0) * NX)
        inside = np.isfinite(cy) & np.isfinite(cx) & (cy >= 0) & (cy < NY) & (cx >= 0) & (cx < NX)
        cell = np.where(inside, cy * NX + cx, 0).astype(np.int64)
        self.n += len(chart_m)
        self.dens += np.bincount(cell[inside], minlength=NX * NY)
        for k, s in self.m.items():
            has = np.isfinite(t[k])
            s["count"] += int(has.sum())
            s["hist"] += np.bincount(np.minimum((t[k][has] * HIST).astype(np.int64), HIST - 1), minlength=HIST)
            j = has & inside
            s["num"] += np.bincount(cell[j], weights=t[k][j], minlength=NX * NY)
            s["cnt"] += np.bincount(cell[j], minlength=NX * NY)

    def merge(self, o):
        self.n += o.n
        self.dens += o.dens
        for k in self.m:
            for f in ("count", "hist", "num", "cnt"):
                self.m[k][f] += o.m[k][f]

    def save(self, path):
        np.savez(path, n=self.n, dens=self.dens, **{f"{k}_{f}": np.asarray(v) for k, s in self.m.items() for f, v in s.items()})

    @classmethod
    def load(cls, path):
        z, s = np.load(path), cls()
        s.n, s.dens = int(z["n"]), z["dens"]
        for k in s.m:
            for f in s.m[k]:
                s.m[k][f] = int(z[f"{k}_{f}"]) if f == "count" else z[f"{k}_{f}"]
        return s

    def json(self):
        dens = np.ceil(np.log1p(self.dens) / np.log1p(max(1, self.dens.max())) * 255).astype(np.uint8)
        out = {"count": self.n, "chart": {"nx": NX, "ny": NY, "c0": C0, "c1": C1, "m0": M0, "m1": M1,
                                           "d": base64.b64encode(dens.tobytes()).decode()}}
        for k, s in self.m.items():
            mean = np.where(s["cnt"] >= 3, 1 + np.round(s["num"] / np.maximum(s["cnt"], 1) * 254), 0).astype(np.uint8)
            c = np.cumsum(s["hist"])
            half = (np.searchsorted(c, c[-1] / 2) + 0.5) / HIST if c[-1] else 0.5
            scale = {"kind": "linear", "lo": MH_LO, "hi": MH_HI} if k == "mh" else {"kind": "log", "lo": AGE_LO, "hi": AGE_HI}
            out[k] = {"count": s["count"], "scale": scale, "hist": s["hist"].tolist(), "median_t": half,
                      "cells": base64.b64encode(mean.tobytes()).decode()}
        return out


# ---------- the big tables, by ranges of source_id ----------
def file_ranges(c, name):
    """Each file of a table with its smallest and largest source_id, in order: the files do not overlap."""
    r = c.sql(f"""select file_name, min(stats_min_value::bigint), max(stats_max_value::bigint)
                  from parquet_metadata('{DATA / name}/*.parquet') where path_in_schema = 'source_id'
                  group by 1 order by 2""").fetchall()
    return [x[0] for x in r], np.array([x[1] for x in r], np.int64), np.array([x[2] for x in r], np.int64)


def lookup(c, ids, gfiles, xfiles):
    """The values of the stars with these ids (an array of int64) from these files: the 8 bytes a star, in ids' order."""
    c.register("ids", {"source_id": ids, "k": np.arange(len(ids), dtype=np.int64)})
    g = c.sql(f"""select i.k, g.mh, g.ap_origin from read_parquet({gfiles!r}) g join ids i using (source_id)
                  where g.mh is not null""").fetchnumpy() if gfiles else {"k": np.zeros(0, np.int64)}
    x = c.sql(f"""select i.k, x.age_flame, x.age_flame_lower, x.age_flame_upper, x.flags_flame
                  from read_parquet({xfiles!r}) x join ids i using (source_id)
                  where x.age_flame is not null""").fetchnumpy() if xfiles else {"k": np.zeros(0, np.int64)}
    c.unregister("ids")
    n = len(ids)
    mh, origin = np.full(n, np.nan), np.full(n, None, object)
    age, lo, hi, flags = np.full(n, np.nan), np.full(n, np.nan), np.full(n, np.nan), np.full(n, None, object)
    if len(g["k"]):
        k = np.asarray(g["k"])
        mh[k] = np.ma.filled(g["mh"].astype(np.float64), np.nan)
        origin[k] = np.ma.filled(g["ap_origin"].astype(object), None)
    if len(x["k"]):
        k = np.asarray(x["k"])
        for a, col in ((age, "age_flame"), (lo, "age_flame_lower"), (hi, "age_flame_upper")):
            a[k] = np.ma.filled(x[col].astype(np.float64), np.nan)
        flags[k] = np.ma.filled(x["flags_flame"].astype(object), None)
    return encode(mh, origin, age, lo, hi, flags)


def buckets(c):
    """Groups of SLICE files of gaia_source_all, each with its range of ids and the files of ap_xp that overlap it."""
    gf, glo, ghi = file_ranges(c, "gaia_source_all")
    xf, xlo, xhi = file_ranges(c, "ap_xp")
    out = []
    for k in range(0, len(gf), SLICE):
        lo, hi = glo[k], ghi[min(k + SLICE, len(gf)) - 1]
        xs = [xf[i] for i in np.nonzero((xhi >= lo) & (xlo <= hi))[0]]
        out.append((lo, hi, gf[k:k + SLICE], xs))
    return out


# ---------- today's stars.bin ----------
def today(out, fresh):
    out = pathlib.Path(out)
    if fresh and out.exists():
        shutil.rmtree(out)
    work = out / "work"
    work.mkdir(parents=True, exist_ok=True)
    c = con()
    # in file order, stated: without preserve_insertion_order DuckDB returns a file's rows in any order
    stars = f"read_parquet('{DATA / 'stars' / 'stars.parquet'}', file_row_number = true)"
    def in_order(cols):
        r = c.sql(f"select file_row_number as k, {cols} from {stars}").fetchnumpy()
        o = np.argsort(np.asarray(r.pop("k")), kind="stable")
        return {k: np.ma.filled(v, np.nan if v.dtype.kind == "f" else 0)[o] for k, v in r.items()}
    sid = in_order("coalesce(source_id, -1) as s")["s"].astype(np.int64)   # in stars.parquet's order: stars.bin's rows
    n = len(sid)
    p = np.zeros((n, 4), np.uint16)
    p[:, 1:] = NONE16
    order = np.argsort(sid, kind="stable")
    s_sorted = sid[order]
    for b, (lo, hi, gfiles, xfiles) in enumerate(buckets(c)):
        part = work / f"b{b:03d}.npy"
        a, z = np.searchsorted(s_sorted, lo), np.searchsorted(s_sorted, hi, side="right")
        if not part.exists():
            np.save(work / "tmp.npy", lookup(c, s_sorted[a:z], gfiles, xfiles))
            os.replace(work / "tmp.npy", part)
        p[order[a:z]] = np.load(part)
    t = places(p)
    for k in ("mh", "age"):
        byte_of(t[k]).tofile(out / f"{k}.bin")
    s = in_order("coalesce(ag, 0) as ag, coalesce(ebpminrp, 0) as red, abs_mag_v as m, colour_index as c")
    packed = np.memmap(DATA / "look" / "stars.bin", "<u4", mode="r").reshape(-1, 4)
    assert len(packed) == n, "stars.bin is not stars.parquet's"
    st = Stats()
    for a in range(0, n, 2_000_000):   # in parts: the dust and the chart's places of all of them at once are 3 GB
        z = slice(a, min(n, a + 2_000_000))
        _, _, _, chart_m, chart_c = type_bytes(np.array(packed[z, 3]), s["ag"][z], s["red"][z], s["m"][z], s["c"][z])
        st.add({k: v[z] for k, v in t.items()}, chart_m, chart_c)
    del s, packed, chart_m, chart_c
    c.close()
    c = con()
    (out / "values.json").write_text(json.dumps(st.json()))
    # the sheet's values, by row
    mh, org, age = decode(p)
    keep = np.nonzero((org > 0) | np.isfinite(age))[0]
    names = np.array([None, *ORIGIN_NAMES.values()], object)
    bound = lambda k: np.where(p[keep, k] != NONE16, p[keep, k] / 1000.0, np.nan)
    c.register("v", {"row": keep.astype(np.int64), "mh": mh[keep], "mh_from": names[org[keep]],
                     "age": age[keep], "age_lo": bound(2), "age_hi": bound(3)})
    c.execute(f"""copy (select row, round(mh, 3) as mh, mh_from, round(age, 3) as age, round(age_lo, 3) as age_lo,
                         round(age_hi, 3) as age_hi from v order by row)
                  to '{out / 'card-values.parquet'}' (format parquet, row_group_size 8192, compression zstd)""")
    shutil.rmtree(work)
    print(f"today: {n:,} stars; metallicity {st.m['mh']['count']:,}, age {st.m['age']['count']:,}", flush=True)


# ---------- a tile build ----------
def tiles(build_dir, out, fresh):
    build_dir, out = pathlib.Path(build_dir).resolve(), pathlib.Path(out).resolve()
    if out == build_dir or build_dir in out.parents:
        sys.exit("the output folder must be outside the build")
    tj = json.loads((build_dir / "tiles.json").read_text())
    src = build_dir / tj["build"]
    if fresh and out.exists():
        shutil.rmtree(out)
    dest, work = out / tj["build"], out / "work"
    work.mkdir(parents=True, exist_ok=True)
    trees = []
    for name in tj["trees"]:
        _, ts = read_index((src / name / "index.bin").read_bytes())
        trees.append((name, ts))
    first = trees[0][1][0]["row"]
    n = sum(t["count"] for _, ts in trees for t in ts)
    c = con()
    bk = buckets(c)
    lows = np.array([b[0] for b in bk], np.int64)

    # 1. the ids of the short cards, by bucket: row (u32 from the first row), source_id (i64)
    ids_done = work / "ids.done"
    if not ids_done.exists():
        for f in work.glob("ids-*.bin"):
            f.unlink()
        handles = {}
        for name, ts in trees:
            for t in ts:
                card = np.fromfile(src / name / f"{t['path']}.c", np.uint8).reshape(-1, 12)
                assert len(card) == t["count"], f"{name}/{t['path']}.c has {len(card)} stars, the index {t['count']}"
                sid = card[:, :8].copy().view("<u8").ravel()
                gaia = (sid >> np.uint64(63)) == 0
                rows = (t["row"] - first + np.arange(t["count"], dtype=np.int64))[gaia]
                sid = sid[gaia].astype(np.int64)
                b = np.searchsorted(lows, sid, side="right") - 1
                for k in np.unique(b):
                    if k < 0:
                        continue
                    sel = b == k
                    rec = np.empty(int(sel.sum()), [("row", "<u4"), ("sid", "<i8")])
                    rec["row"], rec["sid"] = rows[sel], sid[sel]
                    h = handles.get(k) or handles.setdefault(k, open(work / f"ids-{k:03d}.bin", "ab"))  # noqa: SIM115 one a bucket, closed below
                    rec.tofile(h)
            print(f"ids: tree {name} done", flush=True)
        for h in handles.values():
            h.close()
        ids_done.touch()

    # 2. each bucket's values, sorted by row
    for k, (lo, hi, gfiles, xfiles) in enumerate(bk):
        part = work / f"v-{k:03d}.parquet"
        src_ids = work / f"ids-{k:03d}.bin"
        if part.exists() or not src_ids.exists():
            continue
        t0 = time.time()
        rec = np.fromfile(src_ids, [("row", "<u4"), ("sid", "<i8")])
        rec = rec[(rec["sid"] >= lo) & (rec["sid"] <= hi)]
        p = lookup(c, rec["sid"].copy(), gfiles, xfiles)
        o = np.argsort(rec["row"], kind="stable")
        c.register("v", {"row": rec["row"][o].astype(np.int64), "p0": p[o, 0], "p1": p[o, 1], "p2": p[o, 2], "p3": p[o, 3]})
        c.execute(f"copy (select row::uinteger as row, p0::usmallint as p0, p1::usmallint as p1, p2::usmallint as p2, p3::usmallint as p3 from v) "
                  f"to '{part}.tmp' (format parquet, row_group_size 65536)")
        c.unregister("v")
        os.replace(f"{part}.tmp", part)
        print(f"values: bucket {k + 1}/{len(bk)}, {len(rec):,} stars, {time.time() - t0:.0f}s, "
              f"footprint {footprint_bytes() / 1e9:.2f} GB", flush=True)

    # 3. the side files, tile by tile in tile order, a part of CHUNK stars at a time
    flat = [(name, t) for name, ts in trees for t in ts]
    parts, cur, size = [], [], 0
    for name, t in flat:
        cur.append((name, t)); size += t["count"]
        if size >= CHUNK:
            parts.append(cur); cur, size = [], 0
    if cur:
        parts.append(cur)
    per_tree = {name: Stats() for name, _ in trees}
    for j, part in enumerate(parts):
        done = work / f"s-{j:04d}.npz"
        r0 = part[0][1]["row"] - first
        r1 = part[-1][1]["row"] - first + part[-1][1]["count"]
        if not done.exists():
            p = np.zeros((r1 - r0, 4), np.uint16)
            p[:, 1:] = NONE16
            v = c.sql(f"select row, p0, p1, p2, p3 from read_parquet('{work}/v-*.parquet') where row >= {r0} and row < {r1}").fetchnumpy()
            at = np.asarray(v["row"], np.int64) - r0
            for i in range(4):
                p[at, i] = np.asarray(v[f"p{i}"], np.uint16)
            t = places(p)
            st = {name: Stats() for name, _ in trees}
            for name, tile in part:
                a, cnt = tile["row"] - first - r0, tile["count"]
                d = dest / name
                d.mkdir(parents=True, exist_ok=True)
                base = d / tile["path"]
                p[a:a + cnt].astype("<u2").tofile(f"{base}.p")
                byte_of(t["mh"][a:a + cnt]).tofile(f"{base}.m")
                byte_of(t["age"][a:a + cnt]).tofile(f"{base}.a")
                # the chart's place of each star: its record's brightness and colour, less its dust (.t), as the viewer has them
                rec = np.fromfile(src / name / f"{tile['path']}.bin", "<u4", offset=tile["map_bytes"]).reshape(-1, 4)
                packed = rec[:, 3]
                ty = np.fromfile(src / name / f"{tile['path']}.t", np.uint8)
                red = REDDEST * ((ty >> 2) / 63.0) ** 2
                m = (packed & 0xFFFF) / 1000.0 - 15.0 - DIM_PER_RED * red
                col = ((packed >> 16) & 0xFF) / 255.0 * 5.6 - 0.6 - red
                st[name].add({k: v[a:a + cnt] for k, v in t.items()}, m, col)
            for name, s in st.items():
                s.save(work / f"tmp-{name}.npz")
            np.savez(done, **{name: 0 for name in st})
            for name, s in st.items():
                os.replace(work / f"tmp-{name}.npz", work / f"s-{j:04d}-{name}.npz")
            print(f"files: part {j + 1}/{len(parts)}, footprint {footprint_bytes() / 1e9:.2f} GB", flush=True)
        for name, s in per_tree.items():
            s.merge(Stats.load(work / f"s-{j:04d}-{name}.npz"))
    total = Stats()
    for s in per_tree.values():
        total.merge(s)
    j = total.json()
    j["build"] = tj["build"]
    j["trees"] = {name: {"stars": s.n, "mh": s.m["mh"]["count"], "age": s.m["age"]["count"]} for name, s in per_tree.items()}
    j["files"] = {".m": 1, ".a": 1, ".p": 8}
    j["bytes"] = {e: int(sum(f.stat().st_size for f in dest.glob(f"*/*{e}"))) for e in (".m", ".a", ".p")}
    (dest / "maps.json").write_text(json.dumps(j))
    assert total.n == n, f"{total.n} stars written, the build has {n}"
    shutil.rmtree(work)
    print(json.dumps({"trees": j["trees"], "bytes": j["bytes"]}), flush=True)


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = ap.add_subparsers(dest="what", required=True)
    a = sub.add_parser("today")
    a.add_argument("out", nargs="?", default=str(DATA / "maps-1.4" / "today"))
    a.add_argument("--fresh", action="store_true")
    b = sub.add_parser("tiles")
    b.add_argument("build")
    b.add_argument("out")
    b.add_argument("--fresh", action="store_true")
    args = ap.parse_args()
    watchdog()
    if args.what == "today":
        today(args.out, args.fresh)
    else:
        tiles(args.build, args.out, args.fresh)


if __name__ == "__main__":
    main()
