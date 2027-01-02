/**
 * Integration test for the attachments-as-entities migration (Story 13.2).
 *
 * Uses real ephemeral git repos in tmpdir per `project-context.md` testing
 * rules — NEVER mock git, NEVER use real ancestor data. All fixtures are
 * synthetic.
 */
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';

import { migration } from './2026-05-18-attachments-as-entities.js';
import { writeRepoLayout } from '../canonical-store/layout.js';
import { gitInit, gitLog } from '../git/index.js';
import { git } from '../git/exec.js';
import { parseFrontmatter } from '../canonical-store/parse-frontmatter.js';
import { IndexDatabase } from '../index-db/database.js';
import { rebuildIndex } from '../index-db/rebuild.js';
import { SchemaValidator } from '../schema-validation/validator.js';

const NOW = '2026-05-18T15:00:00.000Z';
const IDENTITY = { name: 'Test User', email: 'test@example.com' };

const PERSON_A_ULID = '01HX5K3J9P0E2VKQ8M2NWNZA0X';
const PERSON_B_ULID = '01HX5K3J9P0E2VKQ8M2NWNZA0Y';
const SOURCE_A_ULID = '01HX5K3J9P0E2VKQ8M2NWNZA1A';
const SOURCE_B_ULID = '01HX5K3J9P0E2VKQ8M2NWNZA1B';
const SOURCE_C_ULID = '01HX5K3J9P0E2VKQ8M2NWNZA1C';
const ARTIFACT_A_ULID = '01HX5K3J9P0E2VKQ8M2NWNZA2A';
const ARTIFACT_B_ULID = '01HX5K3J9P0E2VKQ8M2NWNZA2B';
const ARTIFACT_C_ULID = '01HX5K3J9P0E2VKQ8M2NWNZA2C';
const EVENT_A_ULID = '01HX5K3J9P0E2VKQ8M2NWNZA4A';

function fmYaml(fields: Record<string, unknown>): string {
  // Minimal hand-rolled YAML for fixture frontmatter. Keeps test independent
  // of `gray-matter` quirks (e.g., key order, quoting). We construct a small
  // subset of YAML that gray-matter parses correctly.
  const lines: string[] = ['---'];
  for (const [key, val] of Object.entries(fields)) {
    if (val === null || val === undefined) continue;
    if (typeof val === 'string') {
      lines.push(`${key}: ${JSON.stringify(val)}`);
    } else if (typeof val === 'number' || typeof val === 'boolean') {
      lines.push(`${key}: ${val}`);
    } else if (Array.isArray(val)) {
      if (val.length === 0) {
        lines.push(`${key}: []`);
      } else {
        lines.push(`${key}:`);
        for (const item of val) {
          lines.push(`  - ${JSON.stringify(item)}`);
        }
      }
    } else if (typeof val === 'object') {
      lines.push(`${key}:`);
      for (const [k2, v2] of Object.entries(val as Record<string, unknown>)) {
        lines.push(`  ${k2}: ${typeof v2 === 'string' ? JSON.stringify(v2) : v2}`);
      }
    }
  }
  lines.push('---', '');
  return lines.join('\n');
}

function entityFile(
  type: string,
  id: string,
  extraFields: Record<string, unknown>,
  body = '',
): string {
  return (
    fmYaml({
      id,
      type,
      schema_version: 1,
      created: NOW,
      created_by: { kind: 'human' },
      updated: NOW,
      updated_by: { kind: 'human' },
      visibility: 'private',
      tags: [],
      ...extraFields,
    }) + body + '\n'
  );
}

/** Seed a pre-migration data repo with synthetic fixtures covering every migration path. */
async function seedPreMigrationRepo(dataRoot: string): Promise<void> {
  // Set up the canonical directory structure.
  await mkdir(path.join(dataRoot, 'people'), { recursive: true });
  await mkdir(path.join(dataRoot, 'sources'), { recursive: true });
  await mkdir(path.join(dataRoot, 'artifacts'), { recursive: true });
  await mkdir(path.join(dataRoot, 'events'), { recursive: true });
  await mkdir(path.join(dataRoot, 'attachments', 'img'), { recursive: true });

  // Two synthetic JPG binaries for legacy fields.
  const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]); // tiny synthetic
  await writeFile(path.join(dataRoot, 'attachments', 'img', '01HX-portrait.jpg'), jpgBytes);
  await writeFile(path.join(dataRoot, 'attachments', 'img', '01HX-bible.jpg'), jpgBytes); // SAME bytes → tests dedup
  await writeFile(path.join(dataRoot, 'attachments', 'img', '01HX-parish.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 0, 0, 0, 0, 0, 0, 1])); // DIFFERENT bytes

  // Person A: with `portrait_attachment_id`.
  await writeFile(
    path.join(dataRoot, 'people', `P-${PERSON_A_ULID}.md`),
    entityFile('person', `P-${PERSON_A_ULID}`, {
      display_name: 'Test Person A',
      portrait_attachment_id: '01HX-portrait.jpg',
    }, '# Person A\n\nBio includes [[artifact:A-' + ARTIFACT_A_ULID + ']] and [[artifact:A-' + ARTIFACT_B_ULID + ']].\n'),
  );

  // Person B: no portrait, no citations.
  await writeFile(
    path.join(dataRoot, 'people', `P-${PERSON_B_ULID}.md`),
    entityFile('person', `P-${PERSON_B_ULID}`, {
      display_name: 'Test Person B',
    }),
  );

  // Source A: with `image_local_path`.
  await writeFile(
    path.join(dataRoot, 'sources', `S-${SOURCE_A_ULID}.md`),
    entityFile('source', `S-${SOURCE_A_ULID}`, {
      title: 'Source A',
      image_local_path: 'attachments/img/01HX-parish.jpg',
    }),
  );

  // Source B: with `external_image_url` only (should be skipped).
  await writeFile(
    path.join(dataRoot, 'sources', `S-${SOURCE_B_ULID}.md`),
    entityFile('source', `S-${SOURCE_B_ULID}`, {
      title: 'Source B',
      external_image_url: 'https://example.com/source-b.jpg',
    }),
  );

  // Source C: also references the same parish.jpg → tests dedup with Source A.
  await writeFile(
    path.join(dataRoot, 'sources', `S-${SOURCE_C_ULID}.md`),
    entityFile('source', `S-${SOURCE_C_ULID}`, {
      title: 'Source C',
      image_local_path: 'attachments/img/01HX-parish.jpg',
    }),
  );

  // Artifact A: with `attachment_id` (the bible.jpg).
  await writeFile(
    path.join(dataRoot, 'artifacts', `A-${ARTIFACT_A_ULID}.md`),
    entityFile('artifact', `A-${ARTIFACT_A_ULID}`, {
      display_name: 'Family Bible',
      attachment_id: '01HX-bible.jpg',
    }),
  );

  // Artifact B: no legacy field.
  await writeFile(
    path.join(dataRoot, 'artifacts', `A-${ARTIFACT_B_ULID}.md`),
    entityFile('artifact', `A-${ARTIFACT_B_ULID}`, {
      display_name: 'Iron Cross',
    }),
  );

  // Artifact C: already has `AR-` prefix (simulates partially-migrated state)
  await writeFile(
    path.join(dataRoot, 'artifacts', `AR-${ARTIFACT_C_ULID}.md`),
    entityFile('artifact', `AR-${ARTIFACT_C_ULID}`, {
      display_name: 'Pre-renamed Artifact',
      schema_version: 2, // already migrated
    }),
  );

  // Event A: no legacy fields, but body references Artifact A by citation.
  await writeFile(
    path.join(dataRoot, 'events', `E-${EVENT_A_ULID}.md`),
    entityFile('event', `E-${EVENT_A_ULID}`, {
      display_name: 'Test Event',
      surety: 'high',
    }, '# Event\n\nMentions [[artifact:A-' + ARTIFACT_A_ULID + ']].\n'),
  );

  // Initial git commit so the migration's commit is the next one.
  await git(dataRoot, ['config', 'user.name', IDENTITY.name]);
  await git(dataRoot, ['config', 'user.email', IDENTITY.email]);
  await git(dataRoot, ['add', '-A']);
  await git(dataRoot, ['commit', '-m', 'initial fixture']);
}

describe('migration: 2026-05-18-attachments-as-entities', () => {
  let dataRoot: string;

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-migration-test-'));
    await gitInit(dataRoot);
    await seedPreMigrationRepo(dataRoot);
  });

  afterEach(async () => {
    await rm(dataRoot, { recursive: true, force: true });
  });

  it('completes a full migration in one commit with the expected report', async () => {
    const report = await migration.run({
      dataRepoRoot: dataRoot,
      now: () => NOW,
      identity: IDENTITY,
    });

    expect(report.migration).toBe('2026-05-18-attachments-as-entities');
    expect(report.no_op).toBe(false);
    expect(report.dry_run).toBe(false);
    expect(report.errors).toEqual([]);
    expect(report.commit_sha).toMatch(/^[0-9a-f]{40}$/);

    // 2 of 3 Artifacts renamed (Artifact C was already AR-).
    expect(report.counts.artifacts_renamed).toBe(2);
    // 6 new subdirs (doc, audio, video, text, gedcom, bin).
    expect(report.counts.subdirs_created).toBe(6);
    // 3 citations rewritten (Person A body has 2 distinct artifact refs; Event A body has 1).
    expect(report.counts.citations_rewritten).toBe(3);
    // 3 legacy fields → Attachments (Person A portrait + Source A image + Artifact A attachment + Source C image = 4 refs; but bible.jpg and portrait.jpg are same bytes so dedup happens; parish.jpg used by Source A + C is also dedup).
    expect(report.counts.sources_migrated).toBe(2);
    expect(report.counts.persons_migrated).toBe(1);
    expect(report.counts.artifacts_migrated).toBe(1);
    // bible.jpg + portrait.jpg = same bytes (dedup). Source C's parish.jpg = same as Source A's (dedup).
    // So: 2 new attachments created (one for portrait-or-bible bytes, one for parish.jpg), 2 dedups.
    expect(report.counts.attachments_created).toBe(2);
    expect(report.counts.attachments_deduped).toBe(2);
  });

  it('Story 26.6: refuses a bucketed repo instead of seeing nothing', async () => {
    await writeRepoLayout(dataRoot, 'bucketed-v1');
    await expect(migration.run({ dataRepoRoot: dataRoot, now: () => NOW, identity: IDENTITY })).rejects.toThrow(/bucketed layout/);
    await expect(stat(path.join(dataRoot, 'artifacts', `A-${ARTIFACT_A_ULID}.md`))).resolves.toBeDefined(); // untouched
  });

  it('renames A- to AR- preserving the ULID body', async () => {
    await migration.run({ dataRepoRoot: dataRoot, now: () => NOW, identity: IDENTITY });
    const oldPath = path.join(dataRoot, 'artifacts', `A-${ARTIFACT_A_ULID}.md`);
    const newPath = path.join(dataRoot, 'artifacts', `AR-${ARTIFACT_A_ULID}.md`);
    await expect(stat(oldPath)).rejects.toThrow();
    await expect(stat(newPath)).resolves.toBeDefined();
    const parsed = parseFrontmatter(await readFile(newPath, 'utf8'));
    expect(parsed.frontmatter['id']).toBe(`AR-${ARTIFACT_A_ULID}`);
    expect(parsed.frontmatter['schema_version']).toBe(2);
  });

  it('rewrites [[artifact:A-XXX]] citations to [[artifact:AR-XXX]]', async () => {
    await migration.run({ dataRepoRoot: dataRoot, now: () => NOW, identity: IDENTITY });
    const personBody = await readFile(path.join(dataRoot, 'people', `P-${PERSON_A_ULID}.md`), 'utf8');
    expect(personBody).toContain(`[[artifact:AR-${ARTIFACT_A_ULID}]]`);
    expect(personBody).toContain(`[[artifact:AR-${ARTIFACT_B_ULID}]]`);
    expect(personBody).not.toMatch(/\[\[artifact:A-[0-9A-HJKMNP-TV-Z]/);
    const eventBody = await readFile(path.join(dataRoot, 'events', `E-${EVENT_A_ULID}.md`), 'utf8');
    expect(eventBody).toContain(`[[artifact:AR-${ARTIFACT_A_ULID}]]`);
  });

  // D4 investigation — restored test with full diagnostic. Previously failed
  // in this position with `counts.attachments_created: 0`. Re-instated to
  // capture exactly what fails.
  it('creates Attachment entities for legacy attachment fields with deduplication', async () => {
    const report = await migration.run({ dataRepoRoot: dataRoot, now: () => NOW, identity: IDENTITY });
    expect(report.counts.attachments_created).toBe(2);
    expect(report.counts.attachments_deduped).toBe(2);
  });

  it('appends attachments[] reference entries to parent entities and bumps schema_version', async () => {
    await migration.run({ dataRepoRoot: dataRoot, now: () => NOW, identity: IDENTITY });

    const personFile = parseFrontmatter(await readFile(path.join(dataRoot, 'people', `P-${PERSON_A_ULID}.md`), 'utf8'));
    expect(personFile.frontmatter['schema_version']).toBe(2);
    const personAttachments = personFile.frontmatter['attachments'];
    expect(Array.isArray(personAttachments)).toBe(true);
    expect((personAttachments as Array<Record<string, unknown>>)[0]?.['role']).toBe('portrait');

    const sourceFile = parseFrontmatter(await readFile(path.join(dataRoot, 'sources', `S-${SOURCE_A_ULID}.md`), 'utf8'));
    expect(sourceFile.frontmatter['schema_version']).toBe(2);
    expect(((sourceFile.frontmatter['attachments']) as Array<Record<string, unknown>>)[0]?.['role']).toBe('primary_scan');

    const artifactFile = parseFrontmatter(await readFile(path.join(dataRoot, 'artifacts', `AR-${ARTIFACT_A_ULID}.md`), 'utf8'));
    expect(artifactFile.frontmatter['schema_version']).toBe(2);
    expect(((artifactFile.frontmatter['attachments']) as Array<Record<string, unknown>>)[0]?.['role']).toBe('primary_scan');
  });

  it('preserves legacy fields (does NOT clear them per Story 13.2 spec)', async () => {
    await migration.run({ dataRepoRoot: dataRoot, now: () => NOW, identity: IDENTITY });
    const personFile = parseFrontmatter(await readFile(path.join(dataRoot, 'people', `P-${PERSON_A_ULID}.md`), 'utf8'));
    expect(personFile.frontmatter['portrait_attachment_id']).toBe('01HX-portrait.jpg');
  });

  it('skips Source with external_image_url only (no Attachment entity created)', async () => {
    const report = await migration.run({ dataRepoRoot: dataRoot, now: () => NOW, identity: IDENTITY });
    expect(report.skipped.some((s) => s.entity_path.includes(`S-${SOURCE_B_ULID}`))).toBe(true);
    const sourceBFile = parseFrontmatter(await readFile(path.join(dataRoot, 'sources', `S-${SOURCE_B_ULID}.md`), 'utf8'));
    expect(sourceBFile.frontmatter['attachments']).toBeUndefined();
  });

  it('does NOT touch the already-migrated Artifact C (idempotency at the entity level)', async () => {
    await migration.run({ dataRepoRoot: dataRoot, now: () => NOW, identity: IDENTITY });
    const artifactC = parseFrontmatter(await readFile(path.join(dataRoot, 'artifacts', `AR-${ARTIFACT_C_ULID}.md`), 'utf8'));
    expect(artifactC.frontmatter['id']).toBe(`AR-${ARTIFACT_C_ULID}`);
    expect(artifactC.frontmatter['schema_version']).toBe(2);
  });

  it('creates per-format attachment subdirectories', async () => {
    await migration.run({ dataRepoRoot: dataRoot, now: () => NOW, identity: IDENTITY });
    for (const sub of ['doc', 'audio', 'video', 'text', 'gedcom', 'bin']) {
      await expect(stat(path.join(dataRoot, 'attachments', sub))).resolves.toBeDefined();
    }
    // Existing `img/` subdir is preserved.
    await expect(stat(path.join(dataRoot, 'attachments', 'img'))).resolves.toBeDefined();
  });

  it('writes a fidelity report to reports/migrations/<id>.md', async () => {
    await migration.run({ dataRepoRoot: dataRoot, now: () => NOW, identity: IDENTITY });
    const reportPath = path.join(dataRoot, 'reports', 'migrations', '2026-05-18-attachments-as-entities.md');
    const reportBody = await readFile(reportPath, 'utf8');
    expect(reportBody).toContain('# Migration: 2026-05-18-attachments-as-entities');
    expect(reportBody).toContain('| artifacts_renamed |');
    expect(reportBody).toContain('## Skipped Items');
  });

  it('commits the migration as a single git commit with structured message', async () => {
    const report = await migration.run({ dataRepoRoot: dataRoot, now: () => NOW, identity: IDENTITY });
    const log = await gitLog(dataRoot);
    // Two commits: the seed commit + the migration commit.
    expect(log.length).toBeGreaterThanOrEqual(2);
    expect(log[0].subject).toMatch(/^migrate\(story-13\.2\): attachments as first-class entities/);
    expect(log[0].sha).toBe(report.commit_sha);
  });

  it('Story 35.5 review: a re-run never renames A- artifacts created after the first run, nor their citations', async () => {
    const first = await migration.run({ dataRepoRoot: dataRoot, now: () => NOW, identity: IDENTITY });
    expect(first.commit_sha).toBeDefined();
    const LATER_ULID = '01HX5K3J9P0E2VKQ8M2NWNZA2D';
    const laterPath = path.join(dataRoot, 'artifacts', `A-${LATER_ULID}.md`);
    const laterFile = entityFile('artifact', `A-${LATER_ULID}`, { display_name: 'Reppot sewing box' });
    await writeFile(laterPath, laterFile);
    const citingPath = path.join(dataRoot, 'events', `E-${EVENT_A_ULID}.md`);
    const citing = (await readFile(citingPath, 'utf8')).replace('Mentions', `Mentions [[artifact:A-${LATER_ULID}]] and`);
    await writeFile(citingPath, citing);
    await git(dataRoot, ['add', '-A']);
    await git(dataRoot, ['commit', '-m', 'a later artifact']);

    const second = await migration.run({ dataRepoRoot: dataRoot, now: () => NOW, identity: IDENTITY });
    expect(second.counts.artifacts_renamed).toBe(0);
    expect(second.counts.citations_rewritten).toBe(0);
    expect(await readFile(laterPath, 'utf8')).toBe(laterFile);
    expect(await readFile(citingPath, 'utf8')).toBe(citing);
    await expect(stat(path.join(dataRoot, 'artifacts', `AR-${LATER_ULID}.md`))).rejects.toThrow();
  });

  it('is idempotent — running twice produces a no-op the second time', async () => {
    const first = await migration.run({ dataRepoRoot: dataRoot, now: () => NOW, identity: IDENTITY });
    expect(first.no_op).toBe(false);

    const logAfterFirst = await gitLog(dataRoot);

    const second = await migration.run({ dataRepoRoot: dataRoot, now: () => NOW, identity: IDENTITY });
    expect(second.no_op).toBe(true);
    expect(second.commit_sha).toBeUndefined();

    const logAfterSecond = await gitLog(dataRoot);
    // No new commit on second run.
    expect(logAfterSecond.length).toBe(logAfterFirst.length);
  });

  // Story 13.2 review-patch MED: index-rebuild assertion. Subtask 4.6 was scoped
  // but missed in the original implementation. Without this, the AR- regex bug
  // in frontmatter-base.schema.json (which the code-review applied as a sibling
  // patch) would have been impossible to catch from the migration's test suite.
  it('post-migration files are schema-valid and the SQLite index rebuilds cleanly', async () => {
    await migration.run({ dataRepoRoot: dataRoot, now: () => NOW, identity: IDENTITY });

    // 1. Schema validation: every post-migration entity file must validate
    //    against its JSON Schema (the canary that would catch the AR- regex bug).
    const validator = new SchemaValidator();
    await validator.init();

    const renamedArtifact = parseFrontmatter(
      await readFile(path.join(dataRoot, 'artifacts', `AR-${ARTIFACT_A_ULID}.md`), 'utf8'),
    ).frontmatter;
    const artifactResult = validator.validate('artifact', renamedArtifact);
    expect(artifactResult.ok).toBe(true);
    expect(artifactResult.errors).toBeUndefined();

    const migratedPerson = parseFrontmatter(
      await readFile(path.join(dataRoot, 'people', `P-${PERSON_A_ULID}.md`), 'utf8'),
    ).frontmatter;
    const personResult = validator.validate('person', migratedPerson);
    expect(personResult.ok).toBe(true);

    // 2. SQLite index rebuild: this exercises the index_db's entity discovery,
    //    which must accept all the post-migration prefixes (AR-, AT-, etc).
    const idx = await IndexDatabase.openInMemory();
    try {
      // Should not throw on any entity in the post-migration repo.
      await rebuildIndex(idx, dataRoot);
    } finally {
      idx.close();
    }
  });

  it('dry-run produces a report with the expected counts but no filesystem changes or commit', async () => {
    const report = await migration.run({
      dataRepoRoot: dataRoot,
      now: () => NOW,
      identity: IDENTITY,
      dryRun: true,
    });
    expect(report.dry_run).toBe(true);
    expect(report.commit_sha).toBeUndefined();
    expect(report.counts.artifacts_renamed).toBe(2);
    // Verify the filesystem is unchanged.
    await expect(stat(path.join(dataRoot, 'artifacts', `A-${ARTIFACT_A_ULID}.md`))).resolves.toBeDefined();
    await expect(stat(path.join(dataRoot, 'attachment-records'))).rejects.toThrow();
  });

  it('reports pre/post entity counts and per-kind Attachment breakdown (Story 13.2 review patch)', async () => {
    const report = await migration.run({ dataRepoRoot: dataRoot, now: () => NOW, identity: IDENTITY });
    expect(report.counts.pre_entity_count).toBeGreaterThan(0);
    expect(report.counts.post_entity_count).toBe(report.counts.pre_entity_count);
    // Three legacy fields all reference the same JPG in the fixture; 1 unique Attachment created.
    expect(report.counts.attachments_created_by_kind['img']).toBe(report.counts.attachments_created);
    expect(report.counts.attachments_created_by_kind['doc']).toBe(0);
  });

  it('rewrites citations bumps updated/updated_by on the touched entity (Story 13.2 review D7)', async () => {
    await migration.run({ dataRepoRoot: dataRoot, now: () => NOW, identity: IDENTITY });
    const personA = parseFrontmatter(await readFile(path.join(dataRoot, 'people', `P-${PERSON_A_ULID}.md`), 'utf8'));
    expect(personA.frontmatter['updated']).toBe(NOW);
    const updatedBy = personA.frontmatter['updated_by'] as Record<string, unknown>;
    expect(updatedBy?.['kind']).toBe('human');
  });
});

describe('migration: 2026-05-18-attachments-as-entities — empty repo + rollback', () => {
  it('empty repo: no entities → no commit, no_op=true (Story 13.2 review patch)', async () => {
    const dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-migration-empty-'));
    try {
      await gitInit(dataRoot);
      // Seed only a baseline commit so HEAD exists; no entities at all.
      await writeFile(path.join(dataRoot, '.gitkeep'), '', 'utf8');
      await git(dataRoot, ['config', 'user.name', IDENTITY.name]);
      await git(dataRoot, ['config', 'user.email', IDENTITY.email]);
      await git(dataRoot, ['add', '-A']);
      await git(dataRoot, ['commit', '-m', 'baseline']);

      const report = await migration.run({ dataRepoRoot: dataRoot, now: () => NOW, identity: IDENTITY });
      expect(report.no_op).toBe(true);
      expect(report.commit_sha).toBeUndefined();
      expect(report.counts.artifacts_renamed).toBe(0);
      expect(report.counts.attachments_created).toBe(0);
    } finally {
      await rm(dataRoot, { recursive: true, force: true });
    }
  });
});
