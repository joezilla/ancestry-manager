import { beforeAll, describe, expect, it } from 'vitest';
import { newFrontmatterBase } from '../canonical-store/write.js';
import { newPersonId, newSourceId } from '../ids/index.js';
import type { FrontmatterBase } from '../types/frontmatter.js';
import { SchemaValidator } from './validator.js';

const NOW = '2026-05-10T14:30:00.000Z';

/** Helper: minimal valid Person frontmatter for tests. */
function validPersonFrontmatter(): FrontmatterBase {
  return {
    ...newFrontmatterBase({
      id: newPersonId(),
      type: 'person',
      schemaVersion: 1,
      now: NOW,
      by: { kind: 'human' },
    }),
    display_name: 'Reppot, Otto (1857–1908)',
  };
}

function validSourceFrontmatter(): FrontmatterBase {
  return {
    ...newFrontmatterBase({
      id: newSourceId(),
      type: 'source',
      schemaVersion: 1,
      now: NOW,
      by: { kind: 'human' },
    }),
  };
}

describe('SchemaValidator', () => {
  let validator: SchemaValidator;

  beforeAll(async () => {
    validator = new SchemaValidator();
    await validator.init();
  });

  describe('init lifecycle', () => {
    it('init is idempotent', async () => {
      await validator.init();
      await validator.init();
      // No assertion beyond "doesn't throw on second call".
    });

    it('validate throws if called before init', () => {
      const fresh = new SchemaValidator();
      expect(() => fresh.validate('person', validPersonFrontmatter())).toThrow(/init/);
    });
  });

  describe('Person validation', () => {
    it('accepts a minimal valid Person', () => {
      const result = validator.validate('person', validPersonFrontmatter());
      expect(result.ok).toBe(true);
      expect(result.errors).toBeUndefined();
    });

    it('rejects a Person missing required display_name', () => {
      const fm = validPersonFrontmatter();
      delete (fm as Partial<typeof fm>).display_name;
      const result = validator.validate('person', fm);
      expect(result.ok).toBe(false);
      expect(result.errors?.some((e) => e.message?.includes('display_name'))).toBe(true);
    });

    it('rejects a Person with the wrong type discriminator', () => {
      const fm = { ...validPersonFrontmatter(), type: 'source' };
      const result = validator.validate('person', fm);
      expect(result.ok).toBe(false);
    });

    it('rejects a Person with a malformed id (no prefix)', () => {
      const fm = { ...validPersonFrontmatter(), id: 'not-a-valid-id' };
      const result = validator.validate('person', fm);
      expect(result.ok).toBe(false);
    });

    it('rejects a Person with visibility outside the enum', () => {
      const fm = { ...validPersonFrontmatter(), visibility: 'secret' };
      const result = validator.validate('person', fm);
      expect(result.ok).toBe(false);
    });

    it('accepts a Person with a Conclusion', () => {
      const fm = {
        ...validPersonFrontmatter(),
        conclusions: [
          {
            id: 'CO-01HX5K3J9P0E2VKQ8M2NWNZA0X',
            fact: 'born',
            value: { precision: 'exact', value: '1857-04-12', surety: 'high' },
            surety: 'high',
            evidence_refs: [],
            preferred: true,
            created: NOW,
            created_by: { kind: 'human' },
            updated: NOW,
            updated_by: { kind: 'human' },
          },
        ],
      };
      const result = validator.validate('person', fm);
      expect(result.ok).toBe(true);
    });

    // Story 12.4 AC1 — schema additions: portrait_attachment_id + living.
    it('accepts a Person with portrait_attachment_id set', () => {
      const fm = {
        ...validPersonFrontmatter(),
        portrait_attachment_id: '01HX2YZ3AB04-otto-portrait.jpg',
      };
      const result = validator.validate('person', fm);
      expect(result.ok).toBe(true);
    });

    it('rejects a Person with non-string portrait_attachment_id', () => {
      const fm = {
        ...validPersonFrontmatter(),
        portrait_attachment_id: 42,
      };
      const result = validator.validate('person', fm);
      expect(result.ok).toBe(false);
      expect(
        result.errors?.some((e) => e.path.includes('portrait_attachment_id')),
      ).toBe(true);
    });

    it('accepts a Person with living: true', () => {
      const fm = { ...validPersonFrontmatter(), living: true };
      const result = validator.validate('person', fm);
      expect(result.ok).toBe(true);
    });

    it('accepts a Person with living: false', () => {
      const fm = { ...validPersonFrontmatter(), living: false };
      const result = validator.validate('person', fm);
      expect(result.ok).toBe(true);
    });

    it('rejects a Person with non-boolean living', () => {
      const fm = { ...validPersonFrontmatter(), living: 'yes' };
      const result = validator.validate('person', fm);
      expect(result.ok).toBe(false);
      expect(result.errors?.some((e) => e.path.includes('living'))).toBe(true);
    });

    it('rejects a Conclusion with surety outside the enum', () => {
      const fm = {
        ...validPersonFrontmatter(),
        conclusions: [
          {
            id: 'CO-01HX5K3J9P0E2VKQ8M2NWNZA0X',
            fact: 'born',
            value: '1857-04-12',
            surety: 'maybe', // invalid
            evidence_refs: [],
            created: NOW,
            created_by: { kind: 'human' },
            updated: NOW,
            updated_by: { kind: 'human' },
          },
        ],
      };
      const result = validator.validate('person', fm);
      expect(result.ok).toBe(false);
      expect(result.errors?.some((e) => e.path.includes('surety'))).toBe(true);
    });
  });

  describe('Source validation', () => {
    it('accepts a Source with only required base fields', () => {
      const result = validator.validate('source', validSourceFrontmatter());
      expect(result.ok).toBe(true);
    });

    it('accepts a Source with a Region + attached transcription', () => {
      const fm = {
        ...validSourceFrontmatter(),
        regions: [
          {
            id: 'REG-01HX5K3J9P0E2VKQ8M2NWNZA0X',
            shape: { kind: 'rectangle', x: 0.1, y: 0.1, w: 0.3, h: 0.2 },
            attachment: { kind: 'transcription', text: 'Otto Reppot, Cologne' },
            created: NOW,
            created_by: { kind: 'human' },
          },
        ],
      };
      const result = validator.validate('source', fm);
      expect(result.ok).toBe(true);
    });

    it('rejects a Region with coords outside [0,1]', () => {
      const fm = {
        ...validSourceFrontmatter(),
        regions: [
          {
            id: 'REG-01HX5K3J9P0E2VKQ8M2NWNZA0X',
            shape: { kind: 'rectangle', x: 1.5, y: 0.1, w: 0.3, h: 0.2 },
            attachment: { kind: 'transcription', text: 'oops' },
            created: NOW,
            created_by: { kind: 'human' },
          },
        ],
      };
      const result = validator.validate('source', fm);
      expect(result.ok).toBe(false);
    });
  });

  describe('Agent provenance validation (FR43)', () => {
    it('accepts a valid agent provenance with all required fields', () => {
      const fm = {
        ...validPersonFrontmatter(),
        created_by: {
          kind: 'agent',
          model: 'claude-sonnet-4-7',
          version: '2026-04-30',
          prompt_template_id: 'research-v1',
        },
        updated_by: {
          kind: 'agent',
          model: 'claude-sonnet-4-7',
          version: '2026-04-30',
          prompt_template_id: 'research-v1',
        },
      };
      const result = validator.validate('person', fm);
      expect(result.ok).toBe(true);
    });

    it('rejects agent provenance missing prompt_template_id (fail closed)', () => {
      const fm = {
        ...validPersonFrontmatter(),
        created_by: {
          kind: 'agent',
          model: 'claude-sonnet-4-7',
          version: '2026-04-30',
          // prompt_template_id intentionally missing
        },
      };
      const result = validator.validate('person', fm);
      expect(result.ok).toBe(false);
    });

    it('rejects agent provenance with extra fields (additionalProperties: false)', () => {
      const fm = {
        ...validPersonFrontmatter(),
        created_by: {
          kind: 'agent',
          model: 'claude-sonnet-4-7',
          version: '2026-04-30',
          prompt_template_id: 'research-v1',
          extra_field: 'not allowed',
        },
      };
      const result = validator.validate('person', fm);
      expect(result.ok).toBe(false);
    });
  });

  describe('Place validation', () => {
    it('accepts a Place with temporal name history', () => {
      const fm = {
        ...newFrontmatterBase({
          id: 'PL-01HX5K3J9P0E2VKQ8M2NWNZA0X',
          type: 'place',
          schemaVersion: 1,
          now: NOW,
          by: { kind: 'human' },
        }),
        display_name: 'Kaliningrad',
        names: [
          {
            name: 'Königsberg',
            language: 'de',
            from: { precision: 'exact', value: '1255-01-01', surety: 'high' },
            to: { precision: 'exact', value: '1946-07-04', surety: 'high' },
            evidence_refs: [],
          },
          {
            name: 'Kaliningrad',
            language: 'ru',
            from: { precision: 'exact', value: '1946-07-04', surety: 'high' },
            evidence_refs: [],
          },
        ],
      };
      const result = validator.validate('place', fm);
      expect(result.ok).toBe(true);
    });
  });

  describe('Artifact validation', () => {
    it('accepts an Artifact with a custody chain', () => {
      const fm = {
        ...newFrontmatterBase({
          id: 'A-01HX5K3J9P0E2VKQ8M2NWNZA0X',
          type: 'artifact',
          schemaVersion: 1,
          now: NOW,
          by: { kind: 'human' },
        }),
        display_name: 'Iron Cross 2nd Class (Otto Reppot, WWI)',
        artifact_type: 'medal',
        custody_chain: [
          {
            id: 'REL-01HX5K3J9P0E2VKQ8M2NWNZA0X',
            kind: 'made-by',
            surety: 'medium',
            created: NOW,
            created_by: { kind: 'human' },
          },
          {
            id: 'REL-01HX5K3J9P0E2VKQ8M2NWNZA0Y',
            kind: 'owned-by',
            person_id: 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X',
            surety: 'high',
            from: { precision: 'exact', value: '1914-08-01', surety: 'high' },
            created: NOW,
            created_by: { kind: 'human' },
          },
        ],
      };
      const result = validator.validate('artifact', fm);
      expect(result.ok).toBe(true);
    });

    it('rejects an Artifact custody chain link with invalid kind', () => {
      const fm = {
        ...newFrontmatterBase({
          id: 'A-01HX5K3J9P0E2VKQ8M2NWNZA0X',
          type: 'artifact',
          schemaVersion: 1,
          now: NOW,
          by: { kind: 'human' },
        }),
        display_name: 'thing',
        custody_chain: [{ kind: 'pilfered-by', surety: 'medium' }],
      };
      const result = validator.validate('artifact', fm);
      expect(result.ok).toBe(false);
    });
  });

  describe('Story 35.5 — artifact ids with either prefix', () => {
    const AR = 'AR-01HX5K3J9P0E2VKQ8M2NWNZA0X';
    const A = 'A-01HX5K3J9P0E2VKQ8M2NWNZA0Y';
    it('an Artifact validates with an AR- or a legacy A- id', () => {
      for (const id of [AR, A]) {
        const fm = { ...newFrontmatterBase({ id, type: 'artifact', schemaVersion: 1, now: NOW, by: { kind: 'human' } }), display_name: 'Reppot pocket watch' };
        expect(validator.validate('artifact', fm).ok).toBe(true);
      }
    });
    it('a to-do may be about, and refer to, an artifact with either prefix', () => {
      for (const id of [AR, A]) {
        const fm = {
          ...newFrontmatterBase({ id: 'TD-01HX5K3J9P0E2VKQ8M2NWNZA0X', type: 'todo', schemaVersion: 1, now: NOW, by: { kind: 'human' } }),
          title: 'Find the maker',
          subject: id,
          kind: 'question',
          status: 'open',
          refs: [id],
        };
        expect(validator.validate('todo', fm).ok, JSON.stringify(validator.validate('todo', fm))).toBe(true);
      }
    });
    it('evidence may have an artifact with either prefix as a subject', () => {
      for (const id of [AR, A]) {
        const fm = {
          ...validSourceFrontmatter(),
          evidence: [{ id: 'EV-01HX5K3J9P0E2VKQ8M2NWNZA0X', statement: 'The watch is pictured', surety: 'medium', subject_refs: [id], created: NOW, created_by: { kind: 'human' } }],
        };
        expect(validator.validate('source', fm).ok, JSON.stringify(validator.validate('source', fm))).toBe(true);
      }
    });
  });

  /**
   * Story 13.1 — Attachment entity validation, one positive fixture per kind.
   * Mirrors the canonical 7-kind set from packages/core/src/attachments/rules.ts.
   * Negative-case fixtures deferred to Story 13.3.
   */
  describe('Attachment validation (Story 13.1)', () => {
    /** Build a valid Attachment frontmatter for a given kind. */
    function validAttachmentFor(
      kind: 'img' | 'doc' | 'audio' | 'video' | 'text' | 'gedcom' | 'bin',
      mime: string,
      basename: string,
    ): Record<string, unknown> {
      return {
        ...newFrontmatterBase({
          id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0X',
          type: 'attachment',
          schemaVersion: 1,
          now: NOW,
          by: { kind: 'human' },
        }),
        kind,
        mime,
        local_path: `attachments/${kind}/${basename}`,
        sha256: 'a'.repeat(64),
        size_bytes: 12345,
        // Story 14.3 — `extraction_status` is required on every Attachment.
        // Fixtures default to 'not_applicable' since they don't exercise the
        // PDF extraction pipeline. The doc-kind fixture below overrides this.
        extraction_status: 'not_applicable' as const,
      };
    }

    it('Story 26.4 — record v2: storage blob (no local_path) and storage git (with local_path); v1 still needs local_path', () => {
      const v1 = validAttachmentFor('img', 'image/jpeg', 'AT-01HX-photo.jpg');
      expect(validator.validate('attachment', v1).ok).toBe(true);
      const { local_path: _lp, ...v1NoPath } = v1;
      void _lp;
      expect(validator.validate('attachment', v1NoPath).ok).toBe(false);

      const blob = { ...v1NoPath, schema_version: 2, storage: 'blob' };
      expect(validator.validate('attachment', blob).ok).toBe(true);
      expect(validator.validate('attachment', { ...blob, local_path: 'attachments/img/x.jpg' }).ok).toBe(false);

      const git = { ...validAttachmentFor('text', 'text/plain', 'AT-01HX-notes.txt'), schema_version: 2, storage: 'git' };
      expect(validator.validate('attachment', git).ok).toBe(true);
      const { local_path: _gp, ...gitNoPath } = git;
      void _gp;
      expect(validator.validate('attachment', gitNoPath).ok).toBe(false);

      const { storage: _s, ...v2NoStorage } = blob;
      void _s;
      expect(validator.validate('attachment', v2NoStorage).ok).toBe(false);
      expect(validator.validate('attachment', { ...blob, storage: 'cloud' }).ok).toBe(false);
    });

    it('accepts a valid img attachment', () => {
      const result = validator.validate(
        'attachment',
        validAttachmentFor('img', 'image/jpeg', 'AT-01HX-photo.jpg'),
      );
      expect(result.ok).toBe(true);
    });

    it('accepts a valid doc (PDF) attachment with optional page_count', () => {
      const fm = validAttachmentFor('doc', 'application/pdf', 'AT-01HX-parish.pdf');
      fm.page_count = 12;
      fm.original_filename = 'parish-register-1857.pdf';
      const result = validator.validate('attachment', fm);
      expect(result.ok).toBe(true);
    });

    it('accepts a valid audio attachment with optional duration_seconds', () => {
      const fm = validAttachmentFor('audio', 'audio/mpeg', 'AT-01HX-oral-history.mp3');
      fm.duration_seconds = 1234.5;
      const result = validator.validate('attachment', fm);
      expect(result.ok).toBe(true);
    });

    it('accepts a valid video attachment with optional dimensions', () => {
      const fm = validAttachmentFor('video', 'video/mp4', 'AT-01HX-ceremony.mp4');
      fm.duration_seconds = 600;
      fm.width_px = 1920;
      fm.height_px = 1080;
      const result = validator.validate('attachment', fm);
      expect(result.ok).toBe(true);
    });

    // Story 14.4 review patch P10 (M10) — Subtask 1.3 backfill. Confirms
    // the new optional `codec` + `bitrate` fields validate when populated
    // (ffprobe success path) and when absent (legacy / ffprobe-unavailable).
    it('Story 14.4: accepts an audio attachment with ffprobe-populated codec + bitrate', () => {
      const fm = validAttachmentFor('audio', 'audio/mpeg', 'AT-01HX-song.mp3');
      fm.duration_seconds = 180.5;
      fm.codec = 'mp3';
      fm.bitrate = 192000;
      const result = validator.validate('attachment', fm);
      expect(result.ok).toBe(true);
    });

    it('Story 14.4: accepts a video attachment with ffprobe-populated codec + bitrate + dimensions', () => {
      const fm = validAttachmentFor('video', 'video/mp4', 'AT-01HX-ceremony.mp4');
      fm.duration_seconds = 300;
      fm.codec = 'h264';
      fm.bitrate = 4500000;
      fm.width_px = 1920;
      fm.height_px = 1080;
      const result = validator.validate('attachment', fm);
      expect(result.ok).toBe(true);
    });

    it('Story 14.4: rejects an attachment with empty codec string (schema minLength 1)', () => {
      const fm = validAttachmentFor('audio', 'audio/mpeg', 'AT-01HX-song.mp3');
      fm.codec = '';
      const result = validator.validate('attachment', fm);
      expect(result.ok).toBe(false);
    });

    it('Story 14.4: rejects an attachment with negative bitrate (schema minimum 0)', () => {
      const fm = validAttachmentFor('audio', 'audio/mpeg', 'AT-01HX-song.mp3');
      fm.bitrate = -100;
      const result = validator.validate('attachment', fm);
      expect(result.ok).toBe(false);
    });

    it('accepts a valid text (transcript) attachment', () => {
      const result = validator.validate(
        'attachment',
        validAttachmentFor('text', 'text/plain', 'AT-01HX-transcript.txt'),
      );
      expect(result.ok).toBe(true);
    });

    it('accepts a valid gedcom attachment (FamilySearch MIME)', () => {
      const result = validator.validate(
        'attachment',
        validAttachmentFor('gedcom', 'text/vnd.familysearch.gedcom', 'AT-01HX-tree.ged'),
      );
      expect(result.ok).toBe(true);
    });

    it('accepts a valid bin (generic) attachment', () => {
      const result = validator.validate(
        'attachment',
        validAttachmentFor('bin', 'application/octet-stream', 'AT-01HX-data.dat'),
      );
      expect(result.ok).toBe(true);
    });

    it('rejects an Attachment with an unknown kind enum value', () => {
      const fm = validAttachmentFor('img', 'image/jpeg', 'AT-01HX-photo.jpg');
      fm.kind = 'unknown-kind';
      const result = validator.validate('attachment', fm);
      expect(result.ok).toBe(false);
    });

    it('rejects an Attachment with a path-traversal local_path', () => {
      const fm = validAttachmentFor('img', 'image/jpeg', '../etc/passwd');
      const result = validator.validate('attachment', fm);
      expect(result.ok).toBe(false);
    });

    it('rejects an Attachment with a malformed sha256 (wrong length)', () => {
      const fm = validAttachmentFor('img', 'image/jpeg', 'AT-01HX-photo.jpg');
      fm.sha256 = 'abc';
      const result = validator.validate('attachment', fm);
      expect(result.ok).toBe(false);
    });

    it('rejects an Attachment missing required `kind`', () => {
      const fm = validAttachmentFor('img', 'image/jpeg', 'AT-01HX-photo.jpg');
      delete (fm as Partial<typeof fm>).kind;
      const result = validator.validate('attachment', fm);
      expect(result.ok).toBe(false);
    });

    it('rejects an Attachment with size_bytes = 0', () => {
      const fm = validAttachmentFor('img', 'image/jpeg', 'AT-01HX-photo.jpg');
      fm.size_bytes = 0;
      const result = validator.validate('attachment', fm);
      expect(result.ok).toBe(false);
    });
  });
});
