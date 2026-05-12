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
  TextField,
} from '@mui/material';
import type { ArtifactFrontmatter } from '../person/types';
import type { ArtifactMetadataPatch } from '../../api/entities';
import { PersonPicker } from './PersonPicker';

/**
 * Story 4.1 — Artifact metadata editor.
 *
 * Mirrors `<SourceMetadataEditor>` (Story 3.4): hand-validated form, only
 * emit fields that CHANGED, server is the authoritative validator. Whitelist
 * matches the server's `update_artifact_metadata` op.
 *
 * `current_custodian_id` change semantics (story open question 2): we do
 * NOT append a custody-chain entry on change. The user makes that
 * transition explicitly through Story 4.2's chain editor when they want it
 * tracked there.
 */

const VISIBILITY_VALUES: ReadonlyArray<NonNullable<ArtifactFrontmatter['visibility']>> = [
  'private',
  'family_only',
  'public',
];

const DISPLAY_NAME_MAX_LENGTH = 1_000;
const DESCRIPTION_MAX_LENGTH = 10_000;
const ARTIFACT_TYPE_MAX_LENGTH = 200;
const TAG_MAX_LENGTH = 200;
const TAGS_MAX_COUNT = 200;
const CONDITION_NOTES_MAX_LENGTH = 10_000;

export interface ArtifactMetadataEditorProps {
  readonly artifact: ArtifactFrontmatter;
  readonly onCancel: () => void;
  readonly onSave: (patch: ArtifactMetadataPatch) => void | Promise<void>;
  readonly isSaving?: boolean;
}

export function ArtifactMetadataEditor({
  artifact,
  onCancel,
  onSave,
  isSaving = false,
}: ArtifactMetadataEditorProps) {
  const initial = useMemo(
    () => ({
      display_name: artifact.display_name,
      description: artifact.description ?? '',
      artifact_type: artifact.artifact_type ?? '',
      current_custodian_id: artifact.current_custodian_id ?? null,
      tags: artifact.tags ?? [],
      visibility: artifact.visibility,
      condition_notes: artifact.condition_notes ?? '',
    }),
    [artifact],
  );

  const [displayName, setDisplayName] = useState(initial.display_name);
  const [description, setDescription] = useState(initial.description);
  const [artifactType, setArtifactType] = useState(initial.artifact_type);
  const [custodianId, setCustodianId] = useState<string | null>(initial.current_custodian_id);
  const [tags, setTags] = useState<string[]>(initial.tags);
  const [visibility, setVisibility] = useState<typeof initial.visibility>(initial.visibility);
  const [conditionNotes, setConditionNotes] = useState(initial.condition_notes);
  const [errors, setErrors] = useState<Record<string, string>>({});

  function validate(): { ok: boolean; errors: Record<string, string> } {
    const e: Record<string, string> = {};
    if (displayName.trim().length === 0) e.display_name = 'Display name is required.';
    if (displayName.length > DISPLAY_NAME_MAX_LENGTH)
      e.display_name = `display_name must be ≤${DISPLAY_NAME_MAX_LENGTH} chars`;
    if (description.length > DESCRIPTION_MAX_LENGTH)
      e.description = `description must be ≤${DESCRIPTION_MAX_LENGTH} chars`;
    if (artifactType.length > ARTIFACT_TYPE_MAX_LENGTH)
      e.artifact_type = `artifact_type must be ≤${ARTIFACT_TYPE_MAX_LENGTH} chars`;
    if (tags.length > TAGS_MAX_COUNT) e.tags = `too many tags (max ${TAGS_MAX_COUNT})`;
    for (const t of tags) {
      if (t.length === 0 || t.length > TAG_MAX_LENGTH) {
        e.tags = `each tag must be a non-empty string ≤${TAG_MAX_LENGTH} chars`;
        break;
      }
    }
    if (conditionNotes.length > CONDITION_NOTES_MAX_LENGTH)
      e.condition_notes = `condition_notes must be ≤${CONDITION_NOTES_MAX_LENGTH} chars`;
    return { ok: Object.keys(e).length === 0, errors: e };
  }

  function buildPatch(): ArtifactMetadataPatch {
    const patch: ArtifactMetadataPatch = {};
    const trim = (s: string): string => s.trim();
    if (trim(displayName) !== trim(initial.display_name)) patch.display_name = trim(displayName);
    if (trim(description) !== trim(initial.description)) patch.description = trim(description);
    if (trim(artifactType) !== trim(initial.artifact_type))
      patch.artifact_type = trim(artifactType);
    if (custodianId !== initial.current_custodian_id) {
      // current_custodian_id is required at the server boundary for create,
      // but the server's update validator only requires the PATTERN when
      // present. Don't emit null — let the server keep the previous value.
      if (custodianId !== null) patch.current_custodian_id = custodianId;
    }
    if (visibility !== initial.visibility) patch.visibility = visibility;
    if (trim(conditionNotes) !== trim(initial.condition_notes))
      patch.condition_notes = trim(conditionNotes);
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
      aria-label="edit artifact metadata"
      onKeyDown={handleKeyDown}
      sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}
    >
      <TextField
        label="Display name"
        value={displayName}
        onChange={(e) => setDisplayName(e.target.value)}
        error={!!errors.display_name}
        helperText={errors.display_name ?? 'A short name for the artifact.'}
        required
        fullWidth
      />
      <TextField
        label="Description"
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        error={!!errors.description}
        helperText={errors.description ?? 'Physical characteristics, inscriptions, distinguishing features.'}
        multiline
        minRows={3}
        fullWidth
      />
      <TextField
        label="Artifact type"
        value={artifactType}
        onChange={(e) => setArtifactType(e.target.value)}
        error={!!errors.artifact_type}
        helperText={errors.artifact_type ?? 'e.g., medal, bible, photograph, letter, jewelry.'}
        fullWidth
      />
      <PersonPicker
        label="Current custodian"
        value={custodianId}
        onChange={setCustodianId}
        helperText="The Person who currently holds this artifact."
      />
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
            helperText={errors.tags ?? 'Press Enter to add. Removing a tag here removes it from the Artifact.'}
          />
        )}
      />
      <FormControl>
        <FormLabel id="artifact-visibility-label">Visibility</FormLabel>
        <RadioGroup
          row
          aria-labelledby="artifact-visibility-label"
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
      <TextField
        label="Condition notes"
        value={conditionNotes}
        onChange={(e) => setConditionNotes(e.target.value)}
        error={!!errors.condition_notes}
        helperText={errors.condition_notes ?? 'Current physical condition; damage; conservation history.'}
        multiline
        minRows={3}
        fullWidth
      />

      <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
        <Button onClick={onCancel} disabled={isSaving} aria-label="cancel artifact metadata edit">
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={() => void handleSave()}
          disabled={isSaving}
          aria-label="save artifact metadata"
        >
          Save (⌘↵)
        </Button>
      </Stack>
    </Box>
  );
}
