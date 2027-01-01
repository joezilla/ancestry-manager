import { useEffect, useState, type ReactNode } from 'react';
import { Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, TextField, useMediaQuery, useTheme } from '@mui/material';

/**
 * Story 29.7 — the review queue's reasoning dialog for branch items: the
 * look and words of the proposals' Approve / Reject dialogs (Story 7.4:
 * "Reasoning (optional)" to approve, "Reasoning (required)" to reject), used
 * for a branch record's decision and for the merge itself. Full screen below
 * `sm` (ui-rules §4.4). The proposals' own dialogs are left as they are: they
 * also write, update caches optimistically and navigate (story 29.7 D3).
 */
export interface ReasoningDialogProps {
  readonly open: boolean;
  readonly title: string;
  /** Reasoning is required (reject, merge) or optional (approve). */
  readonly required: boolean;
  readonly confirmLabel: string;
  readonly confirmColor?: 'primary' | 'error';
  readonly placeholder?: string;
  readonly label?: string;
  readonly maxLength?: number;
  /** Seed for the field when the dialog opens (e.g. a decision's earlier note). */
  readonly initial?: string;
  /** Extra content above the field (counts, a warning, a checkbox). */
  readonly children?: ReactNode;
  /** Shown under the field (a refusal). */
  readonly error?: ReactNode;
  /** Disables the confirm button for reasons other than the text (e.g. blocking conflicts). */
  readonly confirmDisabled?: boolean;
  readonly busy?: boolean;
  readonly testId?: string;
  readonly onClose: () => void;
  readonly onConfirm: (reasoning: string) => void | Promise<void>;
}

export function ReasoningDialog({
  open,
  title,
  required,
  confirmLabel,
  confirmColor = 'primary',
  placeholder,
  label,
  maxLength = 2000,
  initial = '',
  children,
  error,
  confirmDisabled = false,
  busy = false,
  testId = 'reasoning-dialog',
  onClose,
  onConfirm,
}: ReasoningDialogProps) {
  // ui-rules §4.2 — the theme's breakpoint (MUI's default theme without a provider has the same one).
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down('sm'));
  const [text, setText] = useState(initial);
  useEffect(() => {
    if (open) setText(initial);
  }, [open, initial]);
  const trimmed = text.trim();
  const canSubmit = !busy && !confirmDisabled && (!required || trimmed.length > 0);
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullScreen={phone} fullWidth maxWidth="sm" aria-labelledby={`${testId}-title`} data-testid={testId}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit) void onConfirm(trimmed);
        }}
      >
        <DialogTitle id={`${testId}-title`} sx={{ overflowWrap: 'anywhere' }}>
          {title}
        </DialogTitle>
        <DialogContent>
          <Box sx={{ pt: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
            {children}
            <TextField
              label={label ?? (required ? 'Reasoning (required)' : 'Reasoning (optional)')}
              placeholder={placeholder}
              value={text}
              onChange={(e) => setText(e.target.value)}
              fullWidth
              multiline
              minRows={3}
              autoFocus
              disabled={busy}
              required={required}
              slotProps={{ htmlInput: { maxLength, 'data-testid': `${testId}-text` } }}
            />
            {error}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={busy} sx={{ minHeight: 40 }}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant="contained"
            color={confirmColor}
            disabled={!canSubmit}
            startIcon={busy ? <CircularProgress size={16} /> : undefined}
            sx={{ minHeight: 40 }}
            data-testid={`${testId}-confirm`}
          >
            {confirmLabel}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
