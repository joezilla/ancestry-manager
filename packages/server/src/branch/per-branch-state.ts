import { onCommitted, type CommitInfo } from '@ancestry-manager/core';
import type { ServerContext } from '../context.js';

/**
 * Story 29.4 — a cache per branch: state keyed by the acting branch's index
 * (each branch has its own), invalidated by the commits of that branch only.
 * One commit listener per server context (on main's root, where every
 * branch's commits are announced with their branch).
 */
export interface PerBranchState<S> {
  stateFor: (ctx: ServerContext) => S;
  dispose: (ctx: ServerContext) => void;
}

export function perBranchState<S>(create: () => S, onCommit: (state: S, info: CommitInfo) => void): PerBranchState<S> {
  const perCtx = new WeakMap<ServerContext, { byIndex: WeakMap<object, S>; unsubscribe: () => void }>();
  return {
    stateFor(ctx) {
      let c = perCtx.get(ctx);
      if (!c) {
        const byIndex = new WeakMap<object, S>();
        const unsubscribe = onCommitted(ctx.main?.root ?? ctx.dataRepoRoot, (info) => {
          const onBranch = info.branch !== undefined && info.branch !== 'main';
          const idx: object | undefined = onBranch ? (ctx.branches?.isOpen(info.branch!) ? ctx.branches.get(info.branch!)?.index : undefined) : (ctx.main?.index ?? ctx.index ?? ctx);
          const st = idx ? byIndex.get(idx) : undefined;
          if (st) onCommit(st, info);
        });
        c = { byIndex, unsubscribe };
        perCtx.set(ctx, c);
      }
      // A context without an index (some tests) keeps one state.
      const key: object = (ctx.index as object | undefined) ?? ctx;
      let s = c.byIndex.get(key);
      if (!s) {
        s = create();
        c.byIndex.set(key, s);
      }
      return s;
    },
    dispose(ctx) {
      perCtx.get(ctx)?.unsubscribe();
      perCtx.delete(ctx);
    },
  };
}
