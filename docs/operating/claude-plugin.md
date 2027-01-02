# The Otlet plugin for Claude

The Otlet plugin connects Claude to your Otlet server and teaches it how to research in the archive.
It lives in this repository (`plugins/otlet/`, marketplace file `.claude-plugin/marketplace.json`) and
has the same version as the app. It needs **Otlet 3.0.0 or later** (older servers lack tools the
skill uses; Claude then says which tool is missing instead of improvising). Otlet 3.0.1 also answers
OAuth lookups with a JSON 404, so a client's **Connect** button gets a clear "no OAuth sign-in"
instead of a parse error ([8](#8-troubleshooting)); nice to have, not required.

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

Where you use Claude decides how it connects:

| Claude app | Tools (the connection) | Skills | Section |
|---|---|---|---|
| Claude Code (terminal, IDE) | the plugin | the plugin | [2](#2-install-in-claude-code) |
| Claude Desktop, **Code** tab | the same plugin (it shares Claude Code's settings) | the plugin | [3](#3-claude-desktop-the-code-tab) |
| Claude Desktop, **chat** | a custom connector, or a local bridge | uploaded, or the plugin from your Claude account | [4](#4-claude-desktop-chat) |
| claude.ai (web, mobile) | a custom connector (needs a public HTTPS address) | uploaded, or the plugin from your Claude account | [5](#5-claudeai) |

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
trailing slash. Otlet must be at the root of its host name (Otlet's own rule: it doesn't work under a
sub-path): behind a reverse proxy, give it its own host (`https://otlet.example.net`), not a sub-path
(`https://example.net/otlet`). For a server on another machine, don't send the token over plain `http://` across a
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

## 3. Claude Desktop: the Code tab

Desktop's **Code** tab runs Claude Code and shares its settings folder (`~/.claude`): a marketplace
and plugin installed in a terminal appear in Desktop, and the other way round. You can add the
marketplace from Desktop's plugin screen too (`joezilla/otlet`, or `joezilla/otlet#dev` to test a
branch).

**Installing from Desktop may not ask for the address and token.** The server then answers 401 and
Desktop shows a **Connect** button. **Don't press Connect**: it starts an OAuth sign-in, which Otlet
doesn't offer (Otlet uses the token). Instead:

1. Set the plugin's two options, **Otlet server address** and **Otlet MCP token**: in Desktop's
   plugin screen (the plugin's options), or in a terminal with `/plugin` → **Installed** → **otlet**
   → **Configure options** (both write the same settings).
2. Quit Desktop completely and open it again. The plugin connects without Connect.

If Claude in the Code tab can't reach your server by a network name that works in your browser
(`http://nas.local:3000`), try its IP address (`http://<server IP>:3000`). Not tested yet: this would
apply if Desktop runs Claude Code in a sandbox with its own name lookup.

## 4. Claude Desktop: chat

Desktop's chat (and Cowork) doesn't use the Claude Code plugin's connection: a plugin's MCP server
whose address comes from your options is skipped there. Connect the tools one of two ways, then add
the skills as for claude.ai ([5.3](#53-the-skills)).

**A. The same custom connector as claude.ai** ([5.2](#52-add-otlet-as-a-custom-connector)). Connectors
belong to your Claude account, so one added on claude.ai also works in Desktop's chat and on your
phone. It needs a public HTTPS address.

**B. A local bridge** (this computer only; works with a server on your own network, no public
address). Desktop starts the community package [`mcp-remote`](https://github.com/geelen/mcp-remote),
which talks to Otlet with your token. Not tested with Otlet's plugin setup yet; the same bridge has
been in [MCP over HTTP](mcp-over-http.md#claude-desktop) for a while.

1. Claude Desktop → **Settings → Developer → Edit Config** opens `claude_desktop_config.json`
   (macOS `~/Library/Application Support/Claude/`, Windows `%APPDATA%\Claude\`).
2. Add Otlet (keep any servers already there):

   ```json
   {
     "mcpServers": {
       "otlet": {
         "command": "npx",
         "args": ["-y", "mcp-remote@latest", "http://127.0.0.1:3000/mcp", "--header", "Authorization:${AUTH_HEADER}", "--allow-http", "--no-oauth"],
         "env": { "AUTH_HEADER": "Bearer <token>" }
       }
     }
   }
   ```

   - Replace `<token>` with your token (keep `Bearer ` in front). `mcp-remote` fills in
     `${AUTH_HEADER}` from `env`, which keeps the space out of the arguments (Desktop on Windows doesn't
     quote them).
   - The example is for Otlet on this computer (`127.0.0.1`), or on another machine reached through an
     SSH tunnel to `127.0.0.1`. Only there may `--allow-http` stay: it lets the bridge use plain
     `http://`. **Never use `--allow-http` with an `http://` address on your network**: the token
     would cross it unencrypted, readable by anyone on the way. For a server elsewhere use its
     `https://` address and drop `--allow-http`, or a tunnel
     ([MCP over HTTP](mcp-over-http.md#from-another-machine)).
   - `@latest` makes `npx` fetch a current `mcp-remote` (older ones lack `--no-oauth`).
   - `--no-oauth` makes a wrong token a plain error instead of a browser window asking you to sign in.
   - The token sits in this file in plain text, readable by anything that runs as you. Use a token with
     only the scopes you need, and rotate it in Otlet if the file leaks.
   - Desktop needs Node 18 or later on its `PATH`. With nvm, give the full path to `npx` and set `PATH`
     in `env`, as in [MCP over HTTP](mcp-over-http.md#claude-desktop).
3. Quit Desktop completely and open it again. The Otlet tools appear in the chat's tools menu; if
   not, see `~/Library/Logs/Claude/mcp-server-otlet.log` (macOS).

A bridge only serves Desktop's chat on this computer; claude.ai and your phone don't see it.

## 5. claude.ai

claude.ai doesn't run the plugin's connection either. It needs two things: Otlet as a **custom
connector** (the tools) and the **skills** (the method). Not tested end to end with Otlet yet; the
steps follow Anthropic's documentation as of January 2027.

### 5.1 A public HTTPS address

claude.ai connects to your server **from Anthropic's cloud**, not from your computer. So Otlet's
`/mcp` must be reachable from the internet:

- over **HTTPS on port 443** (an address with another port, such as `:8443`, doesn't connect);
- at the root of its own host name, e.g. `https://otlet.example.net/mcp` (Otlet's rule: it doesn't
  work under a sub-path such as `https://example.net/otlet/mcp`);
- with **sign-in on** (auth mode, as the Docker and Unraid home server runs) and a personal token.
  Don't put Otlet without sign-in on the internet.

Ways to get there: a reverse proxy with a certificate in front of Otlet
([Behind a reverse proxy](auth-mode.md#behind-a-reverse-proxy-hosting)), or a tunnel service you run
(for example Cloudflare Tunnel or Tailscale Funnel; not tested with Otlet).

**Forward only what claude.ai needs.** claude.ai uses `/mcp` alone; the web app, its sign-in page and
the API don't have to be on the internet. Let the public host pass on `/mcp` (and the OAuth lookups,
which Otlet answers with a plain 404 saying it has no OAuth sign-in) and refuse everything else. With
Caddy, for example:

```text
otlet.example.net {
	@claude path /mcp /.well-known/* /authorize /token /register
	handle @claude {
		reverse_proxy 127.0.0.1:3000
	}
	respond 404
}
```

You keep using the web app on your own network (or through Tailscale). Many proxies can also limit
the request rate per address, a sensible extra for a public `/mcp`. Remote access built into
Otlet is planned (Epic 30). Without a public address, use Claude Code, Desktop's Code tab or the local
bridge ([4 B](#4-claude-desktop-chat)) instead.

Check it from outside your network (a phone hotspot will do), without a token, with an MCP request:

```bash
curl -i -X POST https://otlet.example.net/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

It should answer `401 Unauthorized` with `WWW-Authenticate: Bearer realm="otlet-mcp"` and a JSON-RPC
error body (`"code":-32001`, "Unauthorized: …"). A plain `curl -i https://otlet.example.net/mcp`
(a GET) gets the same 401 without a token; with a valid token a GET answers `405` (Otlet takes MCP
requests only as POST). A web page, a `404` or a timeout means the request doesn't reach Otlet's
`/mcp`.

### 5.2 Add Otlet as a custom connector

In Otlet, create a personal token for the connector (**Settings → Personal tokens**, scopes `read` +
`write`). Add `approve` only to a connector that you alone use, and only if Claude may approve when
you ask; **never give a shared connector's token `approve`** (see Plans below). Then in Claude:

1. Open the connectors page (**Settings → Connectors**), choose **Add** → **Add custom connector**.
2. Enter `https://<your Otlet address>/mcp` and **Continue**; check the name (e.g. `Otlet`).
3. **Sign-in method: API key**. Paste the token and set **Send as** to **Authorization: Bearer**
   (Claude adds `Bearer ` itself, so paste the token alone).
4. **Add**. In a chat, turn the connector on in the tools menu.

Plans: Free accounts get one custom connector. On Team and Enterprise an Owner adds the connector
once, and **everyone who uses it works with that one token**, so Otlet records their changes as that
token's user; use an account and scopes that fit everyone (`read` + `write`, no `approve`, so every
change waits for someone's review in the app), or give each person Claude Code instead.

**Rotate the connector's token** now and then, and at once when someone who could use it leaves: create
a new token in Otlet, put it in the connector (**Settings → Connectors**: edit the connector, or remove
it and add it again), then revoke the old token in Otlet. **Settings → Personal tokens** shows when
each token was last used.

### 5.3 The skills

The skills teach Claude the research method; without them Claude has the tools but not the rules
(staged writes, approving only when asked). Two ways, pick one:

- **The plugin from your Claude account:** on claude.ai open **Customize → Plugins**, add the
  marketplace `joezilla/otlet` (a GitHub repository) and install **otlet**. Its skills load in chat;
  its own connection is skipped there (the connector from 5.2 supplies the tools). Updates come with
  the marketplace. Not tested yet. A plugin added to your account also appears in Claude Code at its
  next start; if you installed it from a terminal too, keep one of the two.
- **Upload the skills:** in a clone of this repository run `pnpm plugin:skill-zips`. It writes one zip
  per skill, with the skill's folder at the top as the upload expects, and `otlet-plugin.zip` (the
  whole plugin), into `dist/claude-skills/`; it refuses a skill whose name or description breaks the
  upload rules. In Claude: **Customize → Skills → Add → Upload skill**, one zip at a time, starting
  with `otlet-research.zip` (the others build on it). If the menu only offers **Upload plugin**, use
  `otlet-plugin.zip`. Skills need code execution (**Settings → Capabilities**). Uploaded skills don't
  update themselves: upload them again after each Otlet update.

Then ask "What should I fix first in my tree?". Claude's changes wait in the review queue, as in
Claude Code.

## 6. Moving over from an MCP server you added by hand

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

## 7. Change the address or token

`/plugin` → **Installed** → **otlet** → **Configure options** (the token field is masked; blank keeps
it). This is the way to rotate a token: paste the new one in the dialog, so it never lands in a file
or your shell history. From a shell, `claude plugin configure otlet@otlet` lists the options and
which are set; `--values-stdin` (a JSON object on stdin) is meant for the address, not the token.
Restart Claude Code afterwards.

Rotated or removed the token in Otlet? Claude's calls fail with 401 until you enter the new one;
Claude stops and asks you to update it instead of retrying.

## 8. Troubleshooting

| Symptom | Check |
|---|---|
| 404 on `/mcp` | Most often the address: it must not end in `/` or `/mcp` (the plugin adds `/mcp`, so `…/mcp` becomes `…/mcp/mcp`), and Otlet must be at the root of its host, not under a proxy sub-path. Otherwise MCP over HTTP is off |
| `/mcp` shows `plugin:otlet:otlet` failed | Is the server running and MCP over HTTP on? `curl <address>/api/health` from the same machine |
| 401 Unauthorized | Wrong or rotated token, or the token was pasted with `Bearer ` in front or with a line break (paste the token only); in auth mode a personal token (`amt_…`) is needed, not the MCP-over-HTTP one |
| 403 "Host not allowed" | Local mode without a server token only answers this machine's own names: generate a token in Settings (recommended) or add the name to `MCP_ALLOWED_HOSTS` ([MCP over HTTP](mcp-over-http.md)) |
| Claude proposes but never approves | That is the rule: it approves only when you ask. In auth mode the token also needs the `approve` scope; a local-mode token can approve |
| Approve refused (403) | In auth mode: the token lacks `approve`, or your account works in a workspace (`workspace_only`; Claude then writes on your `work/<user>/…` branch) |
| Claude follows a different review routine | You may have your own skill with the same name (say a `person-review` skill of your own in your personal or project skills); Claude may pick either. Call the plugin's directly (`/otlet:person-review`), or rename or remove yours |
| Adding the marketplace again fails: "A marketplace with the same name as this repository already exists" | An earlier `otlet` marketplace is still registered (often one added from a local folder that has since been deleted). In a terminal: `claude plugin marketplace remove otlet`, then add it again (Desktop's `/plugin marketplace remove otlet` may not clear it). Last resort, with Claude Code and Desktop closed: remove the `otlet` entry from `~/.claude/plugins/known_marketplaces.json` |
| Desktop shows **Connect**, or "SDK auth failed: JSON Parse error" after pressing it | The plugin has no address or token yet, and Connect tries an OAuth sign-in Otlet doesn't offer. Don't press Connect: set the two options and restart Desktop ([3](#3-claude-desktop-the-code-tab)). Otlet 3.0.0 answered the OAuth lookups with the web page, hence the parse error. From 3.0.1 it answers them with a JSON 404; with the MCP SDK's own client, Connect then ends with "Otlet has no OAuth sign-in. Give the client your Otlet token instead: …". Not yet retried in Desktop itself, which may word its error differently |
| Installed in Desktop, never asked for the address and token | Set them in the plugin's options, then restart Desktop ([3](#3-claude-desktop-the-code-tab)) |
| Desktop's Code tab can't reach the server by name | Try the server's IP address instead of a `.local` or network name (not tested yet) |
| claude.ai: the connector doesn't connect | The address must be public `https://` on port 443 and end in `/mcp`; sign-in method **API key**, sent as **Authorization: Bearer**, with a personal token. Check with `curl -i https://<address>/mcp` from outside your network: it should answer 401 JSON ([5.1](#51-a-public-https-address)) |
| claude.ai: Claude has the tools but ignores the method (approves unasked, writes without a batch) | The skills aren't there or are off: add them ([5.3](#53-the-skills)) and turn them on under Customize → Skills |
| A skill upload is refused | Use the zips from `pnpm plugin:skill-zips` (folder at the top, names checked); turn on code execution; **Upload plugin** takes `otlet-plugin.zip`, not a single skill |
| A tool is missing / Claude says the server is older | The server is older than the plugin; update Otlet to 3.0.0 or later |

## 9. Update and remove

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
  releases needs a patch bump (app and plugin together, e.g. 3.0.1 → 3.0.2) to reach anyone.
- The `.mcp.json` server key `otlet` is a public contract: it is part of every tool name
  (`mcp__plugin_otlet_otlet__…`) that users put in permission rules, hooks and skills. Don't rename
  it.
- `packages/server/src/mcp-tools/claude-plugin.test.ts` (runs in CI with the rest of vitest) fails when
  a skill, reference, the plugin README or this guide names a tool the server doesn't publish (any
  snake_case name that starts with a tool verb, in code spans, code blocks or prose, unless it is an
  argument name of some tool), uses another `mcp__…__` prefix in Markdown or the plugin's JSON, or
  when the version, the MCP wiring or the options drift. Renaming or removing an MCP tool means
  updating the skills in the same change. Text that must show an old prefix (like §6) sits between
  the markers `<!-- plugin-guard: allow-foreign-prefix begin -->` and `… end -->`; keep such regions
  small, since the guard doesn't check prefixes inside them.
- Check the manifests with `claude plugin validate --strict .` from the repository root.
- Skills stay short (`SKILL.md` under 150 lines) with details in `references/`; examples use invented
  names only.
- Skills must also upload to claude.ai and Claude Desktop: `name` in lowercase letters, digits and
  single hyphens, at most 64 characters and equal to the folder, without "anthropic" or "claude";
  `description` at most 1,024 characters, without `<` or `>`. The drift guard and
  `pnpm plugin:skill-zips` check the same rules (`scripts/plugin/skill-rules.ts`).
- Otlet offers no OAuth. The server answers `/.well-known/…` and `/mcp/…` with a JSON 404 (not the web
  app), and its 401 on `/mcp` names no `resource_metadata`, so MCP clients don't go looking for a
  sign-in. Keep it that way unless Otlet gains OAuth.
