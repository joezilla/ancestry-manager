<p align="center">
  <img src=".github/readme/banner.png" width="100%" alt="Otlet. Your family archive, in plain text you own. Research it together with an AI peer.">
</p>

<p align="center">
  <a href="#get-it"><b>Get it</b></a> ·
  <a href="docs/operating/running-with-docker.md">Docker</a> ·
  <a href="docs/operating/unraid.md">Unraid</a> ·
  <a href="docs/how-it-works.md">How it works</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="https://github.com/joezilla/otlet/releases">Releases</a>
</p>

<p align="center">
  <a href="https://github.com/joezilla/otlet/actions/workflows/ci.yml"><img src="https://github.com/joezilla/otlet/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
</p>

**Otlet is a family history archive that you own, with an AI that researches alongside you.** Your tree, letters, documents and photos live as plain text in your own git repository. Claude, or any agent that speaks MCP, reads the archive, proposes what it finds and cites its sources. Nothing changes until you approve it.

## Get it

On a home server or NAS with Docker (linux/amd64):

```sh
mkdir -p ~/otlet/{config,state,data}
docker run -d --name otlet -p 3000:3000 \
  -v ~/otlet/config:/config -v ~/otlet/state:/state -v ~/otlet/data:/data \
  ghcr.io/joezilla/otlet:latest
```

Open http://localhost:3000. A short setup in the browser creates your account and connects your data repository and file storage.

On Unraid, install it from the template ([guide](docs/operating/unraid.md)). For the full Docker setup, see [running with Docker](docs/operating/running-with-docker.md). To run it on your own Mac or PC without Docker, see [running natively](docs/operating/running-natively.md).

Set up before the rename to Otlet (after 2.1.0)? Servers, env files and folders from before keep working; see [moving to Otlet](docs/operating/moving-to-otlet.md).

## Your whole archive in one place

<p align="center"><img src=".github/readme/app.png" width="100%" alt="The Collections page: a side panel with the library and your collections, and each collection as a box with its date range, source count and sub-collections."></p>

People and their relationships, sources with their transcriptions and translations, letters grouped into collections, photo albums, places and heirlooms. Scans, PDFs, audio and video sit beside the record they belong to. Search covers names, sources and every transcribed word.

## An AI that researches with you

<p align="center"><img src=".github/readme/review.png" width="100%" alt="The review queue: four changes an AI peer proposed, each with its target and how sure it is."></p>

Connect Claude over MCP from **Settings**, and it works in the archive the way a research partner would. It reads the tree and the documents, transcribes letters and the backs of photos, finds who is mentioned where, and flags what's missing. Every fact it proposes names its evidence and says how sure it is.

Its changes wait in the **review queue** until you approve or reject them, one at a time or a whole batch. Your own edits apply at once. Each decision is a git commit, so you can always see who changed what, and why.

### Agentic research with Claude

The Otlet plugin for Claude Code connects Claude to your server and teaches it the archive's research method.

1. In Otlet, open **Settings → MCP over HTTP**, switch it on and **Generate token** (with sign-in: **Settings → Personal tokens**, scopes read and write). Copy the token.
2. In Claude Code, add the marketplace: `/plugin marketplace add joezilla/otlet`
3. Install the plugin: `/plugin install otlet@otlet` (or in one step: `/plugin install otlet --marketplace joezilla/otlet`)
4. Enter your server's address (e.g. `http://127.0.0.1:3000`) and the token when asked. The token is kept in your system keychain.
5. Ask Claude: "What should I fix first?"

Claude proposes; you approve in the review queue, or ask Claude to approve for you. Setup details, tokens for the home server, and moving over from an MCP server you added by hand: [the plugin guide](docs/operating/claude-plugin.md).

## A tree you can work in

<p align="center"><img src=".github/readme/tree.png" width="100%" alt="The family tree around one person: parents, spouse and three children, with birth and death years."></p>

Move around the family with the keyboard or by dragging, fold away branches you don't need, and save the views you come back to. **Quality** ranks what to fix next: facts without a source, conflicting dates, likely duplicates and missing records.

## Plain text you own

Every person, source and place is one Markdown file in a git repository that belongs to you (shortened here):

```markdown
---
id: P-01JGQ4ZK8M5V7T2X9R3B6N1W0D
type: person
display_name: Brandt, Karl Friedrich
sex: male
conclusions:
  - fact: born
    value: { precision: exact, value: "1872-08-13" }
    surety: high
    evidence_refs: [S-01JGQ5A3C7E9G1J3L5N7Q9S1T3#EV-01JGQ5B4D8F0H2K4M6P8R0T2V4]
relations:
  - { kind: spouse, other_id: P-01JGQ4ZM2A8C4E6G0J2L4N6Q8S, surety: high }
---
Bookbinder in Altona. Wrote to his wife Elise for more than thirty years.
```

Read it in any editor, keep its full history, and take it anywhere. Otlet exports GEDCOM 7 (and a command-line tool imports GEDCOM 5.5.1), and its data format is written down in full in [`SPEC.md`](packages/schema/spec/SPEC.md). Large files go to storage you choose: Cloudflare R2, any S3 bucket, or a folder on your own disk. Backups check themselves before they report success.

More about the ideas behind it: [how it works](docs/how-it-works.md).

## Made for phones too

<p align="center"><img src=".github/readme/phones.png" width="100%" alt="Two phone screens: collections with their sub-collections, and a person's page with birth and death."></p>

Every page works from a 360-pixel phone up to a wide desktop, so you can look something up in a reading room or at a family visit.

## Run it your way

| | |
|---|---|
| **On your Mac or PC** | Node 24 and pnpm, no Docker needed ([guide](docs/operating/running-natively.md)) |
| **On a home server** | one Docker container, with logins for the whole family ([Docker](docs/operating/running-with-docker.md), [Unraid](docs/operating/unraid.md)) |
| **Files** | Cloudflare R2, S3, or a local folder ([blob store](docs/operating/blob-store.md)) |
| **AI peers** | Claude Code with the Otlet plugin ([guide](docs/operating/claude-plugin.md)), Claude Desktop, or any MCP client ([MCP over HTTP](docs/operating/mcp-over-http.md)) |
| **People** | owners, editors and viewers, with personal tokens for agents ([auth mode](docs/operating/auth-mode.md)) |
| **Tools** | backup and restore, index rebuild, users, storage checks ([command line](docs/operating/cli.md)) |

## Work on it

Otlet is a TypeScript monorepo: React and MUI for the app, Fastify for the server and MCP, SQLite for the search index, git for the data.

```
packages/
  schema/    the data spec and JSON Schemas
  core/      canonical store, git, SQLite index, staging, blob store, backup
  server/    HTTP API and MCP server; serves the built web app
  web/       React + MUI single-page app
scripts/     the command-line tools
docs/        operating guides, design specs, UI rules
```

You need Node 24 (`nvm use`) and pnpm 9. Run `pnpm install && pnpm build`, then `pnpm dev` for the server and app on http://localhost:3000 ([configuration](docs/operating/running-natively.md#configure)). Checks: `pnpm typecheck`, `pnpm lint`, `pnpm test`. Start reading with [`CLAUDE.md`](CLAUDE.md) and `_bmad-output/project-context.md`; every screen follows [`docs/ui/ui-rules.md`](docs/ui/ui-rules.md).

The screenshots on this page show invented records, made by [`packages/web/scripts/readme-screenshots.mjs`](packages/web/scripts/readme-screenshots.mjs) from a scratch archive. The banner is drawn from [one HTML file](.github/readme/banner.html).

## License

[Apache License 2.0](LICENSE). Copyright 2026 Toppe//Digital.
