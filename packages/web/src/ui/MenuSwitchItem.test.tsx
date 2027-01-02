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

  it('review 35.13: its icon is an <Icon> (Material Symbols, hidden from assistive tech) and React warns about nothing', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <MenuList>
        <MenuSwitchItem icon="dark_mode" label="Dark mode" checked onToggle={() => undefined} />
      </MenuList>,
    );
    const icon = screen.getByText('dark_mode');
    expect(icon.className).toContain('material-symbols-rounded');
    expect(icon.className).toContain('sh-menu-i');
    expect(icon.getAttribute('aria-hidden')).toBe('true');
    expect(error).not.toHaveBeenCalled();
    error.mockRestore();
  });
});

