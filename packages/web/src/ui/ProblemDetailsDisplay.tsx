import { useState } from 'react';
import { Alert, AlertTitle, Collapse, IconButton, Typography } from '@mui/material';
import { ApiError } from '../api';
import { AUTH_ERROR_TYPES } from '../api/auth-hooks';
import { NoAccess } from '../auth/NoAccess';
import { Icon } from './Icon';

/** Story 27.7 — the server refused for the signed-in role. */
export function isForbidden(error: unknown): boolean {
  return error instanceof ApiError && error.problem.type === AUTH_ERROR_TYPES.forbidden;
}

const DETAIL_MAX_LENGTH = 1000;

/**
 * Severity values accepted by this display. `'success'` is intentionally
 * excluded — this is an error surface; rendering a success-styled chip would
 * mislead users (Story 2.4 review patch P10).
 */
type AlertSeverity = 'error' | 'warning' | 'info';

interface Normalized {
  title: string;
  detail: string;
  status?: number;
  request_id?: string;
}

/**
 * Normalize any error-shaped input into a uniform `{ title, detail, status?,
 * request_id? }` shape so the UI doesn't need to branch on error type.
 *
 * - `ApiError`: structured Problem-Details — full information.
 * - `Error`: title from `.message`, detail from `.stack` in dev (hidden in
 *   prod per NFR21 privacy floor).
 * - unknown / non-Error values: best-effort `String(error)`.
 */
function normalizeError(error: unknown): Normalized {
  if (error instanceof ApiError) {
    const result: Normalized = {
      title: error.problem.title,
      detail: error.problem.detail,
      request_id: error.request_id,
    };
    if (typeof error.problem.status === 'number') {
      result.status = error.problem.status;
    }
    return result;
  }
  if (error instanceof Error) {
    return {
      title: error.message || 'Error',
      detail: import.meta.env.DEV
        ? error.stack ?? '(no stack trace)'
        : '(stack trace hidden in production)',
    };
  }
  return {
    title: 'Unknown error',
    detail: typeof error === 'string' ? error : String(error),
  };
}

function severityForStatus(status: number | undefined): AlertSeverity {
  // Story 2.4 review patch P1/P11: explicit branches across the full HTTP
  // status range. Earlier code fell through to `'error'` for 1xx/2xx and
  // for undefined status, which mis-rendered 200-with-soft-warnings as red.
  if (status === undefined) return 'error';
  if (status >= 500) return 'error';
  if (status >= 400) return 'warning';
  if (status >= 300) return 'info';
  // 1xx / 2xx — rare for an error display (these are success codes), but if
  // a caller surfaces one (e.g., a 200-with-warning Problem-Details), `info`
  // is the right framing.
  if (status >= 100) return 'info';
  return 'error';
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max)}… (truncated, ${s.length} chars)`;
}

export interface ProblemDetailsDisplayProps {
  error: unknown;
  /** Override the default severity (auto-derived from status). */
  severity?: AlertSeverity;
}

/**
 * Polished display for any error that flows through the SPA. Title is
 * user-readable; detail is operator-readable behind a "Show details"
 * expander (project-context.md > Error Handling). Truncates `detail` to
 * 1000 chars to avoid accidentally rendering huge canonical-store content
 * (NFR21 privacy floor — defense-in-depth).
 */
export function ProblemDetailsDisplay({ error, severity }: ProblemDetailsDisplayProps) {
  const [open, setOpen] = useState(false);
  // Story 2.4 review patch P2: `error: null` / `error: undefined` means
  // "nothing to render," not "render an Unknown error." Early-return so
  // callers can pass `query.error` (which is `null` while idle) without
  // wrapping in a conditional.
  if (error == null) return null;
  // Story 27.7 (AC 8): a 403 forbidden is a role limit, not a fault.
  if (isForbidden(error)) return <NoAccess />;
  const normalized = normalizeError(error);
  const resolvedSeverity = severity ?? severityForStatus(normalized.status);
  const detail = truncate(normalized.detail, DETAIL_MAX_LENGTH);

  return (
    <Alert
      severity={resolvedSeverity}
      action={
        <IconButton
          aria-label={open ? 'collapse details' : 'expand details'}
          aria-expanded={open}
          size="small"
          onClick={() => setOpen((v) => !v)}
        >
          <Icon name="expand_more" style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 150ms' }} />
        </IconButton>
      }
    >
      <AlertTitle>{normalized.title}</AlertTitle>
      <Collapse in={open}>
        <Typography variant="body2" sx={{ mt: 1, whiteSpace: 'pre-wrap' }}>
          {detail}
        </Typography>
        {normalized.request_id !== undefined && (
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ mt: 1, display: 'block', fontFamily: 'monospace' }}
          >
            request_id: {normalized.request_id}
          </Typography>
        )}
      </Collapse>
    </Alert>
  );
}
