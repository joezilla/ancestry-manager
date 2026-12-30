import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IdCopy } from './IdCopy';
import { operationLabel, recordType, unknownLabel } from './record-labels';

vi.mock('./copy-text', () => ({ copyText: vi.fn(() => Promise.resolve(true)) }));
import { copyText } from './copy-text';

/** Rootline 2.0, Story 32.4 — the ID one click away, never the label (docs/ui/ui-rules.md §3). */
describe('IdCopy', () => {
  it('copies the ID on click, says so, and doesn’t trigger the surrounding link', async () => {
    const onParent = vi.fn();
    render(
      <a href="/x" onClick={onParent}>
        Karl Brandt <IdCopy id="P-01HX5K3J9P0E2VKQ8M2NWNZA0X" />
      </a>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Copy ID P-01HX5K3J9P0E2VKQ8M2NWNZA0X' }));
    expect(copyText).toHaveBeenCalledWith('P-01HX5K3J9P0E2VKQ8M2NWNZA0X');
    expect(onParent).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Copied P-01HX5K3J9P0E2VKQ8M2NWNZA0X' }),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByText('P-01HX5K3J9P0E2VKQ8M2NWNZA0X')).toBeNull(); // not printed on the page
  });
});

describe('record labels', () => {
  it('names the record type from the ID prefix, longest prefix first', () => {
    expect(recordType('P-1')).toBe('person');
    expect(recordType('PL-1')).toBe('place');
    expect(recordType('AT-1')).toBe('attachment');
    expect(recordType('AR-1')).toBe('artifact');
    expect(recordType('XX-1')).toBe('record');
    expect(unknownLabel('S-1')).toBe('Unknown source');
  });

  it('puts operations into plain words; unknown ones are made readable', () => {
    expect(operationLabel('update_person_metadata')).toBe('Change person details');
    expect(operationLabel('create_source')).toBe('New source');
    expect(operationLabel('frobnicate_widget')).toBe('Frobnicate widget');
  });
});
