import { useEffect, useMemo, useRef, useState } from 'react';
import { Autocomplete, Box, Button, Skeleton, TextField, Typography } from '@mui/material';
import { searchEntities, type SearchHit } from '../api/search';
import { usePlaceHistoricalName } from '../features/person/use-place-historical-name';

/**
 * Story 12.5 AC7 — `<PlaceEditor>`: searchable combobox for selecting a
 * Place entity by name OR free-typing a `place_text` string when no
 * canonical Place matches.
 *
 * Uses Story 8.1's `/api/search` FTS5 endpoint (the only existing
 * full-text search surface) and filters hits client-side to
 * `type === 'place'`. The query route at `/api/query?type=place` does
 * NOT yet support a search/text parameter (verified Story 12.5
 * implementation); when it does (future story), the wrapper can swap.
 *
 * Selecting a hit sets `{place_ref: <PL-id>}` (canonical place reference).
 * Free-typing without selection sets `{place_text: <string>}` (GEDCOM
 * tolerance — preserves the human-readable form when the place isn't
 * yet in the archive). Both fields are mutually exclusive in practice
 * but the API accepts either.
 */

const SEARCH_DEBOUNCE_MS = 300;
const PLACE_HIT_LIMIT = 30; // 30 hits per query, filtered client-side to place type.

export interface PlaceRef {
  place_ref?: string;
  place_text?: string;
}

export interface PlaceEditorProps {
  place: PlaceRef | null;
  onChange: (next: PlaceRef) => void;
  disabled?: boolean;
  label?: string;
}

export function PlaceEditor({
  place,
  onChange,
  disabled = false,
  label = 'Place',
}: PlaceEditorProps) {
  const [inputValue, setInputValue] = useState('');
  const [options, setOptions] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Review patch (H15) — resolve place_ref to a human-readable name
  // via the existing usePlaceHistoricalName hook (shared with PlacePill
  // from Story 12.1). Falls back to the raw `PL-…` id while loading or
  // on resolution failure.
  const placeRef = place?.place_ref;
  const { name: resolvedName, isLoading: isResolvingName } = usePlaceHistoricalName(
    placeRef,
    undefined,
  );

  // Currently-bound place — render as a pill with "Change" button.
  const boundLabel = useMemo(() => {
    if (!place) return null;
    if (place.place_ref) return resolvedName ?? place.place_ref;
    if (place.place_text) return place.place_text;
    return null;
  }, [place, resolvedName]);

  // Debounced search effect.
  useEffect(() => {
    // Skip the search when nothing typed OR when a place is currently
    // bound (the bound pill is showing; user clicks Change to clear).
    if (inputValue.trim().length === 0 || boundLabel) {
      setOptions([]);
      setLoading(false);
      return;
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (abortRef.current) abortRef.current.abort();
    setLoading(true);
    debounceRef.current = setTimeout(async () => {
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const result = await searchEntities(
          { text: inputValue, limit: PLACE_HIT_LIMIT },
          { signal: controller.signal },
        );
        const placeHits = result.data.hits.filter((h) => h.type === 'place');
        setOptions(placeHits);
      } catch {
        // AbortError or transient failure — drop the result.
        setOptions([]);
      } finally {
        setLoading(false);
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      if (abortRef.current) abortRef.current.abort();
    };
  }, [inputValue, boundLabel]);

  function handleClearBound() {
    onChange({});
    setInputValue('');
  }

  function handleSelectHit(_e: React.SyntheticEvent, hit: SearchHit | string | null) {
    if (hit === null) return;
    if (typeof hit === 'string') {
      // Free-typed string (no matching place) — bind as place_text.
      onChange({ place_text: hit });
      setInputValue('');
      setOptions([]);
    } else {
      onChange({ place_ref: hit.id });
      setInputValue('');
      setOptions([]);
    }
  }

  // Currently-bound pill rendering. When disabled, still render the
  // pill (read-only display) so curators see the bound place even on
  // existing-conclusion cards (where the picker is locked).
  if (boundLabel) {
    return (
      <Box
        data-testid="place-editor-bound"
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 1,
          px: 1.5,
          py: 0.75,
          backgroundColor: place?.place_ref ? 'var(--primary-95)' : 'var(--neutral-94)',
          color: place?.place_ref ? 'var(--primary-30)' : 'var(--fg-2)',
          borderRadius: 999,
          fontSize: 'var(--text-body-sm, 14px)',
          opacity: disabled ? 0.7 : 1,
        }}
      >
        {isResolvingName ? (
          <Skeleton variant="text" width={100} sx={{ display: 'inline-block' }} />
        ) : (
          <Typography component="span" variant="body2" sx={{ fontWeight: 500 }}>
            {boundLabel}
          </Typography>
        )}
        {!place?.place_ref && (
          <Typography
            component="span"
            variant="caption"
            sx={{ color: 'var(--fg-3)', fontStyle: 'italic' }}
          >
            (free text)
          </Typography>
        )}
        {!disabled && (
          <Button
            size="small"
            onClick={handleClearBound}
            data-testid="place-editor-change"
            sx={{ minWidth: 0, fontSize: 'var(--text-label, 12px)' }}
          >
            Change
          </Button>
        )}
      </Box>
    );
  }

  // Search-combobox rendering.
  return (
    <Autocomplete
      freeSolo
      options={options}
      filterOptions={(x) => x} // server-filtered; don't re-filter client-side
      getOptionLabel={(option) =>
        typeof option === 'string' ? option : option.displayName ?? option.id
      }
      loading={loading}
      onChange={handleSelectHit}
      onInputChange={(_e, v) => setInputValue(v)}
      inputValue={inputValue}
      disabled={disabled}
      data-testid="place-editor-search"
      renderInput={(params) => (
        <TextField {...params} label={label} placeholder="Search or enter a place…" />
      )}
      renderOption={(props, option) => (
        <li {...props} key={option.id}>
          <Typography component="span" variant="body2">
            {option.displayName ?? option.id}
          </Typography>
          <Typography
            component="span"
            variant="caption"
            sx={{ color: 'var(--fg-3)', ml: 1, fontFamily: 'var(--font-mono)' }}
          >
            {option.id}
          </Typography>
        </li>
      )}
    />
  );
}
