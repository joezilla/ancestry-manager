import { useState } from 'react';
import { ChangeMark } from '../../ui/ChangeMark';
import { useNavigate } from '../../ui/useAppNavigate';
import { useQuery } from '@tanstack/react-query';
import {
  Box,
  Button,
  Chip,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { EntityLink, ProblemDetailsDisplay, Icon } from '../../ui';
import { getArtifactsList } from '../../api/entities';
import type { EntityRow } from '../person/types';
import { ARTIFACT_QUERY_KEYS } from './artifact-query-keys';
import { CreateArtifactDialog } from './CreateArtifactDialog';
import { Can } from '../../auth/Can';

/**
 * Artifacts list page.
 *
 * Mirrors `<SourcesListView>` shape — paginated table sorted by created_desc
 * (when artifacts were first added, regardless of later metadata edits).
 *
 * Empty state: render a friendly card with the "+ New artifact" button
 * promoted as the primary action.
 */

export function ArtifactsListView() {
  const navigate = useNavigate();
  const [dialogOpen, setDialogOpen] = useState(false);
  const query = useQuery({
    queryKey: ARTIFACT_QUERY_KEYS.list,
    queryFn: async () => {
      const result = await getArtifactsList({ limit: 100, order_by: 'created_desc' });
      return result.data;
    },
  });

  const rows = (query.data?.rows ?? []) as EntityRow[];
  const total = query.data?.total ?? 0;

  function handleCreated(artifactId: string): void {
    setDialogOpen(false);
    navigate(`/artifacts/${artifactId}`);
  }

  return (
    <Box>
      <Stack
        direction="row"
        spacing={1}
        sx={{ alignItems: 'center', mb: 2, flexWrap: 'wrap' }}
      >
        <Typography variant="h4" component="h2" sx={{ flexGrow: 1 }}>
          Artifacts
        </Typography>
        <Can cap="write">
          <Button
            variant="contained"
            startIcon={<Icon name="add" />}
            onClick={() => setDialogOpen(true)}
            aria-label="add new artifact"
          >
            New artifact
          </Button>
        </Can>
      </Stack>

      {query.isLoading ? (
        <Stack spacing={1} sx={{ mt: 2 }}>
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} variant="rectangular" height={48} />
          ))}
        </Stack>
      ) : query.isError ? (
        <ProblemDetailsDisplay error={query.error} />
      ) : rows.length === 0 ? (
        <Box
          sx={{
            py: 6,
            px: 3,
            border: '1px dashed',
            borderColor: 'divider',
            borderRadius: 1,
            textAlign: 'center',
          }}
        >
          <Typography variant="h6" component="h3" gutterBottom>
            No artifacts in the archive yet
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Family heirlooms, photographs, documents, medals — anything physical worth tracking.
          </Typography>
          <Can cap="write">
            <Button
              variant="contained"
              startIcon={<Icon name="add" />}
              onClick={() => setDialogOpen(true)}
              aria-label="add first artifact"
            >
              Add the first artifact
            </Button>
          </Can>
        </Box>
      ) : (
        <>
          <TableContainer>
            <Table aria-label="artifacts">
              <TableHead>
                <TableRow>
                  <TableCell>Name</TableCell>
                  <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Type</TableCell>
                  <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>Updated</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id} hover>
                    {/* Otlet 2.0 (docs/ui/ui-rules.md §3): the name is the link; the ID sits behind the tag icon. */}
                    <TableCell>
                      <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 1, rowGap: 0.5 }}><EntityLink id={r.id} displayName={r.display_name || 'Untitled artifact'} showId /><ChangeMark id={r.id} /></Box>
                    </TableCell>
                    <TableCell sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                      {r.tags && r.tags.length > 0 ? (
                        <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap' }}>
                          {r.tags.slice(0, 3).map((t) => (
                            <Chip key={t} label={t} size="small" variant="outlined" />
                          ))}
                        </Stack>
                      ) : (
                        <Typography variant="caption" color="text.secondary">
                          —
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell sx={{ fontFamily: 'monospace', display: { xs: 'none', sm: 'table-cell' } }}>
                      {r.updated.slice(0, 10)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
          <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block' }}>
            Showing {rows.length} of {total}.
          </Typography>
        </>
      )}

      <CreateArtifactDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        onCreated={handleCreated}
      />
    </Box>
  );
}
