import { describe, expect, it } from 'vitest';
import { buildScans, looksLikeImageUrl, mergeScanRegions, regionsForScan } from './source-scans';
import { withUpdatedShape } from './RegionAnnotator';
import type { Region } from '../person/types';

const AT1 = 'AT-01JAAAAAAAAAAAAAAAAAAAAAAA';
const AT2 = 'AT-01JBBBBBBBBBBBBBBBBBBBBBBB';
const shape = { kind: 'rectangle' as const, x: 0.1, y: 0.1, w: 0.2, h: 0.2 };
const region = (id: string, extra: Partial<Region> = {}): Region => ({
  id,
  shape,
  created: '2026-12-19T00:00:00.000Z',
  created_by: { kind: 'human' },
  ...extra,
});

describe('Story 20.5 — source scans', () => {
  it('a migrated legacy image and its attachment are one scan, the default', () => {
    const scans = buildScans({ imageUrl: '/api/attachment?path=a', localPath: 'attachments/img/a.jpg' }, [
      { id: AT1, local_path: 'attachments/img/a.jpg', label: 'p1' },
      { id: AT2, local_path: 'attachments/img/b.jpg', label: 'p2' },
    ]);
    expect(scans.map((s) => s.key)).toEqual([AT1, AT2]);
    expect(scans.map((s) => s.isDefault)).toEqual([true, false]);
  });

  it('a blob scan (no local_path) is served by id and never matched to the legacy image (Story 26.4b)', () => {
    const scans = buildScans({ imageUrl: '/api/attachment?path=a', localPath: 'attachments/img/a.jpg' }, [{ id: AT1, label: 'p1' }]);
    expect(scans.map((s) => [s.key, s.imageUrl, s.isDefault])).toEqual([
      ['legacy', '/api/attachment?path=a', true],
      [AT1, `/api/serve_attachment/${AT1}`, false],
    ]);
  });

  it('a legacy image without an attachment comes first; attachments only: the first is default', () => {
    const withLegacy = buildScans({ imageUrl: 'https://x/img.jpg' }, [{ id: AT1, local_path: 'attachments/img/a.jpg', label: 'p1' }]);
    expect(withLegacy.map((s) => [s.key, s.isDefault])).toEqual([['legacy', true], [AT1, false]]);
    const onlyAttachments = buildScans(null, [
      { id: AT1, local_path: 'attachments/img/a.jpg', label: 'p1' },
      { id: AT2, local_path: 'attachments/img/b.jpg', label: 'p2' },
    ]);
    expect(onlyAttachments.map((s) => s.isDefault)).toEqual([true, false]);
    expect(buildScans(null, [])).toEqual([]);
  });

  it('shows each scan its own regions; untagged regions on the default scan', () => {
    const scans = buildScans(null, [
      { id: AT1, local_path: 'a', label: 'p1' },
      { id: AT2, local_path: 'b', label: 'p2' },
    ]);
    const all = [region('REG-OLD'), region('REG-ONE', { attachment_id: AT1 }), region('REG-TWO', { attachment_id: AT2 })];
    expect(regionsForScan(all, scans[0]).map((r) => r.id)).toEqual(['REG-OLD', 'REG-ONE']);
    expect(regionsForScan(all, scans[1]).map((r) => r.id)).toEqual(['REG-TWO']);
  });

  it('merging an edit on one scan keeps the other scans and stamps new regions', () => {
    const scans = buildScans(null, [
      { id: AT1, local_path: 'a', label: 'p1' },
      { id: AT2, local_path: 'b', label: 'p2' },
    ]);
    const all = [region('REG-ONE', { attachment_id: AT1 }), region('REG-TWO', { attachment_id: AT2 })];
    // On scan 2: REG-TWO deleted, REG-NEW drawn.
    const merged = mergeScanRegions(all, scans[1], [region('REG-NEW')]);
    expect(merged.map((r) => [r.id, r.attachment_id])).toEqual([
      ['REG-ONE', AT1],
      ['REG-NEW', AT2],
    ]);
  });

  it('a move/resize keeps the region annotation, scan and provenance', () => {
    const before = [
      region('REG-ONE', {
        attachment_id: AT1,
        page: 2,
        attachment: { kind: 'transcription', text: 'Johann Rosenmeier' },
        created_by: { kind: 'agent', model: 'm', version: 'v', prompt_template_id: 'p' },
      }),
    ];
    const moved = region('REG-ONE', { shape: { kind: 'rectangle', x: 0.5, y: 0.5, w: 0.1, h: 0.1 }, created: 'later' });
    const [after] = withUpdatedShape(before, moved);
    expect(after).toMatchObject({
      attachment_id: AT1,
      page: 2,
      attachment: { kind: 'transcription', text: 'Johann Rosenmeier' },
      created: '2026-12-19T00:00:00.000Z',
      created_by: { kind: 'agent' },
      shape: { x: 0.5 },
    });
  });

  it('an external link is a scan only if it points at an image', () => {
    expect(looksLikeImageUrl('https://example.com/scan.jpg')).toBe(true);
    expect(looksLikeImageUrl('https://example.com/a/b.TIFF?x=1')).toBe(true);
    expect(looksLikeImageUrl('https://claude.ai/artifact/TNfzfUff7uXRgsxbCNJF51')).toBe(false);
    expect(looksLikeImageUrl('not a url')).toBe(false);
  });
});
