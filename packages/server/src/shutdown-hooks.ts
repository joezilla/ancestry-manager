import type { ShutdownHook } from './context.js';

interface HookLogger {
  warn(obj: Record<string, unknown>, msg?: string): void;
}

/**
 * Story 28.3 — run the shutdown hooks in order, each bounded (default 10 s).
 * A failing or slow hook is logged and skipped: shutdown always continues.
 */
export async function runShutdownHooks(hooks: readonly ShutdownHook[], logger: HookLogger, boundMs = 10_000): Promise<void> {
  for (const hook of hooks) {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), boundMs);
      timer.unref();
    });
    try {
      const r = await Promise.race([hook.run().then(() => 'done' as const), timeout]);
      if (r === 'timeout') logger.warn({ hook: hook.name, bound_ms: boundMs }, 'shutdown: hook still running at its time limit; continuing');
    } catch (err) {
      logger.warn({ hook: hook.name, err: (err as Error).message }, 'shutdown: hook failed; continuing');
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
