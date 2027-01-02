import { Alert, Box, Button, Chip, IconButton, MenuItem, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from '../../ui/Link';
import { DateValueEditor, EntityLink, Icon, PersonPicker, SectionHeading, formatDateText } from '../../ui';
import {
  ROLE_LABEL,
  SOURCE_ROLES,
  getSourcePeople,
  listCollections,
  setDocumentDate,
  updateCollectionItems,
  updateSourcePeople,
  type SourceRole,
} from '../../api/collections';
import type { DateValue } from '../person/types';
import { Can } from '../../auth/Can';
import { useCan } from '../../auth/use-can';

/** A chip's remove button with a name screen readers can announce. */
function RemoveIcon({ label, ...rest }: { label: string } & Record<string, unknown>) {
  return (
    <span role="button" aria-label={label} {...rest}>
      <Icon name="cancel" />
    </span>
  );
}

/**
 * A source's document date (when it was written), the people on it by role
 * (writer, recipient, mentioned) and the collections it is in. Roles are
 * separate from evidence. Your own edits apply at once.
 */
export function SourcePeoplePanel({ sourceId }: { sourceId: string }) {
  const qc = useQueryClient();
  const canWrite = useCan('write');
  const q = useQuery({ queryKey: ['source-people', sourceId], queryFn: ({ signal }) => getSourcePeople(sourceId, { signal }) });
  const [person, setPerson] = useState<string | null>(null);
  const [role, setRole] = useState<SourceRole>('writer');
  const [editingDate, setEditingDate] = useState(false);
  const [date, setDate] = useState<DateValue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const collections = useQuery({ queryKey: ['collections'], queryFn: ({ signal }) => listCollections({ signal }), enabled: canWrite });

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await Promise.all([qc.invalidateQueries({ queryKey: ['source-people', sourceId] }), qc.invalidateQueries({ queryKey: ['collections'] }), qc.invalidateQueries({ queryKey: ['person-documents'] })]);
    } catch (e) {
      setError((e as Error).message || 'Could not save');
    } finally {
      setBusy(false);
    }
  };

  const d = q.data?.data;
  // Nothing to show until a well-formed answer arrives (an older server has no such route).
  if (!d || !Array.isArray(d.people) || !Array.isArray(d.collections)) return null;
  const inCollections = new Set(d.collections.map((c) => c.id));

  return (
    <Box component="section" aria-labelledby="source-people-heading" sx={{ mt: 3 }} data-testid="source-people-panel">
      <SectionHeading id="source-people-heading">People and collections</SectionHeading>
      {error && (
        <Alert severity="error" onClose={() => setError(null)} sx={{ mb: 1 }}>
          {error}
        </Alert>
      )}

      <Box sx={{ mb: 2 }}>
        <Typography variant="overline" component="div">
          Written
        </Typography>
        {editingDate ? (
          <Stack spacing={1}>
            <DateValueEditor value={date} onChange={setDate} size="small" />
            <Stack direction="row" spacing={1}>
              <Button size="small" variant="contained" disabled={busy || !date} onClick={() => void run(() => setDocumentDate(sourceId, date)).then(() => setEditingDate(false))}>
                Save
              </Button>
              {d.document_date != null && (
                <Button size="small" disabled={busy} onClick={() => void run(() => setDocumentDate(sourceId, null)).then(() => setEditingDate(false))}>
                  Clear
                </Button>
              )}
              <Button size="small" onClick={() => setEditingDate(false)}>
                Cancel
              </Button>
            </Stack>
          </Stack>
        ) : (
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <Typography variant="body2" data-testid="source-document-date">
              {d.date ? formatDateText(d.date) : 'Not dated'}
            </Typography>
            <Can cap="write">
              <Tooltip title="When the document was written (collections sort by it)">
                <IconButton
                  size="small"
                  aria-label="Edit the document date"
                  onClick={() => {
                    setDate((d.document_date as DateValue | null) ?? null);
                    setEditingDate(true);
                  }}
                >
                  <Icon name="edit" />
                </IconButton>
              </Tooltip>
            </Can>
          </Stack>
        )}
      </Box>

      {SOURCE_ROLES.map((r) => {
        const people = d.people.filter((p) => p.role === r);
        if (!people.length && !canWrite) return null;
        return (
          <Box key={r} sx={{ mb: 1.5 }}>
            <Typography variant="overline" component="div">
              {ROLE_LABEL[r]}
            </Typography>
            {people.length === 0 ? (
              <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
                Nobody yet
              </Typography>
            ) : (
              <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap' }} aria-label={`${ROLE_LABEL[r]}s`}>
                {people.map((p) => (
                  <Chip
                    key={p.person_id}
                    size="small"
                    label={<EntityLink id={p.person_id} displayName={p.display_name} tone="inherit" />}
                    {...(canWrite
                      ? {
                          onDelete: () => void run(() => updateSourcePeople({ source_id: sourceId, remove: [{ person_id: p.person_id, role: r }] })),
                          deleteIcon: <RemoveIcon label={`Remove ${p.display_name ?? p.person_id} as ${ROLE_LABEL[r].toLowerCase()}`} />,
                        }
                      : {})}
                  />
                ))}
              </Stack>
            )}
          </Box>
        );
      })}

      <Can cap="write">
        <Stack spacing={1} sx={{ mb: 2 }}>
          <PersonPicker value={person} onChange={setPerson} placeholder="Add a person…" />
          <Stack direction="row" spacing={1}>
            <TextField select size="small" label="Role" value={role} onChange={(e) => setRole(e.target.value as SourceRole)} sx={{ minWidth: 140 }}>
              {SOURCE_ROLES.map((r) => (
                <MenuItem key={r} value={r}>
                  {ROLE_LABEL[r]}
                </MenuItem>
              ))}
            </TextField>
            <Button
              variant="outlined"
              disabled={busy || !person}
              onClick={() =>
                void run(() => updateSourcePeople({ source_id: sourceId, add: [{ person_id: person!, role }] })).then(() => setPerson(null))
              }
            >
              Add
            </Button>
          </Stack>
        </Stack>
      </Can>

      <Typography variant="overline" component="div">
        Collections
      </Typography>
      {d.collections.length === 0 ? (
        <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
          In no collection
        </Typography>
      ) : (
        <Stack direction="row" spacing={0.5} useFlexGap sx={{ flexWrap: 'wrap', mb: 1 }}>
          {d.collections.map((c) => (
            <Chip
              key={c.id}
              size="small"
              icon={<Icon name="folder_special" />}
              label={c.title}
              component={Link}
              to={`/collections/${c.id}`}
              clickable
              {...(canWrite
                ? {
                    onDelete: () => void run(() => updateCollectionItems({ collection_id: c.id, remove_sources: [sourceId] })),
                    deleteIcon: <RemoveIcon label={`Remove from ${c.title}`} />,
                  }
                : {})}
            />
          ))}
        </Stack>
      )}
      <Can cap="write">
        <TextField
          select
          size="small"
          label="Add to collection"
          value=""
          onChange={(e) => e.target.value && void run(() => updateCollectionItems({ collection_id: e.target.value, add_sources: [sourceId] }))}
          sx={{ minWidth: 220, mt: 1 }}
          disabled={busy || !(collections.data?.data.collections ?? []).some((c) => !inCollections.has(c.id))}
        >
          {(collections.data?.data.collections ?? [])
            .filter((c) => !inCollections.has(c.id))
            .map((c) => (
              <MenuItem key={c.id} value={c.id}>
                {c.title}
              </MenuItem>
            ))}
        </TextField>
      </Can>
    </Box>
  );
}
