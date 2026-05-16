import type { ReactNode } from 'react';
import { Box, Stack, Typography } from '@mui/material';
import { Icon } from '../../ui';
import type { Conclusion } from './types';

/**
 * Story 3.5.4 — `<ConflictPair>` is the explicit visual primitive for facts
 * with two or more competing statements.
 *
 * Story 2.6 implemented the conflict semantics inline in `<FactsPanel>` (group
 * by `fact`, render a "Disagreement: N sources" caption, keep all statements
 * visible at full opacity, preferred-first via stable sort). This story pulls
 * the *visual contract* out into a dedicated component so:
 *   - tests can assert the emphasis rules in isolation
 *   - the conflict surface is a named DOM node (`data-testid="conflict-pair"`)
 *     that future review-queue and merge surfaces can target
 *   - the "AI as peer, not as feature" voice (UX spec §3.5) is operational:
 *     non-preferred statements are full-opacity equal citizens, never dimmed.
 *
 * **What this component does NOT do**:
 *   - Does NOT render each statement's body. The parent (`<FactsPanel>`)
 *     remains in charge of statement rendering — that path is intertwined
 *     with `expandedId` / `editingId` / `pendingMap` state. ConflictPair
 *     provides the *group-level visual chrome*; the statements live in
 *     `children`.
 *   - Does NOT mutate state. It's display-only.
 *
 * Visual contract:
 *   - A "Two views of this fact" header strip with a `<Icon name="balance">`
 *     marker (UX §11.5 — empty-state-style conflict-as-feature framing).
 *   - The preferred statement is identified by a CSS class
 *     `data-preferred="true"` and rendered with `fontWeight: 600`. The class
 *     is applied via the `preferredId` prop matched against each child's
 *     `data-conclusion-id` attribute (the parent emits this attribute on
 *     its statement-row container).
 */

export interface ConflictPairProps {
  /** Fact key (e.g., 'birth-date'). Renders in the group header. */
  readonly fact: string;
  /** All statements competing on this fact, in display order (preferred first). */
  readonly statements: ReadonlyArray<Conclusion>;
  /** Conclusion id of the preferred statement. Empty string when none. */
  readonly preferredId: string;
  /** Statement rows rendered by the parent. Each row must carry a
   *  `data-conclusion-id` attribute so ConflictPair can apply the preferred
   *  visual emphasis via CSS. */
  readonly children: ReactNode;
}

export function ConflictPair({ fact, statements, preferredId, children }: ConflictPairProps) {
  // No-op render guard. ConflictPair is only meaningful with 2+ statements;
  // single-statement facts go through the existing `<EvidenceClaim>` path.
  if (statements.length < 2) return <>{children}</>;

  // Story 12.2 P5 (review): for exactly 2 statements, render the
  // children in a side-by-side flex row per the Rootline design's
  // split-card form (AC3). For 3+ statements (rare conflict) we keep
  // the vertical stack to avoid squishing.
  const isSplitForm = statements.length === 2;

  return (
    <Box
      data-testid="conflict-pair"
      data-fact={fact}
      data-split={isSplitForm ? 'true' : undefined}
      sx={{
        // The visual emphasis rule lives at this level so every child statement
        // row that carries `data-conclusion-id="${preferredId}"` is bolder
        // without each child knowing. Non-preferred rows are FULL opacity —
        // never dimmed, per UX spec §3.4 ("Both statements visible. Neither
        // feels like an error.").
        [`& [data-conclusion-id="${CSS.escape(preferredId)}"]`]: {
          fontWeight: 600,
        },
      }}
    >
      <Stack
        direction="row"
        spacing={0.5}
        sx={{ alignItems: 'center', px: 1, mt: 1, color: 'warning.main' }}
      >
        <Icon name="balance" style={{ fontSize: '1rem' }} />
        <Typography variant="caption">
          Two views of this fact ({statements.length} statements)
        </Typography>
      </Stack>
      {isSplitForm ? (
        <Stack
          direction="row"
          spacing={2}
          sx={{ alignItems: 'stretch', '& > *': { flex: 1, minWidth: 0 } }}
        >
          {children}
        </Stack>
      ) : (
        children
      )}
    </Box>
  );
}
