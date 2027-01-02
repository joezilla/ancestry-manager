# Running ancestry-manager with Docker

This runs the app as one container on an always-on machine on your home network: an Unraid box, a NAS, or a small server. The design is ADR-P5 in `architecture.md`, and the details are in `docs/design/server-deployment-spec.md`. For Unraid-specific steps, see `docs/operating/unraid.md`.

**The image holds only the app's code.** Everything it keeps lives in three folders on the host:

| Host folder (under `ANCESTRY_APPDATA`) | In the container | Holds |
|---|---|---|
| `config/` | `/config` | Settings written by the first-run setup (`server-settings.json`), secrets (`secrets.json`, mode 0600), the server's SSH key for GitHub (`ssh/`), and optionally your hand-edited `.ancestry-manager.toml` |
| `state/` | `/state` | The user database (`auth.db`), the search index, the blob cache and **upload queue**, MCP settings |
| `data/` | `/data` | The data repo: the git checkout of your archive |

You can delete and recreate the container at any time; nothing is lost. Back up `config/` and `state/`. GitHub holds `data/`, and R2 holds the binaries.

## Use the published image (recommended)

CI publishes `ghcr.io/joezilla/ancestry-manager` on every passing push: `:latest` from `main`, `:dev` from `dev`, and `:sha-<commit>` for each build ([`ci-cd.md`](ci-cd.md)). The image is public, so no login is needed. It's built for linux/amd64 only; on an Apple Silicon Mac, build locally instead (next section).

```bash
mkdir -p /srv/ancestry-manager/{config,state,data} && sudo chown -R 99:100 /srv/ancestry-manager
docker run -d --name ancestry-manager --user 99:100 --stop-timeout 120 --memory 2g --restart unless-stopped \
  -p 3000:3000 -e TZ=America/New_York \
  -v /srv/ancestry-manager/config:/config -v /srv/ancestry-manager/state:/state -v /srv/ancestry-manager/data:/data \
  ghcr.io/joezilla/ancestry-manager:latest
```

Or keep using compose with `ANCESTRY_IMAGE=ghcr.io/joezilla/ancestry-manager:latest` in `docker/.env`, then `docker compose -f docker/docker-compose.yml up -d --pull always --no-build`.

To update: pull the new image and recreate the container. Back up `state/` first, because database upgrades only go forward.

## Build and start from a checkout

From a checkout of this app repository:

```bash
export ANCESTRY_APPDATA=/path/on/the/host/ancestry-manager   # holds config/, state/, data/
mkdir -p "$ANCESTRY_APPDATA"/{config,state,data}
sudo chown -R 99:100 "$ANCESTRY_APPDATA"/{config,state,data}   # the container's user (Unraid: nobody:users); not the app checkout
export APP_VERSION=$(git describe --tags --always)
docker compose -f docker/docker-compose.yml up -d --build
docker compose -f docker/docker-compose.yml logs -f            # look for "Auth setup: open /setup and enter code …"
```

Then open `http://<host>:3000/setup` and enter the code from the log.

### First-run setup

A fresh install opens a short setup in the browser (Story 28.6). Until you finish it, the app answers only health, sign-in and the setup itself.

1. **Setup code**, from the log.
2. **Owner account**: your login.
3. **Data repo:**
   - **Clone from GitHub** (enter the SSH address, `git@github.com:you/repo.git`). Press **Create SSH key** and register the shown public key on GitHub with write access, then **Test access**. Either on the repository only (recommended: the repository's own *Settings* tab → *Deploy keys*, under Security → *Add deploy key*, tick *Allow write access*), or on your account (*your picture → Settings → SSH and GPG keys → New SSH key*, which reaches every repository you can).
   - Or **start an empty archive**.
4. **Binaries:** Cloudflare R2 (endpoint, bucket and keys, then **Test connection**), a folder on the server, or none for now. Keys are stored in `config/secrets.json` and never shown again.
5. **Basics:** the server's commit name and email, and how often to push.
6. **Finish:** the app clones, builds the index and starts syncing, with progress shown, then opens normally. No restart is needed.

Anything you set in the env file (`docker/.env`) appears locked in the setup ("Set by the environment").

If you mount a `data/` folder that already holds a checkout with commits, the setup is skipped. Use **Settings → Server** for the SSH key, binaries and basics.

**Settings → Server** (owner only) shows the GitHub sync state with **Sync now** and **Resume**, plus the SSH key, binaries and basics. Changes apply at once. If pushing is paused by a conflict, a banner says so on every page.

### Settings you can pass

| Variable (compose or shell) | Default | Meaning |
|---|---|---|
| `ANCESTRY_APPDATA` | (required) | Host folder holding `config/`, `state/`, `data/` |
| `ANCESTRY_PORT` | 3000 | Host port |
| `PUID` / `PGID` | 99 / 100 | The uid and gid the app runs as; they must own the three folders |
| `TZ` | UTC | Time zone |
| `APP_VERSION` | `local` | Image tag and the version the app reports |

All settings, the ones above and the optional app settings and secrets, go in one env file: copy `docker/stack.env.example` to `docker/.env` (git ignores it). The compose file passes each app setting into the container. A value left empty counts as unset, so the first-run setup handles it. Anything you do set overrides the setup and appears locked in the browser. The full list is in spec §3.

Requirements: Docker Compose **2.24 or newer**. Don't set `PORT` or `HOST`: the compose file maps the container's fixed port 3000, and the health check calls it. Use `ANCESTRY_PORT` for the host port. The container is named `ancestry-manager`, so run one stack per host, and remove an Unraid template container of the same name first.

If a folder isn't writable, the container stops with exit code 78 and a `chown` hint. With `restart: unless-stopped` it keeps retrying until you fix the folder (watch `docker logs`).

## What the container does

- It runs in **server mode** (`ANCESTRY_SERVER_MODE=on`), which means:
  - sign-in is always on;
  - the app listens on the home network;
  - MCP is served over HTTP at `/mcp` (personal tokens);
  - logs are JSON lines on stderr (`docker logs`).
- **It runs as a non-root user** (`user:` in the compose file). If a folder isn't writable, it stops with a message naming the uid and the `chown` to run.
- **Health:** `GET /api/health` answers 200 when the app is ready or waiting for setup. The image's `HEALTHCHECK` uses it.
- **Stopping:** `docker compose stop` (or Unraid's stop) sends SIGTERM. The app finishes in-flight requests and queued writes and flushes uploads, all bounded, before it exits. The compose file allows 120 s.
- **Plain http on the LAN** is accepted, and the app warns about it in the log. Remote access with TLS is Epic 30.
- **Audio/video metadata is on.** The image includes `ffprobe` (Debian's `ffmpeg` package), so audio and video uploads get their duration, codec, bitrate and (for video) dimensions. The startup log says `ffprobe_probe` with `available: true`. If extraction fails for a file, the upload still succeeds without the metadata, and the log says `ffprobe_failed`.

## Keeping GitHub in sync

In server mode the app keeps its checkout (`data/`) in step with the GitHub repository on its own (Story 28.5):

- **When it runs:** every 15 minutes (`ANCESTRY_PUSH_INTERVAL_MINUTES`), a minute after the last change, and once shortly after start. It **fetches first**.
  - If only GitHub moved (for example you pushed from your Mac), it fast-forwards and the search index follows.
  - If both moved, it makes a **merge commit** (never a rebase) and pushes.
- **On a conflict** (the same record changed on both sides), it pushes nothing and **keeps every commit locally**. You resolve it on your Mac or by hand in `data/`, then press **Resume** in Settings → Server. The API equivalent is `POST /api/server/sync/resume`. Status: `GET /api/server/sync` (owner only).
- **Network or key problems** retry after 1, 2, 4 … up to 60 minutes.
- **Branches and snapshots** (Story 29.10): after main, each run also pushes every other branch, the `snap/…`, `discarded/…` and `merged/…` tags (new ones only), and removes from GitHub the branches discarded or merged here (only once their tag is on GitHub, and only branches this server pushed itself). A branch this server pushed before is updated with a lease (so a branch someone else moved on GitHub is not overwritten); one it never pushed is not forced over a GitHub branch with other history. It fetches only main and snapshots. A failure here (*Settings → Server* says how many could not be sent) retries on its own schedule (1, 2, 4 … 60 minutes) and never holds up main. A branch or snapshot whose name GitHub already has with other history is never overwritten: *Settings → Server* reports it until you rename it on one side or delete it on GitHub (it is not retried on the back-off schedule), and it lists branches deleted here that stay on GitHub. *Sync now* retries at once. What was pushed is remembered in `/state/pushed-refs.json`.
- **Credentials:** an SSH key the setup creates in `config/ssh/` (register it on GitHub with write access, on the repository or your account). GitHub's host keys are pinned there too.
- **At start**, the index catches up with any commits it hasn't seen. A fresh clone is indexed in full.
- **Your Mac:** use the server (browser, and MCP at `http://<host>:3000/mcp` with a personal token). If you edit offline in local mode, pull before and push after. Editing the same record in both places causes a conflict that pauses the server's pushes until you resolve it.

## Updating and rolling back

```bash
git pull                                        # in the app checkout
docker compose -f docker/docker-compose.yml stop
cp -a "$ANCESTRY_APPDATA/state" "$ANCESTRY_APPDATA/state.backup-$(date +%F)"   # migrations are forward-only
export APP_VERSION=$(git describe --tags --always)
docker compose -f docker/docker-compose.yml up -d --build
```

**To roll back:**
1. `git checkout <previous tag>` in the app checkout.
2. Stop the container and restore the `state/` backup taken before the update.
3. `docker compose up -d --build`.

The database migrations only go forward, so an older image must not open a `state/` folder that a newer one has upgraded.

## Running a maintenance command

The CLIs are in the image. Run them through the entrypoint's `cli` mode, which sets up the same user entry and folders as the server (so git over ssh works):

```bash
docker compose -f docker/docker-compose.yml exec ancestry-manager node /app/docker/entrypoint.mjs cli auth/list-users.ts
```

Commands that need the server stopped (`blobs:gc --delete`, `index:rebuild`, `state:move`) refuse while it runs. Stop the service, then run `docker compose -f docker/docker-compose.yml run --rm ancestry-manager cli index/rebuild.ts --repo /data`.

## Smoke test

`docker/smoke.sh` does the following, using temp folders only:
1. builds the image;
2. checks that it contains no settings, state, databases or keys;
3. runs it as your uid and waits for it to be healthy in server mode;
4. checks that the state landed in `/state` and the lock in `/data`;
5. runs the first-run setup through the API;
6. checks that `ffprobe` runs in the container and that a short WAV it generates (no downloaded media) gets a duration and codec when uploaded;
7. recreates the container;
8. checks a graceful stop exits 0.

`docker/smoke.sh --no-build` reuses the last build.
