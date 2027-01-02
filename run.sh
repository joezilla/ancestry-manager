#!/usr/bin/env bash
# Build and run the dev server against the local ancestry data repo.
#
# nvm is a shell FUNCTION, not a binary, so it has to be sourced before it can
# be called — and it needs bash/zsh (the shebang matters; under /bin/sh nvm
# breaks). `nvm use` with no argument reads .nvmrc, which pins Node 24 (LTS), so the
# version lives in exactly one place.
#
# Use the pinned version: better-sqlite3 is a native module compiled against
# one Node ABI. Switching Node versions without `pnpm rebuild better-sqlite3`
# fails the whole suite at runtime with NODE_MODULE_VERSION errors.
set -eo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
if [ ! -s "$NVM_DIR/nvm.sh" ]; then
  echo "run.sh: nvm not found at $NVM_DIR/nvm.sh — install nvm or set NVM_DIR." >&2
  exit 1
fi
# nvm.sh trips over `set -u`, so keep it off while sourcing.
# shellcheck disable=SC1091
. "$NVM_DIR/nvm.sh"

# Use the .nvmrc version, installing it on first run if it's missing.
nvm use || nvm install

echo "run.sh: using node $(node -v)"

export OTLET_DATA_REPO_ROOT=~/src/jto-ancestry-tree-data

# Local settings and secrets (the R2 blob store keys): .env next to this script,
# or the file named by OTLET_ENV_FILE (e.g. the main checkout's .env when
# running from a worktree). Never committed (.gitignore).
ENV_FILE="${OTLET_ENV_FILE:-${ANCESTRY_ENV_FILE:-.env}}"  # ANCESTRY_ENV_FILE: the name before the rename
if [ -f "$ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
  echo "run.sh: loaded settings from $ENV_FILE"
else
  echo "run.sh: no $ENV_FILE; files in the blob store (R2) will not open" >&2
fi
pnpm build && pnpm dev
