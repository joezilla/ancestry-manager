import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ArtifactView } from './ArtifactView';
import type { ArtifactFrontmatter } from '../person/types';

/**
 * Story 14.5 — `ArtifactView` attachments-section rendering.
 *
 * Three branches:
 *   1. `attachments[]` non-empty → iterate via <AttachmentSlot> per ref.
 *   2. `attachments[]` empty but legacy `attachment_id` set → single <img>
 *      (pre-Story-13.2 migration fallback).
 *   3. both empty → "No attachments." italic small-text.
 */

const ARTIFACT_ID = 'AR-01HXARTIFACT0000000000ABCD';
const REQUEST_ID = '01HXARTIFACTTEST000000000000';
const AT_PRIMARY = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA01';
const AT_SECONDARY = 'AT-01HX5K3J9P0E2VKQ8M2NWNZA02';

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': REQUEST_ID,
    },
  });
}

function baseFrontmatter(overrides: Partial<ArtifactFrontmatter> = {}): ArtifactFrontmatter {
  return {
    id: ARTIFACT_ID,
    type: 'artifact',
    schema_version: 1,
    display_name: 'Family bible',
    description: 'Walsh family bible.',
    visibility: 'private',
    created: '2026-05-01T00:00:00.000Z',
    updated: '2026-05-01T00:00:00.000Z',
    created_by_kind: 'human',
    created_by_agent: null,
    ...overrides,
  };
}

function renderWith(children: ReactNode) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children: c }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>
      <MemoryRouter>{c}</MemoryRouter>
    </QueryClientProvider>
  );
  return render(<>{children}</>, { wrapper: Wrapper });
}

describe('ArtifactView — Attachments section (Story 14.5)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  let originalFetch: typeof globalThis.fetch;
  beforeEach(() => {
    originalFetch = globalThis.fetch;
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  function setupFetch(fm: ArtifactFrontmatter) {
    fetchSpy.mockImplementation((url: string) => {
      if (url.startsWith('/api/get_entity')) {
        // Return the AttachmentSlot's Attachment entity lookups too —
        // shape per packages/web/src/features/attachments/types.ts.
        if (url.includes(encodeURIComponent(AT_PRIMARY))) {
          // Review patch — use a kind whose AttachmentSlot renderer is the
          // actual content viewer (not the legacy img fallback row).
          // `doc` → AttachmentPDFViewer with data-testid="attachment-pdf-viewer".
          return Promise.resolve(
            jsonResponse({
              frontmatter: {
                id: AT_PRIMARY,
                type: 'attachment',
                kind: 'doc',
                mime: 'application/pdf',
                local_path: `attachments/doc/${AT_PRIMARY}-deed.pdf`,
                sha256: 'a'.repeat(64),
                size_bytes: 1024,
                original_filename: 'deed.pdf',
                extraction_status: 'not_applicable',
              },
              body: '',
            }),
          );
        }
        if (url.includes(encodeURIComponent(AT_SECONDARY))) {
          return Promise.resolve(
            jsonResponse({
              frontmatter: {
                id: AT_SECONDARY,
                type: 'attachment',
                kind: 'audio',
                mime: 'audio/mpeg',
                local_path: `attachments/audio/${AT_SECONDARY}-tape.mp3`,
                sha256: 'b'.repeat(64),
                size_bytes: 2048,
                original_filename: 'tape.mp3',
                extraction_status: 'not_applicable',
              },
              body: '',
            }),
          );
        }
        return Promise.resolve(jsonResponse({ frontmatter: fm, body: '' }));
      }
      if (url.startsWith('/api/get_backlinks')) {
        return Promise.resolve(jsonResponse({ backlinks: [] }));
      }
      return Promise.resolve(jsonResponse({}));
    });
  }

  it('renders one <AttachmentSlot> per attachments[] entry (ordered by role priority)', async () => {
    setupFetch(
      baseFrontmatter({
        attachments: [
          // intentionally out-of-priority order; sortByRolePriority should
          // surface primary_scan first.
          { attachment_id: AT_SECONDARY, role: 'audio_clip' },
          { attachment_id: AT_PRIMARY, role: 'primary_scan' },
        ],
      }),
    );
    renderWith(<ArtifactView id={ARTIFACT_ID} />);
    // Wait for the Attachments heading to render.
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /attachments/i, level: 2 })).toBeInTheDocument();
    });
    // Both attachment slots should be present.
    const slots = await screen.findAllByTestId('attachment-slot');
    expect(slots).toHaveLength(2);
    // First slot is the primary_scan (sortByRolePriority orders primary_scan
    // before audio_clip).
    expect(slots[0]?.getAttribute('data-attachment-id')).toBe(AT_PRIMARY);
    expect(slots[1]?.getAttribute('data-attachment-id')).toBe(AT_SECONDARY);
  });

  it('falls back to legacy <img> when attachments[] is empty and attachment_id is present', async () => {
    setupFetch(
      baseFrontmatter({
        attachment_id: '01HX-legacy-bible-cover.jpg',
      }),
    );
    renderWith(<ArtifactView id={ARTIFACT_ID} />);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /attachments/i, level: 2 })).toBeInTheDocument();
    });
    const legacyImg = await screen.findByTestId('artifact-attachments-legacy-img');
    expect(legacyImg.tagName).toBe('IMG');
    // The legacy fallback uses the path-route URL helper (Story 3.1
    // /api/attachment?path=…).
    expect(legacyImg.getAttribute('src')).toContain('01HX-legacy-bible-cover.jpg');
    // And no <AttachmentSlot> renders for the (empty) attachments[].
    expect(screen.queryByTestId('attachment-slot')).not.toBeInTheDocument();
  });

  it('Story 14.5 review patch (P6): rejects malformed legacy attachment_id (path traversal)', async () => {
    // Simulates an out-of-band YAML edit that planted a bad value. The
    // server's path-route would catch the actual fetch, but we shouldn't
    // even render a broken-image icon for tampered fields.
    setupFetch(
      baseFrontmatter({
        attachment_id: '../../../etc/passwd',
      }),
    );
    renderWith(<ArtifactView id={ARTIFACT_ID} />);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /attachments/i, level: 2 })).toBeInTheDocument();
    });
    expect(await screen.findByTestId('artifact-attachments-legacy-invalid')).toBeInTheDocument();
    expect(screen.queryByTestId('artifact-attachments-legacy-img')).not.toBeInTheDocument();
  });

  it('renders "No attachments." when both attachments[] and attachment_id are absent', async () => {
    setupFetch(baseFrontmatter());
    renderWith(<ArtifactView id={ARTIFACT_ID} />);
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /attachments/i, level: 2 })).toBeInTheDocument();
    });
    const empty = await screen.findByTestId('artifact-attachments-empty');
    expect(empty.textContent).toContain('No attachments.');
    expect(screen.queryByTestId('attachment-slot')).not.toBeInTheDocument();
    expect(screen.queryByTestId('artifact-attachments-legacy-img')).not.toBeInTheDocument();
  });
});
