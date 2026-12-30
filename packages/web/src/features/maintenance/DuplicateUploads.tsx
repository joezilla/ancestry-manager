import { useState } from 'react';
import { Box, Button, Stack, Typography } from '@mui/material';
import { EntityLink, Icon } from '../../ui';
import type { AttachmentInfo, BlobAuditReport } from '../../api/blob-maintenance';

/**
 * Story 32.7 — the same file uploaded more than once (several attachment
 * records, stored once). Fine as it is; listed with the records involved, by
 * name, so duplicates can be tidied from their records if wanted.
 */
const PAGE = 5;

export function DuplicateUploads({ shared, attachments }: { shared: BlobAuditReport['shared_blobs']; attachments: Record<string, AttachmentInfo> }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  if (shared.length === 0) return null;
  const rows = all ? shared : shared.slice(0, PAGE);
  return (
    <Box component="section" aria-labelledby="maint-dupes" data-testid="maintenance-duplicates">
      <Typography id="maint-dupes" variant="h6" component="h2" sx={{ mb: 1.5 }}>
        Files uploaded more than once
      </Typography>
      <Box sx={{ borderRadius: 'var(--radius-lg, 16px)', bgcolor: 'var(--surface)', border: '1px solid var(--border-1)', p: { xs: 1.75, sm: 2.25 } }}>
        <Stack direction="row" spacing={2} sx={{ alignItems: 'center', flexWrap: { xs: 'wrap', sm: 'nowrap' } }} useFlexGap>
          <Icon name="content_copy" style={{ fontSize: 28, color: 'var(--fg-3)' }} aria-hidden />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography component="p" sx={{ fontSize: 16, fontWeight: 600 }}>
              {shared.length} {shared.length === 1 ? 'file was' : 'files were'} uploaded more than once
            </Typography>
            <Typography variant="body2" sx={{ color: 'var(--fg-2)', mt: 0.25 }}>
              Each is stored only once, so this costs no space. Tidying them up is optional.
            </Typography>
          </Box>
          <Button size="small" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls="maint-dupes-list" endIcon={<Icon name={open ? 'expand_less' : 'expand_more'} aria-hidden />}>
            {open ? 'Hide' : 'Show them'}
          </Button>
        </Stack>
        {open && (
          <Box id="maint-dupes-list" sx={{ borderTop: '1px solid var(--border-1)', mt: 1.75 }}>
            {rows.map((g) => {
              const first = g.attachment_ids.map((id) => attachments[id]?.name).find(Boolean);
              const users = g.attachment_ids.flatMap((id) => attachments[id]?.used_by ?? []);
              return (
                <Box key={g.sha256} data-testid="maintenance-duplicate-row" sx={{ py: 1.5, borderBottom: '1px solid var(--border-1)' }}>
                  <Typography component="p" sx={{ fontSize: 14, fontWeight: 600, overflowWrap: 'anywhere' }}>
                    {first ?? 'Unknown attachment'}{' '}
                    <Box component="span" sx={{ fontWeight: 400, color: 'var(--fg-3)' }}>
                      · uploaded {g.attachment_ids.length} times
                    </Box>
                  </Typography>
                  <Typography variant="body2" sx={{ color: 'var(--fg-2)', mt: 0.25, fontSize: 13 }}>
                    {users.length === 0
                      ? 'Not attached to any record'
                      : users.map((u, n) => (
                          <span key={`${u.id}-${n}`}>
                            {n > 0 ? ' · ' : ''}
                            <EntityLink id={u.id} displayName={u.display_name} /> ({u.type ?? 'record'})
                          </span>
                        ))}
                  </Typography>
                </Box>
              );
            })}
            {shared.length > PAGE && (
              <Button size="small" sx={{ mt: 1 }} onClick={() => setAll((v) => !v)}>
                {all ? 'Show fewer' : `Show all ${shared.length}`}
              </Button>
            )}
          </Box>
        )}
      </Box>
    </Box>
  );
}
