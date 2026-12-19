import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  RegionAnnotator,
  annotationToRegion,
  newRegionId,
  regionToAnnotation,
} from './RegionAnnotator';
import type { ImageAnnotation } from '@annotorious/react';
import type { Region } from '../person/types';

/**
 * Story 3.2 tests cover what's testable in jsdom:
 *   - Read-only SVG overlay rendering (regions render at normalized coords)
 *   - Region ↔ ImageAnnotation converters (round-trip + edge cases)
 *   - newRegionId grammar
 *
 * The annotate-mode interactive surface (drag-to-draw, keyboard nav, the
 * Annotorious canvas/SVG event pipeline) is documented as a MANUAL gate in
 * the Dev Agent Record — jsdom cannot exercise that path reliably.
 */

function rect(id: string, x: number, y: number, w: number, h: number): Region {
  return {
    id,
    shape: { kind: 'rectangle', x, y, w, h },
    created: '2026-05-12T08:00:00.000Z',
    created_by: { kind: 'human' },
  };
}

const REG_A = 'REG-01HXREGN0000000000000AAAAB';
const REG_B = 'REG-01HXREGN0000000000000BBBBC';

describe('RegionAnnotator read-only overlay', () => {
  it('renders the image with the requested alt text', () => {
    render(
      <RegionAnnotator
        imageUrl="/api/attachment?path=attachments/img/test.jpg"
        alt="Test scan"
        regions={[]}
        annotateMode={false}
        onChange={() => {}}
      />,
    );
    const img = screen.getByAltText('Test scan');
    expect(img).toBeInTheDocument();
  });

  it('renders an SVG rect per region in read-only mode', () => {
    const { container } = render(
      <RegionAnnotator
        imageUrl="/api/attachment?path=x.jpg"
        alt="x"
        regions={[rect(REG_A, 0.1, 0.1, 0.2, 0.3), rect(REG_B, 0.5, 0.5, 0.1, 0.1)]}
        annotateMode={false}
        onChange={() => {}}
      />,
    );
    const groups = container.querySelectorAll('g[data-region-id]');
    expect(groups).toHaveLength(2);
    const ids = Array.from(groups).map((g) => g.getAttribute('data-region-id'));
    expect(ids).toContain(REG_A);
    expect(ids).toContain(REG_B);
  });

  it('renders truncated REG-id labels next to each region', () => {
    render(
      <RegionAnnotator
        imageUrl="/api/attachment?path=x.jpg"
        alt="x"
        regions={[rect(REG_A, 0.1, 0.1, 0.2, 0.3)]}
        annotateMode={false}
        onChange={() => {}}
      />,
    );
    // First 10 chars: "REG-01HXRE"
    expect(screen.getByText('REG-01HXRE')).toBeInTheDocument();
  });

  it('renders an aria-label that announces region count', () => {
    const { container } = render(
      <RegionAnnotator
        imageUrl="/api/attachment?path=x.jpg"
        alt="x"
        regions={[rect(REG_A, 0, 0, 0.1, 0.1)]}
        annotateMode={false}
        onChange={() => {}}
      />,
    );
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('aria-label')).toBe('1 region on this image');
  });

  it('uses plural "regions" for 0 or >1', () => {
    const { container, rerender } = render(
      <RegionAnnotator
        imageUrl="/api/attachment?path=x.jpg"
        alt="x"
        regions={[]}
        annotateMode={false}
        onChange={() => {}}
      />,
    );
    expect(container.querySelector('svg')?.getAttribute('aria-label')).toBe('0 regions on this image');
    rerender(
      <RegionAnnotator
        imageUrl="/api/attachment?path=x.jpg"
        alt="x"
        regions={[rect(REG_A, 0, 0, 0.1, 0.1), rect(REG_B, 0.5, 0.5, 0.1, 0.1)]}
        annotateMode={false}
        onChange={() => {}}
      />,
    );
    expect(container.querySelector('svg')?.getAttribute('aria-label')).toBe('2 regions on this image');
  });

  // Story 3.2 review P12: polygon regions (post-v0.5 UI support) — read-only
  // overlay surfaces them in aria-label + a visible caption so they don't
  // silently disappear.
  it('P12: surfaces unsupported polygon regions in aria-label + caption', () => {
    const polygon = {
      id: 'REG-01HXREGN0000000000000POLYG',
      // Cast: polygon shape is schema-valid but UI doesn't render it yet.
      shape: { kind: 'polygon' as const, points: [{ x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 0, y: 0.5 }] },
      created: '2026-05-12T08:00:00.000Z',
      created_by: { kind: 'human' as const },
    };
    const { container, getByText } = render(
      <RegionAnnotator
        imageUrl="/api/attachment?path=x.jpg"
        alt="x"
        regions={[
          rect(REG_A, 0, 0, 0.1, 0.1),
          polygon as unknown as import('../person/types').Region,
        ]}
        annotateMode={false}
        onChange={() => {}}
      />,
    );
    const aria = container.querySelector('svg')?.getAttribute('aria-label') ?? '';
    expect(aria).toContain('2 regions');
    expect(aria).toContain('1 polygon');
    expect(getByText(/unsupported region/)).toBeInTheDocument();
  });

  // Story 3.2 review P7: broken image surfaces a recoverable placeholder.
  it('P7: surfaces a placeholder when the image fails to load', async () => {
    const { container, findByRole } = render(
      <RegionAnnotator
        imageUrl="/api/attachment?path=broken.jpg"
        alt="x"
        regions={[]}
        annotateMode={false}
        onChange={() => {}}
      />,
    );
    const img = container.querySelector('img')!;
    img.dispatchEvent(new Event('error'));
    const alert = await findByRole('alert');
    expect(alert.textContent).toMatch(/Could not load image/);
  });

  // Story 3.2 review P7: external URLs get referrerPolicy=no-referrer.
  it('P7: external image URLs get referrerPolicy=no-referrer', () => {
    const { container } = render(
      <RegionAnnotator
        imageUrl="https://ancestry.com/scan.jpg"
        alt="x"
        regions={[]}
        annotateMode={false}
        onChange={() => {}}
      />,
    );
    const img = container.querySelector('img')!;
    expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
  });

  // Story 3.2 review P7: local /api/attachment URLs do NOT need the policy.
  it('P7: local /api/attachment URLs do not set referrerPolicy', () => {
    const { container } = render(
      <RegionAnnotator
        imageUrl="/api/attachment?path=attachments/img/test.jpg"
        alt="x"
        regions={[]}
        annotateMode={false}
        onChange={() => {}}
      />,
    );
    const img = container.querySelector('img')!;
    expect(img.getAttribute('referrerpolicy')).toBeNull();
  });

  // Story 3.2 review P8: SVG preserveAspectRatio matches image objectFit:contain.
  // Story 20.5 follow-up: the SVG box IS the image box (never letterboxed),
  // so the 0..1 viewBox must stretch to it. `xMidYMid meet` (the original P8)
  // fitted a centred square and misplaced regions on non-square scans.
  it('SVG overlay stretches its 0..1 viewBox to the image box (preserveAspectRatio="none")', () => {
    const { container } = render(
      <RegionAnnotator
        imageUrl="/api/attachment?path=x.jpg"
        alt="x"
        regions={[rect(REG_A, 0, 0, 0.1, 0.1)]}
        annotateMode={false}
        onChange={() => {}}
      />,
    );
    const svg = container.querySelector('svg');
    expect(svg?.getAttribute('preserveAspectRatio')).toBe('none');
  });

  it('region labels are HTML positioned at the region corner (so they do not stretch)', () => {
    const { container } = render(
      <RegionAnnotator
        imageUrl="/api/attachment?path=x.jpg"
        alt="x"
        regions={[rect(REG_A, 0.25, 0.5, 0.1, 0.1)]}
        annotateMode={false}
        onChange={() => {}}
      />,
    );
    expect(container.querySelector('svg text')).toBeNull();
    const label = Array.from(container.querySelectorAll('span')).find((el) => el.textContent === REG_A.slice(0, 10));
    expect(label).toBeDefined();
    expect((label as HTMLElement).style.left || getComputedStyle(label as HTMLElement).left).toBe('25%');
  });
});

describe('newRegionId', () => {
  it('matches the REG-<26-char ULID> grammar', () => {
    expect(newRegionId()).toMatch(/^REG-[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('produces unique ids on consecutive calls', () => {
    const set = new Set<string>();
    for (let i = 0; i < 50; i += 1) set.add(newRegionId());
    expect(set.size).toBe(50);
  });
});

describe('regionToAnnotation', () => {
  it('returns null for non-rectangle shapes', () => {
    // Cast a polygon-shaped region in to confirm the bridge rejects it.
    const polygon = {
      id: REG_A,
      shape: { kind: 'polygon' as const, points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] },
      created: '2026-05-12T08:00:00.000Z',
      created_by: { kind: 'human' as const },
    };
    expect(
      regionToAnnotation(polygon as unknown as Region, { naturalWidth: 1000, naturalHeight: 1000 }),
    ).toBeNull();
  });

  it('converts a normalized rectangle to pixel-space ImageAnnotation', () => {
    const a = regionToAnnotation(rect(REG_A, 0.1, 0.1, 0.2, 0.3), {
      naturalWidth: 1000,
      naturalHeight: 1500,
    });
    expect(a).not.toBeNull();
    expect(a!.id).toBe(REG_A);
    const sel = a!.target.selector as { type: string; geometry: { x: number; y: number; w: number; h: number } };
    expect(sel.type).toBe('RECTANGLE');
    expect(sel.geometry.x).toBeCloseTo(100, 6);
    expect(sel.geometry.y).toBeCloseTo(150, 6);
    expect(sel.geometry.w).toBeCloseTo(200, 6);
    expect(sel.geometry.h).toBeCloseTo(450, 6);
  });
});

describe('annotationToRegion', () => {
  function makeAnnotation(id: string, x: number, y: number, w: number, h: number): ImageAnnotation {
    return {
      id,
      bodies: [],
      target: {
        annotation: id,
        selector: {
          type: 'RECTANGLE',
          geometry: { x, y, w, h, bounds: { minX: x, minY: y, maxX: x + w, maxY: y + h } },
        },
      },
    } as unknown as ImageAnnotation;
  }

  it('converts a pixel-space ImageAnnotation back to a normalized region', () => {
    const region = annotationToRegion(
      makeAnnotation(REG_A, 100, 150, 200, 450),
      { naturalWidth: 1000, naturalHeight: 1500 },
    );
    expect(region).not.toBeNull();
    expect(region!.id).toBe(REG_A);
    expect(region!.shape.kind).toBe('rectangle');
    if (region!.shape.kind === 'rectangle') {
      expect(region!.shape.x).toBeCloseTo(0.1, 10);
      expect(region!.shape.y).toBeCloseTo(0.1, 10);
      expect(region!.shape.w).toBeCloseTo(0.2, 10);
      expect(region!.shape.h).toBeCloseTo(0.3, 10);
    }
  });

  it('mints a REG-<ULID> when the Annotorious id is not REG-prefixed', () => {
    const region = annotationToRegion(
      makeAnnotation('not-a-reg-id', 0, 0, 100, 100),
      { naturalWidth: 1000, naturalHeight: 1000 },
    );
    expect(region).not.toBeNull();
    expect(region!.id).toMatch(/^REG-[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('returns null for non-rectangle selectors', () => {
    const polyAnnotation = {
      id: REG_A,
      bodies: [],
      target: {
        annotation: REG_A,
        selector: { type: 'POLYGON', geometry: { points: [] } },
      },
    } as unknown as ImageAnnotation;
    expect(
      annotationToRegion(polyAnnotation, { naturalWidth: 1000, naturalHeight: 1000 }),
    ).toBeNull();
  });

  it('round-trips region → annotation → region without coordinate drift', () => {
    const original = rect(REG_A, 0.123, 0.456, 0.345, 0.234);
    const dims = { naturalWidth: 1000, naturalHeight: 1500 };
    const annotation = regionToAnnotation(original, dims)!;
    const back = annotationToRegion(annotation, dims)!;
    expect(back.id).toBe(original.id);
    if (back.shape.kind === 'rectangle' && original.shape.kind === 'rectangle') {
      expect(back.shape.x).toBeCloseTo(original.shape.x, 6);
      expect(back.shape.y).toBeCloseTo(original.shape.y, 6);
      expect(back.shape.w).toBeCloseTo(original.shape.w, 6);
      expect(back.shape.h).toBeCloseTo(original.shape.h, 6);
    }
  });
});
