import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

/** Story 35.5 — the "New artifact" dialog mints AR- ids (it minted A- before). Invented ids only. */
const mutateAsync = vi.fn(async () => ({ data: { request_id: '01KS0000000000000000000RQ1' } }));
vi.mock('./use-create-artifact', () => ({
  useCreateArtifact: () => ({ mutateAsync, isPending: false, isError: false, error: null }),
}));
vi.mock('./PersonPicker', () => ({
  PersonPicker: ({ onChange }: { onChange: (id: string) => void }) => (
    <button type="button" onClick={() => onChange('P-01KS00000000000000000000P1')}>
      pick custodian
    </button>
  ),
}));

import { CreateArtifactDialog } from './CreateArtifactDialog';

describe('CreateArtifactDialog', () => {
  it('mints an AR-<ULID> artifact id and navigates to it', async () => {
    const onCreated = vi.fn();
    render(<CreateArtifactDialog open onClose={() => {}} onCreated={onCreated} />);
    fireEvent.change(screen.getByLabelText(/^Description/), { target: { value: 'Reppot pocket watch' } });
    fireEvent.click(screen.getByText('pick custodian'));
    fireEvent.click(screen.getByRole('button', { name: 'save artifact' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    const id = onCreated.mock.calls[0]![0] as string;
    expect(id).toMatch(/^AR-[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({ args: expect.objectContaining({ artifact_id: id }) }));
  });
});
