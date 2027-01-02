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
import { EntityLink, EntityTagList, ProblemDetailsDisplay, IdCopy, Icon } from '../../ui';
import { newRequestId } from '../../api';
import { getAttachmentUrl, type ArtifactMetadataPatch } from '../../api/entities';
import { AttachmentSlot, sortByRolePriority } from '../attachments';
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
import { Can } from '../../auth/Can';
import { useUrlParams } from '../../ui/useUrlState';

/**
 * Artifact detail view.
 *
 * Read mode: title (display_name), id chip, description, current custodian
 * link, custody-chain placeholder, acquisition-records
 * placeholder, attached-photos placeholder, condition notes.
 *
 * Edit mode: toggles `<ArtifactMetadataEditor>`. Save stages
 * `update_artifact_metadata`; the PendingReviewChip surfaces it for human
 * approval.
 */

export interface ArtifactViewProps {
  readonly id: string;
}

function ArtifactViewBody({ frontmatter }: { frontmatter: ArtifactFrontmatter }) {
  const [isEditing, setIsEditing] = useState(false);
  const [pendingRequestId, setPendingRequestId] = useState<string | null>(null);
  const [isLocalSaving, setIsLocalSaving] = useState(false);
  const updateMetadata = useUpdateArtifactMetadata();
  const marked = useChangeMarker(frontmatter.id) !== null;
  // Consume `?attachment_id=AT-...&page=N` deep-link params
  // (mirrors SourceView). Forwarded to the matching <AttachmentSlot> below
  // so its PDFViewer opens at the deep-linked page.
  const { params: searchParams } = useUrlParams();
  const deepLinkAttachmentId = searchParams.get('attachment_id');
  const deepLinkPageRaw = searchParams.get('page');
  const deepLinkPage =
    deepLinkPageRaw !== null && /^[1-9][0-9]*$/.test(deepLinkPageRaw)
      ? parseInt(deepLinkPageRaw, 10)
      : null;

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
        <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: marked ? 'wrap' : 'nowrap', gap: 0.5, flexGrow: 1, minWidth: 0 }}>
          <Typography variant="h4" component="h1">
            {frontmatter.display_name}
          </Typography>
          <IdCopy id={frontmatter.id} size="medium" />
          <ChangeMark id={frontmatter.id} focusable testId="record-change-mark" />
        </Box>
        {pendingRequestId && (
          <PendingReviewChip
            requestId={pendingRequestId}
            scope={{ entityType: 'artifact', entityId: frontmatter.id }}
            proposedReasoning="Artifact metadata edit"
            onResolved={() => setPendingRequestId(null)}
          />
        )}
        <Can cap="write">
          <Button
            size="small"
            startIcon={<Icon name="edit" style={{ fontSize: 20 }} />}
            onClick={() => setIsEditing(true)}
            aria-label="edit artifact metadata"
          >
            Edit metadata
          </Button>
        </Can>
      </Stack>
      <Box sx={{ mb: 2 }} />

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
          <EntityLink id={frontmatter.current_custodian_id} displayName={null} showId />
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

      {/* Render attachments via the <AttachmentSlot> dispatcher
         for all kinds (img/doc/audio/video/text/gedcom/bin).
         Legacy `attachment_id` field (from before the attachment migration) gets a
         single-image fallback so unmigrated artifacts still render. */}
      <Box sx={{ mb: 3 }}>
        <Typography variant="h6" component="h2" gutterBottom>
          Attachments
        </Typography>
        {(() => {
          const attachments = sortByRolePriority(frontmatter.attachments ?? []);
          if (attachments.length > 0) {
            return attachments.map((ref) => (
              <AttachmentSlot
                key={ref.attachment_id}
                attachment_id={ref.attachment_id}
                {...(deepLinkAttachmentId === ref.attachment_id && deepLinkPage !== null
                  ? { initialPage: deepLinkPage }
                  : {})}
              />
            ));
          }
          if (frontmatter.attachment_id) {
            // Legacy fallback for artifacts from before the attachment migration.
            // out-of-band YAML edits could plant `../etc/passwd` or
            // similar; the server's path-route does its own defenses but
            // we shouldn't even render a broken-image icon for tampered
            // values. Reject anything with path separators, parent-dir
            // segments, or NUL.
            const legacy = frontmatter.attachment_id;
            const isValidBasename =
              typeof legacy === 'string' &&
              legacy.length > 0 &&
              !legacy.includes('/') &&
              !legacy.includes('\\') &&
              !legacy.includes('..') &&
              !legacy.includes('\0');
            if (isValidBasename) {
              return (
                <Box
                  component="img"
                  data-testid="artifact-attachments-legacy-img"
                  src={getAttachmentUrl(`attachments/img/${legacy}`)}
                  alt={frontmatter.display_name ?? 'Artifact'}
                  sx={{ maxWidth: '100%', borderRadius: 'var(--radius-md, 14px)' }}
                />
              );
            }
            return (
              <Typography
                variant="body2"
                color="error"
                sx={{ fontStyle: 'italic' }}
                data-testid="artifact-attachments-legacy-invalid"
              >
                Attachment reference looks malformed — please re-attach via Edit.
              </Typography>
            );
          }
          return (
            <Typography
              variant="body2"
              color="text.secondary"
              sx={{ fontStyle: 'italic' }}
              data-testid="artifact-attachments-empty"
            >
              No attachments.
            </Typography>
          );
        })()}
      </Box>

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
          {/* Use shared <EntityTagList> so
              category: tags render as clickable chips. */}
          <EntityTagList tags={frontmatter.tags ?? []} />
        </Box>
      )}
    </Box>
  );
}

export function ArtifactView({ id }: ArtifactViewProps) {
  // Parallel queries via useArtifactDetail — entity + backlinks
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
    const problem = <ProblemDetailsDisplay error={entityQuery.error} />;
    return isNotFoundError(entityQuery.error) ? <MissingRecord id={id} fallback={problem} /> : problem;
  }
  const data = entityQuery.data?.data;
  if (!data) return null;

  // Render the Backlinks panel below the artifact body. The
  // Divider spacer is suppressed when the panel will render its empty-state
  // copy (mirrors SourceView.tsx:65-70's `showBacklinksDivider` pattern).
  const showBacklinksDivider =
    backlinksQuery.isLoading ||
    backlinksQuery.isError ||
    (backlinksQuery.data?.data.backlinks?.length ?? 0) > 0;

  return (
    <Box>
      <ArtifactViewBody frontmatter={data.frontmatter} />
      {/* Render body markdown w/ inline Smart Group embeds.
          Type-guard at the boundary against non-string server responses. */}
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
