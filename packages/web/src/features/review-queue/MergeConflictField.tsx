import { useState } from 'react';
import { Box, FormControlLabel, Radio, RadioGroup, TextField, Typography } from '@mui/material';
import type { MergeConflict, MergeResolution } from '../../api/branches';
import { DiffNames, ValueCell } from './EntityDiff';
import { canEditConflict, conflictLabel, editedResolution, editSeed } from './branch-review';

/**
 * Story 29.7 (AC4, UX §11.10 `MergeConflictField`) — one field that main and
 * the branch both changed: what it was, and a choice of main's value, the
 * branch's, or an edited value where the merge API takes one (notes,
 * translations and text fields, decision D4).
 */
export interface MergeConflictFieldProps {
  readonly conflict: MergeConflict;
  readonly names?: Record<string, string>;
  readonly value: MergeResolution | undefined;
  readonly disabled?: boolean;
  /** Record id + index, for ids and test hooks. */
  readonly idBase: string;
  readonly onChange: (r: MergeResolution | undefined) => void;
  /** Story 35.9 — the two choices' words (an update from main keeps the branch's and takes main's). */
  readonly labels?: { readonly main: string; readonly branch: string };
}

const MERGE_LABELS = { main: 'Keep main’s', branch: 'Take the branch’s' } as const;

type Choice = 'main' | 'branch' | 'edit' | '';

const choiceOf = (v: MergeResolution | undefined): Choice => (v === undefined ? '' : v === 'main' || v === 'branch' ? v : 'edit');

const asText = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : JSON.stringify(v));

/**
 * Review 35.9 — a whole-record conflict's sides as the server sends them: `deleted` / `changed`
 * (deleted on one side, changed on the other; `present` before both), or `unreadable` /
 * `readable` (a file one side can't read). Review 29.7: before both changes the record was
 * simply there; "with its changes" describes a side.
 */
export function entityWord(value: unknown, base = false): string {
  if (value === null || value === undefined || value === 'deleted') return base ? 'Not there' : 'Deleted';
  if (value === 'unreadable') return 'Can’t be read';
  if (value === 'readable') return base ? 'Present' : 'Readable';
  return base ? 'Present' : 'Kept, with its changes';
}

function Shown({ value, path, base = false }: { value: unknown; path: string; base?: boolean }) {
  // Notes and translations are text blocks; the whole record is "present" or "deleted".
  if (path === 'entity') {
    return (
      <Typography component="span" variant="body2">
        {entityWord(value, base)}
      </Typography>
    );
  }
  if (path === 'body' || path.startsWith('file:')) {
    const t = asText(value);
    return (
      <Box component="pre" sx={{ m: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontFamily: 'inherit', fontSize: 'var(--text-body-sm)', maxHeight: 160, overflow: 'auto' }}>
        {t === '' ? '—' : t}
      </Box>
    );
  }
  return <ValueCell value={value} />;
}

export function MergeConflictField({ conflict, names = {}, value, disabled = false, idBase, onChange, labels = MERGE_LABELS }: MergeConflictFieldProps) {
  const editable = canEditConflict(conflict);
  const choice = choiceOf(value);
  const [text, setText] = useState(() => (value && typeof value === 'object' ? asText(value.value) : editSeed(conflict)));
  const label = conflictLabel(conflict.path, names);
  const multiline = conflict.path === 'body' || conflict.path.startsWith('file:');
  const groupId = `${idBase}-conflict`;
  const isFile = conflict.path.startsWith('file:');
  return (
    // Review 29.7 — record ids in the values show as names (the plan's names), as in the diff.
    <DiffNames.Provider value={names}>
    <Box
      role="group"
      aria-labelledby={`${groupId}-label`}
      data-testid={`conflict-${conflict.path}`}
      data-conflict-open={value === undefined ? 'true' : undefined}
      sx={{ border: '1px solid var(--border-2)', borderRadius: 'var(--radius-md)', p: 1.5, minWidth: 0 }}
    >
      <Typography id={`${groupId}-label`} sx={{ fontWeight: 600, fontSize: 'var(--text-body)', overflowWrap: 'anywhere' }}>
        {label}
      </Typography>
      <Box sx={{ fontSize: 'var(--text-label)', color: 'var(--fg-3)', mb: 0.5, display: 'flex', gap: 0.5, flexWrap: 'wrap', alignItems: 'baseline' }}>
        <span>Before both changes:</span>
        <Shown value={conflict.base} path={conflict.path} base />
      </Box>
      <RadioGroup
        id={groupId}
        value={choice}
        onChange={(_e, v) => {
          if (v === 'main' || v === 'branch') onChange(v);
          else if (v === 'edit') onChange(editedResolution(conflict, text));
        }}
      >
        <FormControlLabel
          value="main"
          disabled={disabled}
          control={<Radio slotProps={{ input: { 'data-testid': `${groupId}-main` } as never }} />}
          sx={{ alignItems: 'flex-start', minHeight: 40, mr: 0, '& .MuiFormControlLabel-label': { pt: 1, minWidth: 0, flex: 1 } }}
          label={
            <Box>
              <Typography component="span" variant="body2" sx={{ fontWeight: 600 }}>
                {labels.main}
              </Typography>
              <Box sx={{ mt: 0.25 }}>
                <Shown value={conflict.main} path={conflict.path} />
              </Box>
            </Box>
          }
        />
        <FormControlLabel
          value="branch"
          disabled={disabled}
          control={<Radio slotProps={{ input: { 'data-testid': `${groupId}-branch` } as never }} />}
          sx={{ alignItems: 'flex-start', minHeight: 40, mr: 0, '& .MuiFormControlLabel-label': { pt: 1, minWidth: 0, flex: 1 } }}
          label={
            <Box>
              <Typography component="span" variant="body2" sx={{ fontWeight: 600 }}>
                {labels.branch}
              </Typography>
              <Box sx={{ mt: 0.25 }}>
                <Shown value={conflict.branch} path={conflict.path} />
              </Box>
            </Box>
          }
        />
        {editable && (
          <FormControlLabel
            value="edit"
            disabled={disabled}
            control={<Radio slotProps={{ input: { 'data-testid': `${groupId}-edit` } as never }} />}
            sx={{ alignItems: 'flex-start', minHeight: 40, mr: 0, '& .MuiFormControlLabel-label': { pt: 1, minWidth: 0, flex: 1 } }}
            label={
              <Typography component="span" variant="body2" sx={{ fontWeight: 600 }}>
                Edit
              </Typography>
            }
          />
        )}
      </RadioGroup>
      {editable && choice === 'edit' && (
        <TextField
          label={multiline ? 'Text to keep' : 'Value to keep'}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            onChange(editedResolution(conflict, e.target.value));
          }}
          fullWidth
          multiline={multiline}
          minRows={multiline ? 3 : undefined}
          disabled={disabled}
          // Review 35.9 — Enter in a one-line value never submits the surrounding form (the update or merge).
          onKeyDown={multiline ? undefined : (e) => {
            if (e.key === 'Enter') e.preventDefault();
          }}
          helperText={isFile ? (conflictLabel(conflict.path).startsWith('Translation') ? 'Leave it empty to remove the translation.' : 'Leave it empty to remove the file.') : multiline ? undefined : 'Leave it empty to remove the field.'}
          sx={{ mt: 1 }}
          slotProps={{ htmlInput: { 'data-testid': `${groupId}-text` } }}
        />
      )}
      {choice !== '' && !disabled && (
        <Box sx={{ mt: 0.5 }}>
          <Typography
            component="button"
            type="button"
            onClick={() => onChange(undefined)}
            sx={{ border: 0, background: 'none', p: 0, minHeight: 40, color: 'var(--accent)', cursor: 'pointer', fontSize: 'var(--text-body-sm)' }}
          >
            Clear choice
          </Typography>
        </Box>
      )}
    </Box>
    </DiffNames.Provider>
  );
}
