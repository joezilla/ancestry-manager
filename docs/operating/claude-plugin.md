# The Otlet plugin for Claude

The Otlet plugin connects Claude to your Otlet server and teaches it how to research in the archive.
It lives in this repository (`plugins/otlet/`, marketplace file `.claude-plugin/marketplace.json`) and
has the same version as the app. It needs **Otlet 3.0.0 or later** (older servers lack tools the
skill uses; Claude then says which tool is missing instead of improvising).

What it contains:

| Part | What it does |
|---|---|
| MCP server `otlet` (`plugins/otlet/.mcp.json`) | Streamable HTTP to `<server address>/mcp`, with `Authorization: Bearer <token>` |
| Options (`plugin.json` `userConfig`) | `url` (server address) and `token` (macOS keychain, otherwise Claude Code's credentials file) |
| Skill `otlet-research` | The research method: evidence and conclusions, surety, provenance, `_request_id`, batches, to-dos, branches, approving only when asked |
| Skill `document-to-evidence` | One document from upload to attachment, transcription and translation, source, evidence and the citation on a fact, in the order the server accepts |
| Skill `photos-and-collections` | Photo backs, people and events in photos, new photos, albums, collections of sources, document dates, and writer, recipient and mentioned |
| Skill `person-review` | One person, fact by fact: the audit from `get_tree_quality` and the person record, fixes staged in batches, to-dos for missing birth, marriage and death records |
| Skill `tree-maintenance` | The quality worklist across the tree, duplicates and placeholders, what can be deleted over MCP and what only in the app |
| Skill `branches-and-review` | Knowing the branch, snapshots, the review queue, branches for bulk work, approving, rejecting and merging only when asked |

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
   you ask. A token with `approve` could also change main directly through the HTTP API (the skill
   tells Claude never to; the token would allow it); one without it can never approve (its writes
   always go to review). Personal tokens can't export GEDCOM; export from the app.
3. Copy it (shown once). Claude then acts as you, within your role; its commits name the token.

**The address** is where you open Otlet, e.g. `http://127.0.0.1:3000`, without `/mcp` and without a
trailing slash. Otlet must be at the root of its host name: behind a reverse proxy, give it its own
host (`https://otlet.example.net`), not a sub-path (`https://example.net/otlet`). For a server on another machine, don't send the token over plain `http://` across a
network: use Tailscale, an SSH tunnel (`ssh -N -L 3000:127.0.0.1:3000 you@server`, then
`http://127.0.0.1:3000`) or an HTTPS reverse proxy. Details in
[MCP over HTTP](mcp-over-http.md#from-another-machine).

## 2. Install in Claude Code

```text
/plugin marketplace add joezilla/otlet
/plugin install otlet@otlet
```

Otlet shows these two lines and the server address to enter, each with a copy button (never the
token): in **Settings → MCP over HTTP** (local mode, or the owner with sign-in) and in **Settings →
Personal tokens** (everyone who signs in).

From a shell: `claude plugin marketplace add joezilla/otlet`, then `claude plugin install otlet@otlet`.
Claude Code 2.1.275 or later also takes one step: `/plugin install otlet --marketplace joezilla/otlet`
(from a shell, `claude plugin install otlet --marketplace joezilla/otlet`, 2.1.292 or later).

Claude Code asks for the **Otlet server address** and the **Otlet MCP token** (paste the token alone,
without `Bearer `). The address goes into your Claude Code settings; the token goes into the macOS
keychain, or on Linux and Windows (and if the keychain refuses it) into Claude Code's credentials
file `~/.claude/.credentials.json`, never into settings or this repository.

**Testing a branch or a local checkout** (before a release): `/plugin marketplace add joezilla/otlet#dev`
reads the `dev` branch (any branch or tag after `#`); `/plugin marketplace add ./` from the root of a
clone reads your working copy; `claude --plugin-dir ./plugins/otlet` loads the plugin for one session
without installing it. Without `#…`, the marketplace reads the default branch (`main`, the release).

Run `/reload-plugins` or restart Claude Code, then `/mcp`: `plugin:otlet:otlet` should be connected.
Ask "What should I fix first in my tree?" to try it.

## 3. Moving over from an MCP server you added by hand

If you added Otlet before with `claude mcp add … otlet …` (the Settings snippet) or under an older
name such as `ancestry`, you now have the same tools twice, under two prefixes:

<!-- plugin-guard: allow-foreign-prefix begin -->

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
- While both are installed, the skill uses only the plugin's tools. The two entries may carry two
  different tokens (with different scopes), so don't leave an old one with more rights lying around.

<!-- plugin-guard: allow-foreign-prefix end -->

Skills shipped in this plugin name tools by their bare names (`get_entity`), which match either set;
a test keeps those names in step with the server.

## 4. Change the address or token

`/plugin` → **Installed** → **otlet** → **Configure options** (the token field is masked; blank keeps
it). This is the way to rotate a token: paste the new one in the dialog, so it never lands in a file
or your shell history. From a shell, `claude plugin configure otlet@otlet` lists the options and
which are set; `--values-stdin` (a JSON object on stdin) is meant for the address, not the token.
Restart Claude Code afterwards.

Rotated or removed the token in Otlet? Claude's calls fail with 401 until you enter the new one;
Claude stops and asks you to update it instead of retrying.

## 5. Troubleshooting

| Symptom | Check |
|---|---|
| 404 on `/mcp` | Most often the address: it must not end in `/` or `/mcp` (the plugin adds `/mcp`, so `…/mcp` becomes `…/mcp/mcp`), and Otlet must be at the root of its host, not under a proxy sub-path. Otherwise MCP over HTTP is off |
| `/mcp` shows `plugin:otlet:otlet` failed | Is the server running and MCP over HTTP on? `curl <address>/api/health` from the same machine |
| 401 Unauthorized | Wrong or rotated token, or the token was pasted with `Bearer ` in front or with a line break (paste the token only); in auth mode a personal token (`amt_…`) is needed, not the MCP-over-HTTP one |
| 403 "Host not allowed" | Local mode without a server token only answers this machine's own names: generate a token in Settings (recommended) or add the name to `MCP_ALLOWED_HOSTS` ([MCP over HTTP](mcp-over-http.md)) |
| Claude proposes but never approves | That is the rule: it approves only when you ask. In auth mode the token also needs the `approve` scope; a local-mode token can approve |
| Approve refused (403) | In auth mode: the token lacks `approve`, or your account works in a workspace (`workspace_only`; Claude then writes on your `work/<user>/…` branch) |
| Claude follows a different review routine | You may have your own skill with the same name (say a `person-review` skill of your own in your personal or project skills); Claude may pick either. Call the plugin's directly (`/otlet:person-review`), or rename or remove yours |
| `/plugin marketplace add` fails, or the `otlet` marketplace points at a folder that no longer exists | A marketplace added from a local folder (`/plugin marketplace add ./…`) that was later deleted stays registered. In a terminal: `claude plugin marketplace remove otlet`, then add `joezilla/otlet` again |
| A tool is missing / Claude says the server is older | The server is older than the plugin; update Otlet to 3.0.0 or later |

## 6. Update and remove

- Update: `claude plugin marketplace update otlet`, then `claude plugin update otlet@otlet` (or
  `/plugin` → Installed → Update). Installed copies update only when the plugin's version changes,
  which happens with Otlet releases; a skill fixed on `main` without a new version doesn't reach you.
- Disable for a while: `claude plugin disable otlet@otlet`.
- Remove: `claude plugin uninstall otlet@otlet`. This deletes the saved address and token. Removing
  the marketplace (`claude plugin marketplace remove otlet`) uninstalls the plugin too.

## For maintainers

- The plugin version must equal the app version in the root `package.json`, in both
  `plugins/otlet/.claude-plugin/plugin.json` and the marketplace entry, and in the skill's
  `prompt_template_id` (`otlet/<skill>@<version>`, in each skill's references, e.g.
  `otlet/otlet-research@<version>` in `references/writing.md`; the guard checks every
  `otlet/<skill>@<version>` in a skill folder, prose included). Bump them together; the drift guard
  fails otherwise.
- **Update delivery:** Claude Code offers an update only when the plugin's `version` changes; pushing
  commits with the same version changes nothing for installed users. So a plugin-only fix between
  releases needs a patch bump (app and plugin together, e.g. 3.0.0 → 3.0.1) to reach anyone.
- The `.mcp.json` server key `otlet` is a public contract: it is part of every tool name
  (`mcp__plugin_otlet_otlet__…`) that users put in permission rules, hooks and skills. Don't rename
  it.
- `packages/server/src/mcp-tools/claude-plugin.test.ts` (runs in CI with the rest of vitest) fails when
  a skill, reference, the plugin README or this guide names a tool the server doesn't publish (any
  snake_case name that starts with a tool verb, in code spans, code blocks or prose, unless it is an
  argument name of some tool), uses another `mcp__…__` prefix in Markdown or the plugin's JSON, or
  when the version, the MCP wiring or the options drift. Renaming or removing an MCP tool means
  updating the skills in the same change. Text that must show an old prefix (like §3) sits between
  the markers `<!-- plugin-guard: allow-foreign-prefix begin -->` and `… end -->`; keep such regions
  small, since the guard doesn't check prefixes inside them.
- Check the manifests with `claude plugin validate --strict .` from the repository root.
- Skills stay short (`SKILL.md` under 150 lines) with details in `references/`; examples use invented
  names only.
