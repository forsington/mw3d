"""PROTOTYPE (#99, the first sitting of 1.4; throwaway). One word a star for the viewer's prototype of the layers.

Run from pipeline/:  uv run --with scipy build_layers.py                        (Bailer-Jones, 2 min)
                     uv run --with scipy build_layers.py --estimates gspphot     (Gaia's own, for the comparison sheet)

Reads the deepest depth of the thinned sample, data/sample-1.4/<estimates>/all/look (build_sample.py), and changes
nothing in it. Writes data/prototype-1.4/<estimates>/layers.bin and layers.json, and nothing else.

layers.bin: one little-endian uint32 a star, the rows of the depth's stars.bin.

  bits 0-7    how sure the distance is, on the scale of the star's own certainty byte (0.1 % to 316 %, log): for a
              measured star that byte as it is; for an estimated star half the width of its bounds over the estimate.
              The sample's own byte says how well the parallax alone would place an estimated star, which is not the
              error of the distance it is drawn at.
  bit 8       1 estimated, 0 measured (placement.bin)
  bits 9-10   the shallowest depth the star is in: 0 G under 17, 1 G under 19, 2 fainter. The three depths are nested,
              so one file of the deepest serves all three and the viewer switches between them without loading.
  bits 11-15  how far the star is from its like in the sample, in half powers of two from 0.25 pc: the distance to the
              eighth nearest star of the same layer, depth and brightness (absolute magnitude in steps of two). The
              viewer scatters the 53 stars one sample star stands for over that distance where single stars show.
  bits 16-23  the nearer bound of an estimated distance: 255 * sqrt(1 - nearer / estimate)
  bits 24-31  the farther bound: 255 * sqrt((farther / estimate - 1) / 4)
"""
import argparse
import json
import pathlib
import time

import duckdb
import numpy as np
from scipy.spatial import cKDTree

ROOT = pathlib.Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "data" / "sample-1.4"
OUT = ROOT / "data" / "prototype-1.4"
G_LIMITS = (17.0, 19.0)                       # build_sample.py's depths: G under 17, G under 19, everything
M_EDGES = (-1.0, 1.0, 3.0, 5.0, 7.0)          # absolute magnitude: stars are scattered among their like
NEIGHBOUR = 8
SPACING_FROM, SPACING_CODES = 0.25, 32        # pc; code c is 0.25 * 2^(c / 2)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--estimates", default="bailer_jones", choices=("bailer_jones", "gspphot"))
    a = ap.parse_args()
    look = SAMPLE / a.estimates / "all" / "look"
    t0 = time.time()

    stars = np.fromfile(look / "stars.bin", dtype=np.dtype([("pos", "<f4", 3), ("packed", "<u4")]))
    n = len(stars)
    est = np.fromfile(look / "placement.bin", dtype=np.uint8).astype(bool)
    bounds = np.fromfile(look / "bounds.bin", dtype="<f4").reshape(-1, 2)
    assert len(est) == n and len(bounds) == n, "placement.bin and bounds.bin must have a row a star"
    pos = stars["pos"].astype(np.float64)
    d = np.maximum(np.linalg.norm(pos, axis=1), 1e-6)
    q_own = (stars["packed"] >> 24).astype(np.uint32)
    M = (stars["packed"] & 0xFFFF).astype(np.float64) / 1000.0 - 15.0

    con = duckdb.connect()
    g = con.execute(f"SELECT phot_g_mean_mag FROM read_parquet('{look}/cards/*.parquet') ORDER BY row").fetchnumpy()["phot_g_mean_mag"]
    g = np.asarray(g, dtype=np.float64)
    assert len(g) == n and not np.isnan(g).any(), "every star of a depth has a G magnitude"
    depth = np.where(g < G_LIMITS[0], 0, np.where(g < G_LIMITS[1], 1, 2)).astype(np.uint32)
    print(f"{n:,} stars read, {time.time() - t0:.0f} s")

    # an estimated star's certainty: half the width of its bounds over the estimate
    rel = np.where(est, (bounds[:, 1] - bounds[:, 0]) / (2 * d), 1.0)
    q_est = np.clip(np.round((np.log10(np.maximum(rel, 1e-4)) + 3) / 3.5 * 255), 0, 255).astype(np.uint32)
    q = np.where(est, q_est, q_own).astype(np.uint32)
    near = np.clip(np.round(255 * np.sqrt(np.clip(1 - bounds[:, 0] / d, 0, 1))), 0, 255).astype(np.uint32)
    far = np.clip(np.round(255 * np.sqrt(np.clip((bounds[:, 1] / d - 1) / 4, 0, 1))), 0, 255).astype(np.uint32)
    near[~est] = 0
    far[~est] = 0

    # the distance to the eighth nearest star of the same layer, depth and brightness
    population = np.where(est, 1 + depth, 0)
    mbin = np.digitize(M, M_EDGES)
    spacing = np.full(n, SPACING_FROM * 2 ** ((SPACING_CODES - 1) / 2))
    for p in range(4):
        for b in range(len(M_EDGES) + 1):
            rows = np.flatnonzero((population == p) & (mbin == b))
            if len(rows) <= NEIGHBOUR:
                continue
            dist, _ = cKDTree(pos[rows]).query(pos[rows], k=NEIGHBOUR + 1, workers=-1)
            spacing[rows] = dist[:, NEIGHBOUR]
            print(f"  layer {p}, brightness step {b}: {len(rows):,} stars, median {np.median(dist[:, NEIGHBOUR]):.0f} pc, {time.time() - t0:.0f} s")
    code = np.clip(np.round(2 * np.log2(np.maximum(spacing, SPACING_FROM) / SPACING_FROM)), 0, SPACING_CODES - 1).astype(np.uint32)

    word = q | (est.astype(np.uint32) << 8) | (depth << 9) | (code << 11) | (near << 16) | (far << 24)
    out = OUT / a.estimates
    out.mkdir(parents=True, exist_ok=True)
    word.astype("<u4").tofile(out / "layers.bin")

    sample = json.loads((look / "sample.json").read_text())
    counts = {"measured": int((~est).sum()),
              "estimated": [int((est & (depth == k)).sum()) for k in range(3)],
              "measuredByDepth": [int((~est & (depth == k)).sum()) for k in range(3)]}
    # how sure, in steps: the share of each layer and depth within 10, 20, 30, 50 percent
    within = {f"{int(lim * 100)}%": [float(((rel <= lim) & est & (depth == k)).sum() / max(1, (est & (depth == k)).sum())) for k in range(3)]
              for lim in (0.1, 0.2, 0.3, 0.5)}
    (out / "layers.json").write_text(json.dumps({
        "count": n, "standsFor": sample["standsFor"], "estimates": sample["estimates"], "estimatesFrom": sample["estimatesFrom"],
        "gLimits": G_LIMITS, **counts, "estimatedWithin": within,
        "spacing": {"from": SPACING_FROM, "neighbour": NEIGHBOUR, "absMagEdges": M_EDGES},
    }, indent=2) + "\n")
    print(json.dumps(counts), json.dumps(within))
    print(f"{out / 'layers.bin'}: {n * 4 / 1e6:.0f} MB, {time.time() - t0:.0f} s")


if __name__ == "__main__":
    main()
