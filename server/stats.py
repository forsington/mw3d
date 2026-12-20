"""Visit counts read from the server's own access log (access-YYYY-MM-DD.log, one JSON object a line).

Two counts a day:
  landing   GET / or /index.html answered with HTML (200 or 304), not a prefetch, not a known bot
  entered   POST /api/enter answered 204: the viewer sends it once a page load, after WebGPU starts
Each with its unique visitors: the log's daily keyed hash, which links requests within one day only.
"""
import datetime
import html
import json
import pathlib
import re
import threading

BOTS = re.compile(
    r"bot\b|bot/|crawl|spider|slurp|scrap|archiver|facebookexternalhit|facebookcatalog|meta-external|embedly|"
    r"preview|vkshare|whatsapp|telegram|discord|slack|skype|linkedin|pinterest|redditbot|tumblr|bluesky|mastodon|"
    r"curl|wget|python|httpx|aiohttp|go-http|java/|okhttp|libwww|perl|ruby|axios|node-fetch|undici|postman|insomnia|"
    r"headless|phantomjs|puppeteer|playwright|selenium|lighthouse|pagespeed|gtmetrix|pingdom|uptime|monitor|"
    r"statuscake|site24x7|check_http|nagios|zgrab|masscan|nmap|nuclei|censys|shodan|expanse|scan|"
    r"semrush|ahrefs|mj12|dotbot|petalbot|bytespider|yandex|baidu|sogou|exabot|seznam|qwant|duckduck|"
    r"applebot|bingpreview|googleother|google-inspectiontool|gptbot|chatgpt|oai-searchbot|claude|anthropic|"
    r"perplexity|ccbot|cohere|amazonbot|diffbot|timpibot|imagesift|dataforseo|feedfetcher|rss|validator",
    re.I)

LANDING = {"/", "/index.html"}

_cache: dict = {}
_lock = threading.Lock()


def is_bot(ua: str) -> bool:
    return not ua or bool(BOTS.search(ua))


def count_file(path: pathlib.Path):
    land, land_v, enter, enter_v = 0, set(), 0, set()
    with open(path, encoding="utf-8", errors="replace") as f:
        for line in f:
            try:
                r = json.loads(line)
            except ValueError:
                continue
            m, p, s = r.get("m"), r.get("p"), r.get("s")
            if m == "GET" and p in LANDING and s in (200, 304) and r.get("html") and not r.get("pf") and not is_bot(r.get("ua", "")):
                land += 1
                land_v.add(r.get("v"))
            elif m == "POST" and p == "/api/enter" and s == 204:
                enter += 1
                enter_v.add(r.get("v"))
    return {"landing": land, "landing_unique": len(land_v), "entered": enter, "entered_unique": len(enter_v)}


def read_days(folder: pathlib.Path, n: int, today: datetime.date | None = None):
    """The last n days, newest first, each {day, landing, landing_unique, entered, entered_unique}."""
    today = today or datetime.datetime.now(datetime.timezone.utc).date()
    out = []
    for i in range(n):
        day = (today - datetime.timedelta(days=i)).isoformat()
        path = folder / f"access-{day}.log"
        counts = {"landing": 0, "landing_unique": 0, "entered": 0, "entered_unique": 0}
        try:
            st = path.stat()
        except OSError:
            st = None
        if st:
            key = (str(path), st.st_size, st.st_mtime_ns)
            with _lock:
                hit = _cache.get(key)
            if hit is None:
                hit = count_file(path)
                with _lock:
                    for k in [k for k in _cache if k[0] == key[0]]:
                        del _cache[k]
                    _cache[key] = hit
            counts = hit
        out.append({"day": day, **counts})
    return out


def render(days) -> str:
    rows = "".join(
        f"<tr><td>{html.escape(d['day'])}</td><td>{d['landing']}</td><td>{d['landing_unique']}</td>"
        f"<td>{d['entered']}</td><td>{d['entered_unique']}</td></tr>" for d in days)
    tot = {k: sum(d[k] for d in days) for k in ("landing", "entered")}
    return f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex">
<title>Milky Way Atlas visits</title>
<style>
body {{ background: #0b0c10; color: #d8dce4; font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif;
  max-width: 640px; margin: 40px auto; padding: 0 16px; }}
table {{ border-collapse: collapse; width: 100%; }}
th, td {{ padding: 4px 10px; text-align: right; border-bottom: 1px solid #22252d; }}
th:first-child, td:first-child {{ text-align: left; }}
th {{ font-weight: 600; color: #9aa3b3; }}
td {{ font-variant-numeric: tabular-nums; }}
</style></head><body>
<h1>Visits</h1>
<p>Last {len(days)} days, UTC: {tot['landing']} landing-page visits, {tot['entered']} entered the atlas.</p>
<table><thead><tr><th>Day</th><th>Landing</th><th>Unique</th><th>Entered</th><th>Unique</th></tr></thead>
<tbody>{rows}</tbody></table>
</body></html>
"""
