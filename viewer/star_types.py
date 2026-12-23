"""The Star type map (#67): one byte per star, and the colour-brightness chart.

Run from pipeline/:  uv run ../viewer/star_types.py      (after export.py; part of `make files`)
Reads data/stars/stars.parquet and stars.bin, writes to data/look, or to the folder in ATLAS_LOOK:

star-types.bin    one byte per star, in stars.bin row order (16.7 MB)
    bits 0-1   type: 0 main sequence, 1 subgiant, 2 giant, 3 white dwarf
    bits 2-7   dust k: reddening E = REDDEST (k / 63)^2 in BP-RP; the star is dimmed by DIM_PER_RED x E in V
star-types.json   the number of stars, how many of each type, the two dust numbers, and the chart: stars per cell of
                  dust-corrected colour and brightness, on a log scale, and each cell's type, one byte per cell in base64

The viewer takes the dust off the colour and brightness it already holds for each star, so the types and a box drawn on
the chart use one set of values, computed here from the same rounded numbers the viewer has. The chart is drawn from the
unrounded ones, which differ by a few hundredths of a magnitude: rounding shows as stripes.
Only the map is corrected for dust. The atlas draws every star as it is seen.

Dust: Gaia's own estimate for each star (GSP-Phot, ag and ebpminrp). GSP-Phot sometimes explains a cool star as a hot one
behind thick dust. Taking that dust off puts the star well below the main sequence, where hardly any stars are. When the
correction, and only the correction, puts a star there, it is not used. The 0.9 % without an estimate are also left as seen.

Types, from absolute V magnitude M and colour C = BP-RP:
  main-sequence line   Pecaut & Mamajek (2013, ApJS 208, 9), the table "A Modern Mean Dwarf Stellar Color and Effective
                       Temperature Sequence", version on E. Mamajek's page, B9V to M8V: columns Bp-Rp and Mv
  white dwarf          M > 10 + 2.6 C, the cut of Gaia Collaboration, Babusiaux et al. (2018, A&A 616, A10, section 5)
                       in M_G, used in V since the two are within 0.2 mag for these colours; and C < 1.2, since the
                       few stars past that are faint red dwarfs with poor BP photometry
  giant                C > 0 and at least 2.5 mag above the line. At the colours of the giant branch that is M = 3.4, its
                       foot on the chart
  subgiant             C > 0.5 and 1.2 to 2.5 mag above the line. Two equal stars seen as one are only 0.75 mag above it
  main sequence        the rest. Stars fainter than M = 4.5 above the line stay here: no star that faint has had time to
                       leave the main sequence, so they are young stars or pairs. So do stars bluer than C = 0, where
                       colour hardly changes and does not tell a hot main-sequence star from a hot giant
The first two limits are published; the giant and subgiant ones are ours, set on this chart.
"""
import base64
import json
import os
import pathlib

import duckdb
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[1]
DATA = pathlib.Path(os.environ.get("ATLAS_DATA") or ROOT / "data").resolve()   # another data folder, as for cards.py
OUT = pathlib.Path(os.environ.get("ATLAS_LOOK") or DATA / "look").resolve()

REDDEST = 4.6         # the most reddening the byte holds, in BP-RP
DIM_PER_RED = 2.32    # magnitudes of V per magnitude of reddening: the median of (ag / 0.86) / ebpminrp here
NAMES = ["main", "subgiant", "giant", "white"]
# colour and absolute V of the main sequence (Pecaut & Mamajek 2013, see above)
LINE = np.array([
    (-0.120, 0.50), (-0.037, 0.99), (0.068, 1.35), (0.166, 1.94), (0.263, 2.23), (0.377, 2.57), (0.490, 2.97),
    (0.587, 3.37), (0.670, 3.80), (0.719, 4.25), (0.784, 4.48), (0.823, 4.80), (0.850, 4.98), (0.900, 5.30),
    (0.983, 5.78), (1.100, 6.07), (1.210, 6.50), (1.340, 6.98), (1.530, 7.64), (1.700, 8.16), (1.840, 8.80),
    (2.090, 9.64), (2.230, 10.21), (2.500, 11.15), (2.780, 12.10), (2.940, 12.61), (3.160, 13.58), (3.350, 14.15),
    (3.710, 15.30), (4.160, 16.32), (4.500, 17.10), (4.860, 18.60)])
# the chart: colour across, absolute V down
NX, NY, C0, C1, M0, M1 = 184, 150, -0.8, 4.4, -8.0, 17.0


def line(c):
    return np.interp(c, LINE[:, 0], LINE[:, 1])


def star_type(m, c):
    above = line(c) - m
    t = np.zeros(len(m), np.uint8)
    t[(c > 0.5) & (above >= 1.2) & (m < 4.5)] = 1
    t[(c > 0.0) & (above >= 2.5) & (m < 4.5)] = 2
    t[(m > 10 + 2.6 * c) & (c < 1.2)] = 3
    return t


def type_bytes(packed, ag, red, seen_m, seen_c):
    """The star-types.bin byte of each star, from its record's packed word (export.py), Gaia's dust estimate (ag and
    ebpminrp, 0 where there is none) and its unrounded absolute V and colour. Returns the bytes, the types, which stars'
    dust was not used, and the dust-corrected brightness and colour the chart is drawn from. pipeline/build_layers.py
    types the stars new in 1.4 with it."""
    packed = np.asarray(packed, np.uint32)
    m = (packed & 0xFFFF) / 1000.0 - 15.0
    c = ((packed >> 16) & 0xFF) / 255.0 * 5.6 - 0.6
    dim = np.maximum(np.asarray(ag, np.float64), 0) / 0.86
    red = np.maximum(np.asarray(red, np.float64), 0)
    seen_m, seen_c = np.asarray(seen_m, np.float64), np.asarray(seen_c, np.float64)

    wrong = (m - dim > line(c - red) + 1.0) & (m <= line(c) + 1.0)
    k = np.round(np.sqrt(np.clip(red / REDDEST, 0, 1)) * 63).astype(np.uint8)
    k[wrong] = 0
    dim[wrong] = red[wrong] = 0
    chart_m, chart_c = seen_m - dim, seen_c - red
    red = REDDEST * (k / 63.0) ** 2
    m0, c0 = m - DIM_PER_RED * red, c - red
    ty = star_type(m0, c0)
    return (ty | (k << 2)).astype(np.uint8), ty, wrong, chart_m, chart_c


def main():
    con = duckdb.connect()
    con.execute("SET memory_limit='8GB'")
    src = str(DATA / "stars" / "stars.parquet")
    t = con.sql(f"""select coalesce(ag, 0) as ag, coalesce(ebpminrp, 0) as red, abs_mag_v as m, colour_index as c
                    from '{src}'""").fetchnumpy()
    # colour and brightness exactly as the viewer unpacks them (export.py)
    packed = np.fromfile(OUT / "stars.bin", "<u4").reshape(-1, 4)[:, 3]
    n = len(packed)
    if n != len(t["ag"]):
        raise SystemExit(f"stars.bin has {n:,} stars, stars.parquet {len(t['ag']):,}: run export.py first")
    out, ty, wrong, chart_m, chart_c = type_bytes(packed, t["ag"], t["red"], t["m"], t["c"])
    out.tofile(OUT / "star-types.bin")

    h = np.histogram2d(chart_m, chart_c, bins=[NY, NX], range=[[M0, M1], [C0, C1]])[0]
    d = np.ceil(np.log1p(h) / np.log1p(h.max()) * 255).astype(np.uint8)
    y, x = np.mgrid[0:NY, 0:NX] + 0.5
    cells = star_type((M0 + y / NY * (M1 - M0)).ravel(), (C0 + x / NX * (C1 - C0)).ravel())
    counts = {name: int(v) for name, v in zip(NAMES, np.bincount(ty, minlength=4))}
    (OUT / "star-types.json").write_text(json.dumps({
        "count": n, "types": counts, "reddest": REDDEST, "dimPerRed": DIM_PER_RED,
        "chart": {"nx": NX, "ny": NY, "c0": C0, "c1": C1, "m0": M0, "m1": M1,
                  "d": base64.b64encode(d.tobytes()).decode(), "t": base64.b64encode(cells.tobytes()).decode()},
    }))
    print(f"{n:,} stars, {counts}; dust not used for {int(wrong.sum()):,}; off the chart {n - int(h.sum()):,}")


if __name__ == "__main__":
    main()
