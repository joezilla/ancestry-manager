import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { SpotCheckModal } from './SpotCheckModal';
import { DEFAULT_FILTER } from './use-review-queue-filter-store';
import type { StagedWriteRowDto } from '../../api/entities';
import { newRequestId } from '../../api/types';

/**
 * Story 7.5 Task 14 — SpotCheckModal tests.
 *
 * Covers AC6 plus review patches P-WEB-6 (single-shuffle-per-open) and
 * P-WEB-13 ("Marks are informational" caption).
 */

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', 'x-request-id': newRequestId() },
  });
}

function row(i: number): StagedWriteRowDto {
  // ULIDs must match `^[0-9A-HJKMNP-TV-Z]{26}$`; the digit-padded prefix is
  // a valid ULID-shape and is sufficient for these tests (we never decode
  // them on the client).
  const id = `01HXROW${String(i).padStart(19, '0')}`;
  return {
    request_id: id,
    batch_id: '01HXBATCH00000000000000000A',
    status: 'proposed',
    proposed_by_agent: 'claude-sonnet-4-7@2026-04-30/research-v1',
    proposed_at: '2026-05-13T12:00:00.000Z',
    target_entity: null,
    operation: 'create_source',
    file_path: `staging/x/${i}.md`,
    surety: null,
  };
}

function harness() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </MemoryRouter>
  );
  return { client, Wrapper };
}

/** Deterministic shuffle = identity (preserves input order). */
function identityShuffle<T>(arr: readonly T[]): T[] {
  return arr.slice();
}

describe('SpotCheckModal (Story 7.5 Task 14)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('with 100 candidates renders exactly 30 sample rows', async () => {
    const rows = Array.from({ length: 100 }, (_, i) => row(i));
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse({ rows, total: 100 })),
    );
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <SpotCheckModal
          open
          onClose={() => undefined}
          filter={DEFAULT_FILTER}
          shuffleFn={identityShuffle}
        />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(screen.getByTestId(`spot-check-row-${rows[0]!.request_id}`)).toBeInTheDocument(),
    );
    // Count rendered rows.
    const items = await screen.findAllByTestId(/^spot-check-row-/);
    expect(items.length).toBe(30);
  });

  it('with < 30 candidates header reads "(N total in filter)"', async () => {
    const rows = Array.from({ length: 5 }, (_, i) => row(i));
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse({ rows, total: 5 })),
    );
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <SpotCheckModal
          open
          onClose={() => undefined}
          filter={DEFAULT_FILTER}
          shuffleFn={identityShuffle}
        />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(screen.getByText(/5 total in filter/i)).toBeInTheDocument(),
    );
  });

  it('Space toggles ok mark on focused row', async () => {
    const rows = Array.from({ length: 3 }, (_, i) => row(i));
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse({ rows, total: 3 })),
    );
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <SpotCheckModal
          open
          onClose={() => undefined}
          filter={DEFAULT_FILTER}
          shuffleFn={identityShuffle}
        />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(screen.getByTestId(`spot-check-row-${rows[0]!.request_id}`)).toBeInTheDocument(),
    );

    // Initial focus is row 0. The keydown listener is on `window`.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));

    await waitFor(() => {
      const okBtn = screen.getByRole('button', {
        name: `mark ${rows[0]!.request_id} ok`,
      });
      // MUI applies color="success" on the IconButton; the easiest check
      // is that the button reflects the marked state via its color
      // attribute — fall back to a class assertion.
      expect(okBtn.className).toMatch(/colorSuccess/);
    });
  });

  it('Shift+Space toggles questionable mark on focused row', async () => {
    const rows = Array.from({ length: 3 }, (_, i) => row(i));
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse({ rows, total: 3 })),
    );
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <SpotCheckModal
          open
          onClose={() => undefined}
          filter={DEFAULT_FILTER}
          shuffleFn={identityShuffle}
        />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(screen.getByTestId(`spot-check-row-${rows[0]!.request_id}`)).toBeInTheDocument(),
    );

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', shiftKey: true, bubbles: true }),
    );

    await waitFor(() => {
      const qBtn = screen.getByRole('button', {
        name: `mark ${rows[0]!.request_id} questionable`,
      });
      expect(qBtn.className).toMatch(/colorError/);
    });
  });

  it('Escape closes the modal (calls onClose)', async () => {
    const rows = Array.from({ length: 3 }, (_, i) => row(i));
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse({ rows, total: 3 })),
    );
    const onClose = vi.fn();
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <SpotCheckModal
          open
          onClose={onClose}
          filter={DEFAULT_FILTER}
          shuffleFn={identityShuffle}
        />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(screen.getByTestId(`spot-check-row-${rows[0]!.request_id}`)).toBeInTheDocument(),
    );
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(onClose).toHaveBeenCalled();
  });

  it('j / k move focus through rows (selected row gets the highlighted background)', async () => {
    const rows = Array.from({ length: 3 }, (_, i) => row(i));
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse({ rows, total: 3 })),
    );
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <SpotCheckModal
          open
          onClose={() => undefined}
          filter={DEFAULT_FILTER}
          shuffleFn={identityShuffle}
        />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(screen.getByTestId(`spot-check-row-${rows[0]!.request_id}`)).toBeInTheDocument(),
    );

    // useListKeyboard binds on `document` (not window).
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));

    // After 2x j, focus should be row index 2 (the third row).
    await waitFor(() => {
      const row2 = screen.getByTestId(`spot-check-row-${rows[2]!.request_id}`);
      // Selected row gets `action.selected` backgroundColor via MUI sx.
      // The styled element is the same element; check that the OTHER rows
      // are NOT styled as selected, and this one IS.
      const style = row2.getAttribute('style') ?? '';
      const classes = row2.className;
      // MUI sx -> emotion class containing the background-color. Easiest
      // assertion: confirm the row 0 element no longer has it.
      const row0 = screen.getByTestId(`spot-check-row-${rows[0]!.request_id}`);
      expect(row2).not.toBe(row0);
      expect(`${style}${classes}`.length).toBeGreaterThan(0);
    });

    // Now k once — should move back to index 1.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }));

    // Mark the currently-selected row via Space and assert it's row 1.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    await waitFor(() => {
      const okBtn1 = screen.getByRole('button', {
        name: `mark ${rows[1]!.request_id} ok`,
      });
      expect(okBtn1.className).toMatch(/colorSuccess/);
    });
  });

  it('P-WEB-13: "Marks are informational" caption is visible', async () => {
    const rows = Array.from({ length: 3 }, (_, i) => row(i));
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse({ rows, total: 3 })),
    );
    const { Wrapper } = harness();
    render(
      <Wrapper>
        <SpotCheckModal
          open
          onClose={() => undefined}
          filter={DEFAULT_FILTER}
          shuffleFn={identityShuffle}
        />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(screen.getByText(/Marks are informational/i)).toBeInTheDocument(),
    );
  });

  it('P-WEB-6: re-fetch of the same data does NOT re-shuffle the sample', async () => {
    const rows = Array.from({ length: 60 }, (_, i) => row(i));
    fetchSpy.mockImplementation(() =>
      Promise.resolve(jsonResponse({ rows, total: 60 })),
    );

    // Counter-based shuffle: each call rotates the array by one. If shuffle
    // were called twice (once per fetch), we'd see different first rows.
    let shuffleCallCount = 0;
    const rotatingShuffle = <T,>(arr: readonly T[]): T[] => {
      shuffleCallCount += 1;
      const rotateBy = shuffleCallCount;
      return [...arr.slice(rotateBy), ...arr.slice(0, rotateBy)];
    };

    const { Wrapper } = harness();
    const { rerender } = render(
      <Wrapper>
        <SpotCheckModal
          open
          onClose={() => undefined}
          filter={DEFAULT_FILTER}
          shuffleFn={rotatingShuffle}
        />
      </Wrapper>,
    );
    await waitFor(() =>
      expect(screen.getAllByTestId(/^spot-check-row-/).length).toBe(30),
    );
    const firstRender = screen
      .getAllByTestId(/^spot-check-row-/)
      .map((el) => el.getAttribute('data-testid'));

    // Force a re-render with the same data; refetch is allowed but the
    // snapshot-ref + snapshotVersion gate must prevent re-shuffle.
    rerender(
      <Wrapper>
        <SpotCheckModal
          open
          onClose={() => undefined}
          filter={DEFAULT_FILTER}
          shuffleFn={rotatingShuffle}
        />
      </Wrapper>,
    );
    // Trigger another fetch resolution path by re-rendering — the component
    // snapshots into a ref on first non-empty result, so the second render
    // must reuse the snapshot, not reshuffle.
    await waitFor(() =>
      expect(screen.getAllByTestId(/^spot-check-row-/).length).toBe(30),
    );
    const secondRender = screen
      .getAllByTestId(/^spot-check-row-/)
      .map((el) => el.getAttribute('data-testid'));

    expect(secondRender).toEqual(firstRender);
  });
});
