import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { git, newRequestId, recordProcessedRequest } from '@ancestry-manager/core';
import { buildApp } from '../app.js';
import { buildDefaultRegistry } from './index.js';
import { makeHarness, PROV, type Harness } from '../mcp-tools/test-harness.js';
import { validationProblem } from '../problem-details.js';
import { requestFingerprint, stageOperation } from './execute.js';
import { directLedgerData, oneDirectCallAtATime } from './direct-ledger.js';

/** Review 35.4 — direct-write replays: one call at a time per id, the staged path's order, branch writes. */
describe('direct-write ledger (review 35.4)', () => {
  it('a second call with the same request id starts only after the first has finished', async () => {
    const events: string[] = [];
    let finishFirst!: () => void;
    const gate = new Promise<void>((r) => (finishFirst = r));
    const id = newRequestId();
    const first = oneDirectCallAtATime(id, async () => {
      events.push('first:start');
      await gate;
      events.push('first:end');
      return 1;
    });
    const second = oneDirectCallAtATime(id, async () => {
      events.push('second:start');
      return 2;
    });
    const otherId = oneDirectCallAtATime(newRequestId(), async () => {
      events.push('other:start');
      return 3;
    });
    expect(await otherId).toBe(3);
    expect(events).toEqual(['first:start', 'other:start']);
    finishFirst();
    expect(await Promise.all([first, second])).toEqual([1, 2]);
    expect(events).toEqual(['first:start', 'other:start', 'first:end', 'second:start']);
    // A first call that fails does not block the next one.
    await expect(oneDirectCallAtATime(id, () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(await oneDirectCallAtATime(id, async () => 4)).toBe(4);
  });

  describe('with an archive', () => {
    let h: Harness;
    let app: FastifyInstance;
    const registry = buildDefaultRegistry();
    const UI = { 'x-ai-model': 'human-ui', 'x-ai-version': '1', 'x-ai-prompt-template-id': 'spa-test-v1' };

    beforeEach(async () => {
      h = await makeHarness();
      await git(h.ctx.dataRepoRoot, ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'start']);
      app = await buildApp({ ctx: h.ctx, registry });
    });
    afterEach(async () => {
      await app.close();
      await h.close();
    });

    it('a staged retry of a direct call is request_mode_changed before validateAsync runs', async () => {
      const args = { thing: 'x' };
      const requestId = newRequestId();
      recordProcessedRequest(h.ctx.index, requestId, { ok: true, data: directLedgerData('test_op', requestFingerprint('test_op', args), { status: 'applied' }, 'local') });
      let validated = 0;
      const op = {
        name: 'test_op',
        parseArgs: (input: unknown) => input,
        // What the first call already made would now be refused.
        validateAsync: async () => {
          validated++;
          return validationProblem(requestId, 'test_op: already there');
        },
        buildPayload: () => ({}),
        targetEntity: () => null,
        apply: () => undefined,
      } as never;
      const res = await stageOperation({ ctx: h.ctx, op, requestId, provenance: PROV as never, rawArgs: args });
      expect(res).toMatchObject({ status: 409, code: 'request_mode_changed' });
      expect(validated).toBe(0);
    });

    it('on a branch, a retry that flips between direct and the staged form answers what was applied, with its ids', async () => {
      const name = String((await h.call('open_branch', { title: 'Albums', _provenance: PROV })).body.name);
      const on = { 'x-rootline-branch': encodeURIComponent(name) };
      const post = (requestId: string, payload: Record<string, unknown>) =>
        app.inject({ method: 'POST', url: '/api/create_album', headers: { ...UI, ...on, 'x-request-id': requestId }, payload });
      const albums = async () => (await git(h.ctx.dataRepoRoot, ['ls-tree', '-r', '--name-only', `refs/heads/${name}`, 'albums'])).split('\n').filter(Boolean).length;

      // First direct, retry in the staged form.
      const r1 = newRequestId();
      const direct = await post(r1, { title: 'Picnic 1921', direct_execute: true });
      expect(direct.json(), direct.body).toMatchObject({ status: 'applied', album_id: expect.stringMatching(/^AL-/) });
      const asStaged = await post(r1, { title: 'Picnic 1921' });
      expect(asStaged.json(), asStaged.body).toMatchObject({ status: 'applied', album_id: direct.json().album_id });

      // First in the staged form (applied on the branch), retry direct.
      const r2 = newRequestId();
      const staged = await post(r2, { title: 'Wedding 1930' });
      expect(staged.json(), staged.body).toMatchObject({ status: 'applied', album_id: expect.stringMatching(/^AL-/) });
      const asDirect = await post(r2, { title: 'Wedding 1930', direct_execute: true });
      expect(asDirect.statusCode, asDirect.body).toBe(200);
      expect(asDirect.headers['x-replayed']).toBe('true');
      expect(asDirect.json()).toMatchObject({ status: 'applied', album_id: staged.json().album_id });
      expect(await albums()).toBe(2);
    });
  });
});
