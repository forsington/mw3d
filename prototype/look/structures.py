"""PROTOTYPE (ticket #19, throwaway). Pack the structure markers into data/look/structures.json for the viewer.

Starts from the draft build of ticket #18 (data/structures/markers_draft.json, made by
data/structures_work/build_markers.py) and adds what the viewer needs:
  - constellation stars as atlas rows: Hipparcos number -> row in data/look/stars.bin, its position and
    its certainty byte q, so the viewer knows which line ends the slider draws
  - display names for the open and globular clusters (Pleiades, M44, NGC 6811 ...)
  - BANYAN covariances turned into ellipsoid axes (one sigma)
  - the Local Bubble resampled to a 10 degree longitude-latitude grid

Run from pipeline/:  uv run ../prototype/look/structures.py
Rerun after export.py: constellation stars are stored by row of stars.bin.
"""
import json
import pathlib
import re

import duckdb
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[2]
D = ROOT / "data" / "structures"
OUT = ROOT / "data" / "structures" / "look_structures.json"  # served as /structures.json by vite.config.ts; outside data/look so a re-export keeps it

draft = json.loads((D / "markers_draft.json").read_text())

# ---------- constellations: lines by Hipparcos number -> atlas rows ----------
cs = json.loads((D / "const" / "modern_iau.json").read_text())["constellations"]
hips = sorted({h for c in cs for line in c["lines"] for h in line})
con = duckdb.connect()
con.execute("SET memory_limit='8GB'")
rows = dict(con.sql(f"select hip, min(row) from '{ROOT}/data/look/cards/*.parquet' where hip in ({','.join(map(str, hips))}) group by hip").fetchall())
stars = np.memmap(ROOT / "data" / "look" / "stars.bin", dtype=[("x", "<f4"), ("y", "<f4"), ("z", "<f4"), ("p", "<u4")], mode="r")
cstars = {}
for h in hips:
    r = rows.get(h)
    if r is None:
        continue
    s = stars[r]
    cstars[str(h)] = [int(r), round(float(s["x"]), 3), round(float(s["y"]), 3), round(float(s["z"]), 3), int(s["p"]) >> 24]
print(f"constellation stars {len(hips)}, in the atlas {len(cstars)}, missing {[h for h in hips if str(h) not in cstars]}")
constellations = [{"abbr": c["id"].split()[-1], "name": c["common_name"]["native"], "byname": c["common_name"].get("byname", ""),
                   "lines": c["lines"]} for c in cs]

# ---------- open clusters: a display name from Hunt & Reffert's AllNames ----------
def read_tsv(path):
    lines = [l.rstrip("\n") for l in open(path) if not l.startswith("#") and l.strip()]
    head = [h.strip() for h in lines[0].split("\t")]
    return [dict(zip(head, [v.strip() for v in l.split("\t")])) for l in lines[3:]]

COMMON = ["Pleiades", "Hyades", "Praesepe"]
ALIAS = {"Melotte_20": "Alpha Persei cluster", "Melotte_111": "Coma Star Cluster", "IC_2391": "Omicron Velorum cluster",
         "IC_2602": "Southern Pleiades", "NGC_869": "h Persei", "NGC_884": "Chi Persei", "NGC_3532": "Wishing Well cluster"}
def nice(all_names: str, fallback: str) -> tuple[str, str]:
    names = all_names.split(",")
    common = next((c for c in COMMON if c in names), None) or next((v for k, v in ALIAS.items() if k in names), None)
    m = next((re.sub(r"^M_?", "M", n) for n in names if re.fullmatch(r"M_?\d+", n)), None)
    ngc = next((n.replace("_", " ") for n in names if re.fullmatch(r"(NGC|IC)_\d+", n)), None)
    mel = next((n.replace("_", " ") for n in names if re.fullmatch(r"Melotte_\d+", n)), None)
    label = common or m or ngc or mel or fallback.replace("_", " ")
    also = [x for x in [common, m, ngc, mel] if x and x != label]
    return label, ", ".join(also)

hr = {r["Name"]: r for r in read_tsv(D / "hr24_clusters.tsv")}
open_clusters = []
for name, x, y, z, r50, rt in draft["open_clusters"]:
    r = hr[name]
    label, also = nice(r["AllNames"], name)
    n = int(r["N"]) if r["N"] else 0
    age = round(10 ** float(r["logAge50"]) / 1e6) if r["logAge50"] else None
    open_clusters.append([label, also, x, y, z, r50, rt, n, age])

# ---------- globular clusters: "NGC 5272 M 3" -> "M3", "NGC 5139 ω Cen" -> "Omega Centauri" ----------
SPECIAL = {"47 Tuc": "47 Tucanae", "ω Cen": "Omega Centauri"}
globular_clusters = []
for name, x, y, z, rh, rt in draft["globular_clusters"]:
    m = re.match(r"^((?:NGC|IC) \d+)\s*(.*)$", name)
    if m and m.group(2):
        extra = m.group(2).strip()
        label = SPECIAL.get(extra, extra.replace("M ", "M"))
        also = m.group(1)
    else:
        label, also = name, ""
    globular_clusters.append([label, also, x, y, z, rh, rt])

# ---------- young associations: covariance -> axes ----------
BANYAN = {
    "118TAU": "118 Tauri association", "ABDMG": "AB Doradus moving group", "BPMG": "Beta Pictoris moving group",
    "CAR": "Carina association", "CARN": "Carina-Near moving group", "CBER": "Coma Berenices", "COL": "Columba association",
    "CRA": "Corona Australis association", "EPSC": "Epsilon Chamaeleontis association", "ETAC": "Eta Chamaeleontis cluster",
    "HYA": "Hyades", "IC2391": "IC 2391", "IC2602": "IC 2602", "LCC": "Lower Centaurus-Crux", "OCT": "Octans association",
    "PL8": "Platais 8", "PLE": "Pleiades", "ROPH": "Rho Ophiuchi", "TAU": "Taurus", "THA": "Tucana-Horologium association",
    "THOR": "32 Orionis group", "TWA": "TW Hydrae association", "UCL": "Upper Centaurus-Lupus", "UCRA": "Upper Corona Australis",
    "UMA": "Ursa Major moving group", "USCO": "Upper Scorpius", "XFOR": "Chi1 Fornacis cluster", "VCA": "Volans-Carina group",
    "ARG": "Argus association",
}
young_associations = []
for a in draft["young_associations"]:
    code, x, y, z = a[:4]
    c00, c01, c02, c11, c12, c22 = a[4:]
    cov = np.array([[c00, c01, c02], [c01, c11, c12], [c02, c12, c22]])
    w, v = np.linalg.eigh(cov)
    axes = [[round(float(c), 2) for c in v[:, i] * np.sqrt(max(w[i], 0))] for i in range(3)]
    young_associations.append([BANYAN.get(code, code), code, x, y, z, axes])

# ---------- Local Bubble: HEALPix nside 16 RING -> 10 degree grid ----------
def pix2vec_ring(n, p):
    p = np.asarray(p); npix, ncap = 12 * n * n, 2 * n * (n - 1)
    z = np.empty(p.shape); phi = np.empty(p.shape)
    a = p < ncap; i = np.floor(0.5 * (1 + np.sqrt(1 + 2 * p[a]))); j = p[a] + 1 - 2 * i * (i - 1)
    z[a] = 1 - i * i / (3 * n * n); phi[a] = (j - 0.5) * np.pi / (2 * i)
    b = (p >= ncap) & (p < npix - ncap); q = p[b] - ncap; i = q // (4 * n) + n; j = q % (4 * n) + 1
    f = 0.5 * (1 + ((i + n) % 2)); z[b] = (2 * n - i) * 2 / (3 * n); phi[b] = (j - f) * np.pi / (2 * n)
    c = p >= npix - ncap; q = npix - p[c]; i = np.floor(0.5 * (1 + np.sqrt(2 * q - 1))); j = 4 * i + 1 - (q - 2 * i * (i - 1))
    z[c] = -1 + i * i / (3 * n * n); phi[c] = (j - 0.5) * np.pi / (2 * i)
    s = np.sqrt(1 - z * z); return np.stack([s * np.cos(phi), s * np.sin(phi), z], -1)

lb = np.array(draft["local_bubble"]["r_pc"], dtype=float)
v16 = pix2vec_ring(16, np.arange(lb.size))
lons = np.arange(0, 360, 10); lats = np.arange(-90, 91, 10)
grid = []
for b in lats:
    row = []
    for l in lons:
        u = np.array([np.cos(np.radians(b)) * np.cos(np.radians(l)), np.cos(np.radians(b)) * np.sin(np.radians(l)), np.sin(np.radians(b))])
        # mean of the nearest few pixels, a little smoother than nearest
        k = np.argsort(-(v16 @ u))[:4]
        row.append(int(round(lb[k].mean())))
    grid.append(row)

clouds = [[n.replace("_", " "), x, y, z] for n, x, y, z in draft["clouds"]]

out = {
    "frame": "Sun-centred galactic, pc",
    "star_count": int(len(stars)),
    "constellations": constellations,
    "constellation_stars": cstars,
    "globular_clusters": globular_clusters,
    "open_clusters": open_clusters,
    "young_associations": young_associations,
    "clouds": clouds,
    "radcliffe_wave": draft["radcliffe_wave"],
    "local_bubble": {"lon_step": 10, "lat_from": -90, "lat_step": 10, "r_pc": grid},
    "spiral_arms": draft["spiral_arms"],
    "bar": draft["bar"],
}
OUT.write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False))
print(f"wrote {OUT} {OUT.stat().st_size:,} bytes; open {len(open_clusters)}, globular {len(globular_clusters)}, "
      f"associations {len(young_associations)}, clouds {len(clouds)}")
print("sample open:", [o[0] for o in open_clusters if o[0] in COMMON or o[0].startswith("M")][:20])
