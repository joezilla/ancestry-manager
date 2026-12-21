import { Box, Tooltip } from '@mui/material';
import type { Rag } from '../../api/quality';

/** Epic 23 — red / amber / green for a record or the tree. */
export const RAG_COLOR: Record<Rag, string> = { green: 'var(--success)', amber: 'var(--warning)', red: 'var(--error)' };
export const RAG_BG: Record<Rag, string> = {
  green: 'var(--success-container)',
  amber: 'var(--warning-container)',
  red: 'var(--error-container)',
};
export const RAG_LABEL: Record<Rag, string> = { green: 'Solid', amber: 'Needs work', red: 'Weak' };

export function RagDot({ rag, score, size = 10, title }: { rag: Rag; score?: number; size?: number; title?: string }) {
  const label = title ?? `${RAG_LABEL[rag]}${score !== undefined ? ` · ${score}/100` : ''}`;
  return (
    <Tooltip title={label}>
      <Box
        component="span"
        role="img"
        aria-label={label}
        data-rag={rag}
        sx={{ display: 'inline-block', flexShrink: 0, width: size, height: size, borderRadius: '50%', backgroundColor: RAG_COLOR[rag] }}
      />
    </Tooltip>
  );
}

/** A pill: dot + label, used in headers. */
export function RagPill({ rag, score, label, onClick, testId }: { rag: Rag; score: number; label: string; onClick?: () => void; testId?: string }) {
  return (
    <Tooltip title={`${RAG_LABEL[rag]} · ${score}/100`}>
      <Box
        component={onClick ? 'button' : 'span'}
        type={onClick ? 'button' : undefined}
        onClick={onClick}
        data-testid={testId}
        data-rag={rag}
        aria-label={`${label}: ${RAG_LABEL[rag]}, ${score} out of 100`}
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.75,
          height: 32,
          px: 1.5,
          border: 0,
          borderRadius: 999,
          cursor: onClick ? 'pointer' : 'default',
          backgroundColor: RAG_BG[rag],
          color: 'var(--fg-1)',
          font: 'inherit',
          fontSize: 'var(--text-label)',
          '&:hover': onClick ? { filter: 'brightness(0.97)' } : {},
        }}
      >
        <Box component="span" sx={{ width: 10, height: 10, borderRadius: '50%', backgroundColor: RAG_COLOR[rag] }} />
        {label}
      </Box>
    </Tooltip>
  );
}
