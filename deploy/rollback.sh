#!/usr/bin/env bash
# Start the release before the current one again (or the one named), with its own viewer and image.
#   deploy/rollback.sh             the previous release
#   deploy/rollback.sh <release>   a named one (deploy/rollback.sh --status lists them)
# The data files are shared by all releases and are not rolled back.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . deploy/.env; set +a
: "${MW3D_SSH:?}" "${MW3D_REMOTE_DIR:?}" "${MW3D_BIND:?}"
cmd="rollback ${1:-}"
[ "${1:-}" = "--status" ] && cmd=status
ssh "$MW3D_SSH" "MW3D_BIND='$MW3D_BIND' MW3D_PROXY_CONTAINER='${MW3D_PROXY_CONTAINER:-}' bash $MW3D_REMOTE_DIR/remote.sh $cmd"
