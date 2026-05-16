import { Box, Button, Paper, Skeleton, Tooltip, Typography } from '@mui/material';
import { useNavigate } from 'react-router';
import { Icon, SuretyBadge } from '../../ui';
import { FamilyCard } from './FamilyCard';
import type { PersonFrontmatter, Surety } from './types';

/**
 * Story 12.3 — FamilyTab.
 *
 * Five sections (Parents / Spouses & partners / Children / Siblings /
 * Extended) — one FamilyCard per relation in each section. Header has
 * an "Edit relationships" CTA pointing at /people/:id/edit-relationships
 * (Story 12.6 placeholder route). Each section has a disabled "Add"
 * button with a Story 12.7 tooltip.
 *
 * Bottom Data Quality panel: 5 counters across all relations
 * (asymmetric, merge candidates, AI-staged, DND pairs, avg surety).
 *
 * AC1: count of conclusions / facts wording — we count RELATIONS here,
 * not facts; the section labels make the unit explicit.
 */

// Review patch: exported so PersonView can use the same kind whitelist
// to compute the tab badge count — otherwise the badge counts relation
// kinds (e.g. `cousin`, `step-parent`) that FamilyTab itself skips.
export const FAMILY_KIND_WHITELIST: ReadonlyArray<string> = [
  'parent',
  'spouse',
  'partner',
  'child',
  'sibling',
  'guardian',
  'ward',
  'godparent',
  'godchild',
];

const SECTIONS: ReadonlyArray<{
  key: string;
  label: string;
  match: (kind: string) => boolean;
  addLabel: string;
  emptyCopy: string;
}> = [
  {
    key: 'parents',
    label: 'Parents',
    match: (k) => k === 'parent',
    addLabel: 'Add parent',
    emptyCopy: 'No parents recorded yet.',
  },
  {
    key: 'spouses-partners',
    label: 'Spouses & partners',
    match: (k) => k === 'spouse' || k === 'partner',
    addLabel: 'Add spouse',
    emptyCopy: 'No spouses or partners recorded yet.',
  },
  {
    key: 'children',
    label: 'Children',
    match: (k) => k === 'child',
    addLabel: 'Add child',
    emptyCopy: 'No children recorded yet.',
  },
  {
    key: 'siblings',
    label: 'Siblings',
    match: (k) => k === 'sibling',
    addLabel: 'Add sibling',
    emptyCopy: 'No siblings recorded yet.',
  },
  {
    key: 'extended',
    label: 'Extended',
    match: (k) => ['guardian', 'ward', 'godparent', 'godchild'].includes(k),
    addLabel: 'Add extended relation',
    emptyCopy: 'No extended relationships recorded yet.',
  },
];

const SURETY_LEVEL: Record<Surety, number> = {
  certain: 5,
  high: 4,
  medium: 3,
  low: 2,
  negligible: 1,
};
const LEVEL_TO_SURETY: Record<number, Surety> = {
  5: 'certain',
  4: 'high',
  3: 'medium',
  2: 'low',
  1: 'negligible',
};

export interface FamilyTabProps {
  person: PersonFrontmatter | undefined;
  isLoading: boolean;
}

export function FamilyTab({ person, isLoading }: FamilyTabProps) {
  const navigate = useNavigate();

  if (isLoading || !person) {
    return (
      <Box data-testid="tab-content-family">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} variant="rectangular" height={120} sx={{ mb: 2 }} />
        ))}
      </Box>
    );
  }

  const relations = person.relations ?? [];
  const mergeCandidateIds = new Set(
    (person.candidate_merge_with ?? []).map((c) => c.person_id),
  );

  // Data Quality counters
  const aiStagedCount = relations.filter(
    (r) => (r as unknown as { created_by?: { kind?: string } }).created_by?.kind === 'agent',
  ).length;
  const mergeCandidateCount = person.candidate_merge_with?.length ?? 0;
  const dndPairCount = person.dnd_pair_ids?.length ?? 0;
  // Asymmetric counter — for v0.5 left as a TODO; we'd need to fetch every
  // OTHER person to compute. Render a "—" placeholder.
  const asymmetricCount: number | '—' = relations.length === 0 ? 0 : '—';
  // Review patch: exclude relations whose surety is missing or
  // unrecognized from the average so a single bad/legacy relation
  // doesn't drag the average level down by one.
  const avgSurety = (() => {
    const valid = relations.filter((r) => SURETY_LEVEL[r.surety] !== undefined);
    if (valid.length === 0) return null;
    const sum = valid.reduce((acc, r) => acc + SURETY_LEVEL[r.surety], 0);
    const rounded = Math.round(sum / valid.length);
    return LEVEL_TO_SURETY[rounded] ?? null;
  })();

  return (
    <Box data-testid="tab-content-family">
      {/* Header */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          mb: 2,
        }}
      >
        <Typography variant="h5" component="h2" sx={{ fontFamily: 'var(--font-display)' }}>
          Family
        </Typography>
        <Button
          variant="outlined"
          startIcon={<Icon name="edit" />}
          onClick={() => navigate(`/people/${person.id}/edit-relationships`)}
          data-testid="family-tab-edit-relationships"
        >
          Edit relationships
        </Button>
      </Box>

      {/* 5 sections */}
      {SECTIONS.map((section) => {
        const matched = relations.filter((r) => section.match(r.kind));
        return (
          <Box key={section.key} sx={{ mb: 3 }} data-testid={`family-section-${section.key}`}>
            <Typography
              variant="overline"
              sx={{ display: 'block', color: 'var(--fg-3)', mb: 1 }}
            >
              {section.label}
            </Typography>
            {matched.length === 0 ? (
              <Typography color="text.secondary" sx={{ mb: 1 }}>
                {section.emptyCopy}
              </Typography>
            ) : (
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' },
                  gap: 2,
                  mb: 1,
                }}
              >
                {matched.map((r) => (
                  <FamilyCard
                    key={`${r.kind}:${r.other_id}`}
                    relation={r}
                    focalPersonId={person.id}
                    isMergeCandidate={mergeCandidateIds.has(r.other_id)}
                  />
                ))}
              </Box>
            )}
            <Tooltip title="Adding relations arrives in Story 12.7 (modals) + Story 12.4 (backend ops)">
              <span>
                <Button
                  variant="outlined"
                  size="small"
                  disabled
                  startIcon={<Icon name="add" />}
                  data-testid={`family-section-${section.key}-add`}
                >
                  {section.addLabel}
                </Button>
              </span>
            </Tooltip>
          </Box>
        );
      })}

      {/* Data Quality panel */}
      <Paper
        variant="outlined"
        data-testid="family-data-quality"
        sx={{ p: 2, display: 'flex', flexWrap: 'wrap', gap: 3, alignItems: 'center' }}
      >
        <Typography variant="overline" sx={{ color: 'var(--fg-3)' }}>
          Data quality
        </Typography>
        <Counter label="Asymmetric" value={asymmetricCount} testId="dq-asymmetric" />
        <Counter label="Merge candidates" value={mergeCandidateCount} testId="dq-merge" />
        <Counter label="AI-staged" value={aiStagedCount} testId="dq-ai-staged" />
        <Counter label="DND pairs" value={dndPairCount} testId="dq-dnd" />
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }} data-testid="dq-avg-surety">
          <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
            Avg surety:
          </Typography>
          {avgSurety ? (
            <SuretyBadge surety={avgSurety} />
          ) : (
            <Typography variant="caption" color="text.secondary">
              —
            </Typography>
          )}
        </Box>
      </Paper>
    </Box>
  );
}

function Counter({ label, value, testId }: { label: string; value: number | string; testId: string }) {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column' }} data-testid={testId}>
      <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
        {label}
      </Typography>
      <Typography sx={{ fontFamily: 'var(--font-display)', fontSize: 22, lineHeight: 1.1 }}>
        {value}
      </Typography>
    </Box>
  );
}
