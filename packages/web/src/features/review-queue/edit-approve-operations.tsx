import type { ReactNode } from 'react';
import {
  Autocomplete,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { ENTITY_ID_PATTERN } from '../../ui/record-ids';

/**
 * Story 7.4 — per-op editable-field whitelist + form renderer (AC9).
 *
 * v0.5 scope: 7 operations users are most likely to want to edit before
 * approving. Operations NOT in this map disable the "Edit then approve"
 * button on the detail page (button is hidden, with a tooltip on Approve
 * explaining the v0.5 limitation).
 *
 * Adding a new op requires:
 *   1. An entry in EDITABLE_OPERATIONS below.
 *   2. The op's `parseArgs` (server side) MUST already enforce the editable
 *      fields' invariants — the dialog re-validates client-side via this
 *      map AND the server re-validates via `op.parseArgs`. Both layers must
 *      agree, otherwise the user sees a confusing "the form let me submit
 *      but the server rejected it" error.
 *
 * The map is the SINGLE SOURCE OF TRUTH for which fields the dialog edits.
 * Don't add ad-hoc `if (operation === '...')` branches in the dialog — add
 * them here.
 */
export interface EditableOperationDefinition {
  /** Field names the dialog includes in its form. The submitted edit_payload
   *  contains ONLY these fields; system fields (created_by, source_id, ...)
   *  are preserved server-side from the original staged payload. */
  readonly fields: readonly string[];
  /** Render the per-op form. */
  readonly render: (props: {
    formState: Record<string, unknown>;
    onChange: (field: string, value: unknown) => void;
  }) => ReactNode;
  /**
   * Client-side pre-flight validation. Returns the first user-facing error
   * message, or null when the form is submittable. Mirrors a subset of the
   * server-side `op.parseArgs` checks so the dialog can disable Save before
   * triggering an optimistic-update + rollback cycle.
   */
  readonly validate?: (formState: Record<string, unknown>) => string | null;
}

// Surety values the SPA permits in edit-approve forms. 'certain' is excluded
// per FR44.
export const EDITABLE_SURETY_VALUES = ['negligible', 'low', 'medium', 'high'] as const;

const SOURCE_TYPE_OPTIONS = [
  'document',
  'photo',
  'newspaper',
  'gravestone',
  'oral_history',
  'web_page',
  'other',
] as const;

const ARTIFACT_KIND_OPTIONS = [
  'photograph',
  'document',
  'object',
  'audio',
  'video',
  'digital',
  'other',
] as const;

// Server-side `update_place_metadata` supports `visibility: 'public' | 'private'`.
const PLACE_VISIBILITY_OPTIONS = ['public', 'private'] as const;

function StringField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: unknown;
  onChange: (v: string) => void;
}) {
  return (
    <TextField
      label={label}
      value={typeof value === 'string' ? value : ''}
      onChange={(e) => onChange(e.target.value)}
      fullWidth
      size="small"
    />
  );
}

function MultilineField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: unknown;
  onChange: (v: string) => void;
}) {
  return (
    <TextField
      label={label}
      value={typeof value === 'string' ? value : ''}
      onChange={(e) => onChange(e.target.value)}
      fullWidth
      multiline
      minRows={2}
      size="small"
    />
  );
}

function EnumField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: unknown;
  options: readonly string[];
  onChange: (v: string) => void;
}) {
  // Note: no "(unset)" option — emitting an empty string would fail
  // server-side enum validation. The dialog pre-populates from the staged
  // payload, so a real value is always selected to begin with.
  //
  // If the staged value is NOT in the v0.5 options list (legacy enum value,
  // forward-compat drift), inject it as a synthetic MenuItem labeled "(legacy)"
  // so the user can SEE what is currently selected before they replace it.
  // Top-10 Rule 7 — no silent autocorrect: the user must make a deliberate
  // choice, not have the form quietly erase the original value.
  const isLegacy = typeof value === 'string' && value !== '' && !options.includes(value);
  const selectedValue = typeof value === 'string' && (options.includes(value) || isLegacy)
    ? value
    : '';
  return (
    <Stack spacing={0.5}>
      <Typography variant="caption" color="text.secondary">
        {label}
      </Typography>
      <Select
        value={selectedValue}
        onChange={(e) => onChange(e.target.value as string)}
        size="small"
        fullWidth
        displayEmpty
      >
        {isLegacy && (
          <MenuItem key={`__legacy_${value as string}`} value={value as string}>
            {value as string} (legacy)
          </MenuItem>
        )}
        {options.map((opt) => (
          <MenuItem key={opt} value={opt}>
            {opt}
          </MenuItem>
        ))}
      </Select>
    </Stack>
  );
}

function TagsField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: unknown;
  onChange: (v: string[]) => void;
}) {
  const tags = Array.isArray(value) ? (value.filter((v) => typeof v === 'string') as string[]) : [];
  return (
    <Autocomplete<string, true, false, true>
      multiple
      freeSolo
      options={[]}
      value={tags}
      onChange={(_e, newValue) => onChange(newValue)}
      renderInput={(params) => <TextField {...params} label={label} size="small" />}
    />
  );
}

// Free-form text MUST be rejected at the input layer so the server never
// sees `subject_refs: ['foo bar']` and the dialog doesn't optimistically
// flip the cache only to roll back on a 400. Pattern is sourced from
// `./is-person-id` — the shared web-side mirror of core's `ID_PREFIXES`.

function EntityRefsField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: unknown;
  onChange: (v: string[]) => void;
}) {
  const refs = Array.isArray(value) ? (value.filter((v) => typeof v === 'string') as string[]) : [];
  const invalid = refs.filter((r) => !ENTITY_ID_PATTERN.test(r));
  const hasInvalid = invalid.length > 0;
  return (
    <Autocomplete<string, true, false, true>
      multiple
      freeSolo
      options={[]}
      value={refs}
      onChange={(_e, newValue) => onChange(newValue)}
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          size="small"
          error={hasInvalid}
          helperText={
            hasInvalid
              ? `Not an entity ID: ${invalid.join(', ')}. Each entry must look like P-01HX… (prefix + 26-char Crockford ULID).`
              : 'Each entry is an entity ID (e.g. P-01HX...)'
          }
        />
      )}
    />
  );
}

export const EDITABLE_OPERATIONS: Record<string, EditableOperationDefinition> = {
  create_source: {
    fields: ['title', 'source_type', 'author', 'tags'] as const,
    render: ({ formState, onChange }) => (
      <Stack spacing={2}>
        <StringField
          label="Title"
          value={formState.title}
          onChange={(v) => onChange('title', v)}
        />
        <EnumField
          label="Source type"
          value={formState.source_type}
          options={SOURCE_TYPE_OPTIONS}
          onChange={(v) => onChange('source_type', v)}
        />
        <MultilineField
          label="Author"
          value={formState.author}
          onChange={(v) => onChange('author', v)}
        />
        <TagsField
          label="Tags"
          value={formState.tags}
          onChange={(v) => onChange('tags', v)}
        />
      </Stack>
    ),
  },
  create_evidence: {
    fields: ['statement', 'surety', 'reasoning_note', 'subject_refs'] as const,
    render: ({ formState, onChange }) => (
      <Stack spacing={2}>
        <MultilineField
          label="Statement"
          value={formState.statement}
          onChange={(v) => onChange('statement', v)}
        />
        <EnumField
          label="Surety (excluding 'certain' per FR44)"
          value={formState.surety}
          options={EDITABLE_SURETY_VALUES}
          onChange={(v) => onChange('surety', v)}
        />
        <MultilineField
          label="Reasoning note"
          value={formState.reasoning_note}
          onChange={(v) => onChange('reasoning_note', v)}
        />
        <EntityRefsField
          label="Subject refs"
          value={formState.subject_refs}
          onChange={(v) => onChange('subject_refs', v)}
        />
      </Stack>
    ),
    validate: (formState) => {
      const refs = Array.isArray(formState.subject_refs)
        ? (formState.subject_refs as unknown[])
        : [];
      const bad = refs.filter(
        (r) => typeof r !== 'string' || !ENTITY_ID_PATTERN.test(r as string),
      );
      if (bad.length > 0) {
        return `subject_refs contains invalid entity IDs: ${bad.map(String).join(', ')}`;
      }
      return null;
    },
  },
  create_note: {
    fields: ['body', 'target_id'] as const,
    render: ({ formState, onChange }) => (
      <Stack spacing={2}>
        <MultilineField
          label="Body"
          value={formState.body}
          onChange={(v) => onChange('body', v)}
        />
        <StringField
          label="Target entity ID"
          value={formState.target_id}
          onChange={(v) => onChange('target_id', v)}
        />
      </Stack>
    ),
  },
  update_conclusion: {
    // `update_conclusion`'s args shape is `{entity_id, conclusion_id,
    // reasoning}` (server-side `ALLOWED_KEYS`). Only `reasoning` is user-
    // editable; entity_id + conclusion_id are carried server-side from the
    // staged payload.
    fields: ['reasoning'] as const,
    render: ({ formState, onChange }) => (
      <Stack spacing={2}>
        <MultilineField
          label="Reasoning"
          value={formState.reasoning}
          onChange={(v) => onChange('reasoning', v)}
        />
      </Stack>
    ),
    validate: (formState) => {
      const r = formState.reasoning;
      if (typeof r !== 'string' || r.trim().length === 0) {
        return 'Reasoning is required and cannot be whitespace-only.';
      }
      return null;
    },
  },
  update_source_metadata: {
    fields: ['title', 'source_type', 'author'] as const,
    render: ({ formState, onChange }) => (
      <Stack spacing={2}>
        <StringField
          label="Title"
          value={formState.title}
          onChange={(v) => onChange('title', v)}
        />
        <EnumField
          label="Source type"
          value={formState.source_type}
          options={SOURCE_TYPE_OPTIONS}
          onChange={(v) => onChange('source_type', v)}
        />
        <MultilineField
          label="Author"
          value={formState.author}
          onChange={(v) => onChange('author', v)}
        />
      </Stack>
    ),
  },
  update_artifact_metadata: {
    fields: ['display_name', 'kind', 'description'] as const,
    render: ({ formState, onChange }) => (
      <Stack spacing={2}>
        <StringField
          label="Display name"
          value={formState.display_name}
          onChange={(v) => onChange('display_name', v)}
        />
        <EnumField
          label="Kind"
          value={formState.kind}
          options={ARTIFACT_KIND_OPTIONS}
          onChange={(v) => onChange('kind', v)}
        />
        <MultilineField
          label="Description"
          value={formState.description}
          onChange={(v) => onChange('description', v)}
        />
      </Stack>
    ),
  },
  update_place_metadata: {
    // Server's `update_place_metadata` EDITABLE_FIELDS is
    // `[display_name, names, hierarchy, coordinates, tags, visibility]`. The
    // v0.5 dialog exposes the three with simple controls: `display_name`,
    // `tags`, `visibility`. `names`, `hierarchy`, `coordinates` need richer
    // controls (repeated-field editor, coordinates picker) and are deferred
    // to v1.0. AC9 originally listed `place_kind` and `name_history` — those
    // field names don't exist in the underlying op; this is the correction.
    fields: ['display_name', 'tags', 'visibility'] as const,
    render: ({ formState, onChange }) => (
      <Stack spacing={2}>
        <StringField
          label="Display name"
          value={formState.display_name}
          onChange={(v) => onChange('display_name', v)}
        />
        <TagsField
          label="Tags"
          value={formState.tags}
          onChange={(v) => onChange('tags', v)}
        />
        <EnumField
          label="Visibility"
          value={formState.visibility}
          options={PLACE_VISIBILITY_OPTIONS}
          onChange={(v) => onChange('visibility', v)}
        />
      </Stack>
    ),
  },
};

/**
 * True when the op type permits edit-then-approve in v0.5.
 */
export function isEditableOperation(operation: string): boolean {
  return Object.prototype.hasOwnProperty.call(EDITABLE_OPERATIONS, operation);
}

/**
 * `update_*_metadata` ops store their staged payload as
 * `{<id>, frontmatter: {<editable fields>}, proposed_by, proposed_at}`.
 * The dialog form's editable fields live INSIDE `frontmatter`, so for
 * these ops we read from the nested envelope. Other ops store args fields
 * at the top level.
 */
const ENVELOPE_OPERATIONS: ReadonlySet<string> = new Set([
  'update_source_metadata',
  'update_artifact_metadata',
  'update_place_metadata',
]);

/**
 * Pre-populate the form's mutable state from the original staged payload.
 * Only the editable fields are picked; non-editable fields stay invisible.
 */
export function initialFormStateFromPayload(
  operation: string,
  payload: unknown,
): Record<string, unknown> {
  const def = EDITABLE_OPERATIONS[operation];
  if (!def) return {};
  const root =
    payload !== null && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : {};
  const src = ENVELOPE_OPERATIONS.has(operation)
    ? (() => {
        const fm = (root as Record<string, unknown>).frontmatter;
        return fm !== null && typeof fm === 'object' && !Array.isArray(fm)
          ? (fm as Record<string, unknown>)
          : {};
      })()
    : root;
  const out: Record<string, unknown> = {};
  for (const f of def.fields) {
    if (f in src) out[f] = src[f];
  }
  return out;
}
