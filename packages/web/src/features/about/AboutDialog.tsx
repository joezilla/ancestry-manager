import { Box, Button, DialogActions, DialogContent, DialogTitle, Typography } from '@mui/material';
import { AppDialog } from '../../ui/AppDialog';
import { useQuery } from '@tanstack/react-query';
import { getHealth } from '../../api/health';

/** When something was built or started, in the browser's time zone. */
export function formatStamp(iso: string | null | undefined): string {
  if (!iso) return 'unknown';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <>
      <Typography component="dt" variant="body2" sx={{ color: 'var(--fg-3)' }}>
        {label}
      </Typography>
      <Typography component="dd" variant="body2" sx={{ m: 0, fontFamily: 'var(--font-mono)', wordBreak: 'break-all' }}>
        {value}
      </Typography>
    </>
  );
}

/**
 * About Rootline: the version, commit and build time of this web app (stamped
 * at build) and of the server it talks to (from /api/health).
 */
export function AboutDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const health = useQuery({ queryKey: ['health', 'about'], queryFn: ({ signal }) => getHealth({ signal }), enabled: open });
  const web = __BUILD_INFO__;
  const server = health.data?.data;
  return (
    <AppDialog open={open} onClose={onClose} aria-labelledby="about-title" fullWidth maxWidth="xs">
      <DialogTitle id="about-title">About Rootline</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ color: 'var(--fg-2)', mb: 2 }}>
          ancestry-manager, a personal genealogy archive.
        </Typography>
        <Typography variant="overline" component="h3">
          Web app
        </Typography>
        <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: '96px 1fr', gap: 0.5, mt: 0.5, mb: 2 }} data-testid="about-web">
          <Row label="Version" value={web.version} />
          <Row label="Commit" value={web.revision ?? 'unknown'} />
          <Row label="Built" value={formatStamp(web.built_at)} />
        </Box>
        <Typography variant="overline" component="h3">
          Server
        </Typography>
        <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: '96px 1fr', gap: 0.5, mt: 0.5 }} data-testid="about-server">
          {server ? (
            <>
              <Row label="Version" value={server.version} />
              <Row label="Commit" value={server.build?.revision ?? 'unknown'} />
              <Row label="Built" value={formatStamp(server.build?.built_at)} />
              <Row label="Started" value={formatStamp(server.build?.started_at)} />
              <Row label="Mode" value={server.server_mode ? 'server (Docker)' : 'local'} />
              <Row label="Branch" value={server.branch ?? 'unknown'} />
            </>
          ) : (
            <Row label="Status" value={health.isError ? 'not reachable' : 'loading…'} />
          )}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </AppDialog>
  );
}
