#!/usr/bin/env bash
# Story 28.4 — build the image and prove the container keeps nothing inside it.
# It also proves ffprobe works in the image: an uploaded WAV (generated here) gets a duration.
# Uses three temp folders (never your real data). Usage: docker/smoke.sh [--no-build]
# SMOKE_IMAGE picks the image (default otlet:smoke); CI passes the image it just built.
set -euo pipefail
cd "$(dirname "$0")/.."

IMAGE="${SMOKE_IMAGE:-otlet:smoke}"
NAME="otlet-smoke-$$"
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
found=$(docker run --rm --entrypoint sh "$IMAGE" -c 'find /app /root /home /config /state /data \( -name ".otlet.toml" -o -name ".otlet-state" -o -name ".ancestry-manager.toml" -o -name ".ancestry-manager-state" -o -name "*.db" -o -name "secrets.json" -o -name "server-settings.json" -o -name "id_ed25519*" -o -name ".env" -o -name "otlet.env" -o -name "ancestry-manager.env" \) -not -path "*/node_modules/*" 2>/dev/null || true')
[[ -z "$found" ]] || fail "found in the image: $found"

run() {
  docker run -d --name "$NAME" --user "$RUN_AS" -p "127.0.0.1:$PORT:3000" \
    -v "$TMP/config:/config" -v "$TMP/state:/state" -v "$TMP/data:/data" "$@" "$IMAGE" >/dev/null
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
[[ -f "$TMP/data/.otlet-state/server.lock" ]] || fail "no per-repo server lock in /data"

say "first-run setup through the API: owner, empty archive, basics, finish"
echo "$body" | grep -q '"status":"setup-required"' || fail "a fresh install should report setup-required"
code=$(grep -o 'enter code [A-Z0-9-]*' <<<"$logs" | awk '{print $3}' | tail -1)
[[ -n "$code" ]] || fail "no setup code in the log"
JAR="$TMP/cookies"
PW="smoke-$(openssl rand -hex 12 2>/dev/null || date +%s%N)"
B="http://127.0.0.1:$PORT"
csrf=$(curl -fsS -c "$JAR" -H 'content-type: application/json' -H "Origin: $B" \
  -d "{\"code\":\"$code\",\"username\":\"owner\",\"display_name\":\"Smoke Owner\",\"password\":\"$PW\"}" "$B/api/auth/setup" \
  | sed -E 's/.*"csrf_token":"([^"]+)".*/\1/')
[[ -n "$csrf" ]] || fail "owner setup failed"
api() { curl -fsS -b "$JAR" -c "$JAR" -H 'content-type: application/json' -H "Origin: $B" -H "X-CSRF-Token: $csrf" "$@"; }
[[ "$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" "$B/api/people")" == "503" ]] || fail "the app answered before the server setup finished"
api -X PUT -d '{"repo":{"mode":"empty"},"basics":{"git_identity_name":"Smoke Server","git_identity_email":"smoke@example.invalid"}}' "$B/api/server/settings" >/dev/null || fail "saving the setup failed"
api -X POST -d '{}' "$B/api/server/finish" >/dev/null || fail "finish was refused"
for _ in $(seq 1 60); do
  phase=$(api "$B/api/server/setup" | sed -E 's/.*"phase":"([a-z-]+)".*/\1/')
  [[ "$phase" == "ready" || "$phase" == "failed" ]] && break
  sleep 1
done
[[ "$phase" == "ready" ]] || fail "setup did not finish (phase $phase)"
curl -fsS "$B/api/health" | grep -q '"status":"ready"' || fail "health is not ready after setup"
[[ "$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" "$B/api/people")" != "503" ]] || fail "the app still answers setup-required after setup"
[[ -d "$TMP/data/.git" && -f "$TMP/config/server-settings.json" ]] || fail "setup did not write the repo and the settings to the volumes"
say "setup finished in place (no restart)"

say "ffprobe runs in the container, and an uploaded WAV gets a duration"
docker exec "$NAME" ffprobe -version >/dev/null 2>&1 || fail "ffprobe -version failed in the container"
probe=$(docker logs "$NAME" 2>&1 | grep 'ffprobe_probe' || true)
grep -q '"available":true' <<<"$probe" || fail "the startup log has no ffprobe_probe with available: true"
# One second of silence: 8 kHz, mono, 8-bit PCM (44-byte header + 8000 samples), made here, no media download.
WAV="$TMP/smoke-tone.wav"
{
  printf 'RIFF\144\037\000\000WAVEfmt \020\000\000\000\001\000\001\000\100\037\000\000\100\037\000\000\001\000\010\000data\100\037\000\000'
  head -c 8000 /dev/zero | LC_ALL=C tr '\0' '\200'
} >"$WAV"
[[ "$(wc -c <"$WAV" | tr -d ' ')" == "8044" ]] || fail "the test WAV is not 8044 bytes"
field() { sed -nE "s/.*\"$1\":(\"[^\"]*\"|[0-9]+).*/\1/p"; }
up=$(curl -fsS -b "$JAR" -H "Origin: $B" -H "X-CSRF-Token: $csrf" -F "file=@$WAV;type=audio/wav;filename=smoke-tone.wav" "$B/api/upload_attachment") \
  || fail "uploading the WAV failed"
att=$(field attachment_id <<<"$up")
[[ -n "$att" && "$(field kind <<<"$up")" == '"audio"' ]] || fail "the WAV upload was not stored as audio"
create="{\"attachment_id\":$att,\"kind\":$(field kind <<<"$up"),\"mime\":$(field mime <<<"$up"),\"local_path\":$(field local_path <<<"$up"),\"sha256\":$(field sha256 <<<"$up"),\"size_bytes\":$(field size_bytes <<<"$up"),\"original_filename\":\"smoke-tone.wav\",\"direct_execute\":true}"
created=$(api -H 'x-ai-model: human-ui' -H 'x-ai-version: 1' -H 'x-ai-prompt-template-id: spa-reasoning-edit-v1' \
  -d "$create" "$B/api/create_attachment") || fail "create_attachment for the WAV was refused"
grep -q '"status":"applied"' <<<"$created" || fail "create_attachment for the WAV was not applied"
entity=$(api "$B/api/get_entity?id=${att//\"/}") || fail "reading the WAV attachment failed"
grep -qE '"duration_seconds":(1|1\.0+|0\.9[0-9]*)[,}]' <<<"$entity" || fail "the WAV attachment has no duration of about 1 s (ffprobe did not run)"
grep -q '"codec":"pcm_u8"' <<<"$entity" || fail "the WAV attachment has no codec pcm_u8"
say "ffprobe: WAV attachment has duration 1 s and codec pcm_u8"

say "recreate as a server from before the rename: old state folder name and env names carry over"
docker rm -f "$NAME" >/dev/null
mv "$TMP/data/.otlet-state" "$TMP/data/.ancestry-manager-state"
run -e ANCESTRY_SESSION_IDLE_DAYS=7
wait_healthy | grep -q '"status":"ready"' || fail "with the old names the server should be ready, not back in setup"
[[ -f "$TMP/data/.otlet-state/server.lock" && ! -d "$TMP/data/.ancestry-manager-state" ]] || fail "the old state folder was not renamed to .otlet-state"
[[ -f "$TMP/data/.ancestry-manager-state" ]] || fail "no note file left at the old state folder's path (an older version could start there)"
# Read the log first: `docker logs | grep -q` fails under pipefail when grep stops early (SIGPIPE).
logs=$(docker logs "$NAME" 2>&1)
grep -q "ANCESTRY_SESSION_IDLE_DAYS is an old name" <<<"$logs" || fail "no warning for the old env name"
say "old names: folder renamed (note file left behind), env name read with a warning"

say "an old-name override beats the image's default, and an empty new name does not block it"
docker rm -f "$NAME" >/dev/null
mkdir -p "$TMP/state/old-name-probe"
[ "$(id -u)" = 0 ] && chown -R "$RUN_AS" "$TMP/state/old-name-probe"
run -e OTLET_STATE_DIR= -e ANCESTRY_STATE_DIR=/state/old-name-probe
wait_healthy >/dev/null
[[ -f "$TMP/state/old-name-probe/auth.db" ]] || fail "ANCESTRY_STATE_DIR was ignored: the image default (or the empty OTLET_STATE_DIR) won"
logs=$(docker logs "$NAME" 2>&1)
grep -q "ANCESTRY_STATE_DIR is an old name; rename it" <<<"$logs" || fail "no warning for ANCESTRY_STATE_DIR"
say "old-name override: state written to /state/old-name-probe"

say "recreate the container: state survives"
docker rm -f "$NAME" >/dev/null
run
wait_healthy | grep -q '"status":"ready"' || fail "after a recreate the server should be ready, not back in setup"
[[ -f "$TMP/state/auth.db" ]] || fail "auth.db lost on recreate"
docker stop -t 60 "$NAME" >/dev/null
code=$(docker inspect -f '{{.State.ExitCode}}' "$NAME")
[[ "$code" == "0" ]] || fail "graceful stop exited with $code"
say "OK"
