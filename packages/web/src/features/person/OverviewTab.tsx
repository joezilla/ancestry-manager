import { Box, Card, CardContent, Paper, Skeleton, Typography } from '@mui/material';
import { Icon, SuretyBadge, formatPreciseDate, SectionHeading } from '../../ui';
import { extractYear } from './extract-year';
import { lifeStatus } from './compute-age';
import {
  BORN_FACTS,
  DIED_FACTS,
  pickPreferredAcrossFacts,
} from './conclusion-helpers';
import { MiniTimeline } from './MiniTimeline';
import { MiniSources } from './MiniSources';
import { MiniRelations } from './MiniRelations';
// Story 8.5 — entity body markdown + inline Smart Group embeds.
import { EntityBodyContent } from '../entity-body';
import { stripNoteSections } from './NotesTab';
import type { Backlink } from '../backlinks/types';
import type { Conclusion, DateValue, PersonFrontmatter, Surety } from './types';
import type { PersonTabId } from './TabBarV2';

export interface OverviewTabProps {
  person: PersonFrontmatter | undefined;
  backlinks: Backlink[] | undefined;
  isLoading: boolean;
  onJumpToTab: (id: Exclude<PersonTabId, 'overview' | 'lifestory'>) => void;
  /**
   * Story 8.5 — entity body string. Rendered as markdown w/ inline Smart Group
   * embeds via `<EntityBodyContent>`. Coexists with `NotesTab`, which parses
   * the same body for `## Note` sections (different parser, same input).
   *
   * REQUIRED so non-migrated callers can't silently pass an empty body and
   * have embed directives drop on the floor (Rule 7 — no silent dropout;
   * Story 8.5 review patch P1). Pass `''` for entities with no body.
   */
  body: string;
}

// Story 12.2: pickPreferred consolidated to conclusion-helpers.

function asDateValue(value: Conclusion['value']): DateValue | null {
  if (!value || typeof value !== 'object') return null;
  if ('precision' in value) return value as DateValue;
  // Story 12.1 P-DATA1 (post-review): GEDCOM-imported `{date, place_ref}`
  // shape — synthesize an `exact` DateValue from the date string.
  const v = value as Record<string, unknown>;
  if (typeof v['date'] === 'string') {
    return { precision: 'exact', value: v['date'] as string, surety: 'medium' };
  }
  return null;
}

// Story 12.2: BORN_FACTS / DIED_FACTS / pickPreferredAcrossFacts
// imported from conclusion-helpers.

function suretyCounts(conclusions: Conclusion[] | undefined): Record<Surety, number> {
  const counts: Record<Surety, number> = {
    certain: 0,
    high: 0,
    medium: 0,
    low: 0,
    negligible: 0,
  };
  for (const c of conclusions ?? []) {
    if (c.surety in counts) counts[c.surety as Surety] += 1;
  }
  return counts;
}

// Story 12.1 P-MED7 (review): reuse the shared helper to avoid drift
// between the tab badge (PersonView) and the snapshot card.
import { distinctSourceIds } from './conclusion-helpers';
import { PersonQualityCard } from '../quality/PersonQualityCard';

function conflictCount(conclusions: Conclusion[] | undefined): number {
  if (!conclusions || conclusions.length === 0) return 0;
  const byFact = new Map<string, number>();
  for (const c of conclusions) byFact.set(c.fact, (byFact.get(c.fact) ?? 0) + 1);
  let conflicts = 0;
  for (const n of byFact.values()) if (n > 1) conflicts += 1;
  return conflicts;
}

/**
 * Sparse decades: count of decade buckets between earliest and latest dated
 * Conclusion that contain ZERO Conclusions. Returns null when fewer than 2
 * dated Conclusions exist.
 *
 * Story 12.1 P9 (review): exclude the decades containing the preferred
 * born and died Conclusions per AC4. Those are by-construction "covered"
 * by the lifespan endpoints; counting them would double-penalize any
 * person whose only middle-of-life facts are the born/died vitals.
 */
function sparseDecadesCount(conclusions: Conclusion[] | undefined): number | null {
  const years = (conclusions ?? [])
    .map((c) => extractYear(c.value))
    .filter((y): y is string => y !== null)
    .map((y) => Number.parseInt(y, 10))
    .filter((y) => Number.isFinite(y));
  if (years.length < 2) return null;
  const min = Math.min(...years);
  const max = Math.max(...years);
  const minDecade = Math.floor(min / 10);
  const maxDecade = Math.floor(max / 10);
  const occupied = new Set(years.map((y) => Math.floor(y / 10)));

  const bornY = extractYear(pickPreferredAcrossFacts(conclusions, BORN_FACTS)?.value as never);
  const diedY = extractYear(pickPreferredAcrossFacts(conclusions, DIED_FACTS)?.value as never);
  const excluded = new Set<number>();
  if (bornY) excluded.add(Math.floor(Number.parseInt(bornY, 10) / 10));
  if (diedY) excluded.add(Math.floor(Number.parseInt(diedY, 10) / 10));

  let sparse = 0;
  for (let d = minDecade; d <= maxDecade; d += 1) {
    if (excluded.has(d)) continue;
    if (!occupied.has(d)) sparse += 1;
  }
  return sparse;
}

// Story 12.1 P8 (review): "Show as recorded" toggle is hidden until
// Story 12.2 wires `useSourceById` to resolve cited Evidence statements
// per AC4. The prior impl misread `Conclusion.reasoning` (a genealogist
// note, not a source transcription) and labelled it "as recorded",
// lying about source provenance. The toggle + accompanying card are
// removed entirely until the resolver lands.

export function OverviewTab({ person, backlinks, isLoading, onJumpToTab, body }: OverviewTabProps) {
  if (isLoading || !person) {
    return (
      <Box sx={{ display: 'grid', gap: 3 }}>
        <Skeleton variant="rectangular" height={120} />
        <Skeleton variant="rectangular" height={180} />
        <Skeleton variant="rectangular" height={120} />
      </Box>
    );
  }

  const { conclusions } = person;
  const bornC = pickPreferredAcrossFacts(conclusions, BORN_FACTS);
  const diedC = pickPreferredAcrossFacts(conclusions, DIED_FACTS);
  const bornDV = bornC ? asDateValue(bornC.value) : null;
  const diedDV = diedC ? asDateValue(diedC.value) : null;
  // Story 12.1 P2 (review): use shared computeAge with NaN/clamp guards
  // (prior `parseInt - parseInt` produced "Died · age NaN" for unparseable
  // input and ignored the <150 clamp present in EnrichedIdentityHeader).
  const status = lifeStatus({ bornDV, diedDV, hasDeathRecord: !!diedC, living: (person as { living?: boolean }).living });
  const counts = suretyCounts(conclusions);

  const factsCount = conclusions?.length ?? 0;
  const sourcesCount = distinctSourceIds(conclusions).size;
  const conflicts = conflictCount(conclusions);
  const heirloomsCount = 0; // Story 12.3 wires custody-chain reverse lookup
  const sparse = sparseDecadesCount(conclusions);

  return (
    <Box sx={{ display: 'grid', gap: 4 }}>
      {/* "At a glance" header — Story 12.1 P8 (review): "Show as recorded"
          toggle removed until Story 12.2 wires `useSourceById`. */}
      <Box>
        <SectionHeading>At a glance</SectionHeading>

        {/* 3 vital cards */}
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' },
            gap: 2,
          }}
        >
          <VitalCard
            iconName="cake"
            iconBg="var(--primary-95)"
            iconColor="var(--primary-40)"
            label="Born"
            primary={bornDV ? formatPreciseDate(bornDV) : '—'}
          />
          {status.kind === 'living' ? (
            <VitalCard
              iconName="favorite"
              iconBg="var(--success-container)"
              iconColor="var(--primary-30)"
              label="Living"
              primary={`Age ${status.age}`}
            />
          ) : (
            <VitalCard
              iconName="history_edu"
              iconBg="var(--neutral-94)"
              iconColor="var(--neutral-30)"
              label={status.kind === 'died' && status.age !== null ? `Died · age ${status.age}` : 'Died'}
              primary={diedDV ? formatPreciseDate(diedDV) : status.kind === 'died' ? 'date unknown' : '—'}
            />
          )}
          <Card variant="outlined" data-testid="vital-surety">
            <CardContent sx={{ display: 'flex', gap: 1.5, alignItems: 'flex-start' }}>
              {/* Story 12.1 P-AC4 (review): per AC4 §2 the Surety
                  profile card has a 40×40 `eco` icon tile in
                  --success-container, matching the Born/Died visual
                  pattern. Was missing in the initial impl. */}
              <Box
                sx={{
                  width: 40,
                  height: 40,
                  borderRadius: 'var(--radius-md)',
                  backgroundColor: 'var(--success-container)',
                  color: 'var(--primary-30)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <Icon name="eco" />
              </Box>
              <Box>
                <Typography variant="overline" sx={{ color: 'var(--fg-3)' }}>
                  Surety profile
                </Typography>
                <Box sx={{ mt: 1, display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
                  {(['certain', 'high', 'medium', 'low', 'negligible'] as Surety[]).map((level) => (
                    <Box
                      key={level}
                      sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}
                    >
                      <SuretyBadge surety={level} />
                      <Typography component="span" sx={{ color: 'var(--fg-2)' }}>
                        {counts[level]}
                      </Typography>
                    </Box>
                  ))}
                </Box>
              </Box>
            </CardContent>
          </Card>
        </Box>
      </Box>

      {/* Epic 23 — red/amber/green record quality with its problems. */}
      <PersonQualityCard personId={person.id} onJumpToTab={onJumpToTab} />

      {/* 3 mini-pillar cards */}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' },
          gap: 2,
        }}
      >
        <MiniTimeline conclusions={conclusions} onJumpToFacts={() => onJumpToTab('facts')} />
        <MiniSources backlinks={backlinks} onJumpToEvidence={() => onJumpToTab('evidence')} />
        <MiniRelations
          relations={person.relations}
          onJumpToFamily={() => onJumpToTab('family')}
        />
      </Box>

      {/* Archive snapshot */}
      <Box>
        <SectionHeading component="h3">Archive snapshot</SectionHeading>
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(5, 1fr)' },
            gap: 2,
          }}
          data-testid="archive-snapshot"
        >
          <SnapshotCard label="Facts" value={factsCount} />
          <SnapshotCard label="Sources" value={sourcesCount} />
          <SnapshotCard label="Conflicts" value={conflicts} />
          <SnapshotCard label="Heirlooms" value={heirloomsCount} />
          <SnapshotCard label="Sparse decades" value={sparse === null ? '—' : sparse} />
        </Box>
      </Box>

      {/* Story 8.5 — entity body markdown + inline Smart Group embeds.
          Rendered below Archive snapshot so the structured Overview content
          stays prominent and the user-authored body acts as enrichment. The
          renderer is a no-op when body is empty/whitespace. */}
      <EntityBodyContent body={stripNoteSections(body)} />
    </Box>
  );
}

interface VitalCardProps {
  iconName: string;
  iconBg: string;
  iconColor: string;
  label: string;
  primary: string;
}

function VitalCard({ iconName, iconBg, iconColor, label, primary }: VitalCardProps) {
  return (
    <Card variant="outlined" data-testid={`vital-${label.toLowerCase().split(' ')[0]}`}>
      <CardContent sx={{ display: 'flex', gap: 1.5, alignItems: 'flex-start' }}>
        <Box
          sx={{
            width: 40,
            height: 40,
            borderRadius: 'var(--radius-md)',
            backgroundColor: iconBg,
            color: iconColor,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <Icon name={iconName} />
        </Box>
        <Box>
          <Typography variant="overline" sx={{ color: 'var(--fg-3)' }}>
            {label}
          </Typography>
          <Typography
            sx={{
              fontFamily: 'var(--font-display)',
              fontSize: 26,
              lineHeight: 1.1,
              color: 'var(--fg-1)',
            }}
          >
            {primary}
          </Typography>
        </Box>
      </CardContent>
    </Card>
  );
}

interface SnapshotCardProps {
  label: string;
  value: number | string;
}

function SnapshotCard({ label, value }: SnapshotCardProps) {
  return (
    <Paper
      variant="outlined"
      sx={{ p: 2, textAlign: 'center' }}
      data-testid={`snapshot-${label.toLowerCase().replace(/\s+/g, '-')}`}
    >
      <Typography
        sx={{
          fontFamily: 'var(--font-display)',
          fontSize: 34,
          lineHeight: 1,
          color: 'var(--fg-1)',
        }}
      >
        {value}
      </Typography>
      <Typography variant="overline" sx={{ color: 'var(--fg-3)' }}>
        {label}
      </Typography>
    </Paper>
  );
}
