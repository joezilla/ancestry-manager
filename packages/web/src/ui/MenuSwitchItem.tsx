import { MenuItem, Switch } from '@mui/material';

/**
 * Story 35.13 — a menu row that turns a setting on or off (Dark mode): a
 * `menuitemcheckbox` with its Material Symbol, the label and a switch that is
 * only a picture (the row is the control, so the switch is hidden from
 * assistive tech and out of the tab order).
 */
export function MenuSwitchItem({ icon, label, checked, onToggle, testId }: { icon: string; label: string; checked: boolean; onToggle: () => void; testId?: string }) {
  return (
    <MenuItem onClick={onToggle} role="menuitemcheckbox" aria-checked={checked} data-testid={testId}>
      <span className="material-symbols-rounded sh-menu-i" aria-hidden="true">
        {icon}
      </span>
      {label}
      <Switch size="small" checked={checked} tabIndex={-1} sx={{ ml: 'auto' }} slotProps={{ input: { 'aria-hidden': true } }} />
    </MenuItem>
  );
}
