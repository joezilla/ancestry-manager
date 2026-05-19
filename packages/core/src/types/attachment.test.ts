/**
 * Tests for the Attachment type-guard helpers (Story 13.1).
 *
 * Per project-context Testing Rules: pure-function tests, no mocks, synthetic data.
 */
import { describe, expect, it } from 'vitest';
import type { FrontmatterBase } from './frontmatter.js';
import { isAttachment, type AttachmentFrontmatter } from './attachment.js';
import { newAttachmentId, newPersonId, newSourceId } from '../ids/index.js';

const NOW = '2026-05-18T14:00:00.000Z';
const HUMAN = { kind: 'human' } as const;

function baseFrontmatter(type: FrontmatterBase['type']): FrontmatterBase {
  return {
    id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0X', // placeholder; tests overwrite per case
    type,
    schema_version: 1,
    created: NOW,
    created_by: HUMAN,
    updated: NOW,
    updated_by: HUMAN,
    visibility: 'private',
  };
}

describe('isAttachment type guard', () => {
  it('returns true for an Attachment frontmatter', () => {
    const fm: AttachmentFrontmatter = {
      ...baseFrontmatter('attachment'),
      id: newAttachmentId(),
      type: 'attachment',
      kind: 'doc',
      mime: 'application/pdf',
      local_path: 'attachments/doc/AT-01HX-parish.pdf',
      sha256: 'a'.repeat(64),
      size_bytes: 12345,
    };
    expect(isAttachment(fm)).toBe(true);
  });

  it('returns false for a Person frontmatter', () => {
    const fm: FrontmatterBase = {
      ...baseFrontmatter('person'),
      id: newPersonId(),
    };
    expect(isAttachment(fm)).toBe(false);
  });

  it('returns false for a Source frontmatter', () => {
    const fm: FrontmatterBase = {
      ...baseFrontmatter('source'),
      id: newSourceId(),
    };
    expect(isAttachment(fm)).toBe(false);
  });

  it('narrows the type when guarding (compile-time + runtime check)', () => {
    const fm: FrontmatterBase = {
      ...baseFrontmatter('attachment'),
      id: newAttachmentId(),
      kind: 'img',
      mime: 'image/jpeg',
      local_path: 'attachments/img/AT-01HX-photo.jpg',
      sha256: 'b'.repeat(64),
      size_bytes: 200000,
    };
    if (isAttachment(fm)) {
      // Compile-time: kind is now narrowed to AttachmentKind
      expect(fm.kind).toBe('img');
      expect(fm.mime).toBe('image/jpeg');
    } else {
      throw new Error('Expected isAttachment to return true for attachment-typed frontmatter');
    }
  });
});
