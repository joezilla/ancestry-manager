import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { InboxBulkToolbar } from './InboxBulkToolbar';
import type { InboxItem } from './use-inbox-upload-queue';

/**
 * Story 6.3 — bulk-tag toolbar tests.
 */

function makeItem(o: Partial<InboxItem> & { id: string }): InboxItem {
  return {
    id: o.id,
    file: new File([new Uint8Array(4)], `${o.id}.jpg`, { type: 'image/jpeg' }),
    status: 'staged',
    tags: o.tags,
  } as InboxItem;
}

function renderToolbar(selectedItems: InboxItem[], onApply = vi.fn(), onClear = vi.fn()) {
  return {
    onApply,
    onClear,
    ...render(
      <ThemeProvider theme={theme}>
        <InboxBulkToolbar selectedItems={selectedItems} onApply={onApply} onClear={onClear} />
      </ThemeProvider>,
    ),
  };
}

describe('InboxBulkToolbar (Story 6.3)', () => {
  it('shows the selected count', () => {
    renderToolbar([makeItem({ id: '1' }), makeItem({ id: '2' }), makeItem({ id: '3' })]);
    expect(screen.getByText(/3 selected/)).toBeTruthy();
  });

  it('Apply is disabled when no tags are queued', () => {
    renderToolbar([makeItem({ id: '1' })]);
    const apply = screen.getByRole('button', { name: /^Apply$/ });
    expect(apply.hasAttribute('disabled')).toBe(true);
  });

  it('"Add tag" popover commits a tag on Enter and exposes the chip', async () => {
    renderToolbar([makeItem({ id: '1' })]);
    fireEvent.click(screen.getByRole('button', { name: /Add tag/i }));
    const input = await screen.findByPlaceholderText(/place:cologne/i);
    fireEvent.change(input, { target: { value: 'place:cologne' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByText('+place:cologne')).toBeTruthy();
  });

  it('Apply fires onApply with the queued adds', async () => {
    const onApply = vi.fn().mockResolvedValue(undefined);
    renderToolbar([makeItem({ id: '1' }), makeItem({ id: '2' })], onApply);
    // Add a new tag.
    fireEvent.click(screen.getByRole('button', { name: /Add tag/i }));
    const input = await screen.findByPlaceholderText(/place:cologne/i);
    fireEvent.change(input, { target: { value: 'trip-2026' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    // Close the Add popover so Apply is reachable.
    fireEvent.keyDown(input, { key: 'Escape' });
    // Apply.
    fireEvent.click(screen.getByRole('button', { name: /^Apply$/ }));
    expect(onApply).toHaveBeenCalledWith(['trip-2026'], []);
  });

  it('"Remove tag" popover only shows the intersection of selected items\' tags', async () => {
    // Item 1: cologne + 1900. Item 2: cologne + trip. Intersection: cologne.
    renderToolbar([
      makeItem({ id: '1', tags: ['cologne', '1900'] }),
      makeItem({ id: '2', tags: ['cologne', 'trip'] }),
    ]);
    fireEvent.click(screen.getByRole('button', { name: /Remove tag/i }));
    const popoverContent = await screen.findByText(
      /Tags shared by all selected items/i,
    );
    // Only 'cologne' should be a chip; '1900' and 'trip' should not.
    expect(screen.queryByText('cologne')).toBeTruthy();
    expect(screen.queryByText('1900')).toBeNull();
    expect(screen.queryByText('trip')).toBeNull();
    void popoverContent;
  });

  it('Cancel clears the working draft without calling onApply', async () => {
    const onApply = vi.fn().mockResolvedValue(undefined);
    renderToolbar([makeItem({ id: '1' })], onApply);
    fireEvent.click(screen.getByRole('button', { name: /Add tag/i }));
    const input = await screen.findByPlaceholderText(/place:cologne/i);
    fireEvent.change(input, { target: { value: 'about-to-cancel' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByText('+about-to-cancel')).toBeTruthy();
    // Close the Add popover so the Cancel button is reachable.
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/ }));
    expect(screen.queryByText('+about-to-cancel')).toBeNull();
    expect(onApply).not.toHaveBeenCalled();
  });

  it('"Clear selection" fires onClear', () => {
    const onClear = vi.fn();
    renderToolbar([makeItem({ id: '1' })], undefined, onClear);
    fireEvent.click(screen.getByRole('button', { name: /Clear selection/i }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
