import { Box, Stack, Typography } from '@mui/material';
import { SectionHeading } from '../../ui';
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
      <SectionHeading id="source-evidence-heading" count={evidence.length}>
        Evidence
      </SectionHeading>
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
                // Card per the design system: paper, hairline, elev-1; the
                // linked-to item gets the amber selection outline + halo.
                p: 2,
                borderRadius: 'var(--radius-lg)',
                border: '1px solid var(--border-1)',
                backgroundColor: 'var(--neutral-99)',
                boxShadow: on ? '0 0 0 2px var(--secondary-60), 0 0 0 6px var(--secondary-95)' : 'var(--elev-1)',
                scrollMarginTop: 80,
                transition: 'box-shadow 240ms cubic-bezier(0.2, 0, 0, 1)',
              }}
            >
              {/* The statement is the record's own words; it often carries its
                  own quotation marks, so none are added. */}
              <Typography variant="body2" sx={{ color: 'var(--fg-1)', lineHeight: 1.6, whiteSpace: 'pre-line' }}>
                {ev.statement}
              </Typography>
              {ev.reasoning_note && (
                <Typography variant="body2" sx={{ mt: 1, color: 'var(--fg-2)' }}>
                  {ev.reasoning_note}
                </Typography>
              )}
              <Box
                sx={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'baseline',
                  columnGap: 1,
                  rowGap: 0.5,
                  mt: 1.25,
                  pt: 1.25,
                  borderTop: '1px solid var(--border-1)',
                }}
              >
                <Typography variant="caption" component="span" sx={{ color: 'var(--fg-3)' }}>
                  {suretyLabel(ev.surety)}
                  {(ev.subject_refs ?? []).length > 0 && (
                    <>
                      {' · About '}
                      {(ev.subject_refs ?? []).map((ref, i) => (
                        <Box component="span" key={ref}>
                          {i > 0 && ', '}
                          <SubjectLink id={ref} />
                        </Box>
                      ))}
                    </>
                  )}
                </Typography>
                <Typography
                  component="code"
                  sx={{ ml: 'auto', color: 'var(--fg-3)', fontFamily: 'var(--font-mono)', fontSize: 'var(--text-label)' }}
                >
                  {ev.id}
                </Typography>
              </Box>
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

function suretyLabel(surety: string): string {
  return `${surety.charAt(0).toUpperCase()}${surety.slice(1)} surety`;
}
