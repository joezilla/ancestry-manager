// @ancestry-manager/server
//
// Entry point. Bootstraps the Fastify HTTP server (localhost-only per FR65 +
// NFR16) and the co-resident Anthropic MCP server. Both share the
// @ancestry-manager/core data-access library by direct import.
//
// Story 1.9 wires:
//   - Fastify app (plugins: request-id, logging, error-handler)
//   - HTTP routes (one per operation, POST + idempotent GET)
//   - MCP server (raw Server class; stdio transport in native mode)
//   - MCP tool handlers (mcp-tools/register.ts)
//   - AI-provenance validation (provenance/validate.ts)
//   - OperationRegistry (operations/registry.ts)

import { buildApp } from './app.js';
import { buildServerContext } from './context.js';
import { buildMcpServer } from './mcp.js';
import { buildDefaultRegistry } from './operations/index.js';
import { closeAllStreams } from './routes/staged-writes-stream.js';
import { attachStdioTransport } from './transport/stdio.js';

export const SERVER_VERSION = '0.1.0' as const;

// Re-export the public surface so downstream packages (and tests) can import
// from `@ancestry-manager/server` without deep paths.
export { buildApp } from './app.js';
export { buildServerContext } from './context.js';
export { buildMcpServer } from './mcp.js';
export { buildDefaultRegistry, OperationRegistry } from './operations/index.js';
export type { ServerContext } from './context.js';
export type { ProblemDetails } from './problem-details.js';
export { ERROR_TYPES, problem } from './problem-details.js';

async function main(): Promise<void> {
  const ctx = await buildServerContext();
  const registry = buildDefaultRegistry();
  const app = await buildApp({ ctx, registry });
  const mcp = await buildMcpServer({ ctx, registry });

  try {
    await app.listen({ port: ctx.port, host: '127.0.0.1' });
  } catch (err) {
    // Port-bind failure (or any other listen failure) — release the
    // single-writer lock before propagating so a second bootstrap
    // attempt isn't blocked by a stale lockfile.
    ctx.releaseLock?.();
    ctx.index.close();
    throw err;
  }
  ctx.logger.info({ port: ctx.port }, 'http server listening on 127.0.0.1');

  const transport = process.env.MCP_TRANSPORT ?? 'stdio';
  if (transport === 'stdio') {
    await attachStdioTransport(mcp);
    ctx.logger.info({ transport: 'stdio' }, 'mcp server attached');
  } else {
    ctx.logger.error(
      { transport },
      'unsupported MCP transport — only stdio is wired in v0.1; streamable-http ships in Story 11.4',
    );
    process.exit(1);
  }

  const shutdown = async (signal: string): Promise<void> => {
    ctx.logger.info({ signal }, 'shutting down');
    try {
      // Story 7.2 P9: drain any pending chunked-commit buffers BEFORE
      // closing Fastify/MCP/index. AC2 mandates shutdown as the third
      // flush trigger. The recovery hook would catch missed ones on
      // next boot, but draining now keeps the working tree clean.
      const pendingBatches = ctx.batchCommitBuffer.batchesWithPending();
      if (pendingBatches.length > 0) {
        ctx.logger.info(
          { signal, pending_batches: pendingBatches.length },
          'shutdown: draining batched-commit buffer',
        );
        // Dynamic import to avoid circular dependency at module top.
        const { flushBatchCommits } = await import('@ancestry-manager/core');
        for (const batchId of pendingBatches) {
          try {
            await flushBatchCommits(
              {
                dataRepoRoot: ctx.dataRepoRoot,
                buffer: ctx.batchCommitBuffer,
                ...(ctx.identity ? { identity: ctx.identity } : {}),
              },
              batchId,
            );
          } catch (err) {
            // Best-effort — log and continue. Recovery hook picks up
            // anything left on next start.
            ctx.logger.warn(
              { err, batch_id: batchId },
              'shutdown: flush failed for one batch; will be recovered on next start',
            );
          }
        }
      }
      // Story 7.6 AC5: end all live SSE streams BEFORE app.close() so
      // long-lived `/api/staged-writes/stream` connections don't block
      // shutdown.
      closeAllStreams();
      await app.close();
      await mcp.close();
      ctx.index.close();
      ctx.releaseLock?.();
      process.exit(0);
    } catch (err) {
      ctx.logger.error({ err }, 'shutdown failed');
      process.exit(1);
    }
  };
  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}

// Boot only when executed directly (not when imported by tests).
if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    // Pino may not be initialized yet, so use console.error here as the
    // last-ditch path. This is the ONE permitted `console.*` call in the
    // server — bootstrap failure before logger init.
    // eslint-disable-next-line no-console
    console.error('bootstrap failed:', err);
    process.exit(1);
  });
}
