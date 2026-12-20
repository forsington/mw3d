"""Published star sizes, for the stars whose size the atlas cannot work out (ticket: star sheet, 1.1).

The sheet works a star's size out from its light and temperature (viewer/sheet.ts, starSize). Where it cannot
(too cool, too hot, distance too unsure, too far, Gaia flags it), it shows a published size instead, if there is
one. Two sources, both measured, never modelled here:

  1. JMDC, the JMMC Measured stellar Diameters Catalogue (Duvert 2016, VizieR II/345; the live copy at
     https://jmdc.jmmc.fr): limb-darkened angular diameters from interferometry and lunar occultations.
     The viewer turns one into a radius with the atlas's own distance, R = θ/2 × d, and only when that
     distance is known within 20%.
     One measurement a star: among those with a limb-darkened diameter and a stated error, the smallest
     relative error; on a tie, the most recent. Rows flagged SINPE (the identification is not precise
     enough, usually one star of a close pair) are left out.
  2. viewer/star_sizes_published.csv, by hand: a radius from a peer-reviewed paper, with its bibcode, for
     famous stars that still have no size (Betelgeuse: its distance is too unsure for path 1), or where the
     only measured disc misleads (Mira: one near-infrared disc, larger than the star in visible light).
     A star in this list takes its value from here, before JMDC.

JMDC names its stars by HD number where it can. HD goes to Hipparcos through the atlas's own cross-identification
(hip_hd); GJ and Gaia DR2 names go through the NASA Exoplanet Archive's host list (hostname, HIP, Gaia DR3 id),
which covers the M dwarfs most of the cool stars are. Names it cannot place are left out and counted.

Run from pipeline/:  uv run ../viewer/star_sizes.py           (writes viewer/star-sizes.json, bundled by Vite)
                     uv run ../viewer/star_sizes.py --report  (also lists the named bright stars still without a size)
"""
import csv
import gzip
import io
import json
import pathlib
import re
import sys
import urllib.request

import duckdb

ROOT = pathlib.Path(__file__).resolve().parents[1]
SRC = ROOT / "data" / "look" / "sources"
CARDS = ROOT / "data" / "look" / "cards"
NAMES = ROOT / "data" / "look" / "names.json"
HAND = ROOT / "viewer" / "star_sizes_published.csv"
OUT = ROOT / "viewer" / "star-sizes.json"
URLS = {
    "jmdc.csv": "https://jmdc.jmmc.fr/export_csv",
    "exoplanet_hosts.csv": "https://exoplanetarchive.ipac.caltech.edu/TAP/sync?query="
    "select+distinct+hostname,hip_name,gaia_dr3_id+from+pscomppars+where+hip_name+is+not+null&format=csv",
}
# the two exoplanet hosts the archive names by a common name, not their GJ number
GJ_ALIAS = {"GJ 551": "Proxima Cen", "GJ 699": "Barnard's star"}
# the sheet's rule for when it can size a star itself (viewer/sheet.ts: SIZE_T, SIZE_REL, SIZE_PC)
SIZE_T, SIZE_REL, SIZE_PC = (3300, 15000), 0.2, 1000 / 3.2615637771674333


def source(name):
    p = SRC / name
    if not p.exists():
        print("fetching", URLS[name])
        p.write_bytes(urllib.request.urlopen(URLS[name], timeout=120).read())
    return p.read_text()


def gj(s):
    """'GJ699', 'GJ 65A', 'GJ 166 A' -> 'GJ 699', 'GJ 65 A', 'GJ 166 A'"""
    m = re.fullmatch(r"GJ\s*([\d.]+)\s*([A-Z]?)", s.strip())
    return f"GJ {m[1]}{' ' + m[2] if m[2] else ''}" if m else None


def year(bib):
    return int(bib[:4]) if bib[:4].isdigit() else 0


def main():
    con = duckdb.connect()
    con.execute(f"create view cards as select * from read_parquet('{CARDS}/*.parquet', union_by_name = true)")
    rows = con.sql("""select hip, hip_hd, allowed_relative_error, temperature_k, distance_pc, abs_mag_v,
                             coalesce(unreliable_astrometry, false) from cards where hip is not null""").fetchall()
    atlas = {r[0]: r for r in rows}
    # HD to Hipparcos: the Hipparcos cross-identification (Table 2, as cards.py reads it), then the atlas's own hip_hd
    hd_hip = {}
    for line in gzip.open(SRC / "ident2.doc.gz", "rt", encoding="latin-1"):
        a, b = (line.split("|") + ["", ""])[:2]
        if a.strip().isdigit() and b.strip().isdigit():
            hd_hip.setdefault(int(a), int(b))
    hd_hip.update({r[1]: r[0] for r in rows if r[1]})

    exo = list(csv.DictReader(io.StringIO(source("exoplanet_hosts.csv"))))
    host_hip = {e["hostname"]: int(e["hip_name"].split()[1]) for e in exo}
    gaia_hip = {e["gaia_dr3_id"].split()[-1]: int(e["hip_name"].split()[1]) for e in exo if e["gaia_dr3_id"]}

    def hip_of(id1, id2):
        s = id1.replace(" ", "").upper()
        m = re.fullmatch(r"HD(\d+)[A-Z]?", s)  # 'HD4614A': one star of a pair, the pair's Hipparcos entry
        if m:
            return hd_hip.get(int(m[1]))
        for pre in ("HIP", "HIC"):  # the Hipparcos Input Catalogue keeps the Hipparcos number
            if s.startswith(pre) and s[len(pre):].isdigit():
                return int(s[len(pre):])
        for name in (id1, id2):
            g = gj(name)
            if g and GJ_ALIAS.get(g, g) in host_hip:
                return host_hip[GJ_ALIAS.get(g, g)]
            m = re.fullmatch(r"Gaia DR[23] (\d+)", name.strip())
            if m and m[1] in gaia_hip:  # a DR2 id kept in DR3, as the archive's DR3 id shows
                return gaia_hip[m[1]]
        return None

    best, unplaced, outside = {}, set(), set()
    for r in csv.DictReader(io.StringIO(source("jmdc.csv"))):
        try:
            ld, e = float(r["LD_DIAM"]), float(r["E_LD_DIAM"])
        except ValueError:
            continue
        if ld <= 0 or e <= 0 or r["SINPE"].strip().lower() in ("1", "true", "t"):
            continue
        hip = hip_of(r["ID1"], r["ID2"])
        if hip is None:
            unplaced.add(r["ID1"].strip())
            continue
        if hip not in atlas:
            outside.add(hip)
            continue
        bib = r["BIBCODE"].strip()
        key = (e / ld, -year(bib))
        if hip not in best or key < best[hip][0]:
            best[hip] = (key, round(ld, 4), round(e, 4), bib)

    hand = {}
    for r in csv.DictReader(HAND.open()):
        hand[int(r["id"].split()[-1])] = [float(r["radius_rsun"]), r["ref"], r["cite"], r["note"]]

    out = {"jmdc": {str(h): list(v[1:]) for h, v in sorted(best.items())},
           "paper": {str(h): v for h, v in sorted(hand.items())}}
    OUT.write_text(json.dumps(out, separators=(",", ":")) + "\n")
    print(f"{OUT.relative_to(ROOT)}: {len(best)} stars from JMDC, {len(hand)} by hand; "
          f"{len(unplaced)} JMDC names not placed, {len(outside)} placed stars not in the atlas")

    if "--report" in sys.argv:
        def computed(r):
            _, _, rel, T, d, M, bad = r
            if M is None or T is None: return "no colour or brightness"
            if not SIZE_T[0] <= T <= SIZE_T[1]: return f"T {T:.0f} K"
            if rel > SIZE_REL: return f"distance within {rel:.0%}"
            if d > SIZE_PC: return "too far"
            if bad: return "unreliable"
            return None

        names = json.loads(NAMES.read_text())
        named = {}
        for n in names:
            if n.get("hip") and n["source"].startswith("IAU"):
                named.setdefault(n["hip"], n["label"])
        vmag = dict(con.sql("select hip, v_mag from cards where hip is not null").fetchall())
        bright = sorted((h for h in named if h in atlas), key=lambda h: vmag.get(h) or 99)[:300]
        print("\nnamed bright stars the sheet cannot size itself:")
        for h in bright:
            why = computed(atlas[h])
            if not why: continue
            rel = atlas[h][2]
            got = ("JMDC" if h in best and rel <= SIZE_REL else "") or ("hand" if h in hand else "") or "NONE"
            extra = f"  θ {best[h][1]} mas" if h in best else ""
            print(f"  {named[h]:<22} HIP {h:<7} V {vmag.get(h):5.2f}  {why:<24} -> {got}{extra}")
        print("\nunplaced JMDC names:", ", ".join(sorted(unplaced)))


if __name__ == "__main__":
    main()
