import { useMemo, useState } from 'react';
import {
  Autocomplete,
  Box,
  Button,
  FormControl,
  FormControlLabel,
  FormHelperText,
  FormLabel,
  Radio,
  RadioGroup,
  Stack,
  Switch,
  TextField,
} from '@mui/material';
import type { SourceFrontmatter } from '../person/types';
import type { SourceMetadataPatch } from '../../api/entities';

/**
 * Story 3.4 — Source metadata editor.
 *
 * Inline edit form for Source frontmatter. Renders all editable fields per
 * the server op's whitelist (`update_source_metadata`'s EDITABLE_FIELDS).
 * On save the parent stages an `update_source_metadata` write; the user
 * approves the staged write via PendingReviewChip.
 *
 * **Why no `json-schema-to-zod` (story open question 1)**:
 * Adding a runtime schema-to-zod transformer ships ~10 KB and adds a new
 * dependency for a one-form use case. Instead, this editor hand-validates
 * the eight editable fields with the same rules the server op enforces.
 * The server is the authoritative validator (FR60 — no silent autocorrect);
 * the client-side rules only short-circuit obvious mistakes before staging.
 * A future story can replace this with derived Zod schemas when more
 * surfaces share the pattern.
 *
 * **DateValue picker (story open question 2)**:
 * Not built into this form yet — Story 5.2 ships the shared `<DateInput>`
 * primitive. Until then, `date_published` is omitted from the form. The
 * field stays editable through future stories.
 *
 * **Tag merge semantics (story open question 3)**:
 * REPLACE — the form's tag array is authoritative; if the user removes a
 * tag from the chip list, the saved value reflects the removal. Server's
 * merge logic honors this (see update-source-metadata.ts apply()).
 */

const VISIBILITY_VALUES: ReadonlyArray<NonNullable<SourceFrontmatter['visibility']>> = [
  'private',
  'family_only',
  'public',
];

const TITLE_MAX_LENGTH = 1_000;
const FREE_TEXT_MAX_LENGTH = 2_000;
const TAG_MAX_LENGTH = 200;
const TAGS_MAX_COUNT = 200;

export interface SourceMetadataEditorProps {
  readonly source: SourceFrontmatter;
  readonly onCancel: () => void;
  readonly onSave: (patch: SourceMetadataPatch) => void | Promise<void>;
  readonly isSaving?: boolean;
}

export function SourceMetadataEditor({
  source,
  onCancel,
  onSave,
  isSaving = false,
}: SourceMetadataEditorProps) {
  const initial = useMemo(
    () => ({
      title: source.title ?? '',
      source_type: source.source_type ?? '',
      author: source.author ?? '',
      repository: source.repository ?? '',
      external_image_url: source.external_image_url ?? '',
      tags: source.tags ?? [],
      visibility: source.visibility,
      retained_without_transcription: Boolean(source.retained_without_transcription),
    }),
    [source],
  );

  const [title, setTitle] = useState(initial.title);
  const [sourceType, setSourceType] = useState(initial.source_type);
  const [author, setAuthor] = useState(initial.author);
  const [repository, setRepository] = useState(initial.repository);
  const [externalImageUrl, setExternalImageUrl] = useState(initial.external_image_url);
  const [tags, setTags] = useState<string[]>(initial.tags);
  const [visibility, setVisibility] = useState<typeof initial.visibility>(initial.visibility);
  const [retained, setRetained] = useState(initial.retained_without_transcription);
  const [errors, setErrors] = useState<Record<string, string>>({});

  function validate(): { ok: boolean; errors: Record<string, string> } {
    const e: Record<string, string> = {};
    if (title.length > TITLE_MAX_LENGTH) e.title = `title must be ≤${TITLE_MAX_LENGTH} chars`;
    if (sourceType.length > TITLE_MAX_LENGTH) e.source_type = 'source type is too long';
    if (author.length > FREE_TEXT_MAX_LENGTH) e.author = 'author is too long';
    if (repository.length > FREE_TEXT_MAX_LENGTH) e.repository = 'repository is too long';
    if (externalImageUrl.length > FREE_TEXT_MAX_LENGTH)
      e.external_image_url = 'image URL is too long';
    if (tags.length > TAGS_MAX_COUNT) e.tags = `too many tags (max ${TAGS_MAX_COUNT})`;
    for (const t of tags) {
      if (t.length === 0 || t.length > TAG_MAX_LENGTH) {
        e.tags = `each tag must be a non-empty string ≤${TAG_MAX_LENGTH} chars`;
        break;
      }
    }
    return { ok: Object.keys(e).length === 0, errors: e };
  }

  function buildPatch(): SourceMetadataPatch {
    // Only emit fields that CHANGED. The server rejects empty patches, so
    // saving an untouched form is a no-op caught at the boundary.
    const patch: SourceMetadataPatch = {};
    const trim = (s: string): string => s.trim();
    if (trim(title) !== trim(initial.title)) patch.title = trim(title);
    if (trim(sourceType) !== trim(initial.source_type)) patch.source_type = trim(sourceType);
    if (trim(author) !== trim(initial.author)) patch.author = trim(author);
    if (trim(repository) !== trim(initial.repository)) patch.repository = trim(repository);
    if (trim(externalImageUrl) !== trim(initial.external_image_url))
      patch.external_image_url = trim(externalImageUrl);
    if (visibility !== initial.visibility) patch.visibility = visibility;
    if (retained !== initial.retained_without_transcription)
      patch.retained_without_transcription = retained;
    if (tags.length !== initial.tags.length || tags.some((t, i) => t !== initial.tags[i])) {
      patch.tags = tags.map((t) => t.trim()).filter((t) => t.length > 0);
    }
    return patch;
  }

  async function handleSave(): Promise<void> {
    const result = validate();
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    const patch = buildPatch();
    if (Object.keys(patch).length === 0) {
      // Nothing changed — just exit edit mode.
      onCancel();
      return;
    }
    await onSave(patch);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void handleSave();
    }
  }

  return (
    <Box
      role="form"
      aria-label="edit source metadata"
      onKeyDown={handleKeyDown}
      sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}
    >
      <TextField
        label="Title"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        error={!!errors.title}
        helperText={errors.title ?? 'Display title for this Source. Leave blank for "Untitled".'}
        fullWidth
      />
      <TextField
        label="Source type"
        value={sourceType}
        onChange={(e) => setSourceType(e.target.value)}
        error={!!errors.source_type}
        helperText={errors.source_type ?? 'e.g., census, baptismal_record, newspaper, letter, photograph.'}
        fullWidth
      />
      <TextField
        label="Author"
        value={author}
        onChange={(e) => setAuthor(e.target.value)}
        error={!!errors.author}
        helperText={errors.author ?? 'Recorder, photographer, or creating institution.'}
        fullWidth
      />
      <TextField
        label="Repository"
        value={repository}
        onChange={(e) => setRepository(e.target.value)}
        error={!!errors.repository}
        helperText={
          errors.repository ?? 'Where this Source physically or digitally lives (archive, URL).'
        }
        fullWidth
      />
      <TextField
        label="External image URL"
        value={externalImageUrl}
        onChange={(e) => setExternalImageUrl(e.target.value)}
        error={!!errors.external_image_url}
        helperText={
          errors.external_image_url ??
          'Optional — URL of an externally-hosted image (e.g., Ancestry-hosted).'
        }
        fullWidth
      />
      {/* MUI v9's Autocomplete generics are finicky with `renderTags` —
          rely on the default tag rendering (filled chips) instead of
          customizing to outlined. Function fine; visual nit, deferred. */}
      <Autocomplete
        multiple
        freeSolo
        options={[] as string[]}
        value={tags}
        onChange={(_e, next) => setTags(next as string[])}
        renderInput={(params) => (
          <TextField
            {...params}
            label="Tags"
            error={!!errors.tags}
            helperText={
              errors.tags ?? 'Press Enter to add. Removing a tag here removes it from the Source.'
            }
          />
        )}
      />
      <FormControl>
        <FormLabel id="visibility-label">Visibility</FormLabel>
        <RadioGroup
          row
          aria-labelledby="visibility-label"
          value={visibility}
          onChange={(_e, v) => setVisibility(v as typeof visibility)}
        >
          {VISIBILITY_VALUES.map((v) => (
            <FormControlLabel key={v} value={v} control={<Radio />} label={v.replace('_', ' ')} />
          ))}
        </RadioGroup>
        <FormHelperText>
          Visibility is in the data model from MVP day one; the UI does not enforce it yet
          (post-MVP year 1 share-link surface).
        </FormHelperText>
      </FormControl>
      <FormControlLabel
        control={
          <Switch
            checked={retained}
            onChange={(_e, v) => setRetained(v)}
            slotProps={{ input: { 'aria-label': 'retain without transcription' } }}
          />
        }
        label="Retain without transcription"
      />
      <FormHelperText sx={{ mt: -1 }}>
        Mark this Source as intentionally kept without a transcription — distinguishes "curated"
        from "abandoned".
      </FormHelperText>

      <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
        <Button onClick={onCancel} disabled={isSaving} aria-label="cancel metadata edit">
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={() => void handleSave()}
          disabled={isSaving}
          aria-label="save metadata"
        >
          Save (⌘↵)
        </Button>
      </Stack>
    </Box>
  );
}
