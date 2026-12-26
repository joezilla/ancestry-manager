import { useMemo, useState } from 'react';
import {
  Box,
  Chip,
  Collapse,
  IconButton,
  List,
  ListItemButton,
  ListItemText,
  Skeleton,
  Tooltip,
  Typography,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import EditIcon from '@mui/icons-material/Edit';
import { SuretyBadge } from '../../ui';
import { useEvidenceRefs } from './use-evidence-refs';
import { EvidenceClaim } from './EvidenceClaim';
import { ReasoningEditor } from './ReasoningEditor';
import { PendingReviewChip } from './PendingReviewChip';
import type { Conclusion, DateValue } from './types';
import { Can } from '../../auth/Can';

function formatValue(value: Conclusion['value']): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'precision' in value) {
    const dv = value as DateValue;
    switch (dv.precision) {
      case 'exact':
        return dv.value;
      case 'circa':
        return `circa ${dv.value}${dv.tolerance_years ? ` (±${dv.tolerance_years}y)` : ''}`;
      case 'before':
        return `before ${dv.value}`;
      case 'after':
        return `after ${dv.value}`;
      case 'between':
        return `${dv.from}–${dv.to}`;
    }
  }
  try {
    return JSON.stringify(value);
  } catch {
    return '[unrenderable value]';
  }
}

/**
 * Group conclusions by their `fact` field, preserving insertion order for
 * the group key and putting preferred entries first within each group.
 * Used by Story 2.6 conflict display.
 */
function groupByFact(conclusions: Conclusion[]): Array<{ fact: string; entries: Conclusion[] }> {
  const groups: Map<string, Conclusion[]> = new Map();
  for (const c of conclusions) {
    const existing = groups.get(c.fact) ?? [];
    existing.push(c);
    groups.set(c.fact, existing);
  }
  return Array.from(groups.entries()).map(([fact, entries]) => ({
    fact,
    entries: [...entries].sort((a, b) => {
      // Preferred entries first; within "both preferred" / "both non-preferred",
      // preserve insertion order (stable JS sort).
      const ap = a.preferred ? 1 : 0;
      const bp = b.preferred ? 1 : 0;
      return bp - ap;
    }),
  }));
}

export interface FactsPanelProps {
  conclusions: Conclusion[] | undefined;
  isLoading?: boolean;
  /** Person ID, required for the Story 2.6 edit path. Optional for back-compat. */
  personId?: string | undefined;
}

export function FactsPanel({ conclusions, isLoading = false, personId }: FactsPanelProps) {
  // Story 2.5+2.6 review patch P10: memoize `allRefs` so the array
  // identity is stable across re-renders that don't actually change
  // `conclusions`. Without this, `useEvidenceRefs` rebuilds its
  // dedupe-Set and the `useQueries` config array on every render.
  const allRefs = useMemo(
    () => (conclusions ?? []).flatMap((c) => c.evidence_refs ?? []),
    [conclusions],
  );
  const resolvedRefs = useEvidenceRefs(allRefs);

  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  // Story 2.6 v0.5 limitation: pending-review state is component-local. Reset on
  // page navigation. Full survival across reloads requires reading the staged
  // markdown payload — deferred to Epic 7 review queue.
  const [pendingMap, setPendingMap] = useState<Map<string, { requestId: string; proposedReasoning: string }>>(
    new Map(),
  );

  // Story 2.5+2.6 review patches P9/P10: memoize before any conditional
  // return so the hook-call order stays stable across render branches
  // (Rules of Hooks).
  const refMap = useMemo(
    () => new Map(resolvedRefs.map((r) => [r.refId, r])),
    [resolvedRefs],
  );
  const groups = useMemo(() => groupByFact(conclusions ?? []), [conclusions]);

  if (isLoading) {
    return (
      <Box>
        <Typography variant="h6" component="h2" gutterBottom>
          Facts
        </Typography>
        <List dense>
          {Array.from({ length: 4 }).map((_, i) => (
            <Box key={i} sx={{ py: 0.5, px: 1 }}>
              <Skeleton variant="text" width={`${60 - i * 5}%`} />
            </Box>
          ))}
        </List>
      </Box>
    );
  }
  if (!conclusions || conclusions.length === 0) {
    return (
      <Box>
        <Typography variant="h6" component="h2" gutterBottom>
          Facts
        </Typography>
        <Typography variant="body2" color="text.secondary">
          No facts recorded yet.
        </Typography>
      </Box>
    );
  }

  return (
    <Box>
      <Typography variant="h6" component="h2" gutterBottom>
        Facts
      </Typography>
      <List dense disablePadding>
        {groups.map((g) => (
          <Box key={g.fact} sx={{ mb: 1 }}>
            {g.entries.length > 1 && (
              <Typography
                variant="caption"
                color="warning.main"
                sx={{ display: 'block', px: 1, mt: 1 }}
              >
                Disagreement: {g.entries.length} sources
              </Typography>
            )}
            {g.entries.map((c) => {
              const isOpen = expandedId === c.id;
              const isEditing = editingId === c.id;
              const pending = pendingMap.get(c.id);
              return (
                <Box key={c.id}>
                  <ListItemButton
                    onClick={() => setExpandedId(isOpen ? null : c.id)}
                    aria-expanded={isOpen}
                    aria-controls={`evidence-panel-${c.id}`}
                    sx={{ alignItems: 'flex-start', py: 0.5 }}
                  >
                    <ListItemText
                      slotProps={{
                        primary: { component: 'div' },
                        secondary: { component: 'div' },
                      }}
                      primary={
                        <Box
                          component="span"
                          sx={{ fontWeight: c.preferred ? 600 : 400, display: 'inline-flex', alignItems: 'center', gap: 1 }}
                        >
                          <strong>{c.fact}:</strong>
                          <span>{formatValue(c.value)}</span>
                          {g.entries.length > 1 && c.preferred && (
                            <Chip label="preferred" size="small" color="primary" />
                          )}
                        </Box>
                      }
                      secondary={
                        <Box sx={{ mt: 0.5 }}>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                            <SuretyBadge surety={c.surety} size="small" />
                            {pending && personId && (
                              <PendingReviewChip
                                requestId={pending.requestId}
                                scope={{ entityType: 'person', entityId: personId }}
                                proposedReasoning={pending.proposedReasoning}
                                onResolved={() => {
                                  // Story 2.6 review patch P4: clear the
                                  // pendingMap entry so the chip unmounts on
                                  // approve/reject success (zombie-chip fix).
                                  setPendingMap((prev) => {
                                    const next = new Map(prev);
                                    next.delete(c.id);
                                    return next;
                                  });
                                }}
                              />
                            )}
                            {c.reasoning && !isEditing && (
                              <Typography
                                variant="caption"
                                color="text.secondary"
                                sx={{ fontStyle: 'italic' }}
                              >
                                {c.reasoning}
                              </Typography>
                            )}
                            {personId && !isEditing && (
                              <Can cap="write">
                                <Tooltip
                                  title={c.reasoning ? 'Edit reasoning' : 'Add reasoning note'}
                                  describeChild
                                >
                                  <IconButton
                                    size="small"
                                    aria-label={c.reasoning ? `edit reasoning for ${c.fact}` : `add reasoning for ${c.fact}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setEditingId(c.id);
                                    }}
                                  >
                                    <EditIcon fontSize="inherit" />
                                  </IconButton>
                                </Tooltip>
                              </Can>
                            )}
                          </Box>
                          {isEditing && personId && (
                            <Box sx={{ mt: 1 }} onClick={(e) => e.stopPropagation()}>
                              <ReasoningEditor
                                conclusion={c}
                                personId={personId}
                                onClose={() => setEditingId(null)}
                                onStaged={({ requestId, proposedReasoning }) => {
                                  setPendingMap((prev) => {
                                    const next = new Map(prev);
                                    next.set(c.id, { requestId, proposedReasoning });
                                    return next;
                                  });
                                }}
                              />
                            </Box>
                          )}
                        </Box>
                      }
                    />
                    <IconButton
                      size="small"
                      edge="end"
                      aria-label={isOpen ? `collapse evidence for ${c.fact}` : `expand evidence for ${c.fact}`}
                      sx={{ alignSelf: 'center' }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setExpandedId(isOpen ? null : c.id);
                      }}
                    >
                      <ExpandMoreIcon
                        sx={{ transform: isOpen ? 'rotate(180deg)' : 'none', transition: '0.2s' }}
                      />
                    </IconButton>
                  </ListItemButton>
                  <Collapse in={isOpen} unmountOnExit>
                    <Box
                      id={`evidence-panel-${c.id}`}
                      sx={{
                        pl: 4,
                        pr: 2,
                        py: 1,
                        borderLeft: 2,
                        borderColor: 'primary.main',
                        ml: 2,
                      }}
                    >
                      <Typography variant="caption" color="text.secondary" sx={{ mb: 1, display: 'block' }}>
                        Evidence
                      </Typography>
                      {(c.evidence_refs ?? []).length === 0 ? (
                        <Typography variant="body2" color="text.secondary">
                          No supporting Evidence recorded for this Conclusion.
                        </Typography>
                      ) : (
                        (c.evidence_refs ?? []).map((refId) => {
                          const resolved = refMap.get(refId);
                          if (!resolved) return null;
                          return <EvidenceClaim key={refId} resolved={resolved} />;
                        })
                      )}
                    </Box>
                  </Collapse>
                </Box>
              );
            })}
          </Box>
        ))}
      </List>
    </Box>
  );
}
