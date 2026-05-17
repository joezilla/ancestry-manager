import { Box, Paper, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { Icon } from '../../../ui';

/**
 * Story 12.5 — section-card wrapper for the 4 edit sections (name forms,
 * sex, born, died).
 *
 * Per the design package's PersonProfileEdit.jsx EditSection component
 * (lines 258–274) and profile-edit.css (lines 132–166): icon-tile +
 * title + optional subtitle + optional right-aligned action button +
 * body container.
 */

export interface EditSectionProps {
  icon: string;
  title: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
  testId?: string;
}

export function EditSection({
  icon,
  title,
  subtitle,
  action,
  children,
  testId,
}: EditSectionProps) {
  return (
    <Paper
      component="section"
      data-testid={testId ?? `edit-section-${title.toLowerCase().replace(/\s+/g, '-')}`}
      elevation={1}
      sx={{
        backgroundColor: 'var(--neutral-99)',
        border: '1px solid var(--border-1)',
        borderRadius: 'var(--radius-md, 16px)',
        p: 3,
        mb: 2.25,
      }}
    >
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1.5,
          mb: 2,
        }}
      >
        <Box
          sx={{
            width: 40,
            height: 40,
            borderRadius: 'var(--radius-sm, 8px)',
            backgroundColor: 'var(--primary-95)',
            color: 'var(--primary-40)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <Icon name={icon} />
        </Box>
        <Box sx={{ flex: 1 }}>
          <Typography
            variant="h6"
            component="h2"
            sx={{ fontSize: 18, fontWeight: 600, lineHeight: 1.3 }}
          >
            {title}
          </Typography>
          {subtitle && (
            <Typography variant="caption" sx={{ color: 'var(--fg-2)', fontSize: 13 }}>
              {subtitle}
            </Typography>
          )}
        </Box>
        {action && <Box>{action}</Box>}
      </Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.75 }}>{children}</Box>
    </Paper>
  );
}
