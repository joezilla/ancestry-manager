import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Checkbox,
  Chip,
  Collapse,
  MenuItem,
  Skeleton,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { EntityLink, Icon, Markdown, ProblemDetailsDisplay, SectionHeading } from '../../ui';
import { formatRelativeTime } from '../../ui/format-relative-time';
import {
  createTodo,
  getTodo,
  listTodos,
  updateTodo,
  type TodoKind,
  type TodoPriority,
  type TodoRow,
  type TodoStatus,
} from '../../api/todos';
import { Can } from '../../auth/Can';
import { useCan } from '../../auth/use-can';
import { useUrlState } from '../../ui/useUrlState';

/**
 * Story 22.1 — research to-dos: things missing, inconsistent or unresolved,
 * flagged by you or an agent. Used on a person's To-dos tab (subject set)
 * and on the archive-wide /todos page (subject unset, names shown).
 * Changes are written directly — no approval step.
 */

export const KIND_LABEL: Record<TodoKind, string> = {
  missing: 'Missing',
  inconsistent: 'Inconsistent',
  duplicate: 'Duplicate',
  unsourced: 'Unsourced',
  question: 'Question',
  other: 'Other',
};
const KINDS = Object.keys(KIND_LABEL) as TodoKind[];
const PRIORITIES: TodoPriority[] = ['high', 'normal', 'low'];

type View = 'open' | 'closed' | 'all';
const VIEWS: readonly View[] = ['open', 'closed', 'all'];
const KIND_FILTERS: readonly (TodoKind | '')[] = ['', ...KINDS];
const STATUSES: Record<View, TodoStatus[]> = { open: ['open'], closed: ['done', 'wontfix'], all: ['open', 'done', 'wontfix'] };

export const todosKey = (subject: string | undefined, view: string, kind?: string) => ['todos', subject ?? 'all', view, kind ?? 'any'] as const;

function who(createdBy: string | null): string {
  if (!createdBy || createdBy === 'human') return 'you';
  return /^claude/i.test(createdBy) ? 'Claude' : createdBy.split('@')[0]!;
}

function ago(ts: string | null): string {
  if (!ts) return '';
  try {
    return formatRelativeTime(ts);
  } catch {
    return '';
  }
}

export function TodoList({ subject, heading = 'To-dos' }: { subject?: string; heading?: string }) {
  const qc = useQueryClient();
  // Filters live in the URL (?todo_view=…&todo_kind=…), on the To-dos page and on a
  // person's To-dos tab alike, so reload and Back keep them (docs/ui/ui-rules.md §2.1).
  const [view, setViewParam] = useUrlState<View>('todo_view', { defaultValue: 'open', values: VIEWS, history: 'replace' });
  const [kind, setKindParam] = useUrlState<TodoKind | ''>('todo_kind', { defaultValue: '', values: KIND_FILTERS, history: 'replace' });
  const setView = (v: View) => setViewParam(v);
  const setKind = (k: TodoKind | '') => setKindParam(k);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = useQuery({
    queryKey: todosKey(subject, view, kind || undefined),
    queryFn: ({ signal }) =>
      listTodos({ ...(subject ? { subject } : {}), status: STATUSES[view], ...(kind ? { kind: [kind] } : {}), limit: 500 }, { signal }),
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['todos'] });

  const setStatus = async (row: TodoRow, status: TodoStatus) => {
    setError(null);
    try {
      await updateTodo(row.id, { status });
      refresh();
    } catch (e) {
      setError((e as Error).message || 'Could not update the to-do');
    }
  };

  const rows = q.data?.data.rows ?? [];
  return (
    <Box data-testid="todo-list">
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap', mb: 1.5 }}>
        <SectionHeading flush meta={q.data ? `${q.data.data.total} ${view === 'all' ? 'in all' : view}` : undefined}>
          {heading}
        </SectionHeading>
        {subject && !adding && (
          <Can cap="write">
          <Button variant="outlined" startIcon={<Icon name="add" />} onClick={() => setAdding(true)} data-testid="todo-add">
            Add to-do
          </Button>
          </Can>
        )}
      </Box>

      <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap', mb: 2 }}>
        {(['open', 'closed', 'all'] as View[]).map((v) => (
          <Chip
            key={v}
            size="small"
            clickable
            label={v === 'open' ? 'Open' : v === 'closed' ? 'Done' : 'All'}
            onClick={() => setView(v)}
            variant={view === v ? 'filled' : 'outlined'}
            aria-pressed={view === v}
            sx={view === v ? { backgroundColor: 'var(--primary-95)', color: 'var(--primary-30)' } : {}}
          />
        ))}
        <TextField
          select
          size="small"
          value={kind}
          onChange={(e) => setKind(e.target.value as TodoKind | '')}
          sx={{ minWidth: 150, '& .MuiInputBase-root': { height: 24, fontSize: 'var(--text-label)' } }}
          slotProps={{ htmlInput: { 'aria-label': 'Kind' }, select: { displayEmpty: true } }}
        >
          <MenuItem value="">Any kind</MenuItem>
          {KINDS.map((k) => (
            <MenuItem key={k} value={k}>
              {KIND_LABEL[k]}
            </MenuItem>
          ))}
        </TextField>
      </Stack>

      {adding && subject && (
        <AddTodo
          subject={subject}
          onDone={() => {
            setAdding(false);
            refresh();
          }}
        />
      )}
      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError(null)}>
          {error}
        </Alert>
      )}

      {q.isLoading ? (
        <Stack spacing={1}>
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} variant="rectangular" height={56} sx={{ borderRadius: 'var(--radius-md)' }} />
          ))}
        </Stack>
      ) : q.isError ? (
        <ProblemDetailsDisplay error={q.error} />
      ) : rows.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {view === 'open' ? 'Nothing open. Agents add to-dos here when they find something missing or inconsistent.' : 'None.'}
        </Typography>
      ) : (
        <Stack spacing={1}>
          {rows.map((r) => (
            <TodoItem key={r.id} row={r} showSubject={!subject} onStatus={(s) => setStatus(r, s)} onChanged={refresh} />
          ))}
        </Stack>
      )}
    </Box>
  );
}

function TodoItem({
  row,
  showSubject,
  onStatus,
  onChanged,
}: {
  row: TodoRow;
  showSubject: boolean;
  onStatus: (s: TodoStatus) => void;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const closed = row.status !== 'open';
  return (
    <Box
      data-testid={`todo-${row.id}`}
      sx={{
        borderRadius: 'var(--radius-md)',
        border: '1px solid var(--border-1)',
        backgroundColor: 'var(--neutral-99)',
        borderLeft: `3px solid ${row.priority === 'high' ? 'var(--secondary-60)' : row.priority === 'low' ? 'var(--neutral-90)' : 'var(--primary-80)'}`,
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, p: 1 }}>
        <Can cap="write">
          <Checkbox
            size="small"
            checked={row.status === 'done'}
            onChange={(e) => onStatus(e.target.checked ? 'done' : 'open')}
            slotProps={{ input: { 'aria-label': closed ? `Reopen: ${row.title}` : `Mark done: ${row.title}` } }}
            sx={{ mt: -0.5 }}
          />
        </Can>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <ButtonBase
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            sx={{ display: 'block', textAlign: 'left', width: '100%' }}
          >
            <Typography
              variant="body2"
              sx={{ fontWeight: 500, color: closed ? 'var(--fg-3)' : 'var(--fg-1)', textDecoration: row.status === 'done' ? 'line-through' : 'none' }}
            >
              {row.title}
            </Typography>
          </ButtonBase>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mt: 0.25 }}>
            <Box component="span" sx={{ px: 0.75, borderRadius: 999, backgroundColor: 'var(--neutral-94)', color: 'var(--fg-2)', fontSize: 'var(--text-label)' }}>
              {KIND_LABEL[row.kind as TodoKind] ?? row.kind}
            </Box>
            {row.priority === 'high' && (
              <Typography variant="caption" sx={{ color: 'var(--secondary-40)' }}>
                High priority
              </Typography>
            )}
            {row.status === 'wontfix' && (
              <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
                Won't fix
              </Typography>
            )}
            {showSubject && (
              <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
                · <EntityLink id={row.subject_id} displayName={row.subject_name} />
              </Typography>
            )}
            <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
              · by {who(row.created_by)} {ago(row.created)}
            </Typography>
          </Box>
        </Box>
      </Box>
      <Collapse in={open} unmountOnExit>
        <TodoDetails id={row.id} status={row.status} onStatus={onStatus} onChanged={onChanged} />
      </Collapse>
    </Box>
  );
}

function TodoDetails({
  id,
  status,
  onStatus,
  onChanged,
}: {
  id: string;
  status: TodoStatus;
  onStatus: (s: TodoStatus) => void;
  onChanged: () => void;
}) {
  const q = useQuery({ queryKey: ['todos', 'doc', id], queryFn: ({ signal }) => getTodo(id, { signal }) });
  const [resolution, setResolution] = useState<string | null>(null);
  const canWrite = useCan('write');
  const todo = q.data?.data.todo;
  if (!todo) return <Skeleton sx={{ mx: 6, mb: 1 }} />;
  const res = resolution ?? todo.resolution ?? '';
  return (
    <Stack spacing={1.5} sx={{ px: 6, pb: 1.5 }} data-testid="todo-details">
      {todo.details ? (
        <Markdown className="md-compact">{todo.details}</Markdown>
      ) : (
        <Typography variant="body2" color="text.secondary">
          No details.
        </Typography>
      )}
      {todo.refs.length > 0 && (
        <Box>
          <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
            About
          </Typography>
          <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap' }}>
            {todo.refs.map((r) => {
              const [base, anchor] = r.split('#');
              return (
                <Typography key={r} variant="body2" component="span">
                  <EntityLink id={base!} anchor={anchor} displayName={anchor ? `${base} · ${anchor.split('-')[0]}` : null} />
                </Typography>
              );
            })}
          </Stack>
        </Box>
      )}
      {canWrite ? (
        <>
          <TextField
            size="small"
            label={status === 'open' ? 'Resolution (when you close it)' : 'Resolution'}
            value={res}
            onChange={(e) => setResolution(e.target.value)}
            multiline
            maxRows={4}
            slotProps={{ htmlInput: { maxLength: 2000 } }}
          />
          <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap' }}>
            {resolution !== null && resolution !== (todo.resolution ?? '') && (
              <Button
                size="small"
                variant="outlined"
                onClick={async () => {
                  await updateTodo(id, { resolution: resolution.trim() });
                  setResolution(null);
                  void q.refetch();
                  onChanged();
                }}
              >
                Save resolution
              </Button>
            )}
            {status === 'open' ? (
              <>
                <Button size="small" variant="contained" onClick={() => onStatus('done')}>
                  Mark done
                </Button>
                <Button size="small" color="inherit" onClick={() => onStatus('wontfix')} sx={{ color: 'var(--fg-2)' }}>
                  Won't fix
                </Button>
              </>
            ) : (
              <Button size="small" onClick={() => onStatus('open')}>
                Reopen
              </Button>
            )}
          </Stack>
        </>
      ) : (
        todo.resolution && (
          <Box data-testid="todo-resolution-readonly">
            <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
              Resolution
            </Typography>
            <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
              {todo.resolution}
            </Typography>
          </Box>
        )
      )}
    </Stack>
  );
}

function AddTodo({ subject, onDone }: { subject: string; onDone: () => void }) {
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<TodoKind>('missing');
  const [priority, setPriority] = useState<TodoPriority>('normal');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Stack spacing={1.5} sx={{ p: 2, mb: 2, borderRadius: 'var(--radius-md)', border: '1px solid var(--border-1)', backgroundColor: 'var(--neutral-99)' }} data-testid="todo-add-form">
      <TextField size="small" label="What's missing or wrong?" value={title} onChange={(e) => setTitle(e.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} autoFocus />
      <Stack direction="row" sx={{ gap: 1.5 }}>
        <TextField select size="small" label="Kind" value={kind} onChange={(e) => setKind(e.target.value as TodoKind)} sx={{ minWidth: 160 }}>
          {KINDS.map((k) => (
            <MenuItem key={k} value={k}>
              {KIND_LABEL[k]}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label="Priority" value={priority} onChange={(e) => setPriority(e.target.value as TodoPriority)} sx={{ minWidth: 130 }}>
          {PRIORITIES.map((p) => (
            <MenuItem key={p} value={p}>
              {p[0]!.toUpperCase() + p.slice(1)}
            </MenuItem>
          ))}
        </TextField>
      </Stack>
      <TextField size="small" label="Details (optional, Markdown)" value={details} onChange={(e) => setDetails(e.target.value)} multiline minRows={2} />
      {error && <Alert severity="error">{error}</Alert>}
      <Stack direction="row" sx={{ justifyContent: 'flex-end', gap: 1 }}>
        <Button size="small" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
        <Button
          size="small"
          variant="contained"
          disabled={!title.trim() || busy}
          data-testid="todo-add-save"
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await createTodo({ subject, title: title.trim(), kind, priority, ...(details.trim() ? { details } : {}) });
              onDone();
            } catch (e) {
              setError((e as Error).message || 'Could not add the to-do');
            } finally {
              setBusy(false);
            }
          }}
        >
          Add
        </Button>
      </Stack>
    </Stack>
  );
}
