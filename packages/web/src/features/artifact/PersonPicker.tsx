import { useEffect, useMemo, useState } from 'react';
import { Autocomplete, CircularProgress, TextField } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { getPeopleList } from '../../api/entities';
import type { EntityRow } from '../person/types';

/**
 * Story 4.1 — Person autocomplete for selecting an Artifact's
 * `current_custodian_id`.
 *
 * v0.5 fetches the full people list (capped at 500 — matches the query
 * route's hard limit) and filters client-side. Future Story 8.1 swaps this
 * for the server-side full-text-search endpoint; the prop surface here is
 * `{ value, onChange, label, helperText }` so the swap is contained.
 *
 * Why not use the existing PeopleListView selection mode: that's a
 * paginated table with multi-column rendering; this is a single-field
 * inline picker. Different ergonomics, separate component.
 */

export interface PersonPickerProps {
  /** Selected Person id (`P-<ULID>`) or null/empty for "no selection". */
  readonly value: string | null;
  readonly onChange: (id: string | null) => void;
  readonly label?: string | undefined;
  readonly helperText?: string | undefined;
  readonly required?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly autoFocus?: boolean | undefined;
}

interface Option {
  id: string;
  displayName: string;
}

export function PersonPicker({
  value,
  onChange,
  label = 'Person',
  helperText,
  required = false,
  disabled = false,
  autoFocus = false,
}: PersonPickerProps) {
  const [inputValue, setInputValue] = useState('');

  const query = useQuery({
    queryKey: ['people-list', 'picker'],
    // Cap at 500 — matches the server-side `parseFiniteIntInRange(... 1, 500)`.
    queryFn: async () => {
      const result = await getPeopleList({ limit: 500, order_by: 'display_name_asc' });
      return result.data;
    },
    staleTime: 60_000,
  });

  const options: Option[] = useMemo(() => {
    const rows = (query.data?.rows ?? []) as EntityRow[];
    return rows.map((r) => ({ id: r.id, displayName: r.display_name ?? r.id }));
  }, [query.data]);

  // Resolve the controlled `value` (id) to an Option for the Autocomplete.
  const selected = useMemo(() => {
    if (!value) return null;
    return options.find((o) => o.id === value) ?? { id: value, displayName: value };
  }, [value, options]);

  // Sync inputValue with selection so the visible text matches the chosen
  // Person on first render (TanStack Query resolves async — keep the input
  // empty until options arrive, then populate).
  useEffect(() => {
    if (selected && inputValue !== selected.displayName) {
      setInputValue(selected.displayName);
    }
    if (!selected && value === null) {
      setInputValue('');
    }
  }, [selected, value]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Autocomplete
      value={selected}
      onChange={(_e, next) => onChange(next ? next.id : null)}
      inputValue={inputValue}
      onInputChange={(_e, next) => setInputValue(next)}
      options={options}
      loading={query.isLoading}
      disabled={disabled}
      getOptionLabel={(opt) => opt.displayName}
      isOptionEqualToValue={(opt, val) => opt.id === val.id}
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          required={required}
          autoFocus={autoFocus}
          helperText={helperText}
          slotProps={{
            input: {
              ...params.slotProps.input,
              endAdornment: (
                <>
                  {query.isLoading ? <CircularProgress size={16} /> : null}
                  {params.slotProps.input.endAdornment}
                </>
              ),
            },
          }}
        />
      )}
    />
  );
}
