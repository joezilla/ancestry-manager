import { Box, Tooltip } from '@mui/material';
import type { ChangeStatus } from '../api/diff';
import { useBranchStatus, useChangeStatus } from '../branch/branch-status';
import { useShowBranchMarkers } from '../preferences/preferences-store';
import type { ChangePlace } from '../branch/branch-words';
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
  /** Show the full phrase ("New on this branch") as the text (the tree's quick view). */
  long?: boolean;
  /**
   * Standing alone (not inside a link or button, e.g. a record page's title):
   * a tab stop, so the tooltip opens from the keyboard. Inside a row the phrase
   * is part of the row's accessible name instead (a tab stop there would be nested).
   */
  focusable?: boolean;
  /**
   * Show it whatever the preference and the viewed branch say: a screen that
   * lists a branch's changes on purpose (the Changed view, History).
   */
  force?: boolean;
  /** The words for where the change is, when not the viewed branch's (History's page of another branch). */
  place?: ChangePlace;
  /**
   * Inside a row that navigates on a tap (a list row, a search option): no
   * tooltip on touch, so a tap opens the row and nothing lingers over the next
   * view. The phrase is in the row's accessible name.
   */
  inRow?: boolean;
  testId?: string | undefined;
}

export interface ChangeMarkerOptions {
  force?: boolean | undefined;
  place?: ChangePlace | undefined;
}

/** What the viewed branch did to a record, with its phrase, or null (main, snapshot, preference off, unchanged). */
export function useChangeMarker(id: string | null | undefined, kind?: ChangeStatus, opts: ChangeMarkerOptions = {}): { status: ChangeStatus; phrase: string } | null {
  const { active, place } = useBranchStatus();
  const fromMap = useChangeStatus(id);
  const show = useShowBranchMarkers();
  const status = kind ?? fromMap;
  if (!status || (!opts.force && (!active || !show))) return null;
  return { status, phrase: `${CHANGE_MARK_STYLES[status].word} ${opts.place ?? place}` };
}

/** The lower-case phrase for a label that carries on ("Anna Keller, new on this branch"). */
export const phraseInLabel = (phrase: string): string => phrase.charAt(0).toLowerCase() + phrase.slice(1);

export function ChangeMark({ id, iconOnly = false, kind, long = false, focusable = false, force = false, place: placeWords, inRow = false, testId }: ChangeMarkProps) {
  const marker = useChangeMarker(id, kind, { force, place: placeWords });
  if (!marker) return null;
  const { status, phrase } = marker;
  const s = CHANGE_MARK_STYLES[status];
  const place = phrase.slice(s.word.length + 1);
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
    '&:focus-visible': { outline: '2px solid var(--accent)', outlineOffset: 2 },
  } as const;
  const tabIndex = focusable && !inRow ? 0 : undefined;
  // The host's icon rules (a search option's grey icons) must not recolour the mark.
  const icon = <Icon name={s.icon} filled style={{ fontSize: 14, color: 'inherit' }} />;
  const tid = testId ?? `change-mark-${id}`;
  if (long) {
    return (
      <Box component="span" sx={sx} data-testid={tid} data-kind={status}>
        {icon}
        {phrase}
      </Box>
    );
  }
  return (
    <Tooltip title={phrase} describeChild={!iconOnly} enterTouchDelay={0} disableTouchListener={inRow}>
      {iconOnly ? (
        <Box
          component="span"
          role="img"
          aria-label={phrase}
          tabIndex={tabIndex}
          sx={sx}
          data-testid={tid}
          data-kind={status}
        >
          {icon}
        </Box>
      ) : (
        <Box component="span" sx={sx} tabIndex={tabIndex} data-testid={tid} data-kind={status}>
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
