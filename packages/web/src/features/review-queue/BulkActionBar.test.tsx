import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { BulkActionBar } from './BulkActionBar';
import { useReviewQueueSelectionStore } from './use-review-queue-selection-store';

function withHandlers() {
  return {
    onApprove: vi.fn(),
    onReject: vi.fn(),
    onSpotCheck: vi.fn(),
    onClear: vi.fn(),
  };
}

describe('BulkActionBar (Story 7.5 AC3)', () => {
  beforeEach(() => {
    useReviewQueueSelectionStore.getState().clear();
  });

  afterEach(() => {
    useReviewQueueSelectionStore.getState().clear();
  });

  it('renders nothing when 0 rows selected', () => {
    const h = withHandlers();
    const { container } = render(<BulkActionBar {...h} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders with count + Approve/Reject when ≥ 1 selected; Spot-check hidden < 50', () => {
    const h = withHandlers();
    useReviewQueueSelectionStore.getState().setMany(['a', 'b', 'c'], true);
    render(<BulkActionBar {...h} />);
    expect(screen.getByRole('region', { name: /bulk action bar/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /approve all 3 selected/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /reject all 3 selected/i })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /spot-check/i })).toBeNull();
  });

  it('Story 27.7: without approve (viewer) Approve/Reject are hidden; Clear and Spot-check stay', () => {
    const h = withHandlers();
    useReviewQueueSelectionStore.getState().setMany(Array.from({ length: 50 }, (_, i) => `id${i}`), true);
    render(<BulkActionBar {...h} canDecide={false} />);
    expect(screen.queryByRole('button', { name: /approve all/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /reject all/i })).toBeNull();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /spot-check/i })).toBeTruthy();
  });

  it('shows Spot-check 30 at exactly 50 selected', () => {
    const h = withHandlers();
    const ids = Array.from({ length: 50 }, (_, i) => `id-${i}`);
    useReviewQueueSelectionStore.getState().setMany(ids, true);
    render(<BulkActionBar {...h} />);
    expect(screen.getByRole('button', { name: /spot-check/i })).toBeTruthy();
  });

  it('action buttons invoke the corresponding callbacks', () => {
    const h = withHandlers();
    const ids = Array.from({ length: 60 }, (_, i) => `id-${i}`);
    useReviewQueueSelectionStore.getState().setMany(ids, true);
    render(<BulkActionBar {...h} />);
    fireEvent.click(screen.getByRole('button', { name: /approve all/i }));
    expect(h.onApprove).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: /reject all/i }));
    expect(h.onReject).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: /spot-check/i }));
    expect(h.onSpotCheck).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: /clear/i }));
    expect(h.onClear).toHaveBeenCalledOnce();
  });
});
