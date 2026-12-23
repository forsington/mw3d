"""Objects beyond the stars' own catalogue, for 1.2: stars with planets, white dwarfs, black holes, planetary nebulae.

Every position is measured, never modelled:
  - Stars with planets: the NASA Exoplanet Archive's composite table (PSCompPars). A host is marked only where it is a
    star of the atlas, matched by its Gaia DR3 id (DR4 keeps most DR3 ids), then by Hipparcos number. A planet's radius
    and mass are kept only where they were measured: the archive fills gaps from a mass-radius relation and marks them
    "Calculated Value"; those are left out. A mass from radial velocities alone is a minimum (M sin i).
  - White dwarfs: Gentile Fusillo et al. 2021 (2021MNRAS.508.3877G, VizieR J/MNRAS/508/3877), probability of being a white
    dwarf above 0.75. Marked only where it is a star of the atlas, by its Gaia EDR3 id.
  - Black holes: Gaia DR4's dormant black holes in binaries (gaiadr4.bh_two_body_orbit, Gaia Collaboration 2026,
    arXiv:2612.04279), confidence level 1 (confirmed), where the orbit's bias-corrected parallax is at least 10 times its
    error; placed on the companion star where it is a star of the atlas, else at 1 / that parallax. Plus viewer/black_holes.csv by hand:
    X-ray binaries with a radio parallax, all seen feeding (which is what gives one its disc of gas up close).
    Sagittarius A* is the atlas's galactic centre, drawn by structures.ts.
  - Planetary nebulae: Gonzalez-Santamaria et al. 2021 (2021A&A...656A..51G, VizieR J/A+A/656/A51), their table A.2:
    the 405 whose central star's Gaia EDR3 parallax is known to better than 30%, placed at 1 / parallax (not the
    paper's prior-weighted distance), or on the central star where it is a star of the atlas. Radius = the nebula's
    mean angular radius times the distance.

Run from pipeline/:  uv run ../viewer/objects.py    (writes viewer/objects.json, bundled by Vite)
Rerun after export.py: stars are referred to by row of stars.bin.
"""
import csv
import io
import json
import os
import pathlib
import urllib.parse
import urllib.request

import sys

import duckdb

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "pipeline"))
import recipe  # noqa: E402

# ATLAS_DATA or ATLAS_LOOK: another look folder, as for export.py and cards.py (a rebuilt today's atlas, #99 far stars)
LOOK = pathlib.Path(os.environ.get("ATLAS_LOOK") or pathlib.Path(os.environ.get("ATLAS_DATA") or ROOT / "data") / "look").resolve()
SRC = LOOK / "sources"
CARDS = LOOK / "cards"
HAND_BH = ROOT / "viewer" / "black_holes.csv"
OUT = ROOT / "viewer" / "objects.json"
# CDS's own VizieR is sometimes down; its mirror at the CfA serves the same tables
VIZIER = ["https://vizier.cds.unistra.fr", "https://vizier.cfa.harvard.edu"]
GAIA_TAP = "https://gea.esac.esa.int/tap-server/tap/sync"
EXO_COLS = ("pl_name,hostname,hip_name,gaia_dr3_id,ra,dec,sy_dist,pl_orbper,pl_rade,pl_rade_reflink,pl_radj,"
            "pl_bmasse,pl_bmasse_reflink,pl_bmassj,pl_bmassprov,disc_year,discoverymethod")


def fetch(url, data=None):
    req = urllib.request.Request(url, data=data)
    return urllib.request.urlopen(req, timeout=600).read()


def vizier(table, cols, where=""):
    q = f"-source={urllib.parse.quote(table)}&-out.max=unlimited&-out={cols}{where}"
    for host in VIZIER:
        try:
            t = fetch(f"{host}/viz-bin/asu-tsv?{q}").decode()
            if t.lstrip().startswith("#"):
                return t
        except Exception as e:  # noqa: BLE001
            print("  ", host, e)
    raise SystemExit(f"VizieR unreachable for {table}")


def source(name):
    p = SRC / name
    if not p.exists():
        print("fetching", name)
        if name == "exoplanets.csv":
            body = fetch("https://exoplanetarchive.ipac.caltech.edu/TAP/sync?query=" +
                         urllib.parse.quote(f"select {EXO_COLS} from pscomppars") + "&format=csv")
        elif name == "white_dwarfs.tsv":
            body = vizier("J/MNRAS/508/3877/maincat", "GaiaEDR3,Pwd,Gmag,WDJname", "&Pwd=>0.75&Gmag=<14.6").encode()
        elif name == "pn_a1.tsv":
            body = vizier("J/A+A/656/A51/tablea1", "PNG,OName,GaiaEDR3,Group,RA_ICRS,DE_ICRS,Gmag").encode()
        elif name == "pn_a2.tsv":
            body = vizier("J/A+A/656/A51/tablea2", "PNG,Plx,e_Plx,Radang").encode()
        elif name == "bh_dr4.csv":
            q = ("SELECT gaia_black_hole_name, source_id, ra, dec, parallax, parallax_error, tentative_parallax_bias, m2, "
                 "m2_lower, m2_upper, period, phot_g_mean_mag FROM gaiadr4.bh_two_body_orbit WHERE confidence_level = 1")
            body = fetch(GAIA_TAP, urllib.parse.urlencode({"REQUEST": "doQuery", "LANG": "ADQL", "FORMAT": "csv", "QUERY": q}).encode())
        p.write_bytes(body)
    return p.read_text()


def tsv(text):
    lines = [l.rstrip("\n") for l in text.splitlines() if not l.startswith("#") and l.strip()]
    head = [h.strip() for h in lines[0].split("\t")]
    return [dict(zip(head, [v.strip() for v in l.split("\t")])) for l in lines[3:]]


def num(s):
    try:
        return float(s)
    except (TypeError, ValueError):
        return None


def xyz(ra, dec, d):
    return [round(float(v), 4) for v in recipe.placement(ra, dec, d)]


PN_NAMES = {  # the common names of the famous ones, after their NGC or IC number
    "NGC7293": "Helix Nebula", "NGC6720": "Ring Nebula", "NGC6853": "Dumbbell Nebula", "NGC3132": "Southern Ring Nebula",
    "NGC2392": "Eskimo Nebula", "NGC6543": "Cat's Eye Nebula", "NGC7009": "Saturn Nebula", "NGC3587": "Owl Nebula",
    "NGC650": "Little Dumbbell Nebula", "NGC7662": "Blue Snowball Nebula", "NGC6826": "Blinking Planetary",
    "IC418": "Spirograph Nebula", "NGC246": "Skull Nebula", "NGC1360": "Robin's Egg Nebula", "NGC2346": "Butterfly Nebula",
    "NGC3242": "Ghost of Jupiter", "NGC1514": "Crystal Ball Nebula", "IC4406": "Retina Nebula", "NGC6302": "Bug Nebula",
}
MESSIER = {"NGC6720": "M57", "NGC6853": "M27", "NGC3587": "M97", "NGC650": "M76"}


def pretty(oname):
    o = oname.replace(" ", "")
    for pre in ("NGC", "IC"):
        if o.startswith(pre) and o[len(pre):].isdigit():
            return f"{pre} {o[len(pre):]}"
    return oname.strip()


def main():
    con = duckdb.connect()
    con.execute(f"create view cards as select row, source_id, hip, ra, dec, x, y, z from read_parquet('{CARDS}/*.parquet', union_by_name = true)")
    star_count = con.sql("select count(*) from cards").fetchall()[0][0]

    def rows_by(col, ids):
        if not ids:
            return {}
        con.execute("create or replace temp table want (id bigint)")
        con.executemany("insert into want values (?)", [(i,) for i in ids])
        return {r[0]: r[1:] for r in con.sql(f"select c.{col}, c.row, c.x, c.y, c.z from cards c join want w on c.{col} = w.id").fetchall()}

    # ---------- stars with planets ----------
    exo = list(csv.DictReader(io.StringIO(source("exoplanets.csv"))))
    by_host = {}
    for e in exo:
        by_host.setdefault(e["hostname"], []).append(e)
    gid = {h: int(ps[0]["gaia_dr3_id"].split()[-1]) for h, ps in by_host.items() if ps[0]["gaia_dr3_id"]}
    # 'HIP 12345', or 'HIP 12345 A' for one star of a pair (the pair's Hipparcos entry)
    hipid = {h: int(ps[0]["hip_name"].split()[1]) for h, ps in by_host.items() if ps[0]["hip_name"]}
    g_rows, h_rows = rows_by("source_id", list(gid.values())), rows_by("hip", list(hipid.values()))
    # last, by position, for hosts the archive gives no Gaia or Hipparcos id: an atlas star within 2 arcseconds whose
    # distance agrees with the archive's to 25% (a chance neighbour on the sky is usually far nearer or farther)
    pos_rows = {}
    nopos = [(h, float(ps[0]["ra"]), float(ps[0]["dec"])) for h, ps in by_host.items()
             if h not in gid and h not in hipid and ps[0]["ra"] and ps[0]["dec"] and ps[0]["sy_dist"]]
    if nopos:
        con.execute("create or replace temp table t (h varchar, ra double, dec double, b bigint)")
        con.executemany("insert into t values (?, ?, ?, ?)", [(h, ra, de, int(de * 1000) + k) for h, ra, de in nopos for k in (-1, 0, 1)])
        for h, row, x, y, z, sep in con.sql(
                "select t.h, c.row, c.x, c.y, c.z, 3600 * sqrt(power((c.ra - t.ra) * cos(radians(t.dec)), 2) + power(c.dec - t.dec, 2)) as sep "
                "from cards c join t on cast(floor(c.dec * 1000) as bigint) = t.b where sep < 2 order by sep").fetchall():
            dist = float(by_host[h][0]["sy_dist"])
            if abs((x * x + y * y + z * z) ** 0.5 - dist) < 0.25 * dist:
                pos_rows.setdefault(h, (row, x, y, z))
    hosts, planets, unmatched = [], {}, []
    for h, ps in sorted(by_host.items()):
        r = g_rows.get(gid.get(h)) or h_rows.get(hipid.get(h)) or pos_rows.get(h)
        if not r:
            unmatched.append(h)
            continue
        row, x, y, z = r
        hosts.append([row, round(x, 4), round(y, 4), round(z, 4), h])
        out = []
        for p in sorted(ps, key=lambda p: num(p["pl_orbper"]) or 1e99):
            rade = None if "CALCULATED" in p["pl_rade_reflink"] else num(p["pl_rade"])
            calc_m = "CALCULATED" in p["pl_bmasse_reflink"] or p["pl_bmassprov"] == "M-R relationship"
            mass = None if calc_m else num(p["pl_bmasse"])
            mkind = None if mass is None else ("min" if "sin" in p["pl_bmassprov"].lower() else "")
            out.append([p["pl_name"], num(p["pl_orbper"]), rade, mass, mkind, int(p["disc_year"]) if p["disc_year"] else None, p["discoverymethod"]])
        planets[str(row)] = out
    print(f"stars with planets: {len(by_host)} hosts ({len(exo)} planets); in the atlas {len(hosts)} "
          f"({len(pos_rows)} of them by position); not in it {len(unmatched)}")

    # ---------- white dwarfs ----------
    wd = tsv(source("white_dwarfs.tsv"))
    wrows = rows_by("source_id", [int(w["GaiaEDR3"]) for w in wd])
    white_dwarfs = [[r[0], round(r[1], 4), round(r[2], 4), round(r[3], 4)] for r in wrows.values()]
    print(f"white dwarfs: {len(wd)} with P(WD) > 0.75 and G < 14.6; in the atlas {len(white_dwarfs)}")

    # ---------- black holes ----------
    black_holes = []
    dr4 = list(csv.DictReader(io.StringIO(source("bh_dr4.csv"))))
    brows = rows_by("source_id", [int(b["source_id"]) for b in dr4])
    left = []
    for b in dr4:
        plx = float(b["parallax"]) - (num(b["tentative_parallax_bias"]) or 0)
        e = float(b["parallax_error"])
        if plx < 10 * e:
            left.append(b["gaia_black_hole_name"])
            continue
        d = 1000 / plx
        name = b["gaia_black_hole_name"].replace("Gaia-BH", "Gaia BH")
        r = brows.get(int(b["source_id"]))
        # the companion is a star of the atlas: the black hole sits on it, where the atlas draws it (its distance there
        # is from the star's own Gaia parallax; the orbit's parallax differs by a few percent at most)
        c = [round(v, 4) for v in r[1:]] if r else xyz(float(b["ra"]), float(b["dec"]), d)
        d = (c[0] ** 2 + c[1] ** 2 + c[2] ** 2) ** 0.5
        black_holes.append({"name": name, "c": c, "d": round(d, 1), "rel": round(e / plx, 4),
                            "mass": num(b["m2"]), "mass_lo": num(b["m2_lower"]), "mass_hi": num(b["m2_upper"]),
                            "period": num(b["period"]), "how": "the companion star's Gaia parallax",
                            "ref": "Gaia Collaboration 2026, arXiv:2612.04279", "row": r[0] if r else None})
    for b in csv.DictReader(HAND_BH.open()):
        d = float(b["dist_pc"])
        r = rows_by("source_id", [int(b["gaia_dr4"])]).get(int(b["gaia_dr4"])) if b["gaia_dr4"] else None
        black_holes.append({"name": b["name"], "c": xyz(float(b["ra"]), float(b["dec"]), d), "d": d, "rel": round(float(b["dist_err_pc"]) / d, 4),
                            "mass": num(b["mass_msun"]), "period": num(b["period_days"]), "xray": True, "how": b["method"],
                            "ref": f"{b['cite']}, {b['ref']}" + (f"; mass from {b['mass_ref']}" if b["mass_ref"] else ""), "row": r[0] if r else None})
    black_holes.sort(key=lambda b: b["d"])
    print(f"black holes: {len(dr4)} confirmed in Gaia DR4, {len(dr4) - len(left)} with a parallax at least 10 times its error "
          f"(left out: {', '.join(left) or 'none'}); {sum(1 for _ in csv.DictReader(HAND_BH.open()))} by hand")

    # ---------- planetary nebulae ----------
    a1 = {r["PNG"]: r for r in tsv(source("pn_a1.tsv"))}
    a2 = tsv(source("pn_a2.tsv"))
    # a central star that is a star of the atlas: the nebula is centred on it, at the atlas's distance for it
    prows = rows_by("source_id", [int(b["GaiaEDR3"]) for b in a1.values() if b["GaiaEDR3"]])
    nebulae, weak = [], 0
    for r in a2:
        plx, e = num(r["Plx"]), num(r["e_Plx"])
        if plx is None or e is None or e >= 0.3 * plx:
            weak += 1
            continue
        b = a1[r["PNG"]]
        d = 1000 / plx
        star = prows.get(int(b["GaiaEDR3"])) if b["GaiaEDR3"] else None
        c = [round(v, 4) for v in star[1:]] if star else xyz(float(b["RA_ICRS"]), float(b["DE_ICRS"]), d)
        d = (c[0] ** 2 + c[1] ** 2 + c[2] ** 2) ** 0.5
        ra_ = num(r["Radang"])
        key = b["OName"].replace(" ", "")
        name = PN_NAMES.get(key) or pretty(b["OName"])
        also = ", ".join(x for x in [pretty(b["OName"]) if key in PN_NAMES else "", MESSIER.get(key, ""), r["PNG"]] if x)
        nebulae.append({"name": name, "also": also, "c": c, "d": round(d, 1),
                        "rel": round(e / plx, 4), "r": round(ra_ / 206264.806 * d, 4) if ra_ else None, "rang": ra_})
    print(f"planetary nebulae: {len(a2)} in table A.2; placed {len(nebulae)} (parallax error under 30%; "
          f"{sum(1 for b in a1.values() if b['GaiaEDR3'] and int(b['GaiaEDR3']) in prows and b['PNG'] in {r['PNG'] for r in a2})} on an atlas star); left out {weak}")

    out = {"star_count": star_count, "hosts": hosts, "planets": planets, "white_dwarfs": white_dwarfs,
           "black_holes": black_holes, "nebulae": nebulae}
    OUT.write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False) + "\n")
    print(f"{OUT.relative_to(ROOT)}: {OUT.stat().st_size:,} bytes")
    if unmatched:
        print("hosts not in the atlas, first 20:", ", ".join(unmatched[:20]))


if __name__ == "__main__":
    main()
