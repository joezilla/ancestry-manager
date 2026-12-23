import { describe, expect, it } from 'vitest';
import { redactLog } from './baseline.js';

describe('redacted server-log extract (Story 25.1 review decision)', () => {
  it('keeps perf / MCP lines and errors with whitelisted fields only — no URLs, no messages', () => {
    const log = [
      JSON.stringify({ level: 30, time: 1, msg: 'response', url: '/api/search?text=Reppot', route: '/api/search', status: 200 }),
      JSON.stringify({ level: 30, time: 2, msg: 'mcp_tool', tool: 'create_note', request_id: 'R1', duration_ms: 3, ok: true }),
      JSON.stringify({ level: 30, time: 3, msg: 'perf_slow_sql', fingerprint: 'SELECT ? FROM t', duration_ms: 25 }),
      JSON.stringify({ level: 50, time: 4, msg: 'end_batch: final flush failed', err: { type: 'Error', message: 'git add -- people/P-x-otto-reppot.md failed' } }),
      'not json',
      JSON.stringify({ level: 30, time: 5, msg: 'mcp_http', tool: 'end_batch', status: 200, duration_ms: 4, url: '/mcp' }),
    ].join('\n');
    const lines = redactLog(log)
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines.map((l) => l.msg)).toEqual(['mcp_tool', 'perf_slow_sql', 'end_batch: final flush failed', 'mcp_http']);
    expect(lines[2]).toEqual({ time: 4, level: 50, msg: 'end_batch: final flush failed', err_type: 'Error' });
    const text = JSON.stringify(lines);
    expect(text).not.toContain('Reppot');
    expect(text).not.toContain('otto');
    expect(text).not.toContain('url');
  });

  it('returns an empty string for an empty log', () => {
    expect(redactLog('')).toBe('');
  });
});
