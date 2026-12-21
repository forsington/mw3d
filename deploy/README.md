# Deploying the Milky Way Atlas

One container, `milkywayatlas`, runs `server/serve.py`: the built viewer, the data files and `/api`, on one address and port. A Caddy in front of it terminates TLS for the domain.

## Once

1. Copy `deploy/.env.example` to `deploy/.env` (ignored by git) and fill it in.
2. Have the data on disk (`make files`), plus ssh access to the server, docker there, and `pnpm` and `rsync` here.
3. `make deploy`.
4. On the server, put the site behind Caddy: `sudo ~/milkywayatlas/install-caddy.sh`. It backs up the Caddyfile next to itself with a timestamp, takes out any block an earlier run added, appends the site block (with redirects from `ATLAS_OLD_DOMAINS`, the site's earlier names), validates it, reloads Caddy gracefully, and puts the backup back if validation or the reload fails. Running it again changes nothing.

## Deploy

```sh
make deploy                    # or deploy/deploy.sh
deploy/deploy.sh --no-data     # only the viewer or the server changed
```

It builds the viewer (`viewer/dist`, without the data), sends the changed data files and a new release to the server, builds the image, restarts the container and checks `/healthz` on the bind address and from inside the Caddy container. If the new release does not come up healthy, the last one is started again and the deploy fails.

Data files go to `~/milkywayatlas/data` on the server and are shared by all releases: `look/stars.bin`, `meta.json`, `names.json`, `cards/`, `sources/ident2.doc.gz`, `structures/look_structures.json`, `stars/summary.json`, `stars/naked_eye_unmeasured.parquet`. They are sent only when changed. The landing page's video and the Star type map (`look/star-types.bin`, `look/star-types.json`) are optional and go out with `--no-data` too.

## Roll back

```sh
deploy/rollback.sh             # the release before the current one
deploy/rollback.sh --status    # container state and the releases kept (the newest three)
deploy/rollback.sh <release>   # a named one
```

A rollback restarts the container with that release's image and viewer. It does not roll back the data files.

## On the server

- `~/milkywayatlas/logs/access-YYYY-MM-DD.log`: the access log, one JSON line a request. Addresses are cut to /24 (IPv4) or /48 (IPv6); `v` is a hash keyed by a random key that lives in memory for one day, so it links a visitor's requests within that day only. Delete old files when they are no longer wanted.
- `~/milkywayatlas/logs/error.log`: server errors. `docker logs milkywayatlas` shows the same.
- `~/milkywayatlas/stats-password`: the password for `/stats` (user `atlas`), made on the first deploy, mode 600. It never leaves the server.
- `~/milkywayatlas/releases/<release>/`: the viewer (`www`) and the image's source (`src`) of each release kept.

The container restarts by itself (`--restart unless-stopped`), also after a reboot. It runs as the deploying user with a read-only file system, no capabilities and 2 GB of memory, and listens only on the bind address.

## Visit counts

`/stats` shows, for each of the last 30 days (UTC):

- **Landing**: GETs of `/` answered with the HTML page, leaving out known crawlers and bots by user agent and prefetches.
- **Entered**: `POST /api/enter`, a beacon the viewer sends once a page load after WebGPU has started. Bots do not get that far.

Each with its unique visitors for the day. No cookies are set and nothing is sent anywhere else.

## The large files from a CDN

With `ATLAS_DATA_URL` set in `deploy/.env`, the large files (`stars.bin`, `star-types.bin` and the landing page's film) are served from a Cloudflare R2 bucket rather than by the server, so a crowd of first visits does not depend on the server's line. `deploy.sh` runs `deploy/cdn.py` first: it sends each file that is not yet there, named by a hash of its content (`stars.<hash>.bin`), with a year-long immutable cache, checks that the bucket's public address answers with CORS and Range, and gives the names to the build (`VITE_DATA_URL`, `VITE_DATA_FILES`, read in `viewer/data.ts`). The server's CSP allows that origin (`ATLAS_DATA_ORIGIN`). The server keeps its own copies too: if the CDN fails, the viewer loads them from the site. Old files stay in the bucket, so a rolled-back release still finds its own.

Setting it up, once:

1. In Cloudflare, add the domain and move its nameservers there; copy every existing DNS record first, with the site's records as DNS only (grey cloud).
2. Create an R2 bucket, and connect a custom domain to it (for example `data.` and the site's domain) under the bucket's Settings, Public access.
3. Create an R2 API token with Object Read & Write on the bucket. Put its S3 credentials, the account ID, the bucket name and the custom domain's address in `deploy/.env` (see `.env.example`).
4. Set the bucket's CORS rules: `uv run deploy/cdn.py --cors` with a token that has Admin Read & Write, or paste the same rules in the bucket's Settings.

## Caching

`stars.bin`, `meta.json`, `names.json`, `structures.json` and the `star-types` files are sent with ETag and Last-Modified and `Cache-Control: no-cache`: each visit revalidates and gets a 304 while they are unchanged. Browsers do not keep a 255 MB file in their HTTP cache, so the viewer keeps `stars.bin` in Cache Storage and revalidates it by its ETag (`viewer/starcache.ts`). The JSON files and the viewer's pages are sent with brotli or gzip; `stars.bin` is sent as it is, with its Content-Length, and takes Range requests. The Caddy block leaves `stars.bin` out of `encode` for that reason.
