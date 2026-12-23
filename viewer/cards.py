"""PROTOTYPE (ticket #10, throwaway). Card and search server for the look prototype.

Run from pipeline/:  uv run ../viewer/cards.py      (port 5178; Vite proxies /api to it)
                     uv run ../viewer/cards.py --build   (build the files, then exit)
ATLAS_DATA sets the data folder (default data/), ATLAS_LOOK the look folder (default <data>/look),
ATLAS_CARDS_PORT the port, ATLAS_TILES the tiles (default <data>/tiles). server/serve.py, the production server,
imports open_atlas() from here.

  /api/card?row=N     every published and derived value of the star at row N of data/look/stars.bin
  /api/search?q=...   up to 10 suggestions: names, Bayer and Flamsteed, HIP, HD, Gaia DR4 ids
  &rows=tiles         #100: the rows are in tile order, as the viewer knows them with ?stars=tiles: the cards are still
                      kept by row of stars.bin, and the row maps of the tiles' current build translate both ways. A Gaia
                      DR4 id of a star new in 1.4 (no card here) is found in the build's short cards (#99)
                      A card says the star's row in the other order too, file_row or tile_row, for the atlas switch

First run builds data/look/cards/ (the stars with a row column, small row groups, so one row
reads fast) and data/look/names.json from the lists in data/look/sources (fetched if missing):
the IAU Catalog of Star Names (exopla.net page) and Hipparcos Tables 2, 4, 5 and 6 (VizieR, CfA mirror).
names.json is not rebuilt when a source or this file changes:  uv run ../viewer/cards.py --names  rebuilds it,
and a running card server reads it once, at its start.
Row order must match export.py: stars.parquet in file order, nothing else (the naked-eye stars are
in that file since ticket #15).
"""
import gzip
import html.parser
import json
import math
import mmap
import os
import pathlib
import re
import struct
import sys
import threading
import types
import unicodedata
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import duckdb

ROOT = pathlib.Path(__file__).resolve().parents[1]
DATA = pathlib.Path(os.environ.get("ATLAS_DATA") or ROOT / "data").resolve()
LOOK = pathlib.Path(os.environ.get("ATLAS_LOOK") or DATA / "look").resolve()
SRC = LOOK / "sources"
STARS = DATA / "stars" / "stars.parquet"
EXTRA = DATA / "stars" / "naked_eye_unmeasured.parquet"  # only for why a naked-eye star is not drawn
SUMMARY = DATA / "stars" / "summary.json"
QUERY_MAX = 100  # characters of a search; longer is refused
CANDIDATES = 3000  # names ranked for one search: more than any one letter matches (v: 2,375), so Vega is not cut for its place in the alphabet
CARDS = LOOK / "cards"  # a folder of parquet files
NAMES = LOOK / "names.json"
PORT = int(os.environ.get("ATLAS_CARDS_PORT") or 5178)
TILES = pathlib.Path(os.environ.get("ATLAS_TILES") or DATA / "tiles").resolve()
# #99: 1.4's metallicity and age for the sheet, by row (pipeline/value_maps.py today); without the file cards have neither
CARD_VALUES = pathlib.Path(os.environ.get("ATLAS_VALUES") or DATA / "maps-1.4" / "today").resolve() / "card-values.parquet"

URLS = {
    "iau-csn.html": "https://exopla.net/star-names/modern-iau-star-names/",
    "ident2.doc.gz": "https://vizier.cfa.harvard.edu/ftp/cats/I/239/version_cd/tables/ident2.doc.gz",
    "ident4.doc.gz": "https://vizier.cfa.harvard.edu/ftp/cats/I/239/version_cd/tables/ident4.doc.gz",
    "ident5.doc.gz": "https://vizier.cfa.harvard.edu/ftp/cats/I/239/version_cd/tables/ident5.doc.gz",
    "ident6.doc.gz": "https://vizier.cfa.harvard.edu/ftp/cats/I/239/version_cd/tables/ident6.doc.gz",
}

GREEK = {
    "alf": ("α", "alpha"), "bet": ("β", "beta"), "gam": ("γ", "gamma"), "del": ("δ", "delta"),
    "eps": ("ε", "epsilon"), "zet": ("ζ", "zeta"), "eta": ("η", "eta"), "tet": ("θ", "theta"),
    "iot": ("ι", "iota"), "kap": ("κ", "kappa"), "lam": ("λ", "lambda"), "mu": ("μ", "mu"),
    "nu": ("ν", "nu"), "ksi": ("ξ", "xi"), "omi": ("ο", "omicron"), "pi": ("π", "pi"),
    "rho": ("ρ", "rho"), "sig": ("σ", "sigma"), "tau": ("τ", "tau"), "ups": ("υ", "upsilon"),
    "phi": ("φ", "phi"), "chi": ("χ", "chi"), "psi": ("ψ", "psi"), "ome": ("ω", "omega"),
}
GREEK_CHAR = {v[0]: v[1] for v in GREEK.values()} | {"ϵ": "epsilon", "ϕ": "phi", "µ": "mu", "ϑ": "theta", "ς": "sigma"}
SUP = str.maketrans("⁰¹²³⁴⁵⁶⁷⁸⁹", "0123456789")
TO_SUP = str.maketrans("0123456789", "⁰¹²³⁴⁵⁶⁷⁸⁹")

# the 88 constellations: abbreviation, name, genitive
CONST = """And Andromeda Andromedae|Ant Antlia Antliae|Aps Apus Apodis|Aqr Aquarius Aquarii|Aql Aquila Aquilae|
Ara Ara Arae|Ari Aries Arietis|Aur Auriga Aurigae|Boo Boötes Boötis|Cae Caelum Caeli|Cam Camelopardalis Camelopardalis|
Cnc Cancer Cancri|CVn Canes_Venatici Canum_Venaticorum|CMa Canis_Major Canis_Majoris|CMi Canis_Minor Canis_Minoris|
Cap Capricornus Capricorni|Car Carina Carinae|Cas Cassiopeia Cassiopeiae|Cen Centaurus Centauri|Cep Cepheus Cephei|
Cet Cetus Ceti|Cha Chamaeleon Chamaeleontis|Cir Circinus Circini|Col Columba Columbae|Com Coma_Berenices Comae_Berenices|
CrA Corona_Australis Coronae_Australis|CrB Corona_Borealis Coronae_Borealis|Crv Corvus Corvi|Crt Crater Crateris|
Cru Crux Crucis|Cyg Cygnus Cygni|Del Delphinus Delphini|Dor Dorado Doradus|Dra Draco Draconis|Equ Equuleus Equulei|
Eri Eridanus Eridani|For Fornax Fornacis|Gem Gemini Geminorum|Gru Grus Gruis|Her Hercules Herculis|Hor Horologium Horologii|
Hya Hydra Hydrae|Hyi Hydrus Hydri|Ind Indus Indi|Lac Lacerta Lacertae|Leo Leo Leonis|LMi Leo_Minor Leonis_Minoris|
Lep Lepus Leporis|Lib Libra Librae|Lup Lupus Lupi|Lyn Lynx Lyncis|Lyr Lyra Lyrae|Men Mensa Mensae|Mic Microscopium Microscopii|
Mon Monoceros Monocerotis|Mus Musca Muscae|Nor Norma Normae|Oct Octans Octantis|Oph Ophiuchus Ophiuchi|Ori Orion Orionis|
Pav Pavo Pavonis|Peg Pegasus Pegasi|Per Perseus Persei|Phe Phoenix Phoenicis|Pic Pictor Pictoris|Psc Pisces Piscium|
PsA Piscis_Austrinus Piscis_Austrini|Pup Puppis Puppis|Pyx Pyxis Pyxidis|Ret Reticulum Reticuli|Sge Sagitta Sagittae|
Sgr Sagittarius Sagittarii|Sco Scorpius Scorpii|Scl Sculptor Sculptoris|Sct Scutum Scuti|Ser Serpens Serpentis|
Sex Sextans Sextantis|Tau Taurus Tauri|Tel Telescopium Telescopii|Tri Triangulum Trianguli|TrA Triangulum_Australe Trianguli_Australis|
Tuc Tucana Tucanae|UMa Ursa_Major Ursae_Majoris|UMi Ursa_Minor Ursae_Minoris|Vel Vela Velorum|Vir Virgo Virginis|
Vol Volans Volantis|Vul Vulpecula Vulpeculae"""
CONSTELLATIONS = {}
for part in CONST.replace("\n", "").split("|"):
    a, n, g = part.split()
    CONSTELLATIONS[a.lower()] = (a, n.replace("_", " "), g.replace("_", " "))


def plain(s: str) -> str:
    s = "".join(GREEK_CHAR.get(c, c) + (" " if c in GREEK_CHAR else "") for c in s)
    s = unicodedata.normalize("NFKD", s.translate(SUP))
    return "".join(c for c in s if not unicodedata.combining(c)).lower()


_PHRASES = sorted(((plain(v), k) for k, (a, n, g) in CONSTELLATIONS.items() for v in (n, g)), key=lambda t: -len(t[0]))


def norm(s: str) -> str:
    """'Alpha Centauri', 'α Cen', 'alpha-cen' all become 'alphacen'."""
    words = re.sub(r"[^a-z0-9]+", " ", plain(s)).split()
    if len(words) > 1:  # 'gam And', 'alp Cen': Greek abbreviations before a constellation
        words = [GREEK[w][1] if w in GREEK else "alpha" if w == "alp" else w for w in words[:-1]] + words[-1:]
    s = " " + " ".join(words) + " "
    for phrase, abbr in _PHRASES:
        s = s.replace(" " + re.sub(r"[^a-z0-9]+", " ", phrase).strip() + " ", " " + abbr + " ")
    return re.sub(r"[^a-z0-9]", "", s)


# ---------- sources ----------
def fetch_sources():
    SRC.mkdir(parents=True, exist_ok=True)
    for f, url in URLS.items():
        if not (SRC / f).exists():
            print("fetching", url)
            req = urllib.request.Request(url, headers={"User-Agent": "milkywayatlas"})
            (SRC / f).write_bytes(urllib.request.urlopen(req, timeout=60).read())


class _Table(html.parser.HTMLParser):
    def __init__(self):
        super().__init__()
        self.rows, self.row, self.cell, self.in_row, self.in_cell = [], None, "", False, False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "tr" and (a.get("id") or "").startswith("table_2_row_"):
            self.in_row, self.row = True, []
        elif tag == "td" and self.in_row:
            self.in_cell, self.cell = True, ""

    def handle_endtag(self, tag):
        if tag == "td" and self.in_cell:
            self.row.append(self.cell.strip())
            self.in_cell = False
        elif tag == "tr" and self.in_row:
            self.rows.append(self.row)
            self.in_row = False

    def handle_data(self, d):
        if self.in_cell:
            self.cell += d


def read_ident(name):
    out = []
    for line in gzip.open(SRC / name, "rt", encoding="latin-1"):
        if "|" in line:
            a, b = line.split("|")[:2]
            out.append((a.strip(), b.strip()))
    return out


def bayer(desig: str):
    """'gam01_And' -> ('γ¹ And', keys); '61_Cyg_A' -> ('61 Cyg A', keys)."""
    d = desig.replace(".", "").replace(" ", "")
    m = re.fullmatch(r"(?:([a-zA-Z]{1,3})(\d{2})?|(\d+))_([A-Za-z]{3})(?:_([A-Z]))?", d)
    if not m:
        return None
    letter, num, flam, con, comp = m.groups()
    con = CONSTELLATIONS[con.lower()]
    comp = comp or ""
    if flam:
        label = f"{flam} {con[0]}" + (f" {comp}" if comp else "")
        keys = {f"{flam}{con[0]}{comp}".lower(), f"{flam}{con[0]}".lower()}
        long = f"{flam} {con[2]}" + (f" {comp}" if comp else "")
    else:
        n = str(int(num)) if num else ""
        g = GREEK.get(letter.lower())
        sym, word = (g if g else (letter, letter))
        label = f"{sym}{n.translate(TO_SUP)} {con[0]}" + (f" {comp}" if comp else "")
        keys = {f"{word}{n}{con[0]}{comp}".lower(), f"{word}{con[0]}{comp}".lower(), f"{word}{n}{con[0]}".lower(), f"{word}{con[0]}".lower()}
        long = f"{word.capitalize() if g else letter}{n.translate(TO_SUP)} {con[2]}" + (f" {comp}" if comp else "")
    return label, long, keys


def variable(desig: str):
    """'R_Dor' -> ('R Dor', 'R Doradus'); 'LMC_V213' -> ('LMC V213', None). None for anything else."""
    m = re.fullmatch(r"([A-Z]{1,2}|V\d+)_([A-Za-z]{3})", desig)
    if m and m[2].lower() in CONSTELLATIONS:
        con = CONSTELLATIONS[m[2].lower()]
        return f"{m[1]} {con[0]}", f"{m[1]} {con[2]}"
    m = re.fullmatch(r"([LS]MC)_(V\d+)", desig)
    return (f"{m[1]} {m[2]}", None) if m else None


def build_names():
    fetch_sources()
    p = _Table()
    p.feed((SRC / "iau-csn.html").read_text(encoding="utf-8"))
    entries = []  # {label, sub, keys, hip, source}
    for r in p.rows:
        if len(r) < 7:
            continue
        name, desig, hip, bay = r[0], r[2], r[3], r[4]
        hip = int(hip) if hip.isdigit() else None
        entries.append({"label": name, "hip": hip, "source": "IAU Catalog of Star Names", "id": desig or None,
                        "keys": sorted({norm(name)}), "bayer": bay or None})
    iau_hips = {e["hip"] for e in entries if e["hip"]}
    for name, hip in read_ident("ident6.doc.gz"):
        if hip.isdigit():
            entries.append({"label": name, "hip": int(hip), "source": "Hipparcos Catalogue, Table 6 (common names)",
                            "keys": [norm(name)], "informal": int(hip) in iau_hips})
    bad = 0
    for desig, hip in read_ident("ident4.doc.gz"):
        b = bayer(desig)
        if not b or not hip.isdigit():
            bad += 1
            continue
        label, long, keys = b
        entries.append({"label": label, "long": long, "hip": int(hip), "source": "Hipparcos Catalogue, Table 4 (Bayer and Flamsteed)",
                        "id": desig, "keys": sorted(keys)})
    # the names of variable stars: R Doradus, RR Lyrae, V645 Centauri. A Bayer letter in this table is left to Table 4
    have = {(e["label"], e["hip"]) for e in entries}
    for desig, hip in read_ident("ident5.doc.gz"):
        v = variable(desig)
        if not v or not hip.isdigit():
            bad += not bayer(desig)
            continue
        label, long = v
        if (label, int(hip)) not in have:  # 'P Cyg' is in both tables
            entries.append({"label": label, "long": long, "hip": int(hip), "source": "Hipparcos Catalogue, Table 5 (variable star names)",
                            "id": desig, "keys": [norm(label)]})
    NAMES.write_text(json.dumps(entries, ensure_ascii=False))
    print(f"{len(entries):,} names, {bad} designations not read")


# ---------- #100: rows in tile order ----------
class RowMap:
    """The row maps of the tiles' current build, uint32 a star, read from the files as they are, not into memory.
    to-tile.bin takes a row of stars.bin to tile order (0xffffffff: not drawn). The other way, a build of today's
    stars alone (pipeline/build_tiles.py) has to-file.bin, a row for each; a build of 1.4's two layers
    (pipeline/build_layers.py) has tile-file.bin, sorted pairs (row in tile order, row of stars.bin) for today's stars
    only, and every other star in it is new, with a short card and no row here (#99)."""

    def __init__(self, folder: pathlib.Path, count: int):
        pointer = json.loads((folder / "tiles.json").read_text())
        self.build = pointer["build"]
        if not re.fullmatch(r"stars-[0-9a-f]{16}", self.build):
            raise ValueError("tiles.json names no build")
        rows = folder / self.build / "rows"
        self._folder, self._trees = folder, None
        self.tree_names = pointer.get("trees") or ["v"]
        self.layers = {k: v.get("layer", k) for k, v in pointer.get("layers", {}).items()}
        self._files = []
        self.to_tile = self._map(rows / "to-tile.bin")
        if len(self.to_tile) != count:
            raise ValueError(f"to-tile.bin of {self.build} is for {len(self.to_tile):,} stars, the cards for {count:,}")
        if (rows / "tile-file.bin").exists():
            self._pairs = self._map(rows / "tile-file.bin")
            self.to_file = None
            self.rows = sum(t["stars"] for t in pointer.get("layers", {}).values()) or pointer["stars"]
        else:
            self.to_file = self._map(rows / "to-file.bin")
            if len(self.to_file) != count:
                raise ValueError(f"to-file.bin of {self.build} is for {len(self.to_file):,} stars, the cards for {count:,}")
            self.rows = count

    def _map(self, path):
        f = open(path, "rb")
        self._files.append(f)
        return memoryview(mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ)).cast("I")

    def file_of(self, row: int):
        """The row of stars.bin of a row in tile order; None for a star that has none (new in 1.4)."""
        if not 0 <= row < self.rows:
            raise ValueError("row outside the atlas")
        if self.to_file is not None:
            return self.to_file[row]
        lo, hi = 0, len(self._pairs) // 2
        while lo < hi:
            m = (lo + hi) // 2
            if self._pairs[2 * m] < row:
                lo = m + 1
            else:
                hi = m
        return self._pairs[2 * lo + 1] if lo < len(self._pairs) // 2 and self._pairs[2 * lo] == row else None

    def find_id(self, sid: int):
        """(tree, row in tile order) of a Gaia DR4 id in this build's short cards; None when it is not there, or the
        build has no short cards (#99)."""
        if self._trees is None:
            build = self._folder / self.build
            names = [n for n in self.tree_names if (build / n / "index.bin").exists()]
            self._trees = [(n, read_tree_index(build / n / "index.bin")) for n in names]
            if not any((build / n / "r.c").exists() for n in names):
                self._trees = []
        return find_in_tiles(self._folder / self.build, self._trees, sid) if self._trees else None

    def tile_of(self, row: int):
        """The row in tile order of a row of stars.bin; None when it is not drawn."""
        t = self.to_tile[row]
        return None if t == 0xFFFFFFFF else t


# ---------- #99: a star new in 1.4 found by its Gaia DR4 id in the tiles ----------
# A Gaia DR4 id carries the star's HEALPix pixel (level 12, nested, ICRS) in its top bits, so its direction on the sky
# is known to about an arcminute. Only the tiles whose cubes the line from the Sun in that direction passes through
# are read: their short cards (<tree>/<tile>.c, 12 bytes a star in the tile's order, the id first) are searched for it.
_JRLL = (2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4)
_JPLL = (1, 3, 5, 7, 0, 2, 4, 6, 1, 3, 5, 7)
# ICRS to galactic (the Hipparcos matrix): x toward the galactic centre, z toward the north galactic pole
_GAL = ((-0.0548755604, -0.8734370902, -0.4838350155), (0.4941094279, -0.4448296300, 0.7469822445),
        (-0.8676661490, -0.1980763734, 0.4559837762))


def gaia_direction(sid: int):
    """The unit vector, galactic, of the HEALPix level-12 pixel a Gaia DR4 id names."""
    nside = 4096
    ipix = sid >> 35
    npface = nside * nside
    face, ip = divmod(ipix, npface)
    ix = iy = 0
    for i in range(12):
        ix |= ((ip >> (2 * i)) & 1) << i
        iy |= ((ip >> (2 * i + 1)) & 1) << i
    jr = _JRLL[face] * nside - ix - iy - 1
    if jr < nside:
        nr, z, kshift = jr, 1 - jr * jr / (3 * npface), 0
    elif jr > 3 * nside:
        nr = 4 * nside - jr
        z, kshift = nr * nr / (3 * npface) - 1, 0
    else:
        nr, z, kshift = nside, (2 * nside - jr) * 2 / (3 * nside), (jr - nside) & 1
    jp = (_JPLL[face] * nr + ix - iy + 1 + kshift) / 2
    if jp > 4 * nside:
        jp -= 4 * nside
    if jp < 1:
        jp += 4 * nside
    phi = (jp - (kshift + 1) * 0.5) * (math.pi / 2 / nr)
    s = math.sqrt(max(0.0, 1 - z * z))
    e = (s * math.cos(phi), s * math.sin(phi), z)
    return tuple(r[0] * e[0] + r[1] * e[1] + r[2] * e[2] for r in _GAL)


def read_tree_index(path: pathlib.Path):
    """A tree's tiles from its index.bin (pipeline/build_tiles.py): (path, first row, stars, centre, half) each."""
    b = path.read_bytes()
    if b[:4] != b"MWTI":
        raise ValueError(f"{path} is not a tile index")
    head, tb, _pb, nt = struct.unpack_from("<4I", b, 8)
    first_row, = struct.unpack_from("<Q", b, 40)
    lo, side = struct.unpack_from("<3f", b, 48), struct.unpack_from("<f", b, 60)[0]
    tiles, row = [], first_row
    for i in range(nt):
        o = head + i * tb
        parent, octant = struct.unpack_from("<IB", b, o)
        count, = struct.unpack_from("<I", b, o + 8)
        if parent == 0xFFFFFFFF:
            half = side / 2
            centre, name = tuple(v + half for v in lo), "r"
        else:
            p = tiles[parent]
            half = p[4] / 2
            centre = tuple(p[3][k] + (half if octant >> k & 1 else -half) for k in range(3))
            name = p[0] + str(octant)
        tiles.append((name, row, count, centre, half))
        row += count
    return tiles


def find_in_tiles(build: pathlib.Path, trees, sid: int):
    """(tree, row in tile order) of the star with this Gaia DR4 id in a build's short cards, or None.
    trees: (name, tiles) as read_tree_index gives them."""
    u = gaia_direction(sid)
    key = struct.pack("<Q", sid)
    for name, tiles in trees:
        for path, row, count, c, half in tiles:
            if not count:
                continue
            d = c[0] * u[0] + c[1] * u[1] + c[2] * u[2]
            s = max(0.0, d)
            off = math.dist(c, (s * u[0], s * u[1], s * u[2]))
            if off > half * 1.7321 + 0.001 * abs(d) + 1:  # the line misses the cube, with an arcminute to spare
                continue
            data = (build / name / f"{path}.c").read_bytes()
            at = data.find(key)
            while at >= 0:
                if at % 12 == 0:
                    return name, row + at // 12
                at = data.find(key, at + 1)
    return None


class NoTiles(Exception):
    """Rows in tile order were asked for, and there are no tiles."""


def open_rows(folder: pathlib.Path, count: int):
    """The row maps, or None when there are no tiles."""
    if not (folder / "tiles.json").exists():
        return None
    return RowMap(folder, count)


# ---------- the stars, one row fast ----------
CARD_PART = 4_000_000  # rows a file: written in parts, no global sort


def build_cards(con):
    n_stars = con.sql(f"select count(*) from '{STARS}'").fetchall()[0][0]
    print("building", CARDS, "(once, a few minutes)")
    tmp = CARDS.with_suffix(".tmp")
    tmp.mkdir(exist_ok=True)
    # row = file row of stars.parquet = row of stars.bin; each part keeps file order
    for i, lo in enumerate(range(0, n_stars, CARD_PART)):
        con.execute(f"""
            copy (select file_row_number as row, * exclude (file_row_number)
                  from read_parquet('{STARS}', file_row_number = true)
                  where file_row_number >= {lo} and file_row_number < {lo + CARD_PART})
            to '{tmp / f"{i}.parquet"}' (format parquet, row_group_size 8192, compression zstd)
        """)
        print(f"  part {i}: rows {lo:,} to {min(lo + CARD_PART, n_stars) - 1:,}")
    tmp.rename(CARDS)


def open_atlas(memory_limit="6GB", threads=None):
    """Load the names and indexes once; returns card(row), search(text), summary() and count.

    Every query that takes a visitor's value is parameterised. A row outside the atlas or a search
    longer than QUERY_MAX raises ValueError, which a server answers with 400."""
    if not NAMES.exists():
        build_names()
    con = duckdb.connect()
    con.execute(f"SET memory_limit='{memory_limit}'")
    if threads:
        con.execute(f"SET threads={int(threads)}")
    con.execute("SET parquet_metadata_cache = true")  # the footer of 1,900 row groups is the slow part of one card
    if not CARDS.exists():
        build_cards(con)
    con.execute(f"create view cards as select * from read_parquet('{CARDS}/*.parquet', union_by_name = true)")
    values = CARD_VALUES.exists()
    if values:
        con.execute(f"create view card_values as select * from read_parquet('{CARD_VALUES}')")
    names = json.loads(NAMES.read_text())

    # which row each Hipparcos number lands on, and why the others are not drawn
    hip_row = dict(con.sql("select hip, row from cards where hip is not null").fetchall())
    # #70: one short reason per star, and the facts that are known, so its card can open without a placement
    hip_why, hip_facts = {}, {}
    for hip, x, plx, v, hv, sp, ra, dec, hplx, hplx_e in con.sql(
            f"select hip, x, parallax_used, v_mag, hip_vmag, hip_sptype, coalesce(hip_ra, ra), coalesce(hip_dec, dec), hip_plx, hip_e_plx from '{EXTRA}'").fetchall():
        if hip not in hip_row:
            hip_why[hip] = "No measured distance" if not plx or plx <= 0 else "Distance too unsure to place" if x is None else "Not matched to a star in the atlas"
            hip_facts[hip] = {k: val for k, val in (("v_mag", v if v is not None else hv), ("sptype", sp), ("ra", ra), ("dec", dec),
                                                    ("parallax", hplx), ("parallax_error", hplx_e)) if val is not None}
    hd_hip = {int(a): int(b) for a, b in read_ident("ident2.doc.gz") if a.isdigit() and b.isdigit()}
    vmag = dict(con.sql("select row, v_mag from cards where hip is not null").fetchall())
    # names by Hipparcos number, for the card
    by_hip = {}
    for e in names:
        if e["hip"]:
            by_hip.setdefault(e["hip"], []).append(e)
    key_index = []  # (key, entry)
    for e in names:
        for k in e["keys"]:
            if k:
                key_index.append((k, e))
    key_index.sort(key=lambda t: t[0])
    summary = json.loads(SUMMARY.read_text())
    count = json.loads((LOOK / "meta.json").read_text())["count"]
    try:
        rowmap = open_rows(TILES, count)
    except (OSError, ValueError) as e:  # tiles of other stars, or half there: the atlas runs without them
        print(f"tiles in {TILES} not used: {e}", file=sys.stderr)
        rowmap = None
    lock = threading.Lock()

    def q(sql, *args):
        with lock:
            cur = con.cursor()
        return cur.execute(sql, list(args)).fetchall(), [d[0] for d in cur.description]

    def tiled():
        if rowmap is None:
            raise NoTiles("no tiles here")
        return rowmap

    def card(row, tiles=False):
        """The card of a row of stars.bin, or with tiles of a row in tile order (it says so in its row)."""
        row = int(row)
        if tiles:
            f = tiled().file_of(row)
            rec = card(f) if f is not None else None
            if rec:
                rec["row"], rec["file_row"] = row, f
            return rec
        if not 0 <= row < count:
            raise ValueError("row outside the atlas")
        rows, cols = q("select * from cards where row = ?", row)
        if not rows:
            return None
        rec = {c: v for c, v in zip(cols, rows[0]) if v is not None}
        if values:  # mh, mh_from, age, age_lo, age_hi, where Gaia DR4 has them
            vr, vc = q("select * exclude (row) from card_values where row = ?", row)
            if vr:
                rec.update({c: v for c, v in zip(vc, vr[0]) if v is not None})
        if "source_id" in rec:
            rec["source_id"] = str(rec["source_id"])  # beyond 2^53: a JSON number would round it
        if rowmap is not None and "tile_row" not in rec:  # the atlas switch carries a star between stars.bin and the tiles
            t = rowmap.tile_of(row)
            if t is not None:
                rec["tile_row"] = t
        hip = rec.get("hip")
        rec["names"] = [{k: e[k] for k in ("label", "long", "source", "id", "informal") if e.get(k)} for e in by_hip.get(hip, [])] if hip else []
        return rec

    def hit(e, why_key=None):
        hip = e.get("hip")
        row = hip_row.get(hip) if hip else None
        iau = next((x for x in by_hip.get(hip, []) if x["source"].startswith("IAU")), None) if hip else None
        label = iau["label"] if iau else e["label"]  # the proper name leads; what was typed follows
        out = {"label": label, "source": e["source"], "hip": hip, "row": row}
        first = [e.get("long") or e["label"]] if label != e["label"] else ([e["long"]] if e.get("long") else [])
        others = first + list(dict.fromkeys(x["label"] for x in by_hip.get(hip, []) if x["label"] not in (label, e["label"])))[:3] if hip else first
        out["also"] = others
        if row is None:
            out["why"] = hip_why.get(hip) or ("Not matched to a star in the atlas" if not hip else "No reliable distance")
            out["unplaced"] = True
            if hip in hip_facts:
                out["facts"] = hip_facts[hip]
            if e.get("id"):
                out["id"] = e["id"]
        out["mag"] = vmag.get(row) if row is not None else None
        return out

    def search(text, tiles=False):
        """Up to 10 suggestions; with tiles their rows are in tile order."""
        if not tiles:
            return find(text)
        m = tiled()
        out = []
        for h in find(text):
            if h.get("row") is not None:
                t = m.tile_of(h["row"])
                h = {**h, "row": t} if t is not None else {**h, "row": None, "unplaced": True, "why": "Not drawn in this build"}
            out.append(h)
        # #99: a Gaia DR4 id with no row here may be a star new in 1.4, which only the tiles' short cards know
        g = re.fullmatch(r"(?i)\s*(gaia\s*dr4\s*)?(\d{6,19})\s*", text)
        if g and not any(h.get("row") is not None for h in out) and int(g.group(2)) < 2**63:
            got = m.find_id(int(g.group(2)))
            if got:
                tree, row = got
                return [{"label": f"Gaia DR4 {int(g.group(2))}", "source": "Gaia DR4 source id", "row": row,
                         "long": m.layers.get(tree, tree), "also": []}]
        return out

    def find(text):
        if len(text) > QUERY_MAX:
            raise ValueError("search too long")
        t = text.strip()
        if not t:
            return []
        out = []
        if norm(t) in ("sun", "sol", "thesun"):
            out.append({"label": "Sun", "sun": True, "why": "The atlas's origin"})
        m = re.fullmatch(r"(?i)\s*hip\s*(\d+)\s*", t)
        if m:
            h = int(m.group(1))
            out.append(hit({"label": f"HIP {h}", "hip": h, "source": "Hipparcos number"}))
            return out
        m = re.fullmatch(r"(?i)\s*hd\s*(\d+)\s*", t)
        if m:
            d = int(m.group(1))
            h = hd_hip.get(d)
            if h:
                out.append(hit({"label": f"HD {d}", "hip": h, "source": "Henry Draper number, through Hipparcos Table 2"}))
            else:
                out.append({"label": f"HD {d}", "why": "No Hipparcos star has this HD number"})
            return out
        m = re.fullmatch(r"(?i)\s*(gaia\s*(dr\d)\s*)?(\d{6,})\s*", t)
        if m:
            rel, sid = (m.group(2) or "dr4").lower(), int(m.group(3))
            if sid >= 2**63:  # no Gaia id is this long, and DuckDB's BIGINT would refuse it
                return [{"label": t, "why": "No star in the atlas has this Gaia DR4 id"}]
            if rel != "dr4":
                return [{"label": t, "why": f"A Gaia {rel.upper()} id: the atlas keeps only DR4 ids"}]
            rows, _ = q("select row, v_mag from cards where source_id = ?", sid)
            if rows:
                return [{"label": f"Gaia DR4 {sid}", "source": "Gaia DR4 source id", "row": rows[0][0], "mag": rows[0][1], "also": []}]
            return [{"label": f"Gaia DR4 {sid}", "why": "No star in the atlas has this Gaia DR4 id"}]
        k = norm(t)
        if not k:
            return out
        variants = [k]
        # a half-typed constellation at the end: "alpha cent" -> "alphacen"
        words = re.sub(r"[^a-z0-9]+", " ", plain(t)).split()
        if len(words) > 1 and len(words[-1]) >= 3:
            for phrase, abbr in _PHRASES:
                if phrase.startswith(words[-1]):
                    variants.append(norm(" ".join(words[:-1])) + abbr)
                    break
        import bisect
        seen, cand = set(), []
        for v in variants:
            i = bisect.bisect_left(key_index, (v,))
            while i < len(key_index) and key_index[i][0].startswith(v) and len(cand) < CANDIDATES:
                key, e = key_index[i]
                ident = (e.get("hip"), e["label"])
                if ident not in seen:
                    seen.add(ident)
                    cand.append((key != v, e))
                i += 1
        # exact first, then IAU names, then brighter
        def rank(c):
            exact_miss, e = c
            row = hip_row.get(e.get("hip"))
            mag = vmag.get(row) if row is not None else 99
            return (exact_miss, e["source"] != "IAU Catalog of Star Names", bool(e.get("informal")), mag if mag is not None else 99)
        cand.sort(key=rank)
        hips = set()
        for _, e in cand:
            h = e.get("hip")
            if h and h in hips:
                continue
            if h:
                hips.add(h)
            out.append(hit(e))
            if len(out) >= 10:
                break
        return out

    left_out = {
        "no_positive_parallax": summary.get("left_out_no_positive_parallax"),
        "beyond_25_kpc": summary.get("left_out_beyond_25_kpc"),
        "naked_eye_neither": summary.get("naked_eye_neither"),
    }

    return types.SimpleNamespace(card=card, search=search, count=count, names=len(names), hips=len(hip_row), rowmap=rowmap,
                                 summary=lambda: {"left_out": left_out, "stars": summary.get("stars")})


def finite(v):
    # JSON has no Infinity or NaN: an open far end (distance_far_pc) goes out as null
    if isinstance(v, float) and not math.isfinite(v):
        return None
    if isinstance(v, dict):
        return {k: finite(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [finite(x) for x in v]
    return v


def main():
    """The dev card server: make atlas runs it behind Vite."""
    atlas = open_atlas()

    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def send(self, obj, code=200):
            b = json.dumps(finite(obj), ensure_ascii=False, default=float, allow_nan=False).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(b)))
            self.end_headers()
            self.wfile.write(b)

        def do_GET(self):
            u = urllib.parse.urlparse(self.path)
            p = urllib.parse.parse_qs(u.query)
            tiles = p.get("rows", [""])[0] == "tiles"
            try:
                if u.path == "/api/card":
                    c = atlas.card(int(p["row"][0]), tiles)
                    return self.send(c if c else {"error": "no such row"}, 200 if c else 404)
                if u.path == "/api/search":
                    return self.send(atlas.search(p.get("q", [""])[0], tiles))
                if u.path == "/api/summary":
                    return self.send(atlas.summary())
                self.send({"error": "not found"}, 404)
            except NoTiles as ex:
                self.send({"error": str(ex)}, 404)
            except (KeyError, ValueError) as ex:
                self.send({"error": str(ex)}, 400)
            except Exception as ex:  # dev server: show the error
                self.send({"error": repr(ex)}, 500)

    print(f"cards on http://127.0.0.1:{PORT}  ({atlas.names:,} names, {atlas.hips:,} Hipparcos stars placed"
          + (f", rows of the tiles {atlas.rowmap.build})" if atlas.rowmap else ")"))
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()


if __name__ == "__main__":
    if "--names" in sys.argv:
        build_names()
    elif "--build" in sys.argv:
        LOOK.mkdir(parents=True, exist_ok=True)
        if not NAMES.exists():
            build_names()
        c = duckdb.connect()
        c.execute("SET memory_limit='6GB'")
        if not CARDS.exists():
            build_cards(c)
    else:
        main()
