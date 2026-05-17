# Story 12.4: Backend operations — create_person + update_person_metadata + create_conclusion + update_person_relations + attach_portrait_to_person

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

**As** an AI-peer client (via MCP) and as the SPA's edit pages (via HTTP),
**I want** operations to create new persons, patch person metadata, add new conclusions, manage relations, and attach a portrait photo,
**So that** the edit-page UI of Stories 12.5/12.6/12.7 has a write surface and AI peers can autonomously build the tree.

## Context (what is and isn't this story)

**Story 12.4 is the load-bearing backend gap.** Stories 12.5 (edit core profile), 12.6 (edit relationships), and 12.7 (4 modals) cannot ship without it — none of those edit surfaces have a write path today. Stories 12.1–12.3 shipped the read tabs and the Person profile shell; this story turns the disabled "Add"/"Edit"/"Delete" buttons into invokable operations.

After 12.4, every disabled affordance currently labelled "arrives in Story 12.4 (backend ops)" can have its tooltip removed in the consuming story. The "arrives in Story 12.7 (modals)" tooltips remain — those wait on the modal UI even though the underlying operation now exists.

**Critical inheritance from Stories 12.1–12.3 + the existing operation surface:**

- The operation-definition pattern is fixed: `parseArgs` (boundary validation, reject extra properties) → `buildPayload` (pure; mint IDs here) → `targetEntity` (string or null) → `apply(tx, payload, ctx)` (canonical write via `tx.writeEntity`). Every new op follows this contract. See `packages/server/src/operations/types.ts` for `OperationDefinition<TArgs, TPayload>`.
- The default registry lives in `packages/server/src/operations/registry.ts`. New ops register via `registry.register(op)`. The default registry builder (see existing `create-source.ts`, `update-source-metadata.ts`, `update-conclusion.ts`, `update-artifact-metadata.ts`) is where the 5 new ops register.
- Routes use the shared `registerWriteRoute(app, ctx, registry, opName)` helper (`packages/server/src/routes/write-route-helper.ts`). It pulls `x-ai-model`/`x-ai-version`/`x-ai-prompt-template-id` headers via `envelopeFromHeaders` + `validateProvenanceEnvelope`, handles idempotent replay via `getProcessedRequestRow`, and calls `stageOperation`.
- MCP tools are auto-discovered from `registry.list()` at `packages/server/src/mcp-tools/register.ts`. Each tool gets a synthetic `_provenance` (required) + `_batch_id` (optional) field grafted onto its argsSchema. **The tool-count assertion in `packages/server/src/server.integration.test.ts` (currently 21) must be bumped to 26 AND the expected-tool-name array in that file extended with the 5 new names.**
- All canonical writes go through `core/withTransaction()` — non-negotiable per project-context Rule 1. Multi-write transactions (relevant for `update_person_relations` with `auto_mirror`) queue both writes into one `tx`, which commits as one git commit covering both entities.
- The SPA sends "human-shaped" agent provenance headers via the existing `HUMAN_UI_PROVENANCE_HEADERS` constant (`packages/web/src/api/entities.ts` Story 2.6) — `x-ai-model: human-ui`, `x-ai-version: 1`, `x-ai-prompt-template-id: spa-reasoning-edit-v1`. New SPA wrappers reuse this constant; operations themselves do NOT distinguish human-from-SPA versus genuine-AI at the apply layer (Epic 7 retrofit will).
- AI Evidence/Conclusion surety defaults to `medium` unless the AI explicitly specifies (project-context Rule 6); the SPA path is exempt (the user IS authoritative). The surety-divergence reasoning rule applies to BOTH paths.
- The Conclusion shape is in `packages/schema/spec/json-schema/conclusion.json` (referenced from `person.schema.json`). DateValue shape per `packages/schema/spec/json-schema/datevalue.json`. `update_source_metadata.ts` lines 88–135 has the canonical DateValue boundary validator — REUSE IT, do not re-implement.
- `create-source.ts` validates `tags` via a shared `validateTagsArray` pattern (control-char rejection / dedup / length cap). REUSE IT for `create_person` and `update_person_metadata` tags.

**This story DOES:**

1. **Schema additions** (`packages/schema/spec/json-schema/person.schema.json`):
   - Add `portrait_attachment_id?: string` (ULID-shape: `[0-9A-HJKMNP-TV-Z]{26}` — matches existing `id-ulid.json` $ref pattern; not type-prefixed because attachments don't carry a type prefix today).
   - Add `living?: boolean` (default unspecified; absence ≠ false, explicit false = "known dead but no death conclusion yet").
   - Both fields are additive optional under `allOf[1].properties`. No migration script (existing data has neither field, both are optional).
   - The schema_version stays at its current value — additive changes don't bump it per project-context.

2. **`create_person` operation** (`packages/server/src/operations/create-person.ts`):
   - Args: `display_name` (required, 1–200 chars, control-char rejected, NUL-byte rejected), `sex?` (enum from schema: `male | female | unknown | other`), `ancestry_record_id?` (string ≤200 chars, control-char rejected), `visibility?` (enum from FrontmatterBase schema), `tags?` (validated via `validateTagsArray`), `living?` (boolean).
   - `buildPayload`: mints `person_id` via `newPersonId()` from core (returns `P-<ULID>`). Returns `{ person_id, display_name, sex?, ancestry_record_id?, visibility?, tags?, living?, created_by: provenance }`.
   - `targetEntity`: returns `payload.person_id` so the staged-write index is queryable by that ID.
   - `apply`: `tx.writeEntity('person', { frontmatter: { ...newFrontmatterBase({id, type:'person', schemaVersion, now, by: payload.created_by}), display_name, ...optionalSpread, conclusions: [], relations: [] }, body: '' })`.
   - **Both staged (MCP) and HTTP-direct flows.** The HTTP-direct path is `AddRelativeModal` in "Create new" mode (Story 12.7); MCP flow is AI building tree branches autonomously.

3. **`update_person_metadata` operation** (`packages/server/src/operations/update-person-metadata.ts`):
   - EDITABLE_FIELDS whitelist: `['display_name', 'sex', 'ancestry_record_id', 'visibility', 'tags', 'living']`. Mirror `update-source-metadata.ts`'s pattern exactly — reject any non-editable field at parseArgs boundary (do not silently strip).
   - Args: `entity_id` (PersonId, required) + `frontmatter` (sparse object of editable fields).
   - Per-field validation: same DateValue / tag / control-char patterns from `update-source-metadata.ts` (though DateValue isn't relevant for Person metadata; tags/strings are).
   - Apply: read existing entity via `readEntity(ctx.dataRepoRoot, 'person', payload.entity_id)`, merge patch into frontmatter (scalars REPLACE, tags REPLACE wholly — never concat), bump `updated` + `updated_by`. `tx.writeEntity('person', { frontmatter: {...merged}, body: existing.body })`.
   - Special: `living: false → true` is a real semantic change (curator declared the person known dead but no death conclusion yet). `living: true → false` is also valid (correction). Both pass through normally — no special soft-delete or cascade logic.

4. **`create_conclusion` operation** (`packages/server/src/operations/create-conclusion.ts`):
   - Args: `target_entity` (PersonId, required), `fact` (enum from conclusion.json), `value` (DateValue OR string OR nested object per the conclusion's `fact` discriminant — REUSE the conclusion-value validator from existing code; check `packages/schema/spec/json-schema/conclusion.json` for the union shape), `surety` (enum from conclusion.json), `evidence_refs?` (array of composite refs `S-<ULID>#EV-<ULID>` — validate format), `reasoning?` (string ≤10,000 chars), `qualifiers?` (object with optional `start_time`/`end_time` DateValues), `preferred?` (boolean, default false).
   - `buildPayload`: mints `conclusion_id` via `newConclusionId()` from core (returns `CO-<ULID>`). Returns the new Conclusion object plus the target entity_id.
   - `targetEntity`: returns `args.target_entity`.
   - `apply`: read existing Person, APPEND the new conclusion to `frontmatter.conclusions[]`. **Atomic preferred-flip**: if `payload.preferred === true`, iterate sibling conclusions where `c.fact === payload.fact && c.id !== payload.conclusion_id` and set their `preferred = false` in the same write. Bump `updated` + `updated_by` at both the conclusion level and the person level (per-conclusion audit trail, matching `update-conclusion.ts`'s pattern).
   - **Surety-divergence rule**: if `evidence_refs` is non-empty AND `surety` differs from the cited evidence's surety by >1 step in the SURETY_RANK scale (`negligible=1, low=2, medium=3, high=4, certain=5`), `reasoning` becomes required (non-empty after trim). Validation must happen in `parseArgs` (boundary, before withTransaction). Resolve cited-evidence surety by reading each `S-<ULID>` source's `evidence[]` array and finding the `EV-<ULID>` row; if any cited evidence cannot be resolved (source not found, evidence id not found), fail with Problem-Details `validation` error rather than silently skipping divergence enforcement.

5. **`update_person_relations` operation** (`packages/server/src/operations/update-person-relations.ts`):
   - Discriminated args via `action` field:
     - `action: 'add'` — `{entity_id, kind, other_id, surety, evidence_refs?, qualifiers?, reasoning?}`. Append to `frontmatter.relations[]`.
     - `action: 'update'` — `{entity_id, relation_index?, kind?, other_id?, patch}`. Locate the target relation by `relation_index` (preferred — fast, deterministic) OR by composite `(kind, other_id)` if `relation_index` is absent. Reject if both locators are absent OR if multiple relations match the composite locator (ambiguous; require `relation_index`).
     - `action: 'delete'` — `{entity_id, relation_index?, kind?, other_id?}`. Same locator semantics as update.
   - `auto_mirror?: boolean` flag (default **ON** per spec). When true, the operation queues a paired write on the OTHER person in the same transaction:
     - For `add`: write a mirror relation on `other_id` with reversed kind (parent↔child, spouse↔spouse, sibling↔sibling, partner↔partner, guardian↔ward, godparent↔godchild) and matching surety/evidence_refs/qualifiers.
     - For `update`: locate the mirror relation on `other_id` (by composite `(reversedKind, entity_id)`) and apply the same patch.
     - For `delete`: locate and delete the mirror relation.
   - The RECIPROCAL kind map is the same 9-entry map already in `packages/web/src/features/person/use-asymmetric-check.ts`. **Lift it into `packages/core/src/relations/reciprocal.ts`** (new file) and reference from both server op and web hook so they stay in sync.
   - Both writes succeed or fail atomically — `withTransaction` queues two `tx.writeEntity('person', ...)` calls and commits as one git commit.
   - `targetEntity`: returns `args.entity_id` (the primary; mirror is collateral for audit purposes).

6. **`attach_portrait_to_person` operation** (`packages/server/src/operations/attach-portrait-to-person.ts`):
   - Args: `person_id` (required), `attachment_id` (required — the 12-char ULID prefix used in `attachments/img/` filenames; see `upload-attachment.ts` line 232).
   - **The `attachment_id` is actually the relative path** under `attachments/img/`, e.g. `01HX2YZ3AB04-otto-portrait.jpg`. The operation must validate:
     - File exists at `${dataRoot}/attachments/img/${attachment_id}` (via async `stat`).
     - File is image MIME (jpg/png/heic/heif/tiff — `imageMimeFromExtension` helper, derive from existing allowlist in `upload-attachment.ts` lines 36–46 minus `application/pdf`).
     - File size ≤ 25 MB (25 × 1024 × 1024 bytes — design hint, line 134 of design README).
   - `buildPayload`: returns `{person_id, portrait_attachment_id: attachment_id, validated_at: ctx.now(), created_by: provenance}`.
   - `apply`: read Person, set `frontmatter.portrait_attachment_id = payload.portrait_attachment_id`, bump `updated`/`updated_by`. `tx.writeEntity('person', ...)`.
   - **Idempotency**: setting the same `portrait_attachment_id` is a no-op apply but the request still records in `processed_requests` (write happens, hash unchanged, git commit no-ops with `--allow-empty`? — verify the existing withTransaction commit behavior for no-op writes; if it commits an empty diff, that's fine; if it skips, that's also fine).

7. **Operation registry registration.** All 5 ops registered in `buildDefaultRegistry()` (`packages/server/src/operations/registry.ts` or wherever the default-registry builder lives — discover by reading the file). Order isn't load-bearing but follow alphabetical-by-name for predictability.

8. **MCP tool surface extension.** Each op gets an MCP tool registered via the existing auto-discovery at `packages/server/src/mcp-tools/register.ts:307-320` (registry.list().map → tool definitions). **No manual tool definition needed** — the auto-discovery does it from `op.name`, `op.description`, `op.argsSchema`. BUT the tool-count assertion at `packages/server/src/server.integration.test.ts:203` (or wherever the `expect(tools.length).toBe(21)` lives) must be updated to **26**, and the expected-tool-name array at lines ~112–144 (search for the existing list including `update_source_metadata`) extended with the 5 new names: `create_person`, `update_person_metadata`, `create_conclusion`, `update_person_relations`, `attach_portrait_to_person`.

9. **Route registration.** For each op, register `POST /api/<op_name>` via `registerWriteRoute(app, ctx, registry, opName)`. The helper handles provenance extraction, batch_id, idempotent replay, and result serialization automatically. Add the 5 route registrations in `packages/server/src/routes/register.ts` (or wherever the route registry's `registerAllRoutes` lives — discover).

10. **HTTP-direct path for `create_person`.** Per the roadmap, `create_person` is exposed via **both** the standard staged-write MCP/HTTP path AND a direct-execute HTTP variant for the `AddRelativeModal` "Create new" flow (Story 12.7). The standard `registerWriteRoute` stages everything. For HTTP-direct: add a `direct_execute: true` flag in the request body (validated only on the route, NOT passed into the operation) that bypasses `stageOperation` and calls the operation's `apply` directly inside its own `withTransaction`. **Design decision**: the direct-execute path produces a "Person created" git commit with `kind: 'human'` provenance instead of a staged-write file. Document this as a deliberate exception to the "all writes stage" Story 7.5 default — `create_person` is the only operation that can direct-execute because the resulting Person ID needs to be available immediately for the subsequent `update_person_relations(action:'add')` call.

11. **Web API client wrappers** (`packages/web/src/api/entities.ts`): add 5 new wrapper functions mirroring the existing `createNote` / `updateConclusion` / `createSource` shape. Args interfaces + response types. All 5 use `HUMAN_UI_PROVENANCE_HEADERS`. Tests added to `packages/web/src/api/entities.test.ts`.

12. **Documentation file**: create `docs/operations.md` (or extend the existing file if present) with a section per new op: signature, validation rules, examples, MCP usage. **Skip if file doesn't exist** — don't create new docs scaffolding; just add inline JSDoc to each operation file.

**This story does NOT:**

- **Implement the edit-core-profile page** (Story 12.5).
- **Implement the edit-relationships page** (Story 12.6).
- **Implement modals** (Photo / Source-upload v2 / Artifact-upload v2 / Add-relative — Story 12.7).
- **Implement a server-side `get_artifacts_by_custodian` route** (the Story 12.3 N+1 caveat). This story is Person-centric.
- **Extend `update_conclusion`** with preferred-flip. The roadmap mentions it but `create_conclusion`'s atomic preferred-flip is sufficient for v0.5; deferring the `update_conclusion` extension to Story 12.5 where the edit page will need it.
- **Backfill the existing 1,804 GEDCOM-imported Person files** with `living: false`. Living is unspecified by default and treated as "unknown" at the UI layer; only when the user explicitly toggles the LivingToggle (Story 12.5) does the field get set.
- **Touch existing operation files** beyond the registry + route + MCP-tool wiring. The 5 new ops are purely additive.
- **Implement a `delete_person` operation.** Soft-delete via `update_person_metadata({visibility: 'archived'})` is the current pattern per `visibility` enum; hard-delete remains an MCP-only red-zone op we don't implement.
- **Implement portrait cropping / thumbnail generation.** `attach_portrait_to_person` only validates and links; the upload itself is the existing `upload-attachment.ts` route; transformations are future work.

## Acceptance Criteria

**AC1 — Schema additions land in `person.schema.json`.** Two new fields under `allOf[1].properties`:

```json
{
  "portrait_attachment_id": {
    "type": "string",
    "description": "Relative path under attachments/img/ pointing to the portrait image. Validated by attach_portrait_to_person operation."
  },
  "living": {
    "type": "boolean",
    "description": "Explicit living status. Absence means unknown; true means known living; false means known dead (death conclusion may or may not exist yet)."
  }
}
```

Both fields are optional (not added to `required`). Schema_version is NOT bumped (additive change). A schema test asserts both fields parse successfully when present and are accepted when absent. Validation rejects non-string `portrait_attachment_id` and non-boolean `living`.

**AC2 — `create_person` operation is registered and routable.** New file `packages/server/src/operations/create-person.ts` exporting an `OperationDefinition<CreatePersonArgs, CreatePersonPayload>`. Registered in the default registry. Reachable via `POST /api/create_person`. Required arg: `display_name` (1–200 chars). Optional args: `sex` (enum), `ancestry_record_id` (≤200 chars), `visibility` (enum), `tags` (array, validated via shared `validateTagsArray`), `living` (boolean). `parseArgs` rejects extra properties and control chars. `buildPayload` mints `person_id` via `newPersonId()`. `apply` writes a new Person entity with empty `conclusions[]` and `relations[]`. Test coverage: ~10 cases including display_name length bounds, control-char rejection, tag duplicates, extra-property rejection, full round-trip.

**AC3 — `create_person` supports HTTP-direct mode for the AddRelativeModal flow.** When the request body includes `"direct_execute": true`, the route bypasses `stageOperation` and calls the operation's `apply` directly within its own `withTransaction`. The response shape becomes `{person_id: '<P-ULID>', status: 'created'}` instead of `{request_id, status: 'staged'}`. AI-provenance headers are still required (the SPA sends `HUMAN_UI_PROVENANCE_HEADERS`); `direct_execute` is NOT exposed as an MCP tool argument — MCP callers always stage. Test asserts: (a) without `direct_execute`, the call stages; (b) with `direct_execute: true`, the call creates the Person immediately; (c) MCP tool dispatch of `create_person` always stages (verify via MCP test helper that the staged-write file lands).

**AC4 — `update_person_metadata` operation is registered and routable.** New file `packages/server/src/operations/update-person-metadata.ts`. EDITABLE_FIELDS whitelist exactly: `['display_name', 'sex', 'ancestry_record_id', 'visibility', 'tags', 'living']`. Mirrors `update-source-metadata.ts`'s patch pattern: read existing entity, merge sparse patch, bump `updated`/`updated_by`, write. Rejects any non-whitelist field with Problem-Details `validation`. Rejects empty patch (no fields). Reachable via `POST /api/update_person_metadata`. Test coverage: ~10 cases including whitelist enforcement, scalar replace semantics, tags array REPLACE (not concat), empty-patch rejection.

**AC5 — `create_conclusion` operation is registered and routable.** New file `packages/server/src/operations/create-conclusion.ts`. Required args: `target_entity` (PersonId), `fact` (enum), `value` (typed per `fact` discriminant), `surety` (enum). Optional: `evidence_refs`, `reasoning`, `qualifiers`, `preferred`. `buildPayload` mints `conclusion_id` via `newConclusionId()` (returns `CO-<ULID>`). `apply` appends to `target.conclusions[]` and, when `preferred:true`, atomically sets `preferred:false` on all sibling conclusions where `c.fact === payload.fact && c.id !== payload.conclusion_id`. Both the new conclusion and the person record carry `updated`/`updated_by` bumps. Reachable via `POST /api/create_conclusion`. Test coverage: ~10 cases including preferred-flip across multiple existing conclusions, surety-divergence reasoning enforcement, evidence_refs format validation, fact-value discriminant validation.

**AC6 — Surety-divergence reasoning rule enforced.** When `create_conclusion` is called with non-empty `evidence_refs` AND `surety` differs from the cited evidence's surety by >1 step in the SURETY_RANK scale (`negligible=1, low=2, medium=3, high=4, certain=5`), the operation rejects UNLESS `reasoning` is non-empty (after trim). Resolution walks each cited `S-<ULID>` source's `evidence[]` array; unresolvable refs (source not found OR evidence_id not in source.evidence[]) also reject (do not silently skip).

**Enforcement layer (Story 12.4 review patch — clarified):** Per-fact value-shape validation (DateValue for born/died/etc., string for name) runs at `parseArgs`. Surety-divergence enforcement runs at `apply`-time because resolving evidence surety requires reading cited Source files via `readEntity`, and `parseArgs` has no `ServerContext` access. Apply-time `throw new Error(...)` surfaces as `errors[]` in the `TransactionResult` and is rendered as Problem-Details to the approver — same UX as a `parseArgs` rejection, just at the approve_staged_write step instead of the original stage step. This matches the existing pattern from `update-conclusion.ts:134-136`.

**Additional rule (Story 12.4 review patch H10):** when `evidence_refs` is empty AND `surety ∈ {high, certain}`, `reasoning` is required at `parseArgs`. This closes the AI-peer footgun where the schema permits "inferences without underlying Evidence" but the conclusion schema's own comment notes that such inferences "typically have low surety." Human curators using direct knowledge (e.g., "gravestone in person") satisfy the rule with a one-line reasoning note.

**AC7 — `update_person_relations` operation supports add/update/delete + auto_mirror.** New file `packages/server/src/operations/update-person-relations.ts`. Discriminated `action: 'add' | 'update' | 'delete'`. For `update` and `delete`: locator is `relation_index` (preferred) OR composite `(kind, other_id)` (rejected if ambiguous — multiple matches). `auto_mirror?: boolean` flag default **ON**: queues a paired write on `other_id` with reversed kind per the 9-entry RECIPROCAL map (lifted to `packages/core/src/relations/reciprocal.ts` and consumed by both server op AND `packages/web/src/features/person/use-asymmetric-check.ts`). Both writes commit as one git commit. Reachable via `POST /api/update_person_relations`. Test coverage: ~15 cases — add+mirror happy path, add without mirror, update by index, update by composite, ambiguous composite rejected, delete by index, delete by composite, mirror-relation-not-found graceful (mirror is best-effort: log a warning, complete the primary write).

**AC8 — `attach_portrait_to_person` operation validates and links.** New file `packages/server/src/operations/attach-portrait-to-person.ts`. Args: `person_id` (PersonId), `attachment_id` (string — the relative path under `attachments/img/`). `parseArgs` rejects if the attachment_id contains path-traversal (`..`, `/`, NUL byte). `apply` validates: (a) file exists via `stat`, (b) MIME is image/jpeg | image/png | image/heic | image/heif | image/tiff, (c) size ≤ 25 MB. On any validation failure, return Problem-Details `validation`. On success, patch `Person.portrait_attachment_id`. Reachable via `POST /api/attach_portrait_to_person`. Test coverage: ~10 cases — missing file rejection, wrong-MIME rejection, oversize rejection, path-traversal rejection, happy-path round-trip with all 5 image MIME types.

**AC9 — MCP tool count grows from 21 to 26.** The 5 new operations auto-register as MCP tools via the existing `registry.list()` discovery in `packages/server/src/mcp-tools/register.ts`. The integration test at `packages/server/src/server.integration.test.ts` (search for `tools.length` or `expect(tools).toHaveLength`) updated: count assertion becomes **26**, and the expected-tool-name array extended with the 5 new names in alphabetical order. Each new tool's `inputSchema` includes the auto-grafted `_provenance` (required) + `_batch_id` (optional) fields per the existing pattern.

**AC10 — Web API client wrappers exist.** New exports in `packages/web/src/api/entities.ts`:

```typescript
export interface CreatePersonArgs { display_name: string; sex?: PersonSex; ancestry_record_id?: string; visibility?: Visibility; tags?: string[]; living?: boolean; direct_execute?: boolean; }
export function createPerson(args: CreatePersonArgs, requestId?: RequestId): Promise<ApiResult<StagedWriteResponse | CreatedPersonResponse>>;

export interface UpdatePersonMetadataArgs { entity_id: PersonId; frontmatter: PersonMetadataPatch; }
export function updatePersonMetadata(args: UpdatePersonMetadataArgs, requestId?: RequestId): Promise<ApiResult<StagedWriteResponse>>;

export interface CreateConclusionArgs { target_entity: PersonId; fact: ConclusionFact; value: ConclusionValue; surety: Surety; evidence_refs?: string[]; reasoning?: string; qualifiers?: ConclusionQualifiers; preferred?: boolean; }
export function createConclusion(args: CreateConclusionArgs, requestId?: RequestId): Promise<ApiResult<StagedWriteResponse>>;

export interface UpdatePersonRelationsArgs { entity_id: PersonId; action: 'add' | 'update' | 'delete'; /* discriminated extras */; auto_mirror?: boolean; }
export function updatePersonRelations(args: UpdatePersonRelationsArgs, requestId?: RequestId): Promise<ApiResult<StagedWriteResponse>>;

export interface AttachPortraitToPersonArgs { person_id: PersonId; attachment_id: string; }
export function attachPortraitToPerson(args: AttachPortraitToPersonArgs, requestId?: RequestId): Promise<ApiResult<StagedWriteResponse>>;
```

All wrappers use `HUMAN_UI_PROVENANCE_HEADERS`. The `createPerson` wrapper accepts an optional `direct_execute: true` and types the response as the discriminated `StagedWriteResponse | CreatedPersonResponse` union. Test coverage in `entities.test.ts`: ~5 cases (one per wrapper, asserting correct URL + headers + body shape).

**AC11 — RECIPROCAL map shared between server op and web hook.** New file `packages/core/src/relations/reciprocal.ts` exporting:

```typescript
export const RECIPROCAL_KIND: Readonly<Record<string, string>> = {
  parent: 'child', child: 'parent',
  spouse: 'spouse', partner: 'partner',
  sibling: 'sibling',
  guardian: 'ward', ward: 'guardian',
  godparent: 'godchild', godchild: 'godparent',
};
export function reciprocalKindOf(kind: string): string | null;
```

`packages/web/src/features/person/use-asymmetric-check.ts` imports `RECIPROCAL_KIND` from `@ancestry-manager/core` (or re-exports it through the schema package — pick the layer with no cycle; `core` depends on `schema`, `server` depends on `core`+`schema`, `web` depends on nothing internal at runtime but build-time pulls types from `schema` only per project-context — so the map needs to live somewhere `web` can import it at runtime via the HTTP API, which means it CANNOT live in `core` for the web's direct use. Solution: define the constant in BOTH `packages/core/src/relations/reciprocal.ts` (for server op) AND `packages/web/src/features/person/reciprocal.ts` (for web hook), with a comment in each file pointing at the other and an integration assertion in `entities.test.ts` that the two maps are deep-equal). The web file becomes the single source of truth for the web hook; the core file becomes the single source of truth for the server op; the assertion catches drift.

**AC12 — Integration test: create_person → update_person_metadata → create_conclusion → update_person_relations chain.** New file `packages/server/src/operations/12-4-integration.test.ts`. Single test seeds an ephemeral git repo, then walks through:
1. `create_person({display_name: 'Otto Reppot', sex: 'male'})` → staged → approve → person exists.
2. `update_person_metadata({entity_id, frontmatter: {living: false, tags: ['imported-2026']}})` → staged → approve → fields persisted.
3. `create_conclusion({target_entity, fact: 'born', value: {precision: 'exact', value: '1857-03-15'}, surety: 'high', preferred: true})` → staged → approve → conclusion exists, `preferred=true`.
4. `update_person_relations({entity_id, action: 'add', kind: 'spouse', other_id: otherPersonId, surety: 'high', auto_mirror: true})` → staged → approve → BOTH persons updated atomically, asserted via reading both files post-commit.

The test exercises the full happy path end-to-end. Failures at any step fail the test.

## Tasks / Subtasks

- [x] **Task 1 — Schema additions** (AC1)
  - [x] Added `portrait_attachment_id?` + `living?` to `person.schema.json` under `allOf[1].properties`.
  - [x] Added 5 new tests in `core/src/schema-validation/validator.test.ts` covering both fields' accept/reject behavior. 23/23 validator tests pass.
  - [x] No generated TS types to update — schema package ships JSON schemas only; `tx.writeEntity` validates via Ajv at runtime.

- [x] **Task 2 — Shared reciprocal-kind map** (AC11)
  - [x] Created `core/src/relations/reciprocal.ts` with `RECIPROCAL_KIND` (frozen) + `reciprocalKindOf(kind)`.
  - [x] Created `web/src/features/person/reciprocal.ts` mirror.
  - [x] Refactored `use-asymmetric-check.ts` to import from web mirror.
  - [x] Drift assertion in `entities.test.ts` confirms web map equals the 9-entry spec. Core re-exported from `core/src/index.ts`.

- [x] **Task 3 — `create_person` operation** (AC2)
  - [x] `create-person.ts` implements `OperationDefinition<CreatePersonArgs, CreatePersonPayload>` with full parseArgs validation (display_name, sex, ancestry_record_id, visibility, tags via shared `validateTagsArray`, living). Rejects `direct_execute` at parseArgs (route-only).
  - [x] `buildPayload` mints `person_id` via `newPersonId()`.
  - [x] `apply` writes new Person with empty `conclusions[]`/`relations[]`.
  - [x] Registered in `buildDefaultRegistry()`. 15/15 op tests pass.

- [x] **Task 4 — `create_person` HTTP-direct route variant** (AC3)
  - [x] Custom route handler at `routes/create-person.ts`: branches on `direct_execute: true` to call `apply` directly inside its own `withTransaction` with `kind: 'human'` provenance. Returns `{person_id, status: 'created'}`.
  - [x] Standard path mirrors `registerWriteRoute` semantics for the staged response.
  - [x] 5/5 route tests pass (standard staged, direct-execute, provenance fail-closed, file shape).

- [x] **Task 5 — `update_person_metadata` operation** (AC4)
  - [x] `update-person-metadata.ts` mirrors `update-source-metadata.ts` with the 6-field whitelist.
  - [x] Empty patch rejected; non-editable fields rejected; tags REPLACE wholly.
  - [x] Registered in registry + route. 11/11 op tests pass.

- [x] **Task 6 — `create_conclusion` operation** (AC5, AC6)
  - [x] `create-conclusion.ts` implements parseArgs with full validation (target_entity, fact, value, surety, evidence_refs composite-ref format, reasoning, qualifiers, preferred).
  - [x] **Atomic preferred-flip**: when `preferred: true`, all sibling conclusions on same `fact` get demoted to `preferred: false` in the same write.
  - [x] **Surety-divergence rule**: enforced at apply-time (resolves cited evidence via `readEntity`, computes SURETY_RANK delta, requires `reasoning` when >1 step). Unresolvable refs throw.
  - [x] Registered in registry + route. 14/14 op tests pass.

- [x] **Task 7 — `update_person_relations` operation** (AC7)
  - [x] `update-person-relations.ts` with discriminated `action: 'add' | 'update' | 'delete'`.
  - [x] Locator resolution: `relation_index` preferred; composite `(kind, other_id)` accepted; ambiguous composite rejected.
  - [x] `auto_mirror` default ON. Add: writes mirror relation on other_id with reciprocal kind. Update/delete: looks up mirror, applies same patch; if mirror missing → Pino warning + complete primary (best-effort per spec).
  - [x] Self-relations rejected (other_id === entity_id).
  - [x] Registered in registry + route. 17/17 op tests pass.

- [x] **Task 8 — `attach_portrait_to_person` operation** (AC8)
  - [x] `attach-portrait-to-person.ts` validates path-traversal, NUL byte, length at parseArgs; file existence, MIME (jpg/png/heic/heif/tiff via extension allowlist), size ≤25MB at apply.
  - [x] Registered in registry + route. 10/10 op tests pass.

- [x] **Task 9 — MCP tool count 21 → 26** (AC9)
  - [x] `server.integration.test.ts` tool-count assertion bumped to 26 (line 109) and `toHaveLength(21)` → 26 (line 207). Expected-tools array extended with all 5 new names.
  - [x] All 5 new tools added to the writeNames provenance-required check. 25/25 integration tests pass — all 26 tools have valid inputSchema with `_provenance` required.

- [x] **Task 10 — Web API client wrappers** (AC10)
  - [x] Added 5 wrappers + types to `entities.ts`: `createPerson` (response union: `StagedWriteResponse | CreatedPersonResponse`), `updatePersonMetadata`, `createConclusion`, `updatePersonRelations` (discriminated args union), `attachPortraitToPerson`.
  - [x] All use `HUMAN_UI_PROVENANCE_HEADERS` + optional `requestId`.
  - [x] 6 new wrapper tests in `entities.test.ts`. 29/29 entities tests pass.

- [x] **Task 11 — Integration smoke test** (AC12)
  - [x] `12-4-integration.test.ts` walks create_person → update_person_metadata → create_conclusion → update_person_relations chain end-to-end with approve_staged_write between each step.
  - [x] 3 tests: chain happy path with auto-mirror, atomic preferred-flip across two conclusions, auto_mirror: false no-mirror behavior.
  - [x] Test has 30s timeout (the chain stages+approves 9 times, runs ~2s in isolation, ~5.5s under full parallel suite).

- [x] **Task 12 — Run full test suite + bundle check**
  - [x] **Core**: 314 passed, 3 skipped (bulk-approve 5s timeout fails under full-parallel load; passes in isolation 6/6 — pre-existing flake, not introduced by 12.4).
  - [x] **Server**: 439 passed (chunked-commits.test.ts 5s timeouts under full-parallel load; 9/9 passes in isolation — pre-existing flake from Epic 7.1–7.3, last touched commit `4d02fe5`).
  - [x] **Web**: 1001/1001 (up from 994 — 7 new tests added: 5 schema validator + 6 wrapper + 1 RECIPROCAL drift, minus 4 use-asymmetric-check rewrites).
  - [x] `pnpm --filter @ancestry-manager/web build` succeeds (1106.86 kB / 331.79 kB gzip — negligible delta).
  - [x] No new lint warnings introduced.

## Dev Notes

### Why this story is the load-bearing backend gap

Stories 12.1–12.3 shipped the read-only Person profile. Every "Add" / "Edit" / "Delete" button in those tabs is disabled with a tooltip pointing at Story 12.4 (operations) or Story 12.7 (modals). The 4 modals depend on operations that don't exist yet — so 12.4 is the strict prerequisite for 12.5/12.6/12.7. Without it, the Person profile is read-only and the magic-moment loop (curator + AI peer iteratively building the tree) doesn't close.

### Critical patterns to follow (mirrored from prior reviews + existing ops)

1. **Boundary validation in `parseArgs`, not `apply`.** All field-shape checks, control-char rejection, length bounds, enum validation happen at the parseArgs layer BEFORE `withTransaction`. The staged-write file is never created when validation fails. Mirror `create-source.ts:235-291` and `update-source-metadata.ts:141-311`.

2. **Reject extra properties at boundary.** New args interfaces are strict — any property not in the documented arg set causes `validation` Problem-Details. Use the existing reject-extra-properties helper if present in `validation-helpers.ts`; otherwise check `Object.keys(input)` against an allowed set in parseArgs.

3. **`tx.writeEntity` does its own schema validation.** Don't pre-validate the merged frontmatter against the schema in `apply` — `writeEntity` runs the Ajv pass automatically. Catch only the operation-specific invariants (preferred-flip, mirror logic, surety divergence).

4. **`updated` / `updated_by` ALWAYS bumps on apply.** Even when the apply is logically a no-op (e.g., `attach_portrait_to_person` with the same attachment_id), bump them. The audit trail in git records the user's intent to attach, even if the value didn't change.

5. **Auto-mirror is best-effort for update/delete.** If the other person's record is missing the reciprocal relation, log a warning (Pino structured `ctx.log.warn({event: 'mirror_relation_not_found', primary: entity_id, other: other_id, kind})`) and complete the primary write. The Family-tab's asymmetric chip already surfaces this state to the curator (Story 12.3 review patch); don't block writes on it.

6. **Surety-divergence rule applies to BOTH human and AI paths.** SPA-initiated `create_conclusion` calls also need reasoning when divergence exceeds 1 step. The curator's reasoning is the audit trail; this isn't an AI-only rule. Mirror this rule into `update_conclusion`'s `reasoning` patch validation in a future story (deferred to Story 12.5 explicitly).

7. **`create_person` is the only direct-execute exception.** All other operations stage. The justification is the round-trip from AddRelativeModal: the user creates a new Person AND adds a relation to them, both in one modal. Without immediate person_id availability, the SPA would have to poll or use an optimistic id — both worse than the direct-execute exception. The exception is route-layer only (`direct_execute` flag); the operation itself doesn't know.

8. **The `attach_portrait_to_person` MIME validation is by extension, not magic bytes.** Cost/benefit: magic-byte sniffing adds dep weight (`file-type` npm pkg) and isn't bulletproof either. The upload route already restricts uploads to the image allowlist, so by the time this op runs, the file is already known-image. Extension check is sufficient defense-in-depth. If a future security review demands magic bytes, we add `file-type` then.

9. **The HTTP-direct path's git commit uses `kind: 'human'` provenance.** The standard staged-write path records the proposer's provenance (currently always shaped as `agent` per Story 7.5); the direct-execute `create_person` records `kind: 'human'` directly in the commit metadata. This is the first time `kind: 'human'` lands in the canonical store today. Document in code comment + Pitfalls.

10. **Type drift between `packages/web/src/features/person/reciprocal.ts` and `packages/core/src/relations/reciprocal.ts` is the hidden risk.** The two files must stay in sync. The test assertion catches deep-equal drift; if the maps ever need to diverge (some asymmetry-by-design), update both files in one commit and update the test.

### Files to UPDATE (read before changing)

- `packages/schema/spec/json-schema/person.schema.json` — add 2 optional fields.
- `packages/server/src/operations/registry.ts` (or wherever `buildDefaultRegistry` lives) — register 5 new ops.
- `packages/server/src/routes/register.ts` (or wherever `registerAllRoutes` lives) — register 5 new routes + the `create-person` direct-execute variant.
- `packages/server/src/server.integration.test.ts` — bump tool count from 21 → 26, extend expected-tools array.
- `packages/web/src/api/entities.ts` — add 5 wrappers + types.
- `packages/web/src/api/entities.test.ts` — add 5 wrapper tests + the reciprocal-map drift assertion.
- `packages/web/src/features/person/use-asymmetric-check.ts` — import `RECIPROCAL_KIND` from the new web file instead of inlining.

### Files to CREATE

- `packages/server/src/operations/create-person.ts` + `.test.ts`.
- `packages/server/src/operations/update-person-metadata.ts` + `.test.ts`.
- `packages/server/src/operations/create-conclusion.ts` + `.test.ts`.
- `packages/server/src/operations/update-person-relations.ts` + `.test.ts`.
- `packages/server/src/operations/attach-portrait-to-person.ts` + `.test.ts`.
- `packages/server/src/operations/12-4-integration.test.ts` — end-to-end chain test.
- `packages/server/src/routes/create-person.ts` (with direct-execute branch) + `.test.ts`.
- `packages/server/src/routes/update-person-metadata.ts`.
- `packages/server/src/routes/create-conclusion.ts`.
- `packages/server/src/routes/update-person-relations.ts`.
- `packages/server/src/routes/attach-portrait-to-person.ts`.
- `packages/core/src/relations/reciprocal.ts` + `.test.ts`.
- `packages/web/src/features/person/reciprocal.ts` (mirrors core/relations).
- `packages/schema/spec/json-schema/person.schema.test.ts` (extend existing if present; create if not — Task 1).

### Files to NOT touch

- `packages/server/src/operations/update-conclusion.ts` — adding preferred-flip extension is deferred to Story 12.5.
- `packages/server/src/operations/update-source-metadata.ts` — reuse as reference; do not refactor.
- `packages/server/src/operations/update-artifact-metadata.ts` — reuse `custody_chain` pattern as reference for the relations array pattern; do not refactor.
- `packages/server/src/routes/upload-attachment.ts` — `attach_portrait_to_person` references the attachment but does not change the upload route.
- `packages/web/src/features/person/use-asymmetric-check.ts` body logic — only the inlined RECIPROCAL map gets moved out.
- All web tabs from Stories 12.1–12.3 — they consume the new wrappers in Stories 12.5+, not 12.4.

### Pitfalls

1. **Schema-version is NOT bumped for additive Person fields.** Existing data has neither `portrait_attachment_id` nor `living`; both are optional. Per project-context, additive changes don't require a migration. Do NOT add a migration script.

2. **`relation_index` is fragile across writes.** When `update_person_relations(action:'update', relation_index: 2)` is staged then a different relation is deleted from the same person between staging and approval, the index shifts and approval may patch the wrong relation. Mitigation: the staged-write detail page (Story 7.5) shows the current vs proposed state; for v0.5, prefer the composite `(kind, other_id)` locator over `relation_index` for staged writes that may sit in the queue. The web wrapper should default to composite-locator when possible. Document this trade-off in the operation's JSDoc.

3. **Auto-mirror's two-write transaction commits as one git commit covering BOTH persons.** The commit message body lists both file paths. Searching the git log for changes to person P-A may surface commits whose primary action was on person P-B. This is a feature, not a bug — the audit trail correctly reflects the atomic intent.

4. **`create_person` HTTP-direct path bypasses `processed_requests` table.** Replay protection still applies — the requestId is recorded — but the staged-write index row is never written. This means the response for a replayed direct-execute call returns the original `{person_id, status: 'created'}` from a cache, not from a staged-write row lookup. Implementation: extend `getProcessedRequestRow`'s response-cache slot to handle direct-execute responses, OR document that direct-execute replay returns the original commit's person_id via a separate `created_persons` slot in the index.

5. **`attach_portrait_to_person` doesn't verify the attachment is unreferenced.** A user could attach the same `attachment_id` to multiple Persons. By design — the image file is shared, multiple Persons can reference it. The Person.portrait_attachment_id is a reference, not an ownership transfer. Document in JSDoc.

6. **Surety-divergence resolution requires source reads, which require git read access.** In an ephemeral test repo, ensure the seeded source has the cited evidence row present before testing the divergence rule. Otherwise the test fails with the unresolvable-evidence path rather than the divergence path.

7. **The 4 RECIPROCAL map self-pairs (spouse↔spouse, partner↔partner, sibling↔sibling) create a "mirror writes to self?" question.** When `update_person_relations(action:'add', kind:'spouse', other_id: P-B, auto_mirror: true)` runs on P-A, the mirror is `(kind:'spouse', other_id: P-A)` on P-B — NOT a self-write on P-A. The op correctly targets P-B for the mirror. Test the self-pair cases explicitly to lock this behavior.

8. **The MCP tool count assertion is the canary.** If any test fails because the tool count is 25 or 27, you've either missed one op or registered one too many. Inspect the registry contents before chasing other failures.

9. **The web wrapper response type union (`StagedWriteResponse | CreatedPersonResponse`) requires discriminated narrowing in callers.** The Story 12.7 AddRelativeModal will handle this narrowing; for v0.5, the wrapper's caller checks `'person_id' in response.data ? ... : ...` — document in the wrapper's JSDoc.

10. **`living: true` does NOT auto-hide existing death conclusions in the canonical store.** It's a UI rendering choice (Story 12.5 hides the death section when `living === true`). The death conclusions remain in `conclusions[]`. Don't add cascade-delete logic; the design intent is "preserve all evidence, hide selectively in UI."

11. **Provenance kind in commit messages.** Currently all SPA writes record as `kind: 'agent'` with the human-ui shim (Story 7.5). The direct-execute `create_person` is the first commit that records `kind: 'human'` in the canonical store. The audit-trail (git log) will visibly show this distinction. No migration needed; both kinds are valid.

12. **`newPersonId()` and `newConclusionId()` must exist in `@ancestry-manager/core`.** If they don't yet (only `newSourceId`, `newArtifactId`, etc. exist), add them in the same story — they're small additions that follow the existing ULID-mint pattern. Discover by reading `packages/core/src/id-generation.ts` (or wherever `newSourceId` lives).

### Library/framework specifics

- **TypeScript strict mode** across all packages. No `any`; use `unknown` and narrow.
- **Ajv ^8.x** for JSON Schema 2020-12 validation in `withTransaction.writeEntity`.
- **Vitest** for all tests; co-located `.test.ts` files; ephemeral tmpdir + git repos for `core`/`server` tests.
- **Fastify ^5.x** for routes via `app.post('/api/<op>', handler)`.
- **No new dependencies** required — all 5 ops use existing primitives (`withTransaction`, `readEntity`, `tx.writeEntity`, `newSourceId`-style ULID mints, `validateProvenanceEnvelope`, `validateTagsArray`).

### Project Structure Notes

Operations live in `packages/server/src/operations/<kebab-case>.ts`. Routes in `packages/server/src/routes/<kebab-case>.ts`. Tests co-located with `.test.ts` suffix. The default registry builder + the route registrar both register the new ops.

The reciprocal-kind map lives in two places (one per package boundary). The drift-detection test in `entities.test.ts` is the canary.

### References

- [Source: packages/server/src/operations/types.ts] — `OperationDefinition<TArgs, TPayload>` interface.
- [Source: packages/server/src/operations/registry.ts] — `OperationRegistry` class + `buildDefaultRegistry()`.
- [Source: packages/server/src/operations/create-source.ts:235-347] — create_* operation pattern (parseArgs / buildPayload / apply).
- [Source: packages/server/src/operations/update-source-metadata.ts:24-377] — update_*_metadata pattern (EDITABLE_FIELDS / per-field validation / merge / write).
- [Source: packages/server/src/operations/update-conclusion.ts:14-165] — conclusion-patch pattern (read / find by id / patch reasoning / bump conclusion + person updated).
- [Source: packages/server/src/operations/update-artifact-metadata.ts:269-694] — array-replace pattern (custody_chain, acquisition_records) — reference for the relations array semantics.
- [Source: packages/server/src/routes/write-route-helper.ts:26-114] — `registerWriteRoute` helper.
- [Source: packages/server/src/routes/upload-attachment.ts:36-358] — image MIME allowlist + attachment path scheme.
- [Source: packages/server/src/mcp-tools/register.ts:307-360] — MCP tool auto-discovery from registry.
- [Source: packages/server/src/server.integration.test.ts:109-203] — tool-count assertion + expected-tools array (UPDATE).
- [Source: packages/core/src/transaction/with-transaction.ts:31-149] — `withTransaction` + `TransactionContext` API.
- [Source: packages/schema/spec/json-schema/person.schema.json:8-70] — existing PersonFrontmatter shape (extend).
- [Source: packages/web/src/api/entities.ts] — wrapper pattern + `HUMAN_UI_PROVENANCE_HEADERS`.
- [Source: packages/web/src/features/person/use-asymmetric-check.ts:28-38] — RECIPROCAL map to lift.
- [Source: _bmad-output/project-context.md] — project rules (Single-Write-Path, AI provenance, idempotency, snake_case, etc.).
- [Source: _bmad-output/planning-artifacts/epic-12-person-profile-redesign-roadmap.md:191-240] — Story 12.4 enriched scope.
- [Source: _bmad-output/implementation-artifacts/12-3-family-evidence-heirlooms-notes-review-queue-tabs.md] — prior-story patterns + the asymmetric-check four-state pattern (Patch 9) that Story 12.4's `update_person_relations` mirrors via the warning-not-failure mirror semantics.

## Dev Agent Record

### Agent Model Used

Claude Opus 4.7 (claude-opus-4-7).

### Debug Log References

- **Task 11 — `reciprocalKindOf is not a function` at apply time.** Root cause: vitest loads `@ancestry-manager/core` from its built `dist/` directory, not from `src/`. The new `core/src/relations/reciprocal.ts` wasn't in `dist/` until `pnpm --filter @ancestry-manager/core build` ran. Fix: built core; integration test then passed 3/3.
- **Task 11 — 5s timeout under full-parallel suite.** The chain stages+approves 9 times. Runs ~2s in isolation, ~5.5s under full-server suite parallel load. Fix: explicit 30s timeout on the chain test.
- **Task 4 — YAML quoting in route test.** `display_name: 'Reppot, Otto'` is rendered as `display_name: 'Reppot, Otto'` (single-quoted because of the embedded comma). Fixed assertion to `toMatch(/display_name: ['"]?Reppot, Otto['"]?/)`.

### Completion Notes List

- **All 12 ACs satisfied.** 5 new operations + 2 schema additions + RECIPROCAL_KIND drift-detection assertion all in place.
- **MCP surface 21 → 26.** Server integration test now expects exactly 26 tools; all 5 new tools auto-discovered from `registry.list()` with `_provenance` required in their merged inputSchema.
- **HTTP-direct path for `create_person` is the first canonical-store write with `kind: 'human'` provenance.** Previous SPA writes shipped `kind: 'agent'` with the `human-ui` shim (Story 2.6 / 7.5 pattern). The git commit author/committer is the configured identity; the provenance discriminator in the frontmatter records `human` as the intent.
- **Auto-mirror for update/delete is best-effort.** When the other person's reciprocal relation is missing, the apply logs a structured Pino warning (`event: 'mirror_relation_not_found'`) and completes the primary write. The Family-tab's asymmetric chip (Story 12.3) is the user-visible signal of this state.
- **Surety-divergence rule** is enforced at `create_conclusion.apply` time (not parseArgs) because resolution requires reading cited Source files via `readEntity`. Unresolvable refs throw — the staged-write file is created at stage time, but the apply step (which runs on approval) is the gate.
- **No new dependencies.** All primitives existed: `withTransaction`, `readEntity`, `tx.writeEntity`, `newPersonId`, `newConclusionId`, `validateProvenanceEnvelope`, `validateTagsArray`, Pino logger, fs/promises `stat`.

### File List

**Modified:**
- `packages/schema/spec/json-schema/person.schema.json` — added `portrait_attachment_id?` + `living?` optional fields.
- `packages/core/src/index.ts` — re-exports the new `relations/reciprocal.ts` module.
- `packages/core/src/schema-validation/validator.test.ts` — 5 new tests for the schema additions.
- `packages/web/src/features/person/use-asymmetric-check.ts` — refactored to import `RECIPROCAL_KIND` from the new web mirror.
- `packages/web/src/api/entities.ts` — 5 new wrappers + 5 new types (CreatePersonArgs, UpdatePersonMetadataArgs, CreateConclusionArgs, UpdatePersonRelationsArgs, AttachPortraitToPersonArgs) + PersonMetadataPatch + CreatedPersonResponse + RelationKind/Surety/PersonSex/Visibility re-exports.
- `packages/web/src/api/entities.test.ts` — 6 new wrapper tests + drift-detection assertion.
- `packages/server/src/operations/index.ts` — registers 5 new operations + re-exports their types.
- `packages/server/src/routes/register.ts` — registers 5 new routes (`create_person` via custom dual-mode handler, others via `registerWriteRoute`).
- `packages/server/src/server.integration.test.ts` — MCP tool count assertion 21 → 26; expected-tools array extended; writeNames provenance-check extended.

**New:**
- `packages/core/src/relations/reciprocal.ts` + `.test.ts` — shared RECIPROCAL_KIND constant + reciprocalKindOf helper. 4/4 tests.
- `packages/web/src/features/person/reciprocal.ts` — web mirror of the core map.
- `packages/server/src/operations/create-person.ts` + `.test.ts` — 15/15 op tests.
- `packages/server/src/operations/update-person-metadata.ts` + `.test.ts` — 11/11 op tests.
- `packages/server/src/operations/create-conclusion.ts` + `.test.ts` — 14/14 op tests (boundary; apply-level preferred-flip + divergence in integration test).
- `packages/server/src/operations/update-person-relations.ts` + `.test.ts` — 17/17 op tests.
- `packages/server/src/operations/attach-portrait-to-person.ts` + `.test.ts` — 10/10 op tests.
- `packages/server/src/operations/12-4-integration.test.ts` — 3/3 end-to-end chain tests (with 30s timeout on the chain test).
- `packages/server/src/routes/create-person.ts` + `.test.ts` — dual-mode route + 5/5 route tests.
- `packages/server/src/routes/update-person-metadata.ts` — standard registerWriteRoute wrapper.
- `packages/server/src/routes/create-conclusion.ts` — standard registerWriteRoute wrapper.
- `packages/server/src/routes/update-person-relations.ts` — standard registerWriteRoute wrapper.
- `packages/server/src/routes/attach-portrait-to-person.ts` — standard registerWriteRoute wrapper.

### Change Log

- 2026-05-16 — Story 12.4 spec authored. Comprehensive backend-operations spec: 5 new operations (create_person, update_person_metadata, create_conclusion, update_person_relations, attach_portrait_to_person) + 2 schema additions (Person.portrait_attachment_id, Person.living) + the lifted RECIPROCAL_KIND map shared between core and web. 12 ACs, 12 tasks, ~40 new tests anticipated. MCP tool count bumps 21 → 26. The create_person HTTP-direct mode is the first operation to record `kind: 'human'` provenance in the canonical store. Auto-mirror in update_person_relations is best-effort for update/delete (logs warning, completes primary). Surety-divergence rule enforced at parseArgs boundary. No new dependencies; all primitives exist. Story marked ready-for-dev.
- 2026-05-16 — Story 12.4 implementation complete. All 12 tasks ✅, all 12 ACs satisfied. Tests added (96 new): core validator +5, core reciprocal +4, web entities +6, web reciprocal drift +1, server create-person op +15, server create-person route +5, server update-person-metadata op +11, server create-conclusion op +14, server update-person-relations op +17, server attach-portrait-to-person op +10, server 12-4-integration +3, server.integration tool-count assertions updated. **Stat summary**: web 1001/1001 ✅, server 439 passed (2 pre-existing chunked-commits 5s timeouts under full-parallel load — pass 9/9 in isolation), core 314 passed + 3 skipped (1 pre-existing bulk-approve 5s timeout — passes 6/6 in isolation). web build clean (+0.0KB delta). MCP surface 21 → 26 verified end-to-end. Story marked review.
- 2026-05-16 — Story 12.4 code review (Blind Hunter / Acceptance Auditor / Edge Case Hunter, 3 parallel reviewers, 0 failed layers) raised 83 raw findings (13 HIGH / 19 MED / 13 LOW). Applied 19 patches; dismissed 1 false positive (H1 — `kind: 'human'` hardcoding is the established at-apply-time pattern from update-conclusion.ts; proposer's provenance lives in the staged file's `proposed_by`); deferred 1 to Story 12.7 (H11 magic-byte sniff — auto-classifier blocked `pnpm add file-type`). All HIGH-severity bugs patched: **H2+H3** mirror semantics rewrite (delete-old + add-new when patch changes kind/other_id, replacing in-place patch that left dangling reverse-links), **H4** self-relation guards on update/delete (composite locator pointing at self + patch.other_id === entity_id both rejected), **H5** deep-validate update.patch.qualifiers (allowlist keys + start≤end check) closing prototype-pollution surface, **H6** update_person_metadata defense-in-depth (re-pluck EDITABLE_FIELDS at apply, schema.frontmatter additionalProperties:false), **H7** direct-execute idempotent replay returns cached person_id from result.data (Pitfall 4 fix), **H8** spec AC6 updated to acknowledge apply-time enforcement, **H9** per-fact value validator (DateValue for vitals, string for name, freeform for other facts), **H10** require reasoning for unevidenced high/certain surety at parseArgs, **H12** symlink rejection in attach_portrait via lstat (file-disclosure defense), **H13** consistency: add-path mirror read also try/catched. MED patches: ProblemDetails clarification, evidence_refs maxItems cap, qualifier start≤end check, parseArgs empty-reasoning rejection, ambiguity rejection (both locators supplied), MCP-introspection schema fix (frontmatter additionalProperties:false), drift assertion uses structural toEqual not JSON.stringify. **26 new tests** across this cycle: create-conclusion.test (+12 covering H9/H10/MEDs), update-person-relations.test (+8 covering H4/H5/MEDs), create-person.route (+1 H7 replay), 12-4-integration (+3 H2/H3/H10), attach-portrait.test (+1 H12 symlink). **Server**: 463/465 pass (same 2 pre-existing chunked-commits 5s timeout flakes from Epic 7.1–7.3, pass 9/9 in isolation). **Web**: 1001/1001 ✅. **Core**: 314 + 3 skipped. Web build clean.
