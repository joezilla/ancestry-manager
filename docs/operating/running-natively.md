# Running ancestry-manager natively

Notes for operators running the server + SPA directly on a workstation (not via the Path B kit). For the v0.1 acceptance flow see [v0.1-acceptance-template.md](./v0.1-acceptance-template.md).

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

**Mid-session uninstall is graceful, not silent:** if you `brew uninstall ffmpeg` while the server is running, the probe's cached "available" result becomes stale. fluent-ffmpeg's internal binary-path cache then triggers `spawn ENOENT` on the next audio/video upload, which the create_attachment operation catches as a best-effort failure (warn log `{msg: 'ffprobe_failed', ...}`; entity gets no metadata fields; upload still succeeds). Restart the server to reflect the new "not available" state cleanly.

**Re-extract for legacy entities:** Story 13.2's migration didn't populate these fields. Audio/video uploaded before installing `ffprobe` keep their bare metadata until they're re-uploaded.

### MCP over HTTP (Claude Code, remote clients)

By default the MCP server speaks stdio. Set `MCP_TRANSPORT=streamable-http` (or `both`) to also serve it at `/mcp` on the same port, and `HOST` + `MCP_HTTP_TOKEN` to reach it from another machine. See [mcp-over-http.md](./mcp-over-http.md).

## Where things live at runtime

| What | Where | Notes |
|---|---|---|
| Server | `pnpm --filter @ancestry-manager/server dev` | Defaults to `:3000` |
| Web SPA | `pnpm --filter @ancestry-manager/web dev` | Vite dev server, defaults to `:5173`, proxies `/api/*` to the server |
| Data repo | `ANCESTRY_DATA_REPO_ROOT` env var OR `.ancestry-manager.toml` `data_repo_root = "..."` | Must be a directory; will be initialized as a git repo on first run |
| Index DB | `<data_repo_root>/.ancestry-manager-state/index.db` | Gitignored; rebuildable from canonical markdown |
| Server lock | `<data_repo_root>/.ancestry-manager-state/server.lock` | PID lockfile prevents two servers writing to the same repo |
| Pino logs | stderr (fd 2) | Stdout is reserved for MCP JSON-RPC frames; never write logs there |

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
