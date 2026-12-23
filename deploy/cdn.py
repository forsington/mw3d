# /// script
# requires-python = ">=3.11"
# dependencies = ["boto3>=1.35"]
# ///
"""Put the atlas's large data files on the CDN (a Cloudflare R2 bucket) and print their names there, for the build.

Each file goes up as name.<hash>.ext, the hash of its content, with a year-long immutable cache: a copy kept anywhere
is never stale, and an unchanged file is not sent again. Old copies stay, so a rolled-back release still finds its
files. The viewer reads the printed JSON as VITE_DATA_FILES (viewer/data.ts).

  uv run deploy/cdn.py           upload what is missing, check the CDN serves it, print {"stars.bin": "stars.<hash>.bin", ...}
  uv run deploy/cdn.py --cors    also set the bucket's CORS rules (needs an R2 token with Admin Read & Write)

Settings from the environment (deploy/.env): R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET,
ATLAS_DATA_URL (the bucket's public address, https://data.example), ATLAS_DOMAIN (the site, for CORS).
"""
import hashlib, json, os, pathlib, sys, urllib.request

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

ROOT = pathlib.Path(__file__).resolve().parent.parent
LOOK = ROOT / "data" / "look"
# the large files; the rest (JSON, cards) stays on the site's own server
FILES = {"stars.bin": "application/octet-stream", "star-types.bin": "application/octet-stream",
         "atlas.mp4": "video/mp4", "atlas.webm": "video/webm",
         "atlas-phone.mp4": "video/mp4", "atlas-phone.webm": "video/webm", "atlas-poster.jpg": "image/jpeg"}
CACHE = "public, max-age=31536000, immutable"


def env(k: str) -> str:
    v = os.environ.get(k, "").strip()
    if not v:
        sys.exit(f"cdn.py: {k} not set (deploy/.env)")
    return v


def hashed(path: pathlib.Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while b := f.read(1 << 22):
            h.update(b)
    stem, dot, ext = path.name.partition(".")
    return f"{stem}.{h.hexdigest()[:16]}.{ext}"


def main() -> None:
    base, bucket, site = env("ATLAS_DATA_URL").rstrip("/"), env("R2_BUCKET"), os.environ.get("ATLAS_DOMAIN") or "milkywayatlas.space"
    s3 = boto3.client("s3", endpoint_url=f"https://{env('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com",
                      aws_access_key_id=env("R2_ACCESS_KEY_ID"), aws_secret_access_key=env("R2_SECRET_ACCESS_KEY"),
                      region_name="auto", config=Config(retries={"max_attempts": 5}))
    origins = [f"https://{site}", "http://localhost:5208", "http://127.0.0.1:5208"]
    if "--cors" in sys.argv:
        s3.put_bucket_cors(Bucket=bucket, CORSConfiguration={"CORSRules": [{
            "AllowedOrigins": origins, "AllowedMethods": ["GET", "HEAD"],
            "AllowedHeaders": ["Range", "If-None-Match"],
            "ExposeHeaders": ["ETag", "Content-Length", "Content-Range"], "MaxAgeSeconds": 86400}]})
        print("cdn.py: CORS set", file=sys.stderr)
    names = {}
    for name, kind in FILES.items():
        path = LOOK / name
        if not path.is_file():
            print(f"cdn.py: data/look/{name} missing, left out", file=sys.stderr)
            continue
        key = hashed(path)
        try:
            s3.head_object(Bucket=bucket, Key=key)
            print(f"cdn.py: {key} already there", file=sys.stderr)
        except ClientError as e:
            if e.response.get("Error", {}).get("Code") not in ("404", "NoSuchKey", "NotFound"):
                raise
            print(f"cdn.py: sending {key} ({path.stat().st_size / 1e6:.0f} MB)", file=sys.stderr)
            s3.upload_file(str(path), bucket, key, ExtraArgs={"ContentType": kind, "CacheControl": CACHE})
        # the site's visitors must get it: public, with CORS for the site, and Range for stars.bin
        req = urllib.request.Request(f"{base}/{key}", headers={"Origin": origins[0], "Range": "bytes=0-15",
                                     "User-Agent": "milkywayatlas-deploy"})  # Cloudflare turns away Python-urllib
        with urllib.request.urlopen(req, timeout=30) as r:
            if r.status != 206 or r.headers.get("Access-Control-Allow-Origin") not in (origins[0], "*"):
                sys.exit(f"cdn.py: {base}/{key} answered {r.status}, CORS {r.headers.get('Access-Control-Allow-Origin')!r}: "
                         "check the bucket's public domain and CORS (--cors)")
        names[name] = key
    print(json.dumps(names, separators=(",", ":")))


if __name__ == "__main__":
    main()
