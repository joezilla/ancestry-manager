import { Box, Typography } from '@mui/material';
import { Icon } from '../../../ui';

/**
 * Story 12.6 — `<ProvenanceFooter>`: displays provenance for a relation
 * card (created/updated timestamps + agent/human marker).
 *
 * Per-relation provenance is a schema gap in v0.5 — the canonical
 * `Person.relations[]` entries do NOT carry per-relation
 * `created`/`updated`/`created_by`/`updated_by` fields (relations are
 * sub-entities of Person, not full entities with their own provenance).
 *
 * For v0.5, this component accepts the Person-level frontmatter
 * timestamps as a coarse fallback. When the schema grows per-relation
 * provenance (future story), the prop shape stays the same.
 */

export interface ProvenanceFooterProps {
  created: string;
  updated: string;
  createdByKind?: 'human' | 'agent';
  createdByAgent?: string | null;
}

export function ProvenanceFooter({
  created,
  updated,
  createdByKind,
  createdByAgent,
}: ProvenanceFooterProps) {
  const createdDate = formatDate(created);
  const updatedDate = formatDate(updated);
  const sameTimestamp = created === updated;
  return (
    <Box
      data-testid="provenance-footer"
      sx={{
        display: 'flex',
        gap: 1.5,
        alignItems: 'center',
        flexWrap: 'wrap',
        fontSize: 11,
        color: 'var(--fg-3)',
        fontFamily: 'var(--font-mono, monospace)',
      }}
    >
      <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
        {/* Review patch (LOW-P18): don't mismatch the icon and the label.
            If the kind is agent but the agent name is missing, label as
            "unknown agent" — not "human". */}
        <Icon name={createdByKind === 'agent' ? 'auto_awesome' : 'person'} />
        {createdByKind === 'agent'
          ? createdByAgent ?? 'unknown agent'
          : 'human'}
      </Box>
      <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
        <Icon name="add_circle" />
        {createdDate}
      </Box>
      {!sameTimestamp && (
        <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
          <Icon name="edit" />
          <Typography component="span" variant="caption" sx={{ fontFamily: 'inherit' }}>
            updated {updatedDate}
          </Typography>
        </Box>
      )}
    </Box>
  );
}

function formatDate(iso: string): string {
  // Review patch (LOW-P26): validate before parsing so empty strings
  // don't silently render as "1970-01-01" (the epoch fallback that
  // `new Date('')` returns).
  if (typeof iso !== 'string' || iso.length === 0) return '—';
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return iso;
  try {
    return new Date(t).toISOString().slice(0, 10);
  } catch {
    return iso;
  }
}
