import { Box, ButtonBase, Card, Typography } from '@mui/material';
import { useState } from 'react';
import { EntityLink, Icon, PlacePill, SuretyBadge, formatPreciseDate } from '../../ui';
import { ClampedText } from './ClampedText';
import { FactMedia } from './FactMedia';
import { extractYear } from './extract-year';
import { MARKER_COLOR, MARKER_ICON, markerTone } from './conclusion-helpers';
import { CitationPill } from './CitationPill';
import type { Conclusion, DateValue, Surety } from './types';

/**
 * Story 12.2 — `<FactCard>`.
 *
 * Renders one Conclusion as a paper-surface card with:
 *   - Surety-tinted 3px left edge
 *   - Type label (overline) + Material Symbols icon per markerTone
 *   - Value (date or fallback) + PlacePill when value carries a place_ref
 *   - Citation pills for each evidence_ref
 *   - AI-staged tertiary tint when created_by.kind === 'agent'
 *   - Family-event variant when conclusion.family === true (forward-prep)
 *
 * Emits `data-conclusion-id={conclusion.id}` so the existing `<ConflictPair>`
 * (Story 3.5.4) wrapper can apply preferred-emphasis CSS.
 */

const SURETY_EDGE_COLOR: Record<Surety, string> = {
  certain: 'var(--primary-40)',
  high: 'var(--primary-60)',
  medium: 'var(--secondary-60)',
  low: 'var(--secondary-70)',
  negligible: 'var(--neutral-70)',
};

export interface FactCardProps {
  conclusion: Conclusion;
  /** Hover handler for citation pills, lifted from FactsTab. */
  onHoverCitation: (refId: string | null, anchor?: HTMLElement) => void;
}

function asDateValue(value: Conclusion['value']): DateValue | null {
  if (!value || typeof value !== 'object') return null;
  if ('precision' in value) return value as DateValue;
  const v = value as Record<string, unknown>;
  if (typeof v['date'] === 'string') {
    return { precision: 'exact', value: v['date'] as string, surety: 'medium' };
  }
  return null;
}

function readPlaceRef(value: Conclusion['value']): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const ref = v['place_ref'];
  return typeof ref === 'string' ? ref : undefined;
}

/** A string key of an object value, trimmed; undefined when absent/blank. */
function str(value: Conclusion['value'], key: string): string | undefined {
  if (!value || typeof value !== 'object' || 'precision' in value) return undefined;
  const v = (value as Record<string, unknown>)[key];
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

const FACT_LABELS: Record<string, string> = { customevent: 'Custom event', custom_event: 'Custom event' };

/** The fact's label: a custom event's own title, else the fact name made readable. */
export function factLabel(c: Conclusion): string {
  return str(c.value, 'title') ?? FACT_LABELS[c.fact] ?? c.fact.replace(/_/g, ' ');
}

function isAiStaged(c: Conclusion): boolean {
  // The Conclusion type doesn't carry created_by directly in our local
  // mirror — read defensively.
  const cb = (c as unknown as { created_by?: { kind?: string } }).created_by;
  return cb?.kind === 'agent';
}

function isFamilyEvent(c: Conclusion): boolean {
  // Story 12.2 P-Edge (review): drop the redundant `'family' in c`
  // guard — property access alone returns undefined safely.
  return (c as unknown as { family?: boolean }).family === true;
}

export function FactCard({ conclusion, onHoverCitation }: FactCardProps) {
  const tone = markerTone(conclusion.fact);
  const dv = asDateValue(conclusion.value);
  const placeRef = readPlaceRef(conclusion.value);
  const dateYear = dv ? extractYear(dv) : null;
  const aiStaged = isAiStaged(conclusion);
  const familyEvent = isFamilyEvent(conclusion);

  // Story 12.2 P-Edge (review): when the value carries only a place
  // (GEDCOM `{place_ref, place_text}` with no `date`), render '—' for
  // the text so we don't leak `{"place_ref":...,"place_text":...}`
  // JSON next to a correctly-rendered PlacePill. The place info is
  // already conveyed by the pill.
  const hasDateLikeShape =
    dv !== null ||
    typeof conclusion.value === 'string' ||
    (conclusion.value &&
      typeof conclusion.value === 'object' &&
      'precision' in conclusion.value);
  // Story 21.5 — the rest of a structured value, as ancestry.com shows it.
  const plainValue = str(conclusion.value, 'value');
  const placeText = placeRef ? undefined : str(conclusion.value, 'place_text');
  const spouseRef = str(conclusion.value, 'spouse_ref');
  const spouseName = str(conclusion.value, 'spouse');
  const description = str(conclusion.value, 'description');
  const hasTitle = str(conclusion.value, 'title') !== undefined;
  const valueText = dv
    ? formatPreciseDate(dv)
    : plainValue
      ? plainValue
      : (placeRef || placeText || spouseRef || spouseName || description || hasTitle) && !hasDateLikeShape
        ? null
        : valueFallback(conclusion.value);

  return (
    <Card
      data-testid={`fact-card-${conclusion.id}`}
      data-conclusion-id={conclusion.id}
      data-tone={tone}
      data-surety={conclusion.surety}
      data-ai-staged={aiStaged ? 'true' : undefined}
      data-family-event={familyEvent ? 'true' : undefined}
      variant="outlined"
      sx={{
        borderLeft: `3px solid ${SURETY_EDGE_COLOR[conclusion.surety]}`,
        borderTopLeftRadius: 0,
        borderBottomLeftRadius: 0,
        p: 1.5,
        mb: 1,
        background: aiStaged
          ? 'linear-gradient(135deg, var(--tertiary-90), var(--tertiary-95, var(--tertiary-90)))'
          : 'var(--surface)',
        ...(familyEvent && { borderStyle: 'dashed' }),
      }}
    >
      {/* Type label + icon */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 0.5 }}>
        <Box sx={{ color: MARKER_COLOR[tone], display: 'inline-flex' }}>
          <Icon name={MARKER_ICON[tone]} />
        </Box>
        <Typography variant="overline" sx={{ color: 'var(--fg-3)' }} data-testid="fact-label">
          {factLabel(conclusion)}
        </Typography>
        {aiStaged && (
          <Box
            data-testid="fact-card-ai-staged-pill"
            component="span"
            sx={{
              ml: 1,
              px: 0.75,
              py: 0.25,
              borderRadius: 999,
              backgroundColor: 'var(--tertiary-80)',
              color: 'var(--tertiary-30)',
              fontSize: 'var(--text-overline)',
            }}
          >
            AI-staged
          </Box>
        )}
        {familyEvent && (
          <Box
            data-testid="fact-card-family-tag"
            component="span"
            sx={{
              ml: 1,
              px: 0.75,
              py: 0.25,
              borderRadius: 999,
              backgroundColor: 'var(--neutral-94)',
              color: 'var(--fg-2)',
              fontSize: 'var(--text-overline)',
            }}
          >
            Family event
          </Box>
        )}
      </Box>

      {/* Value + place */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
        {/* Dates in mono (design system: mono for dates and ids); free-text
            values (an occupation, a property, a name) in the body face. */}
        {valueText !== null && (
          <Typography
            sx={{
              fontSize: dv ? 'var(--text-body)' : 'var(--text-body-lg)',
              ...(dv ? { fontFamily: 'var(--font-mono)' } : {}),
              color: 'var(--fg-1)',
            }}
          >
            {valueText}
          </Typography>
        )}
        {dv && plainValue && (
          <Typography sx={{ fontSize: 'var(--text-body-lg)', color: 'var(--fg-1)' }}>{plainValue}</Typography>
        )}
        {placeRef && <PlacePill placeId={placeRef} year={dateYear ?? undefined} />}
        {placeText && (
          <Box
            component="span"
            data-testid="fact-place-text"
            sx={{ px: 1, py: 0.25, borderRadius: 999, backgroundColor: 'var(--neutral-94)', color: 'var(--fg-2)', fontSize: 'var(--text-body-sm)' }}
          >
            {placeText}
          </Box>
        )}
        {(spouseRef || spouseName) && (
          <Typography variant="body2" component="span" sx={{ color: 'var(--fg-2)' }} data-testid="fact-spouse">
            with{' '}
            {spouseRef ? <EntityLink id={spouseRef} displayName={spouseName ?? null} /> : spouseName}
          </Typography>
        )}
      </Box>

      {description && <ClampedText text={description} />}

      {/* Surety + citations */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1, flexWrap: 'wrap' }}>
        <SuretyBadge surety={conclusion.surety} size="small" />
        <FactCitations refs={conclusion.evidence_refs ?? []} onHover={onHoverCitation} />
        <FactMedia ids={conclusion.attachment_ids ?? []} />
      </Box>
    </Card>
  );
}

// Story 12.2 P-Blind (review): no JSON.stringify leak of raw object
// payloads into the user-facing value slot — render a dash instead.
function valueFallback(value: Conclusion['value']): string {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '—';
  return '—';
}

/** Citations shown before "+N more" (source titles are long; keep cards calm). */
const CITATIONS_SHOWN = 2;

function FactCitations({
  refs,
  onHover,
}: {
  refs: readonly string[];
  onHover: (refId: string | null, anchor?: HTMLElement) => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? refs : refs.slice(0, CITATIONS_SHOWN);
  const hidden = refs.length - shown.length;
  return (
    <>
      {shown.map((ref) => (
        <CitationPill key={ref} refId={ref} onHover={onHover} />
      ))}
      {hidden > 0 && (
        <ButtonBase
          onClick={() => setAll(true)}
          data-testid="fact-citations-more"
          sx={{
            px: 1,
            py: 0.25,
            borderRadius: 999,
            fontSize: 'var(--text-label)',
            fontFamily: 'var(--font-sans)',
            color: 'var(--accent)',
            '&:hover': { backgroundColor: 'var(--neutral-94)' },
            '&:focus-visible': { outline: 'none', boxShadow: 'var(--ring)' },
          }}
        >
          +{hidden} more
        </ButtonBase>
      )}
    </>
  );
}
