import { Box, ButtonBase, Fab, Typography } from '@mui/material';
import { ChangeMark, useChangeMarker } from './ChangeMark';
import type { ReactNode } from 'react';
import { Icon } from './Icon';
import { IdCopy } from './IdCopy';

/**
 * The page title row (Otlet design system, PageTitleRow):
 * a serif title with its facts line, the filter button and one main action;
 * on phones the title opens the screen's list and the main action is a FAB.
 * Used by Albums, Sources and History.
 */

/** How the title row behaves: a panel toggle on wide screens; on phones the title opens the screen's list as a sheet. */
export interface Head {
  phone: boolean;
  toggle: ReactNode;
  openList: () => void;
  listOpen: boolean;
}

/** The title row: panel toggle (or, on phones, a title that opens the list), the facts line, filter and actions. */
export function TitleBar({
  head,
  title,
  idCopy,
  meta,
  above,
  actions,
  filterButton,
  titleTestId = 'sources-title-button',
  metaTestId = 'sources-meta',
}: {
  head: Head;
  title: string;
  idCopy?: string;
  meta: string;
  above?: ReactNode;
  actions?: ReactNode;
  filterButton: ReactNode;
  titleTestId?: string;
  metaTestId?: string;
}) {
  const marked = useChangeMarker(idCopy) !== null;
  const heading = head.phone ? (
    <ButtonBase
      onClick={head.openList}
      aria-haspopup="dialog"
      aria-expanded={head.listOpen}
      data-testid={titleTestId}
      sx={{ justifyContent: 'flex-start', textAlign: 'left', minHeight: 44, borderRadius: 'var(--radius-sm)', color: 'var(--fg-1)', '&.Mui-focusVisible': { outline: '2px solid transparent', boxShadow: 'var(--ring)' } }}
    >
      <Box component="span" sx={{ fontFamily: 'var(--font-display)', fontWeight: 400, fontSize: 30, lineHeight: 1.1, letterSpacing: '-0.01em', textWrap: 'balance', overflowWrap: 'anywhere' }}>
        {title}
        <Icon name="unfold_more" style={{ fontSize: 24, marginLeft: 6, verticalAlign: -3, color: 'var(--accent)' }} />
      </Box>
    </ButtonBase>
  ) : (
    title
  );
  return (
    <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: { xs: 0.5, sm: 1.5 }, flexWrap: head.phone ? 'nowrap' : 'wrap', pl: 2, pr: { xs: 1, sm: 2 }, pt: { xs: 1.5, sm: 2 }, pb: { xs: 1.5, sm: 1.75 } }}>
      {head.toggle && <Box sx={{ pt: 0.5 }}>{head.toggle}</Box>}
      <Box sx={{ flex: '1 1 200px', minWidth: 0 }}>
        {above}
        {/* Wraps only with a marker, so a long title keeps its IdCopy beside it otherwise. */}
        <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: marked ? 'wrap' : 'nowrap', gap: 0.5, minWidth: 0 }}>
          <Typography component="h1" sx={{ fontFamily: 'var(--font-display)', fontWeight: 400, fontSize: 'var(--text-headline)', lineHeight: 1.15, letterSpacing: '-0.01em', overflowWrap: 'anywhere', minWidth: 0 }}>
            {heading}
          </Typography>
          {idCopy && <IdCopy id={idCopy} />}
          {idCopy && <ChangeMark id={idCopy} focusable testId="record-change-mark" />}
        </Box>
        <Typography variant="body2" sx={{ mt: 0.25, color: 'var(--fg-3)' }} data-testid={metaTestId}>
          {meta}
        </Typography>
      </Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: head.phone ? 'nowrap' : 'wrap', ml: 'auto', pt: head.phone ? (above ? 3.5 : 0) : 0 }}>
        {filterButton}
        {actions}
      </Box>
    </Box>
  );
}

/** Phones: the page's main action as a floating button at the bottom right ("New collection", "Add photos"). */
export function AddFab({ label, icon = 'add', onClick, testId }: { label: string; icon?: string; onClick: () => void; testId?: string }) {
  return (
    <Fab color="primary" aria-label={label} title={label} onClick={onClick} data-testid={testId} sx={{ position: 'fixed', right: 16, bottom: 'calc(24px + env(safe-area-inset-bottom))', zIndex: 3, width: 56, height: 56, borderRadius: '16px', boxShadow: 'var(--elev-3)' }}>
      <Icon name={icon} style={{ fontSize: 26 }} />
    </Fab>
  );
}
