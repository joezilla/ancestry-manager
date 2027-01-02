import { Alert, Box, ButtonBase, Skeleton, Stack, Tab, Tabs, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { Icon, ProblemDetailsDisplay, SectionHeading } from '../../ui';
import { formatRelativeTime } from '../../ui/format-relative-time';
import { useHomePerson } from '../tree/use-tree-data';
import { getQualitySummary, type Area, type CheckSummary, type QualitySummary, type Rag } from '../../api/quality';
import { RAG_BG, RAG_COLOR, RAG_LABEL } from './RagDot';
import { IssueTable } from './IssueTable';
import { PeopleScores } from './PeopleScores';
import { StatsSection } from './StatsSection';
import { useUrlParams } from '../../ui/useUrlState';

/**
 * Epic 23 — Tree quality: one score for the tree (weighted toward your own
 * line), four areas, every check ranked by what it costs, a drill-down to
 * the people affected, everyone's record score, and repository statistics.
 * State lives in the URL: ?view=checks|people|stats, ?check=<id>, ?area=<area>.
 */

export const AREA_ORDER: Area[] = ['missing', 'inconsistent', 'evidence', 'duplicates'];
export const AREA_ICON: Record<Area, string> = {
  missing: 'help_outline',
  inconsistent: 'sync_problem',
  evidence: 'find_in_page',
  duplicates: 'content_copy',
};
const ragOf = (score: number): Rag => (score >= 85 ? 'green' : score >= 60 ? 'amber' : 'red');
const fmt = (n: number) => n.toLocaleString('en-US');

export const qualityKeys = {
  summary: (home: string | null) => ['quality', 'summary', home ?? ''] as const,
};

type View = 'checks' | 'people' | 'stats';

export function QualityPage() {
  const { params, set: setUrl } = useUrlParams();
  const view = (['checks', 'people', 'stats'].includes(params.get('view') ?? '') ? params.get('view') : 'checks') as View;
  const check = params.get('check');
  const area = AREA_ORDER.includes(params.get('area') as Area) ? (params.get('area') as Area) : null;
  const { homeId, isLoading: homeLoading } = useHomePerson(true);
  const q = useQuery({
    queryKey: qualityKeys.summary(homeId),
    queryFn: ({ signal }) => getQualitySummary(homeId, { signal }),
    enabled: !homeLoading,
  });

  // Another view or an opened check is a different thing: push. Area and score
  // filters refine the same view: replace (docs/ui/ui-rules.md §2.3–2.4).
  const set = (patch: Record<string, string | null>) => {
    const movesView = 'view' in patch && (patch.view ?? 'checks') !== view;
    const opensCheck = typeof patch.check === 'string' && patch.check !== check;
    // Defaults stay out of the URL (the Checks view is the default).
    setUrl({ ...patch, ...('view' in patch && patch.view === 'checks' ? { view: null } : {}) }, movesView || opensCheck ? 'push' : 'replace');
  };

  const s = q.data?.data;
  return (
    <Box sx={{ maxWidth: 1120, mx: 'auto', px: { xs: 2, md: 4 }, py: 3 }} data-testid="quality-page">
      {q.isError ? (
        <ProblemDetailsDisplay error={q.error} />
      ) : !s ? (
        <Stack spacing={2}>
          <Skeleton variant="rectangular" height={120} sx={{ borderRadius: 'var(--radius-lg)' }} />
          <Skeleton variant="rectangular" height={110} sx={{ borderRadius: 'var(--radius-lg)' }} />
          <Skeleton variant="rectangular" height={320} sx={{ borderRadius: 'var(--radius-lg)' }} />
        </Stack>
      ) : (
        <>
          <ScoreHeader s={s} onRag={(rag) => set({ view: 'people', rag, check: null })} />
          <AreaCards s={s} selected={area} onSelect={(a) => set({ view: 'checks', area: a === area ? null : a, check: null })} />
          <Box sx={{ borderBottom: '1px solid var(--border-1)', mt: 4, mb: 3 }}>
            <Tabs value={view} onChange={(_, v: View) => set({ view: v === 'checks' ? null : v, check: null })} aria-label="Quality views">
              <Tab value="checks" label="Checks" />
              <Tab value="people" label="People" />
              <Tab value="stats" label="Statistics" />
            </Tabs>
          </Box>
          {view === 'checks' &&
            (check ? (
              <IssueTable check={check} homeId={homeId} onBack={() => set({ check: null })} />
            ) : (
              <CheckList checks={s.checks} area={area} onOpen={(id) => set({ check: id })} onClearArea={() => set({ area: null })} />
            ))}
          {view === 'people' && <PeopleScores homeId={homeId} />}
          {view === 'stats' && <StatsSection homeId={homeId} />}
        </>
      )}
    </Box>
  );
}

function ScoreHeader({ s, onRag }: { s: QualitySummary; onRag: (rag: Rag) => void }) {
  const total = s.rag_counts.green + s.rag_counts.amber + s.rag_counts.red || 1;
  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', md: 'auto 1fr' },
        gap: { xs: 3, md: 5 },
        alignItems: 'center',
        p: 3,
        borderRadius: 'var(--radius-lg)',
        border: '1px solid var(--border-1)',
        backgroundColor: 'var(--neutral-99)',
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2.5 }}>
        <Box
          data-testid="tree-score"
          data-rag={s.rag}
          aria-label={`Tree quality ${s.score} out of 100: ${RAG_LABEL[s.rag]}`}
          role="img"
          sx={{
            width: 104,
            height: 104,
            borderRadius: '50%',
            display: 'grid',
            placeItems: 'center',
            background: `conic-gradient(${RAG_COLOR[s.rag]} ${s.score * 3.6}deg, var(--neutral-94) 0)`,
          }}
        >
          <Box sx={{ width: 84, height: 84, borderRadius: '50%', display: 'grid', placeItems: 'center', backgroundColor: 'var(--neutral-99)' }}>
            <Typography sx={{ fontFamily: 'var(--font-display)', fontSize: 34, lineHeight: 1, color: 'var(--fg-1)' }}>{s.score}</Typography>
          </Box>
        </Box>
        <Box>
          <Typography component="h1" sx={{ fontFamily: 'var(--font-display)', fontSize: 'var(--text-headline)', lineHeight: 1.15, color: 'var(--fg-1)' }}>
            Tree quality
          </Typography>
          <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, mt: 0.5, px: 1.25, py: 0.25, borderRadius: 999, backgroundColor: RAG_BG[s.rag] }}>
            <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: RAG_COLOR[s.rag] }} />
            <Typography variant="body2" sx={{ fontWeight: 500 }}>
              {RAG_LABEL[s.rag]}
            </Typography>
          </Box>
          <Typography variant="body2" sx={{ color: 'var(--fg-3)', mt: 1, maxWidth: 360 }}>
            Weighted toward {s.home.name ? <strong style={{ color: 'var(--fg-2)', fontWeight: 500 }}>{s.home.name}</strong> : 'your'}’s line: direct
            ancestors count most. Each record starts at 100 and loses points per problem. {fmt(s.people_total)} people · computed{' '}
            {formatRelativeTime(s.computed_at)}.
          </Typography>
        </Box>
      </Box>

      <Box>
        <Typography variant="caption" sx={{ color: 'var(--fg-3)', display: 'block', mb: 1 }}>
          People by record quality
        </Typography>
        <Box sx={{ display: 'flex', height: 14, borderRadius: 999, overflow: 'hidden', backgroundColor: 'var(--neutral-94)' }} aria-hidden>
          {(['red', 'amber', 'green'] as Rag[]).map((r) => (
            <Box key={r} sx={{ width: `${(s.rag_counts[r] / total) * 100}%`, backgroundColor: RAG_COLOR[r] }} />
          ))}
        </Box>
        <Stack direction="row" sx={{ gap: 1, mt: 1.5, flexWrap: 'wrap' }}>
          {(['red', 'amber', 'green'] as Rag[]).map((r) => (
            <ButtonBase
              key={r}
              onClick={() => onRag(r)}
              data-testid={`rag-count-${r}`}
              sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, px: 1.25, py: 0.5, borderRadius: 'var(--radius-md)', '&:hover': { backgroundColor: 'var(--neutral-96)' } }}
            >
              <Box component="span" sx={{ width: 10, height: 10, borderRadius: '50%', backgroundColor: RAG_COLOR[r] }} />
              <Typography variant="body2" sx={{ color: 'var(--fg-2)' }}>
                <strong style={{ color: 'var(--fg-1)', fontWeight: 600 }}>{fmt(s.rag_counts[r])}</strong> {RAG_LABEL[r].toLowerCase()}
              </Typography>
            </ButtonBase>
          ))}
        </Stack>
      </Box>
    </Box>
  );
}

function AreaCards({ s, selected, onSelect }: { s: QualitySummary; selected: Area | null; onSelect: (a: Area) => void }) {
  return (
    // Story 35.15 — at 360 px the longest label ("Inconsistencies") widened a plain 1fr column past the
    // screen. ui-rules §4.4: below sm the cards stack (one column); two from sm, four from md. Columns
    // may shrink below their content (minmax(0, 1fr)), so a label never pushes the page sideways.
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))', md: 'repeat(4, minmax(0, 1fr))' }, gap: { xs: 1.5, sm: 2 }, mt: 2 }}>
      {AREA_ORDER.map((a) => {
        const v = s.areas[a];
        const rag = ragOf(v.score);
        // Points this area takes off the tree score (together: 100 − score).
        const lost = 100 - v.score;
        const worst = s.checks.find((c) => c.area === a);
        const on = selected === a;
        return (
          <ButtonBase
            key={a}
            onClick={() => onSelect(a)}
            aria-pressed={on}
            data-testid={`area-${a}`}
            sx={{
              display: 'block',
              minWidth: 0,
              textAlign: 'left',
              p: { xs: 1.5, sm: 2 },
              borderRadius: 'var(--radius-lg)',
              border: `1px solid ${on ? 'var(--primary-40)' : 'var(--border-1)'}`,
              boxShadow: on ? '0 0 0 1px var(--primary-40)' : 'none',
              backgroundColor: 'var(--neutral-99)',
              '&:hover': { borderColor: 'var(--primary-60)' },
            }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, color: 'var(--fg-2)' }}>
              <Icon name={AREA_ICON[a]} style={{ fontSize: 18 }} />
              <Typography variant="body2" sx={{ fontWeight: 500, minWidth: 0 }}>
                {v.label}
              </Typography>
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75, mt: 1 }}>
              <Box component="span" sx={{ width: 10, height: 10, borderRadius: '50%', backgroundColor: RAG_COLOR[rag], alignSelf: 'center' }} />
              <Typography sx={{ fontFamily: 'var(--font-display)', fontSize: 28, lineHeight: 1 }}>{lost > 0 ? `−${lost}` : '0'}</Typography>
              <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
                points
              </Typography>
            </Box>
            <Typography variant="caption" sx={{ color: 'var(--fg-3)', display: 'block', mt: 1 }}>
              {v.people ? `${fmt(v.people)} people · ${fmt(v.issues)} issues` : 'No issues'}
            </Typography>
            {worst && (
              <Typography variant="caption" sx={{ color: 'var(--fg-2)', display: 'block' }} noWrap>
                Worst: {worst.title}
              </Typography>
            )}
          </ButtonBase>
        );
      })}
    </Box>
  );
}

export function CheckList({
  checks,
  area,
  onOpen,
  onClearArea,
}: {
  checks: CheckSummary[];
  area: Area | null;
  onOpen: (id: string) => void;
  onClearArea: () => void;
}) {
  const shown = area ? checks.filter((c) => c.area === area) : checks;
  const maxImpact = Math.max(...checks.map((c) => c.impact), 0.1);
  return (
    <Box data-testid="check-list">
      <SectionHeading
        flush
        meta={area ? undefined : `${shown.length} checks with issues`}
        action={
          area ? (
            <ButtonBase onClick={onClearArea} sx={{ color: 'var(--primary-40)', fontSize: 'var(--text-label)', px: 1, borderRadius: 1 }}>
              Show all areas
            </ButtonBase>
          ) : undefined
        }
      >
        {area ? `${shown.length} checks in this area` : 'What to fix first'}
      </SectionHeading>
      <Typography variant="body2" sx={{ color: 'var(--fg-3)', mb: 2 }}>
        Ranked by impact: how many points each check costs the tree score. Problems in your direct line weigh most.
      </Typography>
      {shown.length === 0 && (
        <Alert severity="success" icon={<Icon name="check_circle" />}>
          Nothing to fix here.
        </Alert>
      )}
      <Stack spacing={1}>
        {shown.map((c) => (
          <ButtonBase
            key={c.id}
            onClick={() => onOpen(c.id)}
            data-testid={`check-${c.id}`}
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 1.4fr) minmax(0, 1fr) 160px 24px' },
              gap: { xs: 1, md: 2 },
              alignItems: 'center',
              textAlign: 'left',
              p: 2,
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border-1)',
              backgroundColor: 'var(--neutral-99)',
              '&:hover': { borderColor: 'var(--primary-60)', backgroundColor: '#fff' },
            }}
          >
            <Box sx={{ minWidth: 0 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Icon name={AREA_ICON[c.area]} style={{ fontSize: 16, color: "var(--fg-3)" }} />
                <Typography variant="body2" sx={{ fontWeight: 600, color: 'var(--fg-1)' }}>
                  {c.title}
                </Typography>
              </Box>
              <Typography variant="caption" sx={{ color: 'var(--fg-3)', display: 'block', mt: 0.25 }}>
                {c.hint}
              </Typography>
            </Box>
            <Box>
              <Typography variant="body2" sx={{ color: 'var(--fg-1)' }}>
                {fmt(c.people)} {c.people === 1 ? 'person' : 'people'}
              </Typography>
              <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
                {fmt(c.by_lineage.ancestor)} in your line · {fmt(c.by_lineage.close)} close · {fmt(c.by_lineage.other)} other
              </Typography>
            </Box>
            <Box>
              <Box sx={{ height: 6, borderRadius: 999, backgroundColor: 'var(--neutral-94)', overflow: 'hidden' }}>
                <Box sx={{ width: `${Math.max(2, (c.impact / maxImpact) * 100)}%`, height: '100%', backgroundColor: 'var(--secondary-50)' }} />
              </Box>
              <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
                {c.impact > 0 ? `−${c.impact} points` : 'under 0.1 points'}
              </Typography>
            </Box>
            <Icon name="chevron_right" />
          </ButtonBase>
        ))}
      </Stack>
    </Box>
  );
}
