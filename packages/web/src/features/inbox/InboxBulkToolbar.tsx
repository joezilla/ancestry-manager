import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Button,
  Chip,
  CircularProgress,
  Popover,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import type { InboxItem } from './use-inbox-upload-queue';

/**
 * Story 6.3 — toolbar that appears above the inbox queue when ≥1 row is
 * selected. Lets the user queue tag additions / removals (each in a small
 * popover), then commits the batch via `onApply`.
 *
 * Working draft is held in toolbar-local state. Apply zeros it out on
 * success; Cancel clears it without touching the server.
 *
 * "Remove tag" only surfaces the *intersection* of tags across selected
 * items — bulk-remove only makes sense on tags every selected row has.
 */

export interface InboxBulkToolbarProps {
  readonly selectedItems: readonly InboxItem[];
  readonly onApply: (adds: string[], removals: string[]) => Promise<void>;
  readonly onClear: () => void;
}

export function InboxBulkToolbar({ selectedItems, onApply, onClear }: InboxBulkToolbarProps) {
  const [adds, setAdds] = useState<Set<string>>(new Set());
  const [removals, setRemovals] = useState<Set<string>>(new Set());
  const [applying, setApplying] = useState(false);
  const [addAnchor, setAddAnchor] = useState<HTMLElement | null>(null);
  const [removeAnchor, setRemoveAnchor] = useState<HTMLElement | null>(null);
  const [tagInput, setTagInput] = useState('');
  // Defensive against double-apply via repeated clicks.
  const isApplyingRef = useRef(false);

  // Reset working draft whenever selection changes — different selection
  // means different intersection, so draft additions/removals are
  // stale.
  useEffect(() => {
    setAdds(new Set());
    setRemovals(new Set());
    setTagInput('');
  }, [selectedItems]);

  const intersectionTags = useMemo((): string[] => {
    if (selectedItems.length === 0) return [];
    const first = new Set(selectedItems[0]?.tags ?? []);
    for (let i = 1; i < selectedItems.length; i += 1) {
      const next = new Set(selectedItems[i]?.tags ?? []);
      for (const t of first) {
        if (!next.has(t)) first.delete(t);
      }
    }
    return [...first].sort();
  }, [selectedItems]);

  const canApply = (adds.size > 0 || removals.size > 0) && !applying;

  function commitTag(): void {
    const trimmed = tagInput.trim();
    if (trimmed.length === 0) return;
    setAdds((prev) => {
      const next = new Set(prev);
      next.add(trimmed);
      return next;
    });
    setTagInput('');
  }

  async function handleApply(): Promise<void> {
    if (!canApply || isApplyingRef.current) return;
    isApplyingRef.current = true;
    setApplying(true);
    try {
      await onApply([...adds], [...removals]);
      setAdds(new Set());
      setRemovals(new Set());
    } finally {
      isApplyingRef.current = false;
      setApplying(false);
    }
  }

  function handleCancel(): void {
    setAdds(new Set());
    setRemovals(new Set());
    setTagInput('');
  }

  return (
    <Box
      role="toolbar"
      aria-label="inbox bulk actions"
      sx={{
        position: 'sticky',
        top: 0,
        zIndex: 1,
        py: 1.5,
        px: 2,
        mb: 1,
        border: '1px solid',
        borderColor: 'primary.main',
        borderRadius: 1,
        backgroundColor: 'background.paper',
      }}
    >
      <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <Typography variant="body2" sx={{ fontWeight: 500 }}>
          {selectedItems.length} selected
        </Typography>
        <Box sx={{ flexGrow: 1 }} />
        <Button size="small" onClick={(e) => setAddAnchor(e.currentTarget)}>
          Add tag…
        </Button>
        <Button
          size="small"
          disabled={intersectionTags.length === 0}
          onClick={(e) => setRemoveAnchor(e.currentTarget)}
        >
          Remove tag…
        </Button>
        <Button
          size="small"
          variant="contained"
          disabled={!canApply}
          onClick={() => {
            void handleApply();
          }}
          startIcon={applying ? <CircularProgress size={14} color="inherit" /> : null}
        >
          Apply
        </Button>
        <Button size="small" onClick={handleCancel} disabled={applying}>
          Cancel
        </Button>
        <Button size="small" onClick={onClear} disabled={applying} color="inherit">
          Clear selection
        </Button>
      </Stack>

      {(adds.size > 0 || removals.size > 0) && (
        <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap', mt: 1 }}>
          {[...adds].map((t) => (
            <Chip
              key={`add-${t}`}
              label={`+${t}`}
              size="small"
              color="success"
              onDelete={() =>
                setAdds((prev) => {
                  const next = new Set(prev);
                  next.delete(t);
                  return next;
                })
              }
            />
          ))}
          {[...removals].map((t) => (
            <Chip
              key={`rm-${t}`}
              label={`−${t}`}
              size="small"
              color="error"
              onDelete={() =>
                setRemovals((prev) => {
                  const next = new Set(prev);
                  next.delete(t);
                  return next;
                })
              }
            />
          ))}
        </Stack>
      )}

      <Popover
        open={addAnchor !== null}
        anchorEl={addAnchor}
        onClose={() => setAddAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      >
        <Box sx={{ p: 2, minWidth: 280 }}>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
            Tag name. Press Enter to add multiple.
          </Typography>
          <Stack direction="row" spacing={1}>
            <TextField
              size="small"
              autoFocus
              fullWidth
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitTag();
                }
              }}
              placeholder="e.g. place:cologne"
            />
            <Button
              size="small"
              variant="outlined"
              startIcon={<AddIcon fontSize="small" />}
              onClick={commitTag}
              disabled={tagInput.trim().length === 0}
            >
              Add
            </Button>
          </Stack>
        </Box>
      </Popover>

      <Popover
        open={removeAnchor !== null}
        anchorEl={removeAnchor}
        onClose={() => setRemoveAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      >
        <Box sx={{ p: 2, minWidth: 280 }}>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
            Tags shared by all selected items. Click to queue removal.
          </Typography>
          <Stack direction="row" spacing={0.5} sx={{ flexWrap: 'wrap' }}>
            {intersectionTags.map((t) => (
              <Chip
                key={t}
                label={t}
                size="small"
                icon={removals.has(t) ? <CloseIcon fontSize="small" /> : undefined}
                variant={removals.has(t) ? 'filled' : 'outlined'}
                color={removals.has(t) ? 'error' : 'default'}
                onClick={() =>
                  setRemovals((prev) => {
                    const next = new Set(prev);
                    if (next.has(t)) next.delete(t);
                    else next.add(t);
                    return next;
                  })
                }
                clickable
              />
            ))}
          </Stack>
        </Box>
      </Popover>
    </Box>
  );
}
