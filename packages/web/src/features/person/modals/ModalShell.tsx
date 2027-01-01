import type { ReactNode } from 'react';
import {
  Box,
  IconButton,
  Typography,
} from '@mui/material';
import { AppDialog } from '../../../ui/AppDialog';
import { Icon } from '../../../ui';

/**
 * Story 12.7 — `<ModalShell>`: shared chrome for the 4 person-centric
 * modals (Photo / Source / Artifact / AddRelative). Wraps MUI `<AppDialog>`
 * with the design package's `.pum` look:
 *
 *   - scrim with backdrop blur (per `.scrim` in app.css)
 *   - sticky header: overline + h2 + sub-paragraph + close X
 *   - scrollable body
 *   - sticky footer with optional left-side meta + right-side button group
 *
 * Closes on: scrim click (MUI default `onClose`), Escape (MUI default),
 * X button (calls `onClose` directly).
 *
 * Consumers compose the footer themselves (Cancel + Save buttons +
 * optional left-side ProvenanceTag) — keeps this shell focused on layout
 * + close semantics + the consistent visual treatment.
 */

export interface ModalShellProps {
  open: boolean;
  onClose: () => void;
  /** Small uppercase label above the title. */
  overline: string;
  title: string;
  subtitle?: string;
  /** Body content (form fields, dropzones, etc.). Scrollable. */
  children: ReactNode;
  /** Footer content. Typically a `<Box>` with left + right button groups. */
  footer: ReactNode;
  maxWidth?: 'sm' | 'md' | 'lg';
  testId?: string;
}

export function ModalShell({
  open,
  onClose,
  overline,
  title,
  subtitle,
  children,
  footer,
  maxWidth = 'md',
  testId = 'modal-shell',
}: ModalShellProps) {
  // Review patch (MED-Blind-a11y): unique id for the title so the
  // Dialog has an accessible name announced by screen readers.
  const titleId = `${testId}-title`;
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      fullWidth
      maxWidth={maxWidth}
      data-testid={testId}
      aria-labelledby={titleId}
      slotProps={{
        backdrop: {
          sx: {
            backgroundColor: 'rgba(26, 26, 23, 0.46)',
            backdropFilter: 'blur(2px)',
          },
        },
        paper: {
          sx: {
            backgroundColor: 'var(--neutral-99)',
            borderRadius: 'var(--radius-lg, 20px)',
            border: '1px solid var(--border-1)',
            boxShadow: 'var(--elev-4)',
            overflow: 'hidden',
            maxHeight: 'calc(100dvh - 64px)',
          },
        },
      }}
    >
      {/* Header */}
      <Box
        component="header"
        sx={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: 2,
          px: 3,
          pt: 3,
          pb: 2,
          borderBottom: '1px solid var(--border-1)',
          backgroundColor: 'var(--neutral-99)',
        }}
      >
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography
            variant="overline"
            sx={{
              display: 'block',
              color: 'var(--fg-3)',
              letterSpacing: '0.08em',
              mb: 0.5,
            }}
          >
            {overline}
          </Typography>
          <Typography
            id={titleId}
            variant="h5"
            component="h2"
            sx={{
              fontFamily: 'var(--font-display)',
              fontSize: 'var(--text-title-lg, 24px)',
              lineHeight: 1.2,
              color: 'var(--fg-1)',
              mb: subtitle ? 1 : 0,
            }}
          >
            {title}
          </Typography>
          {subtitle && (
            <Typography
              variant="body2"
              sx={{ color: 'var(--fg-2)', fontSize: 13, lineHeight: 1.5 }}
            >
              {subtitle}
            </Typography>
          )}
        </Box>
        <IconButton
          onClick={onClose}
          aria-label="Close"
          data-testid="modal-shell-close"
          sx={{
            color: 'var(--fg-3)',
            mt: -0.5,
            mr: -0.5,
            '&:hover': { color: 'var(--fg-1)' },
          }}
        >
          <Icon name="close" />
        </IconButton>
      </Box>

      {/* Body */}
      <Box
        sx={{
          flex: 1,
          overflow: 'auto',
          px: 3,
          py: 2.5,
          display: 'flex',
          flexDirection: 'column',
          gap: 2,
        }}
      >
        {children}
      </Box>

      {/* Footer */}
      <Box
        component="footer"
        sx={{
          px: 3,
          py: 2,
          borderTop: '1px solid var(--border-1)',
          backgroundColor: 'var(--neutral-96)',
        }}
      >
        {footer}
      </Box>
    </AppDialog>
  );
}
