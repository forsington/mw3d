"""PROTOTYPE (#66, throwaway, branch prototype/maps). Per-star map files for the maps prototype.

One byte a star, in stars.bin row order (data/stars/stars.parquet file order), padded to a multiple of 4:
  type      0 main sequence, 1 subgiant, 2 giant, 3 white dwarf            (absolute V and BP-RP, corrected for dust with Gaia's ag and ebpminrp)
  distance  0..254 log scale 10 pc .. 10 kpc
  speed     0..254 log scale 1 .. 500 km/s relative to the Sun: 3D where the radial velocity error < 5 km/s,
            across the sky otherwise
  variable  0 variable, 1 possibly variable, 2 not variable, 255 not checked
  binary    0 orbit solved (Gaia non-single-star solution), 1 poor single-star fit (RUWE >= 1.4), 2 neither
255 = no value. Also maps.json: counts per value and the colour-brightness density for the chart.

Run from pipeline/:  uv run ../viewer/maps_prototype.py   (writes data/look/maps/)
"""
import json
import pathlib

import duckdb
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "look" / "maps"
OUT.mkdir(parents=True, exist_ok=True)
src = str(ROOT / "data" / "stars" / "stars.parquet")

con = duckdb.connect()
con.execute("SET memory_limit='8GB'")
t = con.sql(f"""
    select abs_mag_v, colour_index, distance_pc, pmra, pmdec, hip_pm_ra, hip_pm_de,
           radial_velocity, radial_velocity_error, phot_variable_flag, astrometry_origin, ruwe, ag, ebpminrp
    from '{src}'
""").fetchnumpy()
n = len(t["abs_mag_v"])
print(f"{n:,} stars")
pad = (-n) % 4


def write(name, v):
    v = np.concatenate([v.astype(np.uint8), np.full(pad, 255, np.uint8)])
    (OUT / f"{name}.bin").write_bytes(v.tobytes())


def num(a, fill=np.nan):
    a = np.asarray(a)
    if np.ma.isMaskedArray(a):
        a = a.filled(fill)
    return a.astype(np.float64)


M = np.nan_to_num(num(t["abs_mag_v"]), nan=5.0)
c = np.nan_to_num(num(t["colour_index"]), nan=0.8)
d = num(t["distance_pc"])
counts = {}

# star type, on colour and brightness corrected for dust with Gaia's own estimates (ag, ebpminrp; A_V ~ ag / 0.86).
# Only for sorting into types: the atlas itself still draws each star as seen through the dust.
ag = np.nan_to_num(num(t["ag"]), nan=0.0); eb = np.nan_to_num(num(t["ebpminrp"]), nan=0.0)
M0 = M - ag / 0.86
c0 = c - eb
# a rough main-sequence ridge M_ms(c) = 0.6 + 5.0 c, and offsets from it
ms = 0.6 + 5.0 * c0
Mobs, cobs = M, c   # the chart and its selection use the colour and brightness as the atlas draws them
M, c = M0, c0
ty = np.zeros(n, np.uint8)
ty[(M < ms - 1.2) & (c > 0.45)] = 1
ty[(M < ms - 2.6)] = 2
ty[(M > ms + 4.0) & (c < 1.2)] = 3
write("type", ty)
counts["type"] = np.bincount(ty, minlength=4).tolist()

dv = np.full(n, 255, np.uint8)
ok = np.isfinite(d) & (d > 0)
dv[ok] = np.clip(np.round((np.log10(np.clip(d[ok], 10, 10000)) - 1) / 3 * 254), 0, 254)
write("distance", dv)
counts["distance"] = np.histogram(d[ok], bins=[0, 100, 300, 1000, 3000, 1e9])[0].tolist()

pmra = num(t["pmra"]); pmde = num(t["pmdec"])
hra = num(t["hip_pm_ra"]); hde = num(t["hip_pm_de"])
pmra = np.where(np.isfinite(pmra), pmra, hra); pmde = np.where(np.isfinite(pmde), pmde, hde)
vt = 4.74047 * np.hypot(pmra, pmde) / 1000.0 * d
rv = num(t["radial_velocity"]); rve = num(t["radial_velocity_error"])
has_rv = np.isfinite(rv) & np.isfinite(rve) & (rve < 5)
v = np.where(has_rv, np.hypot(vt, np.where(has_rv, rv, 0)), vt)
sv = np.full(n, 255, np.uint8)
ok = np.isfinite(v)
sv[ok] = np.clip(np.round(np.log10(np.clip(v[ok], 1, 500)) / np.log10(500) * 254), 0, 254)
write("speed", sv)
counts["speed"] = {"3d": int(has_rv.sum()), "sky_only": int((ok & ~has_rv).sum()), "none": int((~ok).sum()),
                   "hist": np.histogram(v[ok], bins=[0, 20, 50, 100, 200, 1e9])[0].tolist()}

flag = np.asarray(t["phot_variable_flag"], dtype=object)
va = np.full(n, 255, np.uint8)
va[flag == "VARIABLE"] = 0
va[flag == "POSSIBLE"] = 1
va[flag == "NON_VARIABLE"] = 2
write("variable", va)
counts["variable"] = {k: int((va == i).sum()) for i, k in [(0, "variable"), (1, "possible"), (2, "not"), (255, "unknown")]}

origin = np.asarray(t["astrometry_origin"], dtype=object)
ruwe = num(t["ruwe"])
nss = np.array([isinstance(o, str) and o.startswith("nss") for o in origin])
bi = np.full(n, 2, np.uint8)
bi[np.isfinite(ruwe) & (ruwe >= 1.4)] = 1
bi[nss] = 0
write("binary", bi)
counts["binary"] = np.bincount(bi, minlength=3).tolist()

# the colour-brightness chart, as seen through the dust (the shader selects on the same values): log density over BP-RP -0.6..4.0 and absolute V -8..17
H, xe, ye = np.histogram2d(cobs, Mobs, bins=[184, 150], range=[[-0.6, 4.0], [-8.0, 17.0]])
dens = np.round(np.log1p(H) / np.log1p(H.max()) * 255).astype(int)
json.dump({"n": n, "counts": counts, "hr": {"nx": 184, "ny": 150, "c0": -0.6, "c1": 4.0, "m0": -8.0, "m1": 17.0,
           "d": dens.T.flatten().tolist()}}, open(OUT / "maps.json", "w"))
print(json.dumps(counts, indent=1))
