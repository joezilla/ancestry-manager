import { Tooltip } from '@mui/material';
import { useEffect, useState } from 'react';
import { copyText } from './copy-text';
import './id-copy.css';

/**
 * Rootline 2.0, Story 32.4 — a record's ID, one click away
 * (docs/ui/ui-rules.md §3.2): a small tag icon next to the record's name.
 * Hover or focus shows the ID; a click (or tap, or Enter) copies it so it can
 * be handed to Claude, and the icon turns into a check for two seconds.
 * The ID itself is never the visible label.
 */
export function IdCopy({ id, size = 'small' }: { id: string; size?: 'small' | 'medium' }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const t = setTimeout(() => setState('idle'), 2000);
    return () => clearTimeout(t);
  }, [state]);
  const px = size === 'medium' ? 36 : 32;
  const title =
    state === 'copied' ? (
      'Copied'
    ) : state === 'failed' ? (
      'Couldn’t copy: select the ID and copy it by hand'
    ) : (
      <span>
        <span style={{ fontFamily: 'var(--font-mono)' }} translate="no">
          {id}
        </span>
        <br />
        <span style={{ opacity: 0.75 }}>Click to copy</span>
      </span>
    );
  return (
    <>
      {/* Screen readers hear the result (web interface guidelines: async updates need aria-live). */}
      <span className="id-copy-live" role="status" aria-live="polite">
        {state === 'copied' ? 'Copied' : state === 'failed' ? 'Couldn’t copy' : ''}
      </span>
      <Tooltip title={title} placement="top" arrow>
        <button
          type="button"
          className="id-copy"
          aria-label={state === 'copied' ? `Copied ${id}` : `Copy ID ${id}`}
          data-testid="id-copy"
          data-id={id}
          onClick={(e) => {
            // Inside a link or a clickable row the copy must not also navigate.
            e.preventDefault();
            e.stopPropagation();
            void copyText(id).then((ok) => setState(ok ? 'copied' : 'failed'));
          }}
          style={{
            width: px,
            height: px,
            flexShrink: 0,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            verticalAlign: 'middle',
            padding: 0,
            border: 0,
            borderRadius: 999,
            cursor: 'pointer',
            background: state === 'copied' ? 'var(--primary-90)' : 'transparent',
            color: state === 'copied' ? 'var(--primary-40)' : 'var(--fg-3)',
          }}
        >
          <span
            className="material-symbols-rounded"
            aria-hidden="true"
            style={{ fontSize: size === 'medium' ? 18 : 16 }}
          >
            {state === 'copied' ? 'check' : 'sell'}
          </span>
        </button>
      </Tooltip>
    </>
  );
}
