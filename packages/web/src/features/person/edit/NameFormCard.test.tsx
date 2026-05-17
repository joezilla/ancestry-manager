import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../../../theme/rootlineTheme';
import { NameFormCard, type NameFormState } from './NameFormCard';
import type { Conclusion } from '../types';

function renderWith(ui: React.ReactElement) {
  return render(<ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>);
}

const VALID_CO_ID = 'CO-01HX5K3J9P0E2VKQ8M2NWNZA0X';

describe('NameFormCard (Story 12.5 AC2)', () => {
  it('renders existing name conclusion with name + form fields disabled', () => {
    const existing: Conclusion = {
      id: VALID_CO_ID,
      fact: 'name',
      value: 'Otto Reppot',
      surety: 'high',
      qualifiers: { form: 'maiden' },
    };
    const state: NameFormState = {
      kind: 'existing',
      conclusion: existing,
      preferred: true,
      reasoning: 'birth record',
      surety: 'high',
    };
    renderWith(
      <NameFormCard
        state={state}
        isOnlyForFact={false}
        onChange={() => {}}
        onDelete={() => {}}
      />,
    );
    const nameField = screen.getByLabelText(`name for ${VALID_CO_ID}`);
    expect(nameField).toBeDisabled();
    expect((nameField as HTMLInputElement).value).toBe('Otto Reppot');
  });

  it('renders draft state with editable name field', () => {
    const state: NameFormState = {
      kind: 'draft',
      draft: {
        draftId: 'd1',
        value: '',
        form: 'maiden',
        surety: 'medium',
        preferred: false,
        reasoning: '',
      },
    };
    const handleChange = vi.fn();
    renderWith(
      <NameFormCard
        state={state}
        isOnlyForFact={false}
        onChange={handleChange}
        onDelete={() => {}}
      />,
    );
    const nameField = screen.getByLabelText(/name for draft-d1/);
    expect(nameField).not.toBeDisabled();
    fireEvent.change(nameField, { target: { value: 'Maria' } });
    expect(handleChange).toHaveBeenCalled();
    const next = handleChange.mock.calls[0]?.[0] as NameFormState;
    expect(next.kind).toBe('draft');
    if (next.kind === 'draft') {
      expect(next.draft.value).toBe('Maria');
    }
  });

  it('toggling preferred on an existing conclusion fires onChange with new preferred bool', () => {
    const existing: Conclusion = {
      id: VALID_CO_ID,
      fact: 'name',
      value: 'Otto',
      surety: 'medium',
    };
    const state: NameFormState = {
      kind: 'existing',
      conclusion: existing,
      preferred: false,
      reasoning: '',
      surety: 'medium',
    };
    const handleChange = vi.fn();
    renderWith(
      <NameFormCard
        state={state}
        isOnlyForFact={false}
        onChange={handleChange}
        onDelete={() => {}}
      />,
    );
    fireEvent.click(screen.getByLabelText('mark as preferred'));
    expect(handleChange).toHaveBeenCalled();
    const next = handleChange.mock.calls[0]?.[0] as NameFormState;
    if (next.kind === 'existing') {
      expect(next.preferred).toBe(true);
    }
  });

  it('reasoning textarea is always editable (existing or draft)', () => {
    const existing: Conclusion = {
      id: VALID_CO_ID,
      fact: 'name',
      value: 'Otto',
      surety: 'medium',
    };
    const state: NameFormState = {
      kind: 'existing',
      conclusion: existing,
      preferred: false,
      reasoning: '',
      surety: 'medium',
    };
    const handleChange = vi.fn();
    renderWith(
      <NameFormCard
        state={state}
        isOnlyForFact={false}
        onChange={handleChange}
        onDelete={() => {}}
      />,
    );
    const textarea = screen.getByLabelText(`reasoning for ${VALID_CO_ID}`);
    fireEvent.change(textarea, { target: { value: 'updated reason' } });
    expect(handleChange).toHaveBeenCalled();
  });
});
