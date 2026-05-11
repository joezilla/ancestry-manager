import { useRef, useState, type KeyboardEvent } from 'react';
import { Box, Button, Stack, TextField } from '@mui/material';
import { ProblemDetailsDisplay } from '../../ui';
import { newRequestId } from '../../api';
import { useUpdateConclusion } from './use-update-conclusion';
import type { Conclusion } from './types';

export interface ReasoningEditorProps {
  conclusion: Conclusion;
  personId: string;
  /** Called after a successful Save (and after Cancel). */
  onClose: () => void;
  /**
   * Story 2.6: called after a successful Save with the staged request_id + the
   * value the user submitted. The parent (FactsPanel) uses this to track the
   * pending-review state and render the PendingReviewChip for the conclusion.
   */
  onStaged?: (info: { requestId: string; proposedReasoning: string }) => void;
}

/**
 * Story 2.6 — inline editor for a Conclusion's `reasoning` note.
 *
 * Behavior:
 *   - Initial value: the Conclusion's current `reasoning` (or empty).
 *   - Save (Cmd/Ctrl+Enter or button): calls the mutation; on success calls
 *     `onClose`. On error: surfaces `<ProblemDetailsDisplay>` inline.
 *   - Cancel (Esc or button): calls `onClose` without saving.
 *   - Save button is disabled while the mutation is pending and while the
 *     value is empty (server-side validation also rejects, but disabling
 *     the button is the immediate UX signal).
 *
 * The TextField has explicit `aria-label`; the buttons have explicit
 * `aria-label` to support screen readers.
 */
export function ReasoningEditor({
  conclusion,
  personId,
  onClose,
  onStaged,
}: ReasoningEditorProps) {
  const [value, setValue] = useState(conclusion.reasoning ?? '');
  const mutation = useUpdateConclusion();
  // Story 2.6 review patch P11: pre-mint a stable request_id for this
  // editor instance. A double-click on Save (before the first request
  // resolves) fires two mutate() calls — both with the same `requestId`.
  // Server's `processed_requests` dedupe table treats the second as a
  // replay and returns the original staged record (Top-10 Rule 8).
  const requestIdRef = useRef(newRequestId());

  const trimmed = value.trim();
  const canSave = trimmed.length > 0 && !mutation.isPending;

  const handleSave = (): void => {
    if (!canSave) return;
    mutation.mutate(
      {
        entity_id: personId,
        conclusion_id: conclusion.id,
        reasoning: trimmed,
        requestId: requestIdRef.current,
      },
      {
        onSuccess: (result) => {
          onStaged?.({ requestId: result.data.request_id, proposedReasoning: trimmed });
          onClose();
        },
      },
    );
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    // Story 2.6 review patch P6: respect IME composition. During CJK
    // (Japanese / Chinese / Korean) input the user presses Enter to
    // commit composition; we must not interpret that as a save shortcut.
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.stopPropagation();
      handleSave();
    }
  };

  return (
    <Box sx={{ my: 1 }} onKeyDown={handleKeyDown}>
      <TextField
        multiline
        fullWidth
        minRows={2}
        maxRows={8}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="Reasoning note (Markdown allowed)"
        slotProps={{ htmlInput: { 'aria-label': 'reasoning note' } }}
        autoFocus
        disabled={mutation.isPending}
      />
      <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
        <Button
          variant="contained"
          size="small"
          onClick={handleSave}
          disabled={!canSave}
          aria-label="save reasoning"
        >
          {mutation.isPending ? 'Saving…' : 'Save'}
        </Button>
        <Button
          variant="text"
          size="small"
          onClick={onClose}
          aria-label="cancel reasoning edit"
          disabled={mutation.isPending}
        >
          Cancel
        </Button>
      </Stack>
      {mutation.isError && (
        <Box sx={{ mt: 1 }}>
          <ProblemDetailsDisplay error={mutation.error} />
        </Box>
      )}
    </Box>
  );
}
