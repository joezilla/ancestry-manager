# ancestry_manager

A personal-first, AI-peer-augmented, MCP-server-exposed ancestry and artifact archive. Plain-text + git canonical store with stable ULIDs and a GEDCOM-7-superset schema.

> **Status:** v0.1 in development. This README is a dev-facing snapshot, not the public-launch README. The polished public README is authored in Story 11.1 (v1.0).

## Quick start

```bash
# install dependencies
pnpm install

# build all packages
pnpm -r build

# run tests
pnpm test

# dev server (Vite + Fastify, when Story 1.9 + 2.1 land)
pnpm dev
```

Requires:

- Node.js LTS (22+); see `.nvmrc`
- pnpm 9+ (corepack: `corepack enable pnpm`)

## Repo layout

```
ancestry-manager/                       (this repo — public application code)
├── packages/
│   ├── schema/                         GEDCOM-7-superset spec + JSON Schema files (Story 1.1)
│   ├── core/                           Data-access library — canonical store + git + SQLite index + staging (Stories 1.3–1.8)
│   ├── server/                         Fastify + MCP server (Story 1.9)
│   └── web/                            React + MUI SPA (Story 2.1, v0.5)
├── _bmad-output/
│   ├── planning-artifacts/             PRD, architecture, epics, project-context, readiness report
│   └── implementation-artifacts/       Per-story files + sprint-status.yaml (gitignored state)
├── _bmad/                              BMad Method methodology scaffolding
└── docs/                               (operating procedures, ADRs — populated in v1.0)
```

The user's genealogical canonical store lives in a **separate private repository** (`ancestry-manager-data/`), configured at runtime via `.ancestry-manager.toml`. Never commit user data to this repo (the `.gitignore` enforces).

## Reading order

1. **`_bmad-output/project-context.md`** — start here. LLM-optimized rules digest for AI agents working on the project; includes the AI-as-peer framing, Top 10 critical rules, and the architectural commitments.
2. **`_bmad-output/planning-artifacts/prd.md`** — vision, 70 FRs, 29 NFRs, phased delivery.
3. **`_bmad-output/planning-artifacts/architecture.md`** — implementation patterns, pinned versions, package structure, cross-cutting decisions.
4. **`_bmad-output/planning-artifacts/epics.md`** — 11 epics, 55 stories, FR coverage map.
5. **`packages/schema/spec/SPEC.md`** — canonical schema specification. NFR9-compliant: sufficient for an independent re-implementation.

## License

Licensed under the [Apache License, Version 2.0](LICENSE). See `LICENSE` for the full text.

Copyright 2026 Toppe//Digital.
