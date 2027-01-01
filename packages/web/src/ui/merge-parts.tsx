import { Alert, Box, Button, Checkbox, FormControlLabel, Typography } from '@mui/material';
import { useState, type ReactNode } from 'react';
import { ApiError } from '../api';
import type { MergePlanEntry } from '../api/branches';
import { IdCopy } from './IdCopy';
import { conflictLabel } from './merge-conflict';
import { unknownLabel } from './record-labels';

/**
 * Story 35.13 — the pieces History's *Merge into main…* and *Update from main*
 * and the branch review's merge dialog share: the records of a plan by name,
 * a refusal's problems named by record, the keep-the-branch choice, and the
 * refusals after which a reviewed plan is out of date.
 */

/** The branch or main moved since the plan was read (the plan's tips go with the request). */
export const MOVED_REFUSALS: ReadonlySet<string> = new Set(['branch_moved', 'main_moved']);
/** Merge refusals after which the plan is fetched again. */
export const STALE_MERGE_REFUSALS: ReadonlySet<string> = new Set([...MOVED_REFUSALS, 'merge_conflicts', 'decisions_incomplete']);
/** Update-from-main refusals after which the plan is fetched again. */
export const STALE_UPDATE_REFUSALS: ReadonlySet<string> = new Set([...MOVED_REFUSALS, 'merge_conflicts', 'invalid_resolution']);

/** A refusal's machine code (`branch_moved`, …), if the error is a problem answer. */
export const refusalCode = (e: unknown): string | undefined => (e instanceof ApiError ? (e.problem as { code?: string }).code : undefined);

const CHANGE_WORD: Record<MergePlanEntry['change'], string> = { added: 'Added', deleted: 'Deleted', modified: 'Changed' };
export const changeNote = (e: Pick<MergePlanEntry, 'change'>): string => CHANGE_WORD[e.change];

const ORDER: Record<MergePlanEntry['change'], number> = { deleted: 0, modified: 1, added: 2 };
/** Deletions first, then changes, then additions (what merges unseen matters most). */
export const deletionsFirst = <T extends Pick<MergePlanEntry, 'change'>>(entries: readonly T[]): T[] => [...entries].sort((a, b) => ORDER[a.change] - ORDER[b.change]);

/** "2 added, 5 changed, 1 deleted" (zero counts left out). */
export function changeCounts(c: { added: number; modified: number; deleted: number }): string {
  return [c.added && `${c.added} added`, c.modified && `${c.modified} changed`, c.deleted && `${c.deleted} deleted`].filter(Boolean).join(', ');
}

/** How many names a list in a dialog shows before "and N more". */
export const LIST_MAX = 20;
export const andMore = (total: number, max = LIST_MAX): string | null => (total > max ? `and ${total - max} more` : null);

type ProblemBody = { problems?: { id?: string; code?: string; detail?: string }[]; conflicts?: { id: string; paths: string[] }[]; ids?: string[] };

/**
 * A refused merge or update as short lines, each record by name (ui-rules §3.1):
 * graph problems, conflicts by field, or the ids the refusal names; first 20 of each, then "and N more".
 */
export function problemLines(e: unknown, names: Record<string, string> = {}): string[] {
  if (!(e instanceof ApiError)) return [];
  const p = e.problem as ProblemBody;
  const nameOf = (id: string) => names[id] ?? unknownLabel(id);
  const lines: string[] = [];
  const push = (all: string[]) => {
    lines.push(...all.slice(0, LIST_MAX));
    const more = andMore(all.length);
    if (more) lines.push(more);
  };
  if (Array.isArray(p.problems)) push(p.problems.map((x) => (x.id ? `${nameOf(x.id)}: ${x.detail ?? x.code ?? ''}` : (x.detail ?? x.code ?? ''))));
  if (Array.isArray(p.conflicts)) push(p.conflicts.map((c) => `${nameOf(c.id)}: ${c.paths.map((x) => conflictLabel(x, names)).join(', ')}`));
  else if (Array.isArray(p.ids)) push(p.ids.map(nameOf));
  return lines;
}

/** Lines under a refusal. */
export function ProblemLineList({ lines }: { lines: readonly string[] }) {
  if (lines.length === 0) return null;
  return (
    <Box component="ul" sx={{ m: 0, mt: 1, pl: 2.5 }}>
      {lines.map((l, i) => (
        <li key={i} style={{ overflowWrap: 'anywhere' }}>
          {l}
        </li>
      ))}
    </Box>
  );
}

/** A refusal in a dialog: its message, then the records it names. */
export function ProblemAlert({ text, lines, testId }: { text: ReactNode; lines: readonly string[]; testId?: string }) {
  return (
    <Alert severity="error" data-testid={testId}>
      {text}
      <ProblemLineList lines={lines} />
    </Alert>
  );
}

/** A record of the plan: its name (or "Unknown person"), a note, then the ID behind a copy icon (ui-rules §3). */
export function PlanRecord({ e, note }: { e: Pick<MergePlanEntry, 'id' | 'name'>; note: string }) {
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

/** The plan's records, the first 50 with "Show all N records". */
export function PlanRecordList({ entries, note = changeNote, testId, moreTestId, limit = 50 }: { entries: readonly MergePlanEntry[]; note?: (e: MergePlanEntry) => string; testId: string; moreTestId: string; limit?: number }) {
  const [all, setAll] = useState(false);
  const shown = all ? entries : entries.slice(0, limit);
  if (shown.length === 0) return null;
  return (
    <>
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }} data-testid={testId}>
        {shown.map((e) => (
          <PlanRecord key={e.id} e={e} note={note(e)} />
        ))}
      </Box>
      {entries.length > shown.length && (
        <Box>
          <Button onClick={() => setAll(true)} sx={{ minHeight: 40 }} data-testid={moreTestId}>
            Show all {entries.length} records
          </Button>
        </Box>
      )}
    </>
  );
}

/** Keep the branch (or hypothesis) open after the merge, and what happens either way. */
export function KeepBranchField({ keep, onChange, hypothesis, lead, testId }: { keep: boolean; onChange: (keep: boolean) => void; hypothesis: boolean; lead: string; testId: string }) {
  const what = hypothesis ? 'hypothesis' : 'branch';
  return (
    <>
      <FormControlLabel control={<Checkbox checked={keep} onChange={(e) => onChange(e.target.checked)} slotProps={{ input: { 'data-testid': testId } as never }} />} label={`Keep the ${what} open`} />
      <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
        {lead} {keep ? `The ${what} stays.` : `The ${what} is then closed; its last state is kept as a tag.`}
      </Typography>
    </>
  );
}

/** Story 35.13 — the branch left the list while a dialog about it was open (discarded or merged elsewhere). */
export function BranchGoneAlert({ hypothesis = false }: { hypothesis?: boolean }) {
  return (
    <Alert severity="warning" data-testid="branch-gone">
      This {hypothesis ? 'hypothesis' : 'branch'} is gone: it was discarded or merged elsewhere. Nothing was changed here.
    </Alert>
  );
}
