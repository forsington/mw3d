"""clusters.py: who is a member of a cluster or galaxy, and where a member is drawn (#99 far stars). No data needed:
the table in the repository and made-up stars."""
import numpy as np

import clusters as C
import recipe as R

t = C.load()
name = list(t["name"])
m13 = name.index("NGC 6205 M 13")
lmc = name.index("Large Magellanic Cloud")
leo = name.index("Leo I")
kinds = {k: int((t["kind"] == k).sum()) for k in ("globular", "open", "galaxy")}
assert kinds["globular"] > 150 and kinds["open"] > 1500 and kinds["galaxy"] == len(C.GALAXIES), kinds
assert (t["dist_pc"] * (1 + t["range_rel"]) < 270000).all() and (t["dist_pc"] + 5 * t["depth_pc"] < 270000).all(), "past the reach"


def star(s, dplx=0.0, dpm=0.0, err=0.01, pm_err=0.05, cloud=0, off=0.0):
    """A star at object s's place (off: in cone radii, to the north), with its parallax and proper motion off by these."""
    ra, dec = t["ra"][s], t["dec"][s] + off * t["cone_deg"][s]
    plx = 1000 / t["dist_pc"][s] + dplx
    return dict(ra=np.array([ra]), dec=np.array([dec]), corrected=np.array([plx]), allowed=R.allowed_error(np.array([err]), np.array([""]), np.array([1.0], np.float32)),
                pmra=np.array([t["pmra"][s] + dpm]), pmdec=np.array([t["pmdec"][s]]), pmra_err=np.array([pm_err]),
                pmdec_err=np.array([pm_err]), cloud=np.array([cloud], np.int8))


def who(s):
    return int(C.members(t, **s)[0])


# a star of M13 that agrees with it is its member; off in proper motion, in parallax or outside the cone, it is not
assert who(star(m13)) == m13
assert who(star(m13, dpm=3.0)) == -1
assert who(star(m13, dplx=0.2)) == -1
assert who(star(m13, off=1.2)) == -1
assert who(star(m13, pm_err=2.0)) == -1, "a proper motion too unsure to tell"
# Gaia's list makes a star a member of its Cloud whatever its astrometry; without it, agreeing astrometry does
assert who(star(lmc, dpm=9.0, cloud=1)) == lmc
assert who(star(lmc, pm_err=0.3, err=0.3)) == lmc
assert who(star(lmc, dpm=5.0, pm_err=0.3, err=0.3)) == -1
# an open cluster asks the star's own parallax to place it near the cluster
oc = int(np.flatnonzero(t["kind"] == "open")[0])
plx0 = 1000 / t["dist_pc"][oc]
assert who(star(oc, err=0.05 * plx0)) == oc
assert who(star(oc, err=0.5 * plx0)) == -1

# purity: stars that pass in the cone, and in the annulus of 1.5 to 2.5 cone radii scaled to the cone's area
ring = [star(m13, off=0.1 * i) for i in range(10)] + [star(m13, off=2.0) for _ in range(4)]
cat = {k: np.concatenate([r[k] for r in ring]) for k in ring[0]}
counts = (np.zeros(len(t["ra"])), np.zeros(len(t["ra"])))
got = C.members(t, **cat, counts=counts)
assert (got[:10] == m13).all() and (got[10:] == -1).all() and counts[0][m13] == 10 and counts[1][m13] == 1, counts[1][m13]
# a large object's field is a control cone away from it
c = C.control_centre(t, lmc)
assert np.degrees(np.arccos(c @ t["u"][lmc])) > 2.2 * t["cone_deg"][lmc]

# where members are drawn: at the object's distance with its depth, the same each time, with the object's range
ids = np.arange(1, 200001, dtype=np.uint64) * np.uint64(2 ** 35 + 7)
z = C._normal(ids)
assert abs(z.mean()) < 0.01 and abs(z.std() - 1) < 0.01 and (C._normal(ids[:5]) == z[:5]).all()
dist, near, far = C.place(t, ids, np.full(len(ids), leo))
d0 = t["dist_pc"][leo]
assert abs(np.median(dist) / d0 - 1) < 0.001 and (near == near[0]).all() and near[0] < d0 < far[0]
assert dist.max() < 270000, "Leo I's members within the atlas's reach"
dist, near, far = C.place(t, ids[:1000], np.full(1000, m13))
assert np.abs(dist - t["dist_pc"][m13]).max() < 10 * t["depth_pc"][m13]

# the viewer's list: galactic unit vectors, the direction recipe.placement gives
v = C.viewer_list(t)
u = R.placement(t["ra"][m13], t["dec"][m13], 1.0)
assert np.allclose(v[m13]["u"], u, atol=1e-6) and v[m13]["near"] < v[m13]["d"] < v[m13]["far"]
print("clusters: ok")
