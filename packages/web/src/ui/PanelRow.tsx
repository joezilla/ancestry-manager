import { Box, ButtonBase, Typography } from '@mui/material';
import type { DragEvent, ReactNode } from 'react';
import { Icon } from './Icon';
import { IdCopy } from './IdCopy';
import { ChangeMark } from './ChangeMark';
import { Link } from './Link';

/**
 * The library column's rows (Otlet design system,
 * LibraryPanel): at least 56 px tall, a 40 px tile, the name and a count line;
 * the selected row in the accent with `aria-current="page"`. Used by Albums,
 * Sources and History.
 */

export function PanelRow({
  to,
  selected,
  dim,
  thumb,
  title,
  sub,
  chevron,
  onClick,
  testId,
  drag,
  dropping,
  dropProps,
  idCopy,
  mark,
}: {
  to: string;
  selected: boolean;
  dim?: boolean | undefined;
  thumb: ReactNode;
  title: string;
  /** The count line (a node: a branch's "· 2 new" is bold). */
  sub: ReactNode;
  chevron?: boolean | undefined;
  onClick?: (() => void) | undefined;
  testId?: string | undefined;
  drag?: { onDragStart: (e: DragEvent) => void; onDragEnd: () => void } | undefined;
  dropping?: boolean | undefined;
  dropProps?: object | undefined;
  /** The record's id behind a copy icon at the right, outside the link (ui-rules §3.2). */
  idCopy?: string | undefined;
  /** The record whose branch marker (New / Changed) follows the name and count. */
  mark?: string | undefined;
}) {
  const row = (
    <ButtonBase
      component={Link}
      to={to}
      onClick={onClick}
      aria-current={selected ? 'page' : undefined}
      data-testid={testId}
      draggable={!!drag}
      {...(drag ?? {})}
      {...(dropProps ?? {})}
      sx={{
        width: '100%',
        minHeight: 56,
        px: 1.25,
        py: 0.75,
        gap: 1.5,
        justifyContent: 'flex-start',
        textAlign: 'left',
        borderRadius: 'var(--radius-md)',
        color: 'var(--fg-1)',
        backgroundColor: selected ? 'var(--accent-bg)' : dropping ? 'var(--secondary-95)' : 'transparent',
        outline: dropping ? '2px dashed var(--secondary-50)' : 'none',
        '&:hover': { backgroundColor: selected ? 'var(--accent-bg)' : 'var(--neutral-96)' },
        '&.Mui-focusVisible': { outline: '2px solid transparent', outlineOffset: -2, boxShadow: 'inset var(--ring)' },
      }}
    >
      <Box sx={{ width: 40, height: 40, flexShrink: 0, borderRadius: 'var(--radius-sm)', overflow: 'hidden', opacity: dim ? 0.35 : 1 }}>{thumb}</Box>
      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <Typography noWrap sx={{ fontSize: 14, fontWeight: selected ? 600 : 500, lineHeight: 1.4, color: selected ? 'var(--accent)' : 'var(--fg-1)' }}>
          {title}
        </Typography>
        <Typography noWrap sx={{ fontSize: 12, lineHeight: 1.4, color: 'var(--fg-3)' }}>
          {sub}
        </Typography>
      </Box>
      {mark && <ChangeMark id={mark} inRow />}
      {chevron && <Icon name="chevron_right" style={{ color: 'var(--fg-3)' }} />}
    </ButtonBase>
  );
  if (!idCopy) return row;
  // A button inside the link would be invalid HTML: the copy icon sits over the row's right edge.
  return (
    <Box sx={{ position: 'relative', '& > a': { pr: 5.5 } }}>
      {row}
      {/* ui-rules §4.5: a 40 px touch target below md (32 px above, as everywhere). */}
      <Box sx={{ position: 'absolute', right: 4, top: '50%', transform: 'translateY(-50%)', '& .id-copy': { width: { xs: '40px !important', md: '32px !important' }, height: { xs: '40px !important', md: '32px !important' } } }}>
        <IdCopy id={idCopy} />
      </Box>
    </Box>
  );
}

export function LibIcon({ name, on }: { name: string; on: boolean }) {
  return (
    <Box sx={{ width: '100%', height: '100%', backgroundColor: 'var(--surface-variant)', display: 'grid', placeItems: 'center' }}>
      <Icon name={name} style={{ color: on ? 'var(--accent)' : 'var(--fg-2)' }} />
    </Box>
  );
}

/** The grab bar at the top of a bottom sheet. */
export function SheetHandle() {
  return <Box aria-hidden sx={{ flexShrink: 0, width: 40, height: 4, mx: 'auto', mt: 1.25, mb: 0.25, borderRadius: 999, backgroundColor: 'var(--border-3)' }} />;
}
