import {
  Box,
  Button,
  Card,
  Paper,
  Skeleton,
  Tab,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Icon, Markdown, MARKDOWN_HINT, SectionHeading } from '../../ui';
import { createNote } from '../../api/entities';
import { formatRelativeTime } from '../../ui/format-relative-time';
import { newRequestId } from '../../api/types';
import type { PersonFrontmatter } from './types';
import { Can } from '../../auth/Can';

/**
 * Story 12.3 — NotesTab.
 *
 * Parses the focal Person's body markdown for `## Note (timestamp,
 * provenance)` sections per the format `create-note.ts` writes:
 *   `\n## Note (${created_at}, ${provenanceTag})\n\n${body}\n`
 *
 * Each note renders with a provenance chip + relative-time chip +
 * citation-aware body (renderCitations handles [[type:ID|alias]] and
 * composite [[evidence:S-…#EV-…]]).
 *
 * "Add note" opens an inline TextField. Submit calls the new
 * `createNote` API wrapper, which uses HUMAN_UI_PROVENANCE_HEADERS so
 * the staged write lands in the Review queue tab.
 */

export interface NotesTabProps {
  person: PersonFrontmatter | undefined;
  body: string;
  isLoading: boolean;
}

interface ParsedNote {
  timestamp: string;
  provenance: string;
  text: string;
}

// Story 12.3 review patch — Notes parser uses split-then-parse so:
//   1. Empty-body notes don't swallow the next note's header.
//   2. Note bodies may contain any other `## `-prefixed line (including
//      ones inside fenced code blocks) without truncation.
// We split on the next `## Note (` boundary using a lookahead, then
// parse each segment's first line for timestamp + provenance and treat
// the remainder as the body. The export `__NOTE_HEADER_PATTERN` lets
// `<PersonView>` count notes with the same definition the parser uses.
export const __NOTE_HEADER_PATTERN = /^## Note \(/gm;

function parseNotes(body: string): ParsedNote[] {
  const segments = body
    .split(/(?=^## Note \()/gm)
    .filter((s) => s.startsWith('## Note ('));
  const notes: ParsedNote[] = [];
  for (const seg of segments) {
    const m = /^## Note \(([^,]+), ([^)]+)\)\n?([\s\S]*)$/.exec(seg);
    if (!m) continue;
    notes.push({
      timestamp: (m[1] ?? '').trim(),
      provenance: (m[2] ?? '').trim(),
      text: (m[3] ?? '').trim(),
    });
  }
  return notes;
}

export function countParsedNotes(body: string): number {
  return parseNotes(body).length;
}

export function NotesTab({ person, body, isLoading }: NotesTabProps) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const [mode, setMode] = useState<'write' | 'preview'>('write');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const notes = useMemo(() => parseNotes(body), [body]);

  if (isLoading || !person) {
    return (
      <Box data-testid="tab-content-notes">
        <Skeleton variant="rectangular" height={60} sx={{ mb: 2 }} />
        <Skeleton variant="rectangular" height={120} />
      </Box>
    );
  }

  async function handleSubmit() {
    if (!person || draft.trim().length === 0) return;
    setSubmitting(true);
    setError(null);
    try {
      await createNote({ target_id: person.id, body: draft.trim() }, newRequestId());
      setDraft('');
      setMode('write');
      setAdding(false);
      // Invalidate the person query so the (eventually-approved) note
      // re-renders. Also invalidate the person-scoped staged-writes so
      // the Review queue tab + banner pick up the new proposal.
      queryClient.invalidateQueries({ queryKey: ['person', person.id] });
      queryClient.invalidateQueries({ queryKey: ['staged-writes', 'by-target', person.id, 'proposed'] });
    } catch (e) {
      setError((e as Error).message ?? 'Failed to submit note');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Box data-testid="tab-content-notes">
      <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', mb: 2 }}>
        <SectionHeading flush>Notes</SectionHeading>
        {!adding && (
          <Can cap="write">
            <Button
              variant="outlined"
              startIcon={<Icon name="add" />}
              onClick={() => setAdding(true)}
              data-testid="notes-tab-add-button"
            >
              Add note
            </Button>
          </Can>
        )}
      </Box>

      {/* Add-note inline form */}
      {adding && (
        <Card variant="outlined" sx={{ p: 1.5, mb: 2 }} data-testid="notes-tab-add-form">
          <Tabs
            value={mode}
            onChange={(_e, v: 'write' | 'preview') => setMode(v)}
            aria-label="Note editor mode"
            sx={{ minHeight: 36, mb: 1, '& .MuiTab-root': { minHeight: 36, py: 0.5 } }}
          >
            <Tab value="write" label="Write" />
            <Tab value="preview" label="Preview" />
          </Tabs>
          {mode === 'write' ? (
            <TextField
              multiline
              minRows={4}
              fullWidth
              placeholder="Add a note about this person. Markdown works; cite with [[person:P-…|Otto]] or [[source:S-…]]."
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={submitting}
              helperText={MARKDOWN_HINT}
              slotProps={{ htmlInput: { 'aria-label': 'Note body' } }}
            />
          ) : (
            <Box
              data-testid="notes-tab-preview"
              sx={{ minHeight: 104, p: 1.5, border: '1px solid var(--border-1)', borderRadius: 1, bgcolor: 'var(--surface)' }}
            >
              {draft.trim() ? (
                <Markdown className="md-compact">{draft}</Markdown>
              ) : (
                <Typography variant="body2" color="text.secondary">
                  Nothing to preview yet.
                </Typography>
              )}
            </Box>
          )}
          {error && (
            <Typography variant="caption" sx={{ color: 'var(--error)', display: 'block', mt: 0.5 }}>
              {error}
            </Typography>
          )}
          <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1, mt: 1 }}>
            <Button
              size="small"
              onClick={() => {
                setAdding(false);
                setDraft('');
                setMode('write');
                setError(null);
              }}
              disabled={submitting}
            >
              Cancel
            </Button>
            <Button
              size="small"
              variant="contained"
              onClick={handleSubmit}
              disabled={submitting || draft.trim().length === 0}
              data-testid="notes-tab-submit"
            >
              {submitting ? 'Submitting…' : 'Submit'}
            </Button>
          </Box>
        </Card>
      )}

      {/* Notes feed */}
      {notes.length === 0 ? (
        <Typography variant="body2" color="text.secondary">
          No notes recorded yet. Start with the &quot;Add note&quot; button above.
        </Typography>
      ) : (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          {notes.map((note, idx) => (
            <NoteCard key={`${note.timestamp}:${idx}`} note={note} />
          ))}
        </Box>
      )}
    </Box>
  );
}

function NoteCard({ note }: { note: ParsedNote }) {
  const isAgent = note.provenance.startsWith('agent:');
  const provLabel = isAgent ? note.provenance.replace(/^agent:/, '') : 'human';
  return (
    <Paper variant="outlined" data-testid={`note-card-${note.timestamp}`} sx={{ p: 1.5 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.75 }}>
        <Box
          sx={{
            display: 'inline-flex',
            alignItems: 'center',
            px: 0.75,
            py: 0.25,
            borderRadius: 999,
            backgroundColor: isAgent ? 'var(--tertiary-90)' : 'var(--neutral-94)',
            color: isAgent ? 'var(--tertiary-30)' : 'var(--fg-2)',
            fontSize: 'var(--text-label)',
            fontFamily: isAgent ? 'var(--font-mono)' : undefined,
          }}
        >
          {provLabel}
        </Box>
        <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
          {tryFormatRelative(note.timestamp)}
        </Typography>
      </Box>
      <Markdown className="md-compact" data-testid="note-body">
        {note.text}
      </Markdown>
    </Paper>
  );
}

function tryFormatRelative(timestamp: string): string {
  try {
    return formatRelativeTime(timestamp);
  } catch {
    return timestamp;
  }
}

/**
 * The body without its `## Note (…)` sections, which the Notes tab shows on
 * their own. Notes are appended after the authored body, and a section runs
 * to the next note header (same rule as parseNotes), so everything from the
 * first note header on is notes.
 */
export function stripNoteSections(body: string): string {
  const i = body.search(/^## Note \(/m);
  return i === -1 ? body : body.slice(0, i).trimEnd();
}
