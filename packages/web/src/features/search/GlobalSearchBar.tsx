import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { useLocation } from 'react-router';
import { useNavigate } from '../../ui/useAppNavigate';
import { Chip, InputAdornment, TextField } from '@mui/material';
import { useSearchKeyboard } from './use-search-keyboard';
import { useUrlParams } from '../../ui/useUrlState';
import { Icon } from '../../ui';

const DEBOUNCE_MS = 200;

function isMacPlatform(): boolean {
  // `navigator.platform` is deprecated but still the most reliable signal in
  // current browsers. `userAgentData.platform` is gated behind a permissions
  // prompt on some platforms; not safe-to-use yet.
  if (typeof navigator === 'undefined') return false;
  return navigator.platform.startsWith('Mac');
}

/**
 * Story 8.1 — global search bar in the AppShell topbar.
 *
 * Enter navigates to `/search?q=<value>` immediately. On `/search`,
 * idle typing for 200 ms replaces the URL so live results update without
 * spamming the history stack (AC12). The `⌘K` / `Ctrl+K` chip is a
 * keyboard-shortcut hint, not a clickable control.
 */
export function GlobalSearchBar() {
  const { params: searchParams } = useUrlParams();
  const { pathname } = useLocation();
  // Seed the input from `?q=` so landing on /search?q=john (or back/forward
  // navigation between /search?q=… URLs) shows the query in the bar instead
  // of an empty input that would erase the URL on the next keystroke.
  const urlQuery = pathname === '/search' ? (searchParams.get('q') ?? '') : '';
  const [value, setValue] = useState(urlQuery);
  const [isFocused, setIsFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const navigate = useNavigate();
  useSearchKeyboard(inputRef);

  // Sync from URL when /search?q=… changes externally (back/forward, link
  // click). Skipped while focused so live typing isn't overwritten.
  useEffect(() => {
    if (pathname !== '/search') return;
    if (isFocused) return;
    setValue(urlQuery);
  }, [urlQuery, pathname, isFocused]);

  // AC12 — when already on `/search`, debounce typed input by 200 ms then
  // replace the URL. On other pages, typing only updates local state; the
  // user must press Enter to navigate. Skip the replace when the value
  // already matches the URL (avoids a self-navigate on mount).
  useEffect(() => {
    if (pathname !== '/search') return;
    const trimmed = value.trim();
    if (trimmed.length === 0) return;
    if (trimmed === urlQuery) return;
    const handle = window.setTimeout(() => {
      navigate(`/search?q=${encodeURIComponent(trimmed)}`, { replace: true });
    }, DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [value, pathname, navigate, urlQuery]);

  function onSubmit(e: KeyboardEvent<HTMLInputElement>): void {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const trimmed = value.trim();
    if (trimmed.length === 0) return;
    navigate(`/search?q=${encodeURIComponent(trimmed)}`);
  }

  function onChange(e: ChangeEvent<HTMLInputElement>): void {
    setValue(e.target.value);
  }

  const hintLabel = isMacPlatform() ? '⌘K' : 'Ctrl+K';

  return (
    <TextField
      inputRef={inputRef}
      size="small"
      variant="outlined"
      value={value}
      onChange={onChange}
      onKeyDown={onSubmit}
      onFocus={() => setIsFocused(true)}
      onBlur={() => setIsFocused(false)}
      placeholder="Search"
      slotProps={{
        htmlInput: { 'aria-label': 'search', type: 'search' },
        input: {
          startAdornment: (
            <InputAdornment position="start">
              <Icon name="search" style={{ fontSize: 20 }} />
            </InputAdornment>
          ),
          endAdornment: !isFocused ? (
            <InputAdornment position="end">
              <Chip label={hintLabel} size="small" variant="outlined" />
            </InputAdornment>
          ) : null,
        },
      }}
      sx={{
        backgroundColor: 'background.paper',
        borderRadius: 1,
        '& .MuiInputBase-root': { color: 'text.primary' },
      }}
    />
  );
}

export default GlobalSearchBar;
