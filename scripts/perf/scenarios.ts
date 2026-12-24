/**
 * Story 25.1 — load-test building blocks: an HTTP reader loop that calls what
 * the web app calls, and an MCP "agent" that writes through the real tools.
 *
 * Nothing here records entity content: only IDs (in memory, for requests),
 * latencies and counts.
 */
import { performance } from 'node:perf_hooks';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { newRequestId } from '@ancestry-manager/core';

export interface Target {
  baseUrl: string;
  token: string;
}

export interface Samples {
  personIds: string[];
  sourceIds: string[];
  searchTerms: string[];
  /** person id → conclusion ids (for update_conclusion). */
  conclusions: Array<{ personId: string; conclusionId: string }>;
  /** person id → current tags (update_person_metadata replaces the list). */
  personTags: Map<string, string[]>;
}

export class Recorder {
  readonly latencies = new Map<string, number[]>();
  readonly errors = new Map<string, number>();
  readonly errorTypes = new Map<string, number>();
  over10s = 0;
  over30s = 0;
  timeouts = 0;

  record(key: string, ms: number): void {
    let arr = this.latencies.get(key);
    if (!arr) {
      arr = [];
      this.latencies.set(key, arr);
    }
    arr.push(ms);
    if (ms > 10_000) this.over10s += 1;
    if (ms > 30_000) this.over30s += 1;
  }

  error(key: string, type: string): void {
    this.errors.set(key, (this.errors.get(key) ?? 0) + 1);
    this.errorTypes.set(type, (this.errorTypes.get(type) ?? 0) + 1);
  }
}

/** Per-request timeout for reader HTTP calls (a hung server must not hang the scenario). */
export const READ_TIMEOUT_MS = 30_000;
const ERROR_BACKOFF_MS = 200;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Deterministic shuffle (mulberry32) so runs are comparable. */
export function shuffled<T>(arr: readonly T[], seed = 25_1): T[] {
  let a = seed >>> 0;
  const rand = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

const pick = <T>(arr: readonly T[], i: number): T => {
  const v = arr[i % arr.length];
  if (v === undefined) throw new Error('empty sample');
  return v;
};

async function getJson(target: Target, path: string): Promise<unknown> {
  const res = await fetch(`${target.baseUrl}${path}`, { signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
  if (!res.ok) throw new HttpError(res.status, await res.text());
  return res.json();
}

async function postJson(target: Target, path: string, body: unknown): Promise<unknown> {
  const res = await fetch(`${target.baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(READ_TIMEOUT_MS),
  });
  if (!res.ok) throw new HttpError(res.status, await res.text());
  return res.json();
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    body: string,
  ) {
    super(`HTTP ${status}`);
    try {
      const pd = JSON.parse(body) as { type?: string };
      this.problemType = pd.type ?? `http_${status}`;
    } catch {
      this.problemType = `http_${status}`;
    }
  }
  readonly problemType: string;
}

export async function resetStats(target: Target): Promise<void> {
  await postJson(target, '/api/perf_reset', {});
}

export async function getStats(target: Target): Promise<unknown> {
  return getJson(target, '/api/perf_stats');
}

/** Sample IDs and search terms from the sandbox through the server's own read API. */
export async function collectSamples(target: Target, max = 2000): Promise<Samples> {
  const rowsOf = (v: unknown): Array<Record<string, unknown>> =>
    (v as { rows?: Array<Record<string, unknown>> }).rows ?? [];
  // A shuffled sample from a large pool, so readers don't walk the same
  // first rows (and caches) in a fixed order.
  // /api/query caps `limit` at 500, so page through with `offset`.
  const pool = async (type: string): Promise<Array<Record<string, unknown>>> => {
    const rows: Array<Record<string, unknown>> = [];
    for (let offset = 0; offset < max; offset += 500) {
      const page = rowsOf(await getJson(target, `/api/query?type=${type}&limit=${Math.min(500, max - offset)}&offset=${offset}`));
      rows.push(...page);
      if (page.length < 500) break;
    }
    return rows;
  };
  const people = shuffled(await pool('person'));
  const sources = shuffled(await pool('source'));
  const personIds = people.map((r) => String(r.id)).filter((id) => /^P-/.test(id));
  const sourceIds = sources.map((r) => String(r.id)).filter((id) => /^S-/.test(id));
  const surnames = new Set<string>();
  for (const r of people) {
    const name = typeof r.display_name === 'string' ? r.display_name : '';
    const surname = name.split(',')[0]?.trim();
    // Letters and spaces only: punctuation can be FTS5 syntax (a separate,
    // known search issue) and would add errors that are not about load.
    if (surname && surname.length >= 3 && /^[\p{L} ]+$/u.test(surname)) surnames.add(surname);
    if (surnames.size >= 50) break;
  }
  const conclusions: Samples['conclusions'] = [];
  const personTags = new Map<string, string[]>();
  for (const id of personIds.slice(0, 120)) {
    const ent = (await getJson(target, `/api/get_entity?id=${encodeURIComponent(id)}`)) as {
      frontmatter?: { conclusions?: Array<{ id?: unknown }>; tags?: unknown };
    };
    const fm = ent.frontmatter ?? {};
    personTags.set(id, Array.isArray(fm.tags) ? fm.tags.filter((t): t is string => typeof t === 'string') : []);
    const first = (fm.conclusions ?? []).find((c) => typeof c.id === 'string' && /^CO-/.test(c.id));
    if (first && typeof first.id === 'string') conclusions.push({ personId: id, conclusionId: first.id });
  }
  if (personIds.length === 0 || sourceIds.length === 0) {
    throw new Error('the sandbox has no people or sources to sample');
  }
  return { personIds, sourceIds, searchTerms: [...surnames], conclusions, personTags };
}

/**
 * Readers: loop over person page, tree, search, stats and quality until
 * `stop()` resolves to true. Person page = the three calls the web app makes
 * in parallel; its latency is the wall time of all three.
 */
export async function runReaders(
  target: Target,
  samples: Samples,
  concurrency: number,
  rec: Recorder,
  shouldStop: () => boolean,
): Promise<void> {
  const kinds = ['person_page', 'tree', 'search', 'stats', 'quality'] as const;
  let counter = 0;
  const worker = async (w: number): Promise<void> => {
    let i = w;
    while (!shouldStop()) {
      const kind = kinds[i % kinds.length] ?? 'stats';
      const n = counter++;
      const start = performance.now();
      try {
        if (kind === 'person_page') {
          const id = encodeURIComponent(pick(samples.personIds, n));
          await Promise.all([
            getJson(target, `/api/get_entity?id=${id}`),
            getJson(target, `/api/get_backlinks?id=${id}`),
            getJson(target, `/api/person_gallery?id=${id}`),
          ]);
        } else if (kind === 'tree') {
          // 20 ids per request, as the tree explorer sends when it expands.
          const ids = Array.from({ length: 20 }, (_, k) => pick(samples.personIds, n * 7 + k));
          await postJson(target, '/api/tree_neighborhood', { ids: [...new Set(ids)] });
        } else if (kind === 'search') {
          const term = samples.searchTerms.length ? pick(samples.searchTerms, n) : 'a';
          await getJson(target, `/api/search?text=${encodeURIComponent(term)}&limit=50`);
        } else if (kind === 'stats') {
          await getJson(target, '/api/stats');
        } else {
          await getJson(target, '/api/quality');
        }
        rec.record(kind, performance.now() - start);
      } catch (err) {
        // Failures are counted, never mixed into the latency samples.
        const e = err as Error;
        const type = err instanceof HttpError ? err.problemType : e.name === 'TimeoutError' ? 'timeout' : e.name;
        rec.error(kind, type);
        await sleep(ERROR_BACKOFF_MS);
      }
      i += 1;
    }
  };
  await Promise.all(Array.from({ length: concurrency }, (_, w) => worker(w)));
}

export const PROVENANCE = {
  model: 'perf-load',
  version: '2026-12-23',
  prompt_template_id: 'perf-25-1',
} as const;

export type FollowerPolicy = 'old' | 'new';

export interface FollowerStats {
  policy: FollowerPolicy;
  /** `changed` events received over SSE. */
  events: number;
  /** Refresh rounds started (each round = the person page's requests). */
  rounds: number;
  /** HTTP requests sent by the follower. */
  requests: number;
  /** Requests aborted by a newer round (old policy restarts fetches). */
  aborted: number;
}

/**
 * Story 25.4 — a stand-in for an open person page in the web app: it listens
 * to `/api/events` and refreshes the page's requests the way the client does.
 *   old: every event of a 250 ms window starts a round, aborting the previous
 *        one (pre-25.4 provider + TanStack's default cancelRefetch).
 *   new: one round per flush; first 250 ms after a quiet period, then at most
 *        one per 1000 ms, plus a final one (25.4 provider).
 */
export async function runFollower(
  target: Target,
  samples: Samples,
  policy: FollowerPolicy,
  shouldStop: () => boolean,
): Promise<FollowerStats> {
  const stats: FollowerStats = { policy, events: 0, rounds: 0, requests: 0, aborted: 0 };
  const personId = encodeURIComponent(pick(samples.personIds, 0));
  const term = encodeURIComponent(samples.searchTerms[0] ?? 'a');
  const pageUrls = [
    `/api/get_entity?id=${personId}`,
    `/api/get_backlinks?id=${personId}`,
    `/api/person_gallery?id=${personId}`,
    '/api/quality',
    `/api/search?text=${term}&limit=50`,
  ];
  let current: AbortController | null = null;
  const inFlight = new Set<Promise<unknown>>();
  const round = (): void => {
    if (policy === 'old' && current) current.abort();
    const ctrl = new AbortController();
    current = ctrl;
    stats.rounds += 1;
    for (const u of pageUrls) {
      stats.requests += 1;
      const p = fetch(`${target.baseUrl}${u}`, { signal: ctrl.signal })
        .then((r) => r.arrayBuffer())
        .catch((err: Error) => {
          if (err.name === 'AbortError') stats.aborted += 1;
        });
      inFlight.add(p);
      void p.finally(() => inFlight.delete(p));
    }
  };

  let pending = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastFlushAt = -Infinity;
  const flush = (): void => {
    timer = null;
    lastFlushAt = Date.now();
    const n = pending;
    pending = 0;
    if (policy === 'old') for (let i = 0; i < n; i++) round();
    else if (n > 0) round();
  };
  const onChanged = (): void => {
    stats.events += 1;
    pending += 1;
    if (timer !== null) return;
    const delay = policy === 'old' ? 250 : Math.max(250, lastFlushAt + 1000 - Date.now());
    timer = setTimeout(flush, delay);
  };

  const sse = new AbortController();
  const reading = (async () => {
    try {
      const res = await fetch(`${target.baseUrl}/api/events`, { signal: sse.signal, headers: { accept: 'text/event-stream' } });
      if (!res.body) return;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buf += decoder.decode(value, { stream: true });
        let idx: number;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const frame = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          if (/^event: changed$/m.test(frame)) onChanged();
        }
      }
    } catch {
      // aborted at the end of the scenario
    }
  })();

  while (!shouldStop()) await sleep(100);
  // Let the final flush happen, then stop.
  await sleep(1300);
  if (timer !== null) {
    clearTimeout(timer);
    flush();
  }
  await Promise.allSettled([...inFlight]);
  sse.abort();
  await reading;
  return stats;
}

export class McpAgent {
  private client: Client | null = null;

  constructor(
    private readonly target: Target,
    private readonly rec: Recorder,
    private readonly timeoutMs: number,
  ) {}

  async connect(): Promise<void> {
    const transport = new StreamableHTTPClientTransport(new URL(`${this.target.baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${this.target.token}` } },
    });
    this.client = new Client({ name: 'perf-load', version: '1.0.0' });
    await this.client.connect(transport);
  }

  async close(): Promise<void> {
    await this.client?.close();
    this.client = null;
  }

  /** Call a tool; record latency and errors; return the parsed JSON result (or null on error). */
  async call(tool: string, args: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    if (!this.client) throw new Error('not connected');
    const start = performance.now();
    try {
      const res = await this.client.callTool({ name: tool, arguments: args }, undefined, { timeout: this.timeoutMs });
      const ms = performance.now() - start;
      this.rec.record(tool, ms);
      const content = (res.content as Array<{ type: string; text?: string }> | undefined) ?? [];
      const text = content.find((c) => c.type === 'text')?.text ?? '{}';
      // Parse separately: a non-JSON result must not be counted twice by the
      // outer catch, nor turn a success into a "SyntaxError" failure.
      let parsed: Record<string, unknown> = {};
      let jsonOk = true;
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        jsonOk = false;
      }
      if (res.isError) {
        this.rec.error(tool, typeof parsed.type === 'string' ? parsed.type : jsonOk ? 'tool_error' : 'tool_error_non_json');
        return null;
      }
      return parsed;
    } catch (err) {
      const ms = performance.now() - start;
      this.rec.record(tool, ms);
      const e = err as { code?: unknown; message?: string; name?: string };
      const isTimeout = /timed out|timeout/i.test(e.message ?? '') || e.code === -32001;
      if (isTimeout) this.rec.timeouts += 1;
      this.rec.error(tool, isTimeout ? 'timeout' : (e.name ?? 'error'));
      return null;
    }
  }

  /** One agent batch: start_batch → N writes → end_batch. Returns batch id and accepted count. */
  async writeBatch(samples: Samples, n: number, offset: number): Promise<{ batchId: string | null; accepted: number }> {
    const started = await this.call('start_batch', {
      description: 'perf load test (Story 25.1)',
      _provenance: PROVENANCE,
    });
    const batchId = started && typeof started.batch_id === 'string' ? started.batch_id : null;
    // Without a batch the writes would go through unbatched and the approval
    // would silently be skipped — a different scenario. Stop instead.
    if (!batchId) throw new Error('start_batch failed; the scenario cannot run as designed');
    let accepted = 0;
    for (let i = 0; i < n; i++) {
      const k = offset + i;
      const common = { _provenance: PROVENANCE, _request_id: newRequestId(), ...(batchId ? { _batch_id: batchId } : {}) };
      const op = k % 4;
      let result: Record<string, unknown> | null;
      if (op === 0) {
        result = await this.call('create_note', {
          target_id: pick(samples.personIds, k),
          body: `Perf load test note ${k}.`,
          ...common,
        });
      } else if (op === 1) {
        result = await this.call('create_evidence', {
          target_source_id: pick(samples.sourceIds, k),
          statement: `Perf load test statement ${k}.`,
          ...common,
        });
      } else if (op === 2) {
        const personId = pick(samples.personIds, k);
        const tags = [...new Set([...(samples.personTags.get(personId) ?? []), 'perf-load-25-1'])];
        if (!samples.personTags.has(personId)) {
          // Tags unknown for this person: write a note instead of risking a tag wipe.
          result = await this.call('create_note', { target_id: personId, body: `Perf load test note ${k}.`, ...common });
        } else {
          result = await this.call('update_person_metadata', { entity_id: personId, frontmatter: { tags }, ...common });
        }
      } else {
        const c = samples.conclusions.length ? pick(samples.conclusions, k) : null;
        result = c
          ? await this.call('update_conclusion', {
              entity_id: c.personId,
              conclusion_id: c.conclusionId,
              reasoning: `Perf load test reasoning ${k}.`,
              ...common,
            })
          : await this.call('create_note', { target_id: pick(samples.personIds, k), body: `Perf load test note ${k}.`, ...common });
      }
      if (result) accepted += 1;
    }
    if (batchId) await this.call('end_batch', { batch_id: batchId, _provenance: PROVENANCE });
    return { batchId, accepted };
  }

  async approveBatch(batchId: string): Promise<void> {
    await this.call('bulk_approve_staged_writes', { batch_id: batchId, human_reasoning: 'perf load test (Story 25.1)' });
  }
}
