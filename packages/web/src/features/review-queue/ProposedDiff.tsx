import { Alert, Box, Chip, Skeleton, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { createContext, useContext } from 'react';
import { EntityLink, IdCopy, operationLabel } from '../../ui';
import { apiGet } from '../../api';
import { isEntityId as isCanonicalEntityId } from './is-person-id';

/**
 * Story 7.4 — field-level diff for a staged write's proposed payload.
 *
 * v0.5 scope (per AC4 + Open Question 3): structured field-level diff,
 * NOT a markdown line-level diff. Three render branches:
 *
 *   1. `update_*` ops with a non-null `targetEntity` → two-column diff
 *      (left = current entity field, right = proposed field).
 *   2. `create_*` ops (no current entity) → right-only key/value list with
 *      "(new entity)" placeholder on the left.
 *   3. Other ops without a clear entity target → labeled list under a
 *      "Proposed change" heading.
 *
 * The body field (free-text reasoning the AI peer attached) renders below
 * the diff as plain pre-formatted text. UX 12.3 decision 3 explicitly
 * defers a markdown engine for v0.5.
 */
export interface ProposedDiffProps {
  readonly operation: string;
  readonly payload: unknown;
  readonly targetEntity: string | null;
  /** Story 32.4: names of the records the payload mentions, by ID (from get_staged_write). */
  readonly names?: Record<string, string>;
  readonly body: string;
}

interface EntityFrontmatter {
  frontmatter: Record<string, unknown>;
  body?: string;
}

// Entity-ID detection delegates to the shared `is-person-id.ts` util — the
// canonical web-side mirror of `packages/core/src/ids/index.ts:ID_PREFIXES`.
// Local `isEntityId` alias kept for readability; old `ENTITY_ID_PATTERN`
// duplicate removed.

// `update_*_metadata` payloads are envelope-shaped: `{<id>, frontmatter: {…}}`.
// The user-meaningful diff lives inside `frontmatter`, not at the top level.
// Without this unwrap, the diff renders a `source_id` row (always unchanged)
// and a `frontmatter` row whose value is a JSON object blob.
const ENVELOPE_OPERATIONS: ReadonlySet<string> = new Set([
  'update_source_metadata',
  'update_artifact_metadata',
  'update_place_metadata',
]);

/**
 * Project an update_* payload to the {field → proposed value} map the diff
 * should iterate. Envelope ops: project `payload.frontmatter`. Flat ops
 * (`update_conclusion`): drop system-id fields so the diff focuses on the
 * actual editable surface (e.g. `reasoning`).
 */
function projectUpdatePayloadForDiff(
  operation: string,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  if (ENVELOPE_OPERATIONS.has(operation)) {
    const fm = payload.frontmatter;
    return fm !== null && typeof fm === 'object' && !Array.isArray(fm)
      ? (fm as Record<string, unknown>)
      : {};
  }
  return payload;
}

const isEntityId = isCanonicalEntityId;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fetchEntityFrontmatter(id: string): Promise<EntityFrontmatter> {
  return apiGet<EntityFrontmatter>(`/api/get_entity?id=${encodeURIComponent(id)}`).then(
    (r) => r.data,
  );
}

/**
 * Render a single value — entity IDs become EntityLinks, arrays of entity IDs
 * render as a list of links; everything else falls back to JSON-stringified
 * monospace text. Sub-objects collapse to one-line JSON for v0.5 compactness.
 */
function ValueCell({ value }: { value: unknown }) {
  const names = useContext(DiffNames);
  if (value === undefined || value === null) {
    return (
      <Typography component="span" variant="body2" color="text.secondary">
        —
      </Typography>
    );
  }
  if (isEntityId(value)) {
    return <EntityLink id={value} displayName={names[value]} />;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return (
        <Typography component="span" variant="body2" color="text.secondary">
          (empty)
        </Typography>
      );
    }
    if (value.every(isEntityId)) {
      return (
        <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap' }}>
          {value.map((id) => (
            <EntityLink key={id} id={id} displayName={names[id]} />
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
  if (typeof value === 'object') {
    // Nested objects can be wide; wrap on word boundaries so the diff
    // layout doesn't blow out horizontally. A "show details" affordance
    // is v0.5+ scope.
    return (
      <Typography
        component="span"
        variant="caption"
        sx={{ fontFamily: 'monospace', wordBreak: 'break-all' }}
      >
        {JSON.stringify(value)}
      </Typography>
    );
  }
  return (
    <Typography component="span" variant="body2">
      {String(value)}
    </Typography>
  );
}

type DiffStatus = 'changed' | 'added' | 'unchanged';

/**
 * Order-insensitive deep equality. JSON.stringify is unsafe here because
 * key order matters in its output but not semantically — `{a:1,b:2}` and
 * `{b:2,a:1}` would otherwise flag as "changed". This walks the structure
 * directly.
 */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return a === b;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === 'object') {
    if (typeof b !== 'object' || Array.isArray(b)) return false;
    const ao = a as Record<string, unknown>;
    const bo = b as Record<string, unknown>;
    const aKeys = Object.keys(ao);
    const bKeys = Object.keys(bo);
    if (aKeys.length !== bKeys.length) return false;
    for (const k of aKeys) {
      if (!Object.prototype.hasOwnProperty.call(bo, k)) return false;
      if (!deepEqual(ao[k], bo[k])) return false;
    }
    return true;
  }
  return false;
}

function diffStatus(current: unknown, proposed: unknown): DiffStatus {
  if (current === undefined) return 'added';
  return deepEqual(current, proposed) ? 'unchanged' : 'changed';
}

const STATUS_COLOR: Record<DiffStatus, 'success' | 'warning' | 'default'> = {
  added: 'success',
  changed: 'warning',
  unchanged: 'default',
};

function FieldDiffRow({
  fieldName,
  current,
  proposed,
}: {
  fieldName: string;
  current: unknown;
  proposed: unknown;
}) {
  const status = diffStatus(current, proposed);
  return (
    <Stack
      direction={{ xs: 'column', md: 'row' }}
      spacing={2}
      sx={{
        py: 1,
        borderBottom: 1,
        borderColor: 'divider',
        opacity: status === 'unchanged' ? 0.6 : 1,
      }}
    >
      <Box sx={{ minWidth: 160, flex: '0 0 160px' }}>
        <Typography
          variant="caption"
          component="div"
          sx={{ fontWeight: 600, fontFamily: 'monospace' }}
        >
          {fieldName}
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
          Current
        </Typography>
        <ValueCell value={current} />
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="caption" color="text.secondary" component="div">
          Proposed
        </Typography>
        <ValueCell value={proposed} />
      </Box>
    </Stack>
  );
}

function CreateOpField({ fieldName, value }: { fieldName: string; value: unknown }) {
  return (
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ py: 1, borderBottom: 1, borderColor: 'divider' }}>
      <Box sx={{ minWidth: 160, flex: '0 0 160px' }}>
        <Typography
          variant="caption"
          component="div"
          sx={{ fontWeight: 600, fontFamily: 'monospace' }}
        >
          {fieldName}
        </Typography>
      </Box>
      <Box sx={{ flex: 1 }}>
        <Typography variant="caption" color="text.secondary" component="div">
          (new entity)
        </Typography>
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography variant="caption" color="text.secondary" component="div">
          Proposed
        </Typography>
        <ValueCell value={value} />
      </Box>
    </Stack>
  );
}

function MarkdownBody({ body }: { body: string }) {
  if (body.length === 0) return null;
  return (
    <Box sx={{ mt: 3 }}>
      <Typography variant="subtitle2" gutterBottom>
        Reasoning note
      </Typography>
      <Typography
        component="pre"
        sx={{
          whiteSpace: 'pre-wrap',
          fontFamily: 'inherit',
          fontSize: '0.95rem',
          backgroundColor: 'action.hover',
          p: 2,
          borderRadius: 1,
        }}
      >
        {body}
      </Typography>
    </Box>
  );
}

function DeleteConclusionView({
  payload,
  targetEntity,
  frontmatter,
  loading,
  body,
}: {
  payload: Record<string, unknown>;
  targetEntity: string;
  frontmatter: Record<string, unknown> | undefined;
  loading: boolean;
  body: string;
}) {
  const names = useContext(DiffNames);
  const conclusionId = String(payload.conclusion_id ?? '');
  const list = Array.isArray(frontmatter?.conclusions)
    ? (frontmatter.conclusions as Array<Record<string, unknown>>)
    : [];
  const fact = list.find((c) => c.id === conclusionId);
  const reason = typeof payload.reason === 'string' ? payload.reason : null;
  return (
    <Box>
      <Typography variant="subtitle2" gutterBottom>
        Removes a fact from <EntityLink id={targetEntity} displayName={names[targetEntity]} />
      </Typography>
      {loading ? (
        <Skeleton variant="rectangular" height={48} />
      ) : fact ? (
        <Stack
          direction="row"
          spacing={1.5}
          sx={{ alignItems: 'baseline', textDecoration: 'line-through', color: 'text.secondary' }}
          data-testid="deleted-fact"
        >
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {String(fact.fact ?? 'fact')}
          </Typography>
          <ValueCell value={fact.value} />
          {fact.preferred === true && <Chip size="small" label="preferred" />}
        </Stack>
      ) : (
        <Alert severity="info">
          That fact is no longer on this person; approving will fail. <IdCopy id={conclusionId} />
        </Alert>
      )}
      {reason && (
        <Typography variant="body2" sx={{ mt: 1 }}>
          Reason: {reason}
        </Typography>
      )}
      <MarkdownBody body={body} />
    </Box>
  );
}

/** Names for record IDs inside the diff (Rootline 2.0: names first, docs/ui/ui-rules.md §3). */
const DiffNames = createContext<Record<string, string>>({});

export function ProposedDiff(props: ProposedDiffProps) {
  return (
    <DiffNames.Provider value={props.names ?? {}}>
      <ProposedDiffBody {...props} />
    </DiffNames.Provider>
  );
}

function ProposedDiffBody({ operation, payload, targetEntity, body }: ProposedDiffProps) {
  const names = useContext(DiffNames);
  const isUpdateOp = operation.startsWith('update_');
  const isCreateOp = operation.startsWith('create_');
  const isDeleteConclusion = operation === 'delete_conclusion';
  const shouldFetch = (isUpdateOp || isDeleteConclusion) && targetEntity !== null;

  const entityQuery = useQuery({
    queryKey: ['entity', targetEntity],
    queryFn: () => fetchEntityFrontmatter(targetEntity!),
    enabled: shouldFetch,
  });

  if (!isPlainObject(payload)) {
    // Defensive: payloads should always be objects (per the schema). If we
    // ever land an array/scalar, fall back to a labeled list via JSON.
    return (
      <Box>
        <Typography variant="subtitle2" gutterBottom>
          Proposed change
        </Typography>
        <Typography component="pre" sx={{ fontFamily: 'monospace', fontSize: 13 }}>
          {JSON.stringify(payload, null, 2)}
        </Typography>
        <MarkdownBody body={body} />
      </Box>
    );
  }

  // Story 21.7 — delete_conclusion: show the fact being removed.
  if (isDeleteConclusion && targetEntity !== null) {
    return (
      <DeleteConclusionView
        payload={payload}
        targetEntity={targetEntity}
        frontmatter={entityQuery.data?.frontmatter}
        loading={entityQuery.isLoading}
        body={body}
      />
    );
  }

  // Branch 1: update_* with target_entity → two-column diff.
  if (isUpdateOp && targetEntity !== null) {
    if (entityQuery.isLoading) {
      return (
        <Box>
          <Skeleton variant="rectangular" height={120} />
          <MarkdownBody body={body} />
        </Box>
      );
    }
    const projected = projectUpdatePayloadForDiff(operation, payload);
    if (entityQuery.isError) {
      return (
        <Box>
          <Alert severity="warning">
            Could not load the current entity for comparison. Showing proposed values only.
          </Alert>
          <Box sx={{ mt: 2 }}>
            {Object.entries(projected).map(([k, v]) => (
              <CreateOpField key={k} fieldName={k} value={v} />
            ))}
          </Box>
          <MarkdownBody body={body} />
        </Box>
      );
    }
    const currentFrontmatter = entityQuery.data?.frontmatter ?? {};
    return (
      <Box>
        <Typography variant="subtitle2" gutterBottom>
          Proposed update to <EntityLink id={targetEntity} displayName={names[targetEntity]} />
        </Typography>
        {Object.entries(projected).map(([k, v]) => (
          <FieldDiffRow key={k} fieldName={k} current={currentFrontmatter[k]} proposed={v} />
        ))}
        <MarkdownBody body={body} />
      </Box>
    );
  }

  // Branch 2: create_* (no target entity) → right-only key/value list.
  if (isCreateOp) {
    return (
      <Box>
        <Typography variant="subtitle2" gutterBottom>
          Proposed new {operation.replace(/^create_/, '')}
        </Typography>
        {Object.entries(payload).map(([k, v]) => (
          <CreateOpField key={k} fieldName={k} value={v} />
        ))}
        <MarkdownBody body={body} />
      </Box>
    );
  }

  // Branch 3: other ops (mark_disambiguation_relation, attach_to_entity, ...)
  // → labeled list under "Proposed change".
  return (
    <Box>
      <Typography variant="subtitle2" gutterBottom>
        Proposed change: {operationLabel(operation)}
      </Typography>
      {Object.entries(payload).map(([k, v]) => (
        <CreateOpField key={k} fieldName={k} value={v} />
      ))}
      <MarkdownBody body={body} />
    </Box>
  );
}
