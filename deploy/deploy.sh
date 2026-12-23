#!/usr/bin/env bash
# Deploy the Milky Way Atlas: build the viewer, send it and the data to the server, (re)start the container, check health.
#   deploy/deploy.sh          (or: make deploy)
#   deploy/deploy.sh --no-data   skip the data files (only the viewer and server changed)
# Settings come from deploy/.env (see deploy/.env.example). See deploy/README.md.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
[ -f deploy/.env ] || { echo "deploy/.env missing: copy deploy/.env.example and fill it in" >&2; exit 1; }
set -a; . deploy/.env; set +a
: "${ATLAS_SSH:?}" "${ATLAS_REMOTE_DIR:?}" "${ATLAS_BIND:?}"
DATA=yes
[ "${1:-}" = "--no-data" ] && DATA=no

REMOTE="$ATLAS_SSH:$ATLAS_REMOTE_DIR"
ID="$(date -u +%Y%m%d-%H%M%S)-$(git rev-parse --short HEAD)"
[ -z "$(git status --porcelain)" ] || ID="$ID-dirty"
echo "release $ID"

# The large files from a CDN (deploy/cdn.py, viewer/data.ts), if deploy/.env names one: sent there first, as the
# build needs their names. Without ATLAS_DATA_URL the site serves them itself, as before
VITE_DATA_URL="" VITE_DATA_FILES="" ATLAS_DATA_ORIGIN=""
if [ -n "${ATLAS_DATA_URL:-}" ]; then
  echo "0/5 the large files to the CDN"
  VITE_DATA_FILES=$(uv run --quiet deploy/cdn.py)
  VITE_DATA_URL=$ATLAS_DATA_URL
  ATLAS_DATA_ORIGIN=$(printf '%s' "$ATLAS_DATA_URL" | sed -E 's|^(https://[^/]+).*|\1|')
fi
export VITE_DATA_URL VITE_DATA_FILES

echo "1/5 build the viewer"
(cd viewer && pnpm install --frozen-lockfile --silent && pnpm build >/dev/null)
[ -f viewer/dist/index.html ] || { echo "viewer/dist/index.html missing after build" >&2; exit 1; }

echo "2/5 stage the server image"
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/src"
cp deploy/Dockerfile server/serve.py server/stats.py server/pyproject.toml server/uv.lock viewer/cards.py "$STAGE/src/"

ssh "$ATLAS_SSH" "mkdir -p $ATLAS_REMOTE_DIR/releases/$ID $ATLAS_REMOTE_DIR/logs $ATLAS_REMOTE_DIR/data/look/cards $ATLAS_REMOTE_DIR/data/look/sources $ATLAS_REMOTE_DIR/data/structures $ATLAS_REMOTE_DIR/data/stars"

if [ "$DATA" = yes ]; then
  echo "3/5 send the data (only what changed)"
  for f in look/stars.bin look/meta.json look/names.json look/sources/ident2.doc.gz \
           structures/look_structures.json stars/summary.json stars/naked_eye_unmeasured.parquet; do
    [ -f "data/$f" ] || { echo "data/$f missing: run make files" >&2; exit 1; }
  done
  # --delay-updates: a changed file replaces the old one only once it has fully arrived
  (cd data && rsync -a --partial --delay-updates --relative \
    look/stars.bin look/meta.json look/names.json look/sources/ident2.doc.gz \
    structures/look_structures.json stars/summary.json stars/naked_eye_unmeasured.parquet \
    "$REMOTE/data/")
  rsync -a --partial --delay-updates --delete data/look/cards/ "$REMOTE/data/look/cards/"
else
  echo "3/5 data skipped"
fi
# #71: the landing page's video for browsers without WebGPU (viewer/record-video.mjs); small, optional, sent with or
# without --no-data (rsync skips it when unchanged)
for f in look/atlas.mp4 look/atlas.webm look/atlas-phone.mp4 look/atlas-phone.webm look/atlas-poster.jpg; do
  if [ -f "data/$f" ]; then (cd data && rsync -a --partial --delay-updates --relative "$f" "$REMOTE/data/")
  else echo "data/$f missing: the landing page shows its still picture"; fi
done
# #67: the Star type map (viewer/star_types.py), 17 MB; optional too. The .json goes last: it is what offers the map
for f in look/star-types.bin look/star-types.json; do
  if [ -f "data/$f" ]; then (cd data && rsync -a --partial --delay-updates --relative "$f" "$REMOTE/data/")
  else echo "data/$f missing: the atlas has no Maps button"; fi
done

echo "4/5 send the viewer and the server"
rsync -a viewer/dist/ "$REMOTE/releases/$ID/www/"
rsync -a "$STAGE/src/" "$REMOTE/releases/$ID/src/"
rsync -a deploy/remote.sh deploy/install-caddy.sh "$REMOTE/"
# settings for install-caddy.sh, which the owner runs on the server with sudo
ssh "$ATLAS_SSH" "cat > $ATLAS_REMOTE_DIR/caddy.env" <<EOF
ATLAS_DOMAIN=${ATLAS_DOMAIN:-milkywayatlas.space}
ATLAS_OLD_DOMAINS="${ATLAS_OLD_DOMAINS:-}"
ATLAS_BIND=$ATLAS_BIND
ATLAS_PROXY_CONTAINER=${ATLAS_PROXY_CONTAINER:-}
ATLAS_CADDYFILE=${ATLAS_CADDYFILE:-}
ATLAS_CADDYFILE_IN_CONTAINER=${ATLAS_CADDYFILE_IN_CONTAINER:-/etc/caddy/Caddyfile}
EOF

echo "5/5 start the container"
ssh "$ATLAS_SSH" "ATLAS_BIND='$ATLAS_BIND' ATLAS_PROXY_CONTAINER='${ATLAS_PROXY_CONTAINER:-}' ATLAS_DATA_ORIGIN='$ATLAS_DATA_ORIGIN' bash $ATLAS_REMOTE_DIR/remote.sh start $ID"
echo "deployed $ID"
