import { Box, Button, ButtonBase, Chip, Drawer, Popover, TextField, Typography, useMediaQuery, useTheme } from '@mui/material';
import { useEffect, useState } from 'react';
import type { LibraryPhoto } from '../../api/photos';
import { decades, facets, matches, photoCount, pickDecade, type Facet, type NeedKey, type PhotoFilter } from './library';

/**
 * Albums redesign — the filter: a period (tap the decade bars or type the
 * years), people, places and what still needs work. Every change applies at
 * once; the counts are for the photos in view. On phones it is a bottom
 * sheet with Clear all and Show pinned at its foot.
 */

const SHOWN = 10;

export function FilterPopover({
  anchor,
  onClose,
  photos,
  filter,
  onChange,
}: {
  anchor: HTMLElement | null;
  onClose: () => void;
  /** The photos in view (an album and its albums, or the whole library). */
  photos: LibraryPhoto[];
  filter: PhotoFilter;
  onChange: (f: PhotoFilter) => void;
}) {
  const bars = decades(photos);
  const max = Math.max(1, ...bars.map((b) => b.count));
  const ranged = !!(filter.from || filter.to);
  const f = facets(photos);
  const hits = photos.filter((p) => matches(p, filter)).length;
  const flip = <K extends 'people' | 'places' | 'needs'>(key: K, v: PhotoFilter[K][number]) => {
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
                      aria-label={`${b.start}s, ${photoCount(b.count)}`}
                      aria-pressed={on}
                      title={`${b.start}s, ${photoCount(b.count)}`}
                      onClick={() => onChange({ ...filter, ...pickDecade(filter, b.start) })}
                      sx={{ flex: '1 1 0', minWidth: 0, height: 72, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end', borderRadius: '4px 4px 0 0', '&.Mui-focusVisible': { outline: '2px solid transparent', boxShadow: 'var(--ring)' } }}
                    >
                      <Box
                        sx={{
                          width: '100%',
                          height: Math.max(b.count ? 6 : 2, Math.round((b.count / max) * 64)),
                          borderRadius: '4px 4px 0 0',
                          backgroundColor: on ? 'var(--primary-50)' : ranged ? 'var(--neutral-80)' : 'var(--primary-90)',
                        }}
                      />
                    </ButtonBase>
                  );
                })}
              </Box>
              <Box aria-hidden sx={{ display: 'flex', gap: '3px', mt: 0.5, pt: 0.5, borderTop: '1px solid var(--border-2)' }}>
                {bars.map((b, i) => (
                  <Box key={b.start} sx={{ flex: '1 1 0', minWidth: 0, textAlign: 'center', fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--fg-3)', overflow: 'hidden' }}>
                    {bars.length <= 12 || i % 2 === 0 ? `’${String(b.start).slice(2, 4)}` : ''}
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
        <ChipGroup name="Place" options={f.places} selected={filter.places} onFlip={(v) => flip('places', v)} />
        <ChipGroup name="Needs work" options={f.needs} selected={filter.needs} onFlip={(v) => flip('needs', v as NeedKey)} />
    </>
  );
  const footer = (
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.5, pt: 1.5, borderTop: '1px solid var(--border-2)' }}>
      <Button onClick={() => onChange({ from: null, to: null, people: [], places: [], needs: [] })}>Clear all</Button>
      <Button variant="contained" onClick={onClose} data-testid="photo-filter-show">
        Show {photoCount(hits)}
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
        <Box component="section" aria-label="Filter photos" data-testid="photo-filter" sx={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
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
      <Box component="section" aria-label="Filter photos" sx={{ p: 2.25, pb: 1.5, display: 'flex', flexDirection: 'column', gap: 2.25 }} data-testid="photo-filter">
        {body}
        {footer}
      </Box>
    </Popover>
  );
}

/** The grab bar at the top of a bottom sheet. */
export function SheetHandle() {
  return <Box aria-hidden sx={{ flexShrink: 0, width: 40, height: 4, mx: 'auto', mt: 1.25, mb: 0.25, borderRadius: 999, backgroundColor: 'var(--border-3)' }} />;
}

export function GroupTitle({ children }: { children: string }) {
  return (
    <Typography component="h3" sx={{ m: 0, mb: 1, fontSize: 13, fontWeight: 600, lineHeight: 1.4, color: 'var(--fg-2)' }}>
      {children}
    </Typography>
  );
}

export function ChipGroup({ name, options, selected, onFlip }: { name: string; options: Facet[]; selected: string[]; onFlip: (v: string) => void }) {
  const [all, setAll] = useState(false);
  // Choices with no photos here are left out, unless they are on.
  const live = options.filter((o) => o.count > 0 || selected.includes(o.value));
  if (!live.length) return null;
  const shown = all ? live : live.filter((o, i) => i < SHOWN || selected.includes(o.value));
  return (
    <Box role="group" aria-label={name}>
      <GroupTitle>{name}</GroupTitle>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
        {shown.map((o) => {
          const on = selected.includes(o.value);
          return (
            <Chip
              key={o.value}
              label={`${o.label} ${o.count}`}
              clickable
              aria-pressed={on}
              color={on ? 'primary' : 'default'}
              variant={on ? 'filled' : 'outlined'}
              onClick={() => onFlip(o.value)}
            />
          );
        })}
        {shown.length < live.length && (
          <Button size="small" onClick={() => setAll(true)}>
            {live.length - shown.length} more
          </Button>
        )}
      </Box>
    </Box>
  );
}

export function YearInput({ label, placeholder, value, onCommit }: { label: string; placeholder: string; value: number | null; onCommit: (y: number | null) => void }) {
  const [text, setText] = useState(value ? String(value) : '');
  useEffect(() => setText(value ? String(value) : ''), [value]);
  const commit = (t: string) => {
    const y = /^\d{4}$/.test(t) ? Number(t) : null;
    if (y !== value && (y !== null || t === '')) onCommit(y);
  };
  return (
    <TextField
      size="small"
      placeholder={placeholder}
      value={text}
      onChange={(e) => {
        const t = e.target.value.replace(/\D/g, '').slice(0, 4);
        setText(t);
        if (t.length === 4 || t === '') commit(t);
      }}
      onBlur={() => commit(text)}
      slotProps={{ htmlInput: { inputMode: 'numeric', 'aria-label': label, maxLength: 4, style: { fontFamily: 'var(--font-mono)' } } }}
      sx={{ flex: 1 }}
    />
  );
}
