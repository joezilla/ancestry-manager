import { useState } from 'react';
import { Alert, IconButton, InputAdornment, Stack, TextField, Tooltip } from '@mui/material';
import { Icon } from '../../ui';

/** Story 27.7 — a secret shown once (temporary password, new token), with Copy. */
export function OneTimeSecret({ label, value, warning }: { label: string; value: string; warning: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Stack spacing={1}>
      <TextField
        label={label}
        value={value}
        fullWidth
        slotProps={{
          input: {
            readOnly: true,
            sx: { fontFamily: 'monospace' },
            endAdornment: (
              <InputAdornment position="end">
                <Tooltip title={copied ? 'Copied' : 'Copy'}>
                  <IconButton
                    aria-label={`Copy ${label.toLowerCase()}`}
                    onClick={async () => {
                      await navigator.clipboard?.writeText(value).catch(() => undefined);
                      setCopied(true);
                    }}
                  >
                    <Icon name="content_copy" />
                  </IconButton>
                </Tooltip>
              </InputAdornment>
            ),
          },
        }}
      />
      <Alert severity="warning">{warning}</Alert>
    </Stack>
  );
}
