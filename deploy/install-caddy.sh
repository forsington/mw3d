#!/usr/bin/env bash
# Run on the server, with sudo, to put the Milky Way Atlas behind the existing Caddy:
#   sudo ~/milkywayatlas/install-caddy.sh
# deploy.sh copies this file and caddy.env (the settings) beside each other in the milkywayatlas folder.
# It backs up the Caddyfile, takes out any block an earlier run of this script added (also under the old
# name, mw3d), appends the site block, validates, reloads Caddy gracefully, and puts the backup back if
# validation or the reload fails. ATLAS_OLD_DOMAINS, the site's earlier names, redirect to ATLAS_DOMAIN.
# Running it twice changes nothing.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
[ "$(id -u)" = 0 ] || { echo "run with sudo: sudo $0" >&2; exit 1; }
[ -f "$HERE/caddy.env" ] || { echo "$HERE/caddy.env missing: run deploy.sh first" >&2; exit 1; }
. "$HERE/caddy.env"
: "${ATLAS_DOMAIN:?}" "${ATLAS_BIND:?}" "${ATLAS_PROXY_CONTAINER:?}" "${ATLAS_CADDYFILE:?}"
IN=${ATLAS_CADDYFILE_IN_CONTAINER:-/etc/caddy/Caddyfile}
CF=$ATLAS_CADDYFILE
C=$ATLAS_PROXY_CONTAINER
OLD=${ATLAS_OLD_DOMAINS:-}
MARK='^# (mw3d|milkywayatlas) [(]added .* by install-caddy[.]sh[)]$'

# the block this script would write, without its dated marker line
block() {
  cat <<B
$ATLAS_DOMAIN {
    @compress not path /stars.bin
    encode @compress zstd gzip
    reverse_proxy $ATLAS_BIND
}

www.$ATLAS_DOMAIN {
    redir https://$ATLAS_DOMAIN{uri} permanent
}
B
  for d in $OLD; do
    printf '\n%s, www.%s {\n    redir https://%s{uri} permanent\n}\n' "$d" "$d" "$ATLAS_DOMAIN"
  done
}

# the Caddyfile without what earlier runs added: their marker lines, and every top-level site block
# whose first address is one of this site's names (new or old, with or without www.)
strip() {
  local names="$ATLAS_DOMAIN www.$ATLAS_DOMAIN" d
  for d in $OLD; do names="$names $d www.$d"; done
  awk -v mark="$MARK" -v names="$names" '
    BEGIN { n = split(names, a, " "); for (i = 1; i <= n; i++) ours[a[i]] = 1 }
    $0 ~ mark { next }
    !skip && /^[^ \t#]/ { first = $1; sub(/,$/, "", first); if (first in ours) { skip = 1; next } }
    skip { if (/^}/) skip = 0; next }
    { print }
  ' "$CF"
}

# compared without marker lines and with runs of blank lines squeezed, so a second run changes nothing
norm() { grep -vE "$MARK" | cat -s | sed -e :a -e '/^\n*$/{$d;N;ba' -e '}'; }
WANT=$( { strip | norm; printf '\n# milkywayatlas (added %s by install-caddy.sh)\n' "$(date +%Y-%m-%d)"; block; } )
if [ "$(norm < "$CF")" = "$(printf '%s\n' "$WANT" | norm)" ]; then
  echo "$ATLAS_DOMAIN is already in $CF as wanted: nothing to do"
  exit 0
fi

# the server must answer before Caddy is pointed at it
if ! docker exec "$C" wget -qO- "http://$ATLAS_BIND/healthz" >/dev/null 2>&1; then
  echo "$C cannot reach http://$ATLAS_BIND/healthz: deploy first" >&2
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

# written in place (>), so the file keeps its inode and the bind mount sees the change.
# stars.bin is not compressed: it is binary, and compressing it would drop Content-Length (the loading bar)
printf '%s\n' "$WANT" > "$CF"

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
echo "Caddy reloaded with $ATLAS_DOMAIN${OLD:+ (redirected: $OLD)}"

# the certificate can take a little while on first use; asked of the Caddy on this machine
for _ in $(seq 1 12); do
  if curl -fsS --max-time 5 --resolve "$ATLAS_DOMAIN:443:127.0.0.1" "https://$ATLAS_DOMAIN/healthz" >/dev/null 2>&1; then
    echo "https://$ATLAS_DOMAIN answers"
    exit 0
  fi
  sleep 5
done
echo "https://$ATLAS_DOMAIN does not answer yet: check the DNS records and 'docker logs $C'" >&2
echo "(to go back: cat $BACKUP > $CF && docker exec $C caddy reload --config $IN --adapter caddyfile)" >&2
