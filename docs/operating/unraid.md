# Running ancestry-manager on Unraid

This is the runbook for the home server (Epic 28, ADR-P5). The general Docker guide is [`running-with-docker.md`](running-with-docker.md). This page adds the Unraid-specific choices and the routine tasks.

What runs where:
- **Unraid:** one container, `ancestry-manager`, built from this repository and reachable on your home network.
- **GitHub:** the data repo. The server pushes to it and pulls from it on its own.
- **Cloudflare R2:** the binaries.
- **Your Mac:** uses the server through the browser and MCP.

## 1. Folders: on a pool, never `/mnt/user`

| Host folder | Mounted at | Notes |
|---|---|---|
| `/mnt/cache/appdata/ancestry-manager/config` | `/config` | settings, `secrets.json`, deploy key |
| `/mnt/cache/appdata/ancestry-manager/state` | `/state` | users (`auth.db`), index, upload queue |
| `/mnt/cache/appdata/ancestry-manager/data` | `/data` | the git checkout |
| `/mnt/cache/appdata/ancestry-manager/app` | (not mounted) | this repository, to build the image |

- **Use the pool path** (`/mnt/cache/...`, or your pool's name), **not** `/mnt/user/appdata/...`. SQLite databases reached through Unraid's user-share layer (FUSE, `shfs`) are reported to get corrupted, especially while the mover or a backup runs. The app warns at start if `/state` or `/data` is on a FUSE share.
- **Set the `appdata` share to stay on the pool:** *Shares → appdata → Primary storage: cache, Secondary storage: none* (no mover), with **Exclusive access** on if your Unraid version offers it.
- **Never point an existing `state/` folder at the other path** (`/mnt/user` vs `/mnt/cache`) after it is in use. Stop, copy, then change.

Create the folders once (Unraid terminal):

```bash
mkdir -p /mnt/cache/appdata/ancestry-manager/{config,state,data}
chown -R 99:100 /mnt/cache/appdata/ancestry-manager/{config,state,data}   # nobody:users, the container's user
git clone https://github.com/<you>/ancestry_manager.git /mnt/cache/appdata/ancestry-manager/app   # the app, not your data
```

## 2. Install with Compose Manager Plus

1. **Install the plugin.** In *Apps* (Community Applications), install **Compose Manager Plus**. The older *Docker Compose Manager* plugin is deprecated.
2. **Create the stack.** *Docker → Compose → Add New Stack*, named `ancestry-manager`, then set its compose file path to `/mnt/cache/appdata/ancestry-manager/app/docker/docker-compose.yml`. The plugin supports an external compose path per stack.
3. **Environment.** In the stack's env settings (or a `.env` next to the compose file), set:

   ```
   ANCESTRY_APPDATA=/mnt/cache/appdata/ancestry-manager
   ANCESTRY_PORT=3000
   TZ=Europe/Berlin            # your time zone
   APP_VERSION=v1.5.0          # what `git describe` says; used as the image tag
   ```

   The full list of settings, with comments, is in `app/docker/stack.env.example`; paste what you need into the same ENV file. Anything set there is locked in the browser.
4. **Start.** *Compose Up* builds the image on Unraid and starts it. The first build takes a few minutes.
5. **Logs.** In *Docker → ancestry-manager → Logs*, look for `Auth setup: open /setup and enter code XXXX-XXXX`.

From the terminal instead:

```bash
cd /mnt/cache/appdata/ancestry-manager/app
ANCESTRY_APPDATA=/mnt/cache/appdata/ancestry-manager APP_VERSION=$(git describe --tags --always) \
  docker compose -f docker/docker-compose.yml up -d --build
```

## 3. First-run setup (in the browser)

Open `http://<unraid-ip>:3000/setup`:

1. Enter the setup code from the log, then create the owner (you).
2. **Data repo:** *Clone from GitHub*, with the SSH address of your data repo (`git@github.com:<you>/<data-repo>.git`).
   - Press **Create deploy key**, copy the key, and add it on GitHub (*repo → Settings → Deploy keys → Add deploy key*, tick **Allow write access**).
   - Then press **Test access**: both read and write need a ✓.
3. **Binaries:** Cloudflare R2, with the endpoint `https://<account-id>.r2.cloudflarestorage.com`, the bucket and an access key with read/write on that bucket. Press **Test connection**.
4. **Basics:** the server's commit name and email, and the push interval (default 15 minutes).
5. **Finish.** The clone, the index build and the first sync run with progress shown, then the archive opens.

**After the history rewrite (26.7 T11),** clone the **new** repository here. Until then the repo is large (`.git` about 2.8 GB): the clone takes a while and needs about 3.5 GB on the pool.

## 4. Your Mac and family

- **Browser:** `http://<unraid-ip>:3000`. The owner adds family members in *Settings → Users and activity*. Viewers see everything and change nothing.
- **MCP** (Claude Code / Claude Desktop on the Mac): create a personal token in *Settings → Personal tokens*, then point the client at `http://<unraid-ip>:3000/mcp` with `Authorization: Bearer <token>`. Details are in [`mcp-over-http.md`](mcp-over-http.md#using-the-home-server).
- **Offline work on the Mac (local mode):**
  1. Pull first (`git pull` in your local data repo).
  2. Work.
  3. Push when you're back.
  4. The server merges your push on its next sync.

  Don't edit the same record on both sides while offline: that causes a conflict. The server then pauses pushing (nothing is lost) and shows a banner until you resolve it and press **Resume** in *Settings → Server*.

## 5. Backups

GitHub holds the data, and R2 holds the binaries. Back up `config/` and `state/` yourself: they hold the users, the deploy key and the R2 keys, plus **uploads not yet sent to R2**.

**Option A, the script.** Nightly, with the **User Scripts** plugin:

```bash
ANCESTRY_APPDATA=/mnt/cache/appdata/ancestry-manager \
  /mnt/cache/appdata/ancestry-manager/app/docker/backup-appdata.sh /mnt/user/backups/ancestry-manager 14
```

The script stops the container (it finishes queued writes first), archives `config/` and `state/` (the index is skipped and rebuilt on demand), starts it again and keeps 14 archives. The archives are mode 0600 because they contain secrets. Writing the **backup** to `/mnt/user/...` is fine; it isn't SQLite in use.

**Option B: the Appdata Backup plugin.** Include `ancestry-manager`. It stops containers while copying.

**Restore:**

```bash
docker stop -t 120 ancestry-manager
cd /mnt/cache/appdata/ancestry-manager && mv state state.broken && mv config config.broken
tar -xzf /mnt/user/backups/ancestry-manager/ancestry-manager-appdata-<time>.tar.gz
chown -R 99:100 config state
docker start ancestry-manager    # no index in the archive: it is rebuilt in full from data/ on start
```

## 6. Update and roll back

```bash
cd /mnt/cache/appdata/ancestry-manager/app
git fetch --tags && git checkout <new tag or main>
ANCESTRY_APPDATA=/mnt/cache/appdata/ancestry-manager ./docker/backup-appdata.sh   # migrations only go forward: back up first
APP_VERSION=$(git describe --tags --always) ANCESTRY_APPDATA=/mnt/cache/appdata/ancestry-manager \
  docker compose -f docker/docker-compose.yml up -d --build
```

**To roll back:**
1. `git checkout <previous tag>`.
2. Stop the container.
3. Restore the `state/` backup taken before the update, since a newer version may have upgraded `auth.db` and the index.
4. `up -d --build`.

## 7. When something is wrong

| Symptom | Where to look / what to do |
|---|---|
| The container keeps restarting, log says "… is not writable by uid 99" | `chown -R 99:100` the folder it names |
| Log warns "on a FUSE user share" | Move `state/` and `data/` to the pool path (section 1) |
| Banner "Pushing to GitHub is paused" | *Settings → Server* shows why. A conflict needs resolving on the Mac (pull, fix, push), then **Resume**. "Not on the main branch" or uncommitted changes in `data/` need tidying in the data folder, then **Resume**. |
| Sync says "GitHub refused the deploy key" | Re-add the key shown in *Settings → Server* on GitHub, with write access |
| Sync says "GitHub's history was rewritten" | The repository the server syncs with was rewritten in place. Follow §8: stop, move `data/` aside, then clone the right repository into `data/` (or remove `setup_completed_at` from `config/server-settings.json` so the setup appears again), start. |
| A maintenance command | `docker exec ancestry-manager node /app/docker/entrypoint.mjs cli <script.ts> [args]`, e.g. `auth/list-users.ts` (runs as the container's user, with the same setup as the server) |

## 8. History rewrite (26.7 T11) checklist for the server

The rewrite goes to a **new** GitHub repository, and the old one is left as it was. The server keeps syncing with the old one until you move it. **Do this before anyone edits on the server again.**

1. Let the server push everything (*Settings → Server* shows "In sync with GitHub").
2. Stop the container.
3. Do the rewrite on the Mac, as in [`migration-26-7.md`](migration-26-7.md), and push to the **new** repository.
4. On Unraid:

   ```bash
   mv /mnt/cache/appdata/ancestry-manager/data /mnt/cache/appdata/ancestry-manager/data.before-rewrite
   mkdir /mnt/cache/appdata/ancestry-manager/data && chown 99:100 /mnt/cache/appdata/ancestry-manager/data
   git clone git@github.com:<you>/<new-repo>.git /mnt/cache/appdata/ancestry-manager/data   # the SSH address (the server pushes with its deploy key); or let the server clone, see below
   chown -R 99:100 /mnt/cache/appdata/ancestry-manager/data
   ```

   To let the server clone instead: remove `setup_completed_at` from `config/server-settings.json` before starting. The setup then appears again; choose *Clone* with the new address. The deploy key and users stay.
5. Move the deploy key: GitHub refuses a deploy key that is already on another repository ("Key is already in use"). Delete it from the old repository's *Deploy keys* first, then add it to the new one (with write access). Or press *Replace the key* in *Settings → Server* and add the new key. Start, and check that *Settings → Server* reaches "In sync with GitHub".
6. Delete `data.before-rewrite` once you're satisfied.
