import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { MiniSources } from './MiniSources';

function renderWith(ui: React.ReactElement) {
  return render(
    <MemoryRouter>
      <ThemeProvider theme={theme}>{ui}</ThemeProvider>
    </MemoryRouter>,
  );
}

describe('MiniSources', () => {
  it('shows empty-state copy when no explicit backlinks exist', () => {
    renderWith(<MiniSources backlinks={[]} onJumpToEvidence={() => {}} />);
    expect(screen.getByText('No sources cite this person yet.')).toBeInTheDocument();
  });

  it('renders top-3 explicit-link sources, ignoring tag_match rows', () => {
    renderWith(
      <MiniSources
        backlinks={[
          {
            source_id: 'S-AAAA0000000000000000000001',
            link_kind: 'explicit',
            display_name: 'Parish register',
            source_tags: [],
            matched_tags: [],
          },
          {
            source_id: 'S-BBBB0000000000000000000002',
            link_kind: 'tag_match',
            display_name: 'Tag-matched source (should be excluded)',
            source_tags: ['x'],
            matched_tags: ['x'],
          },
          {
            source_id: 'S-CCCC0000000000000000000003',
            link_kind: 'explicit',
            display_name: 'Census 1901',
            source_tags: [],
            matched_tags: [],
          },
        ]}
        onJumpToEvidence={() => {}}
      />,
    );
    expect(screen.getByText('Parish register')).toBeInTheDocument();
    expect(screen.getByText('Census 1901')).toBeInTheDocument();
    expect(screen.queryByText('Tag-matched source (should be excluded)')).toBeNull();
  });

  it('fires onJumpToEvidence on CTA click', () => {
    const onJump = vi.fn();
    renderWith(<MiniSources backlinks={[]} onJumpToEvidence={onJump} />);
    fireEvent.click(screen.getByTestId('mini-sources-cta'));
    expect(onJump).toHaveBeenCalledTimes(1);
  });
});
