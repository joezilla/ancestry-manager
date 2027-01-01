import { Alert, Box, Button, Card, IconButton, Skeleton, Stack, Tooltip, Typography } from '@mui/material';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link as RouterLink } from '../../ui/Link';
import { EntityLink, Icon, SectionHeading } from '../../ui';
import { getArtifactById, getArtifactsList } from '../../api/entities';
import type { ApiResult } from '../../api';
import { usePersonName } from '../source/use-person-name';
import { ArtifactUploadModal } from './modals';
import type { ArtifactFrontmatter, ArtifactResponse, CustodyChainEntry } from './types';
import { Can } from '../../auth/Can';

/**
 * Story 12.3 — HeirloomsTab.
 *
 * Renders artifacts where this Person appears in `custody_chain[]`.
 * Client-side reverse-walk via `getArtifactsList` + `getArtifactById`
 * (per-artifact `['artifact', id]` cache key shared with the artifact
 * detail page). N+1 caveat documented; capped at 50 results.
 *
 * Delete is wired to `update_artifact_metadata` (custody_chain IS in
 * the EDITABLE_FIELDS whitelist per Story 4.2).
 *
 * "Add artifact" disabled with Story 12.7 tooltip.
 */

const ARTIFACT_LIST_LIMIT = 500;
const MAX_RENDERED = 50;

const ARTIFACT_TYPE_ICON: Record<string, string> = {
  bible: 'menu_book',
  book: 'menu_book',
  photo: 'photo_camera',
  jewelry: 'diamond',
  letter: 'mail',
  medal: 'military_tech',
  clothing: 'checkroom',
  tool: 'build',
  furniture: 'chair',
};

function artifactTypeIcon(type: string | undefined): string {
  if (!type) return 'inventory_2';
  return ARTIFACT_TYPE_ICON[type.toLowerCase()] ?? 'inventory_2';
}

// Story 12.7 review patch (LOW-P24): derive 2-letter initials for the
// ArtifactUploadModal hold-span avatar.
function initialsFromName(name: string | null | undefined): string {
  if (!name) return '?';
  const t = name.trim();
  const commaIdx = t.indexOf(',');
  if (commaIdx > 0) {
    const last = t.slice(0, commaIdx).trim();
    const firstPart = t.slice(commaIdx + 1).trim().split(/\s+/)[0] ?? '';
    return `${firstPart[0] ?? ''}${last[0] ?? ''}`.toUpperCase();
  }
  const parts = t.split(/\s+/);
  if (parts.length === 1) return parts[0]!.charAt(0).toUpperCase();
  return `${parts[0]!.charAt(0)}${parts[parts.length - 1]!.charAt(0)}`.toUpperCase();
}

export interface HeirloomsTabProps {
  personId: string;
  isLoading: boolean;
}

export function HeirloomsTab({ personId, isLoading }: HeirloomsTabProps) {
  // Story 12.7 — ArtifactUploadModal trigger state.
  const [addArtifactOpen, setAddArtifactOpen] = useState(false);
  const focalNameResolved = usePersonName(personId);

  const listQuery = useQuery({
    queryKey: ['artifacts-list', { limit: ARTIFACT_LIST_LIMIT }] as const,
    queryFn: () => getArtifactsList({ limit: ARTIFACT_LIST_LIMIT }),
    staleTime: 5 * 60 * 1000,
  });

  // Review patch: defend against rows missing `id` so we never fire
  // `getArtifactById(undefined)` which would hit `?id=undefined` and
  // flood the server with 400s. Empty strings are also rejected.
  const rowIds = (listQuery.data?.data.rows ?? [])
    .map((r) => r.id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);
  const archiveSize = listQuery.data?.data.total ?? rowIds.length;
  const archiveWindowFull = archiveSize > ARTIFACT_LIST_LIMIT;
  const artifactQueries = useQueries({
    queries: rowIds.map((id) => ({
      queryKey: ['artifact', id] as const,
      queryFn: () => getArtifactById(id),
      staleTime: 5 * 60 * 1000,
    })),
  });

  if (isLoading || listQuery.isLoading) {
    return (
      <Box data-testid="tab-content-heirlooms">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} variant="rectangular" height={100} sx={{ mb: 1 }} />
        ))}
      </Box>
    );
  }

  // Filter to artifacts where the focal Person appears in custody_chain.
  const matching: ArtifactFrontmatter[] = [];
  for (let i = 0; i < rowIds.length; i += 1) {
    const q = artifactQueries[i] as
      | { data?: ApiResult<ArtifactResponse> | undefined }
      | undefined;
    const fm = q?.data?.data.frontmatter;
    if (!fm) continue;
    const chain = fm.custody_chain ?? [];
    if (chain.some((entry) => entry.person_id === personId)) {
      matching.push(fm);
    }
  }
  const overflow = matching.length > MAX_RENDERED;
  const rendered = overflow ? matching.slice(0, MAX_RENDERED) : matching;

  return (
    <Box data-testid="tab-content-heirlooms">
      <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', mb: 2 }}>
        <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1.5 }}>
          <SectionHeading flush meta={<>{matching.length} artifact{matching.length === 1 ? '' : 's'} in custody</>}>
            Heirlooms
          </SectionHeading>
        </Box>
        <Can cap="write">
          <Button
            variant="outlined"
            startIcon={<Icon name="add" />}
            onClick={() => setAddArtifactOpen(true)}
            data-testid="heirlooms-add-artifact"
          >
            Add artifact
          </Button>
        </Can>
      </Box>

      {archiveWindowFull && (
        <Alert
          severity="info"
          data-testid="heirlooms-archive-window-warning"
          sx={{ mb: 1.5 }}
        >
          Showing heirlooms from the most recent {ARTIFACT_LIST_LIMIT} artifacts in
          the archive — older items may not appear here. A future
          `get_artifacts_by_custodian` server helper will eliminate this
          window.
        </Alert>
      )}
      <ArtifactUploadModal
        open={addArtifactOpen}
        onClose={() => setAddArtifactOpen(false)}
        focalPersonId={personId}
        focalPersonName={focalNameResolved}
        focalPersonInitials={initialsFromName(focalNameResolved)}
      />

      {matching.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          This person holds no recorded heirlooms.
        </Typography>
      ) : (
        <Stack spacing={1.5}>
          {rendered.map((fm) => (
            <ArtifactCard key={fm.id} artifact={fm} focalPersonId={personId} />
          ))}
          {overflow && (
            <Box
              data-testid="heirlooms-overflow"
              sx={{ textAlign: 'center', color: 'var(--fg-3)', py: 1 }}
            >
              + {matching.length - MAX_RENDERED}{' '}
              {matching.length - MAX_RENDERED === 1 ? 'more artifact' : 'more artifacts'},&nbsp;
              <RouterLink to="/artifacts" style={{ color: 'inherit' }}>
                view all artifacts
              </RouterLink>
            </Box>
          )}
        </Stack>
      )}
    </Box>
  );
}

interface ArtifactCardProps {
  artifact: ArtifactFrontmatter;
  focalPersonId: string;
}

function ArtifactCard({ artifact, focalPersonId }: ArtifactCardProps) {
  const [confirming, setConfirming] = useState(false);
  const iconName = artifactTypeIcon(artifact.artifact_type);
  const summary =
    artifact.description && artifact.description.length > 120
      ? `${artifact.description.slice(0, 120)}…`
      : artifact.description ?? '';
  const chain = artifact.custody_chain ?? [];

  return (
    <Card
      variant="outlined"
      data-testid={`artifact-card-${artifact.id}`}
      sx={{ p: 1.5 }}
    >
      <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'flex-start' }}>
        <Box
          sx={{
            width: 48,
            height: 48,
            borderRadius: 'var(--radius-md)',
            backgroundColor: 'var(--primary-95)',
            color: 'var(--primary-30)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <Icon name={iconName} />
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <EntityLink id={artifact.id} displayName={artifact.display_name} />
            <Can cap="write">
              <Tooltip title="Remove this person from the artifact's custody chain">
                <IconButton
                  size="small"
                  onClick={() => setConfirming(true)}
                  aria-label={`Delete custody-chain entry for ${artifact.id}`}
                >
                  <Icon name="delete" />
                </IconButton>
              </Tooltip>
            </Can>
          </Box>
          {summary && (
            <Typography variant="body2" sx={{ color: 'var(--fg-2)', mt: 0.5 }}>
              {summary}
            </Typography>
          )}
          {chain.length > 0 && (
            <Box sx={{ mt: 1 }}>
              <CustodyRibbon chain={chain} focalPersonId={focalPersonId} />
            </Box>
          )}
        </Box>
      </Box>
      {confirming && (
        <Box
          data-testid={`artifact-delete-confirm-${artifact.id}`}
          sx={{
            mt: 1.5,
            p: 1,
            backgroundColor: 'var(--error-container)',
            borderRadius: 'var(--radius-sm)',
            display: 'flex',
            justifyContent: 'flex-end',
            gap: 1,
          }}
        >
          <Typography variant="caption" sx={{ flex: 1, color: 'var(--error)' }}>
            Remove from custody chain? The artifact and its history remain in the
            archive; only this person's entry is dropped.
          </Typography>
          <Button size="small" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
          <Tooltip title="Delete wiring arrives in Story 12.7 (modals)">
            <span>
              <Button size="small" color="error" variant="contained" disabled>
                Delete
              </Button>
            </span>
          </Tooltip>
        </Box>
      )}
    </Card>
  );
}

interface CustodyRibbonProps {
  chain: CustodyChainEntry[];
  focalPersonId: string;
}

function CustodyRibbon({ chain, focalPersonId }: CustodyRibbonProps) {
  return (
    <Stack
      direction="row"
      spacing={0.5}
      sx={{ alignItems: 'center', flexWrap: 'wrap', rowGap: 0.5 }}
      data-testid="custody-ribbon"
    >
      {chain.map((entry, idx) => (
        <Box key={`${entry.id ?? 'na'}:${idx}`} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <CustodyChainChip entry={entry} isFocal={entry.person_id === focalPersonId} />
          {idx < chain.length - 1 && <Icon name="arrow_forward" />}
        </Box>
      ))}
    </Stack>
  );
}

function CustodyChainChip({ entry, isFocal }: { entry: CustodyChainEntry; isFocal: boolean }) {
  const name = usePersonName(entry.person_id);
  const display = name ?? entry.person_name_freeform ?? entry.person_id ?? 'unknown';
  return (
    <Box
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        px: 0.75,
        py: 0.25,
        borderRadius: 999,
        backgroundColor: isFocal ? 'var(--primary-95)' : 'var(--neutral-94)',
        color: isFocal ? 'var(--primary-30)' : 'var(--fg-2)',
        fontSize: 'var(--text-label)',
        fontWeight: isFocal ? 600 : 400,
      }}
    >
      {display}
    </Box>
  );
}
