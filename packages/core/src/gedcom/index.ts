/**
 * @ancestry-manager/core/gedcom — GEDCOM 5.5.1 import + GEDCOM 7 export.
 *
 * GEDCOM 5.5.1 is Ancestry.com's export format. GEDCOM 7 is the modern,
 * spec-conformant export from this archive. The native canonical schema is
 * the source of truth — both directions are lossy and a structured fidelity
 * report records every dropped/transformed field.
 *
 * Per `_bmad-output/planning-artifacts/architecture.md` § "GEDCOM 5.5.1 parser
 * approach": the parser is hand-written, never an npm GEDCOM library, because
 * the fidelity-report instrumentation (FR30) needs fine-grained access to the
 * parse decisions.
 *
 * Public surface:
 *   - parseGedcomFile()      — Story 1.7 Task 4
 *   - emitGedcom7()          — Story 1.7 Task 6
 *   - formatFidelityReport() — Story 1.7 Task 5
 *   - FidelityRecord, FidelityCategory — fidelity-report types
 *   - GedcomRecord, GedcomLine — parser intermediate types
 */

export {
  parseGedcomFile,
  type ParseOptions,
  type ParseResult,
} from './parser-551.js';

export {
  emitGedcom7,
  type EmitOptions,
  type EmitResult,
} from './emitter-7.js';

export {
  formatFidelityReport,
  type FidelityCategory,
  type FidelityRecord,
  type FidelityReportMeta,
} from './fidelity-report.js';

export { type GedcomLine, type GedcomRecord } from './parser-551-lex.js';

// === Story 1.10 (v0.1 acceptance-gate tooling) ===
export {
  computeMaterialLoss,
  MATERIAL_LOSS_THRESHOLD,
  type MaterialLossResult,
} from './material-loss.js';
export {
  formatRoundtripReport,
  type RoundtripReportMeta,
  type RoundtripReportResult,
} from './roundtrip-report.js';

// Test fixture helper — exported so the workspace's acceptance-gate scripts
// (Story 1.10) can reuse it for integration tests. Synthetic-only; never
// produces real PII.
export { generateSyntheticGedcom, type FixtureOptions } from './bench-fixtures.js';
