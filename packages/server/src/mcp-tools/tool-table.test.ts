import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AttachmentContentError, BlobIntegrityError, BlobNotFoundError, BlobUnavailableError, BranchError, RepoBusyError, RequestIdReusedError } from '@ancestry-manager/core';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { MCP_PERMISSIONS } from '../auth/permissions.js';
import { MCP_WRITE_POLICY, isReadCapability } from '../auth/branch-write-policy.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { ERROR_TYPES, isLogged } from '../problem-details.js';
import { thrownProblem } from '../problem-mapper.js';
import { sendBusyIfBusy } from '../plugins/error-handler.js';
import { assertToolTable, branchForCall, MAIN_ONLY_TOOLS } from './register.js';
import { branchToolEntries } from './branch-tools.js';
import { BATCH_ID_SCHEMA } from './schemas.js';
import { makeHarness, type Harness } from './test-harness.js';
import { buildToolTable, entriesOf } from './tool-table.js';

/**
 * The MCP tool table.
 *
 * What an agent sees in `tools/list` (names, order, descriptions, input
 * schemas) is pinned in a file snapshot taken before the table replaced the
 * hand-written lists and the dispatch chain. Any change to it is a change to
 * the published MCP surface and must be deliberate.
 */

let h: Harness;
beforeAll(async () => {
  h = await makeHarness();
});
afterAll(async () => {
  await h.close();
});

describe('MCP tools/list (file snapshot)', () => {
  it('publishes exactly the pinned tool list', async () => {
    const { tools } = await h.client.listTools();
    await expect(`${JSON.stringify(tools, null, 2)}\n`).toMatchFileSnapshot('./__snapshots__/tools-list.json');
  });
});

describe('the tool table, the permission table and the branch-write policy agree', () => {
  const table = buildToolTable(buildDefaultRegistry());
  const names = table.map((e) => e.def.name);
  const count = (list: readonly string[], n: string) => list.filter((x) => x === n).length;

  it('every tool is in the table exactly once', () => {
    expect(names.filter((n) => count(names, n) !== 1), 'tools in the table more than once').toEqual([]);
  });

  it.each(Object.keys(MCP_PERMISSIONS))('%s: in MCP_PERMISSIONS and in the table once', (tool) => {
    expect(count(names, tool)).toBe(1);
  });

  it('every table tool has a capability, and MCP_PERMISSIONS has no other key', () => {
    expect(names.filter((n) => !Object.hasOwn(MCP_PERMISSIONS, n)), 'tools missing from MCP_PERMISSIONS').toEqual([]);
    expect(Object.keys(MCP_PERMISSIONS).filter((n) => !names.includes(n)), 'MCP_PERMISSIONS entries with no tool').toEqual([]);
  });

  it('every tool that is not a read is in MCP_WRITE_POLICY once, of the right scope; the policy has no other key', () => {
    const writes = table.filter((e) => !isReadCapability(MCP_PERMISSIONS[e.def.name]));
    const wrong: string[] = [];
    for (const e of writes) {
      const entry = MCP_WRITE_POLICY[e.def.name];
      if (!entry) wrong.push(`${e.def.name}: missing`);
      else if ((entry.scope === 'ref') === Boolean(e.mainOnly)) wrong.push(`${e.def.name}: ${entry.scope} but mainOnly=${String(Boolean(e.mainOnly))}`);
    }
    expect(wrong).toEqual([]);
    const writeNames = writes.map((e) => e.def.name);
    expect(Object.keys(MCP_WRITE_POLICY).filter((n) => !writeNames.includes(n)), 'MCP_WRITE_POLICY entries with no write tool').toEqual([]);
  });

  it('MAIN_ONLY_TOOLS is the table’s main-only entries (the branch and snapshot tools)', () => {
    expect([...MAIN_ONLY_TOOLS].sort()).toEqual(table.filter((e) => e.mainOnly).map((e) => e.def.name).sort());
    expect([...MAIN_ONLY_TOOLS].sort()).toEqual(['create_snapshot', 'diff_entity', 'discard_branch', 'get_branch_changes', 'list_branches', 'list_merges', 'list_snapshots', 'merge_branch', 'open_branch', 'request_branch_review', 'undo_merge', 'update_branch_from_main']);
  });

  it('startup refuses a duplicate name, a tool with no capability, and a write tool with no policy entry', () => {
    expect(() => assertToolTable(table)).not.toThrow();
    const search = table.find((e) => e.def.name === 'search')!;
    expect(() => assertToolTable([...table, search])).toThrow(/in the tool table twice/);
    const run = () => null;
    expect(() => assertToolTable([{ def: { name: 'not_a_tool', description: '', inputSchema: {} }, run }])).toThrow(/no entry in MCP_PERMISSIONS/);
    // a write tool declared main-only where the policy says it runs on the call's ref
    expect(() => assertToolTable([{ def: { name: 'create_person', description: '', inputSchema: {} }, run, mainOnly: true }])).toThrow(/listed as 'ref'/);
  });

  it('startup refuses a branch rule on a tool that runs on the call\'s branch, or naming an argument the tool does not take', () => {
    const entry = (name: string) => table.find((e) => e.def.name === name)!;
    // a ref-scoped tool: its `branch` is its lease, never a rule's input
    expect(() => assertToolTable([{ ...entry('search'), branch: { fill: 'name' } }])).toThrow(/only main-only tools/);
    // list_snapshots takes neither `at` nor `name`
    expect(() => assertToolTable([{ ...entry('list_snapshots'), branch: { fill: 'at' } }])).toThrow(/fills 'at'/);
    expect(() => assertToolTable([{ ...entry('list_snapshots'), branch: { foreign: { refuse: 'unless-name', detail: 'x' } } }])).toThrow(/compares with 'name'/);
  });

  it('a group of definitions and its runs are checked both ways at load (no run, or a run with no definition)', () => {
    const def = (name: string) => ({ name, description: '', inputSchema: {} });
    const run = () => null;
    expect(() => entriesOf([def('a')], { a: run })).not.toThrow();
    expect(() => entriesOf([def('a'), def('b')], { a: run })).toThrow(/MCP tool b has no run/);
    expect(() => entriesOf([def('a')], { a: run, b: run })).toThrow(/run b has no definition/);
    expect(() => branchToolEntries([def('a')], { a: { run }, b: { run } })).toThrow(/run b has no definition/);
    expect(() => branchToolEntries([def('a'), def('b')], { a: { run } })).toThrow(/b has no run/);
  });

  it('the bulk, to-do and blob tools each have their own run (no catch-all by name)', () => {
    const runOf = (name: string) => table.find((e) => e.def.name === name)!.run;
    for (const group of [['bulk_approve_staged_writes', 'bulk_reject_staged_writes'], ['add_todo', 'update_todo', 'list_todos']]) {
      expect(new Set(group.map(runOf)).size, group.join(', ')).toBe(group.length);
    }
  });

  it('registry write tools publish the shared _batch_id schema', () => {
    const create = table.find((e) => e.def.name === 'create_person')!;
    expect((create.def.inputSchema.properties as Record<string, unknown>)._batch_id).toEqual(BATCH_ID_SCHEMA);
  });
});

describe('the branch rules: which branch a call works on, and which `branch` arguments are refused', () => {
  const table = buildToolTable(buildDefaultRegistry());
  const entry = (name: string) => table.find((e) => e.def.name === name)!;
  /** Runs the rule; the branch opened and the arguments after it, or the refusal. */
  const apply = (tool: string, branch: unknown, header: unknown, args: Record<string, unknown> = {}) => {
    const a = { ...args };
    try {
      return { wanted: branchForCall(entry(tool), branch, header, a), args: a };
    } catch (err) {
      if (err instanceof BranchError) return { refused: `${err.status} ${err.code}: ${err.message}` };
      throw err;
    }
  };

  it('a tool on the call\'s ref opens the `branch` argument, else the header, else main', () => {
    expect(apply('create_person', 'dev', undefined)).toEqual({ wanted: 'dev', args: {} });
    expect(apply('create_person', undefined, 'ai%2Fx%2Fy')).toEqual({ wanted: 'ai/x/y', args: {} });
    expect(apply('create_person', 'dev', 'other')).toEqual({ wanted: 'dev', args: {} });
    expect(apply('create_person', undefined, undefined)).toEqual({ wanted: null, args: {} });
  });

  it('a main-only tool never opens a branch, whatever the call names', () => {
    for (const tool of MAIN_ONLY_TOOLS) {
      const r = apply(tool, undefined, 'dev', { name: 'dev' });
      expect(r, tool).toMatchObject({ wanted: null });
    }
    expect(apply('list_merges', 'dev', undefined)).toMatchObject({ wanted: null });
  });

  it('create_snapshot fills `at` from the branch argument or the header, and keeps an explicit `at`', () => {
    expect(apply('create_snapshot', 'dev', undefined)).toEqual({ wanted: null, args: { at: 'dev' } });
    expect(apply('create_snapshot', undefined, 'dev')).toEqual({ wanted: null, args: { at: 'dev' } });
    expect(apply('create_snapshot', 'dev', undefined, { at: 'main' })).toEqual({ wanted: null, args: { at: 'main' } });
    expect(apply('create_snapshot', undefined, undefined)).toEqual({ wanted: null, args: {} });
  });

  it('request_branch_review fills `name` from the branch argument or the header; an explicit `name` wins', () => {
    expect(apply('request_branch_review', 'ai/x/y', undefined)).toEqual({ wanted: null, args: { name: 'ai/x/y' } });
    expect(apply('request_branch_review', undefined, 'ai%2Fx%2Fy')).toEqual({ wanted: null, args: { name: 'ai/x/y' } });
    expect(apply('request_branch_review', 'other', undefined, { name: 'ai/x/y' })).toEqual({ wanted: null, args: { name: 'ai/x/y' } });
  });

  it('open_branch refuses any `branch` but main; the header is not a `branch` argument', () => {
    expect(apply('open_branch', 'dev', undefined)).toEqual({ refused: expect.stringMatching(/^400 invalid_branch: open_branch starts from main/) });
    expect(apply('open_branch', 'main', undefined)).toEqual({ wanted: null, args: {} });
    expect(apply('open_branch', undefined, undefined)).toEqual({ wanted: null, args: {} });
    expect(apply('open_branch', undefined, 'dev')).toEqual({ wanted: null, args: {} });
  });

  it.each(['discard_branch', 'merge_branch'])('%s refuses a `branch` unless it is the branch in `name` (no fill)', (tool) => {
    expect(apply(tool, 'ai/x/y', undefined, { name: 'ai/x/y' })).toEqual({ wanted: null, args: { name: 'ai/x/y' } });
    expect(apply(tool, 'main', undefined, { name: 'ai/x/y' })).toEqual({ wanted: null, args: { name: 'ai/x/y' } });
    expect(apply(tool, 'other', undefined, { name: 'ai/x/y' })).toEqual({ refused: `400 invalid_branch: ${tool} acts on the branch in \`name\`; leave \`branch\` out` });
    expect(apply(tool, 'ai/x/y', undefined)).toMatchObject({ refused: expect.stringContaining(`${tool} acts on the branch in`) });
    expect(apply(tool, undefined, 'ai%2Fx%2Fy')).toEqual({ wanted: null, args: {} });
  });

  it('update_branch_from_main takes `branch` as `name` when `name` is absent, and refuses one that differs from `name`', () => {
    expect(apply('update_branch_from_main', 'ai/x/y', undefined)).toEqual({ wanted: null, args: { name: 'ai/x/y' } });
    expect(apply('update_branch_from_main', 'ai/x/y', undefined, { name: 'ai/x/y' })).toEqual({ wanted: null, args: { name: 'ai/x/y' } });
    expect(apply('update_branch_from_main', 'other', undefined, { name: 'ai/x/y' })).toMatchObject({ refused: expect.stringContaining('update_branch_from_main acts on the branch in') });
    expect(apply('update_branch_from_main', undefined, 'ai%2Fx%2Fy')).toEqual({ wanted: null, args: { name: 'ai/x/y' } });
  });

  it('a malformed branch argument is a 400 invalid_branch for every tool', () => {
    expect(apply('create_person', 42, undefined)).toEqual({ refused: '400 invalid_branch: branch must be a branch name' });
    expect(apply('create_snapshot', 'a..b', undefined)).toMatchObject({ refused: expect.stringMatching(/^400 invalid_branch/) });
  });
});

describe('the shared problem mapper (HTTP and MCP)', () => {
  const log = () => ({ warn: vi.fn(), error: vi.fn() });

  it('maps the expected thrown errors, logs them with the given fields, and nothing else', () => {
    const l = log();
    const busy = thrownProblem(new RepoBusyError('create_person', 30_400), 'R1', l, { tool: 't' })!;
    expect(busy).toMatchObject({ type: ERROR_TYPES.busy, status: 503 });
    expect(isLogged(busy)).toBe(true);
    expect(l.warn).toHaveBeenCalledWith({ tool: 't', label: 'create_person', waited_ms: 30400 }, 'write queue busy');
    expect(thrownProblem(new BlobUnavailableError('down'), 'R1', l)).toMatchObject({ type: ERROR_TYPES.blob_unavailable, status: 503 });
    expect(thrownProblem(new BlobNotFoundError('gone'), 'R1', l)).toMatchObject({ status: 500 });
    expect(l.error).toHaveBeenCalledWith({ err: expect.any(String) }, 'blob missing from the store');
    expect(thrownProblem(new RequestIdReusedError('R1', 'dev', 'main'), 'R1', l)).toMatchObject({ status: 409, code: 'request_id_reused' });
    expect(thrownProblem(new BlobIntegrityError('sha mismatch'), 'R1', l)).toMatchObject({ status: 500 });
    expect(l.error).toHaveBeenCalledWith({ err: 'sha mismatch' }, 'blob integrity failure');
    expect(thrownProblem(new AttachmentContentError('too_large', 'big'), 'R1', l)).toMatchObject({ status: 413 });
    expect(thrownProblem(new AttachmentContentError('not_found', 'gone'), 'R1', l)).toMatchObject({ status: 404 });
    expect(l.error).toHaveBeenCalledWith({ code: 'too_large' }, 'attachment content unavailable');
    const other = log();
    expect(thrownProblem(new Error('boom'), 'R1', other)).toBeNull();
    expect(other.warn).not.toHaveBeenCalled();
    expect(other.error).not.toHaveBeenCalled();
  });
});

describe('HTTP: sendBusyIfBusy through the shared mapper', () => {
  function fake() {
    const headers: Record<string, string> = {};
    const sent: { status?: number; body?: unknown } = {};
    const reply = {
      header(k: string, v: string) { headers[k] = v; return reply; },
      status(n: number) { sent.status = n; return reply; },
      send(b: unknown) { sent.body = b; return reply; },
    };
    const log = { warn: vi.fn(), error: vi.fn() };
    const request = { requestId: 'R9', log };
    return { reply: reply as unknown as FastifyReply, request: request as unknown as FastifyRequest, headers, sent, log };
  }

  it('busy: 503 with Retry-After, logged once at warn with only label and waited_ms', () => {
    const f = fake();
    expect(sendBusyIfBusy(f.request, f.reply, new RepoBusyError('merge', 1200.4))).toBe(true);
    expect(f.sent.status).toBe(503);
    expect(f.headers['retry-after']).toBeDefined();
    expect(f.log.warn).toHaveBeenCalledWith({ label: 'merge', waited_ms: 1200 }, 'write queue busy');
    expect(isLogged(f.sent.body as never)).toBe(true);
  });

  it('blob store unreachable: 503 blob_unavailable with its own Retry-After', () => {
    const f = fake();
    expect(sendBusyIfBusy(f.request, f.reply, new BlobUnavailableError('down'))).toBe(true);
    expect(f.sent).toMatchObject({ status: 503, body: { type: ERROR_TYPES.blob_unavailable } });
    expect(f.headers['retry-after']).toBeDefined();
    expect(f.log.warn).toHaveBeenCalledWith({ err: 'down' }, 'blob store unavailable');
  });

  it('blob integrity and request id reused answer their own status; anything else is left to the caller', () => {
    const a = fake();
    expect(sendBusyIfBusy(a.request, a.reply, new BlobIntegrityError('bad'))).toBe(true);
    expect(a.sent.status).toBe(500);
    expect(a.headers['retry-after']).toBeUndefined();
    const b = fake();
    expect(sendBusyIfBusy(b.request, b.reply, new RequestIdReusedError('R9', 'dev', 'main'))).toBe(true);
    expect(b.sent).toMatchObject({ status: 409, body: { code: 'request_id_reused' } });
    const c = fake();
    expect(sendBusyIfBusy(c.request, c.reply, new Error('boom'))).toBe(false);
    expect(c.sent.status).toBeUndefined();
  });
});
