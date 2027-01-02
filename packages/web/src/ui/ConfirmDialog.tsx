import { Alert, Box, Button, CircularProgress, DialogActions, DialogContent, DialogContentText, DialogTitle, TextField, type Breakpoint } from '@mui/material';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError } from '../api';
import { AppDialog, DIALOG_FORM_STYLE } from './AppDialog';

/** A reasoning field in the dialog: required (reject, merge, discard) or optional (approve). */
export interface ConfirmReasonField {
  readonly required: boolean;
  /** Default "Reasoning (required)" / "Reasoning (optional)". */
  readonly label?: string;
  readonly placeholder?: string;
  readonly helperText?: string;
  /** The server's limit for this reason; none by default (review 35.13: a silent cut loses text). */
  readonly maxLength?: number;
  /** Show "12 / 2000" under the field. */
  readonly counter?: boolean;
  readonly minRows?: number;
  /** Seed for the field when the dialog opens (e.g. a decision's earlier note); not re-applied while it is open. */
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
  const [seed, setSeed] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  const openRef = useRef(open);
  openRef.current = open;
  // Review 35.13 — one submit per press: set before onConfirm runs, cleared on the next render.
  const inFlight = useRef(false);
  useEffect(() => {
    inFlight.current = false;
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // Review 35.13 — seed only when the dialog opens: a refetched `initial` must not wipe typed text.
  const initialRef = useRef(initial);
  initialRef.current = initial;
  useEffect(() => {
    if (open) {
      setText(initialRef.current);
      setSeed(initialRef.current);
      setError(null);
    }
  }, [open]);

  const busy = busyProp || pending;
  const trimmed = text.trim();
  const canSubmit = !busy && !confirmDisabled && (!reason?.required || trimmed.length > 0);
  const maxLength = reason?.maxLength;
  const headingId = titleId ?? `${testId ?? 'confirm-dialog'}-title`;
  const textId = childrenAs === 'text' && children !== undefined && children !== null ? `${headingId}-text` : undefined;
  const dirty = !!reason && text !== seed;

  const submit = async () => {
    if (!canSubmit || inFlight.current) return;
    inFlight.current = true;
    if (error !== null) setError(null);
    let result: void | Promise<unknown>;
    try {
      result = onConfirm(reason ? trimmed : '');
    } catch (e) {
      // Review 35.13 — a synchronous throw is shown like a rejected promise, not lost.
      setError(problemText(e, errorFallback));
      return;
    }
    if (!(result instanceof Promise)) return;
    setPending(true);
    try {
      await result;
      // Review 35.13 — not a second time when the caller already closed it.
      if (mounted.current && openRef.current) onClose();
    } catch (e) {
      if (mounted.current) setError(problemText(e, errorFallback));
    } finally {
      if (mounted.current) setPending(false);
    }
  };

  return (
    <AppDialog
      open={open}
      // Review 35.13 — a stray click outside never throws typed reasoning away (Escape and Cancel still close).
      onClose={busy ? undefined : (_e, why) => (why === 'backdropClick' && dirty ? undefined : onClose())}
      fullWidth
      maxWidth={maxWidth}
      aria-labelledby={headingId}
      aria-describedby={textId}
      data-testid={testId}
    >
      <form
        // Review 35.13 — a flex column, so the content scrolls and Cancel/confirm stay pinned (full screen on phones).
        style={DIALOG_FORM_STYLE}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        onKeyDown={(e) => {
          // Review 35.13 — ⌘/Ctrl+Enter only from the reasoning field (never from a button, a plain delete or a key repeat).
          if (!reason || e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.nativeEvent.isComposing) return;
          const target = e.target as HTMLElement;
          if (target.tagName !== 'TEXTAREA' && target.tagName !== 'INPUT') return;
          e.preventDefault();
          if (e.repeat) return;
          void submit();
        }}
      >
        <DialogTitle id={headingId} sx={{ overflowWrap: 'anywhere' }}>
          {title}
        </DialogTitle>
        <DialogContent>
          <Box sx={{ pt: reason ? 1 : 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
            {children !== undefined && children !== null && (childrenAs === 'text' ? (
                <DialogContentText component="div" id={textId}>
                  {children}
                </DialogContentText>
              ) : (
                children
              ))}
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
                helperText={reason.counter && maxLength !== undefined ? `${text.length} / ${maxLength}` : reason.helperText}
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
