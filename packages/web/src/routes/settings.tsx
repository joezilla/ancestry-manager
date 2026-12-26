import { Button, Card, CardContent, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router';
import { McpSettingsPanel } from '../features/settings/McpSettingsPanel';
import { useSession } from '../auth/session-store';
import { useCan } from '../auth/use-can';

/**
 * `/settings` — app settings. MCP over HTTP (Story 11.4 follow-up), owner-only
 * in auth mode; Story 27.7 adds "Your account" for every signed-in user.
 */
export default function Settings() {
  const mode = useSession((s) => s.mode);
  const user = useSession((s) => s.user);
  const canMcp = useCan('settings');
  const isOwner = useCan('users');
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
            </Stack>
          </CardContent>
        </Card>
      ) : null}
      {canMcp ? <McpSettingsPanel /> : null}
    </Stack>
  );
}
