import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfirmDeleteDialog } from './ConfirmDeleteDialog';
import { AppDialog, useFullScreenDialog } from './AppDialog';
import { BulkRejectDialog } from '../features/review-queue/BulkRejectDialog';

/** ui-rules §4.4 — every dialog goes full screen below `sm`, through AppDialog (Story 35.13; 35.9 before). */
const realMatchMedia = window.matchMedia;
function widthIs(phone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: phone && /max-width: ?599\.9/.test(query),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}
afterEach(() => {
  window.matchMedia = realMatchMedia;
});

const paper = () => screen.getByRole('dialog').closest('.MuiDialog-paper') ?? screen.getByRole('dialog');
const qc = () => new QueryClient();

describe('full-screen dialogs on phones', () => {
  beforeEach(() => widthIs(true));

  it('AppDialog', () => {
    render(<AppDialog open>Hello</AppDialog>);
    expect(paper().className).toMatch(/MuiDialog-paperFullScreen/);
  });

  it('review 35.13: full screen from the first render on a phone (no centred flash)', () => {
    const seen: boolean[] = [];
    function Probe() {
      seen.push(useFullScreenDialog());
      return null;
    }
    render(<Probe />);
    expect(seen[0]).toBe(true);
  });

  it('AppDialog: an explicit fullScreen wins', () => {
    render(<AppDialog open fullScreen={false}>Hello</AppDialog>);
    expect(paper().className).not.toMatch(/MuiDialog-paperFullScreen/);
  });

  it('ConfirmDeleteDialog', () => {
    render(<ConfirmDeleteDialog title="Delete the snapshot “Before the Holm import”?" onClose={() => undefined} onConfirm={async () => undefined}>Gone.</ConfirmDeleteDialog>);
    expect(paper().className).toMatch(/MuiDialog-paperFullScreen/);
  });

  it('BulkRejectDialog', () => {
    render(
      <QueryClientProvider client={qc()}>
        <BulkRejectDialog open onClose={() => undefined} selectedIds={new Set(['01HX73REQ00000000000000ROW1'])} onSuccess={() => undefined} />
      </QueryClientProvider>,
    );
    expect(paper().className).toMatch(/MuiDialog-paperFullScreen/);
  });
});

describe('not full screen from sm up', () => {
  beforeEach(() => widthIs(false));
  it('AppDialog', () => {
    render(<AppDialog open>Hello</AppDialog>);
    expect(paper().className).not.toMatch(/MuiDialog-paperFullScreen/);
  });
  it('ConfirmDeleteDialog', () => {
    render(<ConfirmDeleteDialog title="Delete?" onClose={() => undefined} onConfirm={async () => undefined}>Gone.</ConfirmDeleteDialog>);
    expect(paper().className).not.toMatch(/MuiDialog-paperFullScreen/);
  });
});
