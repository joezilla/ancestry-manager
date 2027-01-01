import { Box, Chip, Stack, Typography } from '@mui/material';
import { createContext, useContext, type ReactNode } from 'react';
import { EntityLink } from './EntityLink';
import { IdCopy } from './IdCopy';
import { recordType } from './record-labels';
import type { EntityChange, FieldChange } from '../api/diff';
import { isItemId, isRecordId } from './record-ids';

/**
 * Story 29.3 — one record's changes, field by field (git-refs-spec §8),
 * generalised from the staged-write `ProposedDiff` (Story 7.4): the same
 * two-column rows, used by the staged-write detail and, later, branch review
 * (29.7), snapshot compare (29.2) and hypothesis compare (29.8).
 */

/** Names for record IDs inside a diff (Rootline 2.0: names first, docs/ui/ui-rules.md §3). */
export const DiffNames = createContext<Record<string, string>>({});

/** Labels for items inside the record (a conclusion's fact), from the change's `item_labels`. */
export const DiffItemLabels = createContext<Record<string, string>>({});

const own = (o: Record<string, string>, k: string): string | undefined => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);

const isPlainObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Render one value: record IDs become EntityLinks with their names, arrays of
 * IDs a row of links, other arrays chips, objects (a whole added or removed
 * item) one line per field, each rendered the same way (ui-rules §3.1, §3.7).
 */
export function ValueCell({ value }: { value: unknown }) {
  const names = useContext(DiffNames);
  if (value === undefined || value === null) {
    return (
      <Typography component="span" variant="body2" color="text.secondary">
        —
      </Typography>
    );
  }
  if (isRecordId(value)) return <EntityLink id={value} displayName={own(names, value)} />;
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return (
        <Typography component="span" variant="body2" color="text.secondary">
          (empty)
        </Typography>
      );
    }
    if (value.every(isRecordId)) {
      return (
        <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
          {value.map((id) => (
            <EntityLink key={id} id={id} displayName={own(names, id)} />
          ))}
        </Stack>
      );
    }
    if (value.some((v) => typeof v === 'object' && v !== null)) {
      return (
        <Stack spacing={0.5}>
          {value.map((v, i) => (
            <ValueCell key={i} value={v} />
          ))}
        </Stack>
      );
    }
    return (
      <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
        {value.map((v, i) => (
          <Chip
            key={`${i}-${typeof v === 'string' ? v : JSON.stringify(v)}`}
            label={typeof v === 'string' ? v : JSON.stringify(v)}
            size="small"
            variant="outlined"
          />
        ))}
      </Stack>
    );
  }
  if (value instanceof Date) {
    return (
      <Typography component="span" variant="body2">
        {value.toISOString().slice(0, 10)}
      </Typography>
    );
  }
  if (isPlainObject(value)) {
    // An item's own id says nothing to a reader; every other field gets a line.
    const entries = Object.entries(value).filter(([k]) => k !== 'id');
    return (
      <Box component="dl" sx={{ m: 0 }} data-testid="diff-object">
        {entries.map(([k, v]) => (
          <Stack key={k} direction="row" spacing={1} sx={{ alignItems: 'baseline' }}>
            <Typography component="dt" variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
              {k.replace(/_/g, ' ')}
            </Typography>
            <Box component="dd" sx={{ m: 0, minWidth: 0 }}>
              <ValueCell value={v} />
            </Box>
          </Stack>
        ))}
      </Box>
    );
  }
  return (
    <Typography component="span" variant="body2">
      {String(value)}
    </Typography>
  );
}

export type FieldStatus = 'added' | 'removed' | 'changed' | 'reordered' | 'unchanged';

/** A field row; `status` is derived from the values when left out. */
export type DiffField = FieldChange & { status?: FieldStatus };

const STATUS_COLOR: Record<FieldStatus, 'success' | 'warning' | 'error' | 'info' | 'default'> = {
  added: 'success',
  changed: 'warning',
  removed: 'error',
  reordered: 'info',
  unchanged: 'default',
};

function statusOf(f: DiffField): FieldStatus {
  if (f.status) return f.status;
  if (f.change === 'reordered') return 'reordered';
  if (f.before === null || f.before === undefined) return 'added';
  if (f.after === null || f.after === undefined) return 'removed';
  return 'changed';
}

const unescape = (s: string) => s.replace(/~1/g, '/').replace(/~0/g, '~');

const segments = (path: string) => path.split('/').slice(1).map(unescape);
const RELATION_SEG = /^([a-z_]+):(.+)$/;

/**
 * A readable label for a JSON-pointer path: segments joined with ›, record
 * IDs shown by name ("person" etc. when unknown, the ID then behind IdCopy,
 * see `unnamedIds`), items by their label (conclusion “born”) or their kind,
 * relation keys as "parent Anna".
 */
export function fieldLabel(path: string, names: Record<string, string>, itemLabels: Record<string, string> = {}): string {
  return segments(path)
    .map((s) => {
      const named = own(names, s);
      if (named) return named;
      if (isItemId(s)) {
        const label = own(itemLabels, s);
        const kind = s.startsWith('FACE-') ? 'face' : recordType(s);
        return label ? `${kind} “${label}”` : kind;
      }
      if (isRecordId(s)) return recordType(s);
      const rel = RELATION_SEG.exec(s);
      if (rel && isRecordId(rel[2])) return `${rel[1]} ${own(names, rel[2]!) ?? recordType(rel[2]!)}`;
      return s;
    })
    .join(' › ');
}

/** Record IDs in a path that have no name, so the row can show them behind IdCopy (ui-rules §3.3). */
export function unnamedIds(path: string, names: Record<string, string>): string[] {
  const out: string[] = [];
  for (const s of segments(path)) {
    const id = isRecordId(s) ? s : RELATION_SEG.exec(s)?.[2];
    if (id && isRecordId(id) && !own(names, id) && !out.includes(id)) out.push(id);
  }
  return out;
}

function FieldRow({ field, labels }: { field: DiffField; labels: { before: string; after: string } }) {
  const names = useContext(DiffNames);
  const itemLabels = useContext(DiffItemLabels);
  const status = statusOf(field);
  return (
    <Stack
      direction={{ xs: 'column', md: 'row' }}
      spacing={2}
      sx={{ py: 1, borderBottom: 1, borderColor: 'divider', opacity: status === 'unchanged' ? 0.6 : 1 }}
      data-testid="diff-field"
    >
      <Box sx={{ minWidth: { md: 160 }, flex: { md: '0 0 160px' } }}>
        <Typography variant="caption" component="div" sx={{ fontWeight: 600, wordBreak: 'break-word' }}>
          {fieldLabel(field.path, names, itemLabels)}
          {unnamedIds(field.path, names).map((id) => (
            <IdCopy key={id} id={id} />
          ))}
        </Typography>
        <Chip
          label={status}
          color={STATUS_COLOR[status]}
          size="small"
          variant={status === 'unchanged' ? 'outlined' : 'filled'}
          sx={{ mt: 0.5 }}
        />
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="caption" color="text.secondary" component="div">
          {labels.before}
        </Typography>
        <ValueCell value={field.before} />
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="caption" color="text.secondary" component="div">
          {labels.after}
        </Typography>
        <ValueCell value={field.after} />
      </Box>
    </Stack>
  );
}

function BodyHunks({ body }: { body: NonNullable<EntityChange['body']> }) {
  if ('too_large' in body) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
        The notes changed; they are too long to compare line by line.
      </Typography>
    );
  }
  return (
    <Box sx={{ mt: 2 }} data-testid="diff-body">
      <Typography variant="subtitle2" gutterBottom>
        Notes
      </Typography>
      <Box
        component="pre"
        sx={{ m: 0, p: 1.5, borderRadius: 1, backgroundColor: 'action.hover', typography: 'body2', fontFamily: 'monospace', overflowX: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
      >
        {body.hunks.flatMap((h, hi) =>
          h.split('\n').map((line, li) => {
            const mark = line.charAt(0);
            const color = line.startsWith('@@') ? 'text.secondary' : mark === '+' ? 'success.main' : mark === '-' ? 'error.main' : 'text.primary';
            const kind = line.startsWith('@@') ? 'hunk' : mark === '+' ? 'added' : mark === '-' ? 'removed' : 'context';
            return (
              <Box key={`${hi}-${li}`} component="span" data-line={kind} sx={{ display: 'block', color }}>
                {line || ' '}
              </Box>
            );
          }),
        )}
      </Box>
    </Box>
  );
}

const CHANGE_LABEL: Record<EntityChange['change'], string> = {
  added: 'added',
  deleted: 'deleted',
  modified: 'modified',
  moved: 'moved',
  unchanged: 'no change',
};

export interface EntityDiffProps {
  readonly change: Pick<EntityChange, 'id' | 'change' | 'name'> & {
    fields: DiffField[];
    body?: EntityChange['body'];
    parse_error?: EntityChange['parse_error'];
    item_labels?: EntityChange['item_labels'];
  };
  readonly names?: Record<string, string>;
  /** Column headings; `Before` / `After` unless given. */
  readonly labels?: { before: string; after: string };
  /** A heading in place of the default one (name + change kind); `null` for none. */
  readonly heading?: ReactNode | null;
  /** Shown below the rows (e.g. a staged write's reasoning). */
  readonly footer?: ReactNode;
}

export function EntityDiff({ change, names, labels, heading, footer }: EntityDiffProps) {
  const outer = useContext(DiffNames);
  const merged = names ? { ...outer, ...names } : outer;
  const cols = labels ?? { before: 'Before', after: 'After' };
  return (
    <DiffNames.Provider value={merged}>
      <DiffItemLabels.Provider value={change.item_labels ?? {}}>
      <Box>
        {heading === undefined ? (
          <Typography variant="subtitle2" gutterBottom>
            <EntityLink id={change.id} displayName={own(merged, change.id) ?? change.name ?? undefined} />
            <IdCopy id={change.id} />{' '}
            <Typography component="span" variant="body2" color="text.secondary">
              {CHANGE_LABEL[change.change]}
            </Typography>
          </Typography>
        ) : (
          heading
        )}
        {change.parse_error && (
          <Typography variant="body2" color="warning.main">
            {change.parse_error === 'both'
              ? 'The file could not be read before or after this change, so its fields can\'t be compared.'
              : `The file ${change.parse_error === 'from' ? 'before' : 'after'} this change could not be read, so its fields can't be compared.`}
          </Typography>
        )}
        {change.change === 'moved' && change.fields.length === 0 && !change.body && (
          <Typography variant="body2" color="text.secondary">
            Moved to the new folder layout; no content change.
          </Typography>
        )}
        {change.fields.map((f) => (
          <FieldRow key={f.path + (f.change ?? '')} field={f} labels={cols} />
        ))}
        {change.body && <BodyHunks body={change.body} />}
        {footer}
      </Box>
      </DiffItemLabels.Provider>
    </DiffNames.Provider>
  );
}
