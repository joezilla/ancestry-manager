import { Box, Typography } from '@mui/material';
import { useMemo } from 'react';
import { extractYear } from './extract-year';
import { compareFacts, factSortKey } from './timeline-sort';
import { computeAge } from './compute-age';
import {
  BORN_FACTS,
  MARKER_COLOR,
  markerTone,
  pickPreferred,
  pickPreferredAcrossFacts,
} from './conclusion-helpers';
import { ConflictPair } from './ConflictPair';
import { FactCard } from './FactCard';
import type { Conclusion, DateValue } from './types';

/**
 * Story 12.2 — `<TimelineV2>`.
 *
 * Vertical fact rail. For each `fact` group (sorted by year ascending,
 * undated last):
 *   - Year + age gutter on the left (year in serif display font, age
 *     mono below — derived via computeAge against the focal person's
 *     preferred born/birth Conclusion).
 *   - Node dot between gutter and card (color from markerTone).
 *   - One or more FactCards on the right; multi-Conclusion fact groups
 *     are wrapped in ConflictPair (Story 3.5.4) which emphasizes the
 *     preferred row via CSS targeting `data-conclusion-id`.
 */

export interface TimelineV2Props {
  conclusions: Conclusion[] | undefined;
  onHoverCitation: (refId: string | null, anchor?: HTMLElement) => void;
}

interface FactGroup {
  /** Stable key: the event type for one-off events, otherwise one per record. */
  key: string;
  fact: string;
  conclusions: Conclusion[];
  /** Year of the preferred conclusion in the group (for the gutter). */
  groupYear: number | null;
  /** YYYYMMDD of its (start) date, for ordering. */
  sortKey: number | null;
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

// Story 12.2 P4 (review): canonicalize fact aliases so birth/born and
// death/died group as one timeline row. Each canonical key carries the
// preferred display fact (the first alias hit in the data) so the row
// label is honest to what the user wrote.
const FACT_ALIASES: Record<string, string> = {
  born: 'birth',
  birth: 'birth',
  died: 'death',
  death: 'death',
  married: 'marriage',
  marriage: 'marriage',
};

function canonicalFact(fact: string): string {
  return FACT_ALIASES[fact.toLowerCase()] ?? fact;
}

/**
 * One-off events: two records of the same kind are competing versions of
 * one event (shown together, preferred first). Everything else — residence,
 * occupation, education, marriage, custom events… — happens many times, so
 * each record is its own row in date order.
 */
const ONE_OFF_FACTS = new Set(['birth', 'baptism', 'christening', 'death', 'burial', 'cremation', 'name', 'sex']);

function groupByFact(conclusions: Conclusion[]): FactGroup[] {
  // Bucket one-off events by canonical key (so birth+born collapse). The
  // displayed `fact` per group is the FIRST alias seen, preserving the
  // user's convention rather than overwriting with the canonical form.
  const map = new Map<string, { displayFact: string; list: Conclusion[] }>();
  for (const [i, c] of conclusions.entries()) {
    const canonical = canonicalFact(c.fact);
    const key = ONE_OFF_FACTS.has(canonical) ? canonical : `${canonical}:${c.id ?? i}`;
    const existing = map.get(key);
    if (existing) {
      existing.list.push(c);
    } else {
      map.set(key, { displayFact: c.fact, list: [c] });
    }
  }
  const groups: FactGroup[] = [];
  for (const [key, { displayFact, list }] of map.entries()) {
    const preferred = pickPreferred(list, list[0]!.fact) ?? list[0]!;
    const yStr = extractYear(preferred.value);
    const groupYear = yStr ? Number.parseInt(yStr, 10) : null;
    groups.push({ key, fact: displayFact, conclusions: list, groupYear, sortKey: factSortKey(preferred.value) ?? (groupYear !== null ? groupYear * 10000 : null) });
  }
  // Stable sort: same-date rows keep their recorded order; undated rows sink to the bottom.
  return groups.sort((a, b) =>
    a.sortKey === null && b.sortKey === null ? a.fact.localeCompare(b.fact) : compareFacts(a, b),
  );
}

export function TimelineV2({ conclusions, onHoverCitation }: TimelineV2Props) {
  const groups = useMemo(() => groupByFact(conclusions ?? []), [conclusions]);
  const bornC = useMemo(
    () => pickPreferredAcrossFacts(conclusions, BORN_FACTS),
    [conclusions],
  );
  const bornDV = bornC ? asDateValue(bornC.value) : null;

  if (groups.length === 0) {
    return (
      <Typography color="text.secondary" data-testid="timeline-v2-empty">
        No facts recorded yet.
      </Typography>
    );
  }

  // Runs of rows in the same year: the year is shown once, and the rows'
  // dots sit on one rail that breaks between years.
  const years: Array<{ year: number | null; rows: FactGroup[] }> = [];
  for (const g of groups) {
    const y = g.sortKey !== null ? Math.floor(g.sortKey / 10000) : g.groupYear;
    const last = years[years.length - 1];
    if (last && last.year === y) last.rows.push(g);
    else years.push({ year: y, rows: [g] });
  }

  return (
    <Box data-testid="timeline-v2">
      {years.map(({ year, rows }) => {
        let shownAge: number | null = null;
        return (
          <Box key={`${year ?? 'undated'}-${rows[0]!.key}`} data-testid={`timeline-year-${year ?? 'undated'}`} sx={{ mb: 2.5 }}>
            {rows.map((g, i) => {
              const age = g.sortKey !== null ? computeAge(bornDV, startDateValue(g.sortKey)) : null;
              // Age under the year on the first row; on later rows only when it changes.
              const showAge = age !== null && (i === 0 || age !== shownAge);
              if (showAge) shownAge = age;
              return (
                <TimelineRow
                  key={g.key}
                  group={g}
                  year={i === 0 ? (year ?? null) : undefined}
                  age={showAge ? age : null}
                  railAbove={i > 0}
                  railBelow={i < rows.length - 1}
                  onHoverCitation={onHoverCitation}
                />
              );
            })}
          </Box>
        );
      })}
    </Box>
  );
}

/** A DateValue for a YYYYMMDD sort key (00 = unknown month/day). */
function startDateValue(key: number): DateValue {
  const y = Math.floor(key / 10000);
  const m = Math.floor(key / 100) % 100;
  const d = key % 100;
  const pad = (n: number) => String(n).padStart(2, '0');
  const value = m ? (d ? `${y}-${pad(m)}-${pad(d)}` : `${y}-${pad(m)}`) : String(y);
  return { precision: 'exact', value, surety: 'medium' } as DateValue;
}

interface TimelineRowProps {
  group: FactGroup;
  /** The year label: a number or null ("—") on a year's first row; undefined on the rows after it. */
  year: number | null | undefined;
  /** Age at the row's (start) date, or null to show none. */
  age: number | null;
  /** Connect this row's dot to the previous / next row of the same year. */
  railAbove: boolean;
  railBelow: boolean;
  onHoverCitation: (refId: string | null, anchor?: HTMLElement) => void;
}

/** Gap between rows of the same year; the rail spans it. */
const ROW_GAP = 8;
/** Dot centre from the top of a row, level with the card's first line. */
const DOT_Y = 16;

function TimelineRow({ group, year, age, railAbove, railBelow, onHoverCitation }: TimelineRowProps) {
  const preferred = pickPreferred(group.conclusions, group.fact) ?? group.conclusions[0]!;
  const tone = markerTone(group.fact);
  const isConflict = group.conclusions.length > 1;

  return (
    <Box
      data-testid={`timeline-row-${group.fact}`}
      data-year-start={year !== undefined ? 'true' : undefined}
      sx={{ display: 'flex', alignItems: 'stretch', gap: 2, mb: railBelow ? `${ROW_GAP}px` : 0 }}
    >
      {/* Year + age gutter: the year once per year */}
      <Box sx={{ width: 80, flexShrink: 0, textAlign: 'right', pt: 1 }}>
        {year !== undefined && (
          <Typography
            sx={{
              fontFamily: 'var(--font-display)',
              fontSize: 22,
              color: 'var(--primary-30)',
              lineHeight: 1.1,
            }}
          >
            {year ?? '—'}
          </Typography>
        )}
        {age !== null && (
          <Typography
            sx={{
              fontFamily: 'var(--font-mono)',
              fontSize: 'var(--text-overline)',
              color: 'var(--fg-3)',
            }}
          >
            age {age}
          </Typography>
        )}
      </Box>

      {/* Node dot on the year's rail */}
      <Box aria-hidden sx={{ position: 'relative', width: 8, flexShrink: 0 }}>
        {railAbove && (
          <Box data-rail="above" sx={{ position: 'absolute', left: 3, width: 2, top: -ROW_GAP, height: DOT_Y + ROW_GAP, backgroundColor: 'var(--primary-80)' }} />
        )}
        {railBelow && (
          <Box data-rail="below" sx={{ position: 'absolute', left: 3, width: 2, top: DOT_Y, bottom: -ROW_GAP, backgroundColor: 'var(--primary-80)' }} />
        )}
        <Box
          sx={{
            position: 'absolute',
            top: DOT_Y - 4,
            left: 0,
            width: 8,
            height: 8,
            borderRadius: 999,
            backgroundColor: MARKER_COLOR[tone],
            boxShadow: '0 0 0 2px var(--neutral-98, #f7f3ec)',
          }}
        />
      </Box>

      {/* Card(s) */}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        {isConflict ? (
          <ConflictPair
            fact={group.fact}
            statements={group.conclusions}
            preferredId={preferred.id}
          >
            {group.conclusions.map((c) => (
              <FactCard
                key={c.id}
                conclusion={c}
                onHoverCitation={onHoverCitation}
              />
            ))}
          </ConflictPair>
        ) : (
          <FactCard
            conclusion={preferred}
            onHoverCitation={onHoverCitation}
          />
        )}
      </Box>
    </Box>
  );
}
