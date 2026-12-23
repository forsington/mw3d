"""Star clusters and galaxies whose stars the 1.4 build draws at the object's own distance (#99, far stars).

    uv run clusters.py make          # pipeline/clusters.csv and viewer/clusters.json, from the catalogues below

WHY. A star's own parallax, or Bailer-Jones' estimate, places a cluster's or a dwarf galaxy's stars along the line of
sight: each by its own error, so the object is smeared into a streak that points at the Sun. Bailer-Jones' prior is a
model of the Milky Way with no clusters, no dwarf galaxies and no Magellanic Clouds in it, so their faint stars, whose
parallax says little, are put where the model's halo has stars: the LMC's at 5 to 16 kpc instead of 50 (#99's
far-star survey: 1.1 million of tree e's stars in the Clouds' directions, 0.3 million in Sagittarius', 0.2 million in
globular clusters'). The object's distance is known far better than any one star's, so a star that belongs to it is
drawn there.

THE OBJECTS (clusters.csv, one a row; made by `make` and kept in the repository, so the build reads no network):
  globular   Baumgardt's table (data/structures/baumgardt_param.csv: distance, half-light and tidal radius) with
             Vasiliev & Baumgardt 2021's mean proper motions (data/structures/vb21_pm.tsv), matched by position
  open       Hunt & Reffert 2024 (J/A+A/686/A42, data/structures/hr24_pm.tsv): type o, at least 100 members, farther
             than 500 pc. Nearer clusters are wider than the error of their stars' own parallaxes, so their stars stay
             where their parallax puts them
  galaxy     the Magellanic Clouds, Sagittarius and the Milky Way's dwarf galaxies that Gaia sees stars of (GALAXIES
             below: McConnachie 2012's positions, distances and half-light radii; proper motions from Gaia EDR3
             studies, Battaglia et al. 2022 and McConnachie & Venn 2020)
  columns    name, kind, ra, dec, dist_pc, dist_rel (the distance's own relative error), cone_deg (how far from the
             centre a member may be), depth_pc (the object's depth along the line of sight, as a standard deviation),
             pmra, pmdec (mas/yr), pm_int (mas/yr: the spread of its members' proper motions, and what the mean is
             uncertain by), cloud (1 LMC, 2 SMC: Gaia's own list of the Clouds' members counts too)

WHO IS A MEMBER. A Gaia star within an object's cone, whose stated proper motion is good enough to tell (each
component's error under PM_ERR_MAX), and whose proper motion and corrected parallax both agree with the object's: the
proper motion within a chi-square of PM_CHI2 (two components, each with its error and pm_int added in quadrature,
99.7 percent), the parallax within 3 times its allowed error (recipe.allowed_error) and the object's own (its distance
error and depth over its distance). An open cluster also asks the star's own parallax to say it is there: an allowed
error under OPEN_PLX_REL of the cluster's parallax, else a faint field star at any distance agrees with it. A star on
Gaia's list of the Clouds' members (probability 0.5 or more, as before) is a member of its Cloud whatever its
astrometry. A star in two objects' cones belongs to the one whose centre is nearer, in cone radii.

WHICH OBJECTS ARE DRAWN. Field stars pass these tests too, in the bulge's direction and the plane's by the thousand.
The build counts, for each object, the stars that pass in its cone and those that pass in its field: a ring of 1.5 to
2.5 cone radii around a small object, scaled to the cone's area, or a control cone of the same size for one of
BIG_CONE_DEG or more (control_centre). Where more than a fifth of an object's passers are expected to be field
(PURITY_MIN), none of them is moved: they keep the distance their own parallax and the prior give them. Gaia's list of
the Clouds' members is moved whatever the purity. The G 17 proof kept 70 globular clusters, 439 open clusters and 9
galaxies; the build's members.json lists the purity of each.

WHERE A MEMBER IS DRAWN. Along its own line of sight, at the object's distance plus an offset drawn from a normal
distribution of the object's depth (fixed by its source_id, so a build is repeatable): a cluster becomes a ball, a
Cloud an elongated blob. Its distance range is the object's: dist_pc x (1 -+ the distance error and the depth over the
distance in quadrature). Its tree is v when its own parallax passes the atlas's bar, else e.
"""
import csv
import json
import math
import sys
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np

import recipe as R

ROOT = Path(__file__).resolve().parents[1]
TABLE = ROOT / "pipeline" / "clusters.csv"
VIEWER = ROOT / "viewer" / "clusters.json"
SRC = ROOT / "data" / "structures"   # the catalogues, fetched beside viewer/structures.py's

PM_ERR_MAX = 1.5      # mas/yr: a star with a larger proper-motion error cannot tell a member from the field
PM_CHI2 = 11.83       # chi-square of two components at 99.73 percent (3 sigma)
PLX_SIGMAS = 3.0
OPEN_PLX_REL = 0.2    # an open cluster's member: its allowed parallax error under this share of the cluster's parallax
OPEN_MIN_STARS, OPEN_MIN_PC = 100, 500.0
GC_CONE_MAX_DEG = 0.5
GC_DIST_REL = 0.03    # Baumgardt & Vasiliev 2021: most distances to 1 to 3 percent
GC_PM_INT = 0.1       # mas/yr, beside the velocity dispersion's share
GC_SIGMA_KMS = 15.0
DWARF_CONE_RH = 3.0   # a dwarf's cone: three half-light radii
KMS_PER_MASYR_KPC = 4.740470446
PURITY_MIN = 0.8      # an object's members are drawn there only when at most a fifth of them are expected to be field
BIG_CONE_DEG = 2.0    # an object with a cone this wide has its field sampled by a control cone (control_centre)
CONTROL_ANNULUS = (1.5, 2.5)   # a smaller object's field: this ring, in cone radii (four times the cone's area)

# name, ra, dec, distance kpc, its relative error, half-light radius arcmin (None: cone_deg given), cone deg, depth pc,
# pmra, pmdec, pm_int, cloud
GALAXIES = [
    ("Large Magellanic Cloud", 80.894, -69.756, 49.59, 0.011, None, 15.0, 1500.0, 1.85, 0.30, 0.6, 1),
    ("Small Magellanic Cloud", 13.187, -72.829, 62.44, 0.013, None, 8.0, 3000.0, 0.72, -1.23, 0.4, 2),
    # Sagittarius: its core only. Its body reaches 10 degrees and more, but its stars agree with the bulge's in parallax
    # and nearly in proper motion: in a 9 degree cone 7 of 10 that pass are field, in the 2 degree core under 2 of 10
    ("Sagittarius Dwarf", 283.831, -30.545, 26.5, 0.03, None, 2.0, 1500.0, -2.69, -1.35, 0.3, 0),
    ("Fornax Dwarf", 39.997, -34.449, 147.0, 0.06, 16.6, None, None, 0.381, -0.358, 0.3, 0),
    ("Sculptor Dwarf", 15.039, -33.709, 86.0, 0.06, 11.3, None, None, 0.100, -0.158, 0.3, 0),
    ("Carina Dwarf", 100.403, -50.966, 106.0, 0.05, 8.2, None, None, 0.495, 0.143, 0.3, 0),
    ("Draco Dwarf", 260.052, 57.915, 76.0, 0.06, 10.0, None, None, 0.044, -0.188, 0.3, 0),
    ("Ursa Minor Dwarf", 227.285, 67.222, 76.0, 0.06, 8.2, None, None, -0.182, 0.074, 0.3, 0),
    ("Sextans Dwarf", 153.262, -1.615, 86.0, 0.05, 27.8, None, None, -0.40, 0.02, 0.3, 0),
    ("Leo I", 152.117, 12.306, 254.0, 0.06, 3.4, None, None, -0.05, -0.11, 0.3, 0),
    ("Leo II", 168.370, 22.152, 233.0, 0.06, 2.6, None, None, -0.11, -0.15, 0.3, 0),
    ("Bootes I", 210.025, 14.500, 66.0, 0.05, 12.6, None, None, -0.39, -1.06, 0.3, 0),
    ("Ursa Major I", 158.720, 51.920, 97.0, 0.05, 11.3, None, None, -0.40, -0.62, 0.3, 0),
    ("Ursa Major II", 132.875, 63.130, 32.0, 0.05, 16.0, None, None, 1.73, -1.91, 0.3, 0),
    ("Coma Berenices", 186.746, 23.904, 44.0, 0.05, 6.0, None, None, 0.42, -1.71, 0.3, 0),
    ("Canes Venatici I", 202.015, 33.556, 218.0, 0.05, 8.9, None, None, -0.10, -0.12, 0.3, 0),
    ("Canes Venatici II", 194.292, 34.321, 160.0, 0.05, 1.6, None, None, -0.34, -0.47, 0.3, 0),
    ("Hercules Dwarf", 247.763, 12.787, 132.0, 0.05, 5.8, None, None, -0.03, -0.36, 0.3, 0),
    ("Crater II", 177.310, -18.413, 117.0, 0.05, 31.2, None, None, -0.07, -0.11, 0.3, 0),
    ("Antlia II", 143.887, -36.767, 132.0, 0.05, 76.2, None, None, -0.10, 0.10, 0.3, 0),
    ("Reticulum II", 53.925, -54.049, 32.0, 0.05, 3.6, None, None, 2.38, -1.32, 0.3, 0),
    ("Tucana II", 342.980, -58.570, 57.0, 0.06, 9.8, None, None, 0.91, -1.16, 0.3, 0),
]
COLUMNS = ["name", "kind", "ra", "dec", "dist_pc", "dist_rel", "cone_deg", "depth_pc", "pmra", "pmdec", "pm_int", "cloud"]


def _tsv(path):
    rows = [ln.rstrip("\n").split("\t") for ln in path.read_text().splitlines() if ln and not ln.startswith("#")]
    head = [h.strip() for h in rows[0]]
    return [dict(zip(head, [c.strip() for c in r])) for r in rows[3:] if len(r) == len(head)]


def make():
    out = []
    vb = {r["Name"]: r for r in _tsv(SRC / "vb21_pm.tsv")}
    missed = []
    for r in csv.DictReader(open(SRC / "baumgardt_param.csv")):
        # matched by position (the two tables spell some names differently): the nearest within 2 arcmin
        ra, dec = float(r["ra"]), float(r["dec"])
        sep = [(math.hypot((float(v["RAJ2000"]) - ra) * math.cos(math.radians(dec)), float(v["DEJ2000"]) - dec), k)
               for k, v in vb.items()]
        far_, key = min(sep)
        pm = vb[key] if far_ < 2 / 60 else None
        if pm is None or not r["rt_pc"] or not r["rhl_pc"]:
            missed.append(r["name"])
            continue
        d = float(r["rsun_kpc"]) * 1000
        cone = min(math.degrees(float(r["rt_pc"]) / d), GC_CONE_MAX_DEG)
        pm_int = math.hypot(GC_PM_INT, GC_SIGMA_KMS / (KMS_PER_MASYR_KPC * d / 1000))
        out.append([r["name"], "globular", float(r["ra"]), float(r["dec"]), d, GC_DIST_REL, cone, float(r["rhl_pc"]),
                    float(pm["pmRA"]), float(pm["pmDE"]), pm_int, 0])
    n_gc = len(out)
    for r in _tsv(SRC / "hr24_pm.tsv"):
        if r["Type"] != "o" or int(r["N"]) < OPEN_MIN_STARS or float(r["dist50"]) <= OPEN_MIN_PC:
            continue
        d = float(r["dist50"])
        rel = max((float(r["dist84"]) - float(r["dist16"])) / 2 / d, 0.005)
        pm_int = max(math.hypot(float(r["s_pmRA"]), float(r["s_pmDE"])) / math.sqrt(2), 0.05)
        out.append([r["Name"], "open", float(r["RA_ICRS"]), float(r["DE_ICRS"]), d, rel, float(r["rt"]), float(r["r50pc"]),
                    float(r["pmRA"]), float(r["pmDE"]), pm_int, 0])
    n_open = len(out) - n_gc
    for name, ra, dec, dk, rel, rh, cone, depth, pmra, pmdec, pm_int, cloud in GALAXIES:
        d = dk * 1000
        if rh is not None:
            cone = max(DWARF_CONE_RH * rh / 60, 0.2)
            depth = math.radians(rh / 60) * d
        out.append([name, "galaxy", ra, dec, d, rel, cone, depth, pmra, pmdec, pm_int, cloud])
    with open(TABLE, "w", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(COLUMNS)
        for r in out:
            w.writerow([r[0], r[1]] + [f"{v:.6g}" if isinstance(v, float) else v for v in r[2:]])
    t = load()
    VIEWER.write_text(json.dumps(viewer_list(t), separators=(",", ":")))
    print(f"{TABLE.name}: {n_gc} globular clusters, {n_open} open clusters, {len(GALAXIES)} galaxies; "
          f"no proper motion or radius for {len(missed)}: {', '.join(missed)}")


def load(path=TABLE):
    """The table as numpy columns, with each object's unit vector (u) and its cone's cosine (cos_cone)."""
    rows = list(csv.DictReader(open(path)))
    t = {c: np.array([r[c] for r in rows]) for c in ("name", "kind")}
    for c in COLUMNS[2:]:
        t[c] = np.array([float(r[c]) for r in rows])
    t["cloud"] = t["cloud"].astype(np.int8)
    ra, dec = np.radians(t["ra"]), np.radians(t["dec"])
    t["u"] = np.stack([np.cos(dec) * np.cos(ra), np.cos(dec) * np.sin(ra), np.sin(dec)], 1)
    t["cos_cone"] = np.cos(np.radians(t["cone_deg"]))
    t["range_rel"] = np.hypot(t["dist_rel"], t["depth_pc"] / t["dist_pc"])
    return t


def viewer_list(t):
    """What the viewer needs to name a member on its card: where each object is, its cone, and the distance range its
    members carry (viewer/main.ts matches a star's short card against it)."""
    ug = t["u"] @ R.A_G.T                                 # galactic, as the atlas's x, y, z
    return [dict(name=str(n).replace("_", " "), kind=str(k), u=[round(float(x), 7) for x in u], cone=round(float(c), 5),
                 d=round(float(d), 1), near=round(float(d * (1 - r)), 2), far=round(float(d * (1 + r)), 2))
            for n, k, u, c, d, r in zip(t["name"], t["kind"], ug, t["cone_deg"], t["dist_pc"], t["range_rel"])]


def row_group_boxes(md, names):
    """Each row group's (ra_min, ra_max, dec_min, dec_max) from a parquet file's footer."""
    ci = {n: md.schema.to_arrow_schema().get_field_index(n) for n in names}
    out = []
    for g in range(md.num_row_groups):
        s = [md.row_group(g).column(ci[n]).statistics for n in names]
        out.append(tuple(v for st in s for v in (st.min, st.max)) if all(st is not None and st.has_min_max for st in s) else None)
    return out


def touching(t, box):
    """The objects whose cone can reach a box of ra and dec (degrees); None: every object."""
    if box is None:
        return np.arange(len(t["ra"]))
    ra0, ra1, de0, de1 = box
    r = t["cone_deg"]
    near_dec = (t["dec"] + r >= de0) & (t["dec"] - r <= de1)
    cosd = np.cos(np.radians(np.clip(np.maximum(np.abs(de0), np.abs(de1)) if de0 * de1 > 0 else 0, 0, 89.9)))
    reach = np.where(np.abs(t["dec"]) + r >= 89.9, 360, r / np.maximum(np.cos(np.radians(np.minimum(np.abs(t["dec"]) + r, 89.9))), 1e-3))
    reach = np.maximum(reach, r / max(cosd, 1e-3))
    mid, half = (ra0 + ra1) / 2, (ra1 - ra0) / 2
    dra = np.abs((t["ra"] - mid + 180) % 360 - 180)
    return np.flatnonzero(near_dec & (dra <= half + reach))


def _passes(t, s, corrected, allowed, pmra, pmdec, pmra_err, pmdec_err, pm_ok):
    """Which of these stars agree with object s in proper motion and parallax."""
    plx0 = 1000.0 / t["dist_pc"][s]
    with np.errstate(invalid="ignore"):
        tol = PLX_SIGMAS * np.hypot(allowed, plx0 * t["range_rel"][s])
        plx_ok = np.abs(corrected - plx0) <= tol
        if t["kind"][s] == "open":
            plx_ok &= allowed < OPEN_PLX_REL * plx0
        i2 = t["pm_int"][s] ** 2
        chi2 = (pmra - t["pmra"][s]) ** 2 / (pmra_err ** 2 + i2) + (pmdec - t["pmdec"][s]) ** 2 / (pmdec_err ** 2 + i2)
        return pm_ok & plx_ok & (chi2 <= PM_CHI2)


def control_centre(t, s):
    """Where a large object's field is sampled (cone over BIG_CONE_DEG): the same latitude on the other side of the
    galactic centre's meridian, or, where that cone would overlap the object's, the same longitude on the other side
    of the plane. A small object's field is its annulus (CONTROL_ANNULUS)."""
    g = t["u"][s] @ R.A_G.T
    l, b = math.atan2(g[1], g[0]), math.asin(max(-1.0, min(1.0, g[2])))
    cand = [(-l, b), (l, -b)]
    for lc, bc in cand:
        v = np.array([math.cos(bc) * math.cos(lc), math.cos(bc) * math.sin(lc), math.sin(bc)]) @ R.A_G   # back to ICRS
        if math.degrees(math.acos(max(-1.0, min(1.0, float(v @ t["u"][s]))))) > 2.2 * t["cone_deg"][s]:
            return v
    return v


def members(t, ra, dec, corrected, allowed, pmra, pmdec, pmra_err, pmdec_err, cloud, which=None, counts=None):
    """The object each star belongs to, or -1. corrected: parallax less its bias (mas); allowed: recipe.allowed_error;
    cloud: 1 or 2 where Gaia's list makes it a member of the LMC or SMC, else 0. which: the objects to test (touching).
    counts: (n_in, n_field) arrays over the objects, added to: the stars in an object's cone that pass its tests on
    their astrometry, and those that pass them in its field (its annulus, scaled to the cone's area, or its control
    cone), for the purity of each object's members (members_pass)."""
    n = len(ra)
    best = np.full(n, -1, np.int32)
    score = np.full(n, np.inf)
    if n == 0:
        return best
    which = np.arange(len(t["ra"])) if which is None else np.asarray(which)
    rr, dd = np.radians(ra), np.radians(dec)
    u = np.stack([np.cos(dd) * np.cos(rr), np.cos(dd) * np.sin(rr), np.sin(dd)], 1)
    pm_ok = (pmra_err < PM_ERR_MAX) & (pmdec_err < PM_ERR_MAX)
    order = np.argsort(dd)
    sdec = np.degrees(dd[order])
    args = (corrected, allowed, pmra, pmdec, pmra_err, pmdec_err, pm_ok)
    for s in which:
        big = t["cone_deg"][s] >= BIG_CONE_DEG
        reach = t["cone_deg"][s] * (1 if big or counts is None else CONTROL_ANNULUS[1])
        lo, hi = np.searchsorted(sdec, [t["dec"][s] - reach, t["dec"][s] + reach])
        if counts is not None and big:
            c = control_centre(t, s)
            cdec = math.degrees(math.asin(max(-1.0, min(1.0, float(c[2])))))
            clo, chi = np.searchsorted(sdec, [cdec - t["cone_deg"][s], cdec + t["cone_deg"][s]])
            if chi > clo:
                k = order[clo:chi]
                k = k[u[k] @ c >= t["cos_cone"][s]]
                counts[1][s] += int(_passes(t, s, *(a[k] for a in args)).sum())
        if hi <= lo:
            continue
        k = order[lo:hi]
        sep = np.degrees(np.arccos(np.clip(u[k] @ t["u"][s], -1, 1))) / t["cone_deg"][s]
        if counts is not None and not big:
            ring = (sep >= CONTROL_ANNULUS[0]) & (sep < CONTROL_ANNULUS[1])
            if ring.any():
                counts[1][s] += _passes(t, s, *(a[k[ring]] for a in args)).sum() / (CONTROL_ANNULUS[1] ** 2 - CONTROL_ANNULUS[0] ** 2)
        inside = sep < 1
        if not inside.any():
            continue
        k, sep = k[inside], sep[inside]
        ok = _passes(t, s, *(a[k] for a in args))
        if counts is not None:
            counts[0][s] += int(ok.sum())
        if t["cloud"][s]:
            ok |= cloud[k] == t["cloud"][s]
        take = ok & (sep < score[k])
        best[k[take]] = s
        score[k[take]] = sep[take]
    return best


def _normal(ids):
    """A standard normal number for each id, fixed by the id (splitmix64, then Box-Muller)."""
    def mix(z):
        z = (z + np.uint64(0x9E3779B97F4A7C15))
        z = (z ^ (z >> np.uint64(30))) * np.uint64(0xBF58476D1CE4E5B9)
        z = (z ^ (z >> np.uint64(27))) * np.uint64(0x94D049BB133111EB)
        return z ^ (z >> np.uint64(31))
    with np.errstate(over="ignore"):
        a = mix(np.asarray(ids, np.uint64))
        b = mix(a)
    u1 = ((a >> np.uint64(11)).astype(np.float64) + 0.5) / 2.0 ** 53
    u2 = (b >> np.uint64(11)).astype(np.float64) / 2.0 ** 53
    return np.sqrt(-2 * np.log(u1)) * np.cos(2 * np.pi * u2)


def place(t, ids, which):
    """Where members are drawn: (distance, near, far) in pc for each (id, object)."""
    d0, depth = t["dist_pc"][which], t["depth_pc"][which]
    dist = np.clip(d0 + depth * _normal(ids), 0.5 * d0, 1.5 * d0)
    rel = t["range_rel"][which]
    return dist, d0 * (1 - rel), d0 * (1 + rel)


def _lookup(ids, keys_file, values_file, missing):
    """values[k] for each id equal to keys[k], from sorted .npy files read only over the ids' span."""
    keys, values = np.load(keys_file, mmap_mode="r"), np.load(values_file, mmap_mode="r")
    out = np.full(len(ids), missing, dtype=np.result_type(values.dtype, np.asarray(missing).dtype))
    lo, hi = np.searchsorted(keys, [ids.min(), ids.max() + 1])
    if hi > lo:
        k, v = np.asarray(keys[lo:hi]), np.asarray(values[lo:hi])
        at = np.clip(np.searchsorted(k, ids), 0, len(k) - 1)
        hit = k[at] == ids
        out[hit] = v[at[hit]]
    return out


def _members_of_file(args):
    """One file of gaia_source_all: its members, as (ids, object, distance, near, far), reading only the row groups a
    cone can reach. Called by build_layers.py's members pass."""
    import pyarrow.parquet as pq
    path, table, lk = args
    t = load(table)
    pf = pq.ParquetFile(path)
    boxes = row_group_boxes(pf.metadata, ["ra", "dec"])
    nobj = len(t["ra"])
    reach = dict(t, cone_deg=t["cone_deg"] * np.where(t["cone_deg"] >= BIG_CONE_DEG, 1, CONTROL_ANNULUS[1]))
    ctl = np.array([control_centre(t, s) if t["cone_deg"][s] >= BIG_CONE_DEG else t["u"][s] for s in range(nobj)])
    field = dict(t, ra=np.degrees(np.arctan2(ctl[:, 1], ctl[:, 0])) % 360, dec=np.degrees(np.arcsin(np.clip(ctl[:, 2], -1, 1))))
    groups = [g for g, b in enumerate(boxes) if len(touching(reach, b)) or len(touching(field, b))]
    counts = (np.zeros(nobj), np.zeros(nobj))
    empty = (np.zeros(0, np.int64), np.zeros(0, np.int32), np.zeros(0), np.zeros(0), np.zeros(0), np.zeros(0, bool), counts)
    if not groups:
        return empty
    cols = ["source_id", "ra", "dec", "parallax", "parallax_error", "tentative_parallax_bias", "pmra", "pmdec",
            "pmra_error", "pmdec_error", "astrometry_origin", "ruwe", "unreliable_astrometry"]
    g = pf.read_row_groups(groups, columns=cols)
    f = lambda c: g.column(c).to_numpy(zero_copy_only=False).astype(np.float64)
    ids = g.column("source_id").to_numpy()
    ra, dec = f("ra"), f("dec")
    box = (ra.min(), ra.max(), dec.min(), dec.max())
    which = np.union1d(touching(reach, box), touching(field, box))
    tz = f("tentative_parallax_bias")
    twin = _lookup(ids, lk / "twin_ids.npy", lk / "twin_bias.npy", np.nan)
    bias = np.where(np.isfinite(tz), tz, twin)
    origin = np.where(np.asarray(g.column("astrometry_origin").fill_null("").to_numpy(zero_copy_only=False)) == "all_source_astrometry",
                      "all_source_astrometry", "")
    allowed = R.allowed_error(f("parallax_error"), origin, f("ruwe").astype(np.float32),
                              g.column("unreliable_astrometry").fill_null(False).to_numpy(zero_copy_only=False))
    cloud = _lookup(ids, lk / "cloud_ids.npy", lk / "cloud_which.npy", 0).astype(np.int8)
    pe = lambda c: np.nan_to_num(f(c), nan=np.inf)
    m = members(t, ra, dec, f("parallax") - bias, allowed, np.nan_to_num(f("pmra")), np.nan_to_num(f("pmdec")),
                pe("pmra_error"), pe("pmdec_error"), cloud, which, counts)
    k = np.flatnonzero(m >= 0)
    dist, near, far = place(t, ids[k], m[k])
    return ids[k].astype(np.int64), m[k].astype(np.int32), dist, near, far, (t["cloud"][m[k]] > 0) & (cloud[k] == t["cloud"][m[k]]), counts


if __name__ == "__main__":
    if sys.argv[1:] == ["make"]:
        make()
    else:
        print(__doc__.split("\n\n")[0])
