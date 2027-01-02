# Running Otlet on Unraid

This is the runbook for the home server (Epic 28, ADR-P5). The general Docker guide is [`running-with-docker.md`](running-with-docker.md). This page adds the Unraid-specific choices and the routine tasks.

> **Set up before the rename?** Containers, env files and folders from before keep working. See [moving to Otlet](moving-to-otlet.md).

What runs where:
- **Unraid:** one container, `otlet`, using the published image `ghcr.io/joezilla/otlet:latest`, reachable on your home network.
- **GitHub:** the app's code; GitHub Actions tests every change and publishes the image ([`ci-cd.md`](ci-cd.md)). Also your data repo, which the server pushes to and pulls from on its own.
- **Cloudflare R2:** the binaries.
- **Your Mac:** uses the server through the browser and MCP.

Nothing is built on Unraid. New versions arrive as image updates, and you install them with Unraid's normal **Update** button.

## 1. Folders: on a pool, never `/mnt/user`

| Host folder | Mounted at | Notes |
|---|---|---|
| `/mnt/cache/appdata/otlet/config` | `/config` | settings, `secrets.json`, the SSH key for GitHub |
| `/mnt/cache/appdata/otlet/state` | `/state` | users (`auth.db`), index, upload queue |
| `/mnt/cache/appdata/otlet/data` | `/data` | the git checkout of your data repo |

- **Use the pool path** (`/mnt/cache/...`, or your pool's name), **not** `/mnt/user/appdata/...`. SQLite databases reached through Unraid's user-share layer (FUSE, `shfs`) are reported to get corrupted, especially while the mover or a backup runs. The app warns at start if `/state` or `/data` is on a FUSE share.
- **Set the `appdata` share to stay on the pool:** *Shares → appdata → Primary storage: cache, Secondary storage: none* (no mover), with **Exclusive access** on if your Unraid version offers it.
- **Never point an existing `state/` folder at the other path** (`/mnt/user` vs `/mnt/cache`) after it is in use. Stop, copy, then change.

Create the folders once (Unraid terminal):

```bash
mkdir -p /mnt/cache/appdata/otlet/{config,state,data}
chown -R 99:100 /mnt/cache/appdata/otlet/{config,state,data}   # nobody:users, the container's user
```

## 2. Install from the template

1. **Add the template.** *Docker → Add Container*. In the *Template* field, choose the Otlet template if it's already listed. If it isn't, save it to the flash drive first (Unraid terminal), then reload the page and choose `my-otlet`:

   ```bash
   curl -fsSL -o /boot/config/plugins/dockerMan/templates-user/my-otlet.xml \
     https://raw.githubusercontent.com/joezilla/otlet/main/docker/unraid/otlet.xml
   ```

2. **Check the form.** The template fills in everything:
   - repository `ghcr.io/joezilla/otlet:latest`;
   - port 3000;
   - the three folders above;
   - your time zone;
   - extra parameters `--user 99:100 --stop-timeout 120 --memory 2g`. Keep the 120 s: the server finishes queued writes and pushes to GitHub when it stops. The memory limit was 1g before 2026-12-31; a container created then keeps it: edit the container and change `--memory 1g` to `--memory 2g` (a limit that is too low shows as `Exited (137)` and `OOMKilled=true` in `docker inspect`).

   *Show more settings* lists every optional setting, all blank. Leave them blank: the first-run setup in the browser asks for what's needed, and stores R2 keys in `config/secrets.json` (readable only by the container). Anything you do fill in is locked in the browser. The full list with explanations is in `docker/stack.env.example`.
3. **Apply.** Unraid pulls the image and starts the container.
4. **Logs.** In *Docker → otlet → Logs*, look for `Auth setup: open /setup and enter code XXXX-XXXX`.

The image is public, so Unraid needs no registry login.

## 3. First-run setup (in the browser)

Open `http://<unraid-ip>:3000/setup`:

1. Enter the setup code from the log, then create the owner (you).
2. **Data repo:** *Clone from GitHub*, with the SSH address of your data repo (`git@github.com:<you>/<data-repo>.git`).
   - Press **Create SSH key**, copy the public key, and register it on GitHub with write access, in one of two places:
     - **only this repository** (recommended): open the data repository on GitHub, its own *Settings* tab (not your account settings) → *Deploy keys* (under Security) → *Add deploy key*, and tick **Allow write access**;
     - **your account**: *your picture → Settings → SSH and GPG keys → New SSH key*. The server can then reach every repository you can.
   - Then press **Test access**: both read and write need a ✓.
3. **Binaries:** Cloudflare R2, with the endpoint `https://<account-id>.r2.cloudflarestorage.com`, the bucket and an access key with read/write on that bucket. Press **Test connection**.
4. **Basics:** the server's commit name and email, and the push interval (default 15 minutes).
5. **Finish.** The clone, the index build and the first sync run with progress shown, then the archive opens.

**After the history rewrite (26.7 T11),** clone the **new** repository here. Until then the repo is large (`.git` about 2.8 GB): the clone takes a while and needs about 3.5 GB on the pool.

## 4. Your Mac and family

- **Browser:** `http://<unraid-ip>:3000`. The owner adds family members in *Settings → Users and activity*. Viewers see everything and change nothing.
- **MCP** (Claude Code / Claude Desktop on the Mac): create a personal token in *Settings → Personal tokens*, then point the client at `http://<unraid-ip>:3000/mcp` with `Authorization: Bearer <token>`. Details are in [`mcp-over-http.md`](mcp-over-http.md#using-the-home-server).
- **Branches** (Story 29.4): the server opens branches too. Pick one in the switcher after the logo (anyone who can read); *Branches and snapshots* (the switcher's last item) creates and discards them, and takes snapshots (Story 29.2). Open branches are git worktrees in the state folder (`/state/worktrees/`, on the pool like the rest): plan for about 125 MB of disk per open branch (a checkout plus its own index; at most 8 open, set `OTLET_MAX_OPEN_BRANCHES` to change that). Since Story 29.10 the server's GitHub sync also pushes every branch, snapshot and `discarded/…`/`merged/…` tag after main, so losing the disk loses no branch (see [`running-with-docker.md`](running-with-docker.md#keeping-github-in-sync)).
- **Offline work on the Mac (local mode):**
  1. Pull first (`git pull` in your local data repo).
  2. Work.
  3. Push when you're back.
  4. The server merges your push on its next sync.

  Don't edit the same record on both sides while offline: that causes a conflict. The server then pauses pushing (nothing is lost) and shows a banner until you resolve it and press **Resume** in *Settings → Server*.

## 5. Backups

GitHub holds the data, and R2 holds the binaries. Back up `config/` and `state/` yourself: they hold the users, the SSH key and the R2 keys, plus **uploads not yet sent to R2**.

**Option A, the script.** Nightly, with the **User Scripts** plugin:

```bash
OTLET_APPDATA=/mnt/cache/appdata/otlet \
  /mnt/cache/appdata/otlet/app/docker/backup-appdata.sh /mnt/user/backups/otlet 14
```

The script stops the container (it finishes queued writes first), archives `config/` and `state/` (the index is skipped and rebuilt on demand), starts it again and keeps 14 archives. It finds the container named `otlet` (or the name it had before the rename to Otlet, with a warning); for another name set `OTLET_CONTAINER`. When it finds no container it stops without archiving, so it never copies a database in use. The archives are mode 0600 because they contain secrets. Writing the **backup** to `/mnt/user/...` is fine; it isn't SQLite in use.

**Option B: the Appdata Backup plugin.** Include `otlet`. It stops containers while copying.

**Restore:**

```bash
docker stop -t 120 otlet
cd /mnt/cache/appdata/otlet && mv state state.broken && mv config config.broken
tar -xzf /mnt/user/backups/otlet/otlet-appdata-<time>.tar.gz
chown -R 99:100 config state
docker start otlet    # no index in the archive: it is rebuilt in full from data/ on start
```

## 6. Update, try a dev build, roll back

**Updates.** Every change merged to `main` that passes CI becomes a new `:latest` image. Unraid's *Docker* tab marks the container **update ready** (*Check for updates* forces a check). To install it:
1. Back up first. Database upgrades only go forward, so a backup is what makes a rollback possible: run the backup script (§5) or let the Appdata Backup plugin run.
2. Click the container's icon → **Update**. Unraid pulls the new image and recreates the container with the same settings. The new version's start-up can take a minute while the index catches up.

**Try a dev build first (optional).** Edit the container, change the repository tag from `:latest` to `:dev`, and apply. Change it back to `:latest` when you're done. Every image is also tagged with its commit (`sha-abc1234`); [`ci-cd.md`](ci-cd.md) lists the tags.

**To roll back:**
1. Stop the container.
2. Restore the `state/` backup taken before the update (§5, *Restore*), since a newer version may have upgraded `auth.db` and the index.
3. Edit the container and set the tag to the previous version, e.g. `ghcr.io/joezilla/otlet:sha-abc1234`. The version the app showed before is in its `/api/health`, and every published tag is listed on the package page on GitHub.
4. Apply. Set the tag back to `:latest` once a fixed version is out.

**Alternatives (not recommended).** Compose Manager and building the image on the box from a checkout still work; see [`running-with-docker.md`](running-with-docker.md). You lose Unraid's update badge, and every update is a manual pull or build.

## 7. When something is wrong

| Symptom | Where to look / what to do |
|---|---|
| The container keeps restarting, log says "… is not writable by uid 99" | `chown -R 99:100` the folder it names |
| Log warns "on a FUSE user share" | Move `state/` and `data/` to the pool path (section 1) |
| Banner "Pushing to GitHub is paused" | *Settings → Server* shows why. A conflict needs resolving on the Mac (pull, fix, push), then **Resume**. "Not on the main branch" or uncommitted changes in `data/` need tidying in the data folder, then **Resume**. |
| Sync says "GitHub refused the server's SSH key" | Re-add the key shown in *Settings → Server* on GitHub, with write access |
| Sync says "GitHub's history was rewritten" | The repository the server syncs with was rewritten in place. Follow §8: stop, move `data/` aside, then clone the right repository into `data/` (or remove `setup_completed_at` from `config/server-settings.json` so the setup appears again), start. |
| A maintenance command | `docker exec otlet node /app/docker/entrypoint.mjs cli <script.ts> [args]`, e.g. `auth/list-users.ts` (runs as the container's user, with the same setup as the server) |

## 8. History rewrite (26.7 T11) checklist for the server

The rewrite goes to a **new** GitHub repository, and the old one is left as it was. The server keeps syncing with the old one until you move it. **Do this before anyone edits on the server again.**

1. Let the server push everything (*Settings → Server* shows "In sync with GitHub").
2. Stop the container.
3. Do the rewrite on the Mac, as in [`migration-26-7.md`](migration-26-7.md), and push to the **new** repository.
4. On Unraid:

   ```bash
   mv /mnt/cache/appdata/otlet/data /mnt/cache/appdata/otlet/data.before-rewrite
   mkdir /mnt/cache/appdata/otlet/data && chown 99:100 /mnt/cache/appdata/otlet/data
   git clone git@github.com:<you>/<new-repo>.git /mnt/cache/appdata/otlet/data   # the SSH address (the server pushes with its SSH key); or let the server clone, see below
   chown -R 99:100 /mnt/cache/appdata/otlet/data
   ```

   To let the server clone instead: remove `setup_completed_at` from `config/server-settings.json` before starting. The setup then appears again; choose *Clone* with the new address. The SSH key and users stay.
5. Move the SSH key (only if you registered it on the old repository rather than your account): GitHub refuses a key that is already registered elsewhere ("Key is already in use"). Delete it from the old repository's *Deploy keys* first, then add it to the new one (with write access). Or press *Replace the key* in *Settings → Server* and add the new key. Start, and check that *Settings → Server* reaches "In sync with GitHub".
6. Delete `data.before-rewrite` once you're satisfied.
