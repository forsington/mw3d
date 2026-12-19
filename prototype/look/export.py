"""PROTOTYPE (ticket #9, throwaway). Pack data/stars/stars.parquet into the viewer's flat file.

16 bytes a star, brightest first, row number = key:
  float32 x, y, z   Sun-centred galactic parsecs
  uint32  packed    bits 0-15  absolute V magnitude: round((M + 15) * 1000)
                    bits 16-23 colour: index into a 256-entry table over BP-RP -0.6..5.0
                    bits 24-31 certainty: allowed parallax error / parallax, log scale,
                               q = round((log10(rel) + 3) / 3.5 * 255)  (0.001 .. ~3.2)

Run from pipeline/:  uv run ../prototype/look/export.py
Writes data/look/stars.bin and data/look/meta.json (colour table, named stars for markers).
Also appends the naked-eye stars kept aside (a preview of ticket #15) so Orion is whole.
"""
import json
import pathlib
import sys

import duckdb
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "pipeline"))
import recipe  # noqa: E402

OUT = ROOT / "data" / "look"
OUT.mkdir(parents=True, exist_ok=True)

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

con = duckdb.connect()
con.execute("SET memory_limit='8GB'")
src = str(ROOT / "data" / "stars" / "stars.parquet")
t = con.sql(f"""
    select x, y, z, abs_mag_v, colour_index, parallax_allowed_error / parallax_used as rel, hip
    from '{src}'
    union all
    -- preview of ticket #15: the naked-eye stars kept aside, at their certainty (Orion needs them)
    select x, y, z, abs_mag_v, colour_index, allowed_relative_error, hip
    from '{str(ROOT / "data" / "stars" / "naked_eye_unmeasured.parquet")}'
    where x is not null and parallax_used > 0
""").fetchnumpy()
n = len(t["x"])
print(f"{n:,} stars")

absmag = np.nan_to_num(t["abs_mag_v"].astype(np.float64), nan=5.0)
m16 = np.clip(np.round((absmag + 15.0) * 1000.0), 0, 65535).astype(np.uint32)
ci = np.nan_to_num(t["colour_index"].astype(np.float64), nan=0.8)
c8 = np.clip(np.round((np.clip(ci, -0.6, 5.0) + 0.6) / 5.6 * 255), 0, 255).astype(np.uint32)
rel = np.clip(t["rel"].astype(np.float64), 1e-3, 3.1)
q8 = np.clip(np.round((np.log10(rel) + 3.0) / 3.5 * 255), 0, 255).astype(np.uint32)

rec = np.empty(n, dtype=[("x", "<f4"), ("y", "<f4"), ("z", "<f4"), ("p", "<u4")])
rec["x"], rec["y"], rec["z"] = t["x"], t["y"], t["z"]
rec["p"] = m16 | (c8 << 16) | (q8 << 24)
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
}
(OUT / "meta.json").write_text(json.dumps(meta))
print(meta["certaintyCounts"], "named:", len(named))
