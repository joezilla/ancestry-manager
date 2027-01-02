# MCP over HTTP (Claude Code and other remote MCP clients)

The Otlet MCP server can be reached over **Streamable HTTP** at `/mcp` on the server's
normal port, in addition to (or instead of) stdio. The tools, AI-provenance rules, staged writes,
idempotency and batches are identical to stdio: it is the same server.

Using Claude Code? The [Otlet plugin](claude-plugin.md) sets up this connection for you (address and
token entered at install) and adds skills for the research method, documents and photos, reviewing
people, the tree's quality list, and branches and review.

## The Settings screen (easiest)

Open **Settings** from the user menu (avatar, top right):

- **MCP over HTTP** switch: turns `/mcp` on or off immediately, no restart.
- **Generate token / Rotate token / Remove token**: the token is shown **once**, with a copy button. The
  server keeps only a hash of it, in `<data repo>/.otlet-state/mcp-http.json` (never committed;
  that directory has its own `.gitignore`). Lost it? Rotate, and update your clients.
- The **Claude Code plugin** install lines and the server address to enter when it asks (the plugin
  asks for the token itself, so these never show it).
- Copy-ready **Claude Code** and **Claude Desktop** configs for adding the server by hand, with the fresh
  token filled in.

Environment variables win over the screen: with `MCP_TRANSPORT` or `MCP_HTTP_TOKEN` set, the screen shows
them as "set by environment" and locks those controls. The network bind (`HOST`) needs a restart, so the
screen only displays it.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `MCP_TRANSPORT` | `stdio` | `stdio`, `streamable-http` (alias `http`), or `both` |
| `HOST` | `127.0.0.1` | Bind address. Anything but loopback exposes the port to the network |
| `MCP_HTTP_TOKEN` | none | Bearer token for `/mcp`, at least 32 characters. A network bind (`HOST` not loopback) needs a token from here **or** from the Settings screen (the server refuses to start otherwise) |
| `MCP_ALLOWED_HOSTS` | none | Other names of this machine, used on this machine (`mybox.local` = any port, `mybox.local:3000` = that port only). In local mode the whole app (web app, API, and `/mcp` without a token) answers only requests addressed to `localhost`, `127.0.0.1`, `[::1]`, another loopback address, or a name listed here (Story 35.1). It does not open the local-mode web app to other devices: requests that came through a proxy or tunnel (`X-Forwarded-For`, `Forwarded`, `X-Real-IP`) are refused everywhere but `/mcp`; use auth mode for that |

Generate a token with:

```bash
openssl rand -hex 32
```

## On the same machine

```bash
MCP_TRANSPORT=both ./run.sh          # web app + MCP over stdio and HTTP
# or: MCP_TRANSPORT=streamable-http pnpm start
```

Add it to Claude Code:

```bash
claude mcp add --transport http otlet http://127.0.0.1:3000/mcp
```

Without a token, `/mcp` only answers requests addressed to `localhost`, `127.0.0.1` or `[::1]`,
so a web page can't reach it through DNS rebinding. In local mode (no `OTLET_AUTH`), with or
without a token, it also refuses requests a browser marks as coming from another site or another
port (`Sec-Fetch-Site`), and requests whose `Origin` is not the server's own address (same name and
port). Node-based clients such as Claude Code and `mcp-remote` send no `Origin`, so they are not
affected; a client that sends `Origin: null` is accepted only on requests a browser can't send
without a preflight (a JSON POST is fine). A desktop app that sends its own `Origin` (for example
`app://…`) is refused; use stdio or a Node-based bridge for it. In auth mode `/mcp` takes personal
tokens instead. Setting `MCP_HTTP_TOKEN` locally is fine too;
then add `--header "Authorization: Bearer <token>"` as below.

## From another machine

1. Start the server bound to the network, with a token:

   ```bash
   MCP_TRANSPORT=both HOST=0.0.0.0 MCP_HTTP_TOKEN=<token> ./run.sh
   ```

   Only `/mcp` is reachable from other machines, and only with the token. The REST API and the web
   app answer 403 to anything that isn't this machine.

2. On the other machine:

   ```bash
   claude mcp add --transport http otlet http://<server-host>:3000/mcp \
     --header "Authorization: Bearer <token>"
   ```

   Check it with `claude mcp list` (it should show `otlet` as connected), then ask Claude Code
   to list the Otlet tools.

**Use an encrypted path.** Plain `http://` sends the token and your research in clear text. Prefer
one of:
- a private network such as Tailscale (bind `HOST` to the machine's Tailscale address);
- an SSH tunnel, keeping the server on loopback:
  `ssh -N -L 3000:127.0.0.1:3000 you@server`, then use `http://127.0.0.1:3000/mcp` locally;
- a TLS reverse proxy (Caddy, nginx) in front of `/mcp`.

## Claude Desktop

For the Claude plugin in Desktop's Code tab, a custom connector for Desktop's chat and claude.ai, and
the skills, see [the plugin guide](claude-plugin.md). This section is the local bridge for Desktop's
chat.

Claude Desktop's config file (`claude_desktop_config.json`) launches local commands; it has no entry
for "this URL with this header". Use a small stdio-to-HTTP bridge, the community package
[`mcp-remote`](https://www.npmjs.com/package/mcp-remote), so Desktop talks to the server you already run.
(Starting a second Otlet server over stdio from Desktop would collide with the single-writer lock
while your dev server is running.)

1. Start the server with HTTP enabled, e.g. `MCP_TRANSPORT=both ./run.sh`.
2. Edit the config: Claude Desktop → Settings → Developer → Edit Config, or open
   `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS) /
   `%APPDATA%\Claude\claude_desktop_config.json` (Windows).
3. Add the server. Desktop doesn't load nvm, so use absolute paths to Node 24's `npx` (`which npx`
   after `nvm use`) and put the bin directory on `PATH`:

   ```json
   {
     "mcpServers": {
       "otlet": {
         "command": "/Users/<you>/.nvm/versions/node/v24.24.0/bin/npx",
         "args": ["-y", "mcp-remote@latest", "http://127.0.0.1:3000/mcp", "--header", "Authorization:${AUTH_HEADER}", "--allow-http", "--no-oauth"],
         "env": {
           "PATH": "/Users/<you>/.nvm/versions/node/v24.24.0/bin:/usr/bin:/bin",
           "AUTH_HEADER": "Bearer <MCP_HTTP_TOKEN>"
         }
       }
     }
   }
   ```

   Without a token on loopback, drop the `--header` pair and `AUTH_HEADER`. (`mcp-remote` substitutes
   `${AUTH_HEADER}` from `env`; this keeps the space in "Bearer <token>" out of the arguments.)
   `--no-oauth` makes a refused token an error instead of a browser sign-in, which Otlet doesn't
   offer (`@latest`: older `mcp-remote` versions lack it). `--allow-http` permits plain `http://` and
   belongs only with a loopback address like this one (or an SSH tunnel to it). **Never combine it
   with an `http://` address on your network**: the token would cross the network unencrypted. For a
   server on another machine, use an SSH tunnel, Tailscale or an `https://` address without
   `--allow-http` (see above).
4. Quit Claude Desktop completely and reopen it. The Otlet tools appear under the tools (hammer /
   connector) menu; if not, check `~/Library/Logs/Claude/mcp-server-otlet.log`.

Desktop's own "custom connector" connects from Anthropic's cloud, so it needs a public HTTPS address
(port 443), which a server on your own machine generally isn't; the bridge above avoids that. With
a public address, see [claude.ai](claude-plugin.md#5-claudeai) in the plugin guide (sign-in method
API key, sent as Authorization: Bearer).

## How it works

- **Stateless Streamable HTTP**: each JSON-RPC POST is served by a fresh MCP server instance; no
  `Mcp-Session-Id`, nothing kept in memory between requests. `GET` and `DELETE` on `/mcp` answer 405.
- Write tools still require the `_provenance` envelope in their arguments, and stage their changes
  in the Review queue, exactly as over stdio. The agent may approve them too, one at a time
  (`approve_staged_write`) or a whole batch (`bulk_approve_staged_writes`).
- Write tools accept `_request_id` (a ULID): retrying the identical call with the same id does not
  stage a duplicate.
- Files go in with `upload_attachment` (base64, up to 25 MB), then `create_attachment` and
  `attach_to_entity`. Larger files: `POST /api/upload_attachment` (multipart). `/mcp` accepts request
  bodies up to about 35 MB; the token is checked before the body is read.
- With a blob store configured, uploads answer `storage: blob` and no `local_path`; pass the fields
  back to `create_attachment` as returned (its kind and MIME are checked against the stored bytes).
  Agents can audit the store (`audit_blobs`, `find_unreferenced_attachments`) but not delete from it
  or re-hash it; see [blob-store.md](blob-store.md).
- `/mcp` requests are logged (`mcp_http`: JSON-RPC method, tool name, status, duration). The token is
  never logged.

## Using the home server

With the app running in Docker on your home server (server mode, [`unraid.md`](unraid.md)), MCP is always on, at `/mcp` on the same port as the web app, and sign-in is always on.

1. In the web app, open **Settings → Personal tokens** and create a token with the scopes your agent needs (read, write, approve). It is shown once.
2. Point the client at the server's address on your network. Claude Code:

   ```bash
   claude mcp add --transport http otlet http://<server-ip>:3000/mcp --header "Authorization: Bearer <token>"
   ```

   Claude Desktop: the plugin in its Code tab, or for its chat a custom connector or the bridge above ([the plugin guide](claude-plugin.md)).
3. The agent acts as you, within your role. Its writes are attributed to you, with the token named in the commit (`Via-Token`).

The MCP panel in **Settings** shows the address to use (the one your browser reached the server at). `MCP_HTTP_TOKEN` (the old shared token) is refused in server mode; use personal tokens.
