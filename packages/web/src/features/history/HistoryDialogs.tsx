import { Alert, Box, Button, Checkbox, Link as MuiLink, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Skeleton, Stack, TextField, Typography, useMediaQuery, useTheme } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, newRequestId, type RequestId } from '../../api';
import { mergeBranch, planBranchMerge, planBranchUpdate, updateBranchFromMain, type MergeConflict, type MergePlanEntry, type MergeResolution, type MergeResult, type UpdateResolutions, type UpdateResult } from '../../api/branches';
import { previewSnapshotSlug } from '../../api/snapshots';
import { IdCopy, ProblemDetailsDisplay, unknownLabel } from '../../ui';
import { Link as RouterLink } from '../../ui/Link';
import { MergeConflictField } from '../review-queue/MergeConflictField';

const problemText = (e: unknown, fallback: string) => (e instanceof ApiError ? (e.problem.detail ?? e.message) : (e as Error).message) || fallback;

/** ui-rules §4.4 — dialogs with a form are full screen below `sm` (review 29.2). */
function usePhone(): boolean {
  const theme = useTheme();
  return useMediaQuery(theme.breakpoints.down('sm'));
}

/**
 * Story 29.2 (AC24) — take a snapshot of main, or of the branch the tab views
 * (`at`): a title and why. The name it will get is shown as you type; a name
 * already taken (on another commit) is said under the title.
 */
export function NewSnapshotDialog({ at = null, onClose, onSubmit }: { at?: string | null; onClose: () => void; onSubmit: (title: string, reasoning: string) => Promise<void> }) {
  const phone = usePhone();
  const of = at ?? 'main';
  const [title, setTitle] = useState('');
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const slug = previewSnapshotSlug(title);
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullScreen={phone} fullWidth maxWidth="sm" aria-labelledby="new-snapshot-title" data-testid="new-snapshot-dialog">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!title.trim() || !why.trim()) return;
          setBusy(true);
          setError(null);
          setTitleError(null);
          try {
            await onSubmit(title.trim(), why.trim());
            onClose();
          } catch (err) {
            if (err instanceof ApiError && (err.problem as { code?: string }).code === 'snapshot_exists') setTitleError('A snapshot with this name already exists');
            else if (err instanceof ApiError && (err.problem as { code?: string }).code === 'invalid_title') setTitleError('Use letters or numbers in the title');
            else setError(problemText(err, 'The snapshot could not be taken'));
          } finally {
            setBusy(false);
          }
        }}
      >
        <DialogTitle id="new-snapshot-title" sx={{ overflowWrap: 'anywhere' }}>
          New snapshot of {of}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              label="Title"
              value={title}
              onChange={(e) => (setTitle(e.target.value), setTitleError(null))}
              autoFocus
              required
              error={!!titleError}
              helperText={titleError ?? (slug ? `Name: snap/${slug}` : 'A short name for this point, e.g. Before the census import')}
              slotProps={{ htmlInput: { maxLength: 200, 'data-testid': 'snapshot-title' } }}
            />
            <TextField
              label="Why keep this point?"
              value={why}
              onChange={(e) => setWhy(e.target.value)}
              required
              multiline
              minRows={2}
              slotProps={{ htmlInput: { maxLength: 2000, 'data-testid': 'snapshot-reasoning' } }}
            />
            <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
              Keeps {at ? `the branch ${at}` : 'main'} exactly as it is now. You can open it later, read only, and compare any record with main.
            </Typography>
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={busy || !title.trim() || !why.trim()} data-testid="snapshot-save">
            Take snapshot
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/** Story 29.4's "New branch from main", moved here from Settings. */
export function NewBranchDialog({ onClose, onSubmit }: { onClose: () => void; onSubmit: (name: string) => Promise<void> }) {
  const phone = usePhone();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullScreen={phone} fullWidth maxWidth="sm" aria-labelledby="new-branch-title" data-testid="new-branch-dialog">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          setBusy(true);
          setError(null);
          try {
            await onSubmit(name.trim());
            onClose();
          } catch (err) {
            setError(problemText(err, 'The branch could not be made'));
          } finally {
            setBusy(false);
          }
        }}
      >
        <DialogTitle id="new-branch-title">New branch from main</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              label="Branch name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              required
              helperText="Letters, numbers, dashes and slashes, e.g. test-letters or import/census"
              slotProps={{ htmlInput: { 'data-testid': 'branch-name' } }}
            />
            <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
              Changes on a branch stay there; main, your research, is not touched. The new branch opens at once.
            </Typography>
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={busy || !name.trim()} data-testid="branch-save">
            New branch from main
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/**
 * Story 29.8 (AC9) — start a hypothesis: what to try (the title, which names
 * the branch `hypo/<slug>`, previewed as you type) and what would show it (the
 * purpose). Full screen on phones.
 */
export function NewHypothesisDialog({ onClose, onSubmit }: { onClose: () => void; onSubmit: (title: string, purpose: string) => Promise<void> }) {
  const phone = usePhone();
  const [title, setTitle] = useState('');
  const [purpose, setPurpose] = useState('');
  const [busy, setBusy] = useState(false);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const slug = previewSnapshotSlug(title);
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullScreen={phone} fullWidth maxWidth="sm" aria-labelledby="new-hypothesis-title" data-testid="new-hypothesis-dialog">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!title.trim()) return;
          setBusy(true);
          setError(null);
          setTitleError(null);
          try {
            await onSubmit(title.trim(), purpose.trim());
            onClose();
          } catch (err) {
            const code = err instanceof ApiError ? (err.problem as { code?: string }).code : undefined;
            if (code === 'branch_exists') setTitleError('A hypothesis with this name already exists');
            // Review 29.8 — a title with letters is refused for a control character (a pasted tab): say that instead.
            else if (code === 'invalid_title') setTitleError(/[\p{L}\p{N}]/u.test(title) ? 'Use one line of text, without tabs or special characters' : 'Use letters or numbers in the title');
            else setError(problemText(err, 'The hypothesis could not be started'));
          } finally {
            setBusy(false);
          }
        }}
      >
        <DialogTitle id="new-hypothesis-title">New hypothesis</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <TextField
              label="What do you want to try?"
              value={title}
              onChange={(e) => (setTitle(e.target.value), setTitleError(null))}
              autoFocus
              required
              error={!!titleError}
              helperText={
                titleError ??
                (slug
                  ? `Name: hypo/${slug}`
                  : // Review 29.8 — a title the slug can't spell (Cyrillic, CJK) gets a generated name, as on the server.
                    /[\p{L}\p{N}]/u.test(title)
                    ? 'Name: hypo/branch-… (made from the title)'
                    : 'One line, e.g. Anna’s father is the Bremen Hartmut')
              }
              slotProps={{ htmlInput: { maxLength: 200, 'data-testid': 'hypothesis-title' } }}
            />
            <TextField
              label="What would show it?"
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              multiline
              minRows={2}
              slotProps={{ htmlInput: { maxLength: 2000, 'data-testid': 'hypothesis-purpose' } }}
            />
            <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
              Changes on a hypothesis stay on it; main, your research, is not touched. Promote it into main when it holds, or abandon it with your reasons.
            </Typography>
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={busy || !title.trim()} data-testid="hypothesis-save">
            Start hypothesis
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/** Story 29.6 — the problems a refused merge names (graph validation), as short lines. */
function mergeProblems(e: unknown): string[] {
  if (!(e instanceof ApiError)) return [];
  const p = (e.problem as { problems?: { id?: string; code?: string; detail?: string }[] }).problems;
  return Array.isArray(p) ? p.slice(0, 20).map((x) => x.detail ?? x.code ?? '') : [];
}

const CHANGE_WORD: Record<MergePlanEntry['change'], string> = { added: 'Added', deleted: 'Deleted', modified: 'Changed' };
/** Codes after which the reviewed plan is out of date: it is fetched again. */
const STALE_PLAN = new Set(['branch_moved', 'main_moved', 'merge_conflicts', 'decisions_incomplete']);
const RECORDS_SHOWN = 50;

/** A record of the plan: its name (or "Unknown person"), then the ID behind a copy icon (ui-rules §3). */
function PlanRecord({ e, note }: { e: MergePlanEntry; note: string }) {
  return (
    <Box component="li" sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 0.5, minHeight: 32, overflowWrap: 'anywhere' }}>
      <Box component="span" sx={{ fontSize: 'var(--text-body)' }}>
        {e.name ?? unknownLabel(e.id)}
      </Box>
      <Box component="span" sx={{ fontSize: 'var(--text-label)', color: 'var(--fg-3)' }}>
        {' · '}
        {note}
      </Box>
      <IdCopy id={e.id} />
    </Box>
  );
}

/**
 * Story 29.6 (AC12) — *Merge into main…*: the dry run first (what the branch
 * changed, and the records main changed in the same fields), then the
 * reasoning and *Merge*, which approves every record listed. Records with
 * conflicts are named; they are decided per field in the review queue (Story
 * 29.7, linked from here), so the dialog does not merge while there are any. Review 29.6: the records
 * are listed (deletions first), the plan's tip and main's tip go with the
 * merge, and a refusal that makes the plan stale fetches it again.
 */
export function MergeDialog({ name, title, hypothesis = false, onClose, onMerged }: { name: string; title: string; /** Story 29.8 — promote words. */ hypothesis?: boolean; onClose: () => void; onMerged: (res: MergeResult) => Promise<void> }) {
  const phone = usePhone();
  const plan = useQuery({ queryKey: ['merge-plan', name], queryFn: async () => (await planBranchMerge(name)).data, retry: false, gcTime: 0 });
  const [why, setWhy] = useState('');
  const [keep, setKeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; lines: string[] } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const p = plan.data;
  const conflicted = p?.entries.filter((e) => e.conflicts.length > 0) ?? [];
  const order: Record<MergePlanEntry['change'], number> = { deleted: 0, modified: 1, added: 2 };
  const listed = [...(p?.entries ?? [])].sort((a, b) => order[a.change] - order[b.change]);
  const shown = showAll ? listed : listed.slice(0, RECORDS_SHOWN);
  const canMerge = !!p && p.entries.length > 0 && conflicted.length === 0;
  const counts = p ? [p.counts.added && `${p.counts.added} added`, p.counts.modified && `${p.counts.modified} changed`, p.counts.deleted && `${p.counts.deleted} deleted`].filter(Boolean).join(', ') : '';
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullScreen={phone} fullWidth maxWidth="sm" aria-labelledby="merge-title" data-testid="merge-dialog">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!p || !canMerge || !why.trim()) return;
          setBusy(true);
          setError(null);
          try {
            const res = await mergeBranch({ name, all: 'approve', reasoning: why.trim(), keep_branch: keep, tip: p.tip, main: p.main });
            await onMerged(res.data);
            onClose();
          } catch (err) {
            setError({ text: problemText(err, 'The branch could not be merged'), lines: mergeProblems(err) });
            const code = err instanceof ApiError ? (err.problem as { code?: string }).code : undefined;
            if (code && STALE_PLAN.has(code)) void plan.refetch();
          } finally {
            setBusy(false);
          }
        }}
      >
        <DialogTitle id="merge-title" sx={{ overflowWrap: 'anywhere' }}>
          {hypothesis ? `Promote “${title}” into main` : `Merge “${title}” into main`}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {plan.isLoading && <Skeleton variant="rectangular" height={96} sx={{ borderRadius: 'var(--radius-md)' }} />}
            {plan.isError && <ProblemDetailsDisplay error={plan.error} />}
            {p && p.entries.length === 0 && (
              <Typography data-testid="merge-nothing">{hypothesis ? 'This hypothesis changed no records, so there is nothing to promote.' : 'This branch changed no records, so there is nothing to merge.'}</Typography>
            )}
            {p && p.entries.length > 0 && (
              <Typography data-testid="merge-counts">
                {p.counts.total} record{p.counts.total === 1 ? '' : 's'} changed on this {hypothesis ? 'hypothesis' : 'branch'}: {counts}.
              </Typography>
            )}
            {conflicted.length > 0 && (
              <Alert severity="warning" data-testid="merge-conflicts">
                {conflicted.length === 1 ? 'One record was' : `${conflicted.length} records were`} changed on main too, in the same place. Each needs a decision field by field, so this branch is merged from its review in the queue.{' '}
                <MuiLink component={RouterLink} to={`/review-queue/branch?name=${encodeURIComponent(name)}`} data-testid="merge-review-link">
                  Review in the queue
                </MuiLink>
                <Box component="ul" sx={{ listStyle: 'none', m: 0, mt: 1, p: 0 }}>
                  {conflicted.slice(0, 20).map((c) => (
                    <PlanRecord key={c.id} e={c} note={`${c.conflicts.length} conflict${c.conflicts.length === 1 ? '' : 's'}`} />
                  ))}
                </Box>
              </Alert>
            )}
            {p && p.ignored_paths > 0 && (
              <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
                {p.ignored_paths} other file{p.ignored_paths === 1 ? '' : 's'} changed on the branch {p.ignored_paths === 1 ? 'is' : 'are'} not records and {p.ignored_paths === 1 ? 'is' : 'are'} not merged.
              </Typography>
            )}
            {canMerge && (
              <>
                <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }} data-testid="merge-records">
                  {shown.map((e) => (
                    <PlanRecord key={e.id} e={e} note={CHANGE_WORD[e.change]} />
                  ))}
                </Box>
                {listed.length > shown.length && (
                  <Box>
                    <Button onClick={() => setShowAll(true)} sx={{ minHeight: 40 }} data-testid="merge-records-all">
                      Show all {listed.length} records
                    </Button>
                  </Box>
                )}
                <TextField
                  label={hypothesis ? 'Why does it hold?' : 'Why merge?'}
                  value={why}
                  onChange={(e) => setWhy(e.target.value)}
                  required
                  multiline
                  minRows={2}
                  autoFocus
                  slotProps={{ htmlInput: { maxLength: 4000, 'data-testid': 'merge-reasoning' } }}
                />
                <FormControlLabel control={<Checkbox checked={keep} onChange={(e) => setKeep(e.target.checked)} slotProps={{ input: { 'data-testid': 'merge-keep' } as never }} />} label={hypothesis ? 'Keep the hypothesis open' : 'Keep the branch open'} />
                <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
                  Every record listed is approved and main gets one change that records your reason.{' '}
                  {hypothesis
                    ? keep
                      ? 'The hypothesis stays.'
                      : 'The hypothesis is then closed; its last state is kept as a tag.'
                    : keep
                      ? 'The branch stays.'
                      : 'The branch is then closed; its last state is kept as a tag.'}
                </Typography>
              </>
            )}
            {error && (
              <Alert severity="error" data-testid="merge-error">
                {error.text}
                {error.lines.length > 0 && (
                  <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.5 }}>
                    {error.lines.map((l, i) => (
                      <li key={i} style={{ overflowWrap: 'anywhere' }}>
                        {l}
                      </li>
                    ))}
                  </Box>
                )}
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={busy || !canMerge || !why.trim()} data-testid="merge-save">
            {hypothesis ? 'Promote' : 'Merge'}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/**
 * Story 35.9 — refusals after which the update's plan is out of date: it is fetched again.
 * Review 35.9: `branch_moved` / `main_moved` (the dry run's tips go with the update).
 */
const STALE_UPDATE = new Set(['branch_moved', 'main_moved', 'merge_conflicts', 'invalid_resolution']);
/** Story 35.9 — an update from main keeps the branch's value or takes main's. */
const UPDATE_LABELS = { main: 'Take main’s', branch: 'Keep the branch’s' } as const;
const PROBLEMS_SHOWN = 20;

/** Story 35.9 — the problems a refused update names, each with the record's name (ui-rules §3.1); review 35.9: "and N more". */
function updateProblems(e: unknown, names: Record<string, string>): string[] {
  if (!(e instanceof ApiError)) return [];
  const p = (e.problem as { problems?: { id?: string; code?: string; detail?: string }[] }).problems;
  if (!Array.isArray(p)) return [];
  const lines = p.slice(0, PROBLEMS_SHOWN).map((x) => {
    const what = x.detail ?? x.code ?? '';
    return x.id ? `${names[x.id] ?? unknownLabel(x.id)}: ${what}` : what;
  });
  if (p.length > PROBLEMS_SHOWN) lines.push(`and ${p.length - PROBLEMS_SHOWN} more`);
  return lines;
}

/** Review 35.9 — what a choice was made on: the conflict's three values (a choice holds only while they do). */
const conflictSig = (c: MergeConflict): string => JSON.stringify([c.base, c.main, c.branch]);
type UpdateChoices = Record<string, Record<string, { r: MergeResolution; sig: string }>>;

/**
 * Story 35.9 (deferred from 29.6/29.7) — *Update from main*: the dry run first
 * (what main changed since the branch left it), then one choice per field that
 * main and the branch both changed (take main's, keep the branch's, or an edited
 * value where the merge API takes one), then the update with those resolutions.
 * Review 35.9: the update carries the dry run's tips, so a branch or main that
 * moved is refused; the plan is then fetched again and only choices whose
 * values are unchanged are kept. One request id per plan and choices, so a
 * retry after a lost answer replays the first result. Pending proposals (the
 * server refuses the update under them) disable it up front.
 */
export function UpdateFromMainDialog({ name, title, pending = 0, onClose, onUpdated }: { name: string; title: string; /** Proposals on the branch still waiting (the server refuses the update). */ pending?: number; onClose: () => void; onUpdated: (res: UpdateResult) => Promise<void> }) {
  const phone = usePhone();
  const plan = useQuery({ queryKey: ['update-plan', name], queryFn: async ({ signal }) => (await planBranchUpdate(name, { signal })).data, retry: false, gcTime: 0 });
  const [stored, setStored] = useState<UpdateChoices>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; lines: string[] } | null>(null);
  const [showAll, setShowAll] = useState(false);
  const attempt = useRef<{ key: string; id: RequestId } | null>(null);
  const p = plan.data;
  const names = useMemo(() => Object.fromEntries((p?.entries ?? []).filter((e) => e.name).map((e) => [e.id, e.name!])), [p]);
  const conflicted = p?.entries.filter((e) => e.conflicts.length > 0) ?? [];
  const chosen = (id: string, c: MergeConflict): MergeResolution | undefined => {
    const s = stored[id]?.[c.path];
    return s && s.sig === conflictSig(c) ? s.r : undefined;
  };
  const open = conflicted.reduce((n, e) => n + e.conflicts.filter((c) => chosen(e.id, c) === undefined).length, 0);
  const order: Record<MergePlanEntry['change'], number> = { deleted: 0, modified: 1, added: 2 };
  const others = [...(p?.entries ?? [])].filter((e) => e.conflicts.length === 0).sort((a, b) => order[a.change] - order[b.change]);
  const shown = showAll ? others : others.slice(0, RECORDS_SHOWN);
  // Review 35.9 — never while the plan is being fetched again (it was just declared stale), nor under pending proposals.
  const canUpdate = !!p && open === 0 && !plan.isFetching && pending === 0;
  const counts = p ? [p.counts.added && `${p.counts.added} added`, p.counts.modified && `${p.counts.modified} changed`, p.counts.deleted && `${p.counts.deleted} deleted`].filter(Boolean).join(', ') : '';
  const choose = (id: string, c: MergeConflict, r: MergeResolution | undefined) =>
    setStored((all) => {
      const mine = { ...(all[id] ?? {}) };
      if (r === undefined) delete mine[c.path];
      else mine[c.path] = { r, sig: conflictSig(c) };
      const next = { ...all, [id]: mine };
      if (Object.keys(mine).length === 0) delete next[id];
      return next;
    });
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullScreen={phone} fullWidth maxWidth="md" aria-labelledby="update-title" data-testid="update-dialog">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!p || !canUpdate || busy) return;
          setBusy(true);
          setError(null);
          // Only conflicted paths take a resolution (the server refuses any other).
          const resolutions: UpdateResolutions = {};
          for (const c of conflicted) {
            const mine = Object.fromEntries(c.conflicts.flatMap((x) => {
              const r = chosen(c.id, x);
              return r === undefined ? [] : [[x.path, r] as const];
            }));
            if (Object.keys(mine).length) resolutions[c.id] = mine;
          }
          const body = { name, resolutions, tip: p.tip, main: p.main };
          const key = JSON.stringify(body);
          if (attempt.current?.key !== key) attempt.current = { key, id: newRequestId() };
          let res: UpdateResult;
          try {
            res = (await updateBranchFromMain(body, { request_id: attempt.current.id })).data;
          } catch (err) {
            const problem = err instanceof ApiError ? (err.problem as { code?: string; status?: number }) : undefined;
            const code = problem?.code;
            if (code && STALE_UPDATE.has(code)) {
              // Choices whose three values are unchanged stay; the rest are asked again.
              void plan.refetch();
              const detail = code === 'invalid_resolution' ? ` ${problemText(err, '')}` : '';
              setError({ text: `Main or this branch changed since you opened this; check the list again (choices on changed values were cleared).${detail}`, lines: [] });
            } else if (problem && (problem.status ?? 0) === 0) {
              // The answer was lost: the same request id makes a retry answer the first result.
              setError({ text: 'The answer did not arrive. Press Update to try again; it is never applied twice.', lines: [] });
            } else {
              setError({ text: problemText(err, 'The branch could not be updated'), lines: updateProblems(err, names) });
            }
            setBusy(false);
            return;
          }
          setBusy(false);
          // Review 35.9 — the update is done: close first, then refresh; a failed refresh is not "not updated".
          onClose();
          await onUpdated(res).catch(() => undefined);
        }}
      >
        <DialogTitle id="update-title" sx={{ overflowWrap: 'anywhere' }}>
          Update “{title}” from main
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {pending > 0 && (
              <Alert severity="warning" data-testid="update-pending">
                {pending} proposal{pending === 1 ? '' : 's'} on this branch still wait{pending === 1 ? 's' : ''} for a decision. Main’s changes don’t come in under open proposals: approve or reject {pending === 1 ? 'it' : 'them'} in the Review queue while viewing this branch, then update.
              </Alert>
            )}
            {(plan.isLoading || (plan.isFetching && !plan.isError)) && <Skeleton variant="rectangular" height={plan.isLoading ? 96 : 8} sx={{ borderRadius: 'var(--radius-md)' }} data-testid="update-loading" />}
            {plan.isError && !plan.isFetching && (
              <Stack spacing={1} sx={{ alignItems: 'flex-start' }}>
                <ProblemDetailsDisplay error={plan.error} />
                <Button onClick={() => void plan.refetch()} sx={{ minHeight: 40 }} data-testid="update-plan-retry">
                  Try again
                </Button>
              </Stack>
            )}
            {p && p.entries.length === 0 && <Typography data-testid="update-nothing">Main’s newer changes touch no records here; updating brings the branch up to date with main.</Typography>}
            {p && p.entries.length > 0 && (
              <Typography data-testid="update-counts">
                {p.counts.total} record{p.counts.total === 1 ? '' : 's'} changed on main since this branch left it: {counts}. They come into the branch; main is not touched.
              </Typography>
            )}
            {conflicted.length > 0 && (
              <Box component="section" aria-labelledby="update-conflicts-title" sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }} data-testid="update-conflicts">
                <Typography id="update-conflicts-title" sx={{ fontWeight: 600 }}>
                  {conflicted.length === 1 ? 'One record was' : `${conflicted.length} records were`} changed on main and on this branch in the same place. Choose what the branch keeps.
                </Typography>
                {conflicted.map((c, i) => (
                  <Box key={c.id} sx={{ display: 'flex', flexDirection: 'column', gap: 1 }} data-testid={`update-record-${c.id}`}>
                    <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
                      <PlanRecord e={c} note={`${c.conflicts.length} field${c.conflicts.length === 1 ? '' : 's'} to choose`} />
                    </Box>
                    {c.conflicts.map((x, ci) => (
                      <MergeConflictField
                        key={`${x.path}:${conflictSig(x)}`}
                        conflict={x}
                        names={names}
                        idBase={`u${i}-${ci}`}
                        value={chosen(c.id, x)}
                        disabled={busy}
                        labels={UPDATE_LABELS}
                        onChange={(r) => choose(c.id, x, r)}
                      />
                    ))}
                  </Box>
                ))}
              </Box>
            )}
            {shown.length > 0 && (
              <>
                <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }} data-testid="update-records">
                  {shown.map((e) => (
                    <PlanRecord key={e.id} e={e} note={CHANGE_WORD[e.change]} />
                  ))}
                </Box>
                {others.length > shown.length && (
                  <Box>
                    <Button onClick={() => setShowAll(true)} sx={{ minHeight: 40 }} data-testid="update-records-all">
                      Show all {others.length} records
                    </Button>
                  </Box>
                )}
              </>
            )}
            {error && (
              <Alert severity="error" data-testid="update-error">
                {error.text}
                {error.lines.length > 0 && (
                  <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.5 }}>
                    {error.lines.map((l, i) => (
                      <li key={i} style={{ overflowWrap: 'anywhere' }}>
                        {l}
                      </li>
                    ))}
                  </Box>
                )}
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          {p && open > 0 && (
            <Typography variant="body2" sx={{ flex: 1, pl: 1, color: 'var(--fg-3)' }} data-testid="update-open">
              {open} field{open === 1 ? '' : 's'} still to choose
            </Typography>
          )}
          <Button onClick={onClose} disabled={busy} sx={{ minHeight: 40 }}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={busy || !canUpdate} sx={{ minHeight: 40 }} data-testid="update-save">
            Update
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/** Story 29.6 — a confirm with a required reason (undo a record's merge, revert a merge). */
export function ReasonDialog({ title, label, confirmLabel, children, onClose, onConfirm }: { title: string; label: string; confirmLabel: string; children: ReactNode; onClose: () => void; onConfirm: (reason: string) => Promise<void> }) {
  const phone = usePhone();
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullScreen={phone} fullWidth maxWidth="sm" aria-labelledby="reason-title" data-testid="reason-dialog">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!why.trim()) return;
          setBusy(true);
          setError(null);
          try {
            await onConfirm(why.trim());
            onClose();
          } catch (err) {
            setError(problemText(err, 'Nothing was changed'));
          } finally {
            setBusy(false);
          }
        }}
      >
        <DialogTitle id="reason-title" sx={{ overflowWrap: 'anywhere' }}>
          {title}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Typography>{children}</Typography>
            <TextField label={label} value={why} onChange={(e) => setWhy(e.target.value)} required multiline minRows={2} autoFocus slotProps={{ htmlInput: { maxLength: 4000, 'data-testid': 'reason-text' } }} />
            {error && <Alert severity="error">{error}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={busy || !why.trim()} data-testid="reason-save">
            {confirmLabel}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
