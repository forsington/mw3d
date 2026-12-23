"""Checks for the parts of the server that need no data: uv run test_serve.py"""
import datetime
import json
import math
import pathlib
import tempfile

import serve
import stats

SAFARI = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15"
FIREFOX = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:146.0) Gecko/20100101 Firefox/146.0"
EDGE = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0"


def test_bots():
    for ua in (SAFARI, FIREFOX, EDGE):
        assert not stats.is_bot(ua), ua
    for ua in ("", "Googlebot/2.1 (+http://www.google.com/bot.html)", "curl/8.7.1", "facebookexternalhit/1.1",
               "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2)", "Slackbot-LinkExpanding 1.0",
               "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/143.0.0.0 Safari/537.36"):
        assert stats.is_bot(ua), ua


def test_counts():
    with tempfile.TemporaryDirectory() as d:
        d = pathlib.Path(d)
        day = datetime.date(2026, 12, 20)
        lines = [
            {"m": "GET", "p": "/", "s": 200, "html": 1, "ua": SAFARI, "v": "a"},
            {"m": "GET", "p": "/", "s": 304, "html": 1, "ua": SAFARI, "v": "a"},
            {"m": "GET", "p": "/", "s": 200, "html": 1, "ua": FIREFOX, "v": "b"},
            {"m": "GET", "p": "/", "s": 200, "html": 1, "ua": EDGE, "v": "c", "pf": 1},       # prefetch
            {"m": "GET", "p": "/", "s": 200, "html": 1, "ua": "Googlebot/2.1", "v": "d"},     # crawler
            {"m": "HEAD", "p": "/", "s": 200, "html": 1, "ua": SAFARI, "v": "e"},
            {"m": "GET", "p": "/credits", "s": 200, "html": 1, "ua": SAFARI, "v": "a"},
            {"m": "POST", "p": "/api/enter", "s": 204, "ua": SAFARI, "v": "a"},
            {"m": "POST", "p": "/api/enter", "s": 204, "ua": SAFARI, "v": "a"},
        ]
        (d / f"access-{day}.log").write_text("".join(json.dumps(x) + "\n" for x in lines) + "not json\n")
        days = stats.read_days(d, 30, today=day)
        assert len(days) == 30 and days[0]["day"] == "2026-12-20"
        assert days[0] == {"day": "2026-12-20", "landing": 3, "landing_unique": 2, "entered": 2, "entered_unique": 1}, days[0]
        assert days[1]["landing"] == 0
        assert "2026-12-20" in stats.render(days)


def test_ranges():
    assert serve.parse_range("bytes=0-15", 100) == (0, 15)
    assert serve.parse_range("bytes=90-", 100) == (90, 99)
    assert serve.parse_range("bytes=-10", 100) == (90, 99)
    assert serve.parse_range("bytes=0-999", 100) == (0, 99)
    assert serve.parse_range("bytes=100-", 100) == "bad"
    assert serve.parse_range("bytes=0-1,5-6", 100) is None
    assert serve.parse_range("items=0-1", 100) is None


def test_star_types_served():
    """#67: the Star type file in full, in part (a phone holding the first stars) and unchanged; a 404 without it."""
    import http.client
    import threading
    with tempfile.TemporaryDirectory() as d:
        f = pathlib.Path(d, "star-types.bin")
        f.write_bytes(bytes(range(200)))
        kept, serve.OPTIONAL_FILES = serve.OPTIONAL_FILES, {"/star-types.bin": f, "/star-types.json": pathlib.Path(d, "none.json")}
        srv = serve.Server(("127.0.0.1", 0), serve.make_handler(None, None, serve.AccessLog(None), serve.Visitors(), threading.Semaphore(1)))
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            def get(path, **headers):
                c = http.client.HTTPConnection(*srv.server_address)
                c.request("GET", path, headers=headers)
                r = c.getresponse()
                return r, r.read()
            r, body = get("/star-types.bin")
            assert (r.status, body, r.headers["Cache-Control"]) == (200, f.read_bytes(), "no-cache")
            tag = r.headers["ETag"]
            r, body = get("/star-types.bin", Range="bytes=0-99")
            assert (r.status, body, r.headers["Content-Range"]) == (206, f.read_bytes()[:100], "bytes 0-99/200")
            assert get("/star-types.bin", **{"If-None-Match": tag})[0].status == 304
            assert get("/star-types.json")[0].status == 404
        finally:
            srv.shutdown()
            serve.OPTIONAL_FILES = kept


def test_tiles():
    """#100: the tiles' files (a build's for good, tiles.json revalidated, the row maps not at all), and rows in tile order
    asked of the API, translated through the build's row maps."""
    import http.client
    import struct
    import threading
    import types
    import cards
    with tempfile.TemporaryDirectory() as d:
        d = pathlib.Path(d)
        b = d / "stars-0123456789abcdef"
        (b / "v").mkdir(parents=True)
        (b / "rows").mkdir()
        (d / "tiles.json").write_text(json.dumps({"build": b.name}))
        (b / "v" / "r05.bin").write_bytes(bytes(range(64)))
        (b / "v" / "index.bin").write_bytes(b"MWTI")
        (b / "e").mkdir()
        (b / "e" / "r3.t").write_bytes(bytes(8))             # a second tree's files (#99)
        (b / "e" / "r3.c").write_bytes(bytes(range(36)))     # its short cards, 12 bytes a star
        to_file = [3, 0, 4, 1, 2]                           # tile order -> stars.bin
        to_tile = [to_file.index(r) for r in range(5)]
        (b / "rows" / "to-file.bin").write_bytes(struct.pack("<5I", *to_file))
        (b / "rows" / "to-tile.bin").write_bytes(struct.pack("<5I", *to_tile))
        m = cards.open_rows(d, 5)
        assert list(m.to_file) == to_file and list(m.to_tile) == to_tile and m.build == b.name
        assert cards.open_rows(d / "none", 5) is None
        try:
            cards.open_rows(d, 6)
            raise AssertionError("row maps for other stars were taken")
        except ValueError:
            pass
        # a build of the two layers (#99): today's 5 stars among 9 rows in tile order, the other 4 new, with no row of stars.bin
        two = d / "two"
        (two / b.name / "rows").mkdir(parents=True)
        (two / "tiles.json").write_text(json.dumps({"build": b.name, "trees": ["v", "e"], "layers": {"v": {"stars": 6}, "e": {"stars": 3}}}))
        tile_of = [0, 7, 2, 0xFFFFFFFF, 5]                  # stars.bin -> tile order; row 3 is not drawn
        (two / b.name / "rows" / "to-tile.bin").write_bytes(struct.pack("<5I", *tile_of))
        pairs = sorted((t, f) for f, t in enumerate(tile_of) if t != 0xFFFFFFFF)
        (two / b.name / "rows" / "tile-file.bin").write_bytes(b"".join(struct.pack("<2I", *x) for x in pairs))
        m2 = cards.open_rows(two, 5)
        assert [m2.file_of(r) for r in range(9)] == [0, None, 2, None, None, 4, None, 1, None]
        assert [m2.tile_of(r) for r in range(5)] == [0, 7, 2, None, 5]
        for r in (-1, 9):
            try:
                m2.file_of(r)
                raise AssertionError(f"row {r} was taken")
            except ValueError:
                pass

        asked = []
        def card(row, tiles=False):
            asked.append((row, tiles))
            if tiles and row == 4:
                raise cards.NoTiles()
            return {"row": row}
        atlas = types.SimpleNamespace(card=card, search=lambda q, tiles=False: [{"row": 7 if tiles else 8}])
        kept = serve.TILES
        serve.TILES = d
        srv = serve.Server(("127.0.0.1", 0), serve.make_handler(atlas, None, serve.AccessLog(None), serve.Visitors(), threading.Semaphore(1)))
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            def get(path, **headers):
                c = http.client.HTTPConnection(*srv.server_address)
                c.request("GET", path, headers=headers)
                r = c.getresponse()
                return r, r.read()
            r, body = get("/tiles.json")
            assert (r.status, json.loads(body)["build"], r.headers["Cache-Control"]) == (200, b.name, "no-cache")
            r, body = get(f"/tiles/{b.name}/v/r05.bin", Range="bytes=16-31")
            assert (r.status, body, r.headers["Cache-Control"]) == (206, bytes(range(16, 32)), "public, max-age=31536000, immutable")
            assert get(f"/tiles/{b.name}/v/index.bin")[0].status == 200
            assert get(f"/tiles/{b.name}/e/r3.t")[0].status == 200
            r, body = get(f"/tiles/{b.name}/e/r3.c", Range="bytes=12-23")             # one star's short card
            assert (r.status, body) == (206, bytes(range(12, 24))), (r.status, body)
            for bad in (f"/tiles/{b.name}/rows/to-file.bin", f"/tiles/{b.name}/v/../rows/to-file.bin", f"/tiles/{b.name}/build.json",
                        "/tiles/stars-x/v/r.bin", f"/tiles/{b.name}/v/r8.bin", f"/tiles/{b.name}/v/r9.bin"):
                assert get(bad)[0].status == 404, bad
            assert json.loads(get("/api/card?row=2&rows=tiles")[1]) == {"row": 2} and asked[-1] == (2, True)
            assert json.loads(get("/api/card?row=2")[1]) == {"row": 2} and asked[-1] == (2, False)
            assert get("/api/card?row=4&rows=tiles")[0].status == 404
            assert json.loads(get("/api/search?q=x&rows=tiles")[1]) == [{"row": 7}]
            assert json.loads(get("/api/search?q=x")[1]) == [{"row": 8}]
        finally:
            srv.shutdown()
            serve.TILES = kept


def test_gaia_id_in_tiles():
    """#99: a star new in 1.4 is found by its Gaia DR4 id in the build's short cards, along the line its id points to;
    a tile off that line is not read."""
    import struct
    import cards
    # the direction of an id is the centre of its HEALPix pixel: pixel 0 of level 12 is at RA 45, Dec 0.0093 degrees
    ra, dec = 45, 0.0093
    e = (math.cos(math.radians(dec)) * math.cos(math.radians(ra)), math.cos(math.radians(dec)) * math.sin(math.radians(ra)), math.sin(math.radians(dec)))
    want = tuple(sum(r[k] * e[k] for k in range(3)) for r in cards._GAL)
    assert math.dist(cards.gaia_direction(17), want) < 1e-3   # pixel 0: ids below 2^35
    with tempfile.TemporaryDirectory() as d:
        b = pathlib.Path(d)
        (b / "e").mkdir()
        # one tree, the root (side 8,192 pc round the Sun) and two children: octant 0 (x, y, z below the centre) and 7
        head, tb, pb = 80, 92, 48
        idx = bytearray(head + 3 * tb)
        idx[:4] = b"MWTI"
        struct.pack_into("<7I", idx, 4, 3, head, tb, pb, 3, 0, 8192)
        struct.pack_into("<QQ", idx, 32, 5, 100)          # 5 stars, the tree's first row 100
        struct.pack_into("<4f", idx, 48, -4096, -4096, -4096, 8192)
        for i, (parent, octant, count) in enumerate(((0xFFFFFFFF, 0, 2), (0, 0, 2), (0, 7, 1))):
            struct.pack_into("<IB", idx, head + i * tb, parent, octant)
            struct.pack_into("<I", idx, head + i * tb + 8, count)
        (b / "e" / "index.bin").write_bytes(bytes(idx))
        sid = 17                                            # toward galactic -x, -y: in the root and octant 0, not 7
        card = lambda i: struct.pack("<QHH", i, 1, 1)
        (b / "e" / "r.c").write_bytes(card(5) + card(6))
        (b / "e" / "r0.c").write_bytes(card(9) + card(sid))
        (b / "e" / "r7.c").write_bytes(card(sid))           # off the line: never read, so never found
        trees = [("e", cards.read_tree_index(b / "e" / "index.bin"))]
        assert [t[:3] for t in trees[0][1]] == [("r", 100, 2), ("r0", 102, 2), ("r7", 104, 1)]
        assert cards.find_in_tiles(b, trees, sid) == ("e", 103)
        assert cards.find_in_tiles(b, trees, 6) == ("e", 101)
        assert cards.find_in_tiles(b, trees, 4) is None
        (b / "e" / "r.c").write_bytes(b"\0\0\0\0" + struct.pack("<Q", 6) + b"\0" * 12)   # the id's bytes off a card's start
        assert cards.find_in_tiles(b, trees, 6) is None


def test_static_paths():
    with tempfile.TemporaryDirectory() as d:
        www = pathlib.Path(d, "www")
        (www / "assets").mkdir(parents=True)
        for f in ("index.html", "credits.html", "assets/a.js", ".env"):
            (www / f).write_text("x")
        pathlib.Path(d, "secret.txt").write_text("no")
        (www / "link").symlink_to(pathlib.Path(d, "secret.txt"))
        serve.WWW = www.resolve()
        r = serve.resolve_static
        assert r("/") == serve.WWW / "index.html"
        assert r("/credits") == serve.WWW / "credits.html"
        assert r("/credits.html") == serve.WWW / "credits.html"
        assert r("/assets/a.js") == serve.WWW / "assets" / "a.js"
        for bad in ("/../secret.txt", "/%2e%2e/secret.txt", "/assets/../../secret.txt", "/.env", "/link", "/a%00b",
                    "/..%5csecret.txt", "/assets", "/nope"):
            assert r(bad) is None, bad


def test_ips():
    assert serve.truncate_ip("203.0.113.77") == "203.0.113.0"
    assert serve.truncate_ip("2001:db8:1234:5678::1") == "2001:db8:1234::"
    assert serve.truncate_ip("::ffff:203.0.113.77") == "203.0.113.0"
    assert serve.truncate_ip("junk") == "-"
    v = serve.Visitors()
    assert v.hash("203.0.113.77", SAFARI, "2026-12-20") == v.hash("203.0.113.77", SAFARI, "2026-12-20")
    a = v.hash("203.0.113.77", SAFARI, "2026-12-20")
    assert v.hash("203.0.113.77", SAFARI, "2026-12-21") != a  # a new key each day


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
