# The Otlet plugin for Claude

The Otlet plugin connects Claude to your Otlet server and teaches it how to research in the archive.
It lives in this repository (`plugins/otlet/`, marketplace file `.claude-plugin/marketplace.json`) and
has the same version as the app.

What it contains:

| Part | What it does |
|---|---|
| MCP server `otlet` (`plugins/otlet/.mcp.json`) | Streamable HTTP to `<server address>/mcp`, with `Authorization: Bearer <token>` |
| Options (`plugin.json` `userConfig`) | `url` (server address) and `token` (kept in the system keychain) |
| Skill `otlet-research` | The research method: evidence and conclusions, surety, provenance, `_request_id`, batches, to-dos, branches, approving only when asked |

This guide covers Claude Code. Claude Desktop and claude.ai come later (Story 33.4); until then, use
the bridge in [MCP over HTTP](mcp-over-http.md#claude-desktop) for Desktop.

## 1. Turn on MCP and get a token

**Local mode** (no sign-in; `pnpm dev`, `./run.sh` or a native install):

1. **Settings → MCP over HTTP**: switch it on.
2. **Generate token**, copy it (shown once). The server keeps only its hash.

If `MCP_TRANSPORT` or `MCP_HTTP_TOKEN` are set in the environment, the screen shows them as locked;
use the token from `MCP_HTTP_TOKEN` then.

**Auth mode and the home server** (sign-in on; Docker, Unraid):

1. **Settings → Personal tokens → Create token.**
2. Scopes: `read` + `write` for research. Add `approve` only if Claude should be able to approve when
   you ask; a token with `approve` may also change main directly, and one without it can never
   approve (its writes always go to review).
3. Copy it (shown once). Claude then acts as you, within your role; its commits name the token.

**The address** is where you open Otlet, e.g. `http://127.0.0.1:3000`, without `/mcp` and without a
trailing slash. For a server on another machine, don't send the token over plain `http://` across a
network: use Tailscale, an SSH tunnel (`ssh -N -L 3000:127.0.0.1:3000 you@server`, then
`http://127.0.0.1:3000`) or an HTTPS reverse proxy. Details in
[MCP over HTTP](mcp-over-http.md#from-another-machine).

## 2. Install in Claude Code

```text
/plugin marketplace add joezilla/otlet
/plugin install otlet@otlet
```

From a shell: `claude plugin marketplace add joezilla/otlet`, then `claude plugin install otlet@otlet`.

Claude Code asks for the **Otlet server address** and the **Otlet MCP token**. The address goes into
your Claude Code settings; the token goes into the system keychain (macOS) or Claude Code's
credentials file, never into settings or this repository.

Run `/reload-plugins` or restart Claude Code, then `/mcp`: `plugin:otlet:otlet` should be connected.
Ask "What should I fix first in my tree?" to try it.

## 3. Moving over from an MCP server you added by hand

If you added Otlet before with `claude mcp add … otlet …` (the Settings snippet) or under an older
name such as `ancestry`, you now have the same tools twice, under two prefixes:

| Added by | Tool names |
|---|---|
| the plugin | `mcp__plugin_otlet_otlet__<tool>` |
| `claude mcp add … otlet` | `mcp__otlet__<tool>` |
| an older entry named `ancestry` | `mcp__ancestry__<tool>` |

Once the plugin connects:

- **Remove the old entry** so Claude sees one set of tools: `claude mcp list`, then
  `claude mcp remove otlet` (or `ancestry`; add `--scope user` or `--scope project` if it was added
  there).
- **Or keep it for now** if your own skills, permission rules or hooks still name `mcp__ancestry__…`
  or `mcp__otlet__…`. Update them to `mcp__plugin_otlet_otlet__<tool>`, then remove the old entry.
- Permission rules: allow the plugin's tools with `mcp__plugin_otlet_otlet__<tool>` (or the whole
  server with `mcp__plugin_otlet_otlet`).

Skills shipped in this plugin name tools by their bare names (`get_entity`), which match either set;
a test keeps those names in step with the server.

## 4. Change the address or token

`/plugin` → **Installed** → **otlet** → **Configure options** (the token field is masked; blank keeps
it). Or from a shell: `claude plugin configure otlet@otlet` lists the options and which are set, and
`claude plugin configure otlet@otlet --values-stdin` saves new values from a JSON object on stdin,
e.g. `{"token": "…"}` (keep the token out of your shell history: read it from a file you delete
afterwards, or use the dialog). Restart Claude Code afterwards.

Rotated or removed the token in Otlet? Claude's calls fail with 401 until you enter the new one.

## 5. Troubleshooting

| Symptom | Check |
|---|---|
| `/mcp` shows `plugin:otlet:otlet` failed | Is the server running and MCP over HTTP on? `curl <address>/api/health` from the same machine |
| 401 Unauthorized | Wrong or rotated token; in auth mode a personal token (`amt_…`) is needed, not the MCP-over-HTTP one |
| 404 on `/mcp` | MCP over HTTP is off, or the address ends in `/mcp` or `/` (enter it without) |
| 403 "Host not allowed" | Local mode without a server token only answers this machine's own names: generate a token in Settings (recommended) or add the name to `MCP_ALLOWED_HOSTS` ([MCP over HTTP](mcp-over-http.md)) |
| Claude proposes but never approves | That is the rule: it approves only when you ask, and only with a token that has the approve scope |
| Approve refused (403) | The token lacks `approve`, or your account may only write in its workspace |

## 6. Update and remove

- Update: `claude plugin marketplace update otlet`, then `claude plugin update otlet@otlet` (or
  `/plugin` → Installed → Update). Claude Code offers an update when the plugin's version changes,
  which happens with each Otlet release.
- Disable for a while: `claude plugin disable otlet@otlet`.
- Remove: `claude plugin uninstall otlet@otlet`. This deletes the saved address and token. Removing
  the marketplace (`claude plugin marketplace remove otlet`) uninstalls the plugin too.

## For maintainers

- The plugin version must equal the app version in the root `package.json`, in both
  `plugins/otlet/.claude-plugin/plugin.json` and the marketplace entry. Bump all three together.
- `packages/server/src/mcp-tools/claude-plugin.test.ts` (runs in CI with the rest of vitest) fails when
  a skill, reference, the plugin README or this guide names a tool the server doesn't publish, uses
  another `mcp__…__` prefix, or when the version, the MCP wiring or the options drift. Renaming or
  removing an MCP tool means updating the skills in the same change.
- Check the manifests with `claude plugin validate --strict .` from the repository root.
- Skills stay short (`SKILL.md` under 150 lines) with details in `references/`; examples use invented
  names only.
