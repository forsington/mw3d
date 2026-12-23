"""The production server for the Milky Way Atlas: one process serves the built viewer, the data files and /api.

Run locally from server/:  uv run serve.py        (http://127.0.0.1:5185, viewer from ../viewer/dist)
In the image the paths come from the environment, see deploy/Dockerfile.

  ATLAS_DATA     data folder: look/{stars.bin,meta.json,names.json,cards/,sources/},
                structures/look_structures.json, stars/{summary.json,naked_eye_unmeasured.parquet}
  ATLAS_TILES    #100: the tiles (pipeline/build_tiles.py), by default <data>/tiles; optional
  ATLAS_VALUES   #99: today's value maps (pipeline/value_maps.py today), by default <data>/maps-1.4/today; optional
  ATLAS_TILE_MAPS  #99: a tile build's value maps when they are not beside its tiles, by default <data>/maps-1.4/<tiles' name>
  ATLAS_STRUCTURES   the structures file, where the data folder has none: a depth of the thinned sample (#99)
                draws today's, ATLAS_STRUCTURES=../data/structures/look_structures.json
  ATLAS_WWW      the built viewer (vite build output)
  ATLAS_LOGS     where access-YYYY-MM-DD.log and error.log go (unset: no access log)
  ATLAS_HOST, ATLAS_PORT          where to listen (default 127.0.0.1:5185)
  ATLAS_STATS_PASSWORD_FILE      password for /stats (user "atlas"); unset or missing: /stats is off
  ATLAS_DUCKDB_MEMORY, ATLAS_DUCKDB_THREADS   DuckDB limits (default 1GB, 4)

Routes: /healthz, /api/card?row=N, /api/search?q=... (both with &rows=tiles: rows in tile order), /api/summary, POST /api/enter (the visit beacon,
204), /stats (basic auth), /stars.bin /meta.json /names.json /structures.json from the data folder (and, if there,
/atlas.mp4 /atlas.webm /atlas-phone.mp4 /atlas-phone.webm /atlas-poster.jpg /star-types.json /star-types.bin /placement.bin /bounds.bin /sample.json),
/values/{values.json,mh.bin,age.bin} from ATLAS_VALUES,
/tiles.json and /tiles/<build>/{<tree>/index.bin,<tree>/<tile>.{bin,t,c,m,a,p},rows.json,maps.json} from the tiles, everything else from
the built viewer (/credits serves credits.html).
"""
import base64
import email.utils
import gzip
import hashlib
import hmac
import ipaddress
import json
import logging
import os
import pathlib
import re
import secrets
import signal
import socket
import sys
import threading
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = pathlib.Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "viewer")]  # cards.py sits beside this file in the image

try:
    import brotli
except ImportError:  # gzip only
    brotli = None

import stats

DATA = pathlib.Path(os.environ.get("ATLAS_DATA") or HERE.parent / "data").resolve()
os.environ.setdefault("ATLAS_DATA", str(DATA))  # before cards reads it
WWW = pathlib.Path(os.environ.get("ATLAS_WWW") or HERE.parent / "viewer" / "dist").resolve()
LOGS = pathlib.Path(os.environ["ATLAS_LOGS"]).resolve() if os.environ.get("ATLAS_LOGS") else None
HOST = os.environ.get("ATLAS_HOST") or "127.0.0.1"
PORT = int(os.environ.get("ATLAS_PORT") or 5185)
PASSWORD_FILE = os.environ.get("ATLAS_STATS_PASSWORD_FILE")
DUCK_MEMORY = os.environ.get("ATLAS_DUCKDB_MEMORY") or "1GB"
DUCK_THREADS = int(os.environ.get("ATLAS_DUCKDB_THREADS") or 4)

TILES = pathlib.Path(os.environ.get("ATLAS_TILES") or DATA / "tiles").resolve()
os.environ.setdefault("ATLAS_TILES", str(TILES))  # before cards reads it
# a build's files are named by their content (its folder is a hash of them): cached for good. tiles.json, which names the
# current build, is revalidated. The row maps beside them are the server's own and are not served
TILE_FILE = re.compile(r"/tiles/(stars-[0-9a-f]{16}/(?:[a-z]/(?:index\.bin|r[0-7]*\.(?:bin|t|c|m|a|p))|rows\.json|maps\.json))")   # a tree's folder: v, e; .c the short cards, .m .a .p the value maps' (#99)
VALUES = pathlib.Path(os.environ.get("ATLAS_VALUES") or DATA / "maps-1.4" / "today").resolve()
TILE_MAPS = pathlib.Path(os.environ.get("ATLAS_TILE_MAPS") or DATA / "maps-1.4" / TILES.name).resolve()

DATA_FILES = {
    "/stars.bin": DATA / "look" / "stars.bin",
    "/meta.json": DATA / "look" / "meta.json",
    "/names.json": DATA / "look" / "names.json",
    "/structures.json": pathlib.Path(os.environ.get("ATLAS_STRUCTURES") or DATA / "structures" / "look_structures.json"),
}
# Optional: the atlas runs without them. #71: the video a browser without WebGPU sees on the landing page. #67: the Star
# type map; without its files the viewer does not offer it. #99: a depth of the thinned sample has three files more,
# measured or estimated and the bounds of a distance for every star (pipeline/build_sample.py)
OPTIONAL_FILES = {
    "/atlas.mp4": DATA / "look" / "atlas.mp4",
    "/atlas.webm": DATA / "look" / "atlas.webm",
    "/atlas-phone.mp4": DATA / "look" / "atlas-phone.mp4",
    "/atlas-phone.webm": DATA / "look" / "atlas-phone.webm",
    "/atlas-poster.jpg": DATA / "look" / "atlas-poster.jpg",
    "/star-types.json": DATA / "look" / "star-types.json",
    "/star-types.bin": DATA / "look" / "star-types.bin",
    "/placement.bin": DATA / "look" / "placement.bin",
    "/bounds.bin": DATA / "look" / "bounds.bin",
    "/sample.json": DATA / "look" / "sample.json",
    # #99: 1.4's value maps, Metallicity and Age, for today's stars
    "/values/values.json": VALUES / "values.json",
    "/values/mh.bin": VALUES / "mh.bin",
    "/values/age.bin": VALUES / "age.bin",
}

TYPES = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml",
    ".txt": "text/plain; charset=utf-8", ".xml": "application/xml", ".webmanifest": "application/manifest+json",
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif",
    ".gif": "image/gif", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff", ".wasm": "application/wasm",
    ".bin": "application/octet-stream", ".mp4": "video/mp4", ".webm": "video/webm",
}
COMPRESSIBLE = {".html", ".js", ".mjs", ".css", ".json", ".svg", ".txt", ".xml", ".webmanifest"}
COMPRESS_MAX = 16 << 20  # bytes: bigger files go out as they are

# limits for a public endpoint
PATH_MAX = 2048          # characters of a request target
POST_MAX = 4096          # bytes of a request body (the beacon sends none)
SOCKET_TIMEOUT = 30      # seconds a connection may sit idle, reading or writing
CONNECTIONS_MAX = 128    # open connections; more are dropped
API_CONCURRENT = 6       # DuckDB queries at once
API_WAIT = 10            # seconds a query waits for a slot before 503

# the CDN the large data files come from (viewer/data.ts, deploy/cdn.py), as an origin: https://data.example; optional
DATA_ORIGIN = (os.environ.get("ATLAS_DATA_ORIGIN") or "").strip().rstrip("/")
if DATA_ORIGIN and not re.fullmatch(r"https://[a-z0-9.-]+(:\d+)?", DATA_ORIGIN):
    raise SystemExit(f"ATLAS_DATA_ORIGIN must be an https origin, got {DATA_ORIGIN!r}")
CDN = f" {DATA_ORIGIN}" if DATA_ORIGIN else ""
CSP = ("default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "
       f"img-src 'self' data: blob:{CDN}; connect-src 'self'{CDN}; media-src 'self'{CDN}; worker-src 'self' blob:; font-src 'self'; "
       "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'")

log = logging.getLogger("milkywayatlas")


# ---------- files ----------
class FileRep:
    """One file as served: validators, type, cache policy, and compressed bodies made once."""

    def __init__(self, path: pathlib.Path, st: os.stat_result, cache: str):
        self.path, self.size, self.mtime = path, st.st_size, int(st.st_mtime)
        self.etag = f'"{st.st_size:x}-{st.st_mtime_ns:x}"'
        self.last_modified = email.utils.formatdate(st.st_mtime, usegmt=True)
        ext = path.suffix.lower()
        self.ctype = TYPES.get(ext, "application/octet-stream")
        self.compressible = ext in COMPRESSIBLE and 256 < self.size <= COMPRESS_MAX
        self.cache = cache
        self.html = ext == ".html"
        self._bodies, self._lock = {}, threading.Lock()

    def body(self, enc: str) -> bytes:
        with self._lock:
            if enc not in self._bodies:
                raw = self.path.read_bytes()
                self._bodies[enc] = (brotli.compress(raw, quality=11) if enc == "br" else
                                     gzip.compress(raw, 9, mtime=0) if enc == "gzip" else raw)
            return self._bodies[enc]


_reps: dict = {}
_reps_lock = threading.Lock()


def rep_for(path: pathlib.Path, cache: str):
    try:
        st = path.stat()
    except OSError:
        return None
    if not path.is_file():
        return None
    key = (str(path), st.st_size, st.st_mtime_ns)
    with _reps_lock:
        r = _reps.get(key)
        if r is None:
            r = _reps[key] = FileRep(path, st, cache)
        return r


def resolve_static(urlpath: str):
    """A path in the built viewer, or None. Refuses dotfiles, '..', backslashes and anything outside WWW."""
    p = urllib.parse.unquote(urlpath, errors="strict")
    if "\x00" in p or "\\" in p:
        return None
    parts = [x for x in p.split("/") if x]
    if any(x.startswith(".") for x in parts):
        return None
    cand = WWW.joinpath(*parts) if parts else WWW
    tries = [cand / "index.html"] if (p.endswith("/") or not parts) else [cand]
    if parts and not p.endswith("/") and not cand.suffix:
        tries.append(cand.with_name(cand.name + ".html"))  # /credits -> credits.html
    for c in tries:
        try:
            r = c.resolve(strict=True)
        except (OSError, RuntimeError):
            continue
        if r.is_relative_to(WWW) and r.is_file():
            return r
    return None


def static_cache(path: pathlib.Path) -> str:
    rel = path.relative_to(WWW).parts
    if rel and rel[0] == "assets":  # Vite puts a content hash in these names
        return "public, max-age=31536000, immutable"
    if path.suffix == ".html":
        return "no-cache"
    return "public, max-age=3600"


def accepted(header: str):
    """Encodings the client takes, by q > 0."""
    out = set()
    for part in (header or "").lower().split(","):
        name, _, params = part.strip().partition(";")
        q = 1.0
        m = re.search(r"q\s*=\s*([0-9.]+)", params)
        if m:
            try:
                q = float(m.group(1))
            except ValueError:
                q = 0
        if name and q > 0:
            out.add(name.strip())
    return out


def etag_match(header: str, tags) -> bool:
    if header.strip() == "*":
        return True
    have = {t.strip().removeprefix("W/") for t in header.split(",")}
    return any(t in have for t in tags)


def parse_range(header: str, size: int):
    """(start, end) inclusive for one byte range, 'bad' if unsatisfiable, None to send the whole file."""
    m = re.fullmatch(r"\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*", header or "")
    if not m or (not m.group(1) and not m.group(2)):
        return None  # several ranges or a malformed one: send it all
    a, b = m.group(1), m.group(2)
    if not a:
        n = int(b)
        if n == 0:
            return "bad"
        return max(0, size - n), size - 1
    start = int(a)
    end = min(int(b), size - 1) if b else size - 1
    if start >= size or start > end:
        return "bad"
    return start, end


# ---------- visitors ----------
class Visitors:
    """Truncated addresses for the log, and a keyed hash that only links one visitor within one day.

    The day's key lives in memory and is dropped when the day ends, so a logged hash cannot be traced
    back to an address afterwards. A restart starts a new key: uniques of that day count a little high."""

    def __init__(self):
        self.day, self.key, self.lock = None, None, threading.Lock()

    def hash(self, ip: str, ua: str, day: str) -> str:
        with self.lock:
            if day != self.day:
                self.day, self.key = day, secrets.token_bytes(32)
            key = self.key
        return hmac.new(key, f"{ip}\n{ua}".encode(), hashlib.sha256).hexdigest()[:16]


def truncate_ip(ip: str) -> str:
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        return "-"
    if a.version == 4:
        return str(ipaddress.ip_network(f"{a}/24", strict=False).network_address)
    if a.ipv4_mapped:
        return truncate_ip(str(a.ipv4_mapped))
    return str(ipaddress.ip_network(f"{a}/48", strict=False).network_address)


class AccessLog:
    def __init__(self, folder):
        self.folder, self.lock, self.day, self.f = folder, threading.Lock(), None, None

    def write(self, rec: dict, day: str):
        if not self.folder:
            return
        line = json.dumps(rec, ensure_ascii=False, separators=(",", ":")) + "\n"
        with self.lock:
            if day != self.day:
                if self.f:
                    self.f.close()
                self.f = open(self.folder / f"access-{day}.log", "a", encoding="utf-8", buffering=1)
                self.day = day
            self.f.write(line)


# ---------- the server ----------
def make_handler(atlas, password, access, visitors, api_slots):
    def finite_json(obj) -> bytes:
        import cards
        return json.dumps(cards.finite(obj), ensure_ascii=False, default=float, allow_nan=False).encode()

    class H(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        timeout = SOCKET_TIMEOUT

        def version_string(self):
            return "milkywayatlas"

        # --- bookkeeping for the access log ---

        _status, _sent, _html = 0, 0, False

        def send_response(self, code, message=None):
            self._status = code
            super().send_response(code, message)
            for k, v in (("X-Content-Type-Options", "nosniff"), ("Referrer-Policy", "strict-origin-when-cross-origin"),
                         ("X-Frame-Options", "DENY")):
                self.send_header(k, v)

        def log_request(self, code="-", size="-"):
            pass

        def log_error(self, fmt, *args):
            log.info("http: " + fmt, *args)

        def client_ip(self) -> str:
            peer = self.client_address[0]
            fwd = self.headers.get("X-Forwarded-For")
            try:
                trusted = ipaddress.ip_address(peer).is_private or ipaddress.ip_address(peer).is_loopback
            except ValueError:
                trusted = False
            if fwd and trusted:  # the TLS proxy in front appends the address it saw: take the last one
                return fwd.split(",")[-1].strip()
            return peer

        def access(self, path: str):
            if path == "/healthz":
                return
            now = time.gmtime()
            day = time.strftime("%Y-%m-%d", now)
            ip = self.client_ip()
            ua = (self.headers.get("User-Agent") or "")[:300]
            purpose = " ".join(self.headers.get(h, "") for h in ("Sec-Purpose", "Purpose", "X-Purpose", "X-Moz")).lower()
            rec = {"t": time.strftime("%Y-%m-%dT%H:%M:%SZ", now), "ip": truncate_ip(ip), "v": visitors.hash(ip, ua, day),
                   "m": self.command, "p": path[:300], "s": self._status, "b": self._sent, "ua": ua}
            if self._html:
                rec["html"] = 1
            if "prefetch" in purpose or "prerender" in purpose or "preview" in purpose:
                rec["pf"] = 1
            try:
                access.write(rec, day)
            except OSError:
                log.exception("access log")

        # --- responses ---
        def send_bytes(self, code, body: bytes, ctype: str, cache="no-store", headers=(), head=False):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", cache)
            for k, v in headers:
                self.send_header(k, v)
            if ctype.startswith("text/html"):
                self.send_header("Content-Security-Policy", CSP)
                self._html = True
            self.end_headers()
            if not head and self.command != "HEAD":
                self.wfile.write(body)
                self._sent += len(body)

        def send_json(self, obj, code=200, cache="no-store"):
            body = finite_json(obj)
            headers = [("Vary", "Accept-Encoding")]
            if len(body) > 1024 and "gzip" in accepted(self.headers.get("Accept-Encoding")):
                body = gzip.compress(body, 6)
                headers.append(("Content-Encoding", "gzip"))
            self.send_bytes(code, body, "application/json; charset=utf-8", cache, headers)

        def error(self, code, text):
            self.send_bytes(code, (text + "\n").encode(), "text/plain; charset=utf-8")

        def send_file(self, r: FileRep):
            head = self.command == "HEAD"
            base = [("Cache-Control", r.cache), ("Last-Modified", r.last_modified)]
            if r.compressible:
                base.append(("Vary", "Accept-Encoding"))
            else:
                base.append(("Accept-Ranges", "bytes"))
            enc = None
            if r.compressible:
                acc = accepted(self.headers.get("Accept-Encoding"))
                enc = "br" if ("br" in acc and brotli) else "gzip" if "gzip" in acc else None
            etag = r.etag if not enc else r.etag[:-1] + f'-{enc}"'

            inm, ims = self.headers.get("If-None-Match"), self.headers.get("If-Modified-Since")
            fresh = False
            if inm is not None:
                fresh = etag_match(inm, {etag, r.etag, r.etag[:-1] + '-br"', r.etag[:-1] + '-gzip"'})
            elif ims:
                try:
                    fresh = r.mtime <= email.utils.parsedate_to_datetime(ims).timestamp()
                except (TypeError, ValueError, IndexError, OverflowError):
                    fresh = False
            if fresh:
                self._html = r.html  # a returning visitor's landing page still counts
                self.send_response(304)
                self.send_header("ETag", etag)
                for k, v in base:
                    self.send_header(k, v)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return

            if r.compressible:
                body = r.body(enc or "identity")
                hdrs = base + [("ETag", etag)] + ([("Content-Encoding", enc)] if enc else [])
                return self.send_bytes(200, body, r.ctype, r.cache, [h for h in hdrs if h[0] != "Cache-Control"], head)

            start, end, code = 0, r.size - 1, 200
            rng = self.headers.get("Range")
            if rng and r.size:
                if_range = self.headers.get("If-Range")
                if not if_range or if_range.strip() in (r.etag, r.last_modified):
                    got = parse_range(rng, r.size)
                    if got == "bad":
                        self.send_response(416)
                        self.send_header("Content-Range", f"bytes */{r.size}")
                        self.send_header("Content-Length", "0")
                        self.end_headers()
                        return
                    if got:
                        (start, end), code = got, 206
            length = end - start + 1 if r.size else 0
            self.send_response(code)
            self.send_header("Content-Type", r.ctype)
            self.send_header("Content-Length", str(length))
            self.send_header("ETag", etag)
            for k, v in base:
                self.send_header(k, v)
            if code == 206:
                self.send_header("Content-Range", f"bytes {start}-{end}/{r.size}")
            if r.html:
                self.send_header("Content-Security-Policy", CSP)
                self._html = True
            self.end_headers()
            if head or not length:
                return
            with open(r.path, "rb") as f:
                self._sent += self.connection.sendfile(f, start, length)

        # --- routes ---
        def target(self):
            if len(self.path) > PATH_MAX:
                self.error(414, "request target too long")
                return None
            u = urllib.parse.urlsplit(self.path)
            if not u.path.startswith("/"):
                self.error(400, "bad request")
                return None
            return u

        def handle_one(self, fn):
            self._status, self._sent, self._html = 0, 0, False  # per request: a connection carries several
            path = "-"
            try:
                u = self.target()
                if u is None:
                    return
                path = u.path
                fn(u)
            except (BrokenPipeError, ConnectionResetError, socket.timeout, TimeoutError):
                self.close_connection = True
            except Exception:
                log.exception("request %s %s", self.command, path)
                self.close_connection = True
                if not self._status:
                    try:
                        self.error(500, "server error")
                    except OSError:
                        pass
            finally:
                self.access(path)

        def do_GET(self):
            self.handle_one(self.get)

        def do_HEAD(self):
            self.handle_one(self.get)

        def do_POST(self):
            self.handle_one(self.post)

        def get(self, u):
            path = u.path
            if path == "/healthz":
                return self.send_bytes(200, b"ok\n", "text/plain; charset=utf-8")
            if path.startswith("/api/"):
                return self.api(path, u.query)
            if path == "/stats":
                return self.stats_page()
            if path in DATA_FILES or path in OPTIONAL_FILES:
                r = rep_for(DATA_FILES.get(path) or OPTIONAL_FILES[path], "no-cache")  # revalidated each visit: a 304 when unchanged
                return self.send_file(r) if r else self.error(404, "not found")
            if path == "/tiles.json":
                r = rep_for(TILES / "tiles.json", "no-cache")
                return self.send_file(r) if r else self.error(404, "not found")
            m = TILE_FILE.fullmatch(path)
            if m:
                r = rep_for(TILES / m.group(1), "public, max-age=31536000, immutable") \
                    or rep_for(TILE_MAPS / m.group(1), "public, max-age=31536000, immutable")   # the value maps' side files
                return self.send_file(r) if r else self.error(404, "not found")
            try:
                f = resolve_static(path)
            except UnicodeDecodeError:
                f = None
            if not f:
                return self.error(404, "not found")
            self.send_file(rep_for(f, static_cache(f)))

        def api(self, path, query):
            if self.command == "HEAD":
                return self.error(405, "method not allowed")
            try:
                p = urllib.parse.parse_qs(query, max_num_fields=4, strict_parsing=False)
            except ValueError:
                return self.send_json({"error": "bad query"}, 400)
            if path not in ("/api/card", "/api/search", "/api/summary"):
                return self.send_json({"error": "not found"}, 404)
            if not api_slots.acquire(timeout=API_WAIT):
                return self.send_bytes(503, b'{"error":"busy"}', "application/json", headers=[("Retry-After", "5")])
            import cards
            tiles = (p.get("rows") or [""])[0] == "tiles"  # #100: rows in tile order
            try:
                if path == "/api/card":
                    row = (p.get("row") or [""])[0]
                    if not re.fullmatch(r"\d{1,9}", row):
                        return self.send_json({"error": "row must be a whole number"}, 400)
                    try:
                        c = atlas.card(int(row), tiles)
                    except ValueError:
                        return self.send_json({"error": "no such row"}, 404)
                    return self.send_json(c, 200, "public, max-age=3600") if c else self.send_json({"error": "no such row"}, 404)
                if path == "/api/search":
                    q = (p.get("q") or [""])[0]
                    try:
                        return self.send_json(atlas.search(q, tiles), 200, "public, max-age=300")
                    except ValueError:
                        return self.send_json({"error": "search too long"}, 400)
                return self.send_json(atlas.summary(), 200, "public, max-age=3600")
            except cards.NoTiles:
                return self.send_json({"error": "no tiles here"}, 404)
            finally:
                api_slots.release()

        def post(self, u):
            te = self.headers.get("Transfer-Encoding")
            try:
                n = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                n = -1
            if te or n < 0 or n > POST_MAX:
                self.close_connection = True
                return self.error(413 if n > POST_MAX else 400, "bad request body")
            if n:
                self.rfile.read(n)
            if u.path != "/api/enter":
                return self.error(404 if u.path.startswith("/api/") else 405, "not found")
            self.send_response(204)  # counted from the access log, nothing stored here
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def stats_page(self):
            if not password:
                return self.error(404, "not found")
            ok = False
            auth = self.headers.get("Authorization") or ""
            if auth[:6].lower() == "basic ":
                try:
                    user, _, pw = base64.b64decode(auth[6:].strip(), validate=True).decode().partition(":")
                    ok = hmac.compare_digest(user.encode(), b"atlas") & hmac.compare_digest(pw.encode(), password.encode())
                except (ValueError, UnicodeDecodeError):
                    ok = False
            if not ok:
                return self.send_bytes(401, b"login needed\n", "text/plain; charset=utf-8",
                                       headers=[("WWW-Authenticate", 'Basic realm="Milky Way Atlas stats", charset="UTF-8"')])
            days = stats.read_days(LOGS, 30) if LOGS else []
            self.send_bytes(200, stats.render(days).encode(), "text/html; charset=utf-8", "no-store",
                            [("X-Robots-Tag", "noindex, nofollow")])

    return H


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 64

    def __init__(self, *a, **kw):
        self.slots = threading.BoundedSemaphore(CONNECTIONS_MAX)
        super().__init__(*a, **kw)

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)  # too many open: drop this one
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()

    def handle_error(self, request, client_address):
        log.exception("connection")


def main():
    handlers = [logging.StreamHandler(sys.stdout)]
    if LOGS:
        LOGS.mkdir(parents=True, exist_ok=True)
        handlers.append(logging.FileHandler(LOGS / "error.log"))
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", handlers=handlers)
    if not re.fullmatch(r"\d+(\.\d+)?\s*[KMGT]i?B", DUCK_MEMORY):
        sys.exit(f"ATLAS_DUCKDB_MEMORY {DUCK_MEMORY!r} is not like 1GB")
    missing = [str(p) for p in [*DATA_FILES.values(), DATA / "look" / "cards", DATA / "stars" / "summary.json",
                                DATA / "stars" / "naked_eye_unmeasured.parquet", DATA / "look" / "sources" / "ident2.doc.gz",
                                WWW / "index.html"] if not p.exists()]
    if missing:
        sys.exit("missing: " + ", ".join(missing))
    password = None
    if PASSWORD_FILE and os.path.exists(PASSWORD_FILE):
        password = pathlib.Path(PASSWORD_FILE).read_text().strip() or None
    if not password:
        log.warning("no stats password: /stats is off")

    import cards
    t = time.time()
    atlas = cards.open_atlas(memory_limit=DUCK_MEMORY, threads=DUCK_THREADS)
    handler = make_handler(atlas, password, AccessLog(LOGS), Visitors(), threading.BoundedSemaphore(API_CONCURRENT))
    srv = Server((HOST, PORT), handler)
    signal.signal(signal.SIGTERM, lambda *a: threading.Thread(target=srv.shutdown, daemon=True).start())

    def warm():  # compress the JSON files now, not on the first visitor's request
        for p in DATA_FILES.values():
            r = rep_for(p, "no-cache")
            if r and r.compressible:
                for enc in (["br"] if brotli else []) + ["gzip"]:
                    r.body(enc)
    threading.Thread(target=warm, daemon=True).start()
    log.info("milkywayatlas on http://%s:%d (%d stars, %d names, loaded in %.1f s)", HOST, PORT, atlas.count, atlas.names, time.time() - t)
    srv.serve_forever()


if __name__ == "__main__":
    main()
