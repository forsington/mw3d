#!/usr/bin/env bash
# Runs on the server, from the milkywayatlas folder, called by deploy.sh and rollback.sh over ssh.
#   remote.sh start <release>   build the image if needed, (re)start the container, check health
#   remote.sh rollback [release] start the release before the current one (or the one named)
#   remote.sh status            container state, health, releases
# Needs ATLAS_BIND (address:port to listen on); ATLAS_PROXY_CONTAINER is optional (health from inside it).
# Only ever touches the container named milkywayatlas and images named milkywayatlas
# (and, once, the container of the old name, mw3d, which it replaces).
set -euo pipefail
cd "$(dirname "$0")"
NAME=milkywayatlas
# docker's own settings folder, so a root-owned file in ~/.docker cannot stop a build
export DOCKER_CONFIG="$PWD/.docker"
mkdir -p "$DOCKER_CONFIG"
: "${ATLAS_BIND:?ATLAS_BIND not set}"

health() {  # wait for /healthz on the bind address, up to 90 s
  for _ in $(seq 1 45); do
    if curl -fsS --max-time 3 "http://$ATLAS_BIND/healthz" >/dev/null 2>&1; then
      echo "healthy on the bind address"
      return 0
    fi
    sleep 2
  done
  echo "no health on http://$ATLAS_BIND/healthz" >&2
  docker logs --tail 30 "$NAME" >&2 || true
  return 1
}

run() {  # run <release>
  local id=$1
  [ -d "releases/$id/www" ] || { echo "no release $id" >&2; return 1; }
  if ! docker image inspect "$NAME:$id" >/dev/null 2>&1; then
    # the classic builder: it works with old docker daemons and starts no BuildKit container
    DOCKER_BUILDKIT=0 docker build -q -t "$NAME:$id" "releases/$id/src" >/dev/null || { echo "image build failed" >&2; return 1; }
  fi
  mkdir -p logs || return 1
  if [ ! -s stats-password ]; then  # made once, here; never leaves the server
    (umask 077 && openssl rand -base64 33 | tr -d '/+=\n' > stats-password) || return 1
  fi
  chmod 600 stats-password || return 1
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  docker rm -f mw3d >/dev/null 2>&1 || true  # the old name: it holds the same address and port
  docker run -d --name "$NAME" --restart unless-stopped \
    --user "$(id -u):$(id -g)" --read-only --tmpfs /tmp:size=256m \
    --cap-drop ALL --security-opt no-new-privileges \
    --memory 2g --pids-limit 256 \
    --log-opt max-size=10m --log-opt max-file=3 \
    -p "$ATLAS_BIND:8000" \
    -v "$PWD/data:/data:ro" \
    -v "$PWD/releases/$id/www:/www:ro" \
    -v "$PWD/logs:/logs" \
    -v "$PWD/stats-password:/run/stats-password:ro" \
    -e ATLAS_STATS_PASSWORD_FILE=/run/stats-password \
    -e ATLAS_DATA_ORIGIN="${ATLAS_DATA_ORIGIN:-}" \
    "$NAME:$id" >/dev/null || { echo "container did not start" >&2; return 1; }
  health
}

case "${1:-}" in
  start)
    id=${2:?release}
    prev=$(cat current 2>/dev/null || true)
    if run "$id"; then
      if [ -n "$prev" ] && [ "$prev" != "$id" ]; then echo "$prev" > previous; fi
      echo "$id" > current
      # keep the newest three releases and their images
      for old in $(ls -1 releases | sort | head -n -3); do
        if [ "$old" != "$(cat previous 2>/dev/null)" ]; then
          rm -rf "releases/$old"
          docker image rm "$NAME:$old" >/dev/null 2>&1 || true
        fi
      done
    else
      if [ -n "$prev" ]; then
        echo "starting the last release, $prev, again" >&2
        run "$prev" || true
      fi
      exit 1
    fi
    ;;
  rollback)
    id=${2:-$(cat previous 2>/dev/null || true)}
    [ -n "$id" ] || { echo "no previous release recorded" >&2; exit 1; }
    cur=$(cat current 2>/dev/null || true)
    run "$id"
    echo "$id" > current
    [ -n "$cur" ] && echo "$cur" > previous
    ;;
  status)
    docker ps -a --filter "name=^/$NAME$" --format '{{.Names}} {{.Status}} {{.Image}}'
    echo "current: $(cat current 2>/dev/null || echo none), previous: $(cat previous 2>/dev/null || echo none)"
    echo "releases: $(ls -1 releases 2>/dev/null | tr '\n' ' ')"
    curl -fsS --max-time 3 "http://$ATLAS_BIND/healthz" || echo "no health"
    ;;
  *)
    echo "usage: remote.sh start <release> | rollback [release] | status" >&2
    exit 2
    ;;
esac

if [ -n "${ATLAS_PROXY_CONTAINER:-}" ] && [ "${1:-}" != status ]; then
  if docker exec "$ATLAS_PROXY_CONTAINER" wget -qO- "http://$ATLAS_BIND/healthz" >/dev/null 2>&1; then
    echo "healthy from inside $ATLAS_PROXY_CONTAINER"
  else
    echo "warning: $ATLAS_PROXY_CONTAINER cannot reach http://$ATLAS_BIND/healthz" >&2
  fi
fi
