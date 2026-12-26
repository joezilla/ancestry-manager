#!/usr/bin/env bash
# Story 28.7 — back up the app's own folders (config/ and state/) on the host.
# GitHub holds the data repo and R2 the binaries; config/ (settings, secrets,
# deploy key) and state/ (users, upload queue not yet in R2, index) live only here.
#
#   ANCESTRY_APPDATA=/mnt/cache/appdata/ancestry-manager docker/backup-appdata.sh [backup-dir] [keep]
#
# Stops the container for a quiet copy (SQLite and the upload queue), archives
# config/ and state/ (the index is skipped: it is rebuilt), starts it again,
# and keeps the newest <keep> archives (default 14). Run it from cron or the
# Unraid User Scripts plugin, e.g. nightly. Restore: stop, untar over the
# folders, start (see docs/operating/unraid.md).
set -euo pipefail
APPDATA="${ANCESTRY_APPDATA:?set ANCESTRY_APPDATA to the folder that holds config/, state/ and data/}"
DEST="${1:-$APPDATA/backups}"
KEEP="${2:-14}"
NAME="${ANCESTRY_CONTAINER:-ancestry-manager}"
STAMP="$(date +%Y-%m-%dT%H-%M-%S)"
mkdir -p "$DEST"

was_running=false
if docker inspect -f '{{.State.Running}}' "$NAME" 2>/dev/null | grep -q true; then
  was_running=true
  echo "[backup] stopping $NAME (it finishes queued writes first)"
  docker stop -t 120 "$NAME" >/dev/null
fi
restart() { if $was_running; then echo "[backup] starting $NAME"; docker start "$NAME" >/dev/null; fi; }
trap restart EXIT

archive="$DEST/ancestry-manager-appdata-$STAMP.tar.gz"
tar -C "$APPDATA" --exclude='state/index.db' --exclude='state/index.db-wal' --exclude='state/index.db-shm' \
    --exclude='state/blob-cache' --exclude='state/tmp' --exclude='state/upload-tmp' \
    -czf "$archive.partial" config state
mv "$archive.partial" "$archive"
chmod 600 "$archive"   # it holds secrets.json and the deploy key
echo "[backup] wrote $archive ($(du -h "$archive" | cut -f1))"

# Keep the newest $KEEP archives.
ls -1t "$DEST"/ancestry-manager-appdata-*.tar.gz 2>/dev/null | tail -n +$((KEEP + 1)) | while read -r old; do
  rm -f -- "$old"
  echo "[backup] removed old $old"
done
