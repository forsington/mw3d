#!/usr/bin/env bash
# Run once on the server, with sudo, to put mw3d behind the existing Caddy:
#   sudo ~/mw3d/install-caddy.sh
# deploy.sh copies this file and caddy.env (the settings) beside each other in the mw3d folder.
# It backs up the Caddyfile, appends the site block, validates, reloads Caddy gracefully,
# and puts the backup back if validation or the reload fails. Running it twice changes nothing.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
[ "$(id -u)" = 0 ] || { echo "run with sudo: sudo $0" >&2; exit 1; }
[ -f "$HERE/caddy.env" ] || { echo "$HERE/caddy.env missing: run deploy.sh first" >&2; exit 1; }
. "$HERE/caddy.env"
: "${MW3D_DOMAIN:?}" "${MW3D_BIND:?}" "${MW3D_PROXY_CONTAINER:?}" "${MW3D_CADDYFILE:?}"
IN=${MW3D_CADDYFILE_IN_CONTAINER:-/etc/caddy/Caddyfile}
CF=$MW3D_CADDYFILE
C=$MW3D_PROXY_CONTAINER

if grep -qE "^[[:space:]]*${MW3D_DOMAIN//./\\.}[[:space:]]*\{" "$CF"; then
  echo "$MW3D_DOMAIN is already in $CF: nothing to do"
  exit 0
fi

# the server must answer before Caddy is pointed at it
if ! docker exec "$C" wget -qO- "http://$MW3D_BIND/healthz" >/dev/null 2>&1; then
  echo "$C cannot reach http://$MW3D_BIND/healthz: deploy first" >&2
  exit 1
fi

BACKUP="$CF.bak-$(date +%Y%m%d-%H%M%S)"
cp -p "$CF" "$BACKUP"
echo "backup: $BACKUP"

restore() {
  echo "putting the backup back" >&2
  cat "$BACKUP" > "$CF"   # in place: the container mounts this very file
  docker exec "$C" caddy reload --config "$IN" --adapter caddyfile >/dev/null 2>&1 || true
}

# appended in place (>>), so the file keeps its inode and the bind mount sees the change.
# stars.bin is not compressed: it is binary, and compressing it would drop Content-Length (the loading bar)
cat >> "$CF" <<EOF

# mw3d (added $(date +%Y-%m-%d) by install-caddy.sh)
$MW3D_DOMAIN {
    @compress not path /stars.bin
    encode @compress zstd gzip
    reverse_proxy $MW3D_BIND
}

www.$MW3D_DOMAIN {
    redir https://$MW3D_DOMAIN{uri} permanent
}
EOF

if ! docker exec "$C" caddy validate --config "$IN" --adapter caddyfile; then
  echo "validation failed" >&2
  restore
  exit 1
fi
if ! docker exec "$C" caddy reload --config "$IN" --adapter caddyfile; then
  echo "reload failed" >&2
  restore
  exit 1
fi
echo "Caddy reloaded with $MW3D_DOMAIN"

# the certificate can take a little while on first use; asked of the Caddy on this machine
for _ in $(seq 1 12); do
  if curl -fsS --max-time 5 --resolve "$MW3D_DOMAIN:443:127.0.0.1" "https://$MW3D_DOMAIN/healthz" >/dev/null 2>&1; then
    echo "https://$MW3D_DOMAIN answers"
    exit 0
  fi
  sleep 5
done
echo "https://$MW3D_DOMAIN does not answer yet: check the DNS records and 'docker logs $C'" >&2
echo "(the block stays; to take it out: cat $BACKUP > $CF && docker exec $C caddy reload --config $IN --adapter caddyfile)" >&2
