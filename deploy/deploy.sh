#!/usr/bin/env bash
# Deploy mw3d: build the viewer, send it and the data to the server, (re)start the container, check health.
#   deploy/deploy.sh          (or: make deploy)
#   deploy/deploy.sh --no-data   skip the data files (only the viewer and server changed)
# Settings come from deploy/.env (see deploy/.env.example). See deploy/README.md.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
[ -f deploy/.env ] || { echo "deploy/.env missing: copy deploy/.env.example and fill it in" >&2; exit 1; }
set -a; . deploy/.env; set +a
: "${MW3D_SSH:?}" "${MW3D_REMOTE_DIR:?}" "${MW3D_BIND:?}"
DATA=yes
[ "${1:-}" = "--no-data" ] && DATA=no

REMOTE="$MW3D_SSH:$MW3D_REMOTE_DIR"
ID="$(date -u +%Y%m%d-%H%M%S)-$(git rev-parse --short HEAD)"
[ -z "$(git status --porcelain)" ] || ID="$ID-dirty"
echo "release $ID"

echo "1/5 build the viewer"
(cd viewer && pnpm install --frozen-lockfile --silent && pnpm build >/dev/null)
[ -f viewer/dist/index.html ] || { echo "viewer/dist/index.html missing after build" >&2; exit 1; }

echo "2/5 stage the server image"
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/src"
cp deploy/Dockerfile server/serve.py server/stats.py server/pyproject.toml server/uv.lock viewer/cards.py "$STAGE/src/"

ssh "$MW3D_SSH" "mkdir -p $MW3D_REMOTE_DIR/releases/$ID $MW3D_REMOTE_DIR/logs $MW3D_REMOTE_DIR/data/look/cards $MW3D_REMOTE_DIR/data/look/sources $MW3D_REMOTE_DIR/data/structures $MW3D_REMOTE_DIR/data/stars"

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

echo "4/5 send the viewer and the server"
rsync -a viewer/dist/ "$REMOTE/releases/$ID/www/"
rsync -a "$STAGE/src/" "$REMOTE/releases/$ID/src/"
rsync -a deploy/remote.sh deploy/install-caddy.sh "$REMOTE/"
# settings for install-caddy.sh, which the owner runs on the server with sudo
ssh "$MW3D_SSH" "cat > $MW3D_REMOTE_DIR/caddy.env" <<EOF
MW3D_DOMAIN=${MW3D_DOMAIN:-mw3d.space}
MW3D_BIND=$MW3D_BIND
MW3D_PROXY_CONTAINER=${MW3D_PROXY_CONTAINER:-}
MW3D_CADDYFILE=${MW3D_CADDYFILE:-}
MW3D_CADDYFILE_IN_CONTAINER=${MW3D_CADDYFILE_IN_CONTAINER:-/etc/caddy/Caddyfile}
EOF

echo "5/5 start the container"
ssh "$MW3D_SSH" "MW3D_BIND='$MW3D_BIND' MW3D_PROXY_CONTAINER='${MW3D_PROXY_CONTAINER:-}' bash $MW3D_REMOTE_DIR/remote.sh start $ID"
echo "deployed $ID"
