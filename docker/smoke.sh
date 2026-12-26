#!/usr/bin/env bash
# Story 28.4 — build the image and prove the container keeps nothing inside it.
# Uses three temp folders (never your real data). Usage: docker/smoke.sh [--no-build]
set -euo pipefail
cd "$(dirname "$0")/.."

IMAGE="ancestry-manager:smoke"
NAME="ancestry-manager-smoke-$$"
PORT="${SMOKE_PORT:-3997}"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/ancestry-smoke.XXXXXX")"
mkdir -p "$TMP/config" "$TMP/state" "$TMP/data"
# As root (e.g. on Unraid), test the production uid; otherwise your own.
RUN_AS="${SMOKE_USER:-$( [ "$(id -u)" = 0 ] && echo 99:100 || echo "$(id -u):$(id -g)")}"
RUN_UID="${RUN_AS%%:*}"
cleanup() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  rm -rf "$TMP"
}
trap cleanup EXIT
say() { printf '[smoke] %s\n' "$*"; }
fail() { printf '[smoke] FAIL: %s\n' "$*" >&2; docker logs "$NAME" 2>&1 | tail -40 >&2 || true; exit 1; }

# A uid-only RUN_AS on a root host needs the temp folders owned by it.
[ "$(id -u)" = 0 ] && chown -R "$RUN_AS" "$TMP"/config "$TMP"/state "$TMP"/data

if [[ "${1:-}" != "--no-build" ]]; then
  say "building $IMAGE"
  start=$(date +%s)
  docker build -f docker/Dockerfile --build-arg APP_VERSION="smoke-$(git describe --tags --always 2>/dev/null || echo local)" -t "$IMAGE" . >"$TMP/build.log" 2>&1 || { tail -40 "$TMP/build.log" >&2; exit 1; }
  say "built in $(( $(date +%s) - start )) s; size $(docker image inspect "$IMAGE" --format '{{.Size}}' | awk '{printf "%.0f MB", $1/1e6}')"
fi

say "image holds no config, state, databases or keys"
found=$(docker run --rm --entrypoint sh "$IMAGE" -c 'find /app /root /home /config /state /data \( -name ".ancestry-manager.toml" -o -name ".ancestry-manager-state" -o -name "*.db" -o -name "secrets.json" -o -name "server-settings.json" -o -name "id_ed25519*" -o -name ".env" -o -name "ancestry-manager.env" \) -not -path "*/node_modules/*" 2>/dev/null || true')
[[ -z "$found" ]] || fail "found in the image: $found"

run() {
  docker run -d --name "$NAME" --user "$RUN_AS" -p "127.0.0.1:$PORT:3000" \
    -v "$TMP/config:/config" -v "$TMP/state:/state" -v "$TMP/data:/data" "$IMAGE" >/dev/null
}
wait_healthy() {
  for _ in $(seq 1 90); do
    if body=$(curl -fsS "http://127.0.0.1:$PORT/api/health" 2>/dev/null); then echo "$body"; return 0; fi
    docker inspect -f '{{.State.Running}}' "$NAME" 2>/dev/null | grep -q true || fail "container exited"
    sleep 2
  done
  fail "not healthy after 180 s"
}

say "first start as uid:gid $RUN_AS"
start=$(date +%s)
run
body=$(wait_healthy)
say "healthy in $(( $(date +%s) - start )) s: $body"
echo "$body" | grep -q '"server_mode":true' || fail "server_mode is not true"
uid=$(docker exec "$NAME" sh -c 'awk "/^Uid:/{print \$2}" /proc/1/status')
[[ "$uid" == "$RUN_UID" ]] || fail "process runs as uid $uid, expected $RUN_UID"
docker exec "$NAME" sh -c 'if [ -f /state/tmp/passwd ]; then export LD_PRELOAD=libnss_wrapper.so NSS_WRAPPER_PASSWD=/state/tmp/passwd NSS_WRAPPER_GROUP=/state/tmp/group; fi; ssh -V' >/dev/null 2>&1 \
  || fail "ssh can't run as uid $RUN_UID (no user entry): git over ssh would fail"
logs=$(docker logs "$NAME" 2>&1)
grep -q "Auth setup: open /setup" <<<"$logs" || fail "no auth setup code in the log (auth should be on in server mode)"
[[ -f "$TMP/state/auth.db" && -f "$TMP/state/index.db" ]] || fail "state was not written to /state"
[[ -f "$TMP/data/.ancestry-manager-state/server.lock" ]] || fail "no per-repo server lock in /data"

say "recreate the container: state survives"
docker rm -f "$NAME" >/dev/null
run
wait_healthy >/dev/null
[[ -f "$TMP/state/auth.db" ]] || fail "auth.db lost on recreate"
docker stop -t 60 "$NAME" >/dev/null
code=$(docker inspect -f '{{.State.ExitCode}}' "$NAME")
[[ "$code" == "0" ]] || fail "graceful stop exited with $code"
say "OK"
