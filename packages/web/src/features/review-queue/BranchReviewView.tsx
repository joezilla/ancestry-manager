import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Checkbox, Chip, FormControlLabel, Link as MuiLink, Skeleton, Stack, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../../api';
import { branchesKey, getBranches, mergeBranch, mergesKey, planBranchMerge, type MergePlan, type MergePlanEntry, type MergeProblem, type MergeResolution } from '../../api/branches';
import { getEntityDiff } from '../../api/diff';
import { queryClient as mainQueryClient } from '../../api/query-client';
import { useCanOnMain } from '../../auth/use-can';
import { useSession } from '../../auth/session-store';
import { isMe, reviewItemTitle, whoseLine } from '../../branch/branch-words';
import { Icon, IdCopy, ProblemDetailsDisplay, unknownLabel, useListKeyboard } from '../../ui';
import { Link as RouterLink } from '../../ui/Link';
import { useNavigate } from '../../ui/useAppNavigate';
import { useUrlParams } from '../../ui/useUrlState';
import { EntityDiff } from './EntityDiff';
import { MergeConflictField } from './MergeConflictField';
import { ReasoningDialog } from './ReasoningDialog';
import { relativeTime } from './ReviewQueueTable';
import { buildMergeRequest, changeWord, conflictLabel, openConflicts, orderEntries, summaryByType, type Decisions, type Resolutions } from './branch-review';

/**
 * Story 29.7 (AC2–AC9; git-refs-spec §11; UX §11.10 `BranchReviewItem`) — a
 * branch waiting for review, decided record by record in the review queue:
 * the summary by type, each record's changes, approve or reject with the
 * queue's reasoning dialog, conflicts settled inline, then one merge into
 * main through 29.6's API (`decisions[]`, `all`, `tip`, `main`).
 *
 * URL: `name` (the branch) and `record` (the focused record; the first one by
 * default, left out). Decisions are unsaved input, so they stay out of the URL
 * (ui-rules §2.2). Keys: j/k, a/r, Shift+A (docs/ui/keyboard-conventions.md).
 */

const problemOf = (e: unknown) => (e instanceof ApiError ? (e.problem as { code?: string; detail?: string; problems?: MergeProblem[]; conflicts?: { id: string; paths: string[] }[]; ids?: string[] }) : null);
const STALE = new Set(['branch_moved', 'main_moved']);

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof Element)) return false;
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName)) return true;
  return t.closest('[contenteditable=""], [contenteditable="true"]') !== null;
}

function RecordDiff({ entry, plan }: { entry: MergePlanEntry; plan: MergePlan }) {
  const q = useQuery({
    queryKey: ['branch-review-diff', entry.id, plan.merge_base, plan.tip],
    queryFn: async ({ signal }) => (await getEntityDiff(entry.id, plan.merge_base, plan.tip, { signal })).data,
    retry: false,
    staleTime: 60_000,
  });
  if (q.isLoading) return <Skeleton variant="rectangular" height={72} sx={{ borderRadius: 'var(--radius-md)' }} />;
  if (q.isError) return <ProblemDetailsDisplay error={q.error} />;
  if (!q.data) return null;
  return (
    <Box sx={{ overflowX: 'auto', minWidth: 0 }} data-testid="branch-record-diff">
      <EntityDiff change={q.data.change} names={q.data.names} heading={null} labels={{ before: 'Before the branch', after: 'On the branch' }} />
    </Box>
  );
}

export function BranchReviewView() {
  const { get, set } = useUrlParams();
  const name = get('name') ?? '';
  const recordParam = get('record');
  // Merging is a main-only action: the role decides, not the viewed branch (as History, review 29.2).
  const canApprove = useCanOnMain('approve');
  const me = useSession((s) => s.user?.username ?? null);
  const qc = useQueryClient();
  const navigate = useNavigate();

  const branchesQ = useQuery({ queryKey: branchesKey, queryFn: ({ signal }) => getBranches({ signal }), retry: false, staleTime: 30_000 });
  const branch = branchesQ.data?.data.branches.find((b) => b.name === name) ?? null;
  const planQ = useQuery({
    queryKey: ['branch-review-plan', name],
    queryFn: async () => (await planBranchMerge(name)).data,
    enabled: name.length > 0,
    retry: false,
    gcTime: 0,
  });
  const plan = planQ.data;
  const ordered = useMemo(() => (plan ? orderEntries(plan.entries) : []), [plan]);
  const names = useMemo(() => Object.fromEntries((plan?.entries ?? []).filter((e) => e.name).map((e) => [e.id, e.name!])), [plan]);
  const labelOf = useCallback((e: MergePlanEntry) => e.name ?? unknownLabel(e.id), []);

  const [decisions, setDecisions] = useState<Decisions>({});
  const [resolutions, setResolutions] = useState<Resolutions>({});
  const [dialog, setDialog] = useState<{ kind: 'approve' | 'reject'; id: string } | null>(null);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [keep, setKeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mergeError, setMergeError] = useState<{ text: string; lines: string[] } | null>(null);
  const [stale, setStale] = useState(false);
  const [conflictHint, setConflictHint] = useState<string | null>(null);

  const focusedIndex = Math.max(0, recordParam ? ordered.findIndex((e) => e.id === recordParam) : 0);
  const focused = ordered[focusedIndex] ?? null;
  const focusRecord = useCallback(
    (id: string, history: 'push' | 'replace') => set({ record: id === ordered[0]?.id ? null : id }, history),
    [ordered, set],
  );

  const pending = branch?.pending_proposals ?? 0;
  const req = useMemo(() => buildMergeRequest(plan ?? { entries: [] }, decisions, resolutions), [plan, decisions, resolutions]);
  const decidedCount = Object.keys(decisions).filter((id) => ordered.some((e) => e.id === id)).length;
  const mayDecide = canApprove && !!plan && plan.entries.length > 0;
  const mayMerge = mayDecide && pending === 0;

  const rowRefs = useRef<Record<string, HTMLElement | null>>({});
  useEffect(() => {
    if (focused && recordParam) rowRefs.current[focused.id]?.scrollIntoView?.({ block: 'nearest' });
  }, [focused, recordParam]);

  const nextUndecided = (after: string, d: Decisions) => {
    const i = ordered.findIndex((e) => e.id === after);
    return [...ordered.slice(i + 1), ...ordered.slice(0, i)].find((e) => !d[e.id]) ?? null;
  };

  const askApprove = (e: MergePlanEntry) => {
    if (openConflicts(e, resolutions).length > 0) {
      setConflictHint(e.id);
      focusRecord(e.id, 'replace');
      setTimeout(() => document.querySelector<HTMLInputElement>(`[data-record="${e.id}"] input[type="radio"]`)?.focus(), 0);
      return;
    }
    setConflictHint(null);
    setDialog({ kind: 'approve', id: e.id });
  };

  const decide = (id: string, kind: 'approve' | 'reject', reasoning: string) => {
    const d: Decisions = { ...decisions, [id]: reasoning ? { decision: kind, reasoning } : { decision: kind } };
    setDecisions(d);
    setDialog(null);
    const next = nextUndecided(id, d);
    if (next) focusRecord(next.id, 'replace');
  };

  const clearDecision = (id: string) =>
    setDecisions((d) => {
      const { [id]: _drop, ...rest } = d;
      return rest;
    });

  const setResolution = (id: string, path: string, r: MergeResolution | undefined) => {
    setResolutions((all) => {
      const mine = { ...(all[id] ?? {}) };
      if (r === undefined) delete mine[path];
      else mine[path] = r;
      return { ...all, [id]: mine };
    });
    if (conflictHint === id) setConflictHint(null);
  };

  const dialogsOpen = dialog !== null || mergeOpen;
  useListKeyboard({
    items: ordered,
    selectedIndex: focusedIndex,
    onSelect: (i) => {
      const e = ordered[i];
      if (e) focusRecord(e.id, 'replace');
    },
    // A decided record takes no key (Change decision first): a quick a/r right after a decision,
    // before the focus has moved on, must not overwrite the record just decided.
    ...(mayDecide && focused && !decisions[focused.id] ? { onApprove: () => askApprove(focused), onReject: () => setDialog({ kind: 'reject', id: focused.id }) } : {}),
    enabled: !dialogsOpen && ordered.length > 0,
  });
  // Shift+A — approve all (the merge dialog); useListKeyboard leaves modified keys alone.
  useEffect(() => {
    if (!mayMerge || dialogsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.key.toLowerCase() !== 'a' || isTypingTarget(e.target)) return;
      e.preventDefault();
      setMergeError(null);
      setMergeOpen(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mayMerge, dialogsOpen]);

  const submitMerge = async (reasoning: string) => {
    if (!plan) return;
    setBusy(true);
    setMergeError(null);
    try {
      const res = await mergeBranch({
        name,
        ...(req.decisions.length ? { decisions: req.decisions } : {}),
        ...(req.all ? { all: 'approve' as const } : {}),
        reasoning,
        keep_branch: keep,
        tip: plan.tip,
        main: plan.main,
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: branchesKey }),
        qc.invalidateQueries({ queryKey: mergesKey }),
        qc.invalidateQueries({ queryKey: ['review-queue'] }),
        mainQueryClient.invalidateQueries(),
      ]);
      const title = branch ? reviewItemTitle(branch) : name;
      const a = res.data.approved.length;
      const r = res.data.rejected.length;
      setMergeOpen(false);
      // Push: the merge ends this page (ui-rules §2.5).
      navigate('/review-queue', { state: { merged: `Merged “${title}” into main: ${a} approved, ${r} rejected.` } });
    } catch (err) {
      const p = problemOf(err);
      const code = p?.code;
      if (code && STALE.has(code)) {
        // D6 — the branch or main changed under the plan: review it again (nothing reached main).
        setMergeOpen(false);
        setDecisions({});
        setResolutions({});
        setStale(true);
        await qc.invalidateQueries({ queryKey: branchesKey });
        void planQ.refetch();
        return;
      }
      const nameOf = (id: string) => names[id] ?? unknownLabel(id);
      const lines: string[] = [];
      if (Array.isArray(p?.problems)) for (const x of p.problems.slice(0, 20)) lines.push(`${nameOf(x.id)}: ${x.detail ?? x.code}`);
      if (Array.isArray(p?.conflicts)) for (const c of p.conflicts.slice(0, 20)) lines.push(`${nameOf(c.id)}: ${c.paths.map((x) => conflictLabel(x, names)).join(', ')}`);
      else if (Array.isArray(p?.ids)) for (const id of p.ids.slice(0, 20)) lines.push(nameOf(id));
      setMergeError({ text: (err instanceof ApiError ? (err.problem.detail ?? err.message) : (err as Error).message) || 'The branch could not be merged', lines });
    } finally {
      setBusy(false);
    }
  };

  // ── Rendering ──────────────────────────────────────────────────────────
  const back = (
    <MuiLink component={RouterLink} to="/review-queue" underline="hover" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, minHeight: 40, color: 'var(--accent)', fontSize: 'var(--text-body-sm)' }}>
      <Icon name="chevron_left" /> Review queue
    </MuiLink>
  );

  if (!name) {
    return (
      <Box>
        {back}
        <Alert severity="info">No branch named. Open a branch from the review queue.</Alert>
      </Box>
    );
  }

  const title = branch ? reviewItemTitle(branch) : 'Branch review';
  const summary = plan ? summaryByType(plan.entries) : [];
  const who = branch ? whoseLine(branch, me) : null;
  const decision = (id: string) => decisions[id];

  return (
    <Box data-testid="branch-review" sx={{ minWidth: 0 }}>
      {back}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap', mb: 0.5 }}>
        <Typography variant="h4" component="h1" sx={{ m: 0, fontFamily: 'var(--font-display)', fontSize: 'var(--text-headline)', overflowWrap: 'anywhere' }}>
          {title}
        </Typography>
        <IdCopy id={name} size="medium" />
      </Box>
      {branch && (
        <Box sx={{ fontSize: 'var(--text-body-sm)', color: 'var(--fg-3)', mb: 1 }} data-testid="branch-review-meta">
          {[who, branch.review?.requested ? `Review requested${branch.review.by ? ` by ${isMe(branch.review.by, me) ? 'you' : branch.review.by}` : ''}${branch.review.at ? ` ${relativeTime(branch.review.at)}` : ''}` : 'No review requested'].filter(Boolean).join(' · ')}
        </Box>
      )}
      {branch?.purpose && <Typography sx={{ mb: 1, overflowWrap: 'anywhere' }}>{branch.purpose}</Typography>}
      {branch?.review?.summary && (
        <Typography sx={{ mb: 2, color: 'var(--fg-2)', overflowWrap: 'anywhere' }} data-testid="branch-review-summary">
          “{branch.review.summary}”
        </Typography>
      )}

      {stale && (
        <Alert severity="warning" onClose={() => setStale(false)} sx={{ mb: 2 }} data-testid="branch-review-stale">
          The branch or main changed since you opened it; review it again. Your decisions were cleared and nothing was merged.
        </Alert>
      )}
      {pending > 0 && (
        <Alert
          severity="warning"
          sx={{ mb: 2 }}
          data-testid="branch-review-pending"
          action={
            <Button color="inherit" component={RouterLink} to={`/review-queue?branch=${encodeURIComponent(name)}`} keepBranch={false} sx={{ minHeight: 40, whiteSpace: 'nowrap' }}>
              Open them
            </Button>
          }
        >
          {pending} proposal{pending === 1 ? '' : 's'} on this branch still wait{pending === 1 ? 's' : ''} for a decision; a branch is merged only when none wait.
        </Alert>
      )}

      {planQ.isLoading && <Skeleton variant="rectangular" height={160} sx={{ borderRadius: 'var(--radius-md)' }} />}
      {planQ.isError && <ProblemDetailsDisplay error={planQ.error} />}
      {plan && plan.entries.length === 0 && (
        <Alert severity="info" data-testid="branch-review-empty">
          This branch changed no records, so there is nothing to merge.
        </Alert>
      )}

      {plan && plan.entries.length > 0 && (
        <>
          <Box component="section" aria-label="Summary by type" sx={{ mb: 2 }} data-testid="branch-review-types">
            <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
              {summary.map((s) => (
                <Box component="li" key={s.type} sx={{ fontSize: 'var(--text-body)' }}>
                  <strong>{s.label}:</strong> {s.text}
                </Box>
              ))}
            </Box>
            {plan.counts.with_conflicts > 0 && (
              <Typography sx={{ color: 'var(--secondary-60)', fontSize: 'var(--text-body-sm)', mt: 0.5 }}>
                {plan.counts.with_conflicts} record{plan.counts.with_conflicts === 1 ? ' was' : 's were'} changed on main too, in the same place; choose what to keep below.
              </Typography>
            )}
            {plan.ignored_paths > 0 && (
              <Typography sx={{ color: 'var(--fg-3)', fontSize: 'var(--text-body-sm)', mt: 0.5 }}>
                {plan.ignored_paths} other file{plan.ignored_paths === 1 ? '' : 's'} changed on the branch {plan.ignored_paths === 1 ? 'is' : 'are'} not records and {plan.ignored_paths === 1 ? 'is' : 'are'} not merged.
              </Typography>
            )}
          </Box>

          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center', mb: 2 }}>
            <Typography sx={{ fontSize: 'var(--text-body-sm)', color: 'var(--fg-3)', mr: 'auto' }} data-testid="branch-review-progress">
              {decidedCount} of {ordered.length} decided
            </Typography>
            {canApprove ? (
              <>
                <Button variant="outlined" disabled={!mayMerge} onClick={() => (setMergeError(null), setMergeOpen(true))} sx={{ minHeight: 40 }} data-testid="branch-approve-all">
                  Approve all…
                </Button>
                <Button variant="contained" disabled={!mayMerge} onClick={() => (setMergeError(null), setMergeOpen(true))} startIcon={<Icon name="merge" />} sx={{ minHeight: 40 }} data-testid="branch-merge">
                  Merge into main…
                </Button>
              </>
            ) : null}
          </Stack>
          {!canApprove && (
            <Alert severity="info" sx={{ mb: 2 }}>
              Only owners and editors can approve or reject.
            </Alert>
          )}

          <Box component="ol" aria-label="Records on this branch" sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
            {ordered.map((e, i) => {
              const isFocused = focused?.id === e.id;
              const d = decision(e.id);
              const open = openConflicts(e, resolutions);
              return (
                <Box
                  component="li"
                  key={e.id}
                  data-record={e.id}
                  data-testid={`branch-record-${e.id}`}
                  aria-current={isFocused ? 'true' : undefined}
                  ref={(el: HTMLElement | null) => {
                    rowRefs.current[e.id] = el;
                  }}
                  sx={{
                    borderRadius: 3,
                    bgcolor: 'var(--surface)',
                    border: isFocused ? '2px solid var(--primary-40)' : '1px solid var(--border-1)',
                    minWidth: 0,
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, p: 1, pl: 1.5, minWidth: 0 }}>
                    <Box
                      component="button"
                      type="button"
                      onClick={() => focusRecord(e.id, 'push')}
                      aria-expanded={isFocused}
                      sx={{ flex: 1, minWidth: 0, textAlign: 'left', border: 0, background: 'none', p: 0, cursor: 'pointer', color: 'inherit', font: 'inherit', minHeight: 40 }}
                    >
                      <Box sx={{ fontWeight: 600, fontSize: 'var(--text-body)', overflowWrap: 'anywhere' }}>{labelOf(e)}</Box>
                      <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1, fontSize: 'var(--text-label)', color: 'var(--fg-3)' }}>
                        <span>{changeWord(e.change).replace(/^./, (c) => c.toUpperCase())}</span>
                        {e.main_changed && <span>· changed on main too</span>}
                        {e.conflicts.length > 0 && (
                          <Box component="span" sx={{ color: open.length ? 'var(--secondary-60)' : 'inherit' }}>
                            · {e.conflicts.length} conflict{e.conflicts.length === 1 ? '' : 's'}
                            {open.length === 0 ? ', settled' : ''}
                          </Box>
                        )}
                      </Box>
                    </Box>
                    {d ? (
                      <Chip size="small" variant="outlined" color={d.decision === 'approve' ? 'success' : 'error'} label={d.decision === 'approve' ? 'Approved' : 'Rejected'} data-testid={`branch-record-state-${i}`} />
                    ) : (
                      <Chip size="small" variant="outlined" label="Not decided" data-testid={`branch-record-state-${i}`} />
                    )}
                    <IdCopy id={e.id} />
                  </Box>
                  {isFocused && (
                    <Box sx={{ px: 1.5, pb: 1.5, display: 'flex', flexDirection: 'column', gap: 1.5, minWidth: 0 }}>
                      {d?.reasoning && (
                        <Typography variant="body2" sx={{ color: 'var(--fg-2)', overflowWrap: 'anywhere' }}>
                          Your note: {d.reasoning}
                        </Typography>
                      )}
                      <RecordDiff entry={e} plan={plan} />
                      {e.conflicts.length > 0 && (
                        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                          <Typography sx={{ fontWeight: 600, fontSize: 'var(--text-body-sm)', color: 'var(--fg-2)' }}>Changed on main and on the branch: what to keep</Typography>
                          {conflictHint === e.id && (
                            <Alert severity="warning" data-testid="branch-conflict-hint">
                              Choose main’s, the branch’s or an edited value for each conflict first, or reject the record.
                            </Alert>
                          )}
                          {e.conflicts.map((c, ci) => (
                            <MergeConflictField
                              key={c.path}
                              conflict={c}
                              names={names}
                              idBase={`r${i}-${ci}`}
                              value={resolutions[e.id]?.[c.path]}
                              disabled={!mayDecide || d?.decision === 'reject'}
                              onChange={(r) => setResolution(e.id, c.path, r)}
                            />
                          ))}
                        </Box>
                      )}
                      {mayDecide && (
                        <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                          {d ? (
                            <Button variant="outlined" onClick={() => clearDecision(e.id)} sx={{ minHeight: 40 }} data-testid="branch-record-clear">
                              Change decision
                            </Button>
                          ) : (
                            <>
                              <Button variant="contained" onClick={() => askApprove(e)} sx={{ minHeight: 40 }} data-testid="branch-record-approve">
                                Approve
                              </Button>
                              <Button variant="contained" color="error" onClick={() => setDialog({ kind: 'reject', id: e.id })} sx={{ minHeight: 40 }} data-testid="branch-record-reject">
                                Reject
                              </Button>
                            </>
                          )}
                        </Stack>
                      )}
                    </Box>
                  )}
                </Box>
              );
            })}
          </Box>
        </>
      )}

      {dialog && (
        <ReasoningDialog
          open
          title={`${dialog.kind === 'approve' ? 'Approve' : 'Reject'} ${labelOf(ordered.find((e) => e.id === dialog.id) ?? ({ id: dialog.id, name: null } as MergePlanEntry))}`}
          required={dialog.kind === 'reject'}
          confirmLabel={dialog.kind === 'approve' ? 'Approve' : 'Reject'}
          confirmColor={dialog.kind === 'approve' ? 'primary' : 'error'}
          placeholder={dialog.kind === 'approve' ? 'Anything to note about this record? (optional)' : 'Why should this record not reach main? (required)'}
          testId="record-reason"
          onClose={() => setDialog(null)}
          onConfirm={(text) => decide(dialog.id, dialog.kind, text)}
        >
          <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
            Nothing is written yet: your decisions are merged into main together, with your reason for the merge.
          </Typography>
        </ReasoningDialog>
      )}

      {mergeOpen && plan && (
        <ReasoningDialog
          open
          title={`Merge “${branch ? reviewItemTitle(branch) : name}” into main`}
          required
          label="Why merge? (required)"
          maxLength={4000}
          confirmLabel="Merge"
          busy={busy}
          confirmDisabled={req.blocking.length > 0 || req.unresolved.length > 0 || req.approved + req.implicit + req.rejected === 0}
          testId="branch-merge-dialog"
          onClose={() => setMergeOpen(false)}
          onConfirm={submitMerge}
          error={
            mergeError && (
              <Alert severity="error" data-testid="branch-merge-error">
                {mergeError.text}
                {mergeError.lines.length > 0 && (
                  <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.5 }}>
                    {mergeError.lines.map((l, k) => (
                      <li key={k} style={{ overflowWrap: 'anywhere' }}>
                        {l}
                      </li>
                    ))}
                  </Box>
                )}
              </Alert>
            )
          }
        >
          <Box data-testid="branch-merge-counts">
            <Typography>
              {req.approved + req.implicit} record{req.approved + req.implicit === 1 ? '' : 's'} approved
              {req.implicit > 0 ? ` (${req.implicit} not decided yet, approved now)` : ''}, {req.rejected} rejected.
            </Typography>
          </Box>
          {(req.blocking.length > 0 || req.unresolved.length > 0) && (
            <Alert severity="warning" data-testid="branch-merge-blocked">
              These records were changed on main too. Settle their conflicts and approve them, or reject them, first:
              <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.5 }}>
                {[...req.blocking, ...req.unresolved].slice(0, 20).map((e) => (
                  <li key={e.id} style={{ overflowWrap: 'anywhere' }}>
                    {labelOf(e)} <IdCopy id={e.id} />
                  </li>
                ))}
              </Box>
            </Alert>
          )}
          <FormControlLabel control={<Checkbox checked={keep} onChange={(ev) => setKeep(ev.target.checked)} slotProps={{ input: { 'data-testid': 'branch-merge-keep' } as never }} />} label="Keep the branch open" />
          <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
            Main gets one change with every decision and your reason. {keep ? 'The branch stays.' : 'The branch is then closed; its last state is kept as a tag.'}
          </Typography>
        </ReasoningDialog>
      )}
    </Box>
  );
}
