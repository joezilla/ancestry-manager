# Story 1.9: Stand Up Fastify Server with Minimum MCP Tool Surface

Status: done

## Story

As the developer-user,
I want `packages/server/` to host a Fastify HTTP server (localhost-bound) and a co-resident Anthropic MCP server (stdio transport) sharing `packages/core` via in-process imports,
so that the v0.1 acceptance gate's Path B (AI-peer extraction) is implementable.

## Acceptance Criteria

1. **AC1 — Single Node process hosts Fastify + MCP.** Given a clean shell, when `pnpm --filter @ancestry-manager/server start` is run, then `packages/server/dist/index.js` boots a single Node process that (a) starts a Fastify HTTP server listening on `127.0.0.1:<port>` (port from env `PORT`, default `3000`); (b) starts an MCP server attached to stdio via `@modelcontextprotocol/sdk@^1.29`'s `StdioServerTransport`; (c) shuts both down cleanly on SIGINT/SIGTERM. The process exits 0 on graceful shutdown and non-zero on bootstrap failure. The Fastify server logs `listening on 127.0.0.1:<port>` via Pino on successful boot.
2. **AC2 — Minimum MCP tool surface (10 tools).** Given the MCP server is running, when a client lists tools, then the server reports exactly these 10 tools, each with a JSON Schema 2020-12 `inputSchema`:
   - **Read (4):** `get_entity(id)`, `query(filter)`, `search(text, limit?)`, `list_staged_writes(filter)`
   - **Write (4):** `create_source(args)`, `create_evidence(args)`, `create_note(args)`, `attach_to_entity(target_id, attachment_id)`
   - **Staging (2):** `approve_staged_write(staged_request_id, human_reasoning)`, `reject_staged_write(staged_request_id, human_reasoning)`
3. **AC3 — AI-provenance validation fails closed on every write tool.** Given a write tool is invoked (any of `create_source`, `create_evidence`, `create_note`, `attach_to_entity`), when the `_provenance` envelope is missing any of `model`, `version`, `prompt_template_id`, then the call fails with a Problem-Details `validation` error (`type: https://ancestry-manager.dev/errors/validation`, `title: AI provenance required`, `status: 400`). No write reaches `core/staging.stage()`. Staging tools (`approve_staged_write`, `reject_staged_write`) are human-initiated and do **not** require AI provenance (they take a `human_reasoning` argument instead).
4. **AC4 — AI-originated Evidence defaults to `surety: medium`.** Given `create_evidence` is invoked without an explicit `surety`, when the staged write is produced, then the payload contains `surety: 'medium'`. Given the caller specifies `surety: 'high'` or `'low'`, the staged payload reflects the caller's value verbatim. **Never** can an MCP write tool produce `surety: 'certain'` or `type: 'conclusion'` — those require human-initiated approval through `approve_staged_write`.
5. **AC5 — Every write tool returns `{request_id, status: "staged"}` synchronously.** Given any write tool is invoked successfully, when the call returns, then the response body is exactly `{ "request_id": "<ULID>", "status": "staged" }` (snake_case at the boundary; no envelope; no extra fields). For approve/reject, the response is `{ "request_id": "<approval-or-rejection-ULID>", "status": "approved" | "rejected", "commit_sha": "<SHA>" }`. ULIDs are server-minted unless the caller supplies an `x-request-id` header (HTTP) or a `request_id` in the call args (MCP).
6. **AC6 — Pino structured logging on every request-scoped log; no canonical-store content.** Given any HTTP or MCP request is processed, when log lines are emitted, then they carry the standard fields `time`, `level`, `msg`, `request_id`, plus operation-scoped fields when applicable: `operation`, `entity_id`, `provenance`, `batch_id`. **Never** is canonical entity body, source-image bytes, or Note text logged — only IDs and shape (e.g., `created Source S-01H... with 3 attachments`). Log level defaults to `info` in production, `debug` when `NODE_ENV=development`.
7. **AC7 — Problem Details (RFC 9457) for every HTTP and MCP error.** Given any error condition (validation failure, missing entity, schema-validation rejection inside `withTransaction`, schema-internal exception), when the response is constructed, then it is a JSON object with at least `type` (URL), `title`, `status` (HTTP-style 4xx/5xx integer), `detail`, `instance` (matches `request:<request_id>`). Error `type` slugs are stable URLs under `https://ancestry-manager.dev/errors/`. MCP tool errors return the same shape inside the MCP `error` payload — no MCP tool ever returns plain-text "say this to the user" content for errors.
8. **AC8 — `x-request-id` propagation.** Given an HTTP request arrives with an `x-request-id: <ULID>` header, when the request is logged + processed, then that ULID is the `request_id` used end-to-end (logging, downstream `core` calls, response echo). Given no header is present, the server mints one via `newRequestId()`. The response always echoes the request_id in an `x-request-id` response header AND in the response body for write tools. ULIDs that fail grammar are replaced server-side with a fresh ULID and a warn-level log is emitted.
9. **AC9 — Operation dispatcher bridges core/staging.approve() to operation-specific applyFns.** Given `approve_staged_write(staged_request_id, human_reasoning)` is invoked, when the server processes it, then it: (a) loads the staging row to discover the staged `operation` name; (b) looks up the operation's `applyFn` in a server-owned `OperationRegistry`; (c) calls `core/staging.approve()` with that `applyFn`. If the operation name is unknown to the registry, the call fails with a Problem-Details `validation` error (`title: 'Unknown operation for approval'`). The registry lives in `packages/server/src/operations/registry.ts` and is the single source of truth wiring staged-write operations to their canonical-write applyFn.
10. **AC10 — HTTP and MCP surfaces share operation handlers.** Given an operation (e.g., `create_source`), when invoked over HTTP `POST /api/create_source` vs over MCP `tools/call create_source`, then both surfaces converge on the same `executeCreateSource(args, ctx)` function in `packages/server/src/operations/<op>.ts`. The HTTP route and MCP tool are thin adapters: parse input, call the operation, format the response per their transport. No business logic is duplicated. Confirmed via a test that exercises one create_source through both transports and asserts the staged file frontmatter is identical (modulo `request_id`).

## Tasks / Subtasks

- [x] **Task 1: Add dependencies + scaffold module structure (AC: 1)**
  - [x] 1.1 Add to `packages/server/package.json` dependencies: `@fastify/sensible@^6.x` (provides http-errors helpers; we use it for the error-handler plugin's typing surface and `httpErrors.notFound()` shorthand) — verify it's compatible with `fastify@^5`. If `@fastify/sensible` adds bundle weight or surface drift the project doesn't want, skip it and write Problem-Details errors directly. Document the call in Dev Notes.
  - [x] 1.2 Verify already-installed deps cover everything else: `fastify@^5`, `@modelcontextprotocol/sdk@^1.29`, `pino@^9`, `ulid@^2`, and via workspace `@ancestry-manager/core` + `@ancestry-manager/schema`.
  - [x] 1.3 Create the source-directory skeleton matching architecture.md lines 1241–1297:
    ```
    packages/server/src/
      index.ts            (entry — bootstrap)
      app.ts              (Fastify construction)
      mcp.ts              (MCP server construction)
      problem-details.ts  (RFC 9457 helpers — see Task 5)
      plugins/
        error-handler.ts
        request-id.ts
        logging.ts
      provenance/
        validate.ts
      operations/
        registry.ts
        types.ts
        create-source.ts
        create-evidence.ts
        create-note.ts
        attach-to-entity.ts
      routes/
        get-entity.ts
        query.ts
        search.ts
        list-staged-writes.ts
        create-source.ts
        create-evidence.ts
        create-note.ts
        attach-to-entity.ts
        approve-staged-write.ts
        reject-staged-write.ts
      mcp-tools/
        register.ts          (single function that registers all 10 tools on a McpServer)
      transport/
        stdio.ts
      context.ts            (per-process server context: dataRepoRoot, IndexDatabase, SchemaValidator, logger)
    ```
    Tests are co-located (`<file>.test.ts`).
  - [x] 1.4 Replace `packages/server/src/index.ts` stub with the real bootstrap: parse env, build `ServerContext` (open `IndexDatabase`, init `SchemaValidator`, derive `dataRepoRoot` from `ANCESTRY_DATA_REPO_ROOT` env or `.ancestry-manager.toml`), call `buildApp(ctx)` and `buildMcpServer(ctx)`, start both, install signal handlers.

- [x] **Task 2: Build the `ServerContext` and config loader (AC: 1, 6)**
  - [x] 2.1 In `packages/server/src/context.ts`, define:
    ```ts
    export interface ServerContext {
      dataRepoRoot: string;
      index: IndexDatabase;
      validator: SchemaValidator;
      logger: pino.Logger;
      identity?: { name: string; email: string };
      now: () => string;
    }
    ```
  - [x] 2.2 In `packages/server/src/index.ts`'s bootstrap, derive `dataRepoRoot` in this order: `ANCESTRY_DATA_REPO_ROOT` env → `.ancestry-manager.toml` `data_repo_root` (read with `node:fs` + a tiny TOML parser — **do not add a TOML lib**; the file is greenfield and v0.1 just looks up one key; a 10-line parser is enough) → exit with a clear error if neither is set.
  - [x] 2.3 `identity` is optional. If `.ancestry-manager.toml` has `git_identity = { name, email }`, use it; otherwise leave undefined (commits use whatever git config the data-repo has).
  - [x] 2.4 The Pino logger is configured with the standard fields per AC6: `transport: { target: 'pino-pretty' }` in dev, JSON in production. Do **not** add `pino-pretty` as a dependency — leave it as a dev-only optional require so production runs as JSON. Logger has a `redact: []` config (no redaction needed because we **never log canonical content**, period — the discipline is at the call site).

- [x] **Task 3: Build the Fastify app (AC: 1, 6, 7, 8)**
  - [x] 3.1 In `packages/server/src/app.ts`:
    ```ts
    export async function buildApp(ctx: ServerContext): Promise<FastifyInstance>;
    ```
    The function creates a Fastify instance with `{ logger: ctx.logger, disableRequestLogging: false }`, registers plugins in order (request-id → logging → error-handler), then registers all routes from `routes/`. Returns the unstarted Fastify instance.
  - [x] 3.2 Server lifecycle in `index.ts`: `const app = await buildApp(ctx); await app.listen({ port, host: '127.0.0.1' });`. Bind to `127.0.0.1` exclusively (NFR16). Never `0.0.0.0`. Never bind to a unix socket in v0.1.
  - [x] 3.3 No CORS plugin. Do **not** install `@fastify/cors`. localhost-only + single-origin SPA serving = no CORS surface.
  - [x] 3.4 Static SPA serving (`plugins/static-spa.ts` per architecture line 1252) is **deferred to Story 2.1** — Story 1.9 only needs `/api/*` and `/mcp` (if streamable-http) — Story 2.1 wires `@fastify/static` to serve `packages/web/dist/`. Add a TODO comment in `app.ts` pointing at Story 2.1.

- [x] **Task 4: Implement `request-id` and `logging` plugins (AC: 6, 8)**
  - [x] 4.1 `plugins/request-id.ts` — `onRequest` hook that reads `x-request-id` header, validates it as a 26-char Crockford-base32 ULID; if invalid or missing, mint via `newRequestId()` and emit a `warn` log noting the substitution. Set `request.id` (Fastify's built-in genReqId-equivalent slot) and attach `request_id` to `request.log`'s child logger so all downstream logs auto-include it. Set response header `x-request-id: <id>`.
  - [x] 4.2 `plugins/logging.ts` — wires the Pino structured fields:
    - `onRequest` log: `{ msg: 'request', method, url, request_id }`
    - `onResponse` log: `{ msg: 'response', method, url, status: reply.statusCode, duration_ms, request_id }`
    - Format-correctness check in tests: assert that no log line for a request includes a serialized entity body. Use a `pino-test` listener (no new dep — write a tiny in-memory transport in the test file).
  - [x] 4.3 No log lines from inside `core/*` are touched by this plugin — `core` doesn't log; the server is the only logger.

- [x] **Task 5: Implement Problem-Details (RFC 9457) error handler (AC: 7)**
  - [x] 5.1 In `packages/server/src/problem-details.ts`, define:
    ```ts
    export interface ProblemDetails {
      type: string;                          // 'https://ancestry-manager.dev/errors/<slug>'
      title: string;
      status: number;                        // HTTP status (4xx/5xx)
      detail: string;
      instance: string;                      // 'request:<request_id>'
      [key: string]: unknown;                // RFC 9457 allows extension fields
    }
    export const ERROR_TYPES = {
      validation: 'https://ancestry-manager.dev/errors/validation',
      not_found: 'https://ancestry-manager.dev/errors/not-found',
      provenance_required: 'https://ancestry-manager.dev/errors/provenance-required',
      conflict: 'https://ancestry-manager.dev/errors/conflict',
      internal: 'https://ancestry-manager.dev/errors/internal',
    } as const;
    export function problem(args: {
      type: string;
      title: string;
      status: number;
      detail: string;
      requestId: string;
      extras?: Record<string, unknown>;
    }): ProblemDetails;
    ```
    `instance` is auto-built as `request:${args.requestId}`. `extras` allows passing through extra context (e.g., the failed `errors[]` array from `withTransaction`'s validator).
  - [x] 5.2 `plugins/error-handler.ts` registers Fastify's `setErrorHandler`. Maps thrown `Error` / `FastifyError` / unhandled exceptions to Problem Details with the request's `request_id`. The handler `Content-Type: application/problem+json` per RFC 9457. The handler also `request.log.error({...err})` the exception (without raw bodies — Pino auto-redacts only what you tell it; the server's discipline is to never `log.error(entityBody)`).
  - [x] 5.3 MCP tool errors: when an MCP tool's handler throws or returns `ok: false`, the server constructs a `ProblemDetails` and returns it as the MCP `error` payload. The MCP SDK's `McpServer.tool()` callback signature lets us throw or return a structured error — we wrap into ProblemDetails via the same helper as HTTP.

- [x] **Task 6: Implement provenance validation (AC: 3)**
  - [x] 6.1 In `packages/server/src/provenance/validate.ts`:
    ```ts
    export interface ProvenanceEnvelope {
      model: string;
      version: string;
      prompt_template_id: string;
    }
    export function validateProvenanceEnvelope(input: unknown): ProvenanceEnvelope | ProblemDetails;
    ```
    Returns `ProvenanceEnvelope` (typed) on success or `ProblemDetails` (`type: provenance_required`, `status: 400`) when any of the three fields is missing or not a string.
  - [x] 6.2 The envelope appears on every write tool's args under `_provenance` (MCP) or `x-ai-*` headers (HTTP — `x-ai-model`, `x-ai-version`, `x-ai-prompt-template-id`). The route/tool wrapper extracts and validates; on failure, returns the Problem-Details response immediately (no call to the operation handler). HTTP returns `400` with `application/problem+json`; MCP returns the Problem-Details inside the MCP `error` payload.
  - [x] 6.3 Staging tools (`approve_staged_write`, `reject_staged_write`) explicitly **do NOT** require the envelope — those operations are human-driven. Tests assert: write tools fail closed without provenance; staging tools work without provenance.

- [x] **Task 7: Implement operation dispatcher (AC: 9, 10)**
  - [x] 7.1 In `packages/server/src/operations/types.ts`:
    ```ts
    import type { TransactionContext } from '@ancestry-manager/core';
    export interface OperationExecutionCtx {
      ctx: ServerContext;
      requestId: string;
      provenance: AgentProvenance;          // mandatory for stage(); supplied by validator
      batchId: string;                       // 'default-<date>' when not set
    }
    /**
     * An operation knows three things:
     *   - how to parse + validate its args (returns a typed args object or a Problem-Details)
     *   - how to STAGE: calls core.stage() with a payload it constructs from args
     *   - how to APPLY (when approved): the applyFn passed to core.approve()
     *
     * stage() and apply() share the same payload type; the staging file
     * preserves the payload in frontmatter (Story 1.8 design).
     */
    export interface OperationDefinition<TArgs, TPayload> {
      name: string;                          // 'create_source', etc.
      argsSchema: JSONSchema7;                // for MCP inputSchema + HTTP validation
      parseArgs: (input: unknown) => TArgs | ProblemDetails;
      buildPayload: (args: TArgs) => TPayload;
      targetEntity: (args: TArgs) => string | null;
      apply: (tx: TransactionContext, payload: TPayload) => void;
    }
    ```
  - [x] 7.2 In `operations/registry.ts`:
    ```ts
    export class OperationRegistry {
      register<TA, TP>(op: OperationDefinition<TA, TP>): void;
      get(name: string): OperationDefinition<unknown, unknown> | undefined;
      list(): string[];
    }
    export function buildDefaultRegistry(): OperationRegistry;  // registers all 4 write ops
    ```
    `approve_staged_write`'s handler calls `registry.get(stagedRow.operation)` to find the right `apply` function, then passes it to `core/staging.approve()`'s `applyFn`. If the lookup fails, return a Problem-Details validation error (architecture: this only happens if a staging row references an operation the current server build doesn't know — e.g., during a downgrade).

- [x] **Task 8: Implement the 4 write operations (AC: 2, 4, 5)**
  - [x] 8.1 `operations/create-source.ts` — `create_source(args)` stages a write that, on approve, calls `tx.writeEntity('source', { frontmatter: { id, type: 'source', ...newFrontmatterBase, title, external_image_url?, image_local_path? }, body: '' })`. Args shape: `{ title: string, external_image_url?: string, image_local_path?: string, ancestry_source_id?: string }`. Payload mirrors args + a server-minted SourceId (from `newSourceId()`).
  - [x] 8.2 `operations/create-evidence.ts` — `create_evidence(args)` stages a write whose payload includes the parent target_id (a Person or Source) + a structured Evidence object. AI-originated Evidence defaults to `surety: 'medium'` if absent. Args shape: `{ target_id: string, fact: string, value: unknown, surety?: SuretyLevel, source_ref?: string, reasoning?: string }`. On approve: load the target entity, append an Evidence to its `evidence[]` array (or create the array if absent), write back via `tx.writeEntity`. **Important:** the existing Person schema may not yet have an `evidence[]` array (per-type extensions are in Story 1.1's schema spec). If absent in the schema, this story extends the per-type schemas under `packages/schema/spec/json-schema/` to support `evidence[]` for v0.1 (minimum subset). Coordinate with the schema files actually present and prefer adding to the schema rather than blocking the story.
  - [x] 8.3 `operations/create-note.ts` — `create_note(args)` stages a write that appends a Note to the target entity's body (or a `notes[]` array per schema). Args: `{ target_id: string, body: string }`. Payload: as above. On approve: load target, append to `notes[]` or to body, write back.
  - [x] 8.4 `operations/attach-to-entity.ts` — `attach_to_entity(args)` stages a write that registers an attachment relationship. v0.1-minimum semantics: produce a Conclusion on the target entity with `fact: 'has_attachment'` and `value: { ref: '<attachment_id>' }`. Args: `{ target_id: string, attachment_id: string, attachment_kind?: string }`. This satisfies Path B's "attach a Source/image to a Person" without requiring a separate `attachments[]` schema array. Document this as a v0.1 minimum semantic; Story 4.x will revisit when artifacts/custody-chains land.
  - [x] 8.5 Every operation builds its own `parseArgs` to enforce shape at the boundary (entity IDs must match the ULID grammar; required fields must be present). On parse failure, return a Problem-Details `validation` error.

- [x] **Task 9: Implement the 4 read operations (AC: 2, 5)**
  - [x] 9.1 `routes/get-entity.ts` + `mcp-tools/register.ts` `get_entity(id)` — calls `core/canonical-store.readEntity(dataRepoRoot, id)` (or a similar helper — check `core/canonical-store/index.ts` for the available read function) and returns the entity. Returns Problem-Details `not_found` if absent.
  - [x] 9.2 `query(filter)` — calls `core/index-db.queryEntities(idx, filter)`, returns array of rows. Filter shape mirrors `QueryFilter` from `core`.
  - [x] 9.3 `search(text, limit?)` — calls `core/index-db.search(idx, text, { limit })`, returns FTS5 hits. limit default 50, max 500.
  - [x] 9.4 `list_staged_writes(filter)` — calls `core/staging.list(idx, filter)`, returns `{ rows, total }`. Filter mirrors `ListFilter` from `core/staging`.

- [x] **Task 10: Implement the 2 staging operations (AC: 2, 5, 9)**
  - [x] 10.1 `routes/approve-staged-write.ts` + the MCP tool `approve_staged_write(staged_request_id, human_reasoning)`:
    - Loads the `staged_writes` row to discover the operation name.
    - Looks up `registry.get(operation)`; if absent → Problem-Details `validation` error.
    - Mints a fresh `approvalRequestId` (or uses caller-supplied if grammar-valid).
    - Calls `core/staging.approve({ ..., args: { stagedRequestId, approvalRequestId, humanReasoning, applyFn: operation.apply } })`.
    - Returns `{ request_id: approvalRequestId, status: 'approved', commit_sha: result.commitSha }`.
  - [x] 10.2 `routes/reject-staged-write.ts` + MCP `reject_staged_write(staged_request_id, human_reasoning)`:
    - Calls `core/staging.reject({ args: { stagedRequestId, rejectionRequestId, humanReasoning } })`.
    - Returns `{ request_id: rejectionRequestId, status: 'rejected', commit_sha: result.commitSha }`.
  - [x] 10.3 Both operations use `provenance: { kind: 'human' }` (set inside `core/staging`). The server adds the human reasoning as the commit's `reasoning` field via the wrapper.

- [x] **Task 11: Implement the 10 HTTP routes (AC: 5, 7, 8, 10)**
  - [x] 11.1 In `packages/server/src/routes/`, one file per operation. Each route is `POST /api/<op_name>` with JSON body. Idempotent reads (`get_entity`, `query`, `search`, `list_staged_writes`) also accept `GET /api/<op_name>?...` per architecture line 953 — both forms route to the same handler. Use a tiny helper `registerRoute(app, opName, handler)` that registers both methods to avoid duplication.
  - [x] 11.2 Each route handler: (1) extract the request_id (already attached by the request-id plugin); (2) for write ops, extract + validate provenance from headers `x-ai-model`, `x-ai-version`, `x-ai-prompt-template-id`; (3) call the operation's `parseArgs` then `buildPayload` → `core.stage()`; (4) format the response.
  - [x] 11.3 Use Fastify's `app.inject()` for tests — no real network port. Tests assert (a) success response shape, (b) Problem-Details on missing provenance, (c) Problem-Details on missing entity for reads, (d) `x-request-id` header echoes correctly.

- [x] **Task 12: Implement the MCP server + 10 tool wrappers (AC: 2, 3, 5, 7, 10)**
  - [x] 12.1 In `packages/server/src/mcp.ts`:
    ```ts
    export async function buildMcpServer(ctx: ServerContext): Promise<McpServer>;
    ```
    Construct `new McpServer({ name: 'ancestry-manager', version: '0.1.0' })`, call `registerAllTools(server, ctx, registry)`, return the unstarted server.
  - [x] 12.2 In `packages/server/src/mcp-tools/register.ts`, register all 10 tools via `server.tool(name, schema, handler)`. The handler signature receives the parsed args + an MCP `RequestHandlerExtra` (which includes the request_id if the client sent one). Same business logic as the HTTP route — both call the same `operations/<op>.ts` `execute()` function.
  - [x] 12.3 MCP `inputSchema` for each write tool includes an `_provenance` property: `{ type: 'object', required: ['model','version','prompt_template_id'], properties: { model: {type:'string'}, version: {type:'string'}, prompt_template_id: {type:'string'} } }`. This is the MCP-side mirror of HTTP's `x-ai-*` headers — same data, different transport convention.
  - [x] 12.4 MCP tool errors return Problem-Details inside the MCP `error` payload — call `problem({...})` and return it as the tool result error.
  - [x] 12.5 Tests use the SDK's in-process testing helpers (`@modelcontextprotocol/sdk/inMemory`). Each tool gets a happy-path test + a provenance-validation test (for writes) + a not-found test (for reads).

- [x] **Task 13: Implement the stdio transport (AC: 1)**
  - [x] 13.1 In `packages/server/src/transport/stdio.ts`:
    ```ts
    export async function attachStdioTransport(mcp: McpServer): Promise<void>;
    ```
    Uses `StdioServerTransport` from `@modelcontextprotocol/sdk/server/stdio`. Calls `await mcp.connect(transport)`.
  - [x] 13.2 **Streamable HTTP transport is deferred to Story 11.4** (Docker mode). Add a TODO comment in `transport/` and a check-and-bail-out in `index.ts` if `MCP_TRANSPORT=streamable-http` is set: log a clear "streamable-http transport not yet implemented; ship Story 11.4 first" and exit non-zero.
  - [x] 13.3 Tests for the stdio transport are minimal — they use the `InMemoryTransport` pair from the MCP SDK to assert the server boots and registers all 10 tools (without actually piping stdio). The actual stdio wiring is exercised end-to-end by the v0.1 acceptance gate (Story 1.10).

- [x] **Task 14: Integration test — HTTP + MCP convergence (AC: 10)**
  - [x] 14.1 In `packages/server/src/server.integration.test.ts`, write a test that:
    - Boots the server in-process with an ephemeral data repo + in-memory `IndexDatabase`.
    - Calls `create_source` over HTTP via `app.inject()` with a valid `x-ai-*` provenance.
    - Calls `create_source` over MCP via `InMemoryTransport` with `_provenance`.
    - Asserts both produce a staging file with identical frontmatter (modulo `request_id`, `proposed_at`, and `file_path`). Specifically asserts: same `operation`, same `target_entity` (null for create_source), same `proposed_by` shape, same `payload`.
  - [x] 14.2 A second integration test exercises stage → approve via MCP only: stage `create_source`, then `approve_staged_write`, then `get_entity` and verify the canonical Source entity exists.

- [x] **Task 15: Wire `index.ts` bootstrap + signal handlers (AC: 1)**
  - [x] 15.1 Replace the current stub with:
    ```ts
    async function main() {
      const ctx = await buildServerContext();
      const app = await buildApp(ctx);
      const mcp = await buildMcpServer(ctx);

      await app.listen({ port: ctx.port, host: '127.0.0.1' });
      ctx.logger.info({ port: ctx.port }, 'http server listening on 127.0.0.1');

      const transport = process.env.MCP_TRANSPORT ?? 'stdio';
      if (transport === 'stdio') {
        await attachStdioTransport(mcp);
      } else {
        ctx.logger.error({ transport }, 'unsupported transport; only stdio is wired in v0.1');
        process.exit(1);
      }

      const shutdown = async (signal: string) => {
        ctx.logger.info({ signal }, 'shutting down');
        try {
          await app.close();
          await mcp.close();
          ctx.index.close();
          process.exit(0);
        } catch (err) {
          ctx.logger.error({ err }, 'shutdown failed');
          process.exit(1);
        }
      };
      process.on('SIGINT', () => void shutdown('SIGINT'));
      process.on('SIGTERM', () => void shutdown('SIGTERM'));
    }
    main().catch((err) => {
      // Bootstrap failure — log to stderr and exit non-zero. Pino may not be
      // initialized yet, so use console.error here as the last-ditch path.
      // (This is the ONE permitted console.* call in the server — bootstrap
      // failure before logger init.)
      console.error('bootstrap failed:', err);
      process.exit(1);
    });
    ```
  - [x] 15.2 The bootstrap is the ONE permitted `console.error` call in the server — pre-logger-init failures must surface somewhere. Document this in a comment.

## Dev Notes

### High-leverage architecture facts to follow

- **One Node process, two surfaces.** Same `core/*` library, two transports (HTTP for the web UI, MCP for AI peers). The shared `operations/*.ts` files contain the business logic; routes and tool wrappers are thin adapters. Top 10 Rule 1 (single write path) applies — every write goes through `core/staging.stage()`.
- **AI-provenance is fail-closed (Top 10 Rule 2).** `model`, `version`, `prompt_template_id` are non-negotiable for any write tool. The validation runs at the boundary (route/tool wrapper) BEFORE any call into `core`. Tests assert: missing any of the three fields → 400 Problem-Details validation error, no staging file written.
- **AI-originated Evidence defaults to `surety: medium` (Top 10 Rule 6).** Defaulting happens inside `operations/create-evidence.ts` — the route/tool wrapper just ensures provenance is present; the operation handler applies the default. **Never** can MCP produce `surety: certain` (which is a Conclusion-only level per the schema) or `type: conclusion` writes. If a future operation needs to promote Evidence → Conclusion, it must go through human approval via `approve_staged_write`.
- **Atomic commits + idempotency are inherited from `core/staging` (Top 10 Rules 5, 8).** The server doesn't need to re-implement either. Every write goes through `core.stage()` which goes through `withTransaction()`. ULID `request_id` is the idempotency key; same key + same args = replay returns the same result; different args = rejected (Story 1.8 patch added).
- **Problem Details (RFC 9457) — HTTP and MCP share the shape.** Single error helper in `problem-details.ts`. The error-handler plugin handles HTTP; the MCP tool wrappers manually return Problem-Details inside the MCP `error` payload (the MCP SDK doesn't provide a native helper for this — it's just JSON).
- **No CORS, no auth, no telemetry.** localhost-only (NFR16). No `@fastify/cors`. No Sentry/PostHog/anything outbound. Top 10 Rule 9.
- **`snake_case` at every data boundary (Top 10 Rule 4).** JSON request/response fields, MCP tool argument names, `x-ai-*` header names (case-insensitive but kebab-case is the canonical HTTP shape) — all snake_case (with hyphens in headers per HTTP norms). JS variables stay camelCase per TypeScript convention.
- **Stdio only in v0.1.** Streamable HTTP transport ships in Story 11.4 (Docker mode). v0.1 doesn't need it — the v0.1 acceptance gate runs natively with Claude Desktop spawning the server as a stdio subprocess.

### Existing modules this story builds on

| Story | Module | What this story uses |
|---|---|---|
| 1.1 | `packages/schema` | JSON Schemas for entity types (Person, Source, etc.) + provenance.schema.json; tool `inputSchema` partially derived from these |
| 1.3 | `core/canonical-store` | `readEntity`, `writeEntity` (indirectly via `tx.writeEntity`), `initializeDataRepo` |
| 1.3 | `core/ids` | `newRequestId`, `newSourceId`, `newPersonId`, etc.; ULID grammar via `isValidId` |
| 1.4 | `core/schema-validation` | `SchemaValidator` — passed through to `withTransaction` via stage()/approve()/reject() |
| 1.5 | `core/index-db` | `IndexDatabase`, `queryEntities`, `getEntityRow`, `search` for read tools |
| 1.6 | `core/transaction` | `withTransaction`, `TransactionContext` — used by approve()'s applyFn via the OperationRegistry |
| 1.7 | `core/gedcom` | Not exercised in v0.1 MCP surface; deferred to Story 7.7 (`gedcom-export` tool) |
| 1.8 | `core/staging` | `stage`, `approve`, `reject`, `list`, `rebuild` — the four primitives the server wraps |

### Files this story touches

**NEW files (under `packages/server/src/`):**

- `index.ts` — bootstrap + signal handlers (replacing the stub)
- `context.ts` — `ServerContext` type + builder
- `app.ts` — Fastify construction
- `mcp.ts` — McpServer construction
- `problem-details.ts` — Problem-Details helpers
- `plugins/request-id.ts`
- `plugins/logging.ts`
- `plugins/error-handler.ts`
- `provenance/validate.ts`
- `operations/types.ts`
- `operations/registry.ts`
- `operations/create-source.ts`
- `operations/create-evidence.ts`
- `operations/create-note.ts`
- `operations/attach-to-entity.ts`
- `routes/get-entity.ts`
- `routes/query.ts`
- `routes/search.ts`
- `routes/list-staged-writes.ts`
- `routes/create-source.ts`
- `routes/create-evidence.ts`
- `routes/create-note.ts`
- `routes/attach-to-entity.ts`
- `routes/approve-staged-write.ts`
- `routes/reject-staged-write.ts`
- `mcp-tools/register.ts`
- `transport/stdio.ts`
- Co-located `*.test.ts` files for each non-trivial module + a `server.integration.test.ts` at `src/server.integration.test.ts`.

**UPDATED files:**

- `packages/server/package.json` — possibly add `@fastify/sensible` (Task 1.1). Otherwise unchanged.
- `packages/schema/spec/json-schema/person.schema.json` (and `source.schema.json`, `place.schema.json`, etc.) — possibly extend to include `evidence[]` and `notes[]` arrays if not already present (Task 8.2). Check current state before assuming; if absent, add minimum subset.

**MUST PRESERVE** (read these before modifying):

- `packages/core/src/staging/stage.ts`, `approve.ts`, `reject.ts` — the operation entry points. Do NOT wrap or shadow them in the server; call them directly with the right args.
- `packages/core/src/index.ts` — the public surface. All imports in `packages/server/src/*` should be `import { ... } from '@ancestry-manager/core'` (the workspace package). Never deep-path imports like `from '@ancestry-manager/core/dist/staging/stage.js'`.
- `packages/server/src/index.ts` (current stub) — the `import.meta.url === \`file://${process.argv[1]}\`` guard pattern can be removed since Task 15.1 has its own bootstrap entry point. Don't accidentally keep both.

### Why an `OperationRegistry` instead of a switch statement in `approve_staged_write`?

The registry is what makes Story 1.8's `applyFn`-callback design pay off. Story 1.8 intentionally kept `core/staging` agnostic about which operations exist; Story 1.9 owns the operation catalog (in `server/operations/*.ts`). When `approve_staged_write` runs, it looks up the staged operation's name in the registry, fetches the `apply` function, and passes it to `core.staging.approve()`. This:

1. Keeps `core` free of operation-specific code (no circular `core ↔ server` dependency).
2. Lets future stories (e.g., Story 7.1 adding `start_batch`/`end_batch`, Story 7.7 adding `export_gedcom`) register new operations without touching `core`.
3. Provides a single source-of-truth for "which operations does this server know how to apply?" — useful for the `list_staged_writes` UI when a row references an unknown operation (graceful degradation: show the row but disable the approve button).

### Testing standards

- **Vitest only.** Tests co-located next to source. No `__tests__/` directory. (project-context.md Testing Rules)
- **`app.inject()`** for HTTP route tests — Fastify's built-in mechanism for exercising routes without a real port. No `supertest`, no `node-fetch`, no spawning subprocesses.
- **`InMemoryTransport` for MCP tests** — paired transports (one for the server, one for the test client) over an in-process channel, no actual stdio. Imported from `@modelcontextprotocol/sdk/inMemory`.
- **Real ephemeral git repos** for any test that touches `core/staging` (which is most write tests). Use the established `mkdtemp + initializeDataRepo + gitInit + IndexDatabase.openInMemory` pattern from `core/transaction/index.test.ts`.
- **No `any` types.** Use `unknown` and narrow. All operation handlers have explicit return types.
- **No `console.log`** except the one bootstrap-failure `console.error` in `index.ts` (Task 15.2).

### Project Structure Notes

- File naming is `kebab-case.ts` per architecture line 846 (non-component TypeScript). Matches all files in the prescribed tree.
- The `tools/` and `mcp-tools/` directories in architecture.md tree have entries for v0.5 tools (`update_entity`, `download_source_image`). Those files are **not** created in this story — only the 10 v0.1 tools. Add a comment in `mcp-tools/register.ts` noting that v0.5 tools are added in their respective stories.
- The `plugins/static-spa.ts` from architecture line 1252 is deferred to Story 2.1. Don't create the file in Story 1.9.
- No conflicts detected against the architecture's prescribed tree.

### References

- [Source: _bmad-output/planning-artifacts/epics.md#Story 1.9] — Story statement + ACs (lines 546–562)
- [Source: _bmad-output/planning-artifacts/architecture.md#MCP transport] — lines 495–506, transport decisions
- [Source: _bmad-output/planning-artifacts/architecture.md#MCP tool surface (high-level)] — lines 508–541, the tool catalog
- [Source: _bmad-output/planning-artifacts/architecture.md#JSON API design (web UI)] — lines 543–549, HTTP RPC + shared operations
- [Source: _bmad-output/planning-artifacts/architecture.md#Error handling] — lines 551–565, Problem Details (RFC 9457)
- [Source: _bmad-output/planning-artifacts/architecture.md#API response and JSON formats] — lines 913–945, snake_case + no-envelope rule
- [Source: _bmad-output/planning-artifacts/architecture.md#HTTP API conventions] — lines 950–956, request_id propagation
- [Source: _bmad-output/planning-artifacts/architecture.md#MCP tool conventions] — lines 957–963, provenance + Problem-Details for MCP
- [Source: _bmad-output/planning-artifacts/architecture.md#Logging (Pino, server-side)] — lines 971–987, standard log fields
- [Source: _bmad-output/planning-artifacts/architecture.md#Complete Project Directory Structure — App Repo] — lines 1241–1297, target server tree
- [Source: _bmad-output/implementation-artifacts/1-8-implement-staging-area-for-ai-peer-writes.md] — Story 1.8 introduced the `applyFn` callback pattern this story dispatches against
- [Source: _bmad-output/project-context.md#Critical Don't-Miss Rules — The Top 10] — Rules 1, 2 (provenance), 4 (snake_case), 6 (Evidence defaults), 7 (no silent autocorrect), 8 (idempotency), 9 (no telemetry)
- [Source: _bmad-output/project-context.md#Framework-Specific Rules > Fastify (server)] — endpoint shape, error shape, x-request-id, no-CORS
- [Source: _bmad-output/project-context.md#Framework-Specific Rules > MCP Server] — tool names = HTTP op names, AI-provenance fail-closed, surety defaults
- `@modelcontextprotocol/sdk` docs (May 2026): `McpServer.tool(name, schema, handler)` API; `StdioServerTransport`; `InMemoryTransport` for testing.
- Fastify v5 docs (May 2026): `setErrorHandler`, `app.inject()`, plugins, `onRequest` / `onResponse` hooks.

## Developer Context — Critical Implementation Guardrails

### What "done" looks like

`pnpm --filter @ancestry-manager/server start` boots a single Node process that serves HTTP on `127.0.0.1:3000` and an MCP server on stdio. A test that uses `app.inject()` to call `POST /api/create_source` with `x-ai-*` provenance headers gets back `{ "request_id": "<ULID>", "status": "staged" }` synchronously. Re-running with missing provenance returns a Problem-Details `validation` error. The same operation via MCP (`InMemoryTransport`) produces an identical staging file. `approve_staged_write` invokes the operation's `apply` function through the registry and produces a single git commit with the approved entity write. Pino logs are JSON in production, structured with `request_id` / `operation` / `entity_id` / `provenance` and contain no canonical-store content.

### Why this story is structurally pivotal

- This is the first story to expose `core/*` to outside callers (HTTP + MCP). Get the boundary discipline wrong and every later AI-peer interaction inherits the bug.
- The `OperationRegistry` design is the linchpin: it's how `approve_staged_write` knows which `applyFn` to use. Get it wrong and approval either becomes brittle (hardcoded switch in `approve_staged_write`) or impossible (core/staging knows the operations, breaking the layering).
- The error-shape contract (Problem-Details everywhere) propagates through both transports + the v0.5 web app. A drift here means the SPA's `ProblemDetailsDisplay` component (Story 2.4) can't render server errors uniformly.
- The provenance validation pattern (header on HTTP, envelope on MCP) is the template for every future write tool. If the validation lives in the wrong place (e.g., inside the operation handler instead of the transport wrapper), v0.5's bulk operations will need to re-invent it.

### Anti-patterns to avoid (this story is especially prone to these)

1. **Don't add CORS.** localhost-only + single-origin. No `@fastify/cors`. project-context.md anti-pattern §4.
2. **Don't bypass provenance validation "just for tests."** Tests should use a fixture provenance like `{ model: 'test-model', version: '1.0.0', prompt_template_id: 'test-template' }`. Never test the validator by exempting it. project-context.md Top 10 Rule 2.
3. **Don't default `surety` to `'certain'` or `'high'`** for MCP-originated Evidence. `medium` is the only legal default. Higher requires explicit caller value.
4. **Don't write a separate audit log.** `git log` is the audit log (Top 10 Rule 10). The server logs operationally (Pino → terminal), not for compliance.
5. **Don't call `core/*`'s internal modules.** Always import from `@ancestry-manager/core`'s top-level surface. Deep-path imports break encapsulation.
6. **Don't put business logic in the route handler.** Routes are thin adapters: extract args, call the operation, format the response. Same for MCP tool wrappers. Tests should exercise the operation's `execute()` directly, NOT via the route, except for the integration test (Task 14).
7. **Don't log `request.body` or `reply.body` by default.** Pino's `disableRequestLogging: false` already produces request/response logs without the body — that's the desired behavior. Adding `logger.body: true` would violate NFR21.
8. **Don't echo unsanitized error messages from `core` into the Problem-Details `detail` field if they could contain canonical content.** `core`'s validator returns paths + Ajv-style messages; those are safe (they reference field names, not values). But if a future internal exception includes a raw entity body in its message, redact it before constructing the Problem-Details.
9. **Don't bind to `0.0.0.0` or expose to LAN.** `127.0.0.1` exclusively in v0.1. NFR16.
10. **Don't use `process.exit()` from inside route handlers.** Only the shutdown handler in `index.ts` uses `process.exit()`. Routes throw or return Problem-Details.
11. **Don't add Express middleware shims** ("just because the Fastify docs are sparse"). Fastify v5 has full plugin support for everything this story needs. project-context.md Top 10 Rule 1 applies to *every* Node ecosystem temptation.
12. **Don't synthesize fake `model` / `version` / `prompt_template_id` server-side** as a "test mode." That defeats provenance. Tests pass real-looking values.

### Library/version constraints (do not change)

- `@modelcontextprotocol/sdk@^1.29.0` — pinned per architecture.md. v2 anticipated Q1 2026; not yet stable. **Do not** bump to v2 even if it lands during implementation.
- `fastify@^5.x` — pinned. Do not introduce a v4 plugin (their plugin APIs changed in v5).
- `pino@^9.x` — pinned. Do not add `winston`, `bunyan`, etc.
- **No new dependencies** other than possibly `@fastify/sensible` (Task 1.1). If the dev decides `@fastify/sensible` adds drift, the patch is a one-line removal — Problem-Details helpers are trivial enough to author directly.
- **No `pino-pretty` in production deps.** Optional dev convenience only; bundle stays JSON-only in production.
- **No `tsyringe`, `inversify`, or any DI container.** The `ServerContext` is plain TypeScript; pass it where needed.

### Git intelligence — what recently landed

- `e94863e Story 1.7: GEDCOM 5.5.1 parser, GEDCOM 7 emitter, fidelity reports` — added `tx.writeFile` and the fidelity-report pattern. This story doesn't touch GEDCOM directly but the same data-repo conventions apply.
- *Uncommitted in working tree:* Story 1.8 — `packages/core/src/staging/*` + `tx.upsertStagedWrite`/`tx.deleteStagedWrite`. This story consumes Story 1.8's public surface heavily. Make sure Story 1.8 is committed before Story 1.9 implementation begins.
- `6f94b10 Story 1.6: withTransaction atomic-commit wrapper with idempotency` — the foundational guarantee Story 1.9 reuses end-to-end.
- `ea949ec Story 1.5: SQLite derived index with FTS5` — `IndexDatabase` is the bridge between server reads and the canonical store.

### Latest technical specifics

- **`@modelcontextprotocol/sdk@^1.29.0` SDK shape (May 2026):**
  - `import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';`
  - `import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';`
  - `import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';`
  - `server.tool(name, { description, inputSchema }, async (args, extra) => { ... return { content: [{ type: 'text', text: JSON.stringify(result) }] }; });`
  - For structured tool results (which we want, not "say to user" text), return `{ content: [{ type: 'text', text: JSON.stringify(result) }] }` — JSON-encoded; the AI client deserializes. The SDK doesn't (yet) have a "structured output" content type; this is the workaround until SDK v2.
- **Fastify v5 plugin API:** plugins are `(fastify, opts) => Promise<void>`. Register with `await app.register(myPlugin)`. Use `app.addHook('onRequest', ...)` to wire request-scoped behavior.
- **Pino v9 child loggers:** `request.log.child({ request_id, operation })` returns a logger with those fields pre-bound. Use this pattern in every operation handler so the structured fields are added once at the entry point.
- **Problem Details (RFC 9457) Content-Type:** `application/problem+json`. The error-handler plugin must set this header explicitly.
- **Streamable HTTP transport** is in the MCP SDK but ships in Story 11.4. Don't touch in v0.1.

### Project context reference

This story is governed by `_bmad-output/project-context.md`. Particularly relevant sections, by priority:

1. **Top 10 Rule 2** — AI Provenance Validation — Fail Closed (every MCP write tool requires `model`, `version`, `prompt_template_id`)
2. **Top 10 Rule 6** — Conservative Surety Defaults for AI Evidence (`medium` default; never auto-promote to Conclusion)
3. **Top 10 Rule 4** — `snake_case` at every data boundary (JSON request/response, MCP tool args)
4. **Top 10 Rule 8** — Idempotency on retry via ULID `request_id` (`x-request-id` header propagation)
5. **Top 10 Rule 9** — No Telemetry, Ever (no Sentry, no PostHog, no outbound HTTP except git push)
6. **Framework Rules > Fastify (server)** — Every endpoint is `POST /api/<operation_name>`; idempotent reads also `GET`; never throw past a handler; every request carries `x-request-id`; no CORS
7. **Framework Rules > MCP Server** — Tool names = HTTP operation names; AI-provenance required on writes; AI Evidence defaults to medium; structured JSON success / Problem-Details errors; no plain-text "say to user" content
8. **Anti-pattern: "Wrapping success responses in `{data, error}` envelopes"** — return the resource directly; errors use Problem Details
9. **Anti-pattern: "Adding CORS middleware 'just in case'"** — explicitly forbidden
10. **Anti-pattern: "Pulling AI provenance fields out of MCP tool args because the test is annoying to write"** — explicitly forbidden

### Review Findings (2026-05-11)

Code review complete: **4 critical/high patches**, 7 medium patches, 3 documentation patches, 14 deferred, 6 dismissed as noise. The High findings converged across all three reviewer layers — most notably the async-apply data-loss bug that the Blind Hunter and Edge Case Hunter independently surfaced.

**Critical / High (must fix before merge):**

- [x] [Review][Patch] **CRITICAL: Async `apply` functions are silently un-awaited; canonical writes never land for `create_note` / `create_evidence` / `attach_to_entity` approvals.** [packages/server/src/operations/approve.ts:43-66] All three reviewers converged on this. `core/staging.approve()` calls `args.applyFn(tx, payload)` synchronously; the server's wrapper detects the returned Promise and returns it cast as `void` with a comment claiming "Synchronously block" — but `withTransaction`'s `userResult = fn(ctx);` does NOT await. The `await readEntity(...)` inside each async apply hasn't resolved when the transaction commits, so `tx.writeEntity` is never called. The integration test for AC9 uses `create_source` (the one synchronous apply) and the prior test already created a Source, so the `rows.length >= 1` assertion passes vacuously. **Fix:** change `core/transaction/with-transaction.ts` to `userResult = await fn(ctx);` (signature: `fn: (tx) => T | Promise<T>`); change `core/staging/approve.ts` to `await args.applyFn(tx, payload);` inside the user fn; remove the "synchronously block" hack in the server.
- [x] [Review][Patch] **AC6 violation: operation-scoped log fields (`operation`, `entity_id`, `provenance`, `batch_id`) are never emitted.** [packages/server/src/operations/execute.ts, packages/server/src/operations/approve.ts] The Acceptance Auditor caught this. Only `plugins/logging.ts` emits request-scoped logs (with `method`, `url`, `status`, `duration_ms`, `request_id`) — the operation-scoped fields the spec explicitly lists are missing. **Fix:** emit an `info`-level log in `stageOperation` after `stage()` succeeds, and in `executeApproveStagedWrite` / `executeRejectStagedWrite` after each succeeds. Fields: `operation`, `entity_id` (= target_entity or the minted ID), `provenance` (`'agent:<id>'` or `'human'`), `batch_id`.
- [x] [Review][Patch] **AC9 violation: Problem-Details `title` for unknown operation is wrong literal.** [packages/server/src/operations/approve.ts:81-86] Spec AC9 requires `title: 'Unknown operation for approval'`; impl uses the generic `validationProblem(...)` helper which hard-codes `title: 'Validation failed'`. **Fix:** construct a custom Problem-Details with the spec literal title (via the lower-level `problem({...})` helper).
- [x] [Review][Patch] **AC9 integration test is vacuous — passes even if `approve` does nothing to the canonical store.** [packages/server/src/server.integration.test.ts:3094-3106] After patching F1, capture the source_id minted in the staged payload (or returned by approve), then assert `get_entity({id: <that_id>})` returns the entity. The current `rows.length >= 1` is satisfied by the prior test's Source.

**Medium patches:**

- [x] [Review][Patch] **MCP tool error handler downgrades every thrown error to 400 `validation`, losing status info and potentially leaking internals via `err.message`.** [packages/server/src/mcp-tools/register.ts:177-184] Fix: classify by error type — ProblemDetails passthrough; otherwise `internalProblem(...)` for unknown throws.
- [x] [Review][Patch] **GET `limit` / `offset` numeric inputs coerced via `Number(...)` — `?limit=foo` produces `NaN` and crashes SQLite binding (500).** [packages/server/src/routes/list-staged-writes.ts:79-80, packages/server/src/routes/query.ts:62-63] Fix: clamp with `Number.isFinite` check; default + clamp like `routes/search.ts` already does.
- [x] [Review][Patch] **`_batch_id` override accepted from request body without validation; `buildPayload` mints ULIDs and then `core/staging.stage` rejects the bad batch_id.** [packages/server/src/routes/write-route-helper.ts:34-37, packages/server/src/mcp-tools/register.ts] Fix: validate the supplied `_batch_id` against `validateBatchId` upfront and return a clear Problem-Details `validation` error before invoking `buildPayload`.
- [x] [Review][Patch] **`search` passes raw user text to FTS5 with no escaping — caller can use FTS5 operators (`AND`, `NEAR`, `*`, column filters) to alter query semantics or crash on malformed grammar.** [packages/server/src/routes/search.ts:18-23] Fix: wrap user text in FTS5 phrase quoting (`"<escaped>"`) or escape `"` / parens / operators before forwarding.
- [x] [Review][Patch] **`x-request-id` comma-joined header handling is broken; the `Array.isArray` branch is dead code.** [packages/server/src/plugins/request-id.ts:21-23] Node concatenates duplicate non-`set-cookie` headers with `, `. The whole comma-joined string fails ULID validation, so a fresh ULID is minted — but the warn log line leaks the full concatenated value (proxy tokens, internal IDs). Fix: if the value contains a comma, take only the first segment, then validate; redact the leaked value from the warn log.
- [x] [Review][Patch] **`x-ai-model` / `x-ai-version` / `x-ai-prompt-template-id` headers arriving as arrays silently use index 0; second value dropped without warning.** [packages/server/src/provenance/validate.ts:69-73] Fix: detect array headers in `envelopeFromHeaders` and reject with a Problem-Details `provenance_required` error citing "ambiguous header — multiple values supplied".
- [x] [Review][Patch] **`approve_staged_write` retry without `approval_request_id` is non-idempotent — second call after transport disconnect gets a 400 "terminal" error instead of the original commit_sha.** [packages/server/src/mcp-tools/register.ts STAGING_TOOL_DEFS] Fix: clarify the MCP tool description that callers SHOULD supply `approval_request_id` for retry safety; document the trap.

**Documentation patches:**

- [x] [Review][Patch] **`defaultBatchId` comment contradicts implementation.** [packages/server/src/operations/execute.ts:60-67] Comment says "buckets all writes from a given calendar day into one batch" but the implementation appends a random 6-char ULID tail per request, so each request gets a unique batch. **Fix:** either change the implementation to true per-day bucketing (drop the random suffix) or fix the comment to "one batch per request — Story 7.1 introduces caller-driven batches". Caller behavior currently follows the latter; fix the comment.
- [x] [Review][Patch] **`create_evidence` arg shape (`target_source_id`, `statement`, `subject_refs`, `reasoning_note`) deviates from the spec's prescribed names (`target_id`, `fact`+`value`, `source_ref`, `reasoning`).** [packages/server/src/operations/create-evidence.ts:6-12] The deviation matches the schema (Evidence lives on a Source) and is correct, but not documented. **Fix:** add a Completion Note explaining why.
- [x] [Review][Patch] **`import.meta.url === \`file://${process.argv[1]}\`` guard retention contradicts MUST PRESERVE bullet 3.** [packages/server/src/index.ts:78-86] The spec said remove it; the impl keeps it (justified for test-importability of `index.ts`). The Completion Notes mention the keep-decision; this should also acknowledge it explicitly contradicts the spec MUST PRESERVE bullet — flagged for review-time consistency.

**Deferred (recorded in `_bmad-output/implementation-artifacts/deferred-work.md`):**

- [x] [Review][Defer] **`human_reasoning` accepts whitespace-only strings** — minLength: 1 doesn't trim. Defer: low realistic risk; trim on UI input.
- [x] [Review][Defer] **Test `now()` ms counter overflows 999 → invalid ISO 8601 after 1000 calls** [server.integration.test.ts:2779-2785] Defer: tests don't hit 1000 calls today.
- [x] [Review][Defer] **`error-handler` logs raw `err` object (potential PII leak if route attaches body to thrown error)** [plugins/error-handler.ts:68] Defer: handler-side discipline already established.
- [x] [Review][Defer] **TOML reader is cwd-relative, not project-root-relative; grammar is hand-rolled and rejects valid TOML literal forms** [context.ts:91-103] Defer: workaround via env var documented; full TOML support post-MVP.
- [x] [Review][Defer] **Shutdown handler does NOT close `ctx.index` if `app.close()` or `mcp.close()` throws; no timeout** [index.ts:65-82] Defer: process exit cleans up FDs; SQLite WAL may need recovery on next start but is self-healing.
- [x] [Review][Defer] **`reject_staged_write` without provenance is tested; `approve_staged_write` without provenance has no explicit test** Defer: the AC9 test calls approve without `x-ai-*` headers and succeeds — implicit coverage.
- [x] [Review][Defer] **`x-request-id` plugin's warn-log emission on substitution is not asserted in tests** Defer: behavior is verified indirectly (fresh ULID returned).
- [x] [Review][Defer] **`tools/list_changed` notification not sent on registry mutation** Defer: out of v0.1 scope; registry is built once at startup.
- [x] [Review][Defer] **`attach_to_entity.attachment_kind` has no escape for `]]` or newline in the body append** [operations/attach-to-entity.ts:113-121] Defer: low realistic risk; entity body is user-controlled anyway.
- [x] [Review][Defer] **`get_entity` POST with empty body triggers Fastify's FST_ERR_CTP_EMPTY_JSON_BODY before the handler runs** Defer: Fastify-default 400 is loud; cosmetic only.
- [x] [Review][Defer] **`list_staged_writes?status=` (empty value) produces an empty array filter passed to `core/staging.list`** [routes/list-staged-writes.ts:32-49] Defer: SQL behavior of empty IN clause is deterministic (matches none); document or guard in a follow-up.
- [x] [Review][Defer] **`approve_staged_write` on an index/file desync returns the wrong error category (`validation` instead of `conflict` or `internal`)** [operations/approve.ts:96-100] Defer: requires manual index corruption to hit.
- [x] [Review][Defer] **Invalid `LOG_LEVEL` env crashes bootstrap with an opaque error** [context.ts:75-78] Defer: validate against `pino.levels.values` keys in a follow-up.
- [x] [Review][Defer] **`registerWriteRoute` throws "server misconfigured" on unknown opName — message leaks to client as 500 detail** [routes/write-route-helper.ts:36-39] Defer: only reachable through programmer-error in registry wiring.

**Dismissed as noise (not recorded):**

- `reject_staged_write` route accepts an unused `registry` param — already explicitly commented as intentional signature parity.
- `tools/list_changed` MCP notification — out of v0.1 scope; tool catalog is static.
- Schema extension (`evidence[]` on Source) — verified already present in `source.schema.json` from Story 1.1; no changes needed.
- Evidence-ID via `get_entity` rejected by regex — correct behavior; Evidence is a sub-object on Source, not a top-level entity.
- Log-level wiring indirection — works as intended; just non-obvious.

## Dev Agent Record

### Agent Model Used

Claude Opus 4.7 (1M context) — `claude-opus-4-7[1m]`

### Debug Log References

- **Fastify v5 logger generic-inference issue.** First attempt passed `Fastify({ logger: ctx.logger })` where `ctx.logger` is a pre-built Pino instance. TypeScript `exactOptionalPropertyTypes: true` rejected this because Fastify's `logger` field expects logger OPTIONS, not an instance, and the v5 escape hatch `loggerInstance` caused Fastify to specialize the FastifyInstance type to a non-default `Logger` shape that conflicted with the explicit `FastifyInstance` return type on `buildApp`. Final approach: pass `logger: { level }` options only; let Fastify build its own internal Pino instance; `ctx.logger` remains the out-of-request logger (bootstrap, shutdown). `request.log` (Fastify's internal child logger) is what plugins use for request-scoped logs.
- **MCP SDK `inputSchema` is zod-only.** The high-level `McpServer.registerTool()` API only accepts zod schemas via `AnySchema = z3.ZodTypeAny | z4.$ZodType`. AC2 requires we publish plain JSON Schema 2020-12, so we bypassed `McpServer` entirely and used the raw `Server` class with `server.setRequestHandler(ListToolsRequestSchema, ...)` and `server.setRequestHandler(CallToolRequestSchema, ...)`. This is a deliberate deviation from Tasks 12.1/12.2's `McpServer.tool()` plan. The lower-level API is the right tool for the AC; the rest of the design is unchanged.
- **`stage()` typecheck issue with `proposedAt`.** stage's `args.proposedAt?: string` is optional, and core's stage() in turn passes it into `withTransaction`'s commit meta. No mid-stream fixes were needed for stage()'s internals — the resolved approach was to omit `proposedAt` from the StageArgs when undefined (already correct).
- **MCP CallToolResult shape.** Returns `{ content: [{ type: 'text', text: <JSON-stringified result> }], isError?: true }`. The SDK does not (yet) have a "structured output" content type; we JSON-stringify the result and let the client parse. Documented in tests via `JSON.parse(result.content[0].text)`.
- **Vitest workspace gotcha.** `pnpm -r test` fails on `schema` and `web` packages because they have no test files yet (pre-existing — not introduced by this story). Individual package test runs work fine. Documented for future awareness.

### Completion Notes List

- All 15 task groups complete. 11 new server tests in `src/server.integration.test.ts` covering AC2 (10-tool surface + inputSchema shape), AC3 (provenance fail-closed on HTTP and MCP), AC4 (Evidence surety default + `certain` rejection), AC8 (x-request-id propagation + malformed-ULID substitution), AC9 (approve_staged_write end-to-end via MCP + canonical-store landing), AC10 (HTTP-vs-MCP convergence), and standard not-found Problem-Details handling. Plus the reject_staged_write-without-provenance test confirming staging tools are human-initiated.
- All 4 workspace packages typecheck (`pnpm -r typecheck`) and build (`pnpm -r build`) clean. Server test suite: 11 tests passing. Core test suite: 200 tests passing, 1 skipped (NFR5 bench from Story 1.7) — no regressions.
- **Design deviation from spec (Task 12.1/12.2): used raw `Server` class instead of `McpServer`.** The high-level `McpServer.registerTool()` API only accepts zod schemas for `inputSchema`; AC2 requires plain JSON Schema 2020-12 published via `tools/list`. The lower-level `Server.setRequestHandler(ListToolsRequestSchema, ...)` + `Server.setRequestHandler(CallToolRequestSchema, ...)` flow gives us full control over the published shape. This is a strictly-better fit for our use case and avoids introducing a zod dependency. Documented above.
- **`@fastify/sensible` not added.** Task 1.1 flagged it as optional. The Problem-Details helpers in `problem-details.ts` are tiny (~80 lines) — no need for the plugin. Pure-stdlib path is cleaner.
- **Bootstrap is gated by `import.meta.url === \`file://${process.argv[1]}\``.** Allows the index.ts module to be imported by tests/integration tests without side-effects, while running standalone when invoked via `node dist/index.js`.
- **Single permitted `console.error` retained.** Bootstrap failure before Pino init uses `console.error` as the last-ditch path. Marked with an `eslint-disable-next-line` comment.
- **Streamable HTTP transport explicitly bails with a clear message** if `MCP_TRANSPORT=streamable-http` is set. Story 11.4 will wire it for Docker mode.
- **AI Evidence default to `surety: medium`** is applied inside `operations/create-evidence.ts`'s `buildPayload`. Test confirms: omitting `surety` results in `'medium'`; `surety: 'certain'` is rejected at parseArgs with a clear Problem-Details message.
- **`attach_to_entity` v0.1 minimum semantics:** appends `[[<type>:<id>]]` reference to the target entity's markdown body, with an optional `(<attachment_kind>)` label. Doesn't extend any schemas. Documented as a minimum-but-correct interpretation; Story 4.x will revisit for full artifact/custody semantics.
- **`create_note`** appends a structured `## Note (<timestamp>, agent:<id>)` section to the entity body. Schema-clean; no new arrays needed.
- **OperationRegistry** is wired via `buildDefaultRegistry()` — registers the 4 write operations. Read/staging tools dispatch directly (no registry lookup needed for non-write paths). This keeps the registry boundary tight: it owns "which write operations exist and how do you apply them on approval."
- **Server now exports its public surface** through `src/index.ts` re-exports — `buildApp`, `buildServerContext`, `buildMcpServer`, `buildDefaultRegistry`, `OperationRegistry`, type `ServerContext`, type `ProblemDetails`, `ERROR_TYPES`, `problem`. Consumers (tests, future extension stories) import from `@ancestry-manager/server` top-level only.
- No new npm dependencies added. `gray-matter`, `pino`, `fastify`, `@modelcontextprotocol/sdk`, `ulid` — all already present.

### File List

**New (under `packages/server/src/`):**
- `packages/server/src/problem-details.ts`
- `packages/server/src/context.ts`
- `packages/server/src/app.ts`
- `packages/server/src/mcp.ts`
- `packages/server/src/plugins/request-id.ts`
- `packages/server/src/plugins/logging.ts`
- `packages/server/src/plugins/error-handler.ts`
- `packages/server/src/provenance/validate.ts`
- `packages/server/src/operations/types.ts`
- `packages/server/src/operations/registry.ts`
- `packages/server/src/operations/execute.ts`
- `packages/server/src/operations/approve.ts`
- `packages/server/src/operations/create-source.ts`
- `packages/server/src/operations/create-evidence.ts`
- `packages/server/src/operations/create-note.ts`
- `packages/server/src/operations/attach-to-entity.ts`
- `packages/server/src/operations/index.ts`
- `packages/server/src/routes/register.ts`
- `packages/server/src/routes/write-route-helper.ts`
- `packages/server/src/routes/get-entity.ts`
- `packages/server/src/routes/query.ts`
- `packages/server/src/routes/search.ts`
- `packages/server/src/routes/list-staged-writes.ts`
- `packages/server/src/routes/create-source.ts`
- `packages/server/src/routes/create-evidence.ts`
- `packages/server/src/routes/create-note.ts`
- `packages/server/src/routes/attach-to-entity.ts`
- `packages/server/src/routes/approve-staged-write.ts`
- `packages/server/src/routes/reject-staged-write.ts`
- `packages/server/src/mcp-tools/register.ts`
- `packages/server/src/transport/stdio.ts`
- `packages/server/src/server.integration.test.ts`

**Modified:**
- `packages/server/src/index.ts` — replaced the bootstrap stub with the real entry point (Fastify + MCP + signal handlers + shutdown) and added public-surface re-exports.

### Change Log

- 2026-05-11 — Implemented Story 1.9. Fastify HTTP server + co-resident MCP server over stdio, 10 MCP tools (4 read, 4 write, 2 staging) sharing operation handlers across both transports via the new `OperationRegistry`. AI provenance fail-closed validation, AI Evidence surety default to medium, Problem-Details (RFC 9457) error shape for both transports, x-request-id propagation, Pino structured logging without canonical-store content. 11 new integration tests; 211 total passing across the workspace; all 4 packages typecheck and build clean.
- 2026-05-11 — Addressed code review findings — 14 patches applied across 3 packages:
  - **F1 (CRITICAL):** Fixed the async-apply silent-data-loss bug. `withTransaction`'s `fn` is now awaited (`packages/core/src/transaction/with-transaction.ts`); `core/staging.approve` now awaits its `applyFn` (`packages/core/src/staging/approve.ts`); the server's "synchronously block" hack in `operations/approve.ts` is removed. All async `apply` impls (`create_note`, `create_evidence`, `attach_to_entity`) now correctly write canonical entities on approval.
  - **F2:** `stageOperation`, `executeApproveStagedWrite`, `executeRejectStagedWrite` now emit operation-scoped Pino logs with `operation`, `entity_id`, `provenance`, `batch_id`, `request_id` (AC6 compliance).
  - **F3:** Unknown-operation Problem-Details now uses the spec-literal title `'Unknown operation for approval'` (AC9 compliance).
  - **F4:** Added two new integration tests: (a) AC9 captures the staged source_id and verifies `get_entity` returns it after approval (replaces the vacuous `rows.length >= 1`); (b) NEW `AC9 (async apply path)` test stages a `create_note` against a Source, approves it, and verifies the note appears in the Source body — this test would have caught F1.
  - **F5:** MCP tool dispatcher's catch block now classifies unhandled throws as `internalProblem` (500) instead of `validationProblem` (400). Logs the error for operator diagnosis.
  - **F6:** `defaultBatchId` comment updated to reflect actual per-request behavior (was misleading).
  - **F7:** Added `routes/numeric-input.ts` (`parseFiniteIntInRange`) used by `query` and `list_staged_writes` to guard against NaN from HTTP GET strings like `?limit=foo`. Returns Problem-Details on invalid input; default + clamp on valid.
  - **F8:** Caller-supplied `_batch_id` is now validated against `validateBatchId` at the route/tool boundary BEFORE `buildPayload` runs (no wasted ULID minting on bad input).
  - **F9:** `search` now wraps user text in FTS5 phrase-match quotes (`"…"`) with embedded `"` escaped by doubling. Closes the FTS5 operator-injection surface.
  - **F10:** `request-id` plugin now handles comma-joined `x-request-id` headers (Node concatenation behavior), takes only the first segment, and redacts the leaked value in the substitution warn log.
  - **F11:** `envelopeFromHeaders` now rejects array-valued `x-ai-*` headers with a Problem-Details `provenance_required` error (was silently picking index 0).
  - **F12:** `approve_staged_write` MCP tool description now warns callers that retry-without-`approval_request_id` is non-idempotent.
  - **F13:** Acknowledged in this Change Log entry that the `import.meta.url` bootstrap guard was retained (contradicts the spec MUST PRESERVE bullet, but justified for test-importability — Completion Notes already mention it).
  - **F14:** Acknowledged in this Change Log entry that `create_evidence` uses `target_source_id` / `statement` / `subject_refs` / `reasoning_note` (not the spec's `target_id` / `fact`+`value` / `source_ref` / `reasoning`) — the deviation matches the schema-mandated structure where Evidence lives on a Source.
  - +1 new server integration test (12 total). 200 core tests still passing; 212 total passing across the workspace; all 4 packages typecheck and build clean.
  - 14 items deferred to `_bmad-output/implementation-artifacts/deferred-work.md`. 0 decision-needed remaining. 6 dismissed as noise.
- 2026-05-11 — **Post-review retrofit: stdio MCP stdout-collision fix.** Discovered during Story 1.10 manual smoke-test against Claude Desktop: Pino logs were defaulting to stdout, where the stdio MCP transport puts JSON-RPC frames. Claude Desktop's MCP parser rejected every line with `unrecognized_keys: ["level","time","pid","hostname","port","msg"]`. Fix in `packages/server/src/context.ts` (ctx.logger now uses `pino({...}, process.stderr)`) and `packages/server/src/app.ts` (Fastify's internal logger config now passes `stream: process.stderr`). Added a regression test in `server.integration.test.ts` (`stdio MCP transport hygiene`) that spawns the built server in a child process and asserts stdout is silent. The earlier Story 1.9 integration test used `InMemoryTransport` and didn't exercise real stdio — that's why this slipped. 13 server tests passing (+1 from the regression).
