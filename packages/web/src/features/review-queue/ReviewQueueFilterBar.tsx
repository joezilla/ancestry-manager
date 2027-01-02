import {
  Box,
  Button,
  Chip,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  type SelectChangeEvent,
} from '@mui/material';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_FILTER,
  type ReviewQueueEntityType,
  type ReviewQueueFilter,
  type ReviewQueueStatus,
  type ReviewQueueSurety,
} from './review-queue-filter';

/**
 * Story 7.3 — filter bar for the review queue page (AC2). Renders the
 * 5 filter controls. Story 35.13 — controlled: the page owns the filter
 * (in the URL) and gets each change as a patch. "Clear all" resets.
 *
 * Status is a chip-group (multi-select). batch_id and proposed_by_agent
 * are free-text. entity_type and surety are dropdowns with an 'any' value
 * that maps to "no filter" at the URL layer.
 */

/**
 * Story 7.3 review patch P9: debounced flush from a free-text input to a
 * store setter. Returns [localValue, setLocalValue]. The local value
 * updates synchronously; the store setter fires after `delay` ms of idle.
 * If `value` (the store's source-of-truth) changes externally (Clear all,
 * URL hydration), the local mirror resyncs.
 */
function useDebouncedFilterInput(
  value: string,
  onChange: (v: string) => void,
  resetKey: number,
  delay = 300,
): [string, (v: string) => void] {
  const [local, setLocal] = useState(value);
  // Resync if the external value changes (URL hydrate), and on Clear all even when the URL
  // never got the typed text (review 35.13: the pending flush is dropped, not replayed).
  useEffect(() => {
    setLocal(value);
  }, [value, resetKey]);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);
  useEffect(() => {
    if (local === value) return;
    const t = setTimeout(() => onChangeRef.current(local), delay);
    return () => clearTimeout(t);
  }, [local, value, delay]);
  return [local, setLocal];
}

const STATUS_CHOICES: readonly ReviewQueueStatus[] = ['proposed', 'approved', 'rejected'];
const ENTITY_TYPE_CHOICES: readonly ReviewQueueEntityType[] = [
  'any',
  'person',
  'source',
  'artifact',
  'place',
  'event',
];
const SURETY_CHOICES: readonly ReviewQueueSurety[] = [
  'any',
  'negligible',
  'low',
  'medium',
  'high',
];

export function ReviewQueueFilterBar({
  filter,
  onChange,
  onReset,
}: {
  filter: ReviewQueueFilter;
  onChange: (patch: Partial<ReviewQueueFilter>) => void;
  onReset: () => void;
}) {
  const setStatus = (status: ReviewQueueStatus[]) => onChange({ status });
  const setBatchId = useCallback((batchId: string) => onChange({ batchId }), [onChange]);
  const setProposedByAgent = useCallback((proposedByAgent: string) => onChange({ proposedByAgent }), [onChange]);
  const setEntityType = (entityType: ReviewQueueEntityType) => onChange({ entityType });
  const setSurety = (surety: ReviewQueueSurety) => onChange({ surety });
  const [resetKey, setResetKey] = useState(0);
  const reset = () => {
    setResetKey((k) => k + 1);
    onReset();
  };

  function toggleStatus(value: ReviewQueueStatus): void {
    const current = filter.status;
    const next = current.includes(value)
      ? current.filter((s) => s !== value)
      : [...current, value];
    // Story 7.3 review patch P2: prevent empty status set. Unselecting
    // the last chip restores the default (`['proposed']`) rather than
    // leaving the UI in an ambiguous "no chips selected" state. The
    // hydrate path applies the same invariant for `?status=` empty/bogus
    // values.
    setStatus(next.length > 0 ? next : DEFAULT_FILTER.status);
  }

  // Story 7.3 review patch P9: debounce free-text inputs so a 13-char
  // type doesn't fire 13 HTTP requests + history replaces. Keep a local
  // value for instant UI feedback; flush to the store after 300ms idle.
  const [batchIdLocal, setBatchIdLocal] = useDebouncedFilterInput(
    filter.batchId,
    setBatchId,
    resetKey,
  );
  const [agentLocal, setAgentLocal] = useDebouncedFilterInput(
    filter.proposedByAgent,
    setProposedByAgent,
    resetKey,
  );

  return (
    <Box
      sx={{
        py: 1.5,
        px: 2,
        mb: 2,
        border: '1px solid',
        borderColor: 'divider',
        borderRadius: 1,
        backgroundColor: 'background.paper',
      }}
      role="region"
      aria-label="review queue filters"
    >
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap', mb: 1 }}>
        <span aria-hidden style={{ marginRight: 8, fontSize: 13, fontWeight: 500 }}>
          Status:
        </span>
        {STATUS_CHOICES.map((s) => (
          <Chip
            key={s}
            label={s}
            color={filter.status.includes(s) ? 'primary' : 'default'}
            variant={filter.status.includes(s) ? 'filled' : 'outlined'}
            onClick={() => toggleStatus(s)}
            size="small"
            aria-pressed={filter.status.includes(s)}
            aria-label={`toggle ${s} filter`}
          />
        ))}
      </Stack>
      {/* useFlexGap: wrapped rows line up (Stack's margin spacing offsets them on phones). */}
      <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <TextField
          size="small"
          label="Batch ID"
          value={batchIdLocal}
          onChange={(e) => setBatchIdLocal(e.target.value)}
          slotProps={{ htmlInput: { 'aria-label': 'filter by batch id' } }}
          sx={{ minWidth: 200 }}
        />
        <TextField
          size="small"
          label="AI peer"
          placeholder="claude-sonnet"
          value={agentLocal}
          onChange={(e) => setAgentLocal(e.target.value)}
          slotProps={{ htmlInput: { 'aria-label': 'filter by AI peer identity' } }}
          sx={{ minWidth: 200 }}
        />
        <FormControl size="small" sx={{ minWidth: 140 }}>
          <InputLabel id="rq-entity-type-label">Entity type</InputLabel>
          <Select
            labelId="rq-entity-type-label"
            label="Entity type"
            value={filter.entityType}
            onChange={(e: SelectChangeEvent) =>
              setEntityType(e.target.value as ReviewQueueEntityType)
            }
          >
            {ENTITY_TYPE_CHOICES.map((c) => (
              <MenuItem key={c} value={c}>
                {c}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
        <FormControl size="small" sx={{ minWidth: 140 }}>
          <InputLabel id="rq-surety-label">Surety</InputLabel>
          <Select
            labelId="rq-surety-label"
            label="Surety"
            value={filter.surety}
            onChange={(e: SelectChangeEvent) => setSurety(e.target.value as ReviewQueueSurety)}
          >
            {SURETY_CHOICES.map((c) => (
              <MenuItem key={c} value={c}>
                {c}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
        <Button size="small" onClick={reset} aria-label="clear all review queue filters">
          Clear all
        </Button>
      </Stack>
    </Box>
  );
}
