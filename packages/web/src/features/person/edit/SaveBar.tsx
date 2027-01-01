import { Box, Button, Typography } from '@mui/material';
import { Icon } from '../../../ui';
import type { SaveStatus } from './EditHeader';

/**
 * Story 12.5 — sticky bottom SaveBar.
 *
 * Per the design package's PersonProfileEdit.jsx (lines 492–515) and
 * profile-edit.css (lines 556–608): glass-morphism backdrop, 36px amber
 * circle badge with the change count in Instrument Serif, attribution
 * copy, and 3 buttons (Preview, Discard, Save changes).
 *
 * Save button shows a spinner-styled label while `saveStatus === 'saving'`.
 */

export interface SaveBarProps {
  changeCount: number;
  saveStatus: SaveStatus;
  personName: string | null;
  onPreview: () => void;
  onDiscard: () => void;
  onSave: () => void;
  /** Suppress the bar when there are no changes AND status is idle / saved. */
  hidden?: boolean;
}

export function SaveBar({
  changeCount,
  saveStatus,
  personName,
  onPreview,
  onDiscard,
  onSave,
  hidden = false,
}: SaveBarProps) {
  if (hidden && changeCount === 0 && saveStatus !== 'saving') return null;
  const isSaving = saveStatus === 'saving';
  const canSave = changeCount > 0 && !isSaving;
  return (
    <Box
      component="footer"
      data-testid="save-bar"
      sx={{
        position: 'sticky',
        bottom: 0,
        zIndex: 10,
        display: 'flex',
        alignItems: 'center',
        gap: 2,
        px: 2,
        py: 1.5,
        // Story 35.9 — from the surface token, so dark mode gets a dark bar.
        // Review 35.9 — a solid surface first, for browsers without color-mix().
        background: 'var(--surface)',
        backgroundColor: 'color-mix(in srgb, var(--surface) 96%, transparent)',
        backdropFilter: 'blur(10px)',
        borderTop: '1px solid var(--border-1)',
        maxWidth: 1080,
        mx: 'auto',
        width: '100%',
      }}
    >
      {/* Left: badge + attribution */}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flex: 1 }}>
        <Box
          data-testid="save-bar-badge"
          sx={{
            width: 36,
            height: 36,
            borderRadius: '50%',
            backgroundColor: changeCount > 0 ? 'var(--secondary-60)' : 'var(--neutral-90)',
            color: changeCount > 0 ? 'var(--secondary-10, #2b1c00)' : 'var(--fg-3)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontFamily: 'var(--font-display, "Instrument Serif", serif)',
            fontSize: 22,
            fontWeight: 400,
            flexShrink: 0,
          }}
        >
          {changeCount}
        </Box>
        <Box>
          <Typography variant="body2" sx={{ fontWeight: 500, color: 'var(--fg-1)' }}>
            {changeCount === 0
              ? 'No pending changes'
              : `${changeCount} pending change${changeCount === 1 ? '' : 's'} · Saved as You (human)`}
          </Typography>
          <Typography variant="caption" sx={{ color: 'var(--fg-3)' }}>
            {changeCount === 0
              ? 'Edit any field above to start a draft.'
              : `These will appear in ${personName ?? 'this person'}'s edit history.`}
          </Typography>
        </Box>
      </Box>

      {/* Right: action buttons */}
      <Box sx={{ display: 'flex', gap: 0.75 }}>
        <Button
          variant="text"
          startIcon={<Icon name="visibility" />}
          disabled={changeCount === 0 || isSaving}
          onClick={onPreview}
          data-testid="save-bar-preview"
        >
          Preview
        </Button>
        <Button
          variant="text"
          disabled={changeCount === 0 || isSaving}
          onClick={onDiscard}
          data-testid="save-bar-discard"
        >
          Discard
        </Button>
        <Button
          variant="contained"
          startIcon={<Icon name="save" />}
          disabled={!canSave}
          onClick={onSave}
          data-testid="save-bar-save"
          sx={{
            backgroundColor: 'var(--primary-40)',
            '&:hover': { backgroundColor: 'var(--primary-30)' },
          }}
        >
          {isSaving ? 'Saving…' : 'Save changes'}
        </Button>
      </Box>
    </Box>
  );
}
