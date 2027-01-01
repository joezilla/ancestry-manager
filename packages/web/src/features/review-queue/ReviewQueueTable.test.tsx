import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ReviewQueueTable } from './ReviewQueueTable';
import { useReviewQueueSelectionStore } from './use-review-queue-selection-store';
import type { StagedWriteRowDto } from '../../api/entities';

/**
 * Story 7.5 — checkbox column + tri-state header (AC1).
 */

function row(i: number): StagedWriteRowDto {
  return {
    request_id: `01HXROW${String(i).padStart(20, '0')}`,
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

function renderTable(rows: StagedWriteRowDto[]) {
  return render(
    <MemoryRouter>
      <ReviewQueueTable rows={rows} />
    </MemoryRouter>,
  );
}

describe('ReviewQueueTable selection column (Story 7.5 AC1)', () => {
  beforeEach(() => {
    useReviewQueueSelectionStore.getState().clear();
  });

  afterEach(() => {
    useReviewQueueSelectionStore.getState().clear();
  });

  it('renders a leading checkbox column + a row checkbox per row with descriptive aria-labels', () => {
    const rows = [row(1), row(2), row(3)];
    renderTable(rows);
    expect(screen.getByRole('checkbox', { name: /select all rows on this page/i })).toBeTruthy();
    for (const r of rows) {
      expect(
        screen.getByRole('checkbox', { name: `select staged write ${r.request_id}` }),
      ).toBeTruthy();
    }
  });

  it('header is unchecked when no rows selected', () => {
    renderTable([row(1), row(2)]);
    const header = screen.getByRole('checkbox', {
      name: /select all rows on this page/i,
    }) as HTMLInputElement;
    expect(header.checked).toBe(false);
    expect(header.getAttribute('data-indeterminate') === 'true').toBe(false);
  });

  it('header is indeterminate when SOME rows selected', () => {
    const rs = [row(1), row(2)];
    renderTable(rs);
    fireEvent.click(
      screen.getByRole('checkbox', { name: `select staged write ${rs[0]!.request_id}` }),
    );
    const header = screen.getByRole('checkbox', {
      name: /select all rows on this page/i,
    }) as HTMLInputElement;
    // MUI sets `data-indeterminate="true"` on the underlying input when
    // indeterminate.
    expect(header.dataset.indeterminate).toBe('true');
  });

  it('header is checked when ALL rows on the page selected', () => {
    const rs = [row(1), row(2)];
    renderTable(rs);
    for (const r of rs) {
      fireEvent.click(
        screen.getByRole('checkbox', { name: `select staged write ${r.request_id}` }),
      );
    }
    const header = screen.getByRole('checkbox', {
      name: /select all rows on this page/i,
    }) as HTMLInputElement;
    expect(header.checked).toBe(true);
  });

  it('clicking the header when fully checked deselects every row on the page', () => {
    const rs = [row(1), row(2), row(3)];
    renderTable(rs);
    // Click each row checkbox to select via the UI (triggers React updates).
    for (const r of rs) {
      fireEvent.click(
        screen.getByRole('checkbox', { name: `select staged write ${r.request_id}` }),
      );
    }
    const header = screen.getByRole('checkbox', {
      name: /select all rows on this page/i,
    }) as HTMLInputElement;
    expect(header.checked).toBe(true);
    fireEvent.click(header);
    expect(useReviewQueueSelectionStore.getState().selectedIds.size).toBe(0);
  });

  it('clicking a row checkbox toggles its membership in the selection store', () => {
    const rs = [row(1)];
    renderTable(rs);
    const id = rs[0]!.request_id;
    fireEvent.click(screen.getByRole('checkbox', { name: `select staged write ${id}` }));
    expect(useReviewQueueSelectionStore.getState().selectedIds.has(id)).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: `select staged write ${id}` }));
    expect(useReviewQueueSelectionStore.getState().selectedIds.has(id)).toBe(false);
  });
});

/** Rootline 2.0, Story 32.5 — below `sm` the table becomes a list of cards (docs/ui/ui-rules.md §4.4). */
describe('ReviewQueueTable on phones', () => {
  const realMatchMedia = window.matchMedia;
  beforeEach(() => {
    useReviewQueueSelectionStore.getState().clear?.();
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width: 599.98px'),
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });

  it('shows one card per proposal: the change in words, its target, a checkbox and the ID control; no table', () => {
    const rows = [{ ...row(1), operation: 'update_person_metadata', target_entity: 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X', target_name: 'Karl Brandt' }];
    renderTable(rows);
    expect(screen.queryByRole('table')).toBeNull();
    const card = screen.getByTestId(`review-card-${rows[0]!.request_id}`);
    expect(card).toHaveTextContent('Change person details');
    expect(card).toHaveTextContent('Karl Brandt');
    fireEvent.click(screen.getByRole('checkbox', { name: `select staged write ${rows[0]!.request_id}` }));
    expect(useReviewQueueSelectionStore.getState().selectedIds.has(rows[0]!.request_id)).toBe(true);
    expect(screen.getByRole('button', { name: `Copy ID ${rows[0]!.request_id}` })).toBeInTheDocument();
  });
});

/** Story 35.9 (ui-rules §5) — icons through <Icon>, no text arrows. */
describe('ReviewQueueTable open link', () => {
  it('reads "Open" with a Material Symbol, no text arrow', () => {
    renderTable([row(1)]);
    const link = screen.getByRole('link', { name: `open staged write ${row(1).request_id} for review` });
    expect(link.textContent).not.toMatch(/→/);
    expect(link.querySelector('.material-symbols-rounded')?.textContent).toBe('arrow_forward');
  });
});
