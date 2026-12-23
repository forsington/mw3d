"""Prototype for 1.4's two new maps, metallicity and age (releases/1.4.md, Maps): the values of today's atlas stars.

Run from pipeline/:  uv run proto_maps14.py join      then      uv run proto_maps14.py files
Reads data/stars/stars.parquet (the stars.bin row order), data/gaia_source_all (mh, ap_origin) and data/ap_xp (ages),
writes data/maps-1.4-proto/values.parquet: one row per atlas star, in stars.bin order. The big tables are read in slices
of files, each slice written to work/ so a stopped run picks up where it was. DuckDB at 2 GB and 4 threads.

`files` writes what the viewer reads to data/maps-1.4-proto/look/ (vite serves it at /maps14/):
mh.bin, age.bin   one byte per star in stars.bin row order: 0 no value, else 1 + 254 t, t the place on the map's scale
maps14.json       per map: its scale, how many stars have a value, a histogram along the scale, and the colour and
                  brightness chart with each cell's mean place on the scale

Which values (the reasons are in the prototype's write-up, issue #99):
  metallicity  gaia_source's mh, the [M/H] of the module ap_origin names, where that is GSP-Phot (ap_xp), GSP-Spec
               (ap_rvs) or the RR Lyrae light curves (vari_rrlyrae). Not ESP-HS (ap_hot) or ESP-CS (ap_emission): the
               [Fe/H] of hot and emission-line stars, which spectra this coarse hardly constrain, and the known issue
               of 71,213 stars wrongly given ESP-HS's values is among them
  age          FLAME's age_flame, which is made for ages (BaSTI models fitted to GSP-Phot's parameters and FLAME's own
               luminosity), except where flags_flame's third digit is 2 or 3: masses under 0.5 suns, whose age FLAME
               itself calls very uncertain. Not age_gspphot: its bounds are "systematically too small and not
               trustworthy" (DR4 documentation, 16.3.3) and its ages pile up at the edge of its models' grid
"""
import os
import pathlib
import sys
import time

import duckdb

ROOT = pathlib.Path(__file__).resolve().parents[1]
DATA = pathlib.Path(os.environ.get("ATLAS_DATA") or ROOT / "data").resolve()
OUT = DATA / "maps-1.4-proto"
WORK = OUT / "work"
SLICE = 16


def con():
    c = duckdb.connect()
    c.execute("SET memory_limit='2GB'; SET threads=4; SET preserve_insertion_order=false")
    c.execute(f"SET temp_directory='{WORK / 'tmp'}'")
    return c


def ids(c):
    c.execute(f"""create temp table atlas as select source_id from '{DATA / 'stars' / 'stars.parquet'}'
                  where source_id is not null""")


def join_table(c, name, cols):
    files = sorted(str(p) for p in (DATA / name).glob("*.parquet"))
    for k in range(0, len(files), SLICE):
        out = WORK / f"{name}-{k // SLICE:03d}.parquet"
        if out.exists():
            continue
        part = files[k:k + SLICE]
        t = time.time()
        c.execute(f"""copy (select {cols} from read_parquet({part!r}) g semi join atlas a using (source_id))
                      to '{out}.tmp' (format parquet)""")
        os.rename(f"{out}.tmp", out)
        print(f"{name} {k + len(part)}/{len(files)} {time.time() - t:.0f}s", flush=True)


def join():
    WORK.mkdir(parents=True, exist_ok=True)
    c = con()
    ids(c)
    join_table(c, "gaia_source_all", "source_id, mh, ap_origin, teff")
    join_table(c, "ap_xp", "source_id, age_gspphot, age_gspphot_lower, age_gspphot_upper, "
                           "age_flame, age_flame_lower, age_flame_upper, flags_flame")
    # one row per star, in stars.bin order
    c.execute("SET memory_limit='3GB'; SET threads=2")
    c.execute(f"""copy (
        with s as (select file_row_number as row, source_id from read_parquet('{DATA / 'stars' / 'stars.parquet'}', file_row_number=true)),
        g as (select * from read_parquet('{WORK}/gaia_source_all-*.parquet')),
        x as (select * from read_parquet('{WORK}/ap_xp-*.parquet'))
        select s.row, s.source_id, g.mh, g.ap_origin, g.teff, x.* exclude (source_id)
        from s left join g using (source_id) left join x using (source_id) order by s.row
    ) to '{OUT / 'values.parquet'}' (format parquet)""")
    print("values.parquet written", flush=True)


# the scales: low on the left. Metallicity in dex, linear; age in Gyr, logarithmic, so the young stars are not one end
MH_LO, MH_HI = -1.0, 0.5
AGE_LO, AGE_HI = 0.1, 14.0
MH_ORIGINS = ("ap_xp", "ap_rvs", "vari_rrlyrae")
HIST = 96


def files():
    import base64
    import json

    import numpy as np
    sys.path.insert(0, str(ROOT / "viewer"))
    from star_types import C0, C1, M0, M1, NX, NY, type_bytes

    look = OUT / "look"
    look.mkdir(exist_ok=True)
    c = con()
    v = c.sql(f"""select mh, ap_origin in {MH_ORIGINS!r} as mh_ok, age_flame,
                         coalesce(substr(flags_flame, 3, 1) in ('2', '3'), false) as light_mass
                  from '{OUT / 'values.parquet'}' order by row""").fetchnumpy()
    s = c.sql(f"""select coalesce(ag, 0) as ag, coalesce(ebpminrp, 0) as red, abs_mag_v as m, colour_index as c
                  from '{DATA / 'stars' / 'stars.parquet'}'""").fetchnumpy()
    packed = np.fromfile(DATA / "look" / "stars.bin", "<u4").reshape(-1, 4)[:, 3]
    n = len(packed)
    assert n == len(v["mh"]) == len(s["ag"])
    _, _, _, chart_m, chart_c = type_bytes(packed, s["ag"], s["red"], s["m"], s["c"])
    del s, packed
    cy = np.floor((chart_m - M0) / (M1 - M0) * NY).astype(np.int64)
    cx = np.floor((chart_c - C0) / (C1 - C0) * NX).astype(np.int64)
    inside = (cy >= 0) & (cy < NY) & (cx >= 0) & (cx < NX)
    cell = np.where(inside, cy * NX + cx, -1)
    every = np.bincount(cell[inside], minlength=NX * NY)
    dens = np.ceil(np.log1p(every) / np.log1p(every.max()) * 255).astype(np.uint8)

    mh = np.ma.filled(v["mh"].astype(np.float64), np.nan)
    mh_ok = np.ma.filled(v["mh_ok"], False)
    age = np.ma.filled(v["age_flame"].astype(np.float64), np.nan)
    has_mh = mh_ok & np.isfinite(mh)
    has_age = np.isfinite(age) & (age > 0) & ~np.asarray(v["light_mass"], bool)
    t_mh = np.clip((mh - MH_LO) / (MH_HI - MH_LO), 0, 1)
    t_age = np.clip(np.log(np.maximum(age, 1e-9) / AGE_LO) / np.log(AGE_HI / AGE_LO), 0, 1)
    out = {"count": n, "chart": {"nx": NX, "ny": NY, "c0": C0, "c1": C1, "m0": M0, "m1": M1,
                                  "d": base64.b64encode(dens.tobytes()).decode()}}
    for key, t, has, scale in [("mh", t_mh, has_mh, {"kind": "linear", "lo": MH_LO, "hi": MH_HI}),
                               ("age", t_age, has_age, {"kind": "log", "lo": AGE_LO, "hi": AGE_HI})]:
        b = np.where(has, 1 + np.round(np.nan_to_num(t) * 254), 0).astype(np.uint8)
        b.tofile(look / f"{key}.bin")
        hist = np.bincount(np.minimum((t[has] * HIST).astype(np.int64), HIST - 1), minlength=HIST)
        k = has & inside
        num = np.bincount(cell[k], weights=t[k], minlength=NX * NY)
        cnt = np.bincount(cell[k], minlength=NX * NY)
        mean = np.where(cnt >= 3, 1 + np.round(num / np.maximum(cnt, 1) * 254), 0).astype(np.uint8)
        out[key] = {"count": int(has.sum()), "scale": scale, "hist": hist.tolist(),
                    "cells": base64.b64encode(mean.tobytes()).decode(),
                    "median": float(np.median((mh if key == "mh" else age)[has]))}
        print(f"{key}: {int(has.sum()):,} of {n:,} stars have a value; median {out[key]['median']:.3g}", flush=True)
    (look / "maps14.json").write_text(json.dumps(out))


if __name__ == "__main__":
    {"join": join, "files": files}[sys.argv[1]]()
