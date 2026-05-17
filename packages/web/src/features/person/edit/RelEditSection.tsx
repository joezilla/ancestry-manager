import { Box, Button, Typography } from '@mui/material';
import type { RelationKind } from '../../../api/entities';
import { Icon } from '../../../ui';
import { EditSection } from './EditSection';
import {
  RelationEditCard,
  type RelationCardState,
} from './RelationEditCard';

/**
 * Story 12.6 — `<RelEditSection>`: per-section wrapper that composes
 * `<EditSection>` chrome with a list of `<RelationEditCard>`s + per-section
 * Add button + empty-state placeholder.
 *
 * The section is responsible for ordering/filtering its cards (the page
 * passes only the relations that match this section's kind whitelist).
 */

export interface RelEditSectionProps {
  icon: string;
  title: string;
  subtitle?: string;
  /** Cards belonging to this section (already filtered by kind). */
  cards: RelationCardState[];
  focalPersonId: string;
  /** Locks the per-card RelationKindPicker; omit for the Extended section. */
  kindLockedTo?: ReadonlyArray<RelationKind>;
  /** Singular noun for the Add CTA (e.g., "parent", "spouse"). */
  addCtaNoun: string;
  excludePersonIds?: string[];
  onAdd: () => void;
  onUpdateCard: (index: number, next: RelationCardState) => void;
  onDeleteCard: (index: number) => void;
}

export function RelEditSection({
  icon,
  title,
  subtitle,
  cards,
  focalPersonId,
  kindLockedTo,
  addCtaNoun,
  excludePersonIds,
  onAdd,
  onUpdateCard,
  onDeleteCard,
}: RelEditSectionProps) {
  return (
    <EditSection
      icon={icon}
      title={title}
      {...(subtitle !== undefined ? { subtitle } : {})}
      action={
        <Button
          size="small"
          variant="text"
          startIcon={<Icon name="person_add" />}
          onClick={onAdd}
          data-testid={`rel-edit-add-${addCtaNoun}`}
        >
          Add
        </Button>
      }
      testId={`rel-edit-section-${addCtaNoun}`}
    >
      {cards.length === 0 ? (
        <Box
          data-testid={`rel-edit-empty-${addCtaNoun}`}
          sx={{
            border: '1px dashed var(--border-2, var(--border-1))',
            borderRadius: 'var(--radius-md, 14px)',
            p: 3.5,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 1,
            textAlign: 'center',
          }}
        >
          {/* Review patch (LOW-P25): decorative icon — hide from
              screen readers (otherwise SR reads the literal Material
              Symbols ligature like "family_restroom"). */}
          <Box component="span" aria-hidden="true" sx={{ display: 'inline-flex' }}>
            <Icon name={icon} />
          </Box>
          <Typography variant="body2" sx={{ color: 'var(--fg-3)', maxWidth: 320 }}>
            None recorded yet. Add the first one to start building this part of the
            family.
          </Typography>
          <Button
            variant="contained"
            startIcon={<Icon name="person_add" />}
            onClick={onAdd}
            data-testid={`rel-edit-empty-add-${addCtaNoun}`}
            sx={{
              mt: 0.5,
              borderRadius: 999,
              backgroundColor: 'var(--primary-40)',
              '&:hover': { backgroundColor: 'var(--primary-30)' },
            }}
          >
            Add a {addCtaNoun}
          </Button>
        </Box>
      ) : (
        cards.map((card, idx) => (
          <RelationEditCard
            key={card.kind === 'draft' ? `draft-${card.draftId}` : `existing-${card.relationIndex}`}
            state={card}
            focalPersonId={focalPersonId}
            {...(kindLockedTo !== undefined ? { kindLockedTo } : {})}
            {...(excludePersonIds !== undefined ? { excludePersonIds } : {})}
            onChange={(next) => onUpdateCard(idx, next)}
            onDelete={() => onDeleteCard(idx)}
          />
        ))
      )}
    </EditSection>
  );
}
