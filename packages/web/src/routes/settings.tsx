import { Button, Card, CardContent, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router';
import { McpSettingsPanel } from '../features/settings/McpSettingsPanel';
import { BranchPanel } from '../features/settings/BranchPanel';
import { GitHubSyncPanel } from '../features/settings/GitHubSyncPanel';
import { useSession } from '../auth/session-store';
import { useCan } from '../auth/use-can';
import { useQuery } from '@tanstack/react-query';
import { getHealth } from '../api/health';

/**
 * `/settings` — app settings. MCP over HTTP (Story 11.4 follow-up), owner-only
 * in auth mode; Story 27.7 adds "Your account" for every signed-in user.
 */
export default function Settings() {
  const mode = useSession((s) => s.mode);
  const user = useSession((s) => s.user);
  const canMcp = useCan('settings');
  const isOwner = useCan('users');
  // Story 28.6 — Settings → Server, for the owner in server mode (the Docker container).
  const health = useQuery({ queryKey: ['health'], queryFn: async ({ signal }) => (await getHealth({ signal })).data, staleTime: 60_000, enabled: mode === 'auth' });
  const serverMode = health.data?.server_mode === true;
  return (
    <Stack spacing={3} sx={{ maxWidth: 880 }}>
      <Typography variant="h4" component="h1">
        Settings
      </Typography>
      {mode === 'auth' && user ? (
        <Card variant="outlined">
          <CardContent>
            <Typography variant="h6" component="h2" gutterBottom>
              Your account
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              {user.display_name} ({user.username}) · {user.role}
            </Typography>
            <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }} useFlexGap>
              <Button variant="outlined" component={RouterLink} to="/settings/tokens">
                Personal tokens
              </Button>
              <Button variant="outlined" component={RouterLink} to="/account/password">
                Change password
              </Button>
              {isOwner ? (
                <Button variant="outlined" component={RouterLink} to="/settings/users">
                  Users and activity
                </Button>
              ) : null}
              {isOwner && serverMode ? (
                <Button variant="outlined" component={RouterLink} to="/settings/server">
                  Server
                </Button>
              ) : null}
            </Stack>
          </CardContent>
        </Card>
      ) : null}
      {canMcp && !serverMode ? <GitHubSyncPanel /> : null}
      {canMcp ? <BranchPanel /> : null}
      {canMcp ? <McpSettingsPanel /> : null}
    </Stack>
  );
}
