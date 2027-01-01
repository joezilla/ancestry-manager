import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Principal } from '@ancestry-manager/core';

/**
 * Review 35.3 — an `ai/` branch's open-commit facts, as the transports read them
 * (`decideRefWrite`): a read that fails owns nothing (fail closed, never the
 * `ai/<principal>/` name rule) and is not kept for the next call. Invented names only.
 */

const readBranchMeta = vi.fn();
vi.mock('@ancestry-manager/core', async (importOriginal) => ({ ...(await importOriginal<typeof import('@ancestry-manager/core')>()), readBranchMeta: (...a: unknown[]) => readBranchMeta(...a) }));

const { decideRefWrite } = await import('./branch-write-policy.js');

// A write-only token called "Claude": `ai/claude/…` matches its name prefix.
const token: Principal = { kind: 'token', tokenId: 'TK-W', tokenName: 'Claude', scopes: ['read', 'write'], userId: 'U-E', username: 'eddie', role: 'editor', commitEmail: 'eddie@example.test', displayName: 'Eddie' };
const entry = { scope: 'ref', action: 'write', main: 'stage' } as const;

describe('decideRefWrite: ai/ ownership facts (review 35.3)', () => {
  beforeEach(() => readBranchMeta.mockReset());

  it('a failed read refuses (not the name prefix) and is read again next time', async () => {
    const ref = { name: 'ai/claude/census', isMain: false, readOnly: false };
    const ask = () => decideRefWrite({ principal: token, ref, entry, capability: 'write', mainRoot: '/nowhere', requestId: 'r' });
    readBranchMeta.mockRejectedValueOnce(new Error('repo busy'));
    expect(await ask()).toMatchObject({ outcome: 'refuse', problem: { status: 403, code: 'not_your_branch' } });
    // the next call reads again: the opener is this token
    readBranchMeta.mockResolvedValueOnce({ opened_by_id: 'token:TK-W', opened_by: 'Claude', open_commit: 'abc1234' });
    expect(await ask()).toEqual({ outcome: 'allow' });
    // and that answer is kept for the context
    expect(await ask()).toEqual({ outcome: 'allow' });
    expect(readBranchMeta).toHaveBeenCalledTimes(2);
  });

  it('a look-alike opener (another token called "Claude") is refused', async () => {
    readBranchMeta.mockResolvedValueOnce({ opened_by_id: 'token:TK-OTHER', opened_by: 'Claude', open_commit: 'abc1234' });
    const d = await decideRefWrite({ principal: token, ref: { name: 'ai/claude/letters', isMain: false, readOnly: false }, entry, capability: 'write', mainRoot: '/nowhere', requestId: 'r' });
    expect(d).toMatchObject({ outcome: 'refuse', problem: { code: 'not_your_branch' } });
  });
});
