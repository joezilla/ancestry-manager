import {
  Box,
  Divider,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Skeleton,
  Typography,
} from '@mui/material';
import BookmarkIcon from '@mui/icons-material/Bookmark';
import FolderSpecialIcon from '@mui/icons-material/FolderSpecial';
import { NavLink } from 'react-router';
import { useSmartGroupList } from './use-smart-group-list';

const SIDEBAR_LIMIT = 50;

/**
 * Story 8.2 — left-rail "Saved Groups" section rendered inside the AppShell
 * drawer below the main nav items. Per UX spec §8.2 line 556, Smart Groups
 * sits between Review Queue and Settings.
 */
export function SmartGroupSidebar() {
  const list = useSmartGroupList({ limit: SIDEBAR_LIMIT });

  return (
    <Box>
      <Divider />
      <Box sx={{ px: 2, py: 1.5 }}>
        <Typography
          variant="overline"
          color="text.secondary"
          sx={{ display: 'flex', alignItems: 'center', gap: 1 }}
        >
          <FolderSpecialIcon fontSize="small" />
          Saved Groups
        </Typography>
      </Box>
      {list.isLoading && (
        <Box sx={{ px: 2, pb: 1 }}>
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} variant="text" height={32} />
          ))}
        </Box>
      )}
      {/* P10 review patch: show a calm error message instead of rendering
          nothing on fetch failures. */}
      {list.isError && (
        <Box sx={{ px: 2, pb: 2 }}>
          <Typography variant="body2" color="error">
            Couldn&rsquo;t load saved groups.
          </Typography>
        </Box>
      )}
      {list.isSuccess && list.data.rows.length === 0 && (
        <Box sx={{ px: 2, pb: 2 }}>
          <Typography variant="body2" color="text.secondary">
            No saved groups yet. Save a search to start.
          </Typography>
        </Box>
      )}
      {list.isSuccess && list.data.rows.length > 0 && (
        <List dense disablePadding>
          {list.data.rows.map((sg) => (
            <ListItemButton
              key={sg.id}
              component={NavLink}
              to={`/smart-groups/${sg.id}`}
            >
              <ListItemIcon sx={{ minWidth: 32 }}>
                <BookmarkIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText
                primary={sg.name}
                slotProps={{
                  primary: { noWrap: true, variant: 'body2' },
                }}
              />
            </ListItemButton>
          ))}
        </List>
      )}
    </Box>
  );
}
