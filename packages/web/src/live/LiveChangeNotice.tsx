import { Snackbar } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import type { ChangedEvent, StagedWriteEvent } from '../api/sse';
import { isOwnWrite } from '../api/client';
import { useLiveUpdates } from './LiveUpdatesProvider';

/**
 * Story 21.4 — a small, auto-dismissing notice when someone else (usually
 * Claude over MCP) changes what's on screen: "Claude proposed 2 changes to
 * this person", "Changes to this source were applied". The page itself has
 * already refreshed (LiveUpdatesProvider); this just says why. Changes this
 * tab made, and changes to records not on screen, show nothing.
 */

const NOUN: Record<string, string> = {
  people: 'person',
  sources: 'source',
  artifacts: 'artifact',
  places: 'place',
  tree: 'person',
};

/** The record the current page is about, if any. */
export function focusOf(pathname: string): { id: string; noun: string } | { review: true } | null {
  if (/^\/review-queue(\/|$)/.test(pathname)) return { review: true };
  const m = /^\/(people|sources|artifacts|places|tree)\/([A-Z]{1,2}-[0-9A-HJKMNP-TV-Z]{26})(?:\/|$)/.exec(pathname);
  return m ? { id: m[2]!, noun: NOUN[m[1]!]! } : null;
}

function who(actor: ChangedEvent['actor']): string {
  if (actor.kind === 'human') return 'Someone';
  return /^claude/i.test(actor.label) ? 'Claude' : actor.label;
}

/** The notice text for an event on this page, or null if it isn't worth one. */
export function noticeFor(event: ChangedEvent, pathname: string): string | null {
  if (isOwnWrite(event.request_id, event.actor.kind)) return null;
  const focus = focusOf(pathname);
  if (!focus) return null;

  const proposed = event.staged.filter((s) => s.status === 'proposed');
  if ('review' in focus) {
    if (proposed.length === 0) return null;
    return `${who(event.actor)} proposed ${proposed.length === 1 ? 'a change' : `${proposed.length} changes`}`;
  }

  const touchesRecord = event.entities.some((e) => e.id === focus.id);
  const proposalsHere = proposed.filter((s) => s.target_entity === focus.id);
  if (touchesRecord) {
    return event.actor.kind === 'agent'
      ? `${who(event.actor)} updated this ${focus.noun}`
      : `Changes to this ${focus.noun} were applied`;
  }
  if (proposalsHere.length > 0) {
    const n = proposalsHere.length;
    return `${who(event.actor)} proposed ${n === 1 ? 'a change' : `${n} changes`} to this ${focus.noun}`;
  }
  return null;
}

export function LiveChangeNotice() {
  const live = useLiveUpdates();
  const { pathname } = useLocation();
  const pathRef = useRef(pathname);
  pathRef.current = pathname;
  const [message, setMessage] = useState<string | null>(null);
  const [key, setKey] = useState(0);

  useEffect(() => {
    if (!live) return undefined;
    return live.subscribe((event: StagedWriteEvent) => {
      if (event.type !== 'changed') return;
      const text = noticeFor(event, pathRef.current);
      if (!text) return;
      setMessage(text);
      setKey((k) => k + 1); // restart the timer when a new change lands
    });
  }, [live]);

  // A notice is about the page it appeared on.
  useEffect(() => {
    setMessage(null);
  }, [pathname]);

  return (
    <Snackbar
      key={key}
      open={message !== null}
      message={message ?? ''}
      autoHideDuration={5000}
      onClose={(_e, reason) => {
        if (reason !== 'clickaway') setMessage(null);
      }}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      data-testid="live-change-notice"
      slotProps={{ content: { sx: { backgroundColor: 'var(--neutral-10)', color: 'var(--neutral-99)', fontFamily: 'var(--font-sans)', fontSize: 'var(--text-body)' } } }}
    />
  );
}
