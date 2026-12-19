import { Stack, Typography } from '@mui/material';
import { McpSettingsPanel } from '../features/settings/McpSettingsPanel';

/**
 * `/settings` — app settings. First section: MCP over HTTP (Story 11.4 follow-up).
 * Theme, data-repo path and debug flags can join it later.
 */
export default function Settings() {
  return (
    <Stack spacing={3} sx={{ maxWidth: 880 }}>
      <Typography variant="h4" component="h1">
        Settings
      </Typography>
      <McpSettingsPanel />
    </Stack>
  );
}
