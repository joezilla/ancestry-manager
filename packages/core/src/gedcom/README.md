# `@ancestry-manager/core/gedcom`

GEDCOM 5.5.1 import + GEDCOM 7 export.

The native canonical schema (`packages/schema/spec/SPEC.md`) is the source of
truth. Both directions are lossy and a structured fidelity report records every
dropped or transformed field.

Per `_bmad-output/planning-artifacts/architecture.md` § "GEDCOM 5.5.1 parser
approach", the parser is hand-written. No npm GEDCOM library (`parse-gedcom`,
`gedcom-js`, etc.) is used, because the fidelity-report instrumentation (FR30,
Top 10 Rule 7) requires fine-grained access to parse decisions.

## Public surface

- `parseGedcomFile(opts)` — import an Ancestry GEDCOM 5.5.1 file. Wraps the
  whole operation in a single `withTransaction()` so all entities + the
  fidelity report commit atomically.
- `emitGedcom7(opts)` — emit GEDCOM 7 from the canonical store.
- `formatFidelityReport(records, meta)` — render a `FidelityRecord[]` to a
  deterministic markdown report.

## Files

```
gedcom/
├── index.ts                  public surface
├── parser-551.ts             orchestrator (Task 4)
├── parser-551-lex.ts         line lexer + record assembler (Task 2)
├── parser-551-map.ts         GEDCOM record → canonical entity mapper (Task 3)
├── emitter-7.ts              GEDCOM 7 emitter (Task 6)
├── fidelity-report.ts        FidelityRecord types + formatter (Task 5)
├── bench-fixtures.ts         synthetic GEDCOM generator (Task 7)
└── *.test.ts / *.bench.ts    co-located tests
```

## Benchmark (NFR5)

The NFR5 budget is "5,000 entities in ≤ 5 minutes." A skip-by-default bench
test in `parser-551.bench.test.ts` runs a 1,000-entity synthetic import and
extrapolates. Run via:

```sh
RUN_BENCH=1 pnpm --filter @ancestry-manager/core test parser-551.bench
```
