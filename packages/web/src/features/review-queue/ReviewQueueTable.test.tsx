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
