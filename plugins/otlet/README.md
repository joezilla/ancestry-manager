# Otlet plugin for Claude

Research your [Otlet](https://github.com/joezilla/otlet) family archive with Claude as a peer. The
plugin does two things:

- **Connects Claude to your Otlet server** over MCP (`<your server>/mcp`), with the address and token
  you enter at install. The token is kept in the macOS keychain; on Linux and Windows (or if the
  keychain refuses it) in Claude Code's credentials file, `~/.claude/.credentials.json`. It never
  goes into your settings or this repository.
- **Teaches Claude the archive's research method** with the `otlet-research` skill: evidence before
  conclusions, careful surety, no silent corrections, provenance and request ids on every write,
  batches, to-dos instead of guesses, and approving changes only when you ask.

Skills that build on that method:

| Skill | Use it to |
|---|---|
| `document-to-evidence` | Take a scan or PDF from upload to transcription, translation, evidence and a citation on the fact |
| `photos-and-collections` | Transcribe photo backs, tag people in photos, arrange albums, build collections of letters, record document dates, writers and recipients |
| `person-review` | Review and clean up one person: unsourced facts, scans and evidence not on their fact, duplicate or empty facts, date conflicts, broken links, and to-dos for missing birth, marriage and death records |
| `tree-maintenance` | Work through the tree's quality list: what to fix first, one problem across many people, likely duplicate people, placeholders, and what can be deleted (and by whom) |
| `branches-and-review` | Keep experiments and bulk work on a branch, take snapshots, see what waits for review, and approve, reject or merge when you ask |

Claude's changes wait in Otlet's review queue until you approve them, in the app or by asking Claude.

Needs **Otlet 3.0.0 or later**; the plugin's version follows Otlet's.

## Before you install: turn on MCP and get a token

Otlet without sign-in (local mode):

1. Open Otlet, then **Settings** (user menu, top right) → **MCP over HTTP**.
2. Switch it on and click **Generate token**. Copy the token; it is shown once. The same panel
   shows the install lines below and the server address, ready to copy.

Otlet with sign-in (auth mode, or the Docker/Unraid home server):

1. Open **Settings → Personal tokens** and create a token.
2. Pick the scopes: **read** and **write** for research. Add **approve** only if you want Claude to be
   able to approve changes when you ask it to. A token with approve could also change main directly
   through the HTTP API; the skill tells Claude never to, but the token allows it.
   Copy the token; it is shown once. The same page shows the install lines below and the server
   address, ready to copy (MCP over HTTP must be switched on by the owner).

The server address is the one you open Otlet at, for example `http://127.0.0.1:3000`, at the root of
its host name (Otlet isn't served under a sub-path such as `https://example.net/otlet`). For a server on
another machine use an encrypted path (Tailscale, an SSH tunnel or HTTPS); see
[MCP over HTTP](../../docs/operating/mcp-over-http.md#from-another-machine).

## Install

In Claude Code:

```text
/plugin marketplace add joezilla/otlet
/plugin install otlet@otlet
```

From a shell: `claude plugin marketplace add joezilla/otlet`, then `claude plugin install otlet@otlet`.
Recent Claude Code versions also take one step, `/plugin install otlet --marketplace joezilla/otlet`
(Claude Code 2.1.275 or later; `claude plugin install … --marketplace …` from a shell needs 2.1.292).

To try a branch or your own checkout before it is released:
`/plugin marketplace add joezilla/otlet#dev` (any branch or tag after `#`), or
`/plugin marketplace add ./` from the root of a clone. For one session without installing:
`claude --plugin-dir ./plugins/otlet`.

Claude Code asks for two values:

| Option | Enter |
|---|---|
| Otlet server address | e.g. `http://127.0.0.1:3000`, without `/mcp` and without a trailing slash |
| Otlet MCP token | the token from Settings, pasted alone (without `Bearer `) |

Then run `/reload-plugins` (or restart Claude Code) and check `/mcp`: the server shows as
`plugin:otlet:otlet`, connected.

## Try it

- "What should I fix first in my tree?"
- "Review Anna Reppot: what is unsourced or missing?"
- "Add what this baptism record says to Karl Reppot, then show me what you proposed."
- "Here is the baptism record for Anna Reppot: add it, with a transcription and translation."
- "Transcribe the backs of the photos in the Reppot album; the scans are in this folder."
- "Make a collection of Karl Reppot's letters to Anna and date them."
- "Approve the batch you just made." (Claude approves only when you ask like this.)
- "Clean up Karl Reppot's facts and open to-dos for the records he's missing."
- "Which likely duplicates are on my own line?"
- "Try the Reppot letters import on a branch and ask me to review it."

A new document or photo takes two rounds: Claude first proposes the file and the source (or the
photo's files) and stops; once you approve them, it proposes the transcription, evidence and facts.
"Add it" asks Claude to propose, not to approve: nothing changes in the archive until you approve,
in the app or by asking Claude.

Claude can only see the images and PDFs you give it (a file on your computer, or pasted into the
chat); it uploads small files itself, while big scans are best uploaded in the app first.

You can also call a skill directly: `/otlet:otlet-research`, `/otlet:document-to-evidence`,
`/otlet:photos-and-collections`, `/otlet:person-review`, `/otlet:tree-maintenance`,
`/otlet:branches-and-review`.

**If you have your own skill with the same name** (say a `person-review` skill of your own in your
personal or project skills), Claude may pick either one when you ask to review a person, and yours
may not follow these rules (staged writes, approving only when you ask). Call the plugin's skill
directly (`/otlet:person-review`), or rename or remove your own once the plugin's does what you need.

## Tool names

In Claude Code the plugin's tools are named `mcp__plugin_otlet_otlet__<tool>`, e.g.
`mcp__plugin_otlet_otlet__get_tree_quality`. Use that prefix in permission rules, hooks and your own
skills. If you also added Otlet by hand (`claude mcp add`), remove that entry: the skill uses only the
plugin's tools, and two entries may carry two different tokens.

## If something goes wrong

- `/plugin marketplace add` fails, or the `otlet` marketplace points at a folder you deleted (from
  testing a local checkout): run `claude plugin marketplace remove otlet` in a terminal, then add
  `joezilla/otlet` again.
- 404 on `/mcp`: the address ends in `/` or `/mcp` (enter it without), Otlet sits under a sub-path of
  a reverse proxy instead of at the root of its host, or MCP over HTTP is off in Otlet's Settings.
- `plugin:otlet:otlet` failed in `/mcp`: is the server running and MCP over HTTP on?
  `curl <address>/api/health` from the same machine.
- 401: the token is wrong or was rotated, or it was pasted with `Bearer ` in front; with sign-in it
  must be a personal token (`amt_…`), not the MCP-over-HTTP one.
- Claude Desktop shows **Connect**: don't press it (Otlet has no OAuth sign-in); set the address and
  token in the plugin's options and restart Desktop.

More causes in the [plugin guide](../../docs/operating/claude-plugin.md#8-troubleshooting).

## Change the address or token

`/plugin` → **Installed** → **otlet** → **Configure options**. The token field is masked; leave it
blank to keep the saved one. From a shell: `claude plugin configure otlet@otlet` shows which options
are set. Restart Claude Code after a change. Rotated the token in Otlet? Enter the new one here (the
dialog is the safest way: the token never touches your shell history or a file).

## Update

`claude plugin marketplace update otlet`, then `claude plugin update otlet@otlet` (or `/plugin` →
Installed → Update). Installed copies update only when the plugin's version changes, which happens
with Otlet releases.

## Remove

`claude plugin uninstall otlet@otlet` (or `/plugin` → Installed). This deletes the saved address and
token.

## Claude Desktop and claude.ai

- **Claude Desktop, Code tab:** it shares Claude Code's plugins, so the steps above apply. If Desktop
  doesn't ask for the address and token and shows **Connect**, don't press it (Otlet has no OAuth
  sign-in): set the two options in the plugin's settings and restart Desktop.
- **Claude Desktop chat and claude.ai:** the plugin's connection isn't used there. Add Otlet as a
  custom connector (a public HTTPS address; sign-in method API key, sent as Authorization: Bearer) or,
  in Desktop only, a local bridge; then add the skills from your Claude account's plugins page or as
  zips (`pnpm plugin:skill-zips`).

Step by step for each of these, and moving over from an MCP server you added by hand:
[the plugin guide](../../docs/operating/claude-plugin.md).
