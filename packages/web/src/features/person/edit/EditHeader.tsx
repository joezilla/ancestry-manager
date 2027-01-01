import { Avatar, Box, IconButton, Typography } from '@mui/material';
import { useNavigate } from '../../../ui/useAppNavigate';
import { Icon } from '../../../ui';

/**
 * Story 12.5 — sticky EditHeader: breadcrumb back to `/people/:id` +
 * dirty/saved status pill on the right.
 *
 * Per the design package's PersonProfileEdit.jsx (lines 455–487) and
 * profile-edit.css (lines 8–72): white-ish background with 8px blur
 * backdrop, bottom border, back-arrow + tiny avatar + person name +
 * italic "Edit core profile" label.
 */

export type SaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

export interface EditHeaderProps {
  personId: string;
  personName: string | null;
  initials: string;
  saveStatus: SaveStatus;
  changeCount: number;
  /**
   * Story 12.6 — context label rendered under the person name. Defaults to
   * 'Edit core profile' so Story 12.5 callers stay unchanged; Story 12.6's
   * EditRelationshipsPage passes 'Edit relationships'.
   */
  contextLabel?: string;
}

export function EditHeader({
  personId,
  personName,
  initials,
  saveStatus,
  changeCount,
  contextLabel = 'Edit core profile',
}: EditHeaderProps) {
  const navigate = useNavigate();
  return (
    <Box
      component="header"
      data-testid="edit-header"
      sx={{
        position: 'sticky',
        top: 0,
        zIndex: 10,
        display: 'flex',
        alignItems: 'center',
        gap: 1.5,
        px: 2,
        py: 1.25,
        // Story 35.9 — from the surface token, so dark mode gets a dark bar.
        // Review 35.9 — a solid surface first, for browsers without color-mix().
        background: 'var(--surface)',
        backgroundColor: 'color-mix(in srgb, var(--surface) 96%, transparent)',
        backdropFilter: 'blur(8px)',
        borderBottom: '1px solid var(--border-1)',
      }}
    >
      <IconButton
        onClick={() => navigate(`/people/${personId}`)}
        aria-label={`Back to ${personName ?? personId}`}
        data-testid="edit-header-back"
        sx={{
          width: 36,
          height: 36,
          backgroundColor: 'var(--neutral-94)',
          '&:hover': { backgroundColor: 'var(--neutral-90)' },
        }}
      >
        <Icon name="arrow_back" />
      </IconButton>
      <Avatar sx={{ width: 28, height: 28, fontSize: 12, bgcolor: 'var(--primary-95)', color: 'var(--primary-30)' }}>
        {initials}
      </Avatar>
      <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
        <Typography
          variant="body2"
          sx={{ fontWeight: 500, color: 'var(--fg-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
        >
          {personName ?? personId}
        </Typography>
        <Typography variant="caption" sx={{ color: 'var(--fg-3)', fontStyle: 'italic' }}>
          {contextLabel}
        </Typography>
      </Box>
      <SaveStatusPill saveStatus={saveStatus} changeCount={changeCount} />
    </Box>
  );
}

interface SaveStatusPillProps {
  saveStatus: SaveStatus;
  changeCount: number;
}

function SaveStatusPill({ saveStatus, changeCount }: SaveStatusPillProps) {
  if (saveStatus === 'idle' && changeCount === 0) {
    return null;
  }
  if (saveStatus === 'saved') {
    return (
      <Box
        data-testid="save-status-pill"
        data-save-status="saved"
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.5,
          px: 1.5,
          py: 0.5,
          borderRadius: 999,
          backgroundColor: 'var(--success-container)',
          color: 'var(--primary-30)',
          fontSize: 'var(--text-label, 12px)',
          fontWeight: 500,
        }}
      >
        <Icon name="check_circle" />
        All changes saved
      </Box>
    );
  }
  if (saveStatus === 'error') {
    return (
      <Box
        data-testid="save-status-pill"
        data-save-status="error"
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.5,
          px: 1.5,
          py: 0.5,
          borderRadius: 999,
          backgroundColor: 'var(--error-container)',
          color: 'var(--error)',
          fontSize: 'var(--text-label, 12px)',
          fontWeight: 500,
        }}
      >
        <Icon name="error" />
        Save failed
      </Box>
    );
  }
  // Dirty / saving — pulsing amber dot + count.
  const label = saveStatus === 'saving' ? 'Saving…' : `${changeCount} unsaved`;
  return (
    <Box
      data-testid="save-status-pill"
      data-save-status={saveStatus}
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 0.75,
        px: 1.5,
        py: 0.5,
        borderRadius: 999,
        backgroundColor: 'var(--secondary-95)',
        color: 'var(--secondary-30)',
        fontSize: 'var(--text-label, 12px)',
        fontWeight: 500,
      }}
    >
      <Box
        sx={{
          width: 8,
          height: 8,
          borderRadius: '50%',
          backgroundColor: 'var(--secondary-60)',
          animation: saveStatus === 'dirty' ? 'pulse 1.6s ease-in-out infinite' : undefined,
          '@keyframes pulse': {
            '0%, 100%': { opacity: 1 },
            '50%': { opacity: 0.4 },
          },
        }}
      />
      {label}
    </Box>
  );
}
