import { Avatar, Box, Card, Tooltip, Typography } from '@mui/material';
import { EntityLink, Icon, SuretyMeter } from '../../ui';
import { usePersonName } from '../source/use-person-name';
import { usePersonLifespan } from './use-person-lifespan';
import { useAsymmetricCheck } from './use-asymmetric-check';
import type { PersonFrontmatter } from './types';

/**
 * Story 12.3 — FamilyCard.
 *
 * Renders one related person reference inside the FamilyTab. Each card:
 *   - 36×36 avatar (initials from resolved usePersonName).
 *   - Role kicker (overline, the relation kind capitalized).
 *   - EntityLink to the other person's detail page.
 *   - Lifespan via usePersonLifespan (shared ['person', id] cache).
 *   - Qualifier line ({start_time} — {end_time}) when present.
 *   - SuretyMeter (5-bar), citation count chip, asymmetric warning chip
 *     (via useAsymmetricCheck), AI-staged badge, merge-candidate warning.
 */

type Relation = NonNullable<PersonFrontmatter['relations']>[number];

export interface FamilyCardProps {
  relation: Relation;
  focalPersonId: string;
  /** When the OTHER person appears in focal's candidate_merge_with[], render the merge chip. */
  isMergeCandidate: boolean;
}

function initials(name: string | null | undefined, fallback: string): string {
  const text = name ?? fallback;
  const parts = text.trim().split(/\s+/);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.charAt(0).toUpperCase();
  return `${parts[0]!.charAt(0)}${parts[parts.length - 1]!.charAt(0)}`.toUpperCase();
}

function formatQualifier(q: Relation['qualifiers']): string | null {
  if (!q) return null;
  const start = q.start_time?.trim();
  const end = q.end_time?.trim();
  if (start && end) return `${start} — ${end}`;
  if (start) return `from ${start}`;
  if (end) return `to ${end}`;
  return null;
}

function isAiStaged(r: Relation): boolean {
  // The local Relation type doesn't carry created_by, but the wire shape
  // may include it on AI-proposed relations. Read defensively.
  const cb = (r as unknown as { created_by?: { kind?: string } }).created_by;
  return cb?.kind === 'agent';
}

export function FamilyCard({ relation, focalPersonId, isMergeCandidate }: FamilyCardProps) {
  const name = usePersonName(relation.other_id);
  const lifespan = usePersonLifespan(relation.other_id);
  const asymmetric = useAsymmetricCheck(focalPersonId, relation.other_id, relation.kind);
  const aiStaged = isAiStaged(relation);
  const qualifier = formatQualifier(relation.qualifiers);
  const citationCount = relation.evidence_refs?.length ?? 0;

  return (
    <Card
      variant="outlined"
      data-testid={`family-card-${relation.other_id}-${relation.kind}`}
      data-asymmetric={asymmetric === 'asymmetric' ? 'true' : undefined}
      data-ai-staged={aiStaged ? 'true' : undefined}
      data-merge-candidate={isMergeCandidate ? 'true' : undefined}
      sx={{ p: 1.5, display: 'flex', flexDirection: 'column', gap: 0.75 }}
    >
      {/* Avatar + name + role kicker */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Avatar
          sx={{
            width: 36,
            height: 36,
            fontSize: 14,
            backgroundColor: 'var(--primary-95)',
            color: 'var(--primary-30)',
          }}
        >
          {initials(name, relation.other_id)}
        </Avatar>
        <Box sx={{ minWidth: 0, flex: 1 }}>
          <Typography
            variant="overline"
            sx={{ display: 'block', color: 'var(--fg-3)', lineHeight: 1 }}
          >
            {relation.kind}
          </Typography>
          {/* The card's title: 16 px (body-lg), explicit rather than inherited. */}
          <Typography variant="body1" component="div" sx={{ fontWeight: 500, lineHeight: 1.35 }}>
            <EntityLink id={relation.other_id} displayName={name} />
          </Typography>
        </Box>
      </Box>

      {/* Lifespan + qualifier */}
      {(lifespan || qualifier) && (
        <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, flexWrap: 'wrap' }}>
          {lifespan && (
            <Typography
              component="span"
              sx={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-body-sm)', color: 'var(--fg-2)' }}
            >
              {lifespan}
            </Typography>
          )}
          {qualifier && (
            <Typography
              component="span"
              sx={{ fontSize: 'var(--text-body-sm)', color: 'var(--secondary-40)' }}
            >
              {qualifier}
            </Typography>
          )}
        </Box>
      )}

      {/* Surety + citation count + warning chips */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        <SuretyMeter surety={relation.surety} />
        {citationCount > 0 && (
          <Tooltip title={`${citationCount} cited evidence`}>
            <Box
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 0.25,
                px: 0.75,
                py: 0.25,
                borderRadius: 999,
                backgroundColor: 'var(--neutral-94)',
                fontSize: 'var(--text-label)',
                color: 'var(--fg-2)',
              }}
            >
              <Icon name="attachment" />
              {citationCount}
            </Box>
          </Tooltip>
        )}
        {asymmetric === 'asymmetric' && (
          <Tooltip title="Reciprocal relation missing from the other person's record">
            <Box
              data-testid="family-card-asymmetric-chip"
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 0.25,
                px: 0.75,
                py: 0.25,
                borderRadius: 999,
                backgroundColor: 'var(--warning-container)',
                color: 'var(--secondary-30)',
                fontSize: 'var(--text-label)',
              }}
            >
              <Icon name="warning" />
              asymmetric
            </Box>
          </Tooltip>
        )}
        {asymmetric === 'unverifiable' && (
          <Tooltip title="Could not verify reciprocal — the other person's record failed to load">
            <Box
              data-testid="family-card-unverifiable-chip"
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 0.25,
                px: 0.75,
                py: 0.25,
                borderRadius: 999,
                backgroundColor: 'var(--neutral-94)',
                color: 'var(--fg-3)',
                fontSize: 'var(--text-label)',
              }}
            >
              <Icon name="help" />
              unverified
            </Box>
          </Tooltip>
        )}
        {aiStaged && (
          <Box
            data-testid="family-card-ai-staged-chip"
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 0.25,
              px: 0.75,
              py: 0.25,
              borderRadius: 999,
              backgroundColor: 'var(--tertiary-90)',
              color: 'var(--tertiary-30)',
              fontSize: 'var(--text-label)',
            }}
          >
            <Icon name="auto_awesome" />
            AI-staged
          </Box>
        )}
        {isMergeCandidate && (
          <Tooltip title="This person is flagged as a candidate merge for the focal person">
            <Box
              data-testid="family-card-merge-candidate-chip"
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 0.25,
                px: 0.75,
                py: 0.25,
                borderRadius: 999,
                backgroundColor: 'var(--secondary-90)',
                color: 'var(--secondary-30)',
                fontSize: 'var(--text-label)',
              }}
            >
              <Icon name="merge_type" />
              merge candidate
            </Box>
          </Tooltip>
        )}
      </Box>
    </Card>
  );
}
