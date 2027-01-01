import {
  Box,
  Card,
  CardContent,
  List,
  ListItem,
  ListItemButton,
  Skeleton,
  Stack,
  Typography,
} from '@mui/material';
import { NavLink } from '../../ui/Link';
import { ProblemDetailsDisplay } from '../../ui';
import { useCategories } from './use-categories';

/**
 * Story 8.3 — `/categories` route content. Flat list of every distinct
 * `category:`-prefixed tag in use, with counts. Click a row → navigate to
 * the per-category browse page.
 */
export function CategoriesIndexView() {
  const list = useCategories();

  return (
    <Box>
      <Typography variant="h5" component="h1" gutterBottom>
        Categories
      </Typography>
      <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
        Cross-cutting tags applied to entities, organized hierarchically via{' '}
        <Typography component="code" sx={{ fontFamily: 'var(--font-mono)' }}>
          /
        </Typography>
        . Click a category to see all matching entities.
      </Typography>

      {list.isLoading && (
        <Stack spacing={1}>
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} variant="rectangular" height={64} />
          ))}
        </Stack>
      )}

      {list.isError && <ProblemDetailsDisplay error={list.error} />}

      {list.isSuccess && list.data.rows.length === 0 && (
        <Typography variant="body1" color="text.secondary">
          No categories yet. Add a tag with the{' '}
          <Typography component="code" sx={{ fontFamily: 'var(--font-mono)' }}>
            category:
          </Typography>{' '}
          prefix to an entity to start.
        </Typography>
      )}

      {list.isSuccess && list.data.rows.length > 0 && (
        <List sx={{ p: 0 }}>
          {list.data.rows.map((row) => (
            <ListItem key={row.tag} disablePadding sx={{ mb: 1 }}>
              <ListItemButton
                component={NavLink}
                to={`/categories/${encodeURIComponent(row.tag)}`}
                sx={{ p: 0 }}
              >
                <Card sx={{ width: '100%' }} variant="outlined">
                  <CardContent>
                    <Stack direction="row" spacing={2} sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography
                        variant="body1"
                        sx={{ fontFamily: 'var(--font-mono)' }}
                      >
                        {row.label}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {row.count} {row.count === 1 ? 'entity' : 'entities'}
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
