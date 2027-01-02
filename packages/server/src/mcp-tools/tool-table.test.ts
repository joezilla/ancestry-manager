import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BlobNotFoundError, BlobUnavailableError, RepoBusyError, RequestIdReusedError } from '@ancestry-manager/core';
import { MCP_PERMISSIONS } from '../auth/permissions.js';
import { MCP_WRITE_POLICY, isReadCapability } from '../auth/branch-write-policy.js';
import { buildDefaultRegistry } from '../operations/index.js';
import { ERROR_TYPES, isLogged } from '../problem-details.js';
import { thrownProblem } from '../problem-mapper.js';
import { assertToolTable, MAIN_ONLY_TOOLS } from './register.js';
import { makeHarness, type Harness } from './test-harness.js';
import { buildToolTable } from './tool-table.js';

/**
 * Story 35.12 — the MCP tool table.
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

describe('MCP tools/list (Story 35.12 snapshot)', () => {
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
    const other = log();
    expect(thrownProblem(new Error('boom'), 'R1', other)).toBeNull();
    expect(other.warn).not.toHaveBeenCalled();
    expect(other.error).not.toHaveBeenCalled();
  });
});
