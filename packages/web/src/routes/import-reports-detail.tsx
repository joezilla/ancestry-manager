import { useParams } from 'react-router';
import { Typography } from '@mui/material';

/**
 * Story 3.5.5 placeholder. The fidelity-report viewer renders the structured
 * markdown report produced by `core/gedcom/fidelity-report.ts` (Story 1.7).
 * Full surface ships alongside the Import wizard.
 */
export default function ImportReportsDetail() {
  const { date } = useParams<{ date: string }>();
  return (
    <>
      <Typography variant="h4" component="h2" gutterBottom>
        Import report — {date}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        Placeholder for the GEDCOM import fidelity report viewer. Renders the
        structured markdown report from `reports/gedcom-import-&lt;date&gt;.md`
        in the data repo. Full implementation arrives with the Import wizard.
      </Typography>
    </>
  );
}
