import {
  Box,
  Button,
  Chip,
  CircularProgress,
  Stack,
  Typography,
} from '@mui/material';
import { ProblemDetailsDisplay } from '../../ui';
import { useExportGedcom7 } from './use-export-gedcom-7';
import { formatFidelitySummary } from './format-fidelity-summary';

function pluralize(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

/**
 * Story 7.7 — GEDCOM 7 export surface.
 *
 * One button, one path of execution. v0.5 does not expose `output_relative_path`
 * in the UI — that arg is HTTP/MCP-only (power-user / AI-peer feature).
 *
 * Result panel renders file paths as inert `<code>` blocks (browsers block
 * `file://` navigation from `http://` origins; user copies paths to terminal).
 */
export function ExportGedcom7View() {
  const mutation = useExportGedcom7();
  const isPending = mutation.isPending;
  const result = mutation.data?.data;

  return (
    <Box>
      <Typography variant="h1" component="h1" gutterBottom>
        Export GEDCOM 7
      </Typography>
      <Typography variant="body1" color="text.secondary" sx={{ mb: 3, maxWidth: 720 }}>
        Writes a `.ged` file under <Typography component="code" sx={{ fontFamily: 'var(--font-mono)' }}>exports/</Typography> and a
        markdown fidelity report under <Typography component="code" sx={{ fontFamily: 'var(--font-mono)' }}>reports/</Typography> in
        one atomic git commit. Anything the GEDCOM 7 schema can&rsquo;t carry — Artifacts, Events, non-spouse relations — is
        enumerated in the fidelity report rather than silently dropped.
      </Typography>

      <Button
        variant="contained"
        onClick={() => {
          // Guard against double-clicks within the same tick: `isPending` only
          // flips after `mutate()` is scheduled, so the rendered `disabled`
          // attribute doesn't block a second click in the same handler frame.
          if (mutation.isPending) return;
          mutation.mutate();
        }}
        disabled={isPending}
        startIcon={isPending ? <CircularProgress size={16} color="inherit" /> : undefined}
        sx={{ mb: 3 }}
      >
        {isPending ? 'Exporting…' : 'Export now'}
      </Button>

      {mutation.isError && <ProblemDetailsDisplay error={mutation.error} />}

      {result && (
        <Box
          component="section"
          aria-label="Export result"
          sx={{
            p: 3,
            border: '1px solid',
            borderColor: 'divider',
            borderRadius: 1,
            maxWidth: 720,
          }}
        >
          <Typography variant="h6" component="h2" gutterBottom>
            Export complete
          </Typography>
          <Stack spacing={1} sx={{ mb: 2 }}>
            <Typography variant="body2">
              Wrote {pluralize(result.entities_emitted.persons, 'person', 'persons')} +{' '}
              {pluralize(result.entities_emitted.sources, 'source', 'sources')} to{' '}
              <Typography component="code" sx={{ fontFamily: 'var(--font-mono)' }}>
                {result.gedcom_file_path}
              </Typography>
              .
            </Typography>
            <Typography variant="body2">
              Fidelity report at{' '}
              <Typography component="code" sx={{ fontFamily: 'var(--font-mono)' }}>
                {result.fidelity_report_path}
              </Typography>
              .
            </Typography>
            <Typography variant="body2">
              Commit{' '}
              <Typography component="code" sx={{ fontFamily: 'var(--font-mono)' }}>
                {result.commit_sha.slice(0, 7)}
              </Typography>
              {result.replayed && (
                <Typography component="span" variant="caption" sx={{ ml: 1 }} color="text.secondary">
                  (replayed)
                </Typography>
              )}
              .
            </Typography>
            <Typography variant="body2" color="text.secondary">
              {pluralize(result.entities_emitted.artifacts, 'artifact', 'artifacts')},{' '}
              {pluralize(result.entities_emitted.places, 'place', 'places')},{' '}
              {pluralize(result.entities_emitted.events, 'event', 'events')}{' '}
              not representable in GEDCOM 7 — see the fidelity report for details.
            </Typography>
          </Stack>
          {formatFidelitySummary(result.fidelity_summary).length > 0 && (
            <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
              {formatFidelitySummary(result.fidelity_summary).map((chip) => (
                <Chip key={chip.key} label={`${chip.label}: ${chip.count}`} size="small" variant="outlined" />
              ))}
            </Stack>
          )}
        </Box>
      )}
    </Box>
  );
}
