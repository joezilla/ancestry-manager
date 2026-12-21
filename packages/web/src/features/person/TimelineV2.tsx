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

  return (
    <Box data-testid="timeline-v2">
      {groups.map((g) => (
        <TimelineRow
          key={g.key}
          group={g}
          bornDV={bornDV}
          onHoverCitation={onHoverCitation}
        />
      ))}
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
  bornDV: DateValue | null;
  onHoverCitation: (refId: string | null, anchor?: HTMLElement) => void;
}

function TimelineRow({ group, bornDV, onHoverCitation }: TimelineRowProps) {
  const preferred = pickPreferred(group.conclusions, group.fact) ?? group.conclusions[0]!;
  // Age at the (start) date — a range like 'Jul 1943 - Apr 1944' is read by its
  // start; a fact with no readable date has no age (never "age today").
  const age = group.sortKey !== null ? computeAge(bornDV, startDateValue(group.sortKey)) : null;
  const tone = markerTone(group.fact);
  const isConflict = group.conclusions.length > 1;

  return (
    <Box
      data-testid={`timeline-row-${group.fact}`}
      sx={{ display: 'flex', alignItems: 'flex-start', gap: 2, mb: 1.5 }}
    >
      {/* Year + age gutter */}
      <Box sx={{ width: 80, flexShrink: 0, textAlign: 'right', pt: 1 }}>
        <Typography
          sx={{
            fontFamily: 'var(--font-display)',
            fontSize: 22,
            color: 'var(--primary-30)',
            lineHeight: 1.1,
          }}
        >
          {group.groupYear ?? '—'}
        </Typography>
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

      {/* Node dot */}
      <Box
        sx={{
          width: 8,
          height: 8,
          borderRadius: 999,
          backgroundColor: MARKER_COLOR[tone],
          mt: 1.5,
          flexShrink: 0,
        }}
      />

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
