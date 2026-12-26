/**
 * Story 25.1 — `perf:baseline`: run the load scenarios against a sandbox and
 * write the baseline report.
 *
 *   pnpm --filter @ancestry-manager/scripts perf:baseline --sandbox <dir> \
 *     [--writes 200] [--readers 4] [--idle-seconds 60] [--timeout-ms 60000] [--out <dir>]
 *
 * Starts the BUILT server (packages/server/dist) against the sandbox with
 * perf mode on and MCP over HTTP, then runs:
 *   S0 idle reads · S1 one agent bulk write + approve · S2 two agents at once
 * Readers run throughout. Refuses to run against anything but a sandbox made
 * by perf:prepare (exit 2).
 */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream, realpathSync } from 'node:fs';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { SafetyError, assertSafeSandbox, expandHome, protectedRepoPaths } from './safety.js';
import {
  McpAgent,
  Recorder,
  collectSamples,
  getStats,
  resetStats,
  runReaders,
  startFollower,
  type FollowerPolicy,
  type FollowerStats,
  type Samples,
  type Target,
} from './scenarios.js';
import { buildMarkdown, summarize, type BaselineResult, type ScenarioResult, type ServerSnapshot } from './report.js';

const execFileAsync = promisify(execFile);
const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SERVER_ENTRY = path.join(APP_ROOT, 'packages', 'server', 'dist', 'index.js');

const say = (msg: string): void => {
  process.stderr.write(`perf:baseline: ${msg}\n`);
};

function arg(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

function numArg(argv: string[], name: string, fallback: number, allowZero = false): number {
  const v = arg(argv, name);
  const n = v === undefined ? Number.NaN : Number(v);
  if (!Number.isFinite(n) || n < 0 || (n === 0 && !allowZero)) return fallback;
  return n;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** A child that exited normally OR was killed by a signal (exitCode stays null then). */
const isDead = (child: ChildProcess): boolean => child.exitCode !== null || child.signalCode !== null;

class StartupError extends Error {}

async function waitForServer(target: Target, child: ChildProcess, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (isDead(child)) {
      throw new StartupError(`server exited early (code ${child.exitCode}, signal ${child.signalCode}); see the server log`);
    }
    try {
      const res = await fetch(`${target.baseUrl}/api/perf_stats`, { signal: AbortSignal.timeout(5000) });
      if (res.status === 200) return;
      if (res.status === 404) throw new StartupError('server is up but perf mode is off (ANCESTRY_PERF not applied)');
      if (res.status !== 503) throw new StartupError(`unexpected status ${res.status} from /api/perf_stats`);
    } catch (err) {
      if (err instanceof StartupError) throw err;
      // connection refused / timeout while booting — retry
    }
    await sleep(500);
  }
  throw new StartupError(`server did not become ready within ${timeoutMs} ms`);
}

/** The server writes its pid into <data repo>/.ancestry-manager-state/server.lock: prove it opened the sandbox. */
async function assertServerUsesSandbox(sandbox: string, child: ChildProcess): Promise<void> {
  let lockPid = '';
  try {
    lockPid = (await readFile(path.join(sandbox, '.ancestry-manager-state', 'server.lock'), 'utf8')).trim();
  } catch {
    // fall through
  }
  if (lockPid !== String(child.pid)) {
    throw new StartupError(
      `the server did not take the sandbox's lock (expected pid ${child.pid}, found '${lockPid}'): it may have opened another data repo. Aborting before any write.`,
    );
  }
}

async function stopServer(child: ChildProcess, closed: Promise<void>): Promise<void> {
  if (!isDead(child)) {
    child.kill('SIGTERM');
    const timer = setTimeout(() => {
      if (!isDead(child)) child.kill('SIGKILL');
    }, 30_000);
    await closed;
    clearTimeout(timer);
    return;
  }
  await closed;
}

/** Sum of every span and counter count: unchanged across two polls means the server is quiet. */
function activity(snap: ServerSnapshot): number {
  return (
    Object.values(snap.spans).reduce((s, h) => s + h.count, 0) +
    Object.values(snap.sql).reduce((s, h) => s + h.count, 0) +
    Object.values(snap.counters).reduce((s, n) => s + n, 0)
  );
}

/** Wait (max 30 s) until server-side work from the previous scenario has stopped. */
async function settle(target: Target): Promise<void> {
  let last = -1;
  for (let i = 0; i < 30; i++) {
    const now = activity((await getStats(target)) as ServerSnapshot);
    if (now === last) return;
    last = now;
    await sleep(1000);
  }
}

const rawOf = (rec: Recorder): Record<string, number[]> =>
  Object.fromEntries([...rec.latencies].map(([k, v]) => [k, v.map((ms) => Math.round(ms * 10) / 10)]));

/** Log fields that hold no entity content (no URLs, no error messages). */
const EXTRACT_FIELDS = [
  'time',
  'level',
  'msg',
  'tool',
  'rpc_method',
  'status',
  'duration_ms',
  'build_ms',
  'handle_ms',
  'ok',
  'request_id',
  'loop_delay_ms',
  'elu',
  'interval_ms',
  'fingerprint',
  'rows',
  'route',
] as const;
const EXTRACT_MSGS = new Set(['perf_loop', 'perf_slow_sql', 'mcp_tool', 'mcp_http', 'mcp_http_failed']);

/**
 * Story 25.1 review decision: the full server log stays in the sandbox (it
 * records request URLs). A redacted extract — perf, MCP tool and MCP request
 * lines plus errors, whitelisted fields only — goes next to the report so its
 * claims stay checkable.
 */
export function redactLog(text: string): string {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let d: Record<string, unknown>;
    try {
      d = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    const level = typeof d.level === 'number' ? d.level : 0;
    if (!EXTRACT_MSGS.has(String(d.msg)) && level < 50) continue;
    const kept: Record<string, unknown> = {};
    for (const f of EXTRACT_FIELDS) if (d[f] !== undefined) kept[f] = d[f];
    if (level >= 50 && d.err && typeof d.err === 'object') {
      const e = d.err as { type?: unknown };
      if (typeof e.type === 'string') kept.err_type = e.type;
    }
    out.push(JSON.stringify(kept));
  }
  return out.length ? `${out.join('\n')}\n` : '';
}

function toSummaries(rec: Recorder): Record<string, ReturnType<typeof summarize>> {
  const out: Record<string, ReturnType<typeof summarize>> = {};
  for (const [k, v] of rec.latencies) out[k] = summarize(v, rec.errors.get(k) ?? 0);
  return out;
}

async function runScenario(
  name: string,
  description: string,
  target: Target,
  samples: Samples,
  readers: number,
  body: (mcpRec: Recorder) => Promise<{ attempted: number; accepted: number }>,
  follower: FollowerPolicy | null = null,
): Promise<ScenarioResult> {
  say(`scenario ${name}: ${description}`);
  await settle(target);
  await resetStats(target);
  const readRec = new Recorder();
  const mcpRec = new Recorder();
  let stop = false;
  const start = performance.now();
  // The follower connects first, so it sees the scenario's first events.
  const fol = follower ? startFollower(target, samples, follower) : null;
  if (fol) await Promise.race([fol.connected, sleep(5000)]);
  const readersDone = runReaders(target, samples, readers, readRec, () => stop);
  let outcome: { attempted: number; accepted: number };
  try {
    outcome = await body(mcpRec);
  } finally {
    stop = true;
    await readersDone;
  }
  // Duration and server stats are taken BEFORE the follower's tail (its
  // final flush) so follower-on/off runs stay comparable.
  const duration = performance.now() - start;
  const server = (await getStats(target)) as ServerSnapshot;
  const followerStats: FollowerStats | null = fol ? await fol.stop() : null;
  const result: ScenarioResult = {
    name,
    description,
    duration_ms: Math.round(duration),
    ...(followerStats ? { follower: followerStats } : {}),
    reads: toSummaries(readRec),
    reads_raw_ms: rawOf(readRec),
    read_errors_by_type: Object.fromEntries(readRec.errorTypes),
    mcp: toSummaries(mcpRec),
    mcp_raw_ms: rawOf(mcpRec),
    mcp_over_10s: mcpRec.over10s,
    mcp_over_30s: mcpRec.over30s,
    mcp_timeouts: mcpRec.timeouts,
    mcp_errors_by_type: Object.fromEntries(mcpRec.errorTypes),
    writes_attempted: outcome.attempted,
    writes_accepted: outcome.accepted,
    server,
  };
  say(
    `scenario ${name} done in ${(duration / 1000).toFixed(1)} s — writes ${outcome.accepted}/${outcome.attempted}, ` +
      `loop p99 ${server.loop.delay_ms.p99} ms, reader errors ${[...readRec.errors.values()].reduce((a, b) => a + b, 0)}`,
  );
  return result;
}

async function countRepo(sandbox: string): Promise<{ tracked_files: number; commits: number }> {
  const files = (await execFileAsync('git', ['ls-files', '-z'], { cwd: sandbox, maxBuffer: 1024 * 1024 * 200 })).stdout;
  const commits = (await execFileAsync('git', ['rev-list', '--count', 'HEAD'], { cwd: sandbox })).stdout.trim();
  return { tracked_files: files.split('\0').filter(Boolean).length, commits: Number(commits) };
}

export async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const sandboxArg = arg(argv, '--sandbox');
  if (!sandboxArg) {
    process.stderr.write('usage: perf:baseline --sandbox <dir> [--writes 200] [--readers 4] [--idle-seconds 60] [--timeout-ms 60000] [--out <dir>]\n');
    process.exit(1);
  }
  const sandbox = path.resolve(expandHome(sandboxArg));
  const writes = Math.max(2, Math.floor(numArg(argv, '--writes', 200)));
  const readers = Math.floor(numArg(argv, '--readers', 4, true));
  const idleSeconds = numArg(argv, '--idle-seconds', 60, true);
  const timeoutMs = numArg(argv, '--timeout-ms', 60_000);
  const followerArg = arg(argv, '--follower') ?? 'off';
  if (!['off', 'old', 'new'].includes(followerArg)) {
    process.stderr.write(`perf:baseline: --follower must be off, old or new (got '${followerArg}')\n`);
    process.exit(1);
  }
  const follower: FollowerPolicy | null = followerArg === 'old' || followerArg === 'new' ? followerArg : null;
  const outDir = path.resolve(expandHome(arg(argv, '--out') ?? path.join(APP_ROOT, '_bmad-output', 'implementation-artifacts', 'perf')));

  let marker;
  try {
    marker = await assertSafeSandbox(sandbox, await protectedRepoPaths(APP_ROOT, process.env));
  } catch (err) {
    process.stderr.write(`perf:baseline: ${(err as Error).message}\n`);
    process.exit(err instanceof SafetyError ? 2 : 1);
  }
  try {
    await access(SERVER_ENTRY);
  } catch {
    process.stderr.write(`perf:baseline: ${SERVER_ENTRY} not found — run \`pnpm build\` first.\n`);
    process.exit(1);
  }

  await mkdir(outDir, { recursive: true });
  const repo = await countRepo(sandbox);
  const port = await freePort();
  const token = randomBytes(24).toString('hex');
  const target: Target = { baseUrl: `http://127.0.0.1:${port}`, token };
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  // The server log records request URLs (search terms, ids), so it stays in
  // the sandbox — deleted with it — and never lands in the report folder.
  const logPath = path.join(sandbox, '.ancestry-manager-state', `perf-server-${stamp}.log`);
  await mkdir(path.dirname(logPath), { recursive: true });
  const log = createWriteStream(logPath);
  const batchChunkSize = Number(process.env.ANCESTRY_BATCH_CHUNK_SIZE ?? 10) || 10;

  say(`starting server on :${port} against ${sandbox} (log: ${logPath})`);
  const child = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: APP_ROOT,
    env: {
      ...process.env,
      // Story 28.2: the sandbox keeps its own state folder, whatever the caller's environment says.
      ANCESTRY_STATE_DIR: '',
      ANCESTRY_SERVER_MODE: '',
      // ...and never the caller's config folder (its app-written blob store and secrets).
      ANCESTRY_CONFIG_DIR: '',
      ANCESTRY_DATA_REPO_ROOT: sandbox,
      PORT: String(port),
      HOST: '127.0.0.1',
      MCP_TRANSPORT: 'streamable-http',
      MCP_HTTP_TOKEN: token,
      ANCESTRY_PERF: '1',
      // info, not debug: extra logging would add load to the run being measured.
      LOG_LEVEL: 'info',
      STATIC_SPA_DISABLED: '1',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  // 'close' fires once the child has exited AND its stderr has drained; the
  // pipe then ends the log stream itself (no write-after-end).
  const closed = new Promise<void>((resolve) => child.once('close', () => resolve()));
  const logFinished = new Promise<void>((resolve) => log.once('finish', () => resolve()));
  child.on('error', (err) => say(`server process error: ${err.message}`));
  log.on('error', (err) => say(`server log error: ${err.message}`));
  child.stderr?.pipe(log);

  let completed = false;
  try {
    await waitForServer(target, child, 180_000);
    await assertServerUsesSandbox(sandbox, child);
    say('server ready; sampling ids from the sandbox…');
    const samples = await collectSamples(target);
    say(
      `sampled ${samples.personIds.length} people, ${samples.sourceIds.length} sources, ` +
        `${samples.searchTerms.length} search terms, ${samples.conclusions.length} conclusions`,
    );

    // Warm-up (not recorded): first-touch page cache and statement compilation.
    const warm = new Recorder();
    let warmStop = false;
    const warmDone = runReaders(target, samples, readers, warm, () => warmStop);
    await sleep(5000);
    warmStop = true;
    await warmDone;

    const scenarios: ScenarioResult[] = [];
    scenarios.push(
      await runScenario('S0', `Idle reads: ${readers} readers for ${idleSeconds} s, no writes.`, target, samples, readers, async () => {
        await sleep(idleSeconds * 1000);
        return { attempted: 0, accepted: 0 };
      }),
    );
    scenarios.push(
      await runScenario(
        'S1',
        `One agent: start_batch → ${writes} writes one at a time → end_batch → bulk_approve_staged_writes, with ${readers} readers.`,
        target,
        samples,
        readers,
        async (rec) => {
          const agent = new McpAgent(target, rec, timeoutMs);
          await agent.connect();
          try {
            const { batchId, accepted } = await agent.writeBatch(samples, writes, 0);
            if (batchId) await agent.approveBatch(batchId);
            return { attempted: writes, accepted };
          } finally {
            await agent.close();
          }
        },
        follower,
      ),
    );
    scenarios.push(
      await runScenario(
        'S2',
        `Two agents at once: two batches of ${Math.floor(writes / 2)} writes in parallel, approved in parallel, with ${readers} readers.`,
        target,
        samples,
        readers,
        async (rec) => {
          const half = Math.floor(writes / 2);
          const agents = [new McpAgent(target, rec, timeoutMs), new McpAgent(target, rec, timeoutMs)];
          await Promise.all(agents.map((a) => a.connect()));
          try {
            const results = await Promise.all(agents.map((a, i) => a.writeBatch(samples, half, 10_000 * (i + 1))));
            await Promise.all(
              results.map((r, i) => (r.batchId ? (agents[i] as McpAgent).approveBatch(r.batchId) : Promise.resolve())),
            );
            return { attempted: half * 2, accepted: results.reduce((s, r) => s + r.accepted, 0) };
          } finally {
            await Promise.all(agents.map((a) => a.close()));
          }
        },
        follower,
      ),
    );

    // Story 25.2 review: record (not just eyeball) whether every write ended
    // up committed. The server is quiet after settle().
    await settle(target);
    const porcelain = (await execFileAsync('git', ['status', '--porcelain'], { cwd: sandbox })).stdout
      .split('\n')
      .filter((l) => l.trim() && !l.includes('.ancestry-perf-sandbox')).length;

    const cpus = os.cpus();
    const result: BaselineResult = {
      created_at: new Date().toISOString(),
      environment: {
        node: process.version,
        platform: `${os.platform()} ${os.release()} ${os.arch()}`,
        cpu: cpus[0]?.model ?? 'unknown',
        cpus: cpus.length,
        total_mem_gb: Math.round(os.totalmem() / 1024 ** 3),
      },
      data_repo: {
        tracked_files: repo.tracked_files,
        commits: repo.commits,
        skip_attachments: marker.skip_attachments,
        uncommitted_after: porcelain,
        index_rebuild_ms: marker.index_rebuild_ms,
        indexed: marker.indexed,
        staging_rebuild_ms: marker.staging_rebuild_ms,
      },
      settings: { writes, readers, idle_seconds: idleSeconds, batch_chunk_size: batchChunkSize, mcp_timeout_ms: timeoutMs, follower: followerArg },
      scenarios,
    };
    const jsonPath = path.join(outDir, `25-1-baseline-${stamp}.json`);
    const mdPath = path.join(outDir, `25-1-baseline-${stamp}.md`);
    await writeFile(jsonPath, `${JSON.stringify(result, null, 2)}\n`);
    await writeFile(mdPath, buildMarkdown(result));
    completed = true;
    process.stdout.write(`baseline written:\n  ${mdPath}\n  ${jsonPath}\n`);
  } finally {
    await stopServer(child, closed);
    await logFinished;
    const extractPath = path.join(outDir, `25-1-baseline-${stamp}.server-extract.jsonl`);
    await writeFile(extractPath, redactLog(await readFile(logPath, 'utf8')));
    process.stdout.write(`${completed ? '' : 'run failed — '}redacted server log: ${extractPath}\nfull server log (stays in the sandbox): ${logPath}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((err: unknown) => {
    process.stderr.write(`perf:baseline: ${(err as Error).stack ?? String(err)}\n`);
    process.exit(1);
  });
}
