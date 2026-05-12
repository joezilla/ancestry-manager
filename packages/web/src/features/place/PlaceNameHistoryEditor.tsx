import { useMemo, useState } from 'react';
import {
  Box,
  Button,
  IconButton,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { DateInput, Icon } from '../../ui';
import type {
  PlaceNameEntry,
  PlaceHierarchyEntry,
  DateValue,
} from '../person/types';
import type { PlaceMetadataPatch } from '../../api/entities';

/**
 * Story 5.1 — combined editor for `names[]` and `hierarchy[]`.
 *
 * Renders both arrays as editable lists with per-row add/remove. Each row's
 * `from` and `to` use `<DateInput>` (Story 5.2). Hierarchy rows take a raw
 * `parent_id` text input — full Place-picker autocomplete is deferred to a
 * polish story (Story 8.1 search ships the underlying query infrastructure).
 *
 * The component is controlled: the parent passes initial values, the editor
 * tracks local working state, and the parent's `onSave` receives the
 * resulting `PlaceMetadataPatch`. The parent owns the staged-write
 * dispatch.
 */

export interface PlaceNameHistoryEditorProps {
  readonly initialDisplayName: string;
  readonly initialNames: PlaceNameEntry[];
  readonly initialHierarchy: PlaceHierarchyEntry[];
  readonly onCancel: () => void;
  readonly onSave: (patch: PlaceMetadataPatch) => void | Promise<void>;
  readonly isSaving?: boolean;
}

function emptyName(): PlaceNameEntry {
  return { name: '' };
}
function emptyHierarchyEntry(): PlaceHierarchyEntry {
  return { parent_id: '' };
}

const PLACE_ID_PATTERN = /^PL-[0-9A-HJKMNP-TV-Z]{26}$/;

export function PlaceNameHistoryEditor({
  initialDisplayName,
  initialNames,
  initialHierarchy,
  onCancel,
  onSave,
  isSaving = false,
}: PlaceNameHistoryEditorProps) {
  const [displayName, setDisplayName] = useState(initialDisplayName);
  const [names, setNames] = useState<PlaceNameEntry[]>(initialNames);
  const [hierarchy, setHierarchy] = useState<PlaceHierarchyEntry[]>(initialHierarchy);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // tsconfig has `exactOptionalPropertyTypes: true`, so a plain
  // `Partial<PlaceNameEntry>` cannot carry `from: undefined` to mean
  // "clear this field". Widen the patch type and explicitly delete keys
  // when the caller passes `undefined`.
  type NameEntryPatch = { [K in keyof PlaceNameEntry]?: PlaceNameEntry[K] | undefined };
  type HierarchyEntryPatch = {
    [K in keyof PlaceHierarchyEntry]?: PlaceHierarchyEntry[K] | undefined;
  };

  function applyPatch<T extends Record<string, unknown>>(
    entry: T,
    patch: Record<string, unknown>,
  ): T {
    const merged = { ...entry } as Record<string, unknown>;
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete merged[k];
      else merged[k] = v;
    }
    return merged as T;
  }

  function updateName(idx: number, patch: NameEntryPatch): void {
    setNames((prev) =>
      prev.map((n, i) =>
        i === idx ? applyPatch(n as unknown as Record<string, unknown>, patch as Record<string, unknown>) as unknown as PlaceNameEntry : n,
      ),
    );
  }
  function removeName(idx: number): void {
    setNames((prev) => prev.filter((_, i) => i !== idx));
  }
  function addName(): void {
    setNames((prev) => [...prev, emptyName()]);
  }
  function updateHierarchy(idx: number, patch: HierarchyEntryPatch): void {
    setHierarchy((prev) =>
      prev.map((h, i) =>
        i === idx
          ? (applyPatch(h as unknown as Record<string, unknown>, patch as Record<string, unknown>) as unknown as PlaceHierarchyEntry)
          : h,
      ),
    );
  }
  function removeHierarchy(idx: number): void {
    setHierarchy((prev) => prev.filter((_, i) => i !== idx));
  }
  function addHierarchy(): void {
    setHierarchy((prev) => [...prev, emptyHierarchyEntry()]);
  }

  const isDirty = useMemo(() => {
    if (displayName.trim() !== initialDisplayName.trim()) return true;
    if (names.length !== initialNames.length) return true;
    if (hierarchy.length !== initialHierarchy.length) return true;
    for (let i = 0; i < names.length; i += 1) {
      if (JSON.stringify(names[i]) !== JSON.stringify(initialNames[i])) return true;
    }
    for (let i = 0; i < hierarchy.length; i += 1) {
      if (JSON.stringify(hierarchy[i]) !== JSON.stringify(initialHierarchy[i])) return true;
    }
    return false;
  }, [displayName, names, hierarchy, initialDisplayName, initialNames, initialHierarchy]);

  function validate(): { ok: boolean; errors: Record<string, string> } {
    const e: Record<string, string> = {};
    if (displayName.trim().length === 0) {
      e.displayName = 'Display name is required and must contain non-whitespace characters';
    }
    for (let i = 0; i < names.length; i += 1) {
      if (names[i]!.name.trim().length === 0) {
        e[`names_${i}`] = `Name #${i + 1} requires non-whitespace content`;
      }
    }
    for (let i = 0; i < hierarchy.length; i += 1) {
      if (!PLACE_ID_PATTERN.test(hierarchy[i]!.parent_id)) {
        e[`hierarchy_${i}`] = `Parent #${i + 1} must be a Place ID (PL-<ULID>)`;
      }
    }
    return { ok: Object.keys(e).length === 0, errors: e };
  }

  async function handleSave(): Promise<void> {
    const result = validate();
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    const patch: PlaceMetadataPatch = {};
    if (displayName.trim() !== initialDisplayName.trim()) patch.display_name = displayName.trim();
    // Replace semantics on arrays — emit the full new array if changed.
    if (JSON.stringify(names) !== JSON.stringify(initialNames)) patch.names = names;
    if (JSON.stringify(hierarchy) !== JSON.stringify(initialHierarchy)) patch.hierarchy = hierarchy;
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
      aria-label="edit place metadata"
      onKeyDown={handleKeyDown}
      sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}
    >
      <TextField
        label="Display name"
        value={displayName}
        onChange={(e) => setDisplayName(e.target.value)}
        error={!!errors.displayName}
        helperText={errors.displayName ?? 'Canonical display name — present-day if applicable.'}
        required
        fullWidth
      />

      <Box>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 1 }}>
          <Typography variant="h6" component="h3" sx={{ flexGrow: 1 }}>
            Name history
          </Typography>
          <Button
            size="small"
            onClick={addName}
            disabled={isSaving}
            startIcon={<Icon name="add" style={{ fontSize: '1rem' }} />}
            aria-label="add name history entry"
          >
            Add name
          </Button>
        </Stack>
        {names.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic' }}>
            No name history recorded. Add an entry to record this place's contemporaneous names.
          </Typography>
        )}
        <Stack spacing={2}>
          {names.map((entry, idx) => (
            <Box
              key={idx}
              data-name-row={idx}
              sx={{
                p: 1.5,
                border: '1px solid var(--border-1)',
                borderRadius: 'var(--radius-md, 12px)',
                background: 'var(--surface)',
              }}
            >
              <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
                <TextField
                  label={`Name #${idx + 1}`}
                  value={entry.name}
                  onChange={(ev) => updateName(idx, { name: ev.target.value })}
                  error={!!errors[`names_${idx}`]}
                  helperText={errors[`names_${idx}`]}
                  fullWidth
                  size="small"
                />
                <TextField
                  label="Language (BCP-47)"
                  value={entry.language ?? ''}
                  onChange={(ev) => updateName(idx, { language: ev.target.value || undefined })}
                  placeholder="e.g., de, pl, ru"
                  size="small"
                  sx={{ width: 160 }}
                />
                <IconButton
                  onClick={() => removeName(idx)}
                  disabled={isSaving}
                  aria-label={`remove name #${idx + 1}`}
                  size="small"
                  sx={{ mt: 1 }}
                >
                  <Icon name="delete" />
                </IconButton>
              </Stack>
              <Stack direction="row" spacing={2} sx={{ mt: 2 }}>
                <Box sx={{ flex: 1 }}>
                  <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.5 }}>
                    From (start of validity)
                  </Typography>
                  <DateInput
                    label=""
                    value={(entry.from as DateValue | undefined) ?? null}
                    onChange={(next) => updateName(idx, { from: next === null ? undefined : next })}
                  />
                </Box>
                <Box sx={{ flex: 1 }}>
                  <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.5 }}>
                    To (end of validity)
                  </Typography>
                  <DateInput
                    label=""
                    value={(entry.to as DateValue | undefined) ?? null}
                    onChange={(next) => updateName(idx, { to: next === null ? undefined : next })}
                  />
                </Box>
              </Stack>
            </Box>
          ))}
        </Stack>
      </Box>

      <Box>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', mb: 1 }}>
          <Typography variant="h6" component="h3" sx={{ flexGrow: 1 }}>
            Hierarchy (parent places)
          </Typography>
          <Button
            size="small"
            onClick={addHierarchy}
            disabled={isSaving}
            startIcon={<Icon name="add" style={{ fontSize: '1rem' }} />}
            aria-label="add hierarchy entry"
          >
            Add parent
          </Button>
        </Stack>
        {hierarchy.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic' }}>
            No parent places recorded.
          </Typography>
        )}
        <Stack spacing={2}>
          {hierarchy.map((entry, idx) => (
            <Box
              key={idx}
              data-hierarchy-row={idx}
              sx={{
                p: 1.5,
                border: '1px solid var(--border-1)',
                borderRadius: 'var(--radius-md, 12px)',
                background: 'var(--surface)',
              }}
            >
              <Stack direction="row" spacing={1} sx={{ alignItems: 'flex-start' }}>
                <TextField
                  label={`Parent place ID #${idx + 1}`}
                  value={entry.parent_id}
                  onChange={(ev) => updateHierarchy(idx, { parent_id: ev.target.value.trim() })}
                  error={!!errors[`hierarchy_${idx}`]}
                  helperText={errors[`hierarchy_${idx}`] ?? 'Paste a PL-<ULID> for the parent Place.'}
                  placeholder="PL-01HX…"
                  fullWidth
                  size="small"
                  slotProps={{ input: { sx: { fontFamily: 'var(--font-mono)' } } }}
                />
                <IconButton
                  onClick={() => removeHierarchy(idx)}
                  disabled={isSaving}
                  aria-label={`remove hierarchy #${idx + 1}`}
                  size="small"
                  sx={{ mt: 1 }}
                >
                  <Icon name="delete" />
                </IconButton>
              </Stack>
              <Stack direction="row" spacing={2} sx={{ mt: 2 }}>
                <Box sx={{ flex: 1 }}>
                  <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.5 }}>
                    From
                  </Typography>
                  <DateInput
                    label=""
                    value={(entry.from as DateValue | undefined) ?? null}
                    onChange={(next) => updateHierarchy(idx, { from: next === null ? undefined : next })}
                  />
                </Box>
                <Box sx={{ flex: 1 }}>
                  <Typography variant="caption" color="text.secondary" component="div" sx={{ mb: 0.5 }}>
                    To
                  </Typography>
                  <DateInput
                    label=""
                    value={(entry.to as DateValue | undefined) ?? null}
                    onChange={(next) => updateHierarchy(idx, { to: next === null ? undefined : next })}
                  />
                </Box>
              </Stack>
            </Box>
          ))}
        </Stack>
      </Box>

      <Stack direction="row" spacing={1} sx={{ justifyContent: 'flex-end' }}>
        <Button onClick={onCancel} disabled={isSaving} aria-label="cancel place edit">
          Cancel
        </Button>
        <Button
          variant="contained"
          onClick={() => void handleSave()}
          disabled={isSaving || !isDirty}
          aria-label="save place metadata"
        >
          Save (⌘↵)
        </Button>
      </Stack>
    </Box>
  );
}
