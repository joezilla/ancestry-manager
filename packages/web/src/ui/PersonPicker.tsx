import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Autocomplete,
  Avatar,
  Box,
  Button,
  Skeleton,
  TextField,
  Typography,
} from '@mui/material';
import { searchEntities, type SearchHit } from '../api/search';
import { usePersonLifespan } from '../features/person/use-person-lifespan';
import { usePersonName } from '../features/source/use-person-name';
import { Icon } from './Icon';

/**
 * Story 12.6 AC4 — `<PersonPicker>`: searchable combobox for selecting
 * another Person by name/lifespan.
 *
 * Uses Story 8.1's `/api/search` FTS5 endpoint (the only existing full-text
 * search surface) and filters hits client-side to `type === 'person'`. The
 * `exclude` prop drops the focal person (or any other ids) from the
 * candidate list so a curator can't accidentally create a self-relation
 * (rejected server-side per Story 12.4 anyway, but caught earlier here).
 *
 * Two visual states:
 *   1. **Selected** — green-tinted pill (--primary-95 bg, --primary-70 border)
 *      with avatar + display name + lifespan + "Change" button. Mirrors the
 *      `.pp-row` styling from `profile-rel-edit.css`. Clicking Change clears
 *      the selection and re-opens the combobox.
 *   2. **Empty** — MUI Autocomplete combobox with debounced search (300ms);
 *      each candidate row shows avatar + name + lifespan.
 *
 * Free-typed text without a selection is REJECTED (unlike PlaceEditor,
 * which accepts free-text `place_text`). Relations require a valid Person
 * ID — there is no equivalent `person_text` field.
 */

const SEARCH_DEBOUNCE_MS = 300;
const PERSON_HIT_LIMIT = 30;

export interface PersonPickerProps {
  value: string | null;
  onChange: (next: string | null) => void;
  /** Person ids to drop from candidate results (e.g., the focal person). */
  exclude?: string[];
  placeholder?: string;
  disabled?: boolean;
  /** Story 29.8 — the field's label (default "Linked person"). */
  label?: string;
}

const EMPTY_EXCLUDE: readonly string[] = Object.freeze([]);

export function PersonPicker({
  value,
  onChange,
  exclude,
  placeholder = 'Search by name or year…',
  disabled = false,
  label = 'Linked person',
}: PersonPickerProps) {
  const [inputValue, setInputValue] = useState('');
  const [options, setOptions] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Resolve the bound person's name + lifespan via the shared cache hooks.
  const boundName = usePersonName(value ?? undefined);
  const boundLifespan = usePersonLifespan(value ?? undefined);

  // Memoize excludeSet against a STABLE reference when prop is omitted so
  // the search effect doesn't re-fire infinitely (default `exclude = []`
  // creates a new array each render).
  const effectiveExclude = exclude ?? EMPTY_EXCLUDE;
  const excludeSet = useMemo(() => new Set(effectiveExclude), [effectiveExclude]);

  // Debounced search effect. Guard the early-return setState calls to only
  // fire when the value actually changes — calling setOptions([]) with a
  // fresh empty array every render would trigger an infinite re-render.
  //
  // Review patches:
  //   MED-P11: assign abortRef synchronously BEFORE await + track
  //     per-request id so a stale earlier response can't overwrite newer
  //     results.
  //   MED-P12: discriminate AbortError in the catch block so an aborted
  //     fetch doesn't clobber options with "No people match".
  useEffect(() => {
    if (value !== null) {
      setOptions((prev) => (prev.length === 0 ? prev : []));
      setLoading((prev) => (prev ? false : prev));
      return;
    }
    if (inputValue.trim().length === 0) {
      setOptions((prev) => (prev.length === 0 ? prev : []));
      setLoading((prev) => (prev ? false : prev));
      return;
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    debounceRef.current = setTimeout(async () => {
      try {
        const result = await searchEntities(
          { text: inputValue, limit: PERSON_HIT_LIMIT },
          { signal: controller.signal },
        );
        // Stale-response guard: if a newer search has started, drop us.
        if (abortRef.current !== controller) return;
        const personHits = result.data.hits.filter(
          (h) => h.type === 'person' && !excludeSet.has(h.id),
        );
        setOptions(personHits);
        setLoading(false);
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (abortRef.current !== controller) return;
        setOptions([]);
        setLoading(false);
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      if (abortRef.current) abortRef.current.abort();
    };
  }, [inputValue, value, excludeSet]);

  function handleClear() {
    onChange(null);
    setInputValue('');
  }

  function handleSelectHit(_e: React.SyntheticEvent, hit: SearchHit | string | null) {
    if (hit === null || typeof hit === 'string') return;
    if (excludeSet.has(hit.id)) return;
    onChange(hit.id);
    setInputValue('');
    setOptions([]);
  }

  // Bound state — green-tinted pill with Change button.
  if (value !== null) {
    // Review patch (LOW-P27): while the name resolution is in flight,
    // boundName is null and computeInitials(ulid) returns 'P' (the prefix
    // char), which is identical for every pending pill. Render a skeleton
    // until the name resolves.
    const nameResolved = boundName !== null;
    const initials = nameResolved ? computeInitials(boundName) : '?';
    const lifespan = boundLifespan ?? '';
    return (
      <Box
        data-testid="person-picker-bound"
        data-person-id={value}
        sx={{
          display: 'grid',
          gridTemplateColumns: 'auto 1fr auto',
          gap: 1.5,
          alignItems: 'center',
          px: 1.5,
          py: 1.25,
          backgroundColor: 'var(--primary-95)',
          border: '1px solid var(--primary-70)',
          borderRadius: 'var(--radius-md, 12px)',
          opacity: disabled ? 0.7 : 1,
        }}
      >
        <Avatar
          sx={{
            width: 32,
            height: 32,
            fontSize: 12,
            bgcolor: 'var(--primary-90)',
            color: 'var(--primary-30)',
          }}
        >
          {initials}
        </Avatar>
        <Box sx={{ minWidth: 0 }}>
          {nameResolved ? (
            <Typography
              variant="body2"
              sx={{
                fontWeight: 500,
                color: 'var(--fg-1)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {boundName}
            </Typography>
          ) : (
            <Skeleton variant="text" width={120} sx={{ fontSize: 14 }} />
          )}
          {lifespan.length > 0 && (
            <Typography
              variant="caption"
              sx={{
                color: 'var(--fg-3)',
                fontFamily: 'var(--font-mono, monospace)',
                letterSpacing: '0.04em',
              }}
            >
              {lifespan}
            </Typography>
          )}
        </Box>
        {!disabled && (
          <Button
            size="small"
            onClick={handleClear}
            startIcon={<Icon name="swap_horiz" />}
            data-testid="person-picker-change"
            sx={{
              color: 'var(--primary-30)',
              borderRadius: 999,
              fontSize: 'var(--text-label, 12px)',
              fontWeight: 600,
            }}
          >
            Change
          </Button>
        )}
      </Box>
    );
  }

  // Empty state — Autocomplete combobox.
  return (
    <Autocomplete
      options={options}
      filterOptions={(x) => x}
      getOptionLabel={(option) =>
        typeof option === 'string' ? option : option.displayName ?? option.id
      }
      loading={loading}
      onChange={handleSelectHit}
      onInputChange={(_e, v) => setInputValue(v)}
      inputValue={inputValue}
      disabled={disabled}
      data-testid="person-picker-search"
      isOptionEqualToValue={(a, b) => a.id === b.id}
      noOptionsText={
        inputValue.trim().length === 0
          ? 'Type a name or year to search'
          : 'No people in this tree match.'
      }
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          placeholder={placeholder}
        />
      )}
      renderOption={(props, option) => (
        <li {...props} key={option.id}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, width: '100%' }}>
            <Avatar
              sx={{
                width: 28,
                height: 28,
                fontSize: 11,
                bgcolor: 'var(--neutral-94)',
                color: 'var(--fg-2)',
              }}
            >
              {computeInitials(option.displayName ?? option.id)}
            </Avatar>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography
                variant="body2"
                sx={{
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {option.displayName ?? option.id}
              </Typography>
            </Box>
            <Typography
              variant="caption"
              sx={{
                color: 'var(--fg-3)',
                fontFamily: 'var(--font-mono, monospace)',
                fontSize: 10,
              }}
            >
              {option.id.slice(0, 16)}…
            </Typography>
          </Box>
        </li>
      )}
    />
  );
}

function computeInitials(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) return '?';
  const commaIdx = trimmed.indexOf(',');
  if (commaIdx >= 0) {
    const last = trimmed.slice(0, commaIdx).trim();
    const firstPart = trimmed.slice(commaIdx + 1).trim().split(/\s+/)[0] ?? '';
    return `${firstPart[0] ?? ''}${last[0] ?? ''}`.toUpperCase();
  }
  const parts = trimmed.split(/\s+/);
  if (parts.length === 1) return parts[0]!.charAt(0).toUpperCase();
  return `${parts[0]!.charAt(0)}${parts[parts.length - 1]!.charAt(0)}`.toUpperCase();
}
