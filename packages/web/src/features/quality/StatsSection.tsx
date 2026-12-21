import { Box, Skeleton, Stack, Tooltip, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ProblemDetailsDisplay, SectionHeading } from '../../ui';
import { formatRelativeTime } from '../../ui/format-relative-time';
import { getRepoStats, type Coverage, type RepoStats } from '../../api/quality';

/**
 * Epic 23 — repository statistics: what's in the archive, the shape of the
 * tree, who has been changing it (git history) and how much space it takes.
 * Charts are plain SVG/boxes in the app's tokens. Activity colours (you vs
 * agents) were checked with the dataviz palette validator (all checks pass).
 */

const YOU = '#2f8560';
const AGENTS = '#c8944e';
const BAR = 'var(--primary-50)';
const fmt = (n: number) => n.toLocaleString('en-US');
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}
const ordinal = (c: number) => `${c}${c % 10 === 1 && c !== 11 ? 'st' : c % 10 === 2 && c !== 12 ? 'nd' : c % 10 === 3 && c !== 13 ? 'rd' : 'th'}`;
const GEN_NAME = ['', 'Parents', 'Grandparents', 'Great-grandparents'];
const genName = (g: number) => GEN_NAME[g] ?? `${g - 2}× great-grandparents`;

export function StatsSection({ homeId }: { homeId: string | null }) {
  const q = useQuery({
    queryKey: ['quality', 'stats', homeId ?? ''],
    queryFn: ({ signal }) => getRepoStats(homeId, { signal }),
  });
  if (q.isError) return <ProblemDetailsDisplay error={q.error} />;
  const s = q.data?.data;
  if (!s)
    return (
      <Stack spacing={2}>
        <Skeleton variant="rectangular" height={110} sx={{ borderRadius: 'var(--radius-lg)' }} />
        <Skeleton variant="rectangular" height={260} sx={{ borderRadius: 'var(--radius-lg)' }} />
      </Stack>
    );
  return (
    <Stack spacing={5} data-testid="stats-section">
      <Contents s={s} />
      <Shape s={s} />
      <Activity s={s} />
      <Storage s={s} />
    </Stack>
  );
}

function Card({ children, sx }: { children: ReactNode; sx?: object }) {
  return (
    <Box sx={{ p: 2, borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-1)', backgroundColor: 'var(--neutral-99)', ...sx }}>{children}</Box>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card>
      <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
        {label}
      </Typography>
      <Typography sx={{ fontFamily: 'var(--font-display)', fontSize: 28, lineHeight: 1.1, color: 'var(--fg-1)', fontFeatureSettings: '"tnum"' }}>{value}</Typography>
      {sub && (
        <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
          {sub}
        </Typography>
      )}
    </Card>
  );
}

function Meter({ label, c }: { label: string; c: Coverage }) {
  return (
    <Box>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
        <Typography variant="body2" sx={{ color: 'var(--fg-2)' }}>
          {label}
        </Typography>
        <Typography variant="body2" sx={{ color: 'var(--fg-1)', fontFeatureSettings: '"tnum"' }}>
          {c.pct}% <span style={{ color: 'var(--fg-3)' }}>({fmt(c.n)} of {fmt(c.of)})</span>
        </Typography>
      </Box>
      <Box sx={{ height: 6, borderRadius: 999, backgroundColor: 'var(--neutral-94)', mt: 0.5, overflow: 'hidden' }} role="img" aria-label={`${label}: ${c.pct}%`}>
        <Box sx={{ width: `${c.pct}%`, height: '100%', backgroundColor: BAR, borderRadius: 999 }} />
      </Box>
    </Box>
  );
}

const grid = (min: number) => ({ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${min}px, 1fr))`, gap: 2 });

function Contents({ s }: { s: RepoStats }) {
  const c = s.contents;
  return (
    <Box>
      <SectionHeading flush meta={`as of ${formatRelativeTime(s.computed_at)}`}>
        What’s in the archive
      </SectionHeading>
      <Box sx={{ ...grid(128), mt: 1.5 }}>
        <Tile label="People" value={fmt(c.people)} />
        <Tile label="Facts" value={fmt(c.facts)} sub={`${(c.facts / Math.max(c.people, 1)).toFixed(1)} per person`} />
        <Tile label="Relationships" value={fmt(c.relations)} />
        <Tile label="Sources" value={fmt(c.sources)} sub={`${fmt(c.evidence)} evidence items`} />
        <Tile label="Places" value={fmt(c.places)} />
        <Tile label="Media" value={fmt(c.attachments)} />
        <Tile label="To-dos" value={fmt(c.todos_open)} sub={`open · ${fmt(c.todos_closed)} done`} />
      </Box>
      <Card sx={{ mt: 2 }}>
        <Stack spacing={1.5}>
          <Meter label="Births, deaths and marriages with a source" c={c.coverage.vital_facts_sourced} />
          <Meter label="Places linked (not just text)" c={c.coverage.places_linked} />
          <Meter label="Sources with a scan" c={c.coverage.sources_with_scans} />
          <Meter label="People with a profile photo" c={c.coverage.people_with_photo} />
        </Stack>
      </Card>
    </Box>
  );
}

function Shape({ s }: { s: RepoStats }) {
  const sh = s.shape;
  const maxCentury = Math.max(...sh.by_century.map((c) => c.people), 1);
  return (
    <Box>
      <SectionHeading flush meta={sh.home.name ? `from ${sh.home.name}` : undefined}>
        Shape of the tree
      </SectionHeading>
      <Box sx={{ ...grid(150), mt: 1.5 }}>
        <Tile label="Ancestors known" value={fmt(sh.ancestors_known)} />
        <Tile label="Generations back" value={String(sh.deepest_generation)} />
        <Tile
          label="Earliest ancestor"
          value={sh.earliest_ancestor ? String(sh.earliest_ancestor.year) : '—'}
          {...(sh.earliest_ancestor ? { sub: sh.earliest_ancestor.name } : {})}
        />
        <Tile label="Births span" value={sh.birth_years.min && sh.birth_years.max ? `${sh.birth_years.min}–${sh.birth_years.max}` : '—'} />
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1.2fr 1fr' }, gap: 2, mt: 2 }}>
        <Card>
          <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
            Ancestors found, by generation
          </Typography>
          <Typography variant="caption" sx={{ color: 'var(--fg-3)', display: 'block', mb: 1.5 }}>
            Each generation back doubles the possible ancestors.
          </Typography>
          <Stack spacing={0.75} data-testid="pedigree-completeness">
            {sh.generations.map((g) => {
              const pct = Math.round((g.known / g.possible) * 100);
              return (
                <Tooltip key={g.generation} title={`${genName(g.generation)}: ${g.known} of ${g.possible} known (${pct}%)`} placement="top">
                  <Box sx={{ display: 'grid', gridTemplateColumns: '150px 1fr 90px', gap: 1, alignItems: 'center' }}>
                    <Typography variant="caption" sx={{ color: 'var(--fg-2)' }} noWrap>
                      {genName(g.generation)}
                    </Typography>
                    <Box sx={{ height: 10, borderRadius: 999, backgroundColor: 'var(--neutral-94)', overflow: 'hidden' }}>
                      <Box sx={{ width: `${Math.max(pct, g.known ? 1 : 0)}%`, height: '100%', backgroundColor: BAR, borderRadius: 999 }} />
                    </Box>
                    <Typography variant="caption" sx={{ color: 'var(--fg-1)', textAlign: 'right', fontFeatureSettings: '"tnum"' }}>
                      {fmt(g.known)} / {fmt(g.possible)}
                    </Typography>
                  </Box>
                </Tooltip>
              );
            })}
          </Stack>
        </Card>
        <Card>
          <Typography variant="body2" sx={{ fontWeight: 600, mb: 1.5 }}>
            People by century of birth
          </Typography>
          <Box sx={{ display: 'flex', alignItems: 'flex-end', gap: '2px', height: 150 }} data-testid="century-chart">
            {sh.by_century.map((c) => (
              <Tooltip key={c.century} title={`${ordinal(c.century)} century: ${fmt(c.people)} people`} placement="top">
                <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', height: '100%', cursor: 'default' }}>
                  <Box sx={{ height: `${Math.max((c.people / maxCentury) * 100, 1.5)}%`, backgroundColor: BAR, borderRadius: '4px 4px 0 0', '&:hover': { backgroundColor: 'var(--primary-40)' } }} />
                </Box>
              </Tooltip>
            ))}
          </Box>
          <Box sx={{ display: 'flex', gap: '2px', mt: 0.5 }}>
            {sh.by_century.map((c) => (
              <Typography key={c.century} variant="caption" sx={{ flex: 1, textAlign: 'center', color: 'var(--fg-3)', fontSize: 11 }}>
                {(c.century - 1) * 100}s
              </Typography>
            ))}
          </Box>
        </Card>
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2, mt: 2 }}>
        <RankList title="Most common surnames" rows={sh.top_surnames} />
        <RankList title="Most common birthplaces" rows={sh.top_places} />
      </Box>
    </Box>
  );
}

function RankList({ title, rows }: { title: string; rows: Array<{ name: string; people: number }> }) {
  const max = Math.max(...rows.map((r) => r.people), 1);
  return (
    <Card>
      <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>
        {title}
      </Typography>
      <Stack spacing={0.5}>
        {rows.map((r) => (
          <Box key={r.name} sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 120px 40px', gap: 1, alignItems: 'center' }}>
            <Typography variant="body2" noWrap>
              {r.name}
            </Typography>
            <Box sx={{ height: 6, borderRadius: 999, backgroundColor: 'var(--neutral-94)', overflow: 'hidden' }}>
              <Box sx={{ width: `${(r.people / max) * 100}%`, height: '100%', backgroundColor: BAR }} />
            </Box>
            <Typography variant="caption" sx={{ textAlign: 'right', color: 'var(--fg-2)', fontFeatureSettings: '"tnum"' }}>
              {r.people}
            </Typography>
          </Box>
        ))}
      </Stack>
    </Card>
  );
}

function Activity({ s }: { s: RepoStats }) {
  const a = s.activity;
  // Start at the first week with any change (a young archive has no earlier history).
  const firstActive = a.weeks.findIndex((w) => w.you + w.agents > 0);
  const weeks = firstActive > 0 ? a.weeks.slice(firstActive) : a.weeks;
  const max = Math.max(...weeks.map((w) => w.you + w.agents), 1);
  const H = 140;
  return (
    <Box>
      <SectionHeading flush meta={`${fmt(a.total_commits)} changes in all${a.first_commit ? ` since ${new Date(a.first_commit).getFullYear()}` : ''}`}>
        Activity
      </SectionHeading>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '2fr 1fr' }, gap: 2, mt: 1.5, alignItems: 'start' }}>
        <Card>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1.5, gap: 2, flexWrap: 'wrap' }}>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              Changes per week{weeks.length < a.weeks.length ? '' : ', last 12 months'}
            </Typography>
            <Stack direction="row" sx={{ gap: 2 }} aria-label="Legend">
              {[
                ['You', YOU],
                ['Agents', AGENTS],
              ].map(([l, c]) => (
                <Box key={l} sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                  <Box sx={{ width: 10, height: 10, borderRadius: '2px', backgroundColor: c }} />
                  <Typography variant="caption" sx={{ color: 'var(--fg-2)' }}>
                    {l}
                  </Typography>
                </Box>
              ))}
            </Stack>
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'flex-end', gap: '2px', height: H }} data-testid="activity-chart">
            {weeks.map((w) => {
              const total = w.you + w.agents;
              return (
                <Tooltip
                  key={w.week}
                  placement="top"
                  title={`Week of ${new Date(w.week).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}: ${fmt(w.you)} by you, ${fmt(w.agents)} by agents`}
                >
                  <Box sx={{ flex: 1, height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', gap: total && w.you && w.agents ? '2px' : 0 }}>
                    {w.agents > 0 && <Box sx={{ height: `${(w.agents / max) * 100}%`, minHeight: 2, backgroundColor: AGENTS, borderRadius: '4px 4px 0 0' }} />}
                    {w.you > 0 && <Box sx={{ height: `${(w.you / max) * 100}%`, minHeight: 2, backgroundColor: YOU, borderRadius: w.agents ? 0 : '4px 4px 0 0' }} />}
                    {total === 0 && <Box sx={{ height: '1px', backgroundColor: 'var(--neutral-90)' }} />}
                  </Box>
                </Tooltip>
              );
            })}
          </Box>
          <Typography variant="caption" sx={{ color: 'var(--fg-3)', display: 'block', mt: 1 }}>
            {fmt(a.commits_last_year)} changes in the last 12 months · busiest week {fmt(max)}
          </Typography>
        </Card>
        <Card>
          <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>
            Who made them
          </Typography>
          <Stack spacing={0.5} sx={{ mb: 2 }}>
            {a.by_author.slice(0, 6).map((r) => (
              <Box key={r.author} sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
                <Typography variant="body2" noWrap sx={{ color: 'var(--fg-2)' }}>
                  {r.author === 'you' ? 'You' : r.author}
                </Typography>
                <Typography variant="body2" sx={{ fontFeatureSettings: '"tnum"' }}>
                  {fmt(r.commits)}
                </Typography>
              </Box>
            ))}
          </Stack>
          <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>
            What they were
          </Typography>
          <Stack spacing={0.5}>
            {a.by_operation.map((r) => (
              <Box key={r.operation} sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
                <Typography variant="body2" sx={{ color: 'var(--fg-2)' }}>
                  {r.operation[0]!.toUpperCase() + r.operation.slice(1)}
                </Typography>
                <Typography variant="body2" sx={{ fontFeatureSettings: '"tnum"' }}>
                  {fmt(r.commits)}
                </Typography>
              </Box>
            ))}
          </Stack>
        </Card>
      </Box>
      <Card sx={{ mt: 2 }}>
        <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>
          Latest changes
        </Typography>
        <Stack spacing={0.75}>
          {a.recent.map((r, i) => (
            <Box key={i} sx={{ display: 'grid', gridTemplateColumns: '110px minmax(0, 1fr) 200px', gap: 1.5 }}>
              <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
                {formatRelativeTime(r.date)}
              </Typography>
              <Typography variant="body2" noWrap title={r.subject}>
                {r.subject}
              </Typography>
              <Typography variant="caption" noWrap sx={{ color: 'var(--fg-2)' }}>
                {r.author === 'you' ? 'You' : r.author}
              </Typography>
            </Box>
          ))}
        </Stack>
      </Card>
    </Box>
  );
}

function Storage({ s }: { s: RepoStats }) {
  const st = s.storage;
  const kinds = { images: 'Images', documents: 'Documents', other: 'Other files' } as const;
  return (
    <Box>
      <SectionHeading flush>Storage</SectionHeading>
      <Box sx={{ ...grid(150), mt: 1.5 }}>
        <Tile label="Archive files" value={formatBytes(st.total_bytes)} sub={`${fmt(st.files)} files`} />
        <Tile label="Git history" value={formatBytes(st.git_bytes)} sub="compressed" />
        {st.attachments_by_kind.map((k) => (
          <Tile key={k.kind} label={kinds[k.kind]} value={formatBytes(k.bytes)} sub={`${fmt(k.files)} files`} />
        ))}
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2, mt: 2 }}>
        <Card>
          <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>
            By folder
          </Typography>
          <Stack spacing={0.5}>
            {st.by_area.map((r) => (
              <Box key={r.area} sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 80px 90px', gap: 1 }}>
                <Typography variant="body2" sx={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-label)' }}>
                  {r.area}/
                </Typography>
                <Typography variant="caption" sx={{ color: 'var(--fg-3)', textAlign: 'right' }}>
                  {fmt(r.files)} files
                </Typography>
                <Typography variant="body2" sx={{ textAlign: 'right', fontFeatureSettings: '"tnum"' }}>
                  {formatBytes(r.bytes)}
                </Typography>
              </Box>
            ))}
          </Stack>
        </Card>
        <Card>
          <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>
            Largest media files
          </Typography>
          <Stack spacing={0.5}>
            {st.largest.map((r) => (
              <Box key={r.path} sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 80px', gap: 1 }}>
                <Typography variant="body2" noWrap title={r.path} sx={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-label)' }}>
                  {r.path.split('/').pop()}
                </Typography>
                <Typography variant="body2" sx={{ textAlign: 'right', fontFeatureSettings: '"tnum"' }}>
                  {formatBytes(r.bytes)}
                </Typography>
              </Box>
            ))}
          </Stack>
        </Card>
      </Box>
    </Box>
  );
}
