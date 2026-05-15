import {
  Box,
  Chip,
  Link,
  List,
  ListItem,
  Skeleton,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import { Link as RouterLink } from 'react-router';
import { EntityLink, ProblemDetailsDisplay } from '../../ui';
import { useRecentEdits } from './use-recent-edits';
import { formatRelativeTime } from './format-relative-time';

/**
 * Story 2.7 — minimal v0.5 dashboard. Lists the 20 most-recently-edited
 * entities (any type). The polished dashboard (inbox triage, summary stats,
 * smart-group panels) lands in Epic 9 (v1.0).
 */
export function RecentEdits() {
  const query = useRecentEdits();

  return (
    <Box>
      <Typography variant="h4" component="h1" gutterBottom>
        Dashboard
      </Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 3 }}>
        Most-recently-edited entities
      </Typography>

      <Box component="section">
        <Typography variant="h6" component="h2" gutterBottom>
          Recent Edits
        </Typography>

        {query.isLoading && (
          <List dense>
            {Array.from({ length: 5 }).map((_, i) => (
              <ListItem key={i}>
                <Skeleton variant="text" width={`${60 - i * 5}%`} />
              </ListItem>
            ))}
          </List>
        )}

        {query.isError && <ProblemDetailsDisplay error={query.error} />}

        {query.isSuccess && query.data.data.rows.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            No edits recorded yet. Try importing a GEDCOM file or creating a Person.
          </Typography>
        )}

        {query.isSuccess && query.data.data.rows.length > 0 && (
          <List dense>
            {query.data.data.rows.map((row) => (
              <ListItem key={row.id} disableGutters>
                <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  <Chip
                    label={row.type}
                    size="small"
                    variant="outlined"
                    sx={{ textTransform: 'lowercase' }}
                  />
                  <EntityLink id={row.id} displayName={row.display_name} />
                  <Tooltip title={row.updated} describeChild>
                    <Typography variant="caption" color="text.secondary">
                      {formatRelativeTime(row.updated)}
                    </Typography>
                  </Tooltip>
                </Stack>
              </ListItem>
            ))}
          </List>
        )}
      </Box>

      <Box component="footer" sx={{ mt: 4 }}>
        <Link component={RouterLink} to="/export">
          Export GEDCOM 7
        </Link>
      </Box>
    </Box>
  );
}
