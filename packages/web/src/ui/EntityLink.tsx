import { Link, Tooltip, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router';

/**
 * Centralized prefix → detail-route map. Adding a new entity type means
 * updating one place. Multi-char prefixes (`PL-`) must be tried before
 * single-char (`P-`) to avoid false matches.
 *
 * `E-` (Event) is deliberately omitted: events don't have a dedicated
 * detail page in v0.5 (they're embedded in their participating Person
 * pages). EntityLink renders Event IDs as plain text + an "(event)"
 * qualifier to make the entity legible without dead links.
 */
const ROUTE_FOR_PREFIX: Record<string, string> = {
  PL: '/places',
  P: '/people',
  S: '/sources',
  A: '/artifacts',
};

const PREFIX_ORDER = ['PL', 'P', 'S', 'A', 'E'] as const;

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
export function EntityLink({ id, displayName, showQualifier = true }: EntityLinkProps) {
  const info = detectPrefix(id);
  // Story 2.4 patch P14: use `||` so empty-string display_name (a valid
  // wire value the JOIN can return) falls back to the stable id. `??`
  // only catches null/undefined.
  const visible = displayName || id;

  if (info?.route) {
    return (
      <Tooltip title={id} describeChild placement="right">
        <Link
          component={RouterLink}
          to={`${info.route}/${id}`}
          underline="hover"
          color="inherit"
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
