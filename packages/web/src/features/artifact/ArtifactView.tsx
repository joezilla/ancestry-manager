import { useState } from 'react';
import {
  Box,
  Button,
  Chip,
  Divider,
  Skeleton,
  Stack,
  Typography,
} from '@mui/material';
import EditIcon from '@mui/icons-material/Edit';
import { EntityLink, EntityTagList, ProblemDetailsDisplay } from '../../ui';
import { newRequestId } from '../../api';
import { type ArtifactMetadataPatch } from '../../api/entities';
import type {
  AcquisitionRecord,
  ArtifactFrontmatter,
  CustodyChainEntry,
} from '../person/types';
import { PendingReviewChip } from '../person/PendingReviewChip';
import { BacklinksPanel } from '../backlinks';
import { EntityBodyContent } from '../entity-body';
import { useArtifactDetail } from './use-artifact-detail';
import { useUpdateArtifactMetadata } from './use-update-artifact-metadata';
import { ArtifactMetadataEditor } from './ArtifactMetadataEditor';
import { CustodyChainTimeline } from './CustodyChainTimeline';
import { AcquisitionRecordsList } from './AcquisitionRecordsList';

/**
 * Story 4.1 — Artifact detail view.
 *
 * Read mode: title (display_name), id chip, description, current custodian
 * link, custody-chain placeholder (Story 4.2), acquisition-records
 * placeholder (Story 4.3), attached-photos placeholder, condition notes.
 *
 * Edit mode: toggles `<ArtifactMetadataEditor>`. Save stages
 * `update_artifact_metadata`; the PendingReviewChip surfaces it for human
 * approval.
 */

export interface ArtifactViewProps {
  readonly id: string;
}

function PlaceholderSection({
  title,
  emptyMessage,
}: {
  readonly title: string;
  readonly emptyMessage: string;
}) {
  return (
    <Box sx={{ mb: 3 }}>
      <Typography variant="h6" component="h2" gutterBottom>
        {title}
      </Typography>
      <Box
        sx={{
          py: 3,
          px: 2,
          border: '1px dashed',
          borderColor: 'divider',
          borderRadius: 1,
          textAlign: 'center',
        }}
      >
        <Typography variant="body2" color="text.secondary">
          {emptyMessage}
        </Typography>
      </Box>
    </Box>
  );
}

function ArtifactViewBody({ frontmatter }: { frontmatter: ArtifactFrontmatter }) {
  const [isEditing, setIsEditing] = useState(false);
  const [pendingRequestId, setPendingRequestId] = useState<string | null>(null);
  const [isLocalSaving, setIsLocalSaving] = useState(false);
  const updateMetadata = useUpdateArtifactMetadata();

  // The previous implementation early-returned on `isLocalSaving` for every
  // save handler — which silently dropped the user's second click while a
  // save was in flight. The fix here:
  //
  //   1. Always run the mutation (no silent drop).
  //   2. Wrap mutateAsync in try/catch/finally so a rejection (network,
  //      validation, git error) doesn't escape the event handler as an
  //      unhandled promise; the mutation's `isError`/`error` state surfaces
  //      it through the existing <ProblemDetailsDisplay>.
  //   3. The child components (CustodyChainTimeline / AcquisitionRecordsList
  //      / ArtifactMetadataEditor) receive `disabled`/`isSaving` while a
  //      save is in flight, so their UI affordances are visibly inert —
  //      preventing the rapid second-click in the first place.
  async function dispatchPatch(patch: ArtifactMetadataPatch): Promise<void> {
    setIsLocalSaving(true);
    try {
      const reqId = newRequestId();
      const result = await updateMetadata.mutateAsync({
        args: { artifact_id: frontmatter.id, frontmatter: patch },
        requestId: reqId,
      });
      setPendingRequestId(result.data.request_id);
    } catch {
      // updateMetadata.isError exposes the ProblemDetails to the existing
      // error UI; swallowing here just prevents an unhandled rejection.
    } finally {
      setIsLocalSaving(false);
    }
  }

  async function handleSave(patch: ArtifactMetadataPatch): Promise<void> {
    await dispatchPatch(patch);
    if (!updateMetadata.isError) setIsEditing(false);
  }

  async function handleChainChange(nextChain: CustodyChainEntry[]): Promise<void> {
    await dispatchPatch({ custody_chain: nextChain });
  }

  async function handleRecordsChange(next: AcquisitionRecord[]): Promise<void> {
    await dispatchPatch({ acquisition_records: next });
  }

  if (isEditing) {
    return (
      <Box>
        <Typography variant="h4" component="h1" gutterBottom>
          Edit {frontmatter.display_name}
        </Typography>
        <ArtifactMetadataEditor
          artifact={frontmatter}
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
      <Stack
        direction="row"
        spacing={1}
        sx={{ alignItems: 'center', mb: 1, flexWrap: 'wrap' }}
      >
        <Typography variant="h4" component="h1" sx={{ flexGrow: 1 }}>
          {frontmatter.display_name}
        </Typography>
        {pendingRequestId && (
          <PendingReviewChip
            requestId={pendingRequestId}
            scope={{ entityType: 'artifact', entityId: frontmatter.id }}
            proposedReasoning="Artifact metadata edit"
            onResolved={() => setPendingRequestId(null)}
          />
        )}
        <Button
          size="small"
          startIcon={<EditIcon fontSize="small" />}
          onClick={() => setIsEditing(true)}
          aria-label="edit artifact metadata"
        >
          Edit metadata
        </Button>
      </Stack>
      <Typography
        component="code"
        variant="caption"
        sx={{ display: 'block', fontFamily: 'monospace', color: 'text.secondary', mb: 2 }}
      >
        {frontmatter.id}
      </Typography>

      {frontmatter.artifact_type && (
        <Chip label={frontmatter.artifact_type} size="small" sx={{ mb: 2 }} />
      )}

      <Divider sx={{ my: 3 }} />

      <Box sx={{ mb: 3 }}>
        <Typography variant="h6" component="h2" gutterBottom>
          Description
        </Typography>
        {frontmatter.description ? (
          <Typography variant="body1" sx={{ whiteSpace: 'pre-wrap' }}>
            {frontmatter.description}
          </Typography>
        ) : (
          <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic' }}>
            No description recorded yet.
          </Typography>
        )}
      </Box>

      <Box sx={{ mb: 3 }}>
        <Typography variant="h6" component="h2" gutterBottom>
          Current custodian
        </Typography>
        {frontmatter.current_custodian_id ? (
          <EntityLink id={frontmatter.current_custodian_id} />
        ) : (
          <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic' }}>
            No custodian recorded.
          </Typography>
        )}
      </Box>

      <Box sx={{ mb: 3 }}>
        <Typography variant="h6" component="h2" gutterBottom>
          Custody chain
        </Typography>
        <CustodyChainTimeline
          chain={frontmatter.custody_chain ?? []}
          onChainChange={handleChainChange}
          disabled={isLocalSaving || updateMetadata.isPending}
          acquisitionRecords={frontmatter.acquisition_records ?? []}
        />
      </Box>

      <Box sx={{ mb: 3 }}>
        <Typography variant="h6" component="h2" gutterBottom>
          Acquisition records
        </Typography>
        <AcquisitionRecordsList
          records={frontmatter.acquisition_records ?? []}
          custodyChain={frontmatter.custody_chain ?? []}
          onRecordsChange={handleRecordsChange}
          disabled={isLocalSaving || updateMetadata.isPending}
        />
      </Box>

      <PlaceholderSection
        title="Attached photos"
        emptyMessage="Photo gallery ships in a later polish story."
      />

      <Box sx={{ mb: 3 }}>
        <Typography variant="h6" component="h2" gutterBottom>
          Condition notes
        </Typography>
        {frontmatter.condition_notes ? (
          <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>
            {frontmatter.condition_notes}
          </Typography>
        ) : (
          <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic' }}>
            No condition notes recorded.
          </Typography>
        )}
      </Box>

      {(frontmatter.tags?.length ?? 0) > 0 && (
        <Box sx={{ mb: 3 }}>
          <Typography variant="overline" color="text.secondary" component="div" sx={{ mb: 1 }}>
            Tags
          </Typography>
          {/* Story 8.3 review patch — use shared <EntityTagList> so
              category: tags render as clickable chips. */}
          <EntityTagList tags={frontmatter.tags ?? []} />
        </Box>
      )}
    </Box>
  );
}

export function ArtifactView({ id }: ArtifactViewProps) {
  // Story 8.4: parallel queries via useArtifactDetail — entity + backlinks
  // fire concurrently and surface independent loading/error states. Replaces
  // the prior inline `useQuery(['artifact', id], ...)` (same cache key, no
  // invalidation contract change for existing callers).
  const { entityQuery, backlinksQuery } = useArtifactDetail(id);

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
    return <ProblemDetailsDisplay error={entityQuery.error} />;
  }
  const data = entityQuery.data?.data;
  if (!data) return null;

  // Story 8.4 — render the Backlinks panel below the artifact body. The
  // Divider spacer is suppressed when the panel will render its empty-state
  // copy (mirrors SourceView.tsx:65-70's `showBacklinksDivider` pattern).
  const showBacklinksDivider =
    backlinksQuery.isLoading ||
    backlinksQuery.isError ||
    (backlinksQuery.data?.data.backlinks?.length ?? 0) > 0;

  return (
    <Box>
      <ArtifactViewBody frontmatter={data.frontmatter} />
      {/* Story 8.5 — render body markdown w/ inline Smart Group embeds.
          Type-guard at the boundary against non-string server responses
          (review patch P6). */}
      <EntityBodyContent body={typeof data.body === 'string' ? data.body : ''} />
      {showBacklinksDivider && <Divider sx={{ my: 3 }} />}
      <BacklinksPanel
        backlinks={backlinksQuery.data?.data.backlinks}
        isLoading={backlinksQuery.isLoading}
        error={backlinksQuery.error}
        targetType="artifact"
        targetId={id}
        targetDisplayName={data.frontmatter.display_name ?? null}
      />
    </Box>
  );
}
