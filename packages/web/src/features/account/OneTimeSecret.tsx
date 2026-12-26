import { useRef, useState } from 'react';
import { Alert, IconButton, InputAdornment, Stack, TextField, Tooltip } from '@mui/material';
import { Icon } from '../../ui';

/**
 * Story 27.7 — a secret shown once (temporary password, new token), with Copy.
 * Review patch 3: say so when copying failed (no clipboard over plain http on
 * a LAN address) and select the text for a manual copy.
 */
export function OneTimeSecret({ label, value, warning }: { label: string; value: string; warning: string }) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const input = useRef<HTMLInputElement>(null);
  const doCopy = async () => {
    try {
      if (!navigator.clipboard) throw new Error('no clipboard');
      await navigator.clipboard.writeText(value);
      setCopy('copied');
    } catch {
      setCopy('failed');
      input.current?.focus();
      input.current?.select();
    }
  };
  return (
    <Stack spacing={1}>
      <TextField
        label={label}
        value={value}
        fullWidth
        inputRef={input}
        onFocus={(e) => e.target.select()}
        slotProps={{
          input: {
            readOnly: true,
            sx: { fontFamily: 'monospace' },
            endAdornment: (
              <InputAdornment position="end">
                <Tooltip title={copy === 'copied' ? 'Copied' : 'Copy'}>
                  <IconButton aria-label={`Copy ${label.toLowerCase()}`} onClick={() => void doCopy()}>
                    <Icon name={copy === 'copied' ? 'check' : 'content_copy'} />
                  </IconButton>
                </Tooltip>
              </InputAdornment>
            ),
          },
        }}
      />
      <span role="status" aria-live="polite" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
        {copy === 'copied' ? `${label} copied` : ''}
      </span>
      {copy === 'failed' ? (
        <Alert severity="error" role="alert">
          Couldn’t copy automatically. The text is selected: press Ctrl+C (⌘C on a Mac) to copy it.
        </Alert>
      ) : null}
      <Alert severity="warning" role="note">
        {warning}
      </Alert>
    </Stack>
  );
}

/** Review patch 2: a one-time secret's dialog closes only through its Done button. */
export const secretDialogClose = (close: () => void) => (_e: unknown, reason?: 'backdropClick' | 'escapeKeyDown') => {
  if (reason === 'backdropClick' || reason === 'escapeKeyDown') return;
  close();
};
