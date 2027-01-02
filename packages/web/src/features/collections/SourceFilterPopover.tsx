import { Box, Button, ButtonBase, Drawer, Popover, Typography, useMediaQuery, useTheme } from '@mui/material';
import type { LibrarySource } from '../../api/collections';
import { ChipGroup, GroupTitle, YearInput } from '../albums/FilterPopover';
import { SheetHandle } from '../../ui/PanelRow';
import { decades, facets, matches, NO_FILTER, pickDecade, sourceCount, type FileKey, type NeedKey, type SourceFilter } from './source-library';

/**
 * Sources redesign — the filter: a period (tap the decade bars or type the
 * years), people, kind, files and what still needs work. Every change applies
 * at once; the counts are for the sources in view. On phones it is a bottom
 * sheet with Clear all and Show pinned at its foot. Same look as the albums
 * filter.
 */
export function SourceFilterPopover({
  anchor,
  onClose,
  sources,
  filter,
  onChange,
}: {
  anchor: HTMLElement | null;
  onClose: () => void;
  /** The sources in view (a collection and those inside it, or the whole library). */
  sources: LibrarySource[];
  filter: SourceFilter;
  onChange: (f: SourceFilter) => void;
}) {
  const bars = decades(sources);
  const max = Math.max(1, ...bars.map((b) => b.count));
  const ranged = !!(filter.from || filter.to);
  const f = facets(sources);
  const hits = sources.filter((s) => matches(s, filter)).length;
  const flip = (key: 'people' | 'kinds' | 'files' | 'needs', v: string) => {
    const cur = filter[key] as string[];
    onChange({ ...filter, [key]: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v] });
  };
  const theme = useTheme();
  const phone = !useMediaQuery(theme.breakpoints.up('sm'));

  const body = (
    <>
      <Box>
        <GroupTitle>Period</GroupTitle>
        {bars.length > 0 && (
          <>
            <Box role="group" aria-label="Pick decades" sx={{ display: 'flex', alignItems: 'flex-end', gap: '3px' }}>
              {bars.map((b) => {
                const on = ranged && b.start + 9 >= (filter.from ?? 0) && b.start <= (filter.to ?? 9999);
                return (
                  <ButtonBase
                    key={b.start}
                    aria-label={`${b.start}s, ${sourceCount(b.count)}`}
                    aria-pressed={on}
                    title={`${b.start}s, ${sourceCount(b.count)}`}
                    onClick={() => onChange({ ...filter, ...pickDecade(filter, b.start) })}
                    sx={{ flex: '1 1 0', minWidth: 0, height: 72, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', borderRadius: '4px 4px 0 0', '&.Mui-focusVisible': { outline: '2px solid transparent', boxShadow: 'var(--ring)' } }}
                  >
                    <Box sx={{ width: '100%', height: Math.max(b.count ? 6 : 2, Math.round((b.count / max) * 64)), borderRadius: '4px 4px 0 0', backgroundColor: on ? 'var(--primary-50)' : ranged ? 'var(--neutral-80)' : 'var(--primary-90)' }} />
                  </ButtonBase>
                );
              })}
            </Box>
            <Box aria-hidden sx={{ display: 'flex', gap: '3px', mt: 0.5, pt: 0.5, borderTop: '1px solid var(--border-2)' }}>
              {bars.map((b, i) => (
                <Box key={b.start} sx={{ flex: '1 1 0', minWidth: 0, textAlign: 'center', fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--fg-3)', overflow: 'hidden' }}>
                  {bars.length <= 12 || i % Math.ceil(bars.length / 12) === 0 ? `’${String(b.start).slice(2, 4)}` : ''}
                </Box>
              ))}
            </Box>
          </>
        )}
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, mt: 1.25 }}>
          <YearInput label="From year" placeholder="From" value={filter.from} onCommit={(from) => onChange({ ...filter, from })} />
          <Typography variant="body2" sx={{ color: 'var(--fg-3)' }}>
            to
          </Typography>
          <YearInput label="To year" placeholder="To" value={filter.to} onCommit={(to) => onChange({ ...filter, to })} />
        </Box>
      </Box>
      <ChipGroup name="People" options={f.people} selected={filter.people} onFlip={(v) => flip('people', v)} />
      <ChipGroup name="Kind" options={f.kinds} selected={filter.kinds} onFlip={(v) => flip('kinds', v)} />
      <ChipGroup name="Files" options={f.files} selected={filter.files} onFlip={(v) => flip('files', v as FileKey)} />
      <ChipGroup name="Needs work" options={f.needs} selected={filter.needs} onFlip={(v) => flip('needs', v as NeedKey)} />
    </>
  );
  const footer = (
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.5, pt: 1.5, borderTop: '1px solid var(--border-2)' }}>
      <Button onClick={() => onChange(NO_FILTER)}>Clear all</Button>
      <Button variant="contained" onClick={onClose} data-testid="source-filter-show">
        Show {sourceCount(hits)}
      </Button>
    </Box>
  );

  if (phone) {
    return (
      <Drawer
        anchor="bottom"
        open={!!anchor}
        onClose={onClose}
        slotProps={{ paper: { sx: { maxHeight: '90dvh', borderRadius: '24px 24px 0 0', backgroundColor: 'var(--surface)', display: 'flex', flexDirection: 'column' } } }}
      >
        <Box component="section" aria-label="Filter sources" data-testid="source-filter" sx={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <SheetHandle />
          <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto', px: 2.25, pt: 1.5, pb: 2.25, display: 'flex', flexDirection: 'column', gap: 2.25 }}>{body}</Box>
          <Box sx={{ flexShrink: 0, px: 2.25, pb: 'calc(16px + env(safe-area-inset-bottom))', '& > div': { pt: 1.25 } }}>{footer}</Box>
        </Box>
      </Drawer>
    );
  }
  return (
    <Popover
      open={!!anchor}
      anchorEl={anchor}
      onClose={onClose}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      slotProps={{ paper: { sx: { mt: 1, width: 380, maxWidth: 'calc(100vw - 32px)', borderRadius: 'var(--radius-lg)', backgroundColor: 'var(--surface-raised)' } } }}
    >
      <Box component="section" aria-label="Filter sources" sx={{ p: 2.25, pb: 1.5, display: 'flex', flexDirection: 'column', gap: 2.25 }} data-testid="source-filter">
        {body}
        {footer}
      </Box>
    </Popover>
  );
}
