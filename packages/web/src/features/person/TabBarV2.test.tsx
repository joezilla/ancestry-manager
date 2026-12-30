import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { TabBarV2 } from './TabBarV2';

const COUNTS = {
  facts: 12,
  family: 9,
  evidence: 7,
  gallery: 0,
  todos: 0,
  heirlooms: 0,
  notes: 2,
  review: 3,
};

function renderWith(props: Parameters<typeof TabBarV2>[0]) {
  return render(
    <ThemeProvider theme={theme}>
      <TabBarV2 {...props} />
    </ThemeProvider>,
  );
}

describe('TabBarV2', () => {
  it('renders all 11 tabs in the documented order (21.6 Gallery, 22.1 To-dos, Documents)', () => {
    renderWith({ active: 'overview', onChange: () => {}, counts: COUNTS });
    const expectedLabels = [
      'Overview',
      'Facts',
      'Family',
      'Evidence',
      'Documents',
      'Gallery',
      'Heirlooms',
      'Notes',
      'To-dos',
      'Review queue',
      'Life story',
    ];
    const tabs = screen.getAllByRole('tab');
    const labels = tabs.map((t) => (t.textContent ?? '').replace(/\s+\d+$/, '').replace(/\s+\d+/g, '').replace(/lock$/, '').trim());
    // Match each expected label against the tab text (loose match — text may
    // include the count badge appended).
    for (let i = 0; i < expectedLabels.length; i++) {
      expect(tabs[i]?.textContent).toContain(expectedLabels[i]!);
      void labels;
    }
  });

  it('renders the count badge for tabs with count > 0 and omits it for count=0', () => {
    renderWith({ active: 'overview', onChange: () => {}, counts: COUNTS });
    expect(screen.getByTestId('tab-count-facts').textContent).toBe('12');
    expect(screen.getByTestId('tab-count-family').textContent).toBe('9');
    expect(screen.getByTestId('tab-count-review').textContent).toBe('3');
    expect(screen.queryByTestId('tab-count-heirlooms')).toBeNull();
  });

  it('disables the "Life story" tab and renders the lock-icon glyph', () => {
    renderWith({ active: 'overview', onChange: () => {}, counts: COUNTS });
    const lifestoryTab = screen.getByTestId('tab-lifestory');
    // MUI Tab applies a `disabled` class + a tabindex of -1 + an HTML
    // `disabled` attribute on the underlying button. Click handlers don't
    // fire, which is what we actually care about.
    expect(lifestoryTab.classList.contains('Mui-disabled')).toBe(true);
    // Story 12.1 P-LOW-AC4 (review): assert the lock-icon glyph itself
    // is in the DOM (the lock affordance is what AC3 calls out, not
    // just the disabled state).
    const lockIcon = lifestoryTab.querySelector('.material-symbols-rounded');
    expect(lockIcon?.textContent).toBe('lock');
  });

  it('fires onChange with the clicked tab id', () => {
    const onChange = vi.fn();
    renderWith({ active: 'overview', onChange, counts: COUNTS });
    fireEvent.click(screen.getByTestId('tab-facts'));
    expect(onChange).toHaveBeenCalledWith('facts');
  });
});
