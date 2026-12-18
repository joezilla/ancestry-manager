import { useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { ErrorBoundary } from './ui';
import { GlobalSearchBar } from './features/search';
import { SmartGroupSidebar, useToastStore } from './features/smart-groups';
import { CategorySidebar } from './features/categories';
import {
  AppBar,
  Box,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Snackbar,
  Toolbar,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import DashboardIcon from '@mui/icons-material/Dashboard';
import PeopleIcon from '@mui/icons-material/People';
import AccountTreeIcon from '@mui/icons-material/AccountTree';
import FolderIcon from '@mui/icons-material/Folder';
import Inventory2Icon from '@mui/icons-material/Inventory2';
import InboxIcon from '@mui/icons-material/Inbox';
import FactCheckIcon from '@mui/icons-material/FactCheck';
import MenuIcon from '@mui/icons-material/Menu';

const DRAWER_WIDTH = 240;

interface NavItem {
  label: string;
  to: string;
  icon: ReactNode;
}

const NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard', to: '/', icon: <DashboardIcon /> },
  { label: 'People', to: '/people', icon: <PeopleIcon /> },
  { label: 'Tree', to: '/tree', icon: <AccountTreeIcon /> },
  { label: 'Sources', to: '/sources', icon: <FolderIcon /> },
  { label: 'Artifacts', to: '/artifacts', icon: <Inventory2Icon /> },
  { label: 'Inbox', to: '/inbox', icon: <InboxIcon /> },
  { label: 'Review queue', to: '/review-queue', icon: <FactCheckIcon /> },
];

/**
 * AppShell — the v0.5 application chrome. Owns the AppBar and the navigation
 * Drawer; renders `<Outlet />` for the active route's content.
 *
 * Routes never paint their own chrome — they render only their content
 * inside the `<main>` region. This pattern prevents the SPA anti-pattern of
 * re-rendering nav/header on every navigation.
 *
 * The Drawer is permanent at `md+` viewports and a temporary slide-out
 * below `md`, with a hamburger toggle in the AppBar (accessibility-not-
 * precluded — keyboard-reachable nav per project-context.md > Framework
 * Rules > React + MUI).
 */
export function AppShell() {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const [mobileOpen, setMobileOpen] = useState(false);
  // Story 2.4 patch P3: scope an ErrorBoundary to the route Outlet using
  // `pathname` as the resetKey. Render errors on `/people/X` clear when the
  // user navigates to `/sources/Y`; repeated errors on the same route stay
  // sticky (the user gets the Reload button, not a render loop). The outer
  // boundary in App.tsx still catches catastrophic errors above the router.
  const { pathname } = useLocation();
  // Story 8.2 P6 — global toast surface shared by Smart Group dialogs (and
  // any future writer). Lives at the AppShell level so navigation after a
  // mutation doesn't dismiss the message.
  const toastMessage = useToastStore((s) => s.message);
  const dismissToast = useToastStore((s) => s.dismiss);

  const drawerContent = (
    <Box>
      <Toolbar />
      <List>
        {NAV_ITEMS.map((item) => (
          <ListItemButton
            key={item.to}
            component={NavLink}
            to={item.to}
            // NavLink's `end` prop ensures the root path ('/') only matches exactly,
            // not as a prefix of every other route.
            {...(item.to === '/' ? { end: true } : {})}
            // NavLink injects an `aria-current="page"` attribute on the active
            // route; we style it via the `&.active` selector.
            sx={{
              '&.active': {
                backgroundColor: theme.palette.action.selected,
                fontWeight: theme.typography.fontWeightMedium,
              },
            }}
            onClick={() => {
              if (isMobile) setMobileOpen(false);
            }}
          >
            <ListItemIcon>{item.icon}</ListItemIcon>
            <ListItemText primary={item.label} />
          </ListItemButton>
        ))}
      </List>
      {/* Story 8.2 — left-rail "Saved Groups" section. */}
      <SmartGroupSidebar />
      {/* Story 8.3 — left-rail "Categories" section. */}
      <CategorySidebar />
    </Box>
  );

  return (
    <Box sx={{ display: 'flex' }}>
      <AppBar
        position="fixed"
        sx={{
          zIndex: theme.zIndex.drawer + 1,
        }}
      >
        <Toolbar>
          {isMobile && (
            <IconButton
              color="inherit"
              aria-label="open navigation drawer"
              edge="start"
              onClick={() => setMobileOpen((prev) => !prev)}
              sx={{ mr: 2 }}
            >
              <MenuIcon />
            </IconButton>
          )}
          <Typography variant="h6" component="h1" noWrap>
            ancestry_manager
          </Typography>
          <Box sx={{ flexGrow: 1 }} />
          <Box sx={{ width: { xs: 180, md: 320 } }}>
            <GlobalSearchBar />
          </Box>
        </Toolbar>
      </AppBar>

      <Box component="nav" sx={{ width: { md: DRAWER_WIDTH }, flexShrink: { md: 0 } }}>
        {isMobile ? (
          <Drawer
            variant="temporary"
            open={mobileOpen}
            onClose={() => setMobileOpen(false)}
            ModalProps={{ keepMounted: true }}
            sx={{
              '& .MuiDrawer-paper': { width: DRAWER_WIDTH, boxSizing: 'border-box' },
            }}
          >
            {drawerContent}
          </Drawer>
        ) : (
          <Drawer
            variant="permanent"
            open
            sx={{
              '& .MuiDrawer-paper': { width: DRAWER_WIDTH, boxSizing: 'border-box' },
            }}
          >
            {drawerContent}
          </Drawer>
        )}
      </Box>

      <Box
        component="main"
        sx={{
          flexGrow: 1,
          p: 3,
          width: { md: `calc(100% - ${DRAWER_WIDTH}px)` },
        }}
      >
        <Toolbar /> {/* spacer matching AppBar height */}
        <ErrorBoundary resetKey={pathname}>
          <Outlet />
        </ErrorBoundary>
      </Box>
      <Snackbar
        open={toastMessage !== null}
        autoHideDuration={3000}
        onClose={(_event, reason) => {
          // Story 8.3 P-LOW review patch — ignore `clickaway` per MUI docs
          // so clicking anywhere on the page doesn't dismiss the toast
          // before its `autoHideDuration` expires.
          if (reason !== 'clickaway') dismissToast();
        }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        message={toastMessage}
      />
    </Box>
  );
}
