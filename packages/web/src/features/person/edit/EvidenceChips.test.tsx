import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../../../theme/rootlineTheme';
import { EvidenceChips } from './EvidenceChips';

function renderWith(ui: React.ReactElement) {
  return render(<ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>);
}

describe('EvidenceChips (Story 12.6)', () => {
  it('renders empty state when evidenceRefs is []', () => {
    renderWith(<EvidenceChips evidenceRefs={[]} />);
    expect(screen.getByTestId('evidence-chips-empty')).toBeInTheDocument();
    expect(screen.getByText('No evidence cited')).toBeInTheDocument();
  });

  it('renders one chip per evidence ref', () => {
    const refs = [
      'S-01HX5K3J9P0E2VKQ8M2NWNZA0X#EV-01HX5K3J9P0E2VKQ8M2NWNZA0Y',
      'S-01HX5K3J9P0E2VKQ8M2NWNZA0Z#EV-01HX5K3J9P0E2VKQ8M2NWNZA1A',
    ];
    renderWith(<EvidenceChips evidenceRefs={refs} />);
    const chips = screen.getAllByTestId('evidence-chip');
    expect(chips).toHaveLength(2);
    expect(chips[0]!.getAttribute('data-ref')).toBe(refs[0]);
  });
});
