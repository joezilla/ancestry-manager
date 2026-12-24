/**
 * Story 25.1 — pure maths and Markdown for the load-test report.
 * No I/O here, so it is unit-tested directly.
 */

export interface LatencySummary {
  count: number;
  errors: number;
  p50_ms: number;
  p95_ms: number;
  p99_ms: number;
  max_ms: number;
  mean_ms: number;
}

export interface ServerHistogram {
  count: number;
  total_ms: number;
  p50_ms: number;
  p95_ms: number;
  p99_ms: number;
  max_ms: number;
}

export interface ServerSnapshot {
  since: string;
  spans: Record<string, ServerHistogram>;
  sql: Record<string, ServerHistogram & { total_rows: number }>;
  counters: Record<string, number>;
  loop: { delay_ms: { p50: number; p95: number; p99: number; max: number }; elu: number };
}

export interface ScenarioResult {
  name: string;
  description: string;
  duration_ms: number;
  /** Client-measured latency per reader endpoint (person_page, tree, search, stats, quality). Successful calls only. */
  reads: Record<string, LatencySummary>;
  /** Story 25.4 — the page follower, when enabled. */
  follower?: { policy: string; events: number; rounds: number; requests: number; completed: number; aborted: number; timeouts: number; sse: string };
  /** Raw client latencies (ms, 0.1 ms resolution) behind `reads`, so percentiles can be recomputed. */
  reads_raw_ms: Record<string, number[]>;
  /** Failed reads by Problem Details `type` (or `timeout` / error class). */
  read_errors_by_type: Record<string, number>;
  /** Client-measured latency per MCP tool. */
  mcp: Record<string, LatencySummary>;
  /** Raw client latencies (ms) behind `mcp`. */
  mcp_raw_ms: Record<string, number[]>;
  mcp_over_10s: number;
  mcp_over_30s: number;
  mcp_timeouts: number;
  /** Problem Details `type` (or error class) → count. */
  mcp_errors_by_type: Record<string, number>;
  writes_attempted: number;
  writes_accepted: number;
  server: ServerSnapshot;
}

export interface BaselineResult {
  created_at: string;
  environment: {
    node: string;
    platform: string;
    cpu: string;
    cpus: number;
    total_mem_gb: number;
  };
  data_repo: {
    tracked_files: number;
    commits: number;
    skip_attachments: boolean;
    /** Uncommitted files (`git status --porcelain` lines) in the sandbox after the last scenario. */
    uncommitted_after?: number;
    index_rebuild_ms: number;
    indexed: number;
    staging_rebuild_ms: number;
  };
  settings: {
    writes: number;
    readers: number;
    idle_seconds: number;
    batch_chunk_size: number;
    mcp_timeout_ms: number;
    /** Story 25.4: page-follower policy for S1/S2 (off, old, new). */
    follower?: string;
  };
  scenarios: ScenarioResult[];
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

/** Exact percentile of a sample (nearest-rank). */
export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[Math.min(rank, sorted.length) - 1] ?? 0;
}

export function summarize(values: number[], errors = 0): LatencySummary {
  const sorted = [...values].sort((a, b) => a - b);
  const total = sorted.reduce((s, v) => s + v, 0);
  return {
    count: sorted.length,
    errors,
    p50_ms: r2(percentile(sorted, 50)),
    p95_ms: r2(percentile(sorted, 95)),
    p99_ms: r2(percentile(sorted, 99)),
    max_ms: r2(sorted[sorted.length - 1] ?? 0),
    mean_ms: r2(sorted.length ? total / sorted.length : 0),
  };
}

/** NFR30 targets (Sprint Change Proposal 2026-12-22 §4.1). */
export const NFR30 = {
  person_page_p95_ms: 300,
  tree_p95_ms: 1000,
  search_p95_ms: 1000,
  loop_delay_p99_ms: 50,
} as const;

export interface Nfr30Check {
  person_page_p95: boolean | null;
  tree_p95: boolean | null;
  search_p95: boolean | null;
  zero_mcp_timeouts: boolean;
  loop_delay_p99: boolean;
}

export function checkNfr30(s: ScenarioResult): Nfr30Check {
  // Any failed request fails the endpoint: fast errors must never turn into a PASS.
  const verdict = (k: string, max: number): boolean | null => {
    const r = s.reads[k];
    if (!r || (r.count === 0 && r.errors === 0)) return null;
    return r.errors === 0 && r.p95_ms < max;
  };
  return {
    person_page_p95: verdict('person_page', NFR30.person_page_p95_ms),
    tree_p95: verdict('tree', NFR30.tree_p95_ms),
    search_p95: verdict('search', NFR30.search_p95_ms),
    zero_mcp_timeouts: s.mcp_timeouts === 0,
    loop_delay_p99: s.server.loop.delay_ms.p99 < NFR30.loop_delay_p99_ms,
  };
}

const mark = (v: boolean | null): string => (v === null ? 'n/a' : v ? 'PASS' : 'FAIL');

function latencyTable(rows: Record<string, LatencySummary>, target?: Record<string, number>): string {
  const lines = ['| endpoint | n | errors | p50 ms | p95 ms | p99 ms | max ms | NFR30 |', '|---|---:|---:|---:|---:|---:|---:|---|'];
  for (const [k, v] of Object.entries(rows)) {
    const t = target?.[k];
    const verdict =
      t === undefined || (v.count === 0 && v.errors === 0)
        ? ''
        : v.errors > 0
          ? `FAIL (${v.errors} errors)`
          : v.p95_ms < t
            ? `PASS (<${t})`
            : `FAIL (≥${t})`;
    lines.push(`| ${k} | ${v.count} | ${v.errors} | ${v.p50_ms} | ${v.p95_ms} | ${v.p99_ms} | ${v.max_ms} | ${verdict} |`);
  }
  return lines.join('\n');
}

function topBy<T extends ServerHistogram>(rec: Record<string, T>, key: 'total_ms' | 'p99_ms', n = 10): Array<[string, T]> {
  return Object.entries(rec)
    .sort((a, b) => b[1][key] - a[1][key])
    .slice(0, n);
}

function histTable(rows: Array<[string, ServerHistogram]>, label: string): string {
  const lines = [`| ${label} | n | total ms | p50 ms | p95 ms | p99 ms | max ms |`, '|---|---:|---:|---:|---:|---:|---:|'];
  for (const [k, v] of rows) {
    lines.push(`| \`${k.replace(/\|/g, '\\|')}\` | ${v.count} | ${v.total_ms} | ${v.p50_ms} | ${v.p95_ms} | ${v.p99_ms} | ${v.max_ms} |`);
  }
  return lines.join('\n');
}

/** Counters AC 9(d) requires in every scenario, shown even when zero. */
export const REQUIRED_COUNTERS = ['git.lock_conflict', 'tx.rollback_restore', 'write_lock.timeout', 'live.changed_events', 'tx.replayed'] as const;

export function counterLines(counters: Record<string, number>): string[] {
  const lines: string[] = [];
  for (const name of REQUIRED_COUNTERS) {
    const matching = Object.entries(counters).filter(([k]) => k === name || k.startsWith(`${name}{`));
    if (matching.length === 0) lines.push(`- \`${name}\`: 0`);
    else for (const [k, v] of matching) lines.push(`- \`${k}\`: ${v}`);
  }
  for (const [k, v] of Object.entries(counters)) {
    if (!REQUIRED_COUNTERS.some((n) => k === n || k.startsWith(`${n}{`))) lines.push(`- \`${k}\`: ${v}`);
  }
  return lines;
}

const READ_TARGETS: Record<string, number> = {
  person_page: NFR30.person_page_p95_ms,
  tree: NFR30.tree_p95_ms,
  search: NFR30.search_p95_ms,
};

/** Evidence for each hypothesis, pulled from one scenario's numbers. */
export function hypothesisEvidence(s: ScenarioResult): Record<'H1' | 'H2' | 'H3' | 'H4' | 'H5', string> {
  const span = (n: string): ServerHistogram | undefined => s.server.spans[n];
  const fmt = (h: ServerHistogram | undefined): string =>
    h ? `n=${h.count}, p50 ${h.p50_ms} ms, p95 ${h.p95_ms} ms, p99 ${h.p99_ms} ms, max ${h.max_ms} ms, total ${h.total_ms} ms` : 'not observed';
  const topSql = topBy(s.server.sql, 'total_ms', 1)[0];
  const slowSql = Object.entries(s.server.sql).filter(([, v]) => v.max_ms >= 20);
  const counters = s.server.counters;
  const resets = Object.entries(counters)
    .filter(([k]) => k.startsWith('tx.rollback_restore') || k.startsWith('tx.rollback_reset'))
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');
  const writes = s.writes_accepted;
  const mcpHandle = span('mcp.handle');
  const mcpBuild = span('mcp.build_server');
  const buildShare =
    mcpHandle && mcpBuild && mcpHandle.total_ms + mcpBuild.total_ms > 0
      ? `${r2((mcpBuild.total_ms / (mcpHandle.total_ms + mcpBuild.total_ms)) * 100)}% of /mcp time`
      : 'n/a';
  return {
    H1: `loop delay p99 ${s.server.loop.delay_ms.p99} ms (max ${s.server.loop.delay_ms.max} ms), ELU ${s.server.loop.elu}; tx.index ${fmt(span('tx.index'))}; top SQL by total: ${topSql ? `\`${topSql[0]}\` ${topSql[1].total_ms} ms over ${topSql[1].count}` : 'none'}; statements with max ≥ 20 ms: ${slowSql.length ? slowSql.map(([k, v]) => `\`${k.slice(0, 40)}…\` ${v.max_ms} ms`).join(', ') : 'none'}`,
    H2: `git.commit ${fmt(span('git.commit'))}; git.add ${fmt(span('git.add'))}; tx.git ${fmt(span('tx.git'))}`,
    H3: `git.lock_conflict=${counters['git.lock_conflict'] ?? 0}; ${resets || 'tx.rollback_restore=0'}; failed transactions: ${Object.entries(s.server.spans)
      .filter(([k]) => k.startsWith('tx.failed'))
      .map(([k, v]) => `${k}=${v.count}`)
      .join(', ') || 'none'}; staging.flush ${fmt(span('staging.flush'))}; MCP errors by type: ${JSON.stringify(s.mcp_errors_by_type)}`,
    H4: `live.changed_events=${counters['live.changed_events'] ?? 0} for ${writes} accepted writes (+ approvals)`,
    H5: `mcp.build_server ${fmt(mcpBuild)}; mcp.handle ${fmt(mcpHandle)}; build share ${buildShare}`,
  };
}

export function buildMarkdown(result: BaselineResult): string {
  const out: string[] = [];
  out.push(`# Story 25.1 — performance baseline (${result.created_at})`);
  out.push('');
  out.push('Generated by `pnpm --filter @ancestry-manager/scripts perf:baseline`. Numbers only — no entity content.');
  out.push('');
  out.push('## Environment');
  out.push('');
  const e = result.environment;
  const d = result.data_repo;
  const st = result.settings;
  out.push(`- Node ${e.node} · ${e.platform} · ${e.cpu} × ${e.cpus} · ${e.total_mem_gb} GB RAM`);
  out.push(`- Data repo (sandbox clone): ${d.tracked_files} tracked files, ${d.commits} commits, attachments ${d.skip_attachments ? 'skipped (sparse checkout)' : 'checked out'}`);
  if (d.uncommitted_after !== undefined) out.push(`- Uncommitted files in the sandbox after the last scenario: ${d.uncommitted_after}`);
  out.push(`- Index rebuild from scratch: ${r2(d.index_rebuild_ms / 1000)} s for ${d.indexed} entities; staging index rebuild ${r2(d.staging_rebuild_ms / 1000)} s`);
  out.push(`- Load: ${st.writes} writes, ${st.readers} concurrent readers, idle phase ${st.idle_seconds} s, batch chunk size ${st.batch_chunk_size}, MCP client timeout ${st.mcp_timeout_ms} ms`);
  out.push('');
  out.push('## Method notes');
  out.push('');
  out.push('- **Readers are closed-loop:** each reader sends its next request as soon as the last one returns, with no think time. The event loop is therefore close to fully busy (utilization ≈ 1) even in S0, and loop delay partly reflects queueing between readers. Treat it as a stress figure, not as what a single person in a browser sees.');
  out.push('- **Loop delay** is reported net of the monitor\'s 10 ms sampling interval (an idle loop reads ~0 ms).');
  out.push('- **Client latencies** count successful requests only; failures are listed per endpoint and fail the NFR30 verdict.');
  out.push('- **Scenario boundaries:** the stats are reset only after the server has gone quiet, but server work from a client-side timeout can still run on into the next scenario.');
  out.push('- **Samples:** people and sources are a shuffled sample from the sandbox. The tree read sends 20 person ids per request, as the tree explorer does when it expands. Tree reads benefit from the server\'s per-person cache once warm.');
  out.push('');
  out.push('## NFR30 summary');
  out.push('');
  out.push('| scenario | person page p95 < 300 ms | tree p95 < 1 s | search p95 < 1 s | zero MCP timeouts | loop delay p99 < 50 ms |');
  out.push('|---|---|---|---|---|---|');
  for (const s of result.scenarios) {
    const c = checkNfr30(s);
    out.push(`| ${s.name} | ${mark(c.person_page_p95)} | ${mark(c.tree_p95)} | ${mark(c.search_p95)} | ${mark(c.zero_mcp_timeouts)} | ${mark(c.loop_delay_p99)} (${s.server.loop.delay_ms.p99} ms) |`);
  }
  for (const s of result.scenarios) {
    out.push('');
    out.push(`## Scenario ${s.name}`);
    out.push('');
    out.push(`${s.description} Duration ${r2(s.duration_ms / 1000)} s. Writes accepted ${s.writes_accepted}/${s.writes_attempted}.`);
    out.push('');
    if (s.follower) {
      const f = s.follower;
      out.push(`Page follower (${f.policy} policy): ${f.events} live events → ${f.rounds} refresh rounds, ${f.requests} requests started, ${f.completed} answered by the server, ${f.aborted} aborted, ${f.timeouts} timed out; stream: ${f.sse}.`);
      out.push('');
    }
    out.push('### Reads (client-measured)');
    out.push('');
    out.push(latencyTable(s.reads, READ_TARGETS));
    if (Object.keys(s.mcp).length > 0) {
      out.push('');
      out.push('### MCP tools (client-measured)');
      out.push('');
      out.push(latencyTable(s.mcp));
      out.push('');
      out.push(`Calls over 10 s: ${s.mcp_over_10s} · over 30 s: ${s.mcp_over_30s} · timeouts: ${s.mcp_timeouts} · errors by type: \`${JSON.stringify(s.mcp_errors_by_type)}\``);
    }
    out.push('');
    out.push('### Event loop');
    out.push('');
    const l = s.server.loop;
    out.push(`Delay p50 ${l.delay_ms.p50} ms · p95 ${l.delay_ms.p95} ms · p99 ${l.delay_ms.p99} ms · max ${l.delay_ms.max} ms · utilization ${l.elu}`);
    out.push('');
    out.push('### Top server spans by total time');
    out.push('');
    out.push(histTable(topBy(s.server.spans, 'total_ms'), 'span'));
    out.push('');
    out.push('### Top server spans by p99');
    out.push('');
    out.push(histTable(topBy(s.server.spans, 'p99_ms'), 'span'));
    out.push('');
    out.push('### Top SQL statements by total time');
    out.push('');
    out.push(histTable(topBy(s.server.sql, 'total_ms'), 'fingerprint'));
    out.push('');
    out.push('### Counters');
    out.push('');
    out.push(counterLines(s.server.counters).join('\n'));
    if (Object.keys(s.read_errors_by_type).length > 0) {
      out.push('');
      out.push(`Reader errors by type: \`${JSON.stringify(s.read_errors_by_type)}\``);
    }
    out.push('');
    out.push('### Evidence per hypothesis');
    out.push('');
    const ev = hypothesisEvidence(s);
    for (const [k, v] of Object.entries(ev)) out.push(`- **${k}:** ${v}`);
  }
  out.push('');
  out.push('## Findings');
  out.push('');
  out.push('_To be completed from the numbers above: H1–H5 confirmed / refuted / inconclusive._');
  out.push('');
  out.push('## Recommendation');
  out.push('');
  out.push('_To be completed: scope for 25.2–25.5, NFR30 targets, anything new._');
  out.push('');
  return out.join('\n');
}
