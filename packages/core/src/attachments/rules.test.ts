import { describe, expect, it } from 'vitest';
import {
  ATTACHMENT_KINDS,
  isAllowedExt,
  isAllowedMime,
  isAttachmentKind,
  kindForMime,
  KIND_RULES,
  maxSizeFor,
} from './rules.js';

const MB = 1024 * 1024;

describe('KIND_RULES', () => {
  it('exposes exactly the seven canonical kinds', () => {
    expect(ATTACHMENT_KINDS).toEqual(['img', 'doc', 'audio', 'video', 'text', 'gedcom', 'bin']);
    expect(Object.keys(KIND_RULES).sort()).toEqual(
      ['audio', 'bin', 'doc', 'gedcom', 'img', 'text', 'video'].sort(),
    );
  });

  it('each kind has at least one MIME entry except bin (octet-stream fallback)', () => {
    for (const kind of ATTACHMENT_KINDS) {
      expect(KIND_RULES[kind].mimes.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('practical_max is strictly less than hard_max for every kind', () => {
    for (const kind of ATTACHMENT_KINDS) {
      expect(KIND_RULES[kind].practical_max).toBeLessThan(KIND_RULES[kind].hard_max);
    }
  });

  it('hard caps are reasonable per kind (cf. NFR15a)', () => {
    expect(KIND_RULES.img.hard_max).toBe(50 * MB);
    expect(KIND_RULES.doc.hard_max).toBe(100 * MB);
    expect(KIND_RULES.audio.hard_max).toBe(200 * MB);
    expect(KIND_RULES.video.hard_max).toBe(500 * MB);
    expect(KIND_RULES.text.hard_max).toBe(25 * MB);
    expect(KIND_RULES.gedcom.hard_max).toBe(100 * MB);
    expect(KIND_RULES.bin.hard_max).toBe(100 * MB);
  });
});

describe('isAttachmentKind', () => {
  it('returns true for every canonical kind', () => {
    for (const kind of ATTACHMENT_KINDS) {
      expect(isAttachmentKind(kind)).toBe(true);
    }
  });

  it('returns false for unknown kinds', () => {
    expect(isAttachmentKind('image')).toBe(false); // close but not exact
    expect(isAttachmentKind('IMG')).toBe(false); // case-sensitive
    expect(isAttachmentKind('')).toBe(false);
    expect(isAttachmentKind('pdf')).toBe(false);
  });
});

describe('isAllowedMime', () => {
  it('accepts canonical MIMEs per kind', () => {
    expect(isAllowedMime('img', 'image/jpeg')).toBe(true);
    expect(isAllowedMime('img', 'image/png')).toBe(true);
    expect(isAllowedMime('img', 'image/webp')).toBe(true);
    expect(isAllowedMime('doc', 'application/pdf')).toBe(true);
    expect(isAllowedMime('audio', 'audio/mpeg')).toBe(true);
    expect(isAllowedMime('video', 'video/mp4')).toBe(true);
    expect(isAllowedMime('text', 'text/plain')).toBe(true);
    expect(isAllowedMime('text', 'text/markdown')).toBe(true);
    expect(isAllowedMime('gedcom', 'text/vnd.familysearch.gedcom')).toBe(true);
    expect(isAllowedMime('bin', 'application/octet-stream')).toBe(true);
  });

  it('is case-insensitive on input', () => {
    expect(isAllowedMime('img', 'IMAGE/JPEG')).toBe(true);
    expect(isAllowedMime('doc', 'Application/PDF')).toBe(true);
  });

  it('rejects MIMEs outside the per-kind allowlist', () => {
    expect(isAllowedMime('img', 'application/pdf')).toBe(false);
    expect(isAllowedMime('doc', 'image/jpeg')).toBe(false);
    expect(isAllowedMime('audio', 'video/mp4')).toBe(false);
    expect(isAllowedMime('text', 'application/octet-stream')).toBe(false);
  });

  it('rejects empty string and garbage', () => {
    expect(isAllowedMime('img', '')).toBe(false);
    expect(isAllowedMime('img', 'not-a-mime')).toBe(false);
  });
});

describe('isAllowedExt', () => {
  it('accepts canonical extensions per kind', () => {
    expect(isAllowedExt('img', '.jpg')).toBe(true);
    expect(isAllowedExt('img', '.jpeg')).toBe(true);
    expect(isAllowedExt('img', '.png')).toBe(true);
    expect(isAllowedExt('doc', '.pdf')).toBe(true);
    expect(isAllowedExt('audio', '.mp3')).toBe(true);
    expect(isAllowedExt('video', '.mp4')).toBe(true);
    expect(isAllowedExt('text', '.txt')).toBe(true);
    expect(isAllowedExt('gedcom', '.ged')).toBe(true);
    expect(isAllowedExt('gedcom', '.gdz')).toBe(true);
  });

  it('is case-insensitive', () => {
    expect(isAllowedExt('img', '.JPG')).toBe(true);
    expect(isAllowedExt('doc', '.PDF')).toBe(true);
  });

  it('bin accepts any extension (including empty)', () => {
    expect(isAllowedExt('bin', '.foo')).toBe(true);
    expect(isAllowedExt('bin', '.xyz')).toBe(true);
    expect(isAllowedExt('bin', '')).toBe(true);
    expect(isAllowedExt('bin', '.exe')).toBe(true);
  });

  it('rejects extensions outside the per-kind allowlist (non-bin)', () => {
    expect(isAllowedExt('img', '.pdf')).toBe(false);
    expect(isAllowedExt('doc', '.jpg')).toBe(false);
    expect(isAllowedExt('audio', '.mp4')).toBe(false);
  });

  it('rejects extensions without leading dot for non-bin kinds', () => {
    expect(isAllowedExt('img', 'jpg')).toBe(false);
    expect(isAllowedExt('doc', 'pdf')).toBe(false);
  });
});

describe('maxSizeFor', () => {
  it('returns both practical and hard caps for every kind', () => {
    for (const kind of ATTACHMENT_KINDS) {
      const { practical, hard } = maxSizeFor(kind);
      expect(practical).toBe(KIND_RULES[kind].practical_max);
      expect(hard).toBe(KIND_RULES[kind].hard_max);
      expect(practical).toBeLessThan(hard);
    }
  });
});

describe('kindForMime', () => {
  it('classifies canonical MIMEs to their kinds', () => {
    expect(kindForMime('image/jpeg')).toBe('img');
    expect(kindForMime('application/pdf')).toBe('doc');
    expect(kindForMime('audio/mpeg')).toBe('audio');
    expect(kindForMime('video/mp4')).toBe('video');
    expect(kindForMime('text/plain')).toBe('text');
    expect(kindForMime('text/markdown')).toBe('text');
    expect(kindForMime('text/vnd.familysearch.gedcom')).toBe('gedcom');
    expect(kindForMime('application/octet-stream')).toBe('bin');
  });

  it('is case-insensitive on input', () => {
    expect(kindForMime('IMAGE/JPEG')).toBe('img');
    expect(kindForMime('Application/PDF')).toBe('doc');
  });

  it('returns null for unrecognized MIMEs', () => {
    expect(kindForMime('application/zip-but-not-gedcom')).toBe(null);
    expect(kindForMime('font/woff2')).toBe(null);
    expect(kindForMime('not-a-mime')).toBe(null);
    expect(kindForMime('')).toBe(null);
  });

  it('application/zip resolves to gedcom (GEDZip)', () => {
    // application/zip is in gedcom's allowlist for GEDZip support (Story 15.3).
    // No other kind currently claims it; if that changes, this test catches the collision.
    expect(kindForMime('application/zip')).toBe('gedcom');
  });
});
