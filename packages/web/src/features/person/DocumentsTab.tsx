import { Box, Chip, Skeleton, Stack, Table, TableBody, TableCell, TableHead, TableRow, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { EntityLink, ProblemDetailsDisplay, formatDateText, useUrlState } from '../../ui';
import { ROLE_LABEL, SOURCE_ROLES, getPersonDocuments, type SourceRole } from '../../api/collections';

export const personDocumentsKey = (personId: string, role: SourceRole | null) => ['person-documents', personId, role ?? 'all'] as const;

/**
 * The sources a person wrote, received or is mentioned in (e.g. family
 * letters), by document date, with their role on each. Separate from the
 * Evidence tab: roles are not evidence.
 */
export function DocumentsTab({ personId }: { personId: string }) {
  // The role filter lives in the URL (?doc_role=…), so reload and Back keep it (docs/ui/ui-rules.md §2.1).
  const [roleParam, setRoleParam] = useUrlState<SourceRole | 'all'>('doc_role', { defaultValue: 'all', values: ['all', ...SOURCE_ROLES], history: 'replace' });
  const role = roleParam === 'all' ? null : roleParam;
  const setRole = (r: SourceRole | null) => setRoleParam(r ?? 'all');
  const q = useQuery({ queryKey: personDocumentsKey(personId, role), queryFn: ({ signal }) => getPersonDocuments(personId, role ?? undefined, { signal }) });
  if (q.isLoading) return <Skeleton variant="rectangular" height={200} />;
  if (q.isError || !q.data) return <ProblemDetailsDisplay error={q.error} />;
  const d = q.data.data;
  return (
    <Box data-testid="documents-tab">
      <ToggleButtonGroup size="small" exclusive value={role ?? 'all'} onChange={(_e, v) => v && setRole(v === 'all' ? null : (v as SourceRole))} aria-label="Role" sx={{ mb: 2 }}>
        <ToggleButton value="all">All</ToggleButton>
        {SOURCE_ROLES.map((r) => (
          <ToggleButton key={r} value={r}>
            {`${ROLE_LABEL[r]} (${d.counts[r]})`}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>
      {d.documents.length === 0 ? (
        <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
          {role ? `Not a ${ROLE_LABEL[role].toLowerCase()} on any document.` : 'No documents name this person as writer, recipient or mentioned yet.'}
        </Typography>
      ) : (
        <Table size="small" aria-label="Documents">
          <TableHead>
            <TableRow>
              <TableCell sx={{ width: 140 }}>Date</TableCell>
              <TableCell>Document</TableCell>
              <TableCell>Role</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {d.documents.map((doc) => (
              <TableRow key={doc.id} hover>
                <TableCell sx={{ whiteSpace: 'nowrap', color: doc.date ? undefined : 'var(--fg-3)' }}>{doc.date ? formatDateText(doc.date) : 'Undated'}</TableCell>
                <TableCell>
                  <EntityLink id={doc.id} displayName={doc.title} />
                </TableCell>
                <TableCell>
                  <Stack direction="row" spacing={0.5}>
                    {doc.roles.map((r) => (
                      <Chip key={r} size="small" label={ROLE_LABEL[r]} variant={r === 'mentioned' ? 'outlined' : 'filled'} />
                    ))}
                  </Stack>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Box>
  );
}
