import { Box, Tooltip } from '@mui/material';
import type { RelationKind } from '../api/entities';
import { Icon } from './Icon';

/**
 * Story 12.6 AC5 — `<RelationKindPicker>`: 9-kind segmented control for
 * choosing a relation kind. Mirrors the design's `REL_KINDS` array
 * (PersonRelationshipsEdit.jsx:8-18).
 *
 * When `lockedTo` is supplied, only those kinds are interactive; the rest
 * render visually but are disabled. The primary edit sections (Parents,
 * Spouses, Children, Siblings) lock to a single-kind subset; the Extended
 * section either omits `lockedTo` (all 9 selectable) or locks to the 4
 * extended kinds (guardian/ward/godparent/godchild).
 */

export interface RelationKindOption {
  id: RelationKind;
  label: string;
  icon: string;
}

export const REL_KINDS: ReadonlyArray<RelationKindOption> = Object.freeze([
  { id: 'parent', label: 'Parent', icon: 'family_restroom' },
  { id: 'child', label: 'Child', icon: 'child_care' },
  { id: 'spouse', label: 'Spouse', icon: 'favorite' },
  { id: 'partner', label: 'Partner', icon: 'diversity_1' },
  { id: 'sibling', label: 'Sibling', icon: 'groups' },
  { id: 'guardian', label: 'Guardian', icon: 'shield_person' },
  { id: 'ward', label: 'Ward', icon: 'supervised_user_circle' },
  { id: 'godparent', label: 'Godparent', icon: 'church' },
  { id: 'godchild', label: 'Godchild', icon: 'water_drop' },
]);

export interface RelationKindPickerProps {
  value: RelationKind;
  onChange: (next: RelationKind) => void;
  /** When provided, only these kinds are interactive. */
  lockedTo?: ReadonlyArray<RelationKind>;
  /** Disables the whole control. Locked kinds remain visible but un-clickable. */
  disabled?: boolean;
}

export function RelationKindPicker({
  value,
  onChange,
  lockedTo,
  disabled = false,
}: RelationKindPickerProps) {
  return (
    <Box
      role="radiogroup"
      aria-label="Kind of relationship"
      data-testid="relation-kind-picker"
      sx={{
        display: 'inline-flex',
        flexWrap: 'wrap',
        gap: 0.75,
        p: 0.5,
        backgroundColor: 'var(--neutral-94)',
        borderRadius: 'var(--radius-md, 10px)',
        alignSelf: 'flex-start',
      }}
    >
      {REL_KINDS.map((k) => {
        const isActive = value === k.id;
        const isLocked = lockedTo !== undefined && !lockedTo.includes(k.id);
        const isClickable = !disabled && !isLocked;
        // Review patch (LOW-P16): single-tabstop roving-tabindex pattern
        // for radiogroup — only the active radio is tabbable. Arrow keys
        // (handled below) move focus across the unlocked siblings.
        const isTabbable = isClickable && isActive;
        function handleArrowKey(e: React.KeyboardEvent<HTMLDivElement>) {
          if (!isClickable) return;
          const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
          if (e.key !== 'ArrowRight' && e.key !== 'ArrowDown' && e.key !== 'ArrowLeft' && e.key !== 'ArrowUp') {
            return;
          }
          e.preventDefault();
          const unlocked = REL_KINDS.filter(
            (kk) => !disabled && (lockedTo === undefined || lockedTo.includes(kk.id)),
          );
          if (unlocked.length === 0) return;
          const myIdx = unlocked.findIndex((kk) => kk.id === k.id);
          const nextIdx = (myIdx + step + unlocked.length) % unlocked.length;
          const next = unlocked[nextIdx]!;
          onChange(next.id);
        }
        const button = (
          <Box
            role="radio"
            aria-checked={isActive}
            aria-disabled={!isClickable}
            tabIndex={isTabbable ? 0 : -1}
            onClick={() => {
              if (isClickable && !isActive) onChange(k.id);
            }}
            onKeyDown={(e) => {
              if (!isClickable) return;
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                if (!isActive) onChange(k.id);
                return;
              }
              handleArrowKey(e);
            }}
            data-testid={`relation-kind-${k.id}`}
            data-active={isActive ? 'true' : undefined}
            data-locked={isLocked ? 'true' : undefined}
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 0.5,
              px: 1.5,
              py: 0.75,
              borderRadius: 'var(--radius-sm, 8px)',
              fontSize: 12,
              fontWeight: 600,
              cursor: isClickable ? 'pointer' : 'not-allowed',
              color: isActive ? 'var(--primary-30)' : 'var(--fg-2)',
              backgroundColor: isActive ? 'var(--neutral-99)' : 'transparent',
              boxShadow: isActive ? 'var(--elev-1, 0 1px 2px rgba(0,0,0,0.08))' : 'none',
              opacity: isLocked ? 0.4 : 1,
              transition: 'all 120ms ease',
              '&:hover': isClickable
                ? { color: 'var(--fg-1)' }
                : undefined,
              '&:focus-visible': {
                outline: '2px solid var(--primary-40)',
                outlineOffset: '2px',
              },
            }}
          >
            <Icon name={k.icon} />
            {k.label}
          </Box>
        );
        if (isLocked) {
          return (
            <Tooltip
              key={k.id}
              title={`"${k.label}" belongs to a different section`}
              placement="top"
            >
              <span>{button}</span>
            </Tooltip>
          );
        }
        return <span key={k.id}>{button}</span>;
      })}
    </Box>
  );
}
