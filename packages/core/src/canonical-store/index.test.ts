import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newPersonId } from '../ids/index.js';
import {
  entityFilePath,
  entityTypeFromPath,
  ENTITY_DIRECTORIES,
} from './paths.js';
import { parseFrontmatter, serializeFrontmatter } from './parse-frontmatter.js';
import { readEntity } from './read.js';
import { writeEntityFile, initializeDataRepo, newFrontmatterBase } from './write.js';
import type { EntityFile, FrontmatterBase } from '../types/frontmatter.js';

const NOW = '2026-05-10T14:30:00.000Z';

/** Fixture: a minimal valid Person entity. */
function samplePerson(id = newPersonId()): EntityFile {
  return {
    frontmatter: newFrontmatterBase({
      id,
      type: 'person',
      schemaVersion: 1,
      now: NOW,
      by: { kind: 'human' },
    }),
    body: '# Sample Person\n\nNarrative goes here.\n',
  };
}

describe('canonical-store paths', () => {
  it('entityFilePath places persons under people/', () => {
    const id = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';
    expect(entityFilePath('/data', 'person', id)).toBe(`/data/people/${id}.md`);
  });

  it('entityFilePath places sources under sources/', () => {
    const id = 'S-01HX5K3J9P0E2VKQ8M2NWNZA0X';
    expect(entityFilePath('/data', 'source', id)).toBe(`/data/sources/${id}.md`);
  });

  it('entityFilePath places places under places/', () => {
    const id = 'PL-01HX5K3J9P0E2VKQ8M2NWNZA0X';
    expect(entityFilePath('/data', 'place', id)).toBe(`/data/places/${id}.md`);
  });

  it('entityTypeFromPath recovers the type from a known directory', () => {
    expect(entityTypeFromPath('/data/people/P-x.md')).toBe('person');
    expect(entityTypeFromPath('/data/sources/S-x.md')).toBe('source');
    expect(entityTypeFromPath('/data/artifacts/A-x.md')).toBe('artifact');
    expect(entityTypeFromPath('/data/places/PL-x.md')).toBe('place');
    expect(entityTypeFromPath('/data/events/E-x.md')).toBe('event');
  });

  it('entityTypeFromPath returns null for an unknown directory', () => {
    expect(entityTypeFromPath('/data/inbox/S-x.md')).toBeNull();
    expect(entityTypeFromPath('/somewhere/random.md')).toBeNull();
  });

  it('ENTITY_DIRECTORIES covers all 12 entity types (22.1 todo, 24.1 album and photo, collection)', () => {
    expect(Object.keys(ENTITY_DIRECTORIES).sort()).toEqual(
      ['artifact', 'attachment', 'event', 'person', 'place', 'saved_view', 'smart_group', 'source', 'todo', 'album', 'photo', 'collection'].sort(),
    );
  });
});

describe('parseFrontmatter / serializeFrontmatter (round-trip)', () => {
  it('parses a minimal valid entity file', () => {
    const id = newPersonId();
    const raw = `---
id: ${id}
type: person
schema_version: 1
created: ${NOW}
created_by:
  kind: human
updated: ${NOW}
updated_by:
  kind: human
visibility: private
tags: []
---
# Hello

Body content here.
`;
    const parsed = parseFrontmatter(raw);
    expect(parsed.frontmatter.id).toBe(id);
    expect(parsed.frontmatter.type).toBe('person');
    expect(parsed.frontmatter.visibility).toBe('private');
    expect(parsed.body).toContain('Body content here.');
  });

  it('rejects files missing the frontmatter delimiter', () => {
    expect(() => parseFrontmatter('# No frontmatter\n')).toThrow(
      /missing YAML frontmatter delimiter/,
    );
  });

  it('rejects files with empty frontmatter blocks', () => {
    const raw = `---
---
body only
`;
    expect(() => parseFrontmatter(raw)).toThrow(/empty YAML frontmatter/);
  });

  it('rejects files with malformed YAML', () => {
    const raw = `---
id: P-01
type: person
schema_version: not_a_number_but_lets_break_yaml: ":
---
body
`;
    expect(() => parseFrontmatter(raw)).toThrow();
  });

  it('serializes + parses round-trips with identity', () => {
    const entity = samplePerson();
    const serialized = serializeFrontmatter(entity);
    const parsed = parseFrontmatter(serialized);
    expect(parsed.frontmatter.id).toBe(entity.frontmatter.id);
    expect(parsed.frontmatter.type).toBe(entity.frontmatter.type);
    expect(parsed.frontmatter.schema_version).toBe(entity.frontmatter.schema_version);
    expect(parsed.frontmatter.visibility).toBe(entity.frontmatter.visibility);
    expect(parsed.body.trim()).toBe(entity.body.trim());
  });

  it('preserves extra frontmatter fields (additionalProperties: true at base)', () => {
    const entity: EntityFile = {
      frontmatter: {
        ...newFrontmatterBase({
          id: newPersonId(),
          type: 'person',
          schemaVersion: 1,
          now: NOW,
          by: { kind: 'human' },
        }),
        display_name: 'Reppot, Otto (1857–1908)',
        sex: 'male',
      },
      body: '',
    };
    const serialized = serializeFrontmatter(entity);
    const parsed = parseFrontmatter(serialized);
    expect(parsed.frontmatter.display_name).toBe('Reppot, Otto (1857–1908)');
    expect(parsed.frontmatter.sex).toBe('male');
  });
});

describe('canonical-store read/write against real tmpdir', () => {
  let dataRoot: string;

  beforeEach(async () => {
    dataRoot = await mkdtemp(path.join(tmpdir(), 'ancestry-canonical-'));
  });

  afterEach(async () => {
    await rm(dataRoot, { recursive: true, force: true });
  });

  it('initializeDataRepo creates the expected directory tree', async () => {
    await initializeDataRepo(dataRoot);

    // Verify each expected directory exists by writing a marker file
    const expected = [
      'people',
      'sources',
      'artifacts',
      'places',
      'events',
      'inbox',
      'staging',
      path.join('attachments', 'img'),
      path.join('attachments', 'doc'),
      'reports',
    ];
    for (const dir of expected) {
      const fullPath = path.join(dataRoot, dir);
      // mkdtemp + initializeDataRepo should have created these as directories;
      // we test by listing or by attempting to stat.
      const { stat } = await import('node:fs/promises');
      const s = await stat(fullPath);
      expect(s.isDirectory()).toBe(true);
    }
  });

  it('initializeDataRepo is idempotent', async () => {
    await initializeDataRepo(dataRoot);
    await initializeDataRepo(dataRoot); // second call must not throw
  });

  it('writeEntityFile then readEntity round-trips', async () => {
    await initializeDataRepo(dataRoot);
    const entity = samplePerson();
    const id = entity.frontmatter.id;

    const writtenPath = await writeEntityFile(dataRoot, 'person', id, entity);
    expect(writtenPath).toBe(path.join(dataRoot, 'people', `${id}.md`));

    const readBack = await readEntity(dataRoot, 'person', id);
    expect(readBack.frontmatter.id).toBe(id);
    expect(readBack.frontmatter.type).toBe('person');
    expect(readBack.body.trim()).toBe(entity.body.trim());
  });

  it('writeEntityFile creates the parent directory if missing', async () => {
    // Don't call initializeDataRepo; writeEntityFile should mkdir -p.
    const entity = samplePerson();
    const id = entity.frontmatter.id;
    await writeEntityFile(dataRoot, 'person', id, entity);

    const raw = await readFile(path.join(dataRoot, 'people', `${id}.md`), 'utf8');
    expect(raw).toContain(id);
  });

  it('readEntity throws ENOENT for missing files', async () => {
    await initializeDataRepo(dataRoot);
    await expect(
      readEntity(dataRoot, 'person', 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X'),
    ).rejects.toThrow();
  });

  it('round-trip preserves visibility field', async () => {
    await initializeDataRepo(dataRoot);
    const entity = samplePerson();
    entity.frontmatter.visibility = 'family_only';
    await writeEntityFile(dataRoot, 'person', entity.frontmatter.id, entity);
    const readBack = await readEntity(dataRoot, 'person', entity.frontmatter.id);
    expect(readBack.frontmatter.visibility).toBe('family_only');
  });

  it('round-trip preserves agent provenance', async () => {
    await initializeDataRepo(dataRoot);
    const id = newPersonId();
    const fm: FrontmatterBase = newFrontmatterBase({
      id,
      type: 'person',
      schemaVersion: 1,
      now: NOW,
      by: {
        kind: 'agent',
        model: 'claude-sonnet-4-7',
        version: '2026-04-30',
        prompt_template_id: 'research-v1',
      },
    });
    await writeEntityFile(dataRoot, 'person', id, { frontmatter: fm, body: 'narrative' });
    const readBack = await readEntity(dataRoot, 'person', id);
    expect(readBack.frontmatter.created_by).toEqual({
      kind: 'agent',
      model: 'claude-sonnet-4-7',
      version: '2026-04-30',
      prompt_template_id: 'research-v1',
    });
  });
});

describe('newFrontmatterBase factory', () => {
  it('populates all required fields', () => {
    const id = newPersonId();
    const fm = newFrontmatterBase({
      id,
      type: 'person',
      schemaVersion: 1,
      now: NOW,
      by: { kind: 'human' },
    });
    expect(fm.id).toBe(id);
    expect(fm.type).toBe('person');
    expect(fm.schema_version).toBe(1);
    expect(fm.created).toBe(NOW);
    expect(fm.updated).toBe(NOW);
    expect(fm.created_by).toEqual({ kind: 'human' });
    expect(fm.updated_by).toEqual({ kind: 'human' });
    expect(fm.visibility).toBe('private');
    expect(fm.tags).toEqual([]);
  });
});

describe('serializeFrontmatter — shared objects (Review 35.2)', () => {
  it('writes an object shared by two fields twice, never as a YAML anchor/alias', () => {
    const by = { kind: 'agent' as const, model: 'm', version: '1', prompt_template_id: 'p', user: 'eddie' };
    const out = serializeFrontmatter({ frontmatter: { ...newFrontmatterBase({ id: 'P-01JAAAAAAAAAAAAAAAAAAAAAAA', type: 'person', schemaVersion: 1, now: '2027-01-01T00:00:00.000Z', by }) }, body: '' });
    expect(out).not.toMatch(/&ref|\*ref/);
    expect(out.match(/model: m/g)).toHaveLength(2);
    expect(parseFrontmatter(out).frontmatter.updated_by).toEqual(by);
  });
});
