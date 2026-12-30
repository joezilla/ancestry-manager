import { Link, Tooltip, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router';

/**
 * Centralized prefix → detail-route map. Adding a new entity type means
 * updating one place. Multi-char prefixes (`PL-`, `SG-`) must be tried
 * before single-char (`P-`, `S-`) to avoid false matches.
 *
 * `E-` (Event) is deliberately omitted: events don't have a dedicated
 * detail page in v0.5 (they're embedded in their participating Person
 * pages). EntityLink renders Event IDs as plain text + an "(event)"
 * qualifier to make the entity legible without dead links.
 *
 * `SG-` (Story 8.2) routes to `/smart-groups`. Story 8.3 review P-HIGH-2:
 * smart_group entities can surface in CategoryBrowseView's results when
 * a Smart Group itself carries a `category:` tag; without this entry the
 * EntityLink fell through to non-clickable Typography.
 */
const ROUTE_FOR_PREFIX: Record<string, string> = {
  PL: '/places',
  SG: '/smart-groups',
  AR: '/artifacts', // Story 14.6 — post-Story-13.2 canonical artifact prefix.
  P: '/people',
  S: '/sources',
  A: '/artifacts', // Legacy single-char artifact prefix; kept for back-compat.
  AL: '/albums', // Epic 24
  PH: '/photos', // Epic 24
  CL: '/collections',
};

// Story 14.6 — `AR` listed BEFORE `A` so longest-prefix-first dispatch
// routes the canonical artifact prefix correctly. PL/SG/AR all come
// before their single-char namesakes (P/S/A).
const PREFIX_ORDER = ['PL', 'SG', 'AR', 'AL', 'PH', 'CL', 'P', 'S', 'A', 'E'] as const;

interface PrefixInfo {
  prefix: string;
  route: string | null;
}

function detectPrefix(entityId: string): PrefixInfo | null {
  for (const prefix of PREFIX_ORDER) {
    if (entityId.startsWith(`${prefix}-`)) {
      return { prefix, route: ROUTE_FOR_PREFIX[prefix] ?? null };
    }
  }
  return null;
}

export interface EntityLinkProps {
  id: string;
  /** Visible text. Falls back to the stable id when null/undefined. */
  displayName?: string | null;
  /**
   * When true (default), renders a "(event — no detail page)" qualifier next
   * to Event-prefixed IDs. Pass `false` to suppress (e.g., in tight tables
   * where the qualifier would wrap awkwardly).
   */
  showQualifier?: boolean;
  /**
   * Optional anchor fragment appended to the navigation URL (no leading `#`;
   * one will be added). Used by Story 4.2's custody-chain timeline to deep-link
   * a composite Evidence ref (`S-<ULID>#EV-<ULID>`) so the Source page can
   * scroll to the matching Evidence row when it supports scroll-to-anchor.
   */
  anchor?: string | undefined;
  /** `link` (default): accent colour. `inherit`: takes the surrounding colour (inside pills). */
  tone?: 'link' | 'inherit';
}

/**
 * Renders an entity reference as a clickable link to its detail page.
 *
 * - When a route exists (P/S/A/PL prefixes): `<Link>` with the stable ID in
 *   a Tooltip (describeChild — Tooltip becomes an aria-description, not a
 *   label override; the link's accessible name remains the displayName).
 * - Event (`E-`) prefix: plain `<Typography>` text + optional qualifier
 *   caption (no detail page yet).
 * - Unknown / invalid prefix: plain text, no qualifier (defensive).
 *
 * Per project-context.md Top-10 Rule 3: display labels never primary; the
 * ULID is the stable reference but the user sees the displayName.
 */
export function EntityLink({ id, displayName, showQualifier = true, anchor, tone = 'link' }: EntityLinkProps) {
  const info = detectPrefix(id);
  // Story 2.4 patch P14: use `||` so empty-string display_name (a valid
  // wire value the JOIN can return) falls back to the stable id. `??`
  // only catches null/undefined.
  const visible = displayName || id;
  const anchorSuffix = anchor ? `#${anchor}` : '';

  if (info?.route) {
    return (
      <Tooltip title={anchor ? `${id}#${anchor}` : id} describeChild placement="right">
        <Link
          component={RouterLink}
          to={`${info.route}/${id}${anchorSuffix}`}
          underline="hover"
          // Links look like links: brand accent, underline on hover. `inherit`
          // for a link that sits inside its own styled element (a pill).
          color="inherit"
          sx={
            tone === 'link'
              ? {
                  color: 'var(--accent)',
                  textUnderlineOffset: '2px',
                  '&:hover': { color: 'var(--primary-30)' },
                  '&:focus-visible': { outline: 'none', boxShadow: 'var(--ring)', borderRadius: '2px' },
                }
              : { textUnderlineOffset: '2px' }
          }
        >
          {visible}
        </Link>
      </Tooltip>
    );
  }

  const isEvent = info?.prefix === 'E';
  return (
    <>
      <Tooltip title={id} describeChild placement="right">
        <Typography variant="body2" component="span">
          {visible}
        </Typography>
      </Tooltip>
      {isEvent && showQualifier && (
        <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>
          (event — no detail page)
        </Typography>
      )}
    </>
  );
}
