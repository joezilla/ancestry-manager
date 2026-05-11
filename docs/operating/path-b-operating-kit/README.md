# Path B Operating Kit

Path B is half of the v0.1 acceptance gate: an MCP client (Claude Desktop with a browser-control MCP server) extracts **one stored note**, **one hint**, and **one Ancestry-hosted source image** from your Ancestry tree, anchored to existing person IDs from Path A's import, and ingests them via the ancestry_manager MCP server.

This kit walks you through running Path B end-to-end.

## Prerequisites

- **Node.js ≥ 22**, **pnpm ≥ 9**
- **Claude Desktop** installed (macOS / Windows / Linux)
- **A browser-control MCP server** installed and registered in Claude Desktop. Common choices as of May 2026:
  - [Playwright MCP](https://github.com/microsoft/playwright-mcp) — most mature, BSD-licensed
  - Chrome DevTools MCP — Anthropic-built, newer
  
  Pick one. Install per its README and register it in `claude_desktop_config.json` alongside `ancestry-manager` (see [`claude-desktop-config.example.json`](./claude-desktop-config.example.json)).
- **An Ancestry account** with an existing tree you've already exported as GEDCOM 5.5.1 (for Path A) and which still has the original notes/hints/images attached.
- **A configured data repo** (the `ancestry-manager-data/` private repo, with `.ancestry-manager.toml` pointing at it OR `ANCESTRY_DATA_REPO_ROOT` env var set).
- **Path A already cleared** — Path B references entities imported during Path A.

## Setup

1. **Clone the app repo and install:**
   ```sh
   git clone <your-fork-of-ancestry-manager>
   cd ancestry_manager
   pnpm install
   pnpm build
   ```

2. **Clone the private data repo** somewhere (say `~/code/ancestry-manager-data/`).

3. **Create `.ancestry-manager.toml` in the app repo root:**
   ```toml
   data_repo_root = "/Users/yourname/code/ancestry-manager-data"
   # Optional — overrides the data repo's local git identity for commits the server makes:
   # git_identity_name = "Your Name"
   # git_identity_email = "you@example.com"
   ```

4. **Register the ancestry_manager MCP server in Claude Desktop.** Open `claude_desktop_config.json` (location varies by OS — see below) and add the entry from [`claude-desktop-config.example.json`](./claude-desktop-config.example.json), substituting the absolute path to your built `packages/server/dist/index.js` and your data repo.

   - macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
   - Linux: `~/.config/Claude/claude_desktop_config.json`
   - Windows: `%APPDATA%\Claude\claude_desktop_config.json`

5. **Register a browser-control MCP** in the same `mcpServers` object. The example config shows where to slot it in.

6. **Restart Claude Desktop** so it picks up the new MCP server registrations.

## Run Path B

1. **(Optional) Verify the ancestry-manager MCP server is reachable.** In Claude Desktop's UI, look for the wrench/plug icon — it should list both `ancestry-manager` and your browser-control MCP as connected.

2. **In Claude Desktop, paste one of the [path-b-prompts.md](./path-b-prompts.md) prompts.** Claude will: (a) use the browser-control MCP to navigate to Ancestry, (b) extract the target piece of data (a stored note, a hint, or a source image URL), (c) call the appropriate `ancestry-manager` MCP write tool (`create_note`, `create_evidence`, `create_source`, or `attach_to_entity`) to **stage** the write. Claude is instructed NOT to approve — staging only.

3. **Note the `request_id` and `batch_id`** Claude reports back. You'll need the `batch_id` later. (If Claude didn't supply a `_batch_id` in its calls, ancestry-manager mints a fresh per-request batch — pass that single request_id as a one-item batch with the same request_id... or paste a batch_id into the prompt up-front.)

4. **Repeat for all three extraction prompts** (one note, one hint, one source image).

5. **Approve each staged write.** In Claude Desktop, ask Claude to call `approve_staged_write` for each staged request_id you want to land in the canonical store. Provide your own human reasoning in the `human_reasoning` argument.

6. **Run the Path B verifier:**
   ```sh
   pnpm acceptance:path-b-verify <batch-id>
   ```
   Exit 0 = PASS. Exit 2 = the batch didn't satisfy the v0.1 minimum surface (see error message for which assertion failed).

7. **Generate the public acceptance report:**
   ```sh
   pnpm acceptance:report --gedcom ~/Downloads/my-ancestry-export.ged --batch <batch-id>
   ```
   Or, if you've already run Path A:
   ```sh
   pnpm acceptance:report --skip-path-a --batch <batch-id>
   ```
   This produces `docs/operating/v0.1-acceptance-<date>.md` in this repo and commits it. The report is PII-free and safe to push publicly.

## Troubleshooting

- **"data repo root is not configured"** — Set `ANCESTRY_DATA_REPO_ROOT` env var or create `.ancestry-manager.toml`.
- **Claude Desktop shows `ancestry-manager` as disconnected** — verify the absolute path in `claude_desktop_config.json` points at a built `packages/server/dist/index.js`. Run `pnpm build` if you haven't.
- **Browser-control MCP can't log into Ancestry** — most browser-control MCPs require an interactive login the first time. Run Claude Desktop, ask it to navigate to ancestry.com, complete the login in the browser window the MCP opens, then proceed.
- **`approve_staged_write` fails with "staging row is already approved"** — you've already approved this row; this is the terminal-state guard. Pick a different staged write.
- **Verifier fails with "missing required operation(s)"** — you need at least one `create_note`, one `create_evidence`, and one of (`create_source` | `attach_to_entity`) in the batch. Re-run the prompt for whichever is missing.

## What "PASS" means

- Path A: < 30% material loss on the GEDCOM 5.5.1 → canonical → GEDCOM 7 round-trip.
- Path B: ≥ 3 approved staged writes in the batch, covering the three operation classes above, with full AI provenance and resulting canonical entities present.

When both pass, v0.1 is formally accepted. The public report records the result.
