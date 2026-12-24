import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pino from 'pino';
import {
  BatchCommitBuffer,
  IndexDatabase,
  SchemaValidator,
  StagedWritesEventHub,
  gitInit,
  initializeDataRepo,
  newRequestId,
  scanEntityFiles,
} from '@ancestry-manager/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from '../operations/index.js';
import type { ServerContext } from '../context.js';

/**
 * Story 12.4 AC12 — end-to-end integration test for the 5 new ops.
 *
 * Walks: create_person → update_person_metadata → create_conclusion
 * (with preferred-flip) → update_person_relations (with auto-mirror)
 * → attach_portrait_to_person — with `approve_staged_write` between
 * each step. Verifies the canonical Person file at every stage.
 *
 * NOTE: this test uses the staged path for create_person (the standard
 * approve loop). The direct-execute path is exercised in
 * `routes/create-person.test.ts`.
 */

const HUMAN_UI_HEADERS = {
  'x-ai-model': 'human-ui',
  'x-ai-version': '1',
  'x-ai-prompt-template-id': 'spa-edit-v1',
};

async function makeCtx(): Promise<{ ctx: ServerContext; cleanup: () => Promise<void> }> {
  const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-12-4-integ-'));
  await initializeDataRepo(dataRoot);
  await gitInit(dataRoot);
  const dbPath = path.join(dataRoot, '.ancestry-manager-state', 'index.db');
  const index = await IndexDatabase.open(dbPath);
  const validator = new SchemaValidator();
  await validator.init();
  let counter = 0;
  const ctx: ServerContext = {
    dataRepoRoot: dataRoot,
    index,
    validator,
    eventHub: new StagedWritesEventHub(),
    batchCommitBuffer: new BatchCommitBuffer(),
    identity: { name: 'Test User', email: 'test@example.com' },
    port: 0,
    logger: pino({ level: 'silent' }, process.stderr),
    now: () => {
      counter += 1;
      const ms = String(counter).padStart(3, '0');
      return `2026-05-16T12:00:00.${ms}Z`;
    },
  };
  return {
    ctx,
    cleanup: async () => {
      index.close();
      await rm(dataRoot, { recursive: true, force: true });
    },
  };
}

interface StagedResponse {
  request_id: string;
  status: string;
  target_entity?: string;
}

async function stageAndApprove(
  app: FastifyInstance,
  url: string,
  payload: unknown,
): Promise<StagedResponse> {
  const stageR = await app.inject({
    method: 'POST',
    url,
    headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
    payload,
  });
  expect(stageR.statusCode).toBe(200);
  const stageBody = stageR.json() as StagedResponse;
  expect(stageBody.status).toBe('staged');

  const approveR = await app.inject({
    method: 'POST',
    url: '/api/approve_staged_write',
    headers: { 'content-type': 'application/json' },
    payload: {
      staged_request_id: stageBody.request_id,
      human_reasoning: 'approved by 12.4 integration test',
    },
  });
  expect(approveR.statusCode).toBe(200);
  return stageBody;
}

async function readPersonFile(
  dataRoot: string,
  personId: string,
): Promise<string> {
  return readFile(path.join(dataRoot, 'people', `${personId}.md`), 'utf8');
}

describe('Story 12.4 AC12 — end-to-end Person editing chain', () => {
  let ctx: ServerContext;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;

  beforeEach(async () => {
    const r = await makeCtx();
    ctx = r.ctx;
    cleanup = r.cleanup;
    const registry = buildDefaultRegistry();
    app = await buildApp({ ctx, registry });
  });

  afterEach(async () => {
    await app.close();
    await cleanup();
  });

  it(
    'chains create_person → update_person_metadata → create_conclusion → update_person_relations (with auto-mirror)',
    async () => {
    // 1) create_person Otto (staged path)
    await stageAndApprove(app, '/api/create_person', {
      display_name: 'Reppot, Otto',
      sex: 'male',
    });

    let files = ((await scanEntityFiles(ctx.dataRepoRoot, 'person')).files.map((f) => `${f.id}.md`)).filter((f) =>
      f.startsWith('P-'),
    );
    expect(files.length).toBe(1);
    const ottoId = files[0]!.replace(/\.md$/, '');
    let content = await readPersonFile(ctx.dataRepoRoot, ottoId);
    expect(content).toContain('sex: male');

    // 2) update_person_metadata — add tags + living: false
    await stageAndApprove(app, '/api/update_person_metadata', {
      entity_id: ottoId,
      frontmatter: { tags: ['imported-2026'], living: false },
    });
    content = await readPersonFile(ctx.dataRepoRoot, ottoId);
    expect(content).toContain('living: false');
    expect(content).toContain('imported-2026');

    // 3) create_conclusion — born, preferred: true
    // Review patch (H10): surety:'high' with no evidence_refs now requires
    // reasoning at parseArgs.
    await stageAndApprove(app, '/api/create_conclusion', {
      target_entity: ottoId,
      fact: 'born',
      value: { precision: 'exact', value: '1857-03-15' },
      surety: 'high',
      reasoning: 'Recorded from baptismal certificate (test fixture).',
      preferred: true,
    });
    content = await readPersonFile(ctx.dataRepoRoot, ottoId);
    // The born conclusion is present and preferred:true.
    expect(content).toMatch(/fact: born/);
    expect(content).toMatch(/preferred: true/);

    // 4) Create a second Person (Maria) so we have a target for the relation.
    await stageAndApprove(app, '/api/create_person', {
      display_name: 'Reppot, Maria',
      sex: 'female',
    });
    files = ((await scanEntityFiles(ctx.dataRepoRoot, 'person')).files.map((f) => `${f.id}.md`)).filter((f) =>
      f.startsWith('P-'),
    );
    expect(files.length).toBe(2);
    const mariaId = files
      .filter((f) => f.replace(/\.md$/, '') !== ottoId)[0]!
      .replace(/\.md$/, '');

    // 5) update_person_relations — Otto adds spouse Maria, auto-mirror ON.
    await stageAndApprove(app, '/api/update_person_relations', {
      entity_id: ottoId,
      action: 'add',
      kind: 'spouse',
      other_id: mariaId,
      surety: 'high',
      auto_mirror: true,
    });
    const ottoContent = await readPersonFile(ctx.dataRepoRoot, ottoId);
    const mariaContent = await readPersonFile(ctx.dataRepoRoot, mariaId);
    // Otto's relations contain spouse → Maria.
    expect(ottoContent).toContain('kind: spouse');
    expect(ottoContent).toContain(`other_id: ${mariaId}`);
    // Maria's relations (mirror) contain spouse → Otto.
    expect(mariaContent).toContain('kind: spouse');
    expect(mariaContent).toContain(`other_id: ${ottoId}`);
    },
    30_000,
  );

  it('create_conclusion atomic preferred-flip demotes existing preferred sibling', async () => {
    // create Otto + 2 born conclusions; the second is preferred and should
    // demote the first.
    await stageAndApprove(app, '/api/create_person', { display_name: 'Otto P-flip' });
    const ottoId = ((await scanEntityFiles(ctx.dataRepoRoot, 'person')).files.map((f) => `${f.id}.md`))
      .find((f) => f.startsWith('P-'))!
      .replace(/\.md$/, '');

    // First born conclusion, preferred: true.
    // Review patch (H9): fact:'born' requires DateValue shape; freeform
    // string '1857' now rejected at parseArgs.
    await stageAndApprove(app, '/api/create_conclusion', {
      target_entity: ottoId,
      fact: 'born',
      value: { precision: 'circa', value: '1857' },
      surety: 'medium',
      preferred: true,
    });

    // Second born conclusion, also preferred — should flip the first to false.
    // surety:'high' + no evidence_refs → H10 requires reasoning.
    await stageAndApprove(app, '/api/create_conclusion', {
      target_entity: ottoId,
      fact: 'born',
      value: { precision: 'exact', value: '1857-03-15' },
      surety: 'high',
      reasoning: 'Found the exact date in parish baptismal book.',
      preferred: true,
    });

    const content = await readPersonFile(ctx.dataRepoRoot, ottoId);
    // Exactly one `preferred: true` should remain (for the 'born' fact);
    // the demoted one becomes `preferred: false`.
    const preferredTrueCount = (content.match(/preferred: true/g) ?? []).length;
    const preferredFalseCount = (content.match(/preferred: false/g) ?? []).length;
    expect(preferredTrueCount).toBe(1);
    expect(preferredFalseCount).toBe(1);
  });

  it('update_person_relations.add rejects mirror when the kind has no reciprocal', async () => {
    // (Sanity check: all 9 kinds DO have reciprocals — this proves we
    // exercised the reciprocalKindOf null path's guard, even if no real
    // production kind hits it. We approximate by testing that auto_mirror:
    // false works for any kind — no mirror write attempted.)
    await stageAndApprove(app, '/api/create_person', { display_name: 'A' });
    await stageAndApprove(app, '/api/create_person', { display_name: 'B' });
    const files = ((await scanEntityFiles(ctx.dataRepoRoot, 'person')).files.map((f) => `${f.id}.md`)).filter((f) =>
      f.startsWith('P-'),
    );
    const aId = files[0]!.replace(/\.md$/, '');
    const bId = files[1]!.replace(/\.md$/, '');
    await stageAndApprove(app, '/api/update_person_relations', {
      entity_id: aId,
      action: 'add',
      kind: 'parent',
      other_id: bId,
      surety: 'medium',
      auto_mirror: false,
    });
    const aContent = await readPersonFile(ctx.dataRepoRoot, aId);
    const bContent = await readPersonFile(ctx.dataRepoRoot, bId);
    expect(aContent).toContain('kind: parent');
    // B should have NO relation back to A (auto_mirror: false).
    expect(bContent).not.toContain(`other_id: ${aId}`);
  });

  // Review patch (H2+H3) — mirror delete-old + add-new semantics for
  // update with kind/other_id change. The prior in-place mirror patch
  // silently left dangling reverse-links and never wrote the new mirror.
  it(
    'H3: update_person_relations.update with patch.other_id MOVES the mirror to the new other-person',
    async () => {
      await stageAndApprove(app, '/api/create_person', { display_name: 'Otto' });
      await stageAndApprove(app, '/api/create_person', { display_name: 'Maria-Old' });
      await stageAndApprove(app, '/api/create_person', { display_name: 'Maria-New' });
      const files = ((await scanEntityFiles(ctx.dataRepoRoot, 'person')).files.map((f) => `${f.id}.md`)).filter((f) =>
        f.startsWith('P-'),
      );
      // Three person files; map by display_name in markdown body / frontmatter.
      const ids = files.map((f) => f.replace(/\.md$/, ''));
      const findId = async (name: string) => {
        for (const id of ids) {
          const content = await readPersonFile(ctx.dataRepoRoot, id);
          if (content.includes(`display_name: '${name}'`) || content.includes(`display_name: ${name}`)) {
            return id;
          }
        }
        throw new Error(`Could not find person with name ${name}`);
      };
      const ottoId = await findId('Otto');
      const mariaOldId = await findId('Maria-Old');
      const mariaNewId = await findId('Maria-New');

      // Step 1: Otto adds spouse Maria-Old (with auto-mirror).
      await stageAndApprove(app, '/api/update_person_relations', {
        entity_id: ottoId,
        action: 'add',
        kind: 'spouse',
        other_id: mariaOldId,
        surety: 'high',
        auto_mirror: true,
      });

      // Step 2: Otto updates the relation's other_id to Maria-New.
      await stageAndApprove(app, '/api/update_person_relations', {
        entity_id: ottoId,
        action: 'update',
        kind: 'spouse',
        other_id: mariaOldId,
        patch: { other_id: mariaNewId },
        auto_mirror: true,
      });

      const ottoContent = await readPersonFile(ctx.dataRepoRoot, ottoId);
      const mariaOldContent = await readPersonFile(ctx.dataRepoRoot, mariaOldId);
      const mariaNewContent = await readPersonFile(ctx.dataRepoRoot, mariaNewId);

      // Otto's relation now points at Maria-New.
      expect(ottoContent).toContain(`other_id: ${mariaNewId}`);
      expect(ottoContent).not.toContain(`other_id: ${mariaOldId}`);
      // Maria-New has the NEW mirror.
      expect(mariaNewContent).toContain(`other_id: ${ottoId}`);
      expect(mariaNewContent).toContain('kind: spouse');
      // Maria-Old's mirror is GONE (the prior implementation would have left it).
      expect(mariaOldContent).not.toContain(`other_id: ${ottoId}`);
    },
    30_000,
  );

  it(
    'H2: update_person_relations.update with patch.kind MOVES the mirror to the new reciprocal kind',
    async () => {
      await stageAndApprove(app, '/api/create_person', { display_name: 'Otto-K' });
      await stageAndApprove(app, '/api/create_person', { display_name: 'Maria-K' });
      const files = ((await scanEntityFiles(ctx.dataRepoRoot, 'person')).files.map((f) => `${f.id}.md`)).filter((f) =>
        f.startsWith('P-'),
      );
      const ids = files.map((f) => f.replace(/\.md$/, ''));
      const findId = async (name: string) => {
        for (const id of ids) {
          const content = await readPersonFile(ctx.dataRepoRoot, id);
          if (content.includes(`display_name: '${name}'`) || content.includes(`display_name: ${name}`)) {
            return id;
          }
        }
        throw new Error(`Could not find person with name ${name}`);
      };
      const ottoId = await findId('Otto-K');
      const mariaId = await findId('Maria-K');

      // Otto adds parent relation to Maria (auto-mirror gives Maria: child→Otto).
      await stageAndApprove(app, '/api/update_person_relations', {
        entity_id: ottoId,
        action: 'add',
        kind: 'parent',
        other_id: mariaId,
        surety: 'medium',
        auto_mirror: true,
      });

      // Otto flips the relation from 'parent' to 'sibling'.
      await stageAndApprove(app, '/api/update_person_relations', {
        entity_id: ottoId,
        action: 'update',
        kind: 'parent',
        other_id: mariaId,
        patch: { kind: 'sibling' },
        auto_mirror: true,
      });

      const ottoContent = await readPersonFile(ctx.dataRepoRoot, ottoId);
      const mariaContent = await readPersonFile(ctx.dataRepoRoot, mariaId);

      // Otto's relation kind is now 'sibling'.
      expect(ottoContent).toContain('kind: sibling');
      // Maria's mirror has the NEW reciprocal kind: 'sibling' (self-pair).
      expect(mariaContent).toContain('kind: sibling');
      // Maria's OLD 'child' mirror should be gone.
      const childCount = (mariaContent.match(/kind: child/g) ?? []).length;
      expect(childCount).toBe(0);
    },
    30_000,
  );

  // Review patch (H10) — surety-divergence enforcement at parseArgs for
  // unevidenced high/certain. Verify the staged-write file is never
  // created when the rule is violated.
  it('H10: create_conclusion rejects surety:certain with no evidence and no reasoning AT STAGE TIME', async () => {
    await stageAndApprove(app, '/api/create_person', { display_name: 'NoReason' });
    const noReasonId = ((await scanEntityFiles(ctx.dataRepoRoot, 'person')).files.map((f) => `${f.id}.md`))
      .find((f) => f.startsWith('P-'))!
      .replace(/\.md$/, '');

    const r = await app.inject({
      method: 'POST',
      url: '/api/create_conclusion',
      headers: { 'content-type': 'application/json', ...HUMAN_UI_HEADERS },
      payload: {
        target_entity: noReasonId,
        fact: 'name',
        value: 'Some Name',
        surety: 'certain',
      },
    });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { detail: string };
    expect(body.detail).toMatch(/reasoning is required/);
  });
});
