// @ancestry-manager/core
//
// Data-access library for the canonical store. This is the ONLY package that
// reads or writes the canonical markdown files, the git history, and the
// derived SQLite index. All higher layers (server HTTP routes, MCP tool
// handlers) call into the exports here.
//
// See _bmad-output/project-context.md > "Single-Write-Path Discipline" (Top 10
// Rule 1) — never bypass core/withTransaction() for any write.
//
// Public surface is fleshed out in Stories 1.3 through 1.8:
//   Story 1.3 — canonical-store, ids, git
//   Story 1.4 — schema-validation
//   Story 1.5 — index-db
//   Story 1.6 — transaction (withTransaction)
//   Story 1.7 — gedcom (parser + emitter + fidelity report)
//   Story 1.8 — staging

export const CORE_VERSION = '0.1.0' as const;
