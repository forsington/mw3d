# /// script
# requires-python = ">=3.11"
# dependencies = ["sunpy[map]>=7", "reproject>=0.14", "pillow>=11", "numpy>=2", "scipy>=1.14"]
# ///
# PROTOTYPE (branch prototype/sun-today): today's real Sun for the star up close. Throwaway.
#
# Fetches the latest extreme-ultraviolet pictures of the Sun from the Helioviewer API (SDO/AIA 304 and 171 from Earth's
# side, STEREO-A/EUVI 304 and 171 from where STEREO-A is), and wraps each onto the whole Sun: one map in longitude and
# latitude (Stonyhurst, at the SDO picture's time, so longitude 0 faces Earth). STEREO-A's pictures are a few days older;
# they are turned with the Sun's own (differential) rotation to the SDO time. Where no spacecraft sees, the map is empty.
#
# Writes data/look/sun-today/ (served by the dev server):
#   sdo.png  RGBA 4096 x 2048: R 304, G 171, A how well SDO sees the point (1 face-on, 0 at its limb and beyond)
#   all.png  the same, from SDO and STEREO-A together, each point from the spacecraft that sees it best
#   today.json  what each picture is: spacecraft, channel, time, where it looked from
#
# Run: cd viewer && uv run sun_today_prototype.py      (about a minute; the pictures are 4096 and 2048 pixels square)
#
# Credit: Courtesy of NASA/SDO and the AIA, EVE, and HMI science teams; NASA/STEREO SECCHI; via Helioviewer.org.
import io, json, re, sys, urllib.request, warnings
from datetime import datetime, timezone
from pathlib import Path
import numpy as np
from PIL import Image
import astropy.units as u
from astropy.coordinates import SkyCoord
import sunpy.map
from sunpy.coordinates import frames, propagate_with_solar_surface
from sunpy.map.header_helper import make_heliographic_header

warnings.filterwarnings("ignore")
API = "https://api.helioviewer.org/v2"
UA = {"User-Agent": "milkywayatlas-prototype"}
OUT = Path(__file__).resolve().parent.parent / "data" / "look" / "sun-today"
W, H = 4096, 2048
SOURCES = {("SDO", 304): 13, ("SDO", 171): 10, ("STEREO-A", 304): 23, ("STEREO-A", 171): 20}


def get(url: str) -> bytes:
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
        return r.read()


def picture(source_id: int, when: str) -> sunpy.map.GenericMap:
    meta = json.loads(get(f"{API}/getClosestImage/?date={when}&sourceId={source_id}"))
    raw = get(f"{API}/getJP2Image/?id={meta['id']}")
    # the FITS header rides in the JPEG 2000 file as XML: <meta><fits><KEY>value</KEY>...</fits>
    xml = raw[raw.index(b"<fits"):raw.index(b"</fits>")].decode("utf-8", "replace")
    head = {}
    for k, v in re.findall(r"<([A-Z0-9_\-]+)[^>]*>([^<]*)</\1>", xml):
        v = v.strip()
        try: head[k] = float(v) if re.fullmatch(r"[-+]?[\d.]+([eE][-+]?\d+)?", v) else v
        except ValueError: head[k] = v
    data = np.asarray(Image.open(io.BytesIO(raw)).convert("L"), dtype=np.float32) / 255.0
    # JPEG 2000 rows run top down, FITS rows bottom up
    m = sunpy.map.Map(np.flipud(data), head)
    print(f"  {meta['name']:12s} {meta['date']}  {data.shape[1]} px  from lon {m.observer_coordinate.lon.to_value(u.deg):+.1f}, lat {m.observer_coordinate.lat.to_value(u.deg):+.1f}", flush=True)
    return m


def wrap(m: sunpy.map.GenericMap, target: dict) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    with propagate_with_solar_surface():
        out = m.reproject_to(target)
    v = np.nan_to_num(out.data, nan=0.0)
    # just past the picture's edge, carry its own values on, so filtering and the smaller mip levels never pull the edge dark
    from scipy.ndimage import gaussian_filter as gf
    ok = np.isfinite(out.data).astype(np.float32)
    num, den = gf(v * ok, 6, mode="wrap"), gf(ok, 6, mode="wrap")
    v = np.where(ok > 0, v, np.where(den > 1e-4, num / np.maximum(den, 1e-4), 0.0))
    # how face-on the spacecraft sees each point: cos of the angle between the surface and the line of sight
    lon, lat = np.meshgrid(np.radians(np.linspace(-180, 180, W, endpoint=False) + 180 / W), np.radians(np.linspace(-90, 90, H, endpoint=False) + 90 / H))
    with propagate_with_solar_surface():
        o = m.observer_coordinate.transform_to(frames.HeliographicStonyhurst(obstime=target_time))
    ol, ob = np.radians(o.lon.to_value(u.deg)), np.radians(o.lat.to_value(u.deg))
    mu = np.cos(lat) * np.cos(ob) * np.cos(lon - ol) + np.sin(lat) * np.sin(ob)
    valid = np.isfinite(out.data)
    # where the picture stops short of the limb (STEREO's, turned on by days of rotation), fade it over about 8 degrees
    from scipy.ndimage import gaussian_filter
    feather = np.clip((gaussian_filter(valid.astype(np.float32), 45, mode="wrap") - 0.5) * 2.0, 0, 1)
    seen = np.where(valid, np.clip(mu, 0, 1), 0) * feather
    return v, seen, mu


def png(path: Path, r: np.ndarray, g: np.ndarray, a: np.ndarray, side: np.ndarray):
    # B: the most face-on any spacecraft sees the point, -1 to 1 as 0 to 1 (below 0.5: on its far side), so made-up
    # active regions can keep well away from the real picture
    rgba = np.stack([r, g, (side + 1) / 2, a], -1)
    # row 0 of the PNG is the north pole, so a texture's v runs north to south
    Image.fromarray((np.clip(np.flipud(rgba), 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA").save(path, optimize=False)
    # the same B channel small and without alpha, for the CPU: a browser canvas loses colour where alpha is 0
    Image.fromarray((np.clip(np.flipud((side + 1) / 2), 0, 1) * 255 + 0.5).astype(np.uint8), "L").resize((512, 256), Image.BILINEAR).save(path.with_name(path.stem + "-side.png"))


if __name__ == "__main__":
    when = sys.argv[1] if len(sys.argv) > 1 else datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    OUT.mkdir(parents=True, exist_ok=True)
    print("fetching from Helioviewer", flush=True)
    maps = {k: picture(sid, when) for k, sid in SOURCES.items()}
    target_time = maps[("SDO", 304)].date
    target = make_heliographic_header(target_time, maps[("SDO", 304)].observer_coordinate, (H, W), frame="stonyhurst")
    print("wrapping onto the sphere", flush=True)
    wrapped = {k: wrap(m, target) for k, m in maps.items()}
    (s304, m304, side_sdo), (s171, m171, _) = wrapped[("SDO", 304)], wrapped[("SDO", 171)]
    png(OUT / "sdo.png", s304, s171, np.minimum(m304, m171), side_sdo)
    # each point from the spacecraft that sees it more face-on
    (a304, n304, side_st), (a171, n171, _) = wrapped[("STEREO-A", 304)], wrapped[("STEREO-A", 171)]
    # STEREO's pictures are darker and flatter than SDO's: match their levels where both see the Sun well
    both = (m304 > 0.5) & (n304 > 0.5)
    def match(src, ref):
        if both.sum() < 1000: return src
        sp, rp = np.percentile(src[both], [5, 95]), np.percentile(ref[both], [5, 95])
        return np.clip((src - sp[0]) / max(sp[1] - sp[0], 1e-3) * (rp[1] - rp[0]) + rp[0], 0, 1)
    a304, a171 = match(a304, s304), match(a171, s171)
    sdo_w, st_w = np.minimum(m304, m171), np.minimum(n304, n171)
    # where both see a point, blend by how face-on each sees it (squared), so no seam shows where one takes over
    ws, wa = sdo_w ** 2, st_w ** 2
    tot = np.maximum(ws + wa, 1e-6)
    png(OUT / "all.png", (s304 * ws + a304 * wa) / tot, (s171 * ws + a171 * wa) / tot, np.maximum(sdo_w, st_w), np.maximum(side_sdo, side_st))
    info = {"time": target_time.isot, "frame": "Stonyhurst heliographic, longitude 0 toward Earth, at the SDO 304 picture's time",
            "pictures": [{"spacecraft": k[0], "channel": k[1], "time": m.date.isot,
                          "lon": round(float(m.observer_coordinate.lon.to_value(u.deg)), 2), "lat": round(float(m.observer_coordinate.lat.to_value(u.deg)), 2)}
                         for k, m in maps.items()],
            "credit": "Courtesy of NASA/SDO and the AIA, EVE, and HMI science teams; NASA/STEREO SECCHI; via Helioviewer.org"}
    (OUT / "today.json").write_text(json.dumps(info, indent=1))
    print(f"wrote {OUT}", flush=True)
