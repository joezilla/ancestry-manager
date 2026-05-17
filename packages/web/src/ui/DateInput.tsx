import { useCallback } from 'react';
import {
  Box,
  FormHelperText,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
} from '@mui/material';
import { SuretyBadge } from './SuretyBadge';
import { validatePreciseDate } from './validate-precise-date';
import type { DateValue, Surety } from '../features/person/types';

/**
 * Story 5.2 — `<DateInput>`: a controlled DateValue editor with five
 * precision modes (exact / circa / before / after / between) and an
 * integrated surety picker.
 *
 * Pulled forward from Epic 5 because Epics 4 (Artifact custody dates),
 * 6 (Inbox EXIF date capture), and 7 (Evidence claim dates) all consume
 * this primitive. Building it once means each later epic gets the same
 * "circa", "before/after", "between" support without reimplementing.
 *
 * **Shape contract**: mirrors `date-value.schema.json` exactly via the
 * existing `DateValue` type in `features/person/types`. The schema is the
 * source of truth — if the schema changes, update `DateValue` and this
 * component together.
 *
 * **Why no `@mui/x-date-pickers`** (story open question 1): adds ~30 KB
 * gzipped and requires a separate adapter library. For the developer-user
 * MVP, plain `<TextField type="date">` (Exact mode) + plain `<TextField>`
 * (year/year-month input for other modes) is sufficient. Revisit if v1.0
 * surfaces ergonomic issues with month-by-month picking.
 *
 * **No silent autocorrect (FR60)**: when the user types "1850" in
 * exact-mode value, we do NOT expand it to "1850-01-01". The schema
 * requires `YYYY-MM-DD` for exact dates; the validator surfaces the
 * error, the user fixes it.
 */

const SURETY_VALUES: ReadonlyArray<Surety> = ['negligible', 'low', 'medium', 'high', 'certain'];
type Precision = DateValue['precision'];
const PRECISIONS: ReadonlyArray<Precision> = ['exact', 'circa', 'before', 'after', 'between'];

const PRECISION_LABELS: Record<Precision, string> = {
  exact: 'Exact',
  circa: 'Circa',
  before: 'Before',
  after: 'After',
  between: 'Between',
};

export interface DateInputProps {
  readonly value: DateValue | null;
  readonly onChange: (next: DateValue | null) => void;
  readonly label?: string;
  readonly required?: boolean;
  readonly disabled?: boolean;
  readonly size?: 'small' | 'medium';
  /**
   * Story 12.5 AC6 — when true, hide the embedded surety picker. The
   * Story 12.5 edit page embeds DateInput inside a ConclusionCard whose
   * footer has its own SuretyControl, so showing two surety pickers
   * would be confusing. Defaults to false (current Story 5.2 behavior
   * preserved).
   */
  readonly hideSuretyPicker?: boolean;
}

/**
 * Switch precision while preserving common fields where possible.
 *   exact ↔ circa: share value (the YYYY-MM-DD becomes the YYYY-MM-DD circa-target)
 *   circa ↔ before / after: share value
 *   between ↔ single: between.from becomes the new value; between.to is dropped
 *   anything → between: value becomes between.from; between.to defaults to same
 */
function switchPrecision(prev: DateValue | null, next: Precision, surety: Surety): DateValue {
  // Extract a useful "value" string out of the prior shape.
  let common = '';
  if (prev) {
    if (prev.precision === 'between') common = prev.from;
    else common = (prev as { value: string }).value;
  }
  switch (next) {
    case 'exact':
      return { precision: 'exact', value: common, surety };
    case 'circa':
      return { precision: 'circa', value: common, tolerance_years: 5, surety };
    case 'before':
      return { precision: 'before', value: common, surety };
    case 'after':
      return { precision: 'after', value: common, surety };
    case 'between':
      return { precision: 'between', from: common, to: common, surety };
  }
}

function getSurety(value: DateValue | null): Surety {
  return value?.surety ?? 'medium';
}

export function DateInput({
  value,
  onChange,
  label = 'Date',
  required = false,
  disabled = false,
  size = 'small',
  hideSuretyPicker = false,
}: DateInputProps) {
  const precision: Precision = value?.precision ?? 'exact';
  const surety = getSurety(value);

  const handlePrecisionChange = useCallback(
    (_e: React.MouseEvent<HTMLElement>, next: Precision | null) => {
      if (!next) return;
      onChange(switchPrecision(value, next, surety));
    },
    [value, surety, onChange],
  );

  const handleSuretyChange = useCallback(
    (next: Surety) => {
      if (!value) {
        onChange({ precision: 'exact', value: '', surety: next });
      } else {
        onChange({ ...value, surety: next });
      }
    },
    [value, onChange],
  );

  const handleValueChange = useCallback(
    (field: 'value' | 'from' | 'to' | 'tolerance_years', raw: string) => {
      if (!value) {
        // Spawn an exact-precision draft with the new value.
        onChange({ precision: 'exact', value: raw, surety });
        return;
      }
      if (field === 'tolerance_years' && value.precision === 'circa') {
        const n = raw === '' ? undefined : Number.parseInt(raw, 10);
        if (n === undefined) {
          const { tolerance_years, ...rest } = value;
          void tolerance_years;
          onChange(rest);
        } else if (Number.isFinite(n)) {
          onChange({ ...value, tolerance_years: n });
        }
        return;
      }
      if (field === 'value' && value.precision !== 'between') {
        onChange({ ...value, value: raw });
        return;
      }
      if (field === 'from' && value.precision === 'between') {
        onChange({ ...value, from: raw });
        return;
      }
      if (field === 'to' && value.precision === 'between') {
        onChange({ ...value, to: raw });
        return;
      }
    },
    [value, surety, onChange],
  );

  const validationError = required || value ? validatePreciseDate(value) : null;

  return (
    <Box>
      {label && (
        <FormHelperText component="label" id="date-input-label" sx={{ display: 'block', mb: 0.5 }}>
          {label}
        </FormHelperText>
      )}
      <ToggleButtonGroup
        size={size}
        exclusive
        value={precision}
        onChange={handlePrecisionChange}
        aria-label="date precision"
        disabled={disabled}
        sx={{ mb: 1, flexWrap: 'wrap' }}
      >
        {PRECISIONS.map((p) => (
          <ToggleButton key={p} value={p} aria-label={`${p} precision`}>
            {PRECISION_LABELS[p]}
          </ToggleButton>
        ))}
      </ToggleButtonGroup>

      <Stack direction="row" spacing={1} sx={{ alignItems: 'baseline', flexWrap: 'wrap' }}>
        {precision === 'exact' && (
          <TextField
            type="date"
            label="Date (YYYY-MM-DD)"
            value={value && value.precision === 'exact' ? value.value : ''}
            onChange={(e) => handleValueChange('value', e.target.value)}
            size={size}
            disabled={disabled}
            slotProps={{ inputLabel: { shrink: true } }}
          />
        )}
        {(precision === 'circa' || precision === 'before' || precision === 'after') && (
          <>
            <TextField
              label="Year or date"
              placeholder="YYYY or YYYY-MM-DD"
              value={value && 'value' in value ? value.value : ''}
              onChange={(e) => handleValueChange('value', e.target.value)}
              size={size}
              disabled={disabled}
            />
            {precision === 'circa' && (
              <TextField
                label="± years"
                type="number"
                value={
                  value && value.precision === 'circa' && value.tolerance_years !== undefined
                    ? String(value.tolerance_years)
                    : ''
                }
                onChange={(e) => handleValueChange('tolerance_years', e.target.value)}
                size={size}
                disabled={disabled}
                sx={{ width: 100 }}
                slotProps={{ htmlInput: { min: 1, step: 1 } }}
              />
            )}
          </>
        )}
        {precision === 'between' && (
          <>
            <TextField
              label="From"
              placeholder="YYYY"
              value={value && value.precision === 'between' ? value.from : ''}
              onChange={(e) => handleValueChange('from', e.target.value)}
              size={size}
              disabled={disabled}
            />
            <TextField
              label="To"
              placeholder="YYYY"
              value={value && value.precision === 'between' ? value.to : ''}
              onChange={(e) => handleValueChange('to', e.target.value)}
              size={size}
              disabled={disabled}
            />
          </>
        )}
      </Stack>

      {!hideSuretyPicker && (
        <Box sx={{ mt: 1 }}>
          <FormHelperText component="div" sx={{ mb: 0.5 }}>
            Surety
          </FormHelperText>
          <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap' }}>
            {SURETY_VALUES.map((s) => (
              <Box
                key={s}
                role="button"
                aria-pressed={surety === s}
                aria-label={`set surety ${s}`}
                tabIndex={0}
                onClick={() => handleSuretyChange(s)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleSuretyChange(s);
                  }
                }}
                sx={{
                  cursor: 'pointer',
                  outline: surety === s ? '2px solid var(--primary-40)' : 'none',
                  borderRadius: 999,
                }}
              >
                <SuretyBadge surety={s} />
              </Box>
            ))}
          </Stack>
        </Box>
      )}

      {validationError && (
        <FormHelperText error sx={{ mt: 0.5 }} role="alert">
          {validationError}
        </FormHelperText>
      )}
    </Box>
  );
}
