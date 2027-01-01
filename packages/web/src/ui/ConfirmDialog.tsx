import { Alert, Box, Button, CircularProgress, DialogActions, DialogContent, DialogContentText, DialogTitle, TextField, type Breakpoint } from '@mui/material';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError } from '../api';
import { AppDialog } from './AppDialog';

/** A reasoning field in the dialog: required (reject, merge, discard) or optional (approve). */
export interface ConfirmReasonField {
  readonly required: boolean;
  /** Default "Reasoning (required)" / "Reasoning (optional)". */
  readonly label?: string;
  readonly placeholder?: string;
  readonly helperText?: string;
  /** Default 2000 (the server's limit for most reasons). */
  readonly maxLength?: number;
  /** Show "12 / 2000" under the field. */
  readonly counter?: boolean;
  readonly minRows?: number;
  /** Seed for the field each time the dialog opens (e.g. a decision's earlier note). */
  readonly initial?: string;
  readonly autoFocus?: boolean;
  readonly size?: 'small' | 'medium';
  readonly testId?: string;
}

export interface ConfirmDialogProps {
  readonly open?: boolean;
  readonly title: ReactNode;
  /** Content above the field. `childrenAs="text"` renders it as dialog text (a plain confirm). */
  readonly children?: ReactNode;
  readonly childrenAs?: 'node' | 'text';
  readonly reason?: ConfirmReasonField;
  readonly confirmLabel: ReactNode;
  readonly confirmColor?: 'primary' | 'error';
  readonly confirmAriaLabel?: string;
  readonly confirmTestId?: string;
  /** Disables the confirm button for reasons other than the text (e.g. blocking conflicts). */
  readonly confirmDisabled?: boolean;
  /** Content under the field (progress, a refusal). */
  readonly after?: ReactNode;
  /** Buttons between Cancel and the confirm button ("Try again"); a function gets the current text. */
  readonly extraActions?: ReactNode | ((text: string) => ReactNode);
  readonly maxWidth?: Breakpoint;
  /** Controlled busy state (dialogs around a mutation); a promise from `onConfirm` also makes it busy. */
  readonly busy?: boolean;
  /** Used when a failed `onConfirm` promise carries no message. */
  readonly errorFallback?: string;
  /** The dialog's `data-testid`, and the prefix of its title/field/confirm ids. */
  readonly testId?: string;
  readonly titleId?: string;
  readonly onClose: () => void;
  /**
   * Called with the trimmed reasoning ('' without a field). A returned promise is awaited:
   * busy until it settles; a rejection is shown in the dialog, which stays open; success closes it.
   */
  readonly onConfirm: (reasoning: string) => void | Promise<unknown>;
}

export const problemText = (e: unknown, fallback: string): string => (e instanceof ApiError ? (e.problem.detail ?? e.message) : e instanceof Error ? e.message : '') || fallback;

/**
 * Story 35.13 — the one confirm dialog, with or without a reasoning field: a
 * form (⌘/Ctrl+Enter submits when allowed), full screen on phones (AppDialog),
 * Cancel and the confirm button at least 40 px tall, no closing while busy.
 */
export function ConfirmDialog({
  open = true,
  title,
  children,
  childrenAs = 'node',
  reason,
  confirmLabel,
  confirmColor = 'primary',
  confirmAriaLabel,
  confirmTestId,
  confirmDisabled = false,
  after,
  extraActions,
  maxWidth = 'sm',
  busy: busyProp = false,
  errorFallback = 'Nothing was changed',
  testId,
  titleId,
  onClose,
  onConfirm,
}: ConfirmDialogProps) {
  const initial = reason?.initial ?? '';
  const [text, setText] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (open) {
      setText(initial);
      setError(null);
    }
  }, [open, initial]);

  const busy = busyProp || pending;
  const trimmed = text.trim();
  const canSubmit = !busy && !confirmDisabled && (!reason?.required || trimmed.length > 0);
  const maxLength = reason?.maxLength ?? 2000;
  const headingId = titleId ?? `${testId ?? 'confirm-dialog'}-title`;

  const submit = async () => {
    if (!canSubmit) return;
    setError(null);
    const result = onConfirm(reason ? trimmed : '');
    if (!(result instanceof Promise)) return;
    setPending(true);
    try {
      await result;
      if (mounted.current) onClose();
    } catch (e) {
      if (mounted.current) setError(problemText(e, errorFallback));
    } finally {
      if (mounted.current) setPending(false);
    }
  };

  return (
    <AppDialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth={maxWidth} aria-labelledby={headingId} data-testid={testId}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void submit();
          }
        }}
      >
        <DialogTitle id={headingId} sx={{ overflowWrap: 'anywhere' }}>
          {title}
        </DialogTitle>
        <DialogContent>
          <Box sx={{ pt: reason ? 1 : 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
            {children !== undefined && children !== null && (childrenAs === 'text' ? <DialogContentText component="div">{children}</DialogContentText> : children)}
            {reason && (
              <TextField
                label={reason.label ?? (reason.required ? 'Reasoning (required)' : 'Reasoning (optional)')}
                placeholder={reason.placeholder}
                value={text}
                onChange={(e) => setText(e.target.value)}
                fullWidth
                multiline
                minRows={reason.minRows ?? 3}
                size={reason.size}
                autoFocus={reason.autoFocus ?? true}
                disabled={busy}
                required={reason.required}
                helperText={reason.counter ? `${text.length} / ${maxLength}` : reason.helperText}
                slotProps={{ htmlInput: { maxLength, 'data-testid': reason.testId ?? (testId ? `${testId}-text` : undefined) } }}
              />
            )}
            {after}
            {error && <Alert severity="error">{error}</Alert>}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={busy} sx={{ minHeight: 40 }}>
            Cancel
          </Button>
          {typeof extraActions === 'function' ? extraActions(trimmed) : extraActions}
          <Button
            type="submit"
            variant="contained"
            color={confirmColor}
            disabled={!canSubmit}
            startIcon={busy ? <CircularProgress size={16} /> : undefined}
            aria-label={confirmAriaLabel}
            sx={{ minHeight: 40 }}
            data-testid={confirmTestId ?? (testId ? `${testId}-confirm` : undefined)}
          >
            {confirmLabel}
          </Button>
        </DialogActions>
      </form>
    </AppDialog>
  );
}
