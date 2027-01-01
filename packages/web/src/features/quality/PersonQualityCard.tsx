import { Alert, Box, Button, ButtonBase, Skeleton, Stack, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from '../../ui/Link';
import { Icon, SectionHeading } from '../../ui';
import { readLineageAnchor } from '../person/use-lineage-path';
import { createTodosFromIssues, type Area, type PersonIssue, type PersonTab, type Rag } from '../../api/quality';
import { RAG_BG, RAG_COLOR, RAG_LABEL } from './RagDot';
import { usePersonQuality } from './use-person-quality';
import { lineageLabel } from './IssueTable';
import { Can } from '../../auth/Can';

/**
 * Epic 23 — "Record quality" on a person's Overview: the red/amber/green
 * light, the four areas, and each problem with a link to the tab that shows
 * it and a button to turn it into a to-do.
 */

const AREAS: Array<[Area, string]> = [
  ['missing', 'Missing data'],
  ['inconsistent', 'Consistency'],
  ['evidence', 'Evidence'],
  ['duplicates', 'Duplicates'],
];
const ragOf = (s: number): Rag => (s >= 85 ? 'green' : s >= 60 ? 'amber' : 'red');
type JumpTab = Exclude<PersonTab, 'overview'>;

export function PersonQualityCard({ personId, onJumpToTab }: { personId: string; onJumpToTab: (tab: JumpTab) => void }) {
  const q = usePersonQuality(personId);
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const d = q.data?.data;

  const makeTodo = async (check: string) => {
    setBusy(check);
    setError(null);
    try {
      await createTodosFromIssues({ check, person_ids: [personId], home: readLineageAnchor() });
      await qc.invalidateQueries({ queryKey: ['quality'] });
      await qc.invalidateQueries({ queryKey: ['todos'] });
    } catch (e) {
      setError((e as Error).message || 'Could not create the to-do');
    } finally {
      setBusy(null);
    }
  };

  if (q.isLoading) return <Skeleton variant="rectangular" height={140} sx={{ borderRadius: 'var(--radius-lg)' }} />;
  if (!d) return null;
  // One row per check (a check can fire several times).
  const byCheck = new Map<string, PersonIssue[]>();
  for (const i of d.issues) byCheck.set(i.check, [...(byCheck.get(i.check) ?? []), i]);

  return (
    <Box id="record-quality" data-testid="person-quality-card" sx={{ scrollMarginTop: 96 }}>
      <SectionHeading meta={`${lineageLabel(d)} · ranked ${d.rank.toLocaleString('en-US')} of ${d.of.toLocaleString('en-US')}, weakest first`}>Record quality</SectionHeading>
      <Box sx={{ p: 2, borderRadius: 'var(--radius-lg)', border: '1px solid var(--border-1)', backgroundColor: 'var(--neutral-99)' }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'auto 1fr' }, gap: 3, alignItems: 'center' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <Box sx={{ width: 44, height: 44, borderRadius: '50%', display: 'grid', placeItems: 'center', backgroundColor: RAG_BG[d.rag] }}>
              <Box sx={{ width: 18, height: 18, borderRadius: '50%', backgroundColor: RAG_COLOR[d.rag] }} />
            </Box>
            <Box>
              <Typography variant="body1" sx={{ fontWeight: 600 }}>
                {RAG_LABEL[d.rag]}
              </Typography>
              <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
                {d.score}/100 · {d.issues.length ? `${d.issues.length} problem${d.issues.length === 1 ? '' : 's'}` : 'no problems found'}
              </Typography>
            </Box>
          </Box>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 2 }}>
            {AREAS.map(([a, l]) => (
              <Box key={a}>
                <Typography variant="caption" sx={{ color: 'var(--fg-3)' }} noWrap>
                  {l}
                </Typography>
                <Box sx={{ height: 6, borderRadius: 999, backgroundColor: 'var(--neutral-94)', overflow: 'hidden', mt: 0.5 }} role="img" aria-label={`${l} ${d.areas[a]} of 100`}>
                  <Box sx={{ width: `${d.areas[a]}%`, height: '100%', backgroundColor: RAG_COLOR[ragOf(d.areas[a])] }} />
                </Box>
              </Box>
            ))}
          </Box>
        </Box>

        {error && (
          <Alert severity="error" sx={{ mt: 2 }} onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
        {byCheck.size > 0 && (
          <Stack spacing={0} sx={{ mt: 2, borderTop: '1px solid var(--border-1)' }}>
            {[...byCheck.entries()].map(([check, issues]) => {
              const first = issues[0]!;
              const hasTodo = d.open_todo_checks.includes(check);
              return (
                <Box
                  key={check}
                  data-testid={`person-issue-${check}`}
                  sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: 2, alignItems: 'start', py: 1.25, borderBottom: '1px solid var(--border-1)', '&:last-of-type': { borderBottom: 0 } }}
                >
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: 500 }}>
                      {first.title}
                      {issues.length > 1 && <span style={{ color: 'var(--fg-3)', fontWeight: 400 }}> · {issues.length}</span>}
                    </Typography>
                    {issues.slice(0, 3).map((i, k) => (
                      <Typography key={k} variant="caption" sx={{ display: 'block', color: 'var(--fg-2)' }}>
                        {i.detail}
                      </Typography>
                    ))}
                    {issues.length > 3 && (
                      <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
                        +{issues.length - 3} more
                      </Typography>
                    )}
                  </Box>
                  <Stack direction="row" sx={{ gap: 0.5, alignItems: 'center' }}>
                    {first.tab !== 'overview' && (
                      <ButtonBase
                        onClick={() => onJumpToTab(first.tab as JumpTab)}
                        sx={{ color: 'var(--primary-40)', fontSize: 'var(--text-label)', px: 1, py: 0.5, borderRadius: 1 }}
                      >
                        Show
                      </ButtonBase>
                    )}
                    {first.other_id && (
                      <ButtonBase component={Link} to={`/people/${first.other_id}`} sx={{ color: 'var(--primary-40)', fontSize: 'var(--text-label)', px: 1, py: 0.5, borderRadius: 1 }}>
                        Other person
                      </ButtonBase>
                    )}
                    {hasTodo ? (
                      <Typography variant="caption" sx={{ display: 'inline-flex', gap: 0.5, alignItems: 'center', color: 'var(--success)', px: 1 }}>
                        <Icon name="task_alt" style={{ fontSize: 16 }} /> To-do open
                      </Typography>
                    ) : (
                      <Can cap="write">
                        <Button size="small" onClick={() => void makeTodo(check)} disabled={busy !== null} sx={{ minWidth: 0 }}>
                          Make to-do
                        </Button>
                      </Can>
                    )}
                  </Stack>
                </Box>
              );
            })}
          </Stack>
        )}
      </Box>
    </Box>
  );
}
