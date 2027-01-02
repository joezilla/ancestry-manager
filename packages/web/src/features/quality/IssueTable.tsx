import { Alert, Box, Button, ButtonBase, Checkbox, Chip, Skeleton, Stack, Typography } from '@mui/material';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from '../../ui/Link';
import { Icon, ProblemDetailsDisplay } from '../../ui';
import { slugifyDisplayName } from '../disambiguation/slug-shim';
import { createTodosFromIssues, getQualityIssues, type IssueRow, type Lineage } from '../../api/quality';
import { RagDot } from './RagDot';
import { Can } from '../../auth/Can';

/**
 * Epic 23 — the people one check affects, your line first. Each name opens
 * the person on the tab that shows the problem; issues become to-dos one by
 * one or in bulk (people who already have one open for this check are skipped).
 */

const PAGE = 100;
type LineageFilter = 'all' | 'line' | 'close' | 'other';
const FILTER_LINEAGE: Record<LineageFilter, Lineage[] | undefined> = {
  all: undefined,
  line: ['ancestor'],
  close: ['close'],
  other: ['other'],
};

export function lineageLabel(r: { lineage: Lineage; generation?: number }): string {
  if (r.lineage === 'home') return 'You';
  if (r.lineage === 'ancestor') {
    const g = r.generation ?? 0;
    return g === 1 ? 'Parent' : g === 2 ? 'Grandparent' : `Ancestor · gen ${g}`;
  }
  return r.lineage === 'close' ? 'Close family' : 'Other';
}

export function IssueTable({ check, homeId, onBack }: { check: string; homeId: string | null; onBack: () => void }) {
  const qc = useQueryClient();
  const [filter, setFilter] = useState<LineageFilter>('all');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ severity: 'success' | 'error' | 'info'; text: string } | null>(null);
  const lineage = FILTER_LINEAGE[filter];
  const q = useInfiniteQuery({
    queryKey: ['quality', 'issues', check, homeId ?? '', filter],
    queryFn: ({ pageParam, signal }) =>
      getQualityIssues({ check, home: homeId, ...(lineage ? { lineage } : {}), limit: PAGE, offset: pageParam }, { signal }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => {
      const loaded = all.reduce((n, p) => n + p.data.rows.length, 0);
      return loaded < last.data.total ? loaded : undefined;
    },
  });
  const first = q.data?.pages[0]?.data;
  const rows = q.data?.pages.flatMap((p) => p.data.rows) ?? [];
  const selectable = rows.filter((r) => !r.has_open_todo);
  const isDup = check === 'possible-duplicate';

  const makeTodos = async (ids: string[]) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await createTodosFromIssues({ check, person_ids: ids, home: homeId });
      const { created, skipped } = res.data;
      setNotice({
        severity: created.length ? 'success' : 'info',
        text: `${created.length} to-do${created.length === 1 ? '' : 's'} created${skipped.length ? `, ${skipped.length} skipped (already open)` : ''}.`,
      });
      setSelected(new Set());
      await qc.invalidateQueries({ queryKey: ['quality'] });
      await qc.invalidateQueries({ queryKey: ['todos'] });
    } catch (e) {
      setNotice({ severity: 'error', text: (e as Error).message || 'Could not create the to-dos' });
    } finally {
      setBusy(false);
    }
  };

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const allOn = selectable.length > 0 && selectable.every((r) => selected.has(r.person_id));

  return (
    <Box data-testid="issue-table">
      <ButtonBase onClick={onBack} sx={{ display: 'inline-flex', gap: 0.5, alignItems: 'center', color: 'var(--primary-40)', fontSize: 'var(--text-label)', mb: 1.5, borderRadius: 1 }}>
        <Icon name="arrow_back" style={{ fontSize: 16 }} /> All checks
      </ButtonBase>
      {first && (
        <Box sx={{ mb: 2 }}>
          <Typography component="h2" sx={{ fontFamily: 'var(--font-display)', fontSize: 'var(--text-title)', color: 'var(--fg-1)' }}>
            {first.check.title}
          </Typography>
          <Typography variant="body2" sx={{ color: 'var(--fg-3)', mt: 0.5 }}>
            {first.check.area_label} · {first.check.hint}
          </Typography>
        </Box>
      )}

      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap', mb: 1.5 }}>
        <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap' }}>
          {(['all', 'line', 'close', 'other'] as LineageFilter[]).map((f) => (
            <Chip
              key={f}
              size="small"
              clickable
              label={f === 'all' ? 'Everyone' : f === 'line' ? 'Your line' : f === 'close' ? 'Close family' : 'Others'}
              onClick={() => {
                setFilter(f);
                setSelected(new Set());
              }}
              variant={filter === f ? 'filled' : 'outlined'}
              aria-pressed={filter === f}
              sx={filter === f ? { backgroundColor: 'var(--primary-95)', color: 'var(--primary-30)' } : {}}
            />
          ))}
          {first && (
            <Typography variant="body2" sx={{ color: 'var(--fg-3)', alignSelf: 'center', ml: 1 }}>
              {first.total.toLocaleString('en-US')} {isDup ? 'pairs' : first.total === 1 ? 'person' : 'people'}
            </Typography>
          )}
        </Stack>
        <Can cap="write">
          <Button
            variant="contained"
            size="small"
            disabled={selected.size === 0 || busy}
            startIcon={<Icon name="add_task" />}
            onClick={() => void makeTodos([...selected])}
            data-testid="issue-make-todos"
          >
            {selected.size ? `Create ${selected.size} to-do${selected.size === 1 ? '' : 's'}` : 'Create to-dos'}
          </Button>
        </Can>
      </Box>

      {notice && (
        <Alert severity={notice.severity} onClose={() => setNotice(null)} sx={{ mb: 2 }}>
          {notice.text}
        </Alert>
      )}

      {q.isLoading ? (
        <Stack spacing={1}>
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} variant="rectangular" height={52} sx={{ borderRadius: 'var(--radius-md)' }} />
          ))}
        </Stack>
      ) : q.isError ? (
        <ProblemDetailsDisplay error={q.error} />
      ) : rows.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          Nobody here.
        </Typography>
      ) : (
        <Box sx={{ border: '1px solid var(--border-1)', borderRadius: 'var(--radius-md)', overflow: 'hidden', backgroundColor: 'var(--neutral-99)' }}>
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: '40px minmax(0, 1.2fr) 140px minmax(0, 2fr) 120px',
              alignItems: 'center',
              px: 1,
              py: 0.5,
              borderBottom: '1px solid var(--border-1)',
              backgroundColor: 'var(--neutral-96)',
              fontSize: 'var(--text-label)',
              color: 'var(--fg-3)',
            }}
          >
            <Checkbox
              size="small"
              checked={allOn}
              indeterminate={!allOn && selectable.some((r) => selected.has(r.person_id))}
              disabled={selectable.length === 0}
              onChange={(e) => setSelected(e.target.checked ? new Set(selectable.map((r) => r.person_id)) : new Set())}
              slotProps={{ input: { 'aria-label': 'Select all without a to-do' } }}
            />
            <span>{isDup ? 'Pair' : 'Person'}</span>
            <span>Relation to you</span>
            <span>What’s wrong</span>
            <span>To-do</span>
          </Box>
          {rows.map((r) => (
            <IssueRowView
              key={r.person_id}
              row={r}
              tab={first?.check.tab ?? 'overview'}
              isDup={isDup}
              selected={selected.has(r.person_id)}
              onToggle={() => toggle(r.person_id)}
              onMake={() => void makeTodos([r.person_id])}
              busy={busy}
            />
          ))}
        </Box>
      )}
      {q.hasNextPage && (
        <Box sx={{ textAlign: 'center', mt: 2 }}>
          <Button onClick={() => void q.fetchNextPage()} disabled={q.isFetchingNextPage}>
            Show more
          </Button>
        </Box>
      )}
    </Box>
  );
}

function IssueRowView({
  row,
  tab,
  isDup,
  selected,
  onToggle,
  onMake,
  busy,
}: {
  row: IssueRow;
  tab: string;
  isDup: boolean;
  selected: boolean;
  onToggle: () => void;
  onMake: () => void;
  busy: boolean;
}) {
  const href = `/people/${row.person_id}?tab=${tab}`;
  const born = (y: number | null) => (y ? ` · b. ${y}` : '');
  return (
    <Box
      data-testid={`issue-row-${row.person_id}`}
      sx={{
        display: 'grid',
        gridTemplateColumns: '40px minmax(0, 1.2fr) 140px minmax(0, 2fr) 120px',
        alignItems: 'start',
        px: 1,
        py: 1,
        borderBottom: '1px solid var(--border-1)',
        '&:last-of-type': { borderBottom: 0 },
        backgroundColor: selected ? 'var(--primary-95)' : 'transparent',
      }}
    >
      <Checkbox
        size="small"
        checked={selected}
        disabled={row.has_open_todo}
        onChange={onToggle}
        sx={{ mt: -0.5 }}
        slotProps={{ input: { 'aria-label': `Select ${row.name}` } }}
      />
      <Box sx={{ minWidth: 0 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <RagDot rag={row.rag} score={row.score} />
          <Typography variant="body2" component={Link} to={href} sx={{ color: 'var(--primary-40)', fontWeight: 500, textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }} noWrap>
            {row.name}
          </Typography>
        </Box>
        {row.birth_year && (
          <Typography variant="caption" sx={{ color: 'var(--fg-3)', ml: 2.25 }}>
            b. {row.birth_year}
          </Typography>
        )}
        {isDup && row.other && (
          <Box sx={{ ml: 2.25, mt: 0.5 }}>
            <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
              and{' '}
            </Typography>
            <Typography variant="caption" component={Link} to={`/people/${row.other.id}`} sx={{ color: 'var(--primary-40)', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}>
              {row.other.name}
              {born(row.other.birth_year)}
            </Typography>
            {slugifyDisplayName(row.name) === slugifyDisplayName(row.other.name) && (
              <Typography variant="caption" component={Link} to={`/disambiguation/${slugifyDisplayName(row.name)}`} sx={{ color: 'var(--primary-40)', ml: 1 }}>
                Compare
              </Typography>
            )}
          </Box>
        )}
      </Box>
      <Typography variant="caption" sx={{ color: 'var(--fg-2)', pt: 0.25 }}>
        {lineageLabel(row)}
      </Typography>
      <Box sx={{ minWidth: 0 }}>
        {row.issues.slice(0, 3).map((i, k) => (
          <Typography key={k} variant="body2" sx={{ color: 'var(--fg-1)' }}>
            {i.detail}
          </Typography>
        ))}
        {row.issues.length > 3 && (
          <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
            +{row.issues.length - 3} more
          </Typography>
        )}
      </Box>
      <Box>
        {row.has_open_todo ? (
          <Typography
            variant="caption"
            component={Link}
            to={`/people/${row.person_id}?tab=todos`}
            sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, color: 'var(--success)', textDecoration: 'none' }}
          >
            <Icon name="task_alt" style={{ fontSize: 16 }} /> To-do open
          </Typography>
        ) : (
          <Can cap="write">
            <Button size="small" onClick={onMake} disabled={busy} sx={{ minWidth: 0, px: 1 }}>
              Make to-do
            </Button>
          </Can>
        )}
      </Box>
    </Box>
  );
}
