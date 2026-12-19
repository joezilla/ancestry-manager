import { Box, Stack, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { EntityLink } from '../../ui';
import type { Evidence } from '../person/types';
import { usePersonName } from './use-person-name';

/**
 * The Evidence recorded on a Source, each with an `id` anchor so a citation
 * link (`/sources/S-…#EV-…`, e.g. from the person page's evidence peek) lands
 * on it: the item scrolls into view and is highlighted.
 */
export function SourceEvidenceList({ evidence }: { evidence: readonly Evidence[] }) {
  const { hash } = useLocation();
  const target = hash.startsWith('#EV-') ? hash.slice(1) : null;
  const [highlight, setHighlight] = useState<string | null>(null);

  useEffect(() => {
    if (!target || !evidence.some((e) => e.id === target)) return;
    const el = document.getElementById(target);
    el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    setHighlight(target);
  }, [target, evidence]);

  if (evidence.length === 0) return null;
  return (
    <Box component="section" aria-labelledby="source-evidence-heading" sx={{ mt: 3 }}>
      <Typography id="source-evidence-heading" variant="h6" component="h2" sx={{ mb: 1 }}>
        Evidence ({evidence.length})
      </Typography>
      <Stack spacing={1}>
        {evidence.map((ev) => {
          const on = ev.id === highlight;
          return (
            <Box
              key={ev.id}
              id={ev.id}
              data-testid={`source-evidence-${ev.id}`}
              data-highlighted={on ? 'true' : undefined}
              aria-current={on ? 'true' : undefined}
              sx={{
                p: 1.5,
                borderRadius: 'var(--radius-md)',
                border: '1px solid',
                borderColor: on ? 'var(--primary-60)' : 'var(--border-1)',
                backgroundColor: on ? 'var(--primary-95)' : 'var(--surface)',
                boxShadow: on ? 'var(--ring)' : 'none',
                scrollMarginTop: 80,
                transition: 'background-color 200ms, border-color 200ms',
              }}
            >
              <Typography
                component="blockquote"
                // Body face: statements run long; the display face is for short titles.
                sx={{ m: 0, fontStyle: 'italic', color: 'var(--fg-1)', lineHeight: 1.55 }}
              >
                “{ev.statement}”
              </Typography>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, mt: 0.75 }}>
                <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
                  surety: {ev.surety}
                </Typography>
                {(ev.subject_refs ?? []).map((ref) => (
                  <SubjectLink key={ref} id={ref} />
                ))}
                <Typography variant="caption" sx={{ ml: 'auto', color: 'var(--fg-3)', fontFamily: 'var(--font-mono)' }}>
                  {ev.id}
                </Typography>
              </Box>
              {ev.reasoning_note && (
                <Typography variant="body2" sx={{ mt: 0.75, color: 'var(--fg-2)' }}>
                  {ev.reasoning_note}
                </Typography>
              )}
            </Box>
          );
        })}
      </Stack>
    </Box>
  );
}

/** A subject of the claim; people show their name once it loads. */
function SubjectLink({ id }: { id: string }) {
  const name = usePersonName(id.startsWith('P-') ? id : undefined);
  return <EntityLink id={id} {...(name ? { displayName: name } : {})} />;
}
