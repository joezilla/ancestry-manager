import { Box, Container, Typography } from '@mui/material';

/**
 * v0.1 bootstrap shell. Story 2.1 (v0.5) replaces this with the proper
 * application shell, React Router routes, and feature surfaces. This page
 * exists in v0.1 so `pnpm dev` shows something other than a 404 — it does NOT
 * count as v0.1 UI work (per architecture: "no UI code in v0.1").
 */
export default function App() {
  return (
    <Container maxWidth="sm" sx={{ py: 6 }}>
      <Box>
        <Typography variant="h4" component="h1" gutterBottom>
          ancestry_manager
        </Typography>
        <Typography variant="body1" color="text.secondary" sx={{ mb: 2 }}>
          v0.1 bootstrap stub. The web application proper begins at v0.5 (Story
          2.1). Until then, this page exists only to verify the build chain.
        </Typography>
        <Typography variant="body2" color="text.secondary">
          See <code>packages/schema/spec/SPEC.md</code> for the canonical schema
          specification. See <code>_bmad-output/planning-artifacts/</code> for
          PRD, architecture, and epic breakdown.
        </Typography>
      </Box>
    </Container>
  );
}
