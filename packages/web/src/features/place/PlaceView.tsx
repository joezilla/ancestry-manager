import { MissingRecord, isNotFoundError } from '../../branch/MissingRecord';
import { useState } from 'react';
import { ChangeMark, useChangeMarker } from '../../ui/ChangeMark';
import {
  Box,
  Button,
  Chip,
  Divider,
  Skeleton,
  Stack,
  Typography,
} from '@mui/material';
import { EntityLink, EntityTagList, Icon, ProblemDetailsDisplay, formatPreciseDate, IdCopy } from '../../ui';
import { newRequestId } from '../../api';
import { type PlaceMetadataPatch } from '../../api/entities';
import type {
  PlaceFrontmatter,
  PlaceHierarchyEntry,
  PlaceNameEntry,
} from '../person/types';
import { PendingReviewChip } from '../person/PendingReviewChip';
import { BacklinksPanel } from '../backlinks';
import { EntityBodyContent } from '../entity-body';
import { usePlaceDetail } from './use-place-detail';
import { useUpdatePlaceMetadata } from './use-update-place-metadata';
import { PlaceNameHistoryEditor } from './PlaceNameHistoryEditor';
import { useCan } from '../../auth/use-can';

/**
 * Place detail page.
 *
 * Read mode: renders display_name, name-history timeline (each entry: name,
 * language, date range, evidence_refs), hierarchy of parent places, and
 * coordinates if present.
 *
 * Edit mode: toggles a `<PlaceNameHistoryEditor>` that lets the user edit
 * display_name + names[] + hierarchy[]. Save stages `update_place_metadata`;
 * a PendingReviewChip surfaces the staged write for human approval.
 */

export interface PlaceViewProps {
  readonly id: string;
}

function formatTemporalBound(entry: { from?: unknown; to?: unknown }): string {
  const from = entry.from ? formatPreciseDate(entry.from as Parameters<typeof formatPreciseDate>[0]) : '';
  const to = entry.to ? formatPreciseDate(entry.to as Parameters<typeof formatPreciseDate>[0]) : '';
  if (from && to) return `${from} → ${to}`;
  if (from) return `from ${from}`;
  if (to) return `until ${to}`;
  return 'always';
}

function NameHistoryTimeline({ names }: { names: PlaceNameEntry[] }) {
  if (names.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic' }}>
        No name history recorded yet.
      </Typography>
    );
  }
  return (
    <Stack spacing={1} aria-label="name history">
      {names.map((entry, idx) => (
        <Box
          key={idx}
          data-name-entry={idx}
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 2,
            p: 1.5,
            border: '1px solid var(--border-1)',
            borderRadius: 'var(--radius-md, 12px)',
            background: 'var(--surface)',
            boxShadow: 'var(--elev-1)',
          }}
        >
          <Box sx={{ flexGrow: 1, minWidth: 0 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'baseline', flexWrap: 'wrap' }}>
              <Typography variant="body1" sx={{ fontWeight: 600 }}>
                {entry.name}
              </Typography>
              {entry.language && (
                <Chip
                  label={entry.language}
                  size="small"
                  variant="outlined"
                  aria-label={`language: ${entry.language}`}
                />
              )}
            </Stack>
            <Typography
              variant="caption"
              color="text.secondary"
              component="div"
              sx={{ mt: 0.5, fontFamily: 'var(--font-mono)' }}
            >
              {formatTemporalBound(entry)}
            </Typography>
          </Box>
          {entry.evidence_refs && entry.evidence_refs.length > 0 && (
            <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap' }}>
              {entry.evidence_refs.map((ref) => (
                <Chip key={ref} label={ref.slice(0, 14) + '…'} size="small" variant="outlined" />
              ))}
            </Stack>
          )}
        </Box>
      ))}
    </Stack>
  );
}

function HierarchyList({ hierarchy }: { hierarchy: PlaceHierarchyEntry[] }) {
  if (hierarchy.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic' }}>
        No parent places recorded.
      </Typography>
    );
  }
  return (
    <Stack spacing={1} aria-label="place hierarchy">
      {hierarchy.map((entry, idx) => (
        <Box
          key={idx}
          data-hierarchy-entry={idx}
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 2,
            p: 1.5,
            border: '1px solid var(--border-1)',
            borderRadius: 'var(--radius-md, 12px)',
            background: 'var(--surface)',
            boxShadow: 'var(--elev-1)',
          }}
        >
          <Box sx={{ flexGrow: 1, minWidth: 0 }}>
            <EntityLink id={entry.parent_id} displayName={null} />
            <Typography
              variant="caption"
              color="text.secondary"
              component="div"
              sx={{ mt: 0.5, fontFamily: 'var(--font-mono)' }}
            >
              {formatTemporalBound(entry)}
            </Typography>
          </Box>
        </Box>
      ))}
    </Stack>
  );
}

function PlaceViewBody({ frontmatter }: { frontmatter: PlaceFrontmatter }) {
  const [isEditing, setIsEditing] = useState(false);
  const [pendingRequestId, setPendingRequestId] = useState<string | null>(null);
  const [isLocalSaving, setIsLocalSaving] = useState(false);
  const updateMetadata = useUpdatePlaceMetadata();
  const canWrite = useCan('write');
  const marked = useChangeMarker(frontmatter.id) !== null;

  async function handleSave(patch: PlaceMetadataPatch): Promise<void> {
    if (isLocalSaving) return;
    setIsLocalSaving(true);
    try {
      const reqId = newRequestId();
      const result = await updateMetadata.mutateAsync({
        args: { place_id: frontmatter.id, frontmatter: patch },
        requestId: reqId,
      });
      setPendingRequestId(result.data.request_id);
      setIsEditing(false);
    } finally {
      setIsLocalSaving(false);
    }
  }

  if (isEditing && canWrite) {
    return (
      <Box>
        <Typography variant="h4" component="h1" sx={{ fontFamily: 'var(--font-display)', mb: 2 }}>
          Edit {frontmatter.display_name}
        </Typography>
        <PlaceNameHistoryEditor
          initialDisplayName={frontmatter.display_name}
          initialNames={frontmatter.names ?? []}
          initialHierarchy={frontmatter.hierarchy ?? []}
          onCancel={() => setIsEditing(false)}
          onSave={handleSave}
          isSaving={updateMetadata.isPending || isLocalSaving}
        />
        {updateMetadata.isError && (
          <Box sx={{ mt: 1 }}>
            <ProblemDetailsDisplay error={updateMetadata.error} />
          </Box>
        )}
      </Box>
    );
  }

  return (
    <Box>
      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', mb: 2, flexWrap: 'wrap' }}>
        {/* Title, IdCopy and marker together, so on a phone a long name wraps inside and the actions go under. */}
        <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: marked ? 'wrap' : 'nowrap', gap: 0.5, flexGrow: 1, minWidth: 0 }}>
          <Typography variant="h4" component="h1" sx={{ fontFamily: 'var(--font-display)', overflowWrap: 'anywhere', minWidth: 0 }}>
            {frontmatter.display_name}
          </Typography>
          <IdCopy id={frontmatter.id} size="medium" />
          <ChangeMark id={frontmatter.id} focusable testId="record-change-mark" />
        </Box>
        {pendingRequestId && (
          <PendingReviewChip
            requestId={pendingRequestId}
            scope={{ entityType: 'place', entityId: frontmatter.id }}
            proposedReasoning="Place metadata edit"
            onResolved={() => setPendingRequestId(null)}
          />
        )}
        {canWrite && (
          <Button
            size="small"
            startIcon={<Icon name="edit" style={{ fontSize: '1rem' }} />}
            onClick={() => setIsEditing(true)}
            aria-label="edit place metadata"
          >
            Edit
          </Button>
        )}
      </Stack>


      <Box sx={{ mb: 3 }}>
        <Typography variant="h6" component="h2" gutterBottom>
          Name history
        </Typography>
        <NameHistoryTimeline names={frontmatter.names ?? []} />
      </Box>

      <Box sx={{ mb: 3 }}>
        <Typography variant="h6" component="h2" gutterBottom>
          Hierarchy
        </Typography>
        <HierarchyList hierarchy={frontmatter.hierarchy ?? []} />
      </Box>

      {frontmatter.coordinates && (
        <Box sx={{ mb: 3 }}>
          <Typography variant="h6" component="h2" gutterBottom>
            Coordinates
          </Typography>
          <Typography variant="body2" sx={{ fontFamily: 'var(--font-mono)' }}>
            {frontmatter.coordinates.latitude.toFixed(4)},{' '}
            {frontmatter.coordinates.longitude.toFixed(4)}
            {frontmatter.coordinates.precision_meters !== undefined &&
              ` · ±${frontmatter.coordinates.precision_meters}m`}
          </Typography>
        </Box>
      )}

      {(frontmatter.tags?.length ?? 0) > 0 && (
        <Box sx={{ mb: 3 }}>
          <Typography variant="overline" color="text.secondary" component="div" sx={{ mb: 1 }}>
            Tags
          </Typography>
          {/* Use shared <EntityTagList> so
              category: tags render as clickable chips. */}
          <EntityTagList tags={frontmatter.tags ?? []} />
        </Box>
      )}
    </Box>
  );
}

export function PlaceView({ id }: PlaceViewProps) {
  // Parallel queries via usePlaceDetail — entity + backlinks fire
  // concurrently and surface independent loading/error states. The detail
  // query key matches the legacy `PLACE_QUERY_KEYS.detail(id)`, so all
  // existing invalidatePlaceQueries() callers keep working.
  const { entityQuery, backlinksQuery } = usePlaceDetail(id);

  if (entityQuery.isLoading) {
    return (
      <Box>
        <Skeleton variant="text" width="40%" height={56} />
        <Skeleton variant="text" width="20%" />
        <Skeleton variant="rectangular" height={120} sx={{ mt: 2 }} />
      </Box>
    );
  }
  if (entityQuery.isError) {
    const problem = <ProblemDetailsDisplay error={entityQuery.error} />;
    return isNotFoundError(entityQuery.error) ? <MissingRecord id={id} fallback={problem} /> : problem;
  }
  const data = entityQuery.data?.data;
  if (!data) return null;

  // Backlinks panel below the place body; Divider hidden when
  // the panel will render its empty state (mirrors SourceView pattern).
  const showBacklinksDivider =
    backlinksQuery.isLoading ||
    backlinksQuery.isError ||
    (backlinksQuery.data?.data.backlinks?.length ?? 0) > 0;

  return (
    <Box>
      <PlaceViewBody frontmatter={data.frontmatter} />
      {/* Render body markdown w/ inline Smart Group embeds.
          Type-guard at the boundary against non-string server responses. */}
      <EntityBodyContent body={typeof data.body === 'string' ? data.body : ''} />
      {showBacklinksDivider && <Divider sx={{ my: 3 }} />}
      <BacklinksPanel
        backlinks={backlinksQuery.data?.data.backlinks}
        isLoading={backlinksQuery.isLoading}
        error={backlinksQuery.error}
        targetType="place"
        targetId={id}
        targetDisplayName={data.frontmatter.display_name ?? null}
      />
    </Box>
  );
}
