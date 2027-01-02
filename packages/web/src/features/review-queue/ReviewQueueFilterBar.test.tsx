import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import type { ReactElement } from 'react';
import { ReviewQueueFilterBar } from './ReviewQueueFilterBar';
import { DEFAULT_FILTER, type ReviewQueueFilter } from './review-queue-filter';
import { useReviewQueueFilter } from './use-review-queue-filter';

/** Story 35.13 — the bar is controlled; the page's URL-backed filter drives it here. */
let current: ReviewQueueFilter = DEFAULT_FILTER;
let search = '';
function Page() {
  const { filter, setFilter, reset } = useReviewQueueFilter();
  current = filter;
  search = useLocation().search;
  return <ReviewQueueFilterBar filter={filter} onChange={setFilter} onReset={reset} />;
}
function render(_el: ReactElement, url = '/review-queue') {
  return rtlRender(
    <MemoryRouter initialEntries={[url]}>
      <Page />
    </MemoryRouter>,
  );
}
const state = () => ({ filter: current });

/**
 * Story 7.3 review patch P11 — direct UI→setter wiring tests for the
 * filter bar. AC10 called for `ReviewQueueFilterBar.test.tsx`; this file
 * fills that gap.
 *
 * Story 35.15: the 300 ms debounce runs on fake timers, advanced inside
 * `act` and asserted synchronously (no `waitFor`, which would poll a stalled
 * clock), so the checks hold however slow the machine is.
 */

/** Fake timers for one test; advance them inside act so React flushes the update. */
const fakeClock = () => vi.useFakeTimers();
const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
afterEach(() => vi.useRealTimers());

describe('ReviewQueueFilterBar', () => {
  it('toggling the "approved" chip extends the status array', () => {
    render(<ReviewQueueFilterBar />);
    const chip = screen.getByRole('button', { name: /toggle approved filter/i });
    fireEvent.click(chip);
    expect(state().filter.status).toEqual([
      'proposed',
      'approved',
    ]);
  });

  it('unselecting the last status chip restores DEFAULT (P2)', () => {
    // Default = ['proposed']. Click 'proposed' to remove it.
    render(<ReviewQueueFilterBar />);
    const proposedChip = screen.getByRole('button', { name: /toggle proposed filter/i });
    fireEvent.click(proposedChip);
    // Status should NOT be empty — should be restored to default.
    expect(state().filter.status).toEqual(
      DEFAULT_FILTER.status,
    );
  });

  it('typing in Batch ID debounces the setter (P9)', () => {
    fakeClock();
    render(<ReviewQueueFilterBar />);
    const input = screen.getByLabelText(/filter by batch id/i);
    fireEvent.change(input, { target: { value: '01HX73BATCH00000000000000A' } });
    // Setter has NOT fired immediately — local state holds the value but
    // the filter is still empty, and stays so until the 300 ms window ends.
    expect(state().filter.batchId).toBe('');
    advance(299);
    expect(state().filter.batchId).toBe('');
    advance(1);
    expect(state().filter.batchId).toBe('01HX73BATCH00000000000000A');
  });

  it('typing in AI peer debounces the setter (P9)', () => {
    fakeClock();
    render(<ReviewQueueFilterBar />);
    const input = screen.getByLabelText(/filter by AI peer identity/i);
    fireEvent.change(input, { target: { value: 'claude' } });
    expect(state().filter.proposedByAgent).toBe('');
    advance(299);
    expect(state().filter.proposedByAgent).toBe('');
    advance(1);
    expect(state().filter.proposedByAgent).toBe('claude');
  });

  it('selecting an Entity type updates the store', () => {
    render(<ReviewQueueFilterBar />);
    // Open the Entity type dropdown.
    const trigger = screen.getByLabelText('Entity type');
    fireEvent.mouseDown(trigger);
    const option = screen.getByRole('option', { name: 'source' });
    fireEvent.click(option);
    expect(state().filter.entityType).toBe('source');
  });

  it('selecting a Surety updates the store', () => {
    render(<ReviewQueueFilterBar />);
    const trigger = screen.getByLabelText('Surety');
    fireEvent.mouseDown(trigger);
    const option = screen.getByRole('option', { name: 'high' });
    fireEvent.click(option);
    expect(state().filter.surety).toBe('high');
  });

  it('"Clear all" resets the filter to DEFAULT', () => {
    // Start from non-default values in the URL.
    render(<ReviewQueueFilterBar />, '/review-queue?entity_type=source&surety=high&page=3');
    expect(current.entityType).toBe('source');
    const clear = screen.getByRole('button', { name: /clear all review queue filters/i });
    fireEvent.click(clear);
    expect(state().filter).toEqual(DEFAULT_FILTER);
    expect(search).toBe('');
  });

  it('story 35.13: a filter change writes the URL and goes back to page 1', () => {
    render(<ReviewQueueFilterBar />, '/review-queue?page=4');
    fireEvent.click(screen.getByRole('button', { name: /toggle approved filter/i }));
    expect(search).toBe('?status=proposed%2Capproved');
  });

  it('story 35.13: other parameters (the viewed branch) are kept', () => {
    render(<ReviewQueueFilterBar />, '/review-queue?branch=dev&surety=high');
    fireEvent.click(screen.getByRole('button', { name: /clear all review queue filters/i }));
    expect(search).toBe('?branch=dev');
  });

  it('renders all 3 status chips with the default `proposed` filled', () => {
    render(<ReviewQueueFilterBar />);
    const region = screen.getByRole('region', { name: /review queue filters/i });
    expect(within(region).getByRole('button', { name: /toggle proposed filter/i })).toBeTruthy();
    expect(within(region).getByRole('button', { name: /toggle approved filter/i })).toBeTruthy();
    expect(within(region).getByRole('button', { name: /toggle rejected filter/i })).toBeTruthy();
    // 'proposed' is aria-pressed since it's in the default filter.
    expect(
      within(region)
        .getByRole('button', { name: /toggle proposed filter/i })
        .getAttribute('aria-pressed'),
    ).toBe('true');
  });
});

describe('review 35.13 fixes', () => {
  it('Clear all within the debounce drops the typed Batch ID instead of bringing it back', () => {
    fakeClock();
    render(<ReviewQueueFilterBar />, '/review-queue?surety=high');
    const input = screen.getByLabelText(/filter by batch id/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: /clear all review queue filters/i }));
    expect(input.value).toBe('');
    advance(1_000); // well past the debounce window
    expect(state().filter.batchId).toBe('');
    expect(search).toBe('');
  });

  it('values that parse to defaults leave the URL once (replace); the branch stays', async () => {
    render(<ReviewQueueFilterBar />, '/review-queue?branch=dev&surety=bogus&entity_type=x&status=foo&page=abc&batch_id=B1');
    await waitFor(() => expect(search).toBe('?branch=dev&batch_id=B1'));
    expect(state().filter).toEqual({ ...DEFAULT_FILTER, batchId: 'B1' });
  });

  it('paging keeps the same filter object (effects keyed on it do not fire)', () => {
    const seen: ReviewQueueFilter[] = [];
    let go: (p: number) => void = () => undefined;
    function Pager() {
      const { filter, setPage } = useReviewQueueFilter();
      seen.push(filter);
      go = setPage;
      return null;
    }
    rtlRender(
      <MemoryRouter initialEntries={['/review-queue?surety=high']}>
        <Pager />
      </MemoryRouter>,
    );
    act(() => go(2));
    act(() => go(3));
    expect(new Set(seen).size).toBe(1);
  });
});
