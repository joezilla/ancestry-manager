import { Box, Button, Chip, Skeleton, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ProblemDetailsDisplay } from '../../ui';
import { getQualityPeople, type Area, type Lineage, type Rag } from '../../api/quality';
import { RAG_COLOR, RAG_LABEL, RagDot } from './RagDot';
import { lineageLabel } from './IssueTable';

/** Epic 23 — everyone's record quality, weakest first, to work down the list. */

const PAGE = 100;
const AREAS: Array<[Area, string]> = [
  ['missing', 'Missing'],
  ['inconsistent', 'Consistency'],
  ['evidence', 'Evidence'],
  ['duplicates', 'Duplicates'],
];
const ragOf = (s: number): Rag => (s >= 85 ? 'green' : s >= 60 ? 'amber' : 'red');

export function PeopleScores({ homeId }: { homeId: string | null }) {
  const [params, setParams] = useSearchParams();
  const rag = (['red', 'amber', 'green'] as Rag[]).filter((r) => (params.get('rag') ?? '').split(',').includes(r));
  const line = params.get('line') === '1';
  const [q, setQ] = useState('');
  const lineage: Lineage[] | undefined = line ? ['ancestor'] : undefined;
  const query = useInfiniteQuery({
    queryKey: ['quality', 'people', homeId ?? '', rag.join(','), line, q.trim()],
    queryFn: ({ pageParam, signal }) =>
      getQualityPeople({ home: homeId, ...(lineage ? { lineage } : {}), ...(rag.length ? { rag } : {}), ...(q.trim() ? { q: q.trim() } : {}), limit: PAGE, offset: pageParam }, { signal }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => {
      const loaded = all.reduce((n, p) => n + p.data.rows.length, 0);
      return loaded < last.data.total ? loaded : undefined;
    },
  });
  const setParam = (k: string, v: string | null) => {
    const n = new URLSearchParams(params);
    if (v) n.set(k, v);
    else n.delete(k);
    setParams(n, { replace: true });
  };
  const toggleRag = (r: Rag) => {
    const next = rag.includes(r) ? rag.filter((x) => x !== r) : [...rag, r];
    setParam('rag', next.length ? next.join(',') : null);
  };
  const rows = query.data?.pages.flatMap((p) => p.data.rows) ?? [];
  const total = query.data?.pages[0]?.data.total;

  return (
    <Box data-testid="people-scores">
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 2 }}>
        <Chip
          size="small"
          clickable
          label="Your line only"
          onClick={() => setParam('line', line ? null : '1')}
          variant={line ? 'filled' : 'outlined'}
          aria-pressed={line}
          sx={line ? { backgroundColor: 'var(--primary-95)', color: 'var(--primary-30)' } : {}}
        />
        {(['red', 'amber', 'green'] as Rag[]).map((r) => (
          <Chip
            key={r}
            size="small"
            clickable
            onClick={() => toggleRag(r)}
            aria-pressed={rag.includes(r)}
            variant={rag.includes(r) ? 'filled' : 'outlined'}
            icon={<Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: RAG_COLOR[r], ml: '8px !important' }} />}
            label={RAG_LABEL[r]}
            sx={rag.includes(r) ? { backgroundColor: 'var(--neutral-94)' } : {}}
          />
        ))}
        <TextField
          size="small"
          placeholder="Find a person"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          slotProps={{ htmlInput: { 'aria-label': 'Find a person' } }}
          sx={{ ml: 'auto', width: 220, '& .MuiInputBase-root': { height: 32, fontSize: 'var(--text-label)' } }}
        />
      </Box>
      <Typography variant="body2" sx={{ color: 'var(--fg-3)', mb: 1.5 }}>
        Weakest records first{total !== undefined ? ` · ${total.toLocaleString('en-US')} people` : ''}. Each starts at 100 and loses points per problem.
      </Typography>

      {query.isLoading ? (
        <Stack spacing={1}>
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} variant="rectangular" height={44} sx={{ borderRadius: 'var(--radius-md)' }} />
          ))}
        </Stack>
      ) : query.isError ? (
        <ProblemDetailsDisplay error={query.error} />
      ) : (
        <Box sx={{ border: '1px solid var(--border-1)', borderRadius: 'var(--radius-md)', overflow: 'hidden', backgroundColor: 'var(--neutral-99)' }}>
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: 'minmax(0, 1.6fr) 150px 56px repeat(4, 64px) minmax(0, 1fr) 70px',
              gap: 1,
              px: 1.5,
              py: 0.75,
              backgroundColor: 'var(--neutral-96)',
              borderBottom: '1px solid var(--border-1)',
              fontSize: 'var(--text-label)',
              color: 'var(--fg-3)',
            }}
          >
            <span>Person</span>
            <span>Relation to you</span>
            <span>Score</span>
            {AREAS.map(([a, l]) => (
              <span key={a}>{l}</span>
            ))}
            <span>Biggest problem</span>
            <span>To-dos</span>
          </Box>
          {rows.map((r) => (
            <Box
              key={r.id}
              data-testid={`people-row-${r.id}`}
              sx={{
                display: 'grid',
                gridTemplateColumns: 'minmax(0, 1.6fr) 150px 56px repeat(4, 64px) minmax(0, 1fr) 70px',
                gap: 1,
                alignItems: 'center',
                px: 1.5,
                py: 0.75,
                borderBottom: '1px solid var(--border-1)',
                '&:last-of-type': { borderBottom: 0 },
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
                <RagDot rag={r.rag} score={r.score} />
                <Typography variant="body2" component={Link} to={`/people/${r.id}`} noWrap sx={{ color: 'var(--primary-40)', fontWeight: 500, textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}>
                  {r.name}
                </Typography>
              </Box>
              <Typography variant="caption" sx={{ color: 'var(--fg-2)' }}>
                {lineageLabel(r)}
              </Typography>
              <Typography variant="body2" sx={{ fontFeatureSettings: '"tnum"', color: 'var(--fg-1)' }}>
                {r.score}
              </Typography>
              {AREAS.map(([a, l]) => (
                <Tooltip key={a} title={`${l}: ${r.areas[a]}/100`}>
                  <Box sx={{ height: 6, borderRadius: 999, backgroundColor: 'var(--neutral-94)', overflow: 'hidden' }} aria-label={`${l} ${r.areas[a]} of 100`} role="img">
                    <Box sx={{ width: `${r.areas[a]}%`, height: '100%', backgroundColor: RAG_COLOR[ragOf(r.areas[a])] }} />
                  </Box>
                </Tooltip>
              ))}
              <Typography variant="caption" sx={{ color: 'var(--fg-2)' }} noWrap>
                {r.top_issue ? `${r.top_issue}${r.issues > 1 ? ` +${r.issues - 1}` : ''}` : '—'}
              </Typography>
              <Typography variant="caption" component={r.open_todos ? Link : 'span'} to={`/people/${r.id}?tab=todos`} sx={{ color: r.open_todos ? 'var(--primary-40)' : 'var(--fg-3)', textDecoration: 'none' }}>
                {r.open_todos || '—'}
              </Typography>
            </Box>
          ))}
          {rows.length === 0 && (
            <Typography variant="body2" sx={{ p: 2, color: 'var(--fg-3)' }}>
              Nobody matches.
            </Typography>
          )}
        </Box>
      )}
      {query.hasNextPage && (
        <Box sx={{ textAlign: 'center', mt: 2 }}>
          <Button onClick={() => void query.fetchNextPage()} disabled={query.isFetchingNextPage}>
            Show more
          </Button>
        </Box>
      )}
    </Box>
  );
}
