import { Typography } from '@mui/material';

/**
 * Story 3.5.5 placeholder. Settings surface (theme toggle, data-repo path,
 * MCP transport config, debug flags) is post-MVP / v1.0 polish. This stub
 * keeps the route reachable so future stories don't have to touch the
 * router again.
 */
export default function Settings() {
  return (
    <>
      <Typography variant="h4" component="h2" gutterBottom>
        Settings
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Placeholder for settings — light / dark mode toggle, data-repo path,
        MCP transport (stdio / streamable-http), debug flags. Full surface
        arrives in v1.0 polish.
      </Typography>
    </>
  );
}
