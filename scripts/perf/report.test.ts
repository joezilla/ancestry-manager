import { describe, expect, it } from 'vitest';
import {
  buildMarkdown,
  checkNfr30,
  counterLines,
  percentile,
  summarize,
  type BaselineResult,
  type ScenarioResult,
} from './report.js';

function scenario(overrides: Partial<ScenarioResult> = {}): ScenarioResult {
  return {
    name: 'S1',
    description: 'One agent.',
    duration_ms: 12_345,
    reads: {
      person_page: summarize([100, 200, 250, 290]),
      tree: summarize([500, 900, 1500]),
      search: summarize([]),
    },
    reads_raw_ms: { person_page: [100, 200, 250, 290] },
    read_errors_by_type: {},
    mcp: { create_note: summarize([30, 40], 1) },
    mcp_raw_ms: { create_note: [30, 40] },
    mcp_over_10s: 0,
    mcp_over_30s: 0,
    mcp_timeouts: 0,
    mcp_errors_by_type: { 'https://ancestry-manager.dev/errors/validation': 1 },
    writes_attempted: 2,
    writes_accepted: 1,
    server: {
      since: '2026-12-23T00:00:00.000Z',
      spans: {
        'git.commit': { count: 2, total_ms: 400, p50_ms: 190, p95_ms: 210, p99_ms: 210, max_ms: 210 },
        'tx.index': { count: 2, total_ms: 20, p50_ms: 9, p95_ms: 11, p99_ms: 11, max_ms: 11 },
      },
      sql: { 'SELECT 1': { count: 3, total_ms: 9, p50_ms: 3, p95_ms: 3, p99_ms: 3, max_ms: 3, total_rows: 3 } },
      counters: { 'live.changed_events': 2, 'tx.rollback_restore{reason=git}': 1 },
      loop: { delay_ms: { p50: 11, p95: 30, p99: 80, max: 120 }, elu: 0.7 },
    },
    ...overrides,
  };
}

describe('load-test report maths (Story 25.1)', () => {
  it('computes nearest-rank percentiles', () => {
    const v = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(v, 50)).toBe(50);
    expect(percentile(v, 95)).toBe(95);
    expect(percentile(v, 99)).toBe(99);
    expect(percentile(v, 100)).toBe(100);
    expect(percentile([], 50)).toBe(0);
    expect(percentile([7], 99)).toBe(7);
  });

  it('summarizes samples, unsorted input, with errors', () => {
    expect(summarize([3, 1, 2], 4)).toEqual({ count: 3, errors: 4, p50_ms: 2, p95_ms: 3, p99_ms: 3, max_ms: 3, mean_ms: 2 });
    expect(summarize([])).toMatchObject({ count: 0, p95_ms: 0, max_ms: 0 });
  });

  it('checks NFR30 per scenario, n/a when an endpoint has no samples', () => {
    const c = checkNfr30(scenario());
    expect(c.person_page_p95).toBe(true);
    expect(c.tree_p95).toBe(false);
    expect(c.search_p95).toBeNull();
    expect(c.zero_mcp_timeouts).toBe(true);
    expect(c.loop_delay_p99).toBe(false);
  });

  it('fails an endpoint that had errors, however fast its successes were', () => {
    const s = scenario({ reads: { person_page: summarize([10, 20], 3) } });
    expect(checkNfr30(s).person_page_p95).toBe(false);
  });

  it('always lists the required counters, zeros included', () => {
    const lines = counterLines({ 'tx.rollback_restore{reason=git}': 2, 'perf.invalid_duration': 1 });
    expect(lines).toEqual([
      '- `git.lock_conflict`: 0',
      '- `tx.rollback_restore{reason=git}`: 2',
      '- `write_lock.timeout`: 0',
      '- `live.changed_events`: 0',
      '- `tx.replayed`: 0',
      '- `perf.invalid_duration`: 1',
    ]);
  });

  it('renders the Markdown report with every required section', () => {
    const result: BaselineResult = {
      created_at: '2026-12-23T12:00:00.000Z',
      environment: { node: 'v24', platform: 'darwin', cpu: 'Test CPU', cpus: 8, total_mem_gb: 16 },
      data_repo: { tracked_files: 50_000, commits: 13_000, skip_attachments: true, index_rebuild_ms: 60_000, indexed: 9000, staging_rebuild_ms: 5000 },
      settings: { writes: 200, readers: 4, idle_seconds: 60, batch_chunk_size: 10, mcp_timeout_ms: 60_000 },
      scenarios: [scenario()],
    };
    const md = buildMarkdown(result);
    for (const heading of [
      '## NFR30 summary',
      '## Scenario S1',
      '### Reads (client-measured)',
      '### MCP tools (client-measured)',
      '### Top server spans by total time',
      '### Top server spans by p99',
      '### Top SQL statements by total time',
      '### Counters',
      '### Evidence per hypothesis',
      '## Method notes',
      '## Findings',
      '## Recommendation',
    ]) {
      expect(md, heading).toContain(heading);
    }
    expect(md).toContain('FAIL (≥1000)');
    expect(md).toContain('`tx.rollback_restore{reason=git}`: 1');
    expect(md).toContain('`tx.replayed`: 0');
    expect(md).toContain('statements with max ≥ 20 ms: none');
    expect(md).toContain('**H4:** live.changed_events=2');
  });
});
