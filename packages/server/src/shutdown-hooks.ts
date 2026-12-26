import type { ShutdownHook } from './context.js';

interface HookLogger {
  warn(obj: Record<string, unknown>, msg?: string): void;
}

/**
 * Story 28.3 — run the shutdown hooks in order within ONE shared time budget
 * (default 10 s for all of them). When the budget runs out the running hook's
 * signal is aborted and the rest are skipped; a failing hook is logged and
 * shutdown continues. `queueIdle` tells hooks whether the write queue drained.
 */
export async function runShutdownHooks(hooks: readonly ShutdownHook[], logger: HookLogger, opts: { budgetMs?: number; queueIdle?: boolean } = {}): Promise<void> {
  const budgetMs = opts.budgetMs ?? 10_000;
  const queueIdle = opts.queueIdle ?? true;
  const controller = new AbortController();
  const deadline = Date.now() + budgetMs;
  for (const hook of hooks) {
    const left = deadline - Date.now();
    if (left <= 0 || controller.signal.aborted) {
      logger.warn({ hook: hook.name }, 'shutdown: no time left for this hook; skipped');
      continue;
    }
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), left);
      timer.unref();
    });
    try {
      const r = await Promise.race([Promise.resolve().then(() => hook.run({ signal: controller.signal, queueIdle })).then(() => 'done' as const), timeout]);
      if (r === 'timeout') {
        controller.abort();
        logger.warn({ hook: hook.name, budget_ms: budgetMs }, 'shutdown: hooks ran out of time; the running one was told to stop');
      }
    } catch (err) {
      logger.warn({ hook: hook.name, err: (err as Error).message }, 'shutdown: hook failed; continuing');
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
