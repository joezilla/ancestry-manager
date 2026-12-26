import { useState } from 'react';
import {
  Box,
  Chip,
  IconButton,
  List,
  Skeleton,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import EditIcon from '@mui/icons-material/Edit';
import { useNavigate, useParams } from 'react-router';
import { ProblemDetailsDisplay } from '../../ui';
import { SearchResultItem } from '../search/SearchResultItem';
import { useSearchQuery } from '../search/use-search-query';
import { useSmartGroupDetail } from './use-smart-group-detail';
import { EditSmartGroupDialog } from './EditSmartGroupDialog';
import { DeleteSmartGroupConfirm } from './DeleteSmartGroupConfirm';
import { Can } from '../../auth/Can';

/**
 * Story 8.2 — `/smart-groups/:id` route content.
 *
 * Loads the Smart Group definition, then runs its `query.text` through the
 * existing 8.1 search infrastructure (`useSearchQuery` → `<SearchResultItem>`).
 * Two independent loading states: the SG definition + the live query results.
 *
 * Edit + Delete buttons open their respective dialogs. After Delete confirm,
 * navigates back to `/smart-groups`.
 */
export function SmartGroupView() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const detail = useSmartGroupDetail(id);
  const results = useSearchQuery(detail.data?.query.text ?? '');

  if (!id) {
    return (
      <Typography variant="body1" color="text.secondary">
        No Smart Group id in URL.
      </Typography>
    );
  }

  return (
    <Box>
      {detail.isLoading && <Skeleton variant="text" height={40} width={320} />}
      {detail.isError && <ProblemDetailsDisplay error={detail.error} />}

      {detail.isSuccess && (
        <>
          <Stack
            direction="row"
            spacing={2}
            sx={{ mb: 2, justifyContent: 'space-between', alignItems: 'flex-start' }}
          >
            <Box sx={{ flexGrow: 1, minWidth: 0 }}>
              <Typography variant="h5" component="h1" gutterBottom>
                {detail.data.name}
              </Typography>
              {detail.data.description && (
                <Typography variant="body1" color="text.secondary" sx={{ mb: 1 }}>
                  {detail.data.description}
                </Typography>
              )}
              <Chip
                label={detail.data.query.text}
                size="small"
                variant="outlined"
                sx={{ fontFamily: 'monospace' }}
              />
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
                Last updated {detail.data.updated.slice(0, 19).replace('T', ' ')} UTC
              </Typography>
            </Box>
            <Can cap="write">
              <Stack direction="row" spacing={1}>
                <Tooltip title="Edit Smart Group">
                  <IconButton onClick={() => setEditOpen(true)} aria-label="edit smart group">
                    <EditIcon />
                  </IconButton>
                </Tooltip>
                <Tooltip title="Delete Smart Group">
                  <IconButton
                    onClick={() => setDeleteOpen(true)}
                    aria-label="delete smart group"
                    color="error"
                  >
                    <DeleteOutlineIcon />
                  </IconButton>
                </Tooltip>
              </Stack>
            </Can>
          </Stack>

          <Typography variant="subtitle2" gutterBottom>
            Results
          </Typography>

          {results.isLoading && (
            <Stack spacing={1}>
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} variant="rectangular" height={56} />
              ))}
            </Stack>
          )}

          {results.isError && <ProblemDetailsDisplay error={results.error} />}

          {results.isSuccess && results.data.hits.length === 0 && (
            <Typography variant="body1" color="text.secondary">
              No matches right now. The query will re-run automatically when
              new entities match.
            </Typography>
          )}

          {results.isSuccess && results.data.hits.length > 0 && (
            <List>
              {results.data.hits.map((hit) => (
                <SearchResultItem key={hit.id} hit={hit} />
              ))}
            </List>
          )}

          {editOpen && (
            <EditSmartGroupDialog
              open={editOpen}
              detail={detail.data}
              onClose={() => setEditOpen(false)}
            />
          )}

          {deleteOpen && (
            <DeleteSmartGroupConfirm
              open={deleteOpen}
              id={detail.data.id}
              name={detail.data.name}
              onClose={() => setDeleteOpen(false)}
              onDeleted={() => {
                setDeleteOpen(false);
                navigate('/smart-groups');
              }}
            />
          )}
        </>
      )}
    </Box>
  );
}
