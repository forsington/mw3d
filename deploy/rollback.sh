#!/usr/bin/env bash
# Start the release before the current one again (or the one named), with its own viewer and image.
#   deploy/rollback.sh             the previous release
#   deploy/rollback.sh <release>   a named one (deploy/rollback.sh --status lists them)
# The data files are shared by all releases and are not rolled back.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . deploy/.env; set +a
: "${ATLAS_SSH:?}" "${ATLAS_REMOTE_DIR:?}" "${ATLAS_BIND:?}"
cmd="rollback ${1:-}"
[ "${1:-}" = "--status" ] && cmd=status
ssh "$ATLAS_SSH" "ATLAS_BIND='$ATLAS_BIND' ATLAS_PROXY_CONTAINER='${ATLAS_PROXY_CONTAINER:-}' ATLAS_DATA_ORIGIN='$(printf '%s' "${ATLAS_DATA_URL:-}" | sed -E 's|^(https://[^/]+).*|\1|')' bash $ATLAS_REMOTE_DIR/remote.sh $cmd"
