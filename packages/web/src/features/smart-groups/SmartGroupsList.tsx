import {
  Box,
  Card,
  CardContent,
  Chip,
  List,
  ListItem,
  ListItemButton,
  Skeleton,
  Stack,
  Typography,
} from '@mui/material';
import { NavLink } from '../../ui/Link';
import { ProblemDetailsDisplay } from '../../ui';
import { useSmartGroupList } from './use-smart-group-list';

/**
 * Story 8.2 — `/smart-groups` route content. Lists every saved Smart Group
 * with name, description excerpt, query text, last-updated timestamp. Each
 * row links to `/smart-groups/<id>`.
 */
export function SmartGroupsList() {
  const list = useSmartGroupList({ limit: 200 });

  return (
    <Box>
      <Typography variant="h5" component="h1" gutterBottom>
        Smart Groups
      </Typography>
      <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
        Saved searches that auto-update as the archive grows. Open one to run
        its query against the current index.
      </Typography>

      {list.isLoading && (
        <Stack spacing={1}>
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} variant="rectangular" height={80} />
          ))}
        </Stack>
      )}

      {list.isError && <ProblemDetailsDisplay error={list.error} />}

      {list.isSuccess && list.data.rows.length === 0 && (
        <Typography variant="body1" color="text.secondary">
          No Smart Groups yet. Type a query in the search bar above and click
          "Save as Smart Group" to create one.
        </Typography>
      )}

      {list.isSuccess && list.data.rows.length > 0 && (
        <List sx={{ p: 0 }}>
          {list.data.rows.map((sg) => (
            <ListItem key={sg.id} disablePadding sx={{ mb: 1 }}>
              <ListItemButton
                component={NavLink}
                to={`/smart-groups/${sg.id}`}
                sx={{ p: 0 }}
              >
                <Card sx={{ width: '100%' }} variant="outlined">
                  <CardContent>
                    <Stack direction="row" spacing={2} sx={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <Box sx={{ flexGrow: 1, minWidth: 0 }}>
                        <Typography variant="h6" component="h2" noWrap>
                          {sg.name}
                        </Typography>
                        {sg.description && (
                          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                            {sg.description}
                          </Typography>
                        )}
                        <Chip
                          label={sg.query.text}
                          size="small"
                          variant="outlined"
                          sx={{ fontFamily: 'monospace', maxWidth: '100%' }}
                        />
                      </Box>
                      <Typography variant="caption" color="text.secondary" noWrap>
                        updated {sg.updated.slice(0, 10)}
                      </Typography>
                    </Stack>
                  </CardContent>
                </Card>
              </ListItemButton>
            </ListItem>
          ))}
        </List>
      )}
    </Box>
  );
}
