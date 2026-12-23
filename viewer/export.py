"""PROTOTYPE (ticket #9, throwaway). Pack data/stars/stars.parquet into the viewer's flat file.

16 bytes a star, brightest first, row number = key:
  float32 x, y, z   Sun-centred galactic parsecs
  uint32  packed    bits 0-15  absolute V magnitude: round((M + 15) * 1000)
                    bits 16-23 colour: index into a 256-entry table over BP-RP -0.6..5.0
                    bits 24-31 certainty: allowed_relative_error, log scale,
                               q = round((log10(rel) + 3) / 3.5 * 255)  (0.001 .. ~3.2)
                               A star without a measured placement gets at least Q_MEASURED + 1,
                               so the slider's 10 percent position (q <= Q_MEASURED) shows exactly
                               the measured placements, and the stars under 10 percent without one
                               appear just past it.

Run from pipeline/:  uv run ../viewer/export.py
Writes stars.bin and meta.json (colour table, named stars for markers) to data/look, or to the
folder in ATLAS_LOOK (e.g. ATLAS_LOOK=../data/look-next). ATLAS_DATA names another data folder to
read stars/stars.parquet from, as it does for cards.py (a depth of data/sample-1.4, ticket #99); the
look folder is then <data>/look. One row per row of data/stars/stars.parquet, in file order; the naked-eye stars are in that file since ticket #15. The Sun is not in the file:
the viewer appends it at row N.
"""
import json
import os
import pathlib
import sys

import duckdb
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
import recipe  # noqa: E402


NAMED_HIP = {
    "Sirius": 32349, "Canopus": 30438, "Arcturus": 69673, "Vega": 91262, "Capella": 24608,
    "Rigel": 24436, "Procyon": 37279, "Betelgeuse": 27989, "Altair": 97649, "Aldebaran": 21421,
    "Antares": 80763, "Spica": 65474, "Deneb": 102098, "Polaris": 11767,
    "Bellatrix": 25336, "Saiph": 27366, "Alnitak": 26727, "Alnilam": 26311, "Mintaka": 25930,
    "Meissa": 26207,
    "Dubhe": 54061, "Merak": 53910, "Phecda": 58001, "Megrez": 59774, "Alioth": 62956,
    "Mizar": 65378, "Alkaid": 67301,
}
LINES = {
    "Orion": [["Betelgeuse", "Bellatrix"], ["Betelgeuse", "Alnitak"], ["Bellatrix", "Mintaka"],
              ["Alnitak", "Alnilam"], ["Alnilam", "Mintaka"], ["Alnitak", "Saiph"],
              ["Mintaka", "Rigel"], ["Betelgeuse", "Meissa"], ["Bellatrix", "Meissa"]],
    "Big Dipper": [["Dubhe", "Merak"], ["Merak", "Phecda"], ["Phecda", "Megrez"], ["Megrez", "Dubhe"],
                   ["Megrez", "Alioth"], ["Alioth", "Mizar"], ["Mizar", "Alkaid"]],
}

# the viewer's 10 percent position draws q <= qFromRel(0.1): measured placements only
Q_MEASURED = int(round((np.log10(0.1) + 3.0) / 3.5 * 255))
STAR = np.dtype([("x", "<f4"), ("y", "<f4"), ("z", "<f4"), ("p", "<u4")])


def pack(x, y, z, abs_mag_v, colour_index, rel, measured):
    """The 16-byte records of these stars (the layout above). pipeline/build_layers.py makes the stars new in 1.4
    with it, so they mean what today's do."""
    absmag = np.nan_to_num(np.asarray(abs_mag_v).astype(np.float64), nan=5.0)
    m16 = np.clip(np.round((absmag + 15.0) * 1000.0), 0, 65535).astype(np.uint32)
    ci = np.nan_to_num(np.asarray(colour_index).astype(np.float64), nan=0.8)
    c8 = np.clip(np.round((np.clip(ci, -0.6, 5.0) + 0.6) / 5.6 * 255), 0, 255).astype(np.uint32)
    rel = np.clip(np.asarray(rel).astype(np.float64), 1e-3, 3.1)
    q8 = np.clip(np.round((np.log10(rel) + 3.0) / 3.5 * 255), 0, 255).astype(np.uint32)
    measured = np.asarray(measured, bool)
    assert (q8[measured] <= Q_MEASURED).all(), "a measured placement above the 10 percent position"
    q8 = np.where(measured, q8, np.maximum(q8, Q_MEASURED + 1)).astype(np.uint32)
    rec = np.empty(len(m16), dtype=STAR)
    rec["x"], rec["y"], rec["z"] = x, y, z
    rec["p"] = m16 | (c8 << 16) | (q8 << 24)
    return rec


def main():
    DATA = pathlib.Path(os.environ.get("ATLAS_DATA") or ROOT / "data").resolve()
    OUT = pathlib.Path(os.environ.get("ATLAS_LOOK") or DATA / "look").resolve()
    OUT.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect()
    con.execute("SET memory_limit='8GB'")
    src = str(DATA / "stars" / "stars.parquet")
    # file order: brightest first, and the same row numbers as the cards (cards.py)
    t = con.sql(f"""
        select x, y, z, abs_mag_v, colour_index, allowed_relative_error as rel, measured_placement as measured, hip
        from '{src}'
    """).fetchnumpy()
    n = len(t["x"])
    print(f"{n:,} stars")

    measured = t["measured"].astype(bool)
    rec = pack(t["x"], t["y"], t["z"], t["abs_mag_v"], t["colour_index"], t["rel"], measured)
    rec.tofile(OUT / "stars.bin")

    cmf = np.loadtxt(ROOT / "pipeline" / "CIE_xyz_1931_2deg.csv", delimiter=",")
    grid = -0.6 + np.arange(256) / 255 * 5.6
    table = recipe.blackbody_rgb(recipe.temperature(grid), cmf)
    # the Sun's own colour (BP-RP 0.82), so a variant can use it as the white point
    sun = recipe.blackbody_rgb(recipe.temperature([0.82]), cmf)[0]

    hip = t["hip"]
    named = {}
    for name, h in NAMED_HIP.items():
        idx = np.nonzero(hip == h)[0]
        if len(idx):
            i = int(idx[0])
            named[name] = {"row": i, "pos": [float(t["x"][i]), float(t["y"][i]), float(t["z"][i])]}
        else:
            print("not drawn:", name)

    rel_all = t["rel"]
    meta = {
        "count": n,
        "colours": np.round(table, 5).tolist(),
        "sunColour": np.round(sun, 5).tolist(),
        "named": named,
        "lines": LINES,
        "certaintyCounts": {f"{p}%": int((rel_all <= p / 100).sum()) for p in (1, 2, 5, 10)},
        "measured": int(measured.sum()),
        "qMeasured": Q_MEASURED,
    }
    (OUT / "meta.json").write_text(json.dumps(meta))
    print(meta["certaintyCounts"], "named:", len(named))


if __name__ == "__main__":
    main()
