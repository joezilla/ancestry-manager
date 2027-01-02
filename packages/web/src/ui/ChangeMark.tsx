import { Box, Tooltip } from '@mui/material';
import type { ChangeStatus } from '../api/diff';
import { useBranchStatus, useChangeStatus } from '../branch/branch-status';
import { useShowBranchMarkers } from '../preferences/preferences-store';
import { Icon } from './Icon';

/**
 * A record's branch marker: what the viewed branch did to it (New, Changed,
 * Deleted), as a small chip of icon and word. Colour is never alone: each kind
 * has its own icon shape and word, and the full phrase for the branch kind
 * ("New on this hypothesis") is the tooltip and, for the icon-only variant,
 * the accessible name. Renders nothing for a record the branch didn't change,
 * on main or a snapshot, and while "Show branch markers" is off.
 */
/** Read by screen readers, not shown. */
const visuallyHidden = { border: 0, clip: 'rect(0 0 0 0)', height: '1px', margin: '-1px', overflow: 'hidden', padding: 0, position: 'absolute', whiteSpace: 'nowrap', width: '1px' } as const;

export interface ChangeMarkStyle {
  icon: string;
  word: string;
  /** Ground and ink tokens (both pass 4.5:1 in light and dark; ChangeMark.test.ts). */
  ground: string;
  ink: string;
}

export const CHANGE_MARK_STYLES: Readonly<Record<ChangeStatus, ChangeMarkStyle>> = {
  added: { icon: 'add_circle', word: 'New', ground: '--success-container', ink: '--accent' },
  modified: { icon: 'edit', word: 'Changed', ground: '--info-container', ink: '--info' },
  deleted: { icon: 'remove_circle', word: 'Deleted', ground: '--error-container', ink: '--error' },
};

export interface ChangeMarkProps {
  /** The record. */
  id: string;
  /** Icon only (tight rows, phones), named by its phrase. */
  iconOnly?: boolean;
  /** Show this kind instead of the map's (a "Deleted on this branch" list knows it already). */
  kind?: ChangeStatus;
  testId?: string;
}

export function ChangeMark({ id, iconOnly = false, kind, testId }: ChangeMarkProps) {
  const { active, place } = useBranchStatus();
  const fromMap = useChangeStatus(id);
  const show = useShowBranchMarkers();
  const status = kind ?? fromMap;
  if (!active || !show || !status) return null;
  const s = CHANGE_MARK_STYLES[status];
  const phrase = `${s.word} ${place}`;
  const sx = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '2px',
    boxSizing: 'border-box',
    height: 20,
    flexShrink: 0,
    borderRadius: 'var(--radius-full)',
    backgroundColor: `var(${s.ground})`,
    color: `var(${s.ink})`,
    fontSize: 11,
    fontWeight: 600,
    lineHeight: 1,
    whiteSpace: 'nowrap',
    ...(iconOnly ? { width: 20, justifyContent: 'center', px: 0 } : { pl: '4px', pr: '7px' }),
  } as const;
  const icon = <Icon name={s.icon} filled style={{ fontSize: 14 }} />;
  return (
    <Tooltip title={phrase} describeChild={!iconOnly}>
      {iconOnly ? (
        <Box component="span" role="img" aria-label={phrase} sx={sx} data-testid={testId ?? `change-mark-${id}`} data-kind={status}>
          {icon}
        </Box>
      ) : (
        <Box component="span" sx={sx} data-testid={testId ?? `change-mark-${id}`} data-kind={status}>
          {icon}
          {s.word}
          <Box component="span" sx={visuallyHidden}>
            {` ${place}`}
          </Box>
        </Box>
      )}
    </Tooltip>
  );
}
