# Running Otlet natively

Notes for operators running the server + SPA directly on a workstation (not via the Path B kit). For the v0.1 acceptance flow see [v0.1-acceptance-template.md](./v0.1-acceptance-template.md).

> **Set up before the rename?** Containers, env files and folders from before keep working. See [moving to Otlet](moving-to-otlet.md).

## Quick start

Needs **Node 24** (`nvm use`, see `.nvmrc`), **pnpm 9+** (`corepack enable pnpm`) and **git 2.40+**. Optional: `ffprobe` (from `ffmpeg`) for audio/video metadata.

```sh
pnpm install
pnpm build
```

### Configure

Settings come from environment variables, or from `.otlet.toml` in the app folder. The environment wins. Keep secrets in a gitignored `.env` file in the app folder, and load it into your shell before running anything:

```sh
set -a; . ./.env; set +a
```

| Setting | Meaning |
|---|---|
| `OTLET_DATA_REPO_ROOT` | the data repo folder (or `data_repo_root = "…"` in the toml). Use a full path: a `~` inside the toml, or in quotes, is not expanded |
| `OTLET_BLOB_DRIVER` | `s3` or `local`; unset means no blob store |
| `OTLET_S3_ENDPOINT`, `OTLET_S3_BUCKET`, `OTLET_S3_ACCESS_KEY_ID`, `OTLET_S3_SECRET_ACCESS_KEY`, `OTLET_S3_REGION` | the S3/R2 bucket (region `auto` for R2) |
| `OTLET_BLOB_DIR` | the folder for the `local` driver (absolute path, outside the data repo) |
| `OTLET_BLOB_CACHE_DIR`, `OTLET_BLOB_CACHE_MAX_BYTES` | local cache of R2 files (default cap 10 GiB) |
| `OTLET_BLOB_UPLOAD_CONCURRENCY`, `OTLET_BLOB_OUTBOX_MIN_FREE_BYTES` | R2 uploads sent at once in the background (default 2) and the free-space floor for new uploads (default 2 GiB) |
| `OTLET_BLOB_REDIRECT`, `OTLET_SIGNED_URL_SECONDS`, `OTLET_SIGNED_URL_MEDIA_SECONDS` | how files are served: redirect to signed links (default) or streamed |
| `PORT`, `HOST` | the server's port (default 3000) and bind address (default `127.0.0.1`) |
| `MCP_ALLOWED_HOSTS` | other names this machine answers to on this machine, comma-separated (e.g. `mybox.local`). In local mode the server refuses any request not addressed to `localhost`, `127.0.0.1`, `[::1]`, another loopback address or one of these names; any request sent from another site, another port's page or a frame on another site; and any request that came through a proxy or tunnel (`X-Forwarded-For`, `Forwarded`, `X-Real-IP`; `/mcp` excepted). Story 35.1: DNS rebinding, cross-site uploads, clickjacking. Open the app at `http://localhost:3000`; the local-mode web app is not reachable from other devices, and listing a proxy or tunnel name here does not change that (use auth mode for that) |
| `MCP_TRANSPORT`, `MCP_HTTP_TOKEN` | MCP over `stdio` (default), `streamable-http`, or `both`; the shared token for `/mcp` in local mode (in auth mode `/mcp` takes personal tokens, and `MCP_HTTP_TOKEN` is refused) |
| `OTLET_AUTH` | `on` turns on logins and roles (default `off`: single-user, no login, exactly as before). In auth mode the web app shows login, first-owner setup, account, users and personal-token screens |
| `OTLET_TRUST_PROXY`, `OTLET_PUBLIC_ORIGIN` | behind a reverse proxy (auth mode only): the proxy addresses to trust (comma-separated IPs or CIDRs) and the address people use, such as `https://tree.example.com` |
| `OTLET_SESSION_IDLE_DAYS`, `OTLET_SESSION_MAX_DAYS` | how long a login lasts: 7 days without use, 30 days at most (defaults) |
| `LOG_LEVEL` | server log level (logs go to stderr) |

Setting up R2, CORS for the PDF viewer, and every blob-store setting: [blob-store.md](blob-store.md).

### Run the app

```sh
pnpm dev        # server with auto-reload + web app rebuilt on change; open http://localhost:3000
pnpm start      # the built server (after pnpm build)
```

Only one server may run per data repo (it holds `.otlet-state/server.lock`). A fresh `git clone` of a data repo needs `pnpm index:rebuild --repo <data repo>` once before the first start (`backup:import` builds it for you).

### Connect an AI peer (MCP)

In the app, open **Settings** (avatar, top right): turn on **MCP over HTTP**, generate a token, and copy the ready-made Claude Code or Claude Desktop config. Details and the environment variables: [mcp-over-http.md](mcp-over-http.md).

## Required

- **Node 24 LTS** (pinned in `.nvmrc`; run `nvm use`)
- **pnpm 9+** — install via `corepack enable && corepack prepare pnpm@9 --activate`
- **git 2.40+** — the canonical store is a git working tree; older versions may not handle the structured commit-message body cleanly.

## Optional

### `ffmpeg` (for audio/video metadata)

When `ffprobe` is in PATH at server startup, every audio/video upload auto-populates `duration_seconds`, `codec`, `bitrate`, and (for video) `width_px` + `height_px` on the Attachment entity. The detail page can then render "12:34 · mp3 · 192 kbps" alongside the player.

**Without `ffprobe`**: uploads still work, players still work, search still works — the metadata fields just stay absent. No errors, no warnings; the startup log records `{msg: 'ffprobe_probe', available: false, reason: 'not_in_path'}` and the server proceeds.

**Install:**

| Platform | Command |
|---|---|
| macOS (Homebrew) | `brew install ffmpeg` |
| Linux (Debian/Ubuntu) | `sudo apt install ffmpeg` |
| Linux (Fedora/RHEL) | `sudo dnf install ffmpeg` |
| Windows (Scoop) | `scoop install ffmpeg` |
| Windows (Chocolatey) | `choco install ffmpeg` |

The full `ffmpeg` package is the simplest source of `ffprobe`. Only `ffprobe` is invoked at runtime — `ffmpeg` itself is never spawned (no transcoding happens in v0.5).

**Restart required (install):** the probe runs exactly once at server boot. If you `brew install ffmpeg` mid-session, restart the server (or your dev shell) to pick it up.

**Mid-session uninstall is graceful, not silent:** if you `brew uninstall ffmpeg` while the server is running, the probe's cached "available" result becomes stale. The next audio/video upload runs the probed path and gets `spawn ENOENT`, which the create_attachment operation catches as a best-effort failure (warn log `{msg: 'ffprobe_failed', ...}`; entity gets no metadata fields; upload still succeeds). Restart the server to reflect the new "not available" state cleanly.

**Re-extract for legacy entities:** Story 13.2's migration didn't populate these fields. Audio/video uploaded before installing `ffprobe` keep their bare metadata until they're re-uploaded.

### MCP over HTTP (Claude Code, remote clients)

By default the MCP server speaks stdio. Set `MCP_TRANSPORT=streamable-http` (or `both`) to also serve it at `/mcp` on the same port, and `HOST` + `MCP_HTTP_TOKEN` to reach it from another machine. See [mcp-over-http.md](./mcp-over-http.md).

## Where things live at runtime

| What | Where | Notes |
|---|---|---|
| Server | `pnpm --filter @otlet/server dev` | Defaults to `:3000` |
| Web SPA | `pnpm --filter @otlet/web dev` | Vite dev server, defaults to `:5173`, proxies `/api/*` to the server |
| Data repo | `OTLET_DATA_REPO_ROOT` env var OR `.otlet.toml` `data_repo_root = "..."` | Must be a directory; will be initialized as a git repo on first run |
| Index DB | `<data_repo_root>/.otlet-state/index.db` | Gitignored; rebuildable from canonical markdown |
| Server lock | `<data_repo_root>/.otlet-state/server.lock` | PID lockfile prevents two servers writing to the same repo |
| Pino logs | stderr (fd 2) | Stdout is reserved for MCP JSON-RPC frames; never write logs there. Logs are redacted (Story 35.6): record ids are shown as the type and a short hash (`P-#3f9a1c2b`), paths in the data repo as `<data-repo>/people/…` (the state folder as `<state>/…`), requests by route (`/api/people/:id`) without the URL or query string; git errors without their command line; passwords, tokens and URL credentials are removed. Names can't be recognised in free text: an error message that quotes a name can still reach the log, so read a log before you share it. A 500 answer names its request id: look for that `request_id` in the log |
| Settings file | `.otlet.toml` in the start folder, or in `OTLET_CONFIG_DIR` | Hand-edited; the app never rewrites it. The app's own settings (written by the server setup, Story 28.6) go to `server-settings.json` and `secrets.json` in the same folder |
| State folder | `<data_repo_root>/.otlet-state/`, or `OTLET_STATE_DIR` | Index, auth database, MCP settings, blob cache and upload queue. Setting the variable moves all of it out of the checkout (it must be absolute, and not inside the repo except under its ignored state folder) |

### Settings: which source wins

Environment variable, then `.otlet.toml`, then the app-written `server-settings.json` / `secrets.json`, then the default. An empty environment variable counts as unset. The full table is in `docs/design/server-deployment-spec.md` §3. New in v1.5 (ADR-P5): `OTLET_CONFIG_DIR`, `OTLET_STATE_DIR`, `OTLET_GIT_NAME`, `OTLET_GIT_EMAIL` (override `git_identity_name` / `git_identity_email`), `OTLET_PUSH_INTERVAL_MINUTES` (server mode).

### Moving the state folder

To move the state out of the data repo (for example before running the app in Docker with a `/state` volume):

```bash
# Stop the server first.
pnpm state:move --to /absolute/path/to/state        # [--repo <path>]; prints: export OTLET_STATE_DIR="…"
export OTLET_STATE_DIR=/absolute/path/to/state   # set it wherever you start the server
```

The databases are copied with SQLite's `VACUUM INTO` and checked, other files by size. The old folder is renamed to `.otlet-state.moved-<time>` and kept until you delete it. Open branches (`worktrees/`) are not copied: their checkouts are recreated from git the next time each branch opens (their indexes are copied, so reopening is quick). A branch folder with uncommitted changes stops the move until you commit or discard them. Nothing in local mode needs this: without the variable, everything stays where it was.

## Working on a branch (try things without touching your research)

Since Story 29.4 (ADR-P6) the data repo's checkout always stays on **main**, your research. Other branches open *beside* it: each tab of the app views one branch, chosen in the **branch switcher** after the logo, and the address bar shows it as `?branch=<name>` (so a link to a page on a branch opens on that branch).

1. *Branches and snapshots* (the switcher's last item, or the menu) → **+** next to Branches → **New branch from main** (e.g. `test-letters` or `import/census`). The app opens it at once (on People); the switcher turns amber and a banner on every page says "Viewing branch …".
2. Work as usual. Every change, yours or an agent's, lands on that branch (an agent's applies at once there, not as a proposal); main stays as it was. Another tab can stay on main at the same time.
3. **Back to main** in the banner, or main in the switcher, returns to your research. The branch keeps its changes.
4. *Branches and snapshots* → the branch → **⋯ → Discard branch** throws a branch away. Say why; its last state is kept as the tag `discarded/<branch>/<time>`, so `git branch <name> <tag>` can bring it back (blob clean-up keeps the files such tags use). A branch with an open AI batch, or in use right now, can't be discarded until that is done.

Agents work on branches the same way: every MCP tool takes an optional `branch` (default main), and `list_branches` lists them. Since Story 29.5 an agent opens **its own branch** for bulk work (an import, a family line): `open_branch` with a title and purpose makes `ai/<token name>/<title>` (e.g. "Claude's branch: Smith letters" on History). Its writes there **apply at once**, each a commit with the agent's provenance, instead of waiting in the Review queue; main is untouched. When done it calls `request_branch_review` with a summary, and History shows "Review requested". Look at what it changed with *Compare* or `get_branch_changes`; then merge it (below) or discard it. On main, agents' writes are still proposals. A token with only *write* may discard its own branch; discarding someone else's needs *approve*. A `_request_id` is good on one branch only: reusing it elsewhere is refused (409).

**Merging a branch into main** (Story 29.6). On History, open the branch and choose *Merge into main…* (needs *approve*; not offered while proposals on the branch wait). The dialog first shows what the branch changed. If main changed the same fields of a record meanwhile, those records are named and the branch can't be merged there yet (per-field decisions come with the branch review queue); otherwise give your reason and *Merge*. Main gets **one** commit `merge(<branch>): <title>` that records every record's decision and your reasoning (`merged_from`, `merge_base`, `merge_decisions_json`, `decided_by`); the branch's last state is kept as the tag `merged/<branch>/<time>` and the branch is closed unless you tick *Keep the branch open*. Before the commit the merged archive is checked (references exist, relations on both sides, at most two birth parents, no ancestry cycle, schema); a problem refuses the merge and names it. *Update from main* (when main has newer changes) brings them into the branch with a two-parent commit on the branch only. On main's page, **Merges** lists recent merges; *Undo this entity's merge* puts one record back to how it was before the merge, *Revert this merge* (⋯) all of them, each as a new change with your reason (a record changed on main since is refused). `git revert <merge commit>` works too (one parent). A branch merged with *Keep the branch open* can be merged again later: only what changed on it since is offered, so a rejected or undone record stays that way. Agents use `merge_branch` (dry run first, then the merge with the dry run's `tip`), `update_branch_from_main`, `list_merges` and `undo_merge`.

**Hypotheses** (Story 29.8). To try an alternative without touching your research ("Anna's father is the Bremen Hartmut"), *Branches and snapshots* → **+** next to Hypotheses → **New hypothesis**: what you want to try (the title; the branch is `hypo/<title>`) and what would show it. The app views it at once; work as on any branch (agents can be asked to work on it too). On its page, *Compare a person* shows one person on main and on the hypothesis side by side (so does *Compare with main* in the banner on a person's page). When it holds, **Promote into main…** merges it like any branch (one commit on main with your reason; the hypothesis is closed and its last state kept as `merged/hypo/…`). When it doesn't, **Abandon hypothesis…** with your reasons: its changes never reach main, and the tag `discarded/hypo/<name>/<time>` keeps its last state, your reasons, its title and kind. Abandoned hypotheses stay listed under Hypotheses with why they were ruled out, and a person can still be compared against them. Scripts read the list with `GET /api/branches/discarded?kind=hypo`.

**Workspaces** (Story 29.9, with accounts only). To review a family member's edits before they reach main, open *Users and activity* and turn on **Workspace** for that editor. From their next page load their changes go to their own branch `work/<username>/main` (the app opens it and shows it as *Your workspace*); main is read only for them (they can still look at it, and open branches or hypotheses of their own), and their agents' writes on main stay proposals. You see their workspace under *Branches and snapshots* → Workspaces, and merge it into main once they ask for a review (only the owner merges a workspace); afterwards a fresh workspace starts from main. Only its person and you can change a workspace. Turning the switch off sends their changes to main again; the workspace branch stays until you merge or discard it. A new account can't take the username of a deleted one while that person's workspaces are still there: merge or discard them first. The `auth.db` change that stores the setting can't be read by older versions, so going back to a version without workspaces (2.1 or older) after this one has started needs a copy of `auth.db` from before the upgrade.

What is kept apart and what isn't:

- **Apart:** every record, note, photo, album, collection and open proposal (all are files in the data repo), and each branch's search index.
- **Shared:** files uploaded to the blob store (R2); the app's own state (users, tokens, MCP settings).
- **Where it lives:** an open branch is a git worktree in the state folder (`.otlet-state/worktrees/<key>/`, or under `OTLET_STATE_DIR`), with its own index (about as large as main's). At most 8 are open at once (`max_open_branches`, 1–32, or `OTLET_MAX_OPEN_BRANCHES`); one unused for 30 minutes is closed (`branch_idle_minutes` or `OTLET_BRANCH_IDLE_MINUTES`; its index stays, so reopening is quick). A branch someone is using right now, or with an open batch, is never closed; when all are in use, opening one more answers "too many branches are open" until one is free. A worktree with uncommitted changes is never removed.
- **Backed up to GitHub** (Story 29.10): every GitHub sync (the *Sync with GitHub* button, or the server's schedule) also sends every branch, every snapshot and the `discarded/…` and `merged/…` tags, after main. A branch this copy sent before is updated even when it moved backwards (discard and reopen); one it never sent is not forced over a branch of the same name already on GitHub with other history (the sync says how many were not sent and why, and main is not affected; rename one side or delete it on GitHub). A branch discarded or merged here is removed from GitHub once its tag is there; a branch deleted by hand with git (no tag) stays on GitHub. Tags are never removed from GitHub. What this copy sent is remembered in `pushed-refs.json` in the state folder; only those refs are ever updated or removed.
- **What a branch changed:** agents and scripts can ask with `get_branch_changes` (MCP) or `GET /api/branches/changes?name=<branch>`. It shows counts per record type, then each record field by field, compared with where the branch left main. `diff_entity` / `GET /api/diff?id=&from=&to=` compares one record between any two points. The review screen comes with 29.7.
- **Blob clean-up** keeps every file used at the tip of any branch, snapshot or `discarded/…`/`merged/…` tag, or by a record in an open branch's folder (Story 29.10), so other branches no longer stop it.

## Snapshots (keep a point you may want to return to)

Since Story 29.2 a **snapshot** is a named, unchangeable point of main: take one before a large import or a risky change. It is an annotated git tag `snap/<name>` in the data repo (the name comes from the title, e.g. "Before the census import" → `snap/before-the-census-import`).

1. **Take one:** *Branches and snapshots* → **New snapshot** (on a phone, the + button). Give a title and say why. Agents can take one with `create_snapshot`; `list_snapshots` lists them.
2. **Look at one:** open it on the same screen. It shows who took it, why, and **what changed on main since** (each record, with *Compare*). **View this snapshot** opens the archive as it was, read only: the switcher shows the snapshot's title, a banner says "Read only", and no edit, add, delete, approve or reject control appears. Any page can be opened on it (`?branch=snap/<name>`).
3. **Compare:** on a record's page while viewing a snapshot, **Compare with main** in the banner shows that record then and now, field by field. **Back to main** returns to your research.
4. **Delete:** *⋯ → Delete snapshot* (the owner only; not possible over MCP). Nothing on main changes.

Snapshots are sent to GitHub with every sync (Story 29.10), and a sync brings in snapshots taken on another copy. Deleting a snapshot here keeps its copy on GitHub (and it is not brought back); delete it there by hand (`git push origin :refs/tags/snap/<name>`) if you want it gone. Until then its name can't be used for a new snapshot here.

At start the app checks that the checkout is on main. If you checked out another branch by hand and it has no uncommitted changes, the app moves the checkout back to main (the branch and its changes stay; open it from the switcher). With uncommitted changes, or a detached HEAD, it refuses to start and says so. Hidden refs left by the old "discard" (`refs/discarded/*`) become `discarded/*` tags.

## Sanity-check the install

```bash
# From the workspace root:
pnpm install
pnpm build           # all 5 packages should build clean
pnpm -r test         # core/server/web/scripts/schema suites
```

If `ffprobe` is installed correctly:

```bash
which ffprobe        # POSIX
where ffprobe        # Windows
```

— should print a binary path. The server runs `which ffprobe` (or `where ffprobe`) at startup and records the result.
