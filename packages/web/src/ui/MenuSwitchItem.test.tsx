import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MenuList } from '@mui/material';
import { MenuSwitchItem } from './MenuSwitchItem';

describe('MenuSwitchItem (Story 35.13)', () => {
  it('is a menuitemcheckbox that says its state; the row toggles', () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <MenuList>
        <MenuSwitchItem icon="dark_mode" label="Dark mode" checked={false} onToggle={onToggle} />
      </MenuList>,
    );
    const row = screen.getByRole('menuitemcheckbox', { name: 'Dark mode' });
    expect(row.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(row);
    expect(onToggle).toHaveBeenCalledTimes(1);
    rerender(
      <MenuList>
        <MenuSwitchItem icon="dark_mode" label="Dark mode" checked onToggle={onToggle} />
      </MenuList>,
    );
    expect(screen.getByRole('menuitemcheckbox', { name: 'Dark mode' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});
