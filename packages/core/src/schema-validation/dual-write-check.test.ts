import { describe, expect, it } from 'vitest';
import { checkDualAttachmentWrite } from './dual-write-check.js';
import type { FrontmatterBase } from '../types/frontmatter.js';

const NOW = '2026-05-18T14:00:00.000Z';
const HUMAN = { kind: 'human' } as const;
const ATTACHMENT_REF = {
  attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0X',
  role: 'primary_scan' as const,
};

function baseFrontmatter(type: FrontmatterBase['type']): FrontmatterBase {
  return {
    id: 'S-01HX5K3J9P0E2VKQ8M2NWNZA0X',
    type,
    schema_version: 1,
    created: NOW,
    created_by: HUMAN,
    updated: NOW,
    updated_by: HUMAN,
    visibility: 'private',
  };
}

describe('checkDualAttachmentWrite', () => {
  it('returns no warnings when attachments[] is empty or absent', () => {
    expect(checkDualAttachmentWrite(baseFrontmatter('source'))).toEqual([]);
    expect(
      checkDualAttachmentWrite({
        ...baseFrontmatter('source'),
        attachments: [],
        image_local_path: 'attachments/img/old.jpg',
      }),
    ).toEqual([]);
  });

  it('detects Source with image_local_path AND attachments[]', () => {
    const warnings = checkDualAttachmentWrite({
      ...baseFrontmatter('source'),
      image_local_path: 'attachments/img/parish.jpg',
      attachments: [ATTACHMENT_REF],
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.legacy_field).toBe('image_local_path');
    expect(warnings[0]?.message).toMatch(/Story 13.2/);
  });

  it('detects Source with external_image_url AND attachments[]', () => {
    const warnings = checkDualAttachmentWrite({
      ...baseFrontmatter('source'),
      external_image_url: 'https://example.com/img.jpg',
      attachments: [ATTACHMENT_REF],
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.legacy_field).toBe('external_image_url');
  });

  it('detects Source with BOTH legacy fields AND attachments[]', () => {
    const warnings = checkDualAttachmentWrite({
      ...baseFrontmatter('source'),
      image_local_path: 'attachments/img/parish.jpg',
      external_image_url: 'https://example.com/parish.jpg',
      attachments: [ATTACHMENT_REF],
    });
    expect(warnings).toHaveLength(2);
    const fields = warnings.map((w) => w.legacy_field).sort();
    expect(fields).toEqual(['external_image_url', 'image_local_path']);
  });

  it('detects Artifact with attachment_id AND attachments[]', () => {
    const warnings = checkDualAttachmentWrite({
      ...baseFrontmatter('artifact'),
      attachment_id: 'AT-01HX5K3J9P0E2VKQ8M2NWNZA0X',
      attachments: [ATTACHMENT_REF],
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.legacy_field).toBe('attachment_id');
  });

  it('detects Person with portrait_attachment_id AND attachments[]', () => {
    const warnings = checkDualAttachmentWrite({
      ...baseFrontmatter('person'),
      portrait_attachment_id: '01HX-portrait.jpg',
      attachments: [ATTACHMENT_REF],
    });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.legacy_field).toBe('portrait_attachment_id');
  });

  it('returns no warnings for Event with attachments[] (no legacy fields)', () => {
    expect(
      checkDualAttachmentWrite({
        ...baseFrontmatter('event'),
        attachments: [ATTACHMENT_REF],
      }),
    ).toEqual([]);
  });

  it('returns no warnings for Place with attachments[] (no legacy fields)', () => {
    expect(
      checkDualAttachmentWrite({
        ...baseFrontmatter('place'),
        attachments: [ATTACHMENT_REF],
      }),
    ).toEqual([]);
  });

  it('returns no warnings for entity with only legacy field (no attachments[])', () => {
    // Pre-migration state: legacy field populated, attachments[] not yet created. Valid.
    expect(
      checkDualAttachmentWrite({
        ...baseFrontmatter('source'),
        image_local_path: 'attachments/img/old.jpg',
      }),
    ).toEqual([]);
  });

  it('treats empty string legacy field as absent (no warning)', () => {
    expect(
      checkDualAttachmentWrite({
        ...baseFrontmatter('source'),
        image_local_path: '',
        attachments: [ATTACHMENT_REF],
      }),
    ).toEqual([]);
  });
});
