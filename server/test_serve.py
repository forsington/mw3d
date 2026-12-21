"""Checks for the parts of the server that need no data: uv run test_serve.py"""
import datetime
import json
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
