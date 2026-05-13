import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ReviewQueueFilterBar } from './ReviewQueueFilterBar';
import { DEFAULT_FILTER, useReviewQueueFilterStore } from './use-review-queue-filter-store';

/**
 * Story 7.3 review patch P11 — direct UI→setter wiring tests for the
 * filter bar. AC10 called for `ReviewQueueFilterBar.test.tsx`; this file
 * fills that gap.
 *
 * Note: P9 debounce assertions use real timers + `waitFor` rather than
 * fake timers because RTL's `waitFor` polling depends on the event loop;
 * fake timers stall the polling loop indefinitely.
 */

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

describe('ReviewQueueFilterBar', () => {
  beforeEach(() => {
    useReviewQueueFilterStore.getState().reset();
  });

  it('toggling the "approved" chip extends the status array', () => {
    render(<ReviewQueueFilterBar />);
    const chip = screen.getByRole('button', { name: /toggle approved filter/i });
    fireEvent.click(chip);
    expect(useReviewQueueFilterStore.getState().filter.status).toEqual([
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
    expect(useReviewQueueFilterStore.getState().filter.status).toEqual(
      DEFAULT_FILTER.status,
    );
  });

  it('typing in Batch ID debounces the setter (P9)', async () => {
    render(<ReviewQueueFilterBar />);
    const input = screen.getByLabelText(/filter by batch id/i);
    fireEvent.change(input, { target: { value: '01HX73BATCH00000000000000A' } });
    // Setter has NOT fired immediately — local state holds the value but
    // the store is still empty.
    expect(useReviewQueueFilterStore.getState().filter.batchId).toBe('');
    // Wait past the 300ms debounce window.
    await sleep(350);
    await waitFor(() =>
      expect(useReviewQueueFilterStore.getState().filter.batchId).toBe(
        '01HX73BATCH00000000000000A',
      ),
    );
  });

  it('typing in AI peer debounces the setter (P9)', async () => {
    render(<ReviewQueueFilterBar />);
    const input = screen.getByLabelText(/filter by AI peer identity/i);
    fireEvent.change(input, { target: { value: 'claude' } });
    expect(useReviewQueueFilterStore.getState().filter.proposedByAgent).toBe('');
    await sleep(350);
    await waitFor(() =>
      expect(useReviewQueueFilterStore.getState().filter.proposedByAgent).toBe('claude'),
    );
  });

  it('selecting an Entity type updates the store', () => {
    render(<ReviewQueueFilterBar />);
    // Open the Entity type dropdown.
    const trigger = screen.getByLabelText('Entity type');
    fireEvent.mouseDown(trigger);
    const option = screen.getByRole('option', { name: 'source' });
    fireEvent.click(option);
    expect(useReviewQueueFilterStore.getState().filter.entityType).toBe('source');
  });

  it('selecting a Surety updates the store', () => {
    render(<ReviewQueueFilterBar />);
    const trigger = screen.getByLabelText('Surety');
    fireEvent.mouseDown(trigger);
    const option = screen.getByRole('option', { name: 'high' });
    fireEvent.click(option);
    expect(useReviewQueueFilterStore.getState().filter.surety).toBe('high');
  });

  it('"Clear all" resets the filter to DEFAULT', () => {
    // Set some non-default values first.
    useReviewQueueFilterStore.getState().setEntityType('source');
    useReviewQueueFilterStore.getState().setSurety('high');
    render(<ReviewQueueFilterBar />);
    const clear = screen.getByRole('button', { name: /clear all review queue filters/i });
    fireEvent.click(clear);
    expect(useReviewQueueFilterStore.getState().filter).toEqual(DEFAULT_FILTER);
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
