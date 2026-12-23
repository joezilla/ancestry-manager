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
import { createWriteStream } from 'node:fs';
import { access, mkdir, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { SafetyError, assertSafeSandbox, expandHome, protectedRepoPaths } from './safety.js';
import {
  McpAgent,
  Recorder,
  collectSamples,
  getStats,
  resetStats,
  runReaders,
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

function numArg(argv: string[], name: string, fallback: number): number {
  const v = arg(argv, name);
  const n = v === undefined ? Number.NaN : Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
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

async function waitForServer(target: Target, child: ChildProcess, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited early (code ${child.exitCode}); see server.log`);
    try {
      const res = await fetch(`${target.baseUrl}/api/perf_stats`);
      if (res.status === 200) return;
      if (res.status === 404) throw new Error('server is up but perf mode is off (ANCESTRY_PERF not applied)');
    } catch (err) {
      if ((err as Error).message.includes('perf mode is off')) throw err;
    }
    await sleep(500);
  }
  throw new Error(`server did not become ready within ${timeoutMs} ms`);
}

async function stopServer(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), 30_000);
  await exited;
  clearTimeout(timer);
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
): Promise<ScenarioResult> {
  say(`scenario ${name}: ${description}`);
  await resetStats(target);
  const readRec = new Recorder();
  const mcpRec = new Recorder();
  let stop = false;
  const start = performance.now();
  const readersDone = runReaders(target, samples, readers, readRec, () => stop);
  let outcome: { attempted: number; accepted: number };
  try {
    outcome = await body(mcpRec);
  } finally {
    stop = true;
    await readersDone;
  }
  const duration = performance.now() - start;
  const server = (await getStats(target)) as ServerSnapshot;
  const result: ScenarioResult = {
    name,
    description,
    duration_ms: Math.round(duration),
    reads: toSummaries(readRec),
    mcp: toSummaries(mcpRec),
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
  const readers = Math.floor(numArg(argv, '--readers', 4));
  const idleSeconds = numArg(argv, '--idle-seconds', 60);
  const timeoutMs = numArg(argv, '--timeout-ms', 60_000);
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
      ANCESTRY_DATA_REPO_ROOT: sandbox,
      PORT: String(port),
      HOST: '127.0.0.1',
      MCP_TRANSPORT: 'streamable-http',
      MCP_HTTP_TOKEN: token,
      ANCESTRY_PERF: '1',
      LOG_LEVEL: 'debug',
      STATIC_SPA_DISABLED: '1',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  child.stderr?.pipe(log);

  try {
    await waitForServer(target, child, 180_000);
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
      ),
    );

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
        index_rebuild_ms: marker.index_rebuild_ms,
        indexed: marker.indexed,
        staging_rebuild_ms: marker.staging_rebuild_ms,
      },
      settings: { writes, readers, idle_seconds: idleSeconds, batch_chunk_size: batchChunkSize, mcp_timeout_ms: timeoutMs },
      scenarios,
    };
    const jsonPath = path.join(outDir, `25-1-baseline-${stamp}.json`);
    const mdPath = path.join(outDir, `25-1-baseline-${stamp}.md`);
    await writeFile(jsonPath, `${JSON.stringify(result, null, 2)}\n`);
    await writeFile(mdPath, buildMarkdown(result));
    process.stdout.write(`baseline written:\n  ${mdPath}\n  ${jsonPath}\nserver log (stays in the sandbox): ${logPath}\n`);
  } finally {
    await stopServer(child);
    log.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err: unknown) => {
    process.stderr.write(`perf:baseline: ${(err as Error).stack ?? String(err)}\n`);
    process.exit(1);
  });
}
