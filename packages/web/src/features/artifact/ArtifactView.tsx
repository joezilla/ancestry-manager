import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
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
import { EntityLink, ProblemDetailsDisplay } from '../../ui';
import { newRequestId } from '../../api';
import { getArtifactById, type ArtifactMetadataPatch } from '../../api/entities';
import type {
  AcquisitionRecord,
  ArtifactFrontmatter,
  ArtifactResponse,
  CustodyChainEntry,
} from '../person/types';
import { PendingReviewChip } from '../person/PendingReviewChip';
import { ARTIFACT_QUERY_KEYS } from './artifact-query-keys';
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

  async function handleSave(patch: ArtifactMetadataPatch): Promise<void> {
    if (isLocalSaving) return;
    setIsLocalSaving(true);
    try {
      const reqId = newRequestId();
      const result = await updateMetadata.mutateAsync({
        args: { artifact_id: frontmatter.id, frontmatter: patch },
        requestId: reqId,
      });
      setPendingRequestId(result.data.request_id);
      setIsEditing(false);
    } finally {
      setIsLocalSaving(false);
    }
  }

  async function handleChainChange(nextChain: CustodyChainEntry[]): Promise<void> {
    if (isLocalSaving) return;
    setIsLocalSaving(true);
    try {
      const reqId = newRequestId();
      const result = await updateMetadata.mutateAsync({
        args: {
          artifact_id: frontmatter.id,
          frontmatter: { custody_chain: nextChain },
        },
        requestId: reqId,
      });
      setPendingRequestId(result.data.request_id);
    } finally {
      setIsLocalSaving(false);
    }
  }

  async function handleRecordsChange(next: AcquisitionRecord[]): Promise<void> {
    if (isLocalSaving) return;
    setIsLocalSaving(true);
    try {
      const reqId = newRequestId();
      const result = await updateMetadata.mutateAsync({
        args: {
          artifact_id: frontmatter.id,
          frontmatter: { acquisition_records: next },
        },
        requestId: reqId,
      });
      setPendingRequestId(result.data.request_id);
    } finally {
      setIsLocalSaving(false);
    }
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
          <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap' }}>
            {(frontmatter.tags ?? []).map((t) => (
              <Chip key={t} label={t} size="small" variant="outlined" />
            ))}
          </Stack>
        </Box>
      )}
    </Box>
  );
}

export function ArtifactView({ id }: ArtifactViewProps) {
  const query = useQuery({
    queryKey: ARTIFACT_QUERY_KEYS.detail(id),
    queryFn: async () => {
      const result = await getArtifactById(id);
      return result.data;
    },
  });

  if (query.isLoading) {
    return (
      <Box>
        <Skeleton variant="text" width="40%" height={56} />
        <Skeleton variant="text" width="20%" />
        <Skeleton variant="rectangular" height={120} sx={{ mt: 2 }} />
      </Box>
    );
  }
  if (query.isError) {
    return <ProblemDetailsDisplay error={query.error} />;
  }
  const data = query.data as ArtifactResponse | undefined;
  if (!data) return null;

  return <ArtifactViewBody frontmatter={data.frontmatter} />;
}
