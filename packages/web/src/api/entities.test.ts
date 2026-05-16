import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  approveStagedWrite,
  bulkApproveStagedWrites,
  bulkRejectStagedWrites,
  createNote,
  getAttachmentUrl,
  getBacklinks,
  getPeopleList,
  getPersonById,
  getRecentEdits,
  getSourceById,
  getSourcesList,
  getStagedWrite,
  rejectStagedWrite,
  updateConclusion,
  updateSourceRegions,
  HUMAN_UI_PROVENANCE_HEADERS,
} from './entities';
import { newRequestId } from './types';

function jsonResponse(body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

describe('api/entities typed wrappers', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('getPeopleList constructs the correct URL with display_name_asc default', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
    );
    await getPeopleList({ limit: 50, offset: 0 });
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toContain('/api/query?');
    expect(url).toContain('type=person');
    expect(url).toContain('limit=50');
    expect(url).toContain('offset=0');
    expect(url).toContain('order_by=display_name_asc');
  });

  it('getPeopleList honors caller-provided order_by', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
    );
    await getPeopleList({ order_by: 'updated_desc' });
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toContain('order_by=updated_desc');
    expect(url).not.toContain('order_by=display_name_asc');
  });

  it('getPersonById URL-encodes the id parameter', async () => {
    const id = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { frontmatter: { id, type: 'person', display_name: 'Synthetic Test Person' }, body: '' },
        { 'x-request-id': newRequestId() },
      ),
    );
    const result = await getPersonById(id);
    expect(result.data.frontmatter.id).toBe(id);
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toBe(`/api/get_entity?id=${id}`);
  });

  it('getSourceById constructs /api/get_entity?id=<source_id> (Story 2.5)', async () => {
    const id = 'S-01HXSOURCE00000000000000AB';
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { frontmatter: { id, type: 'source', title: 'Test Source' }, body: '' },
        { 'x-request-id': newRequestId() },
      ),
    );
    const result = await getSourceById(id);
    expect(result.data.frontmatter.id).toBe(id);
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toBe(`/api/get_entity?id=${id}`);
  });

  it('getBacklinks returns the backlinks array', async () => {
    const id = 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X';
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        {
          // P11 review patch: Story 6.4 added source_tags + matched_tags.
          backlinks: [
            {
              source_id: 'S-01HXSOURCE00000000000000AB',
              link_kind: 'explicit',
              display_name: null,
              source_tags: [],
              matched_tags: [],
            },
          ],
        },
        { 'x-request-id': newRequestId() },
      ),
    );
    const result = await getBacklinks(id);
    expect(result.data.backlinks).toHaveLength(1);
    expect(result.data.backlinks[0].source_id).toBe('S-01HXSOURCE00000000000000AB');
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toBe(`/api/get_backlinks?id=${id}`);
  });

  // ── Story 2.6 — write path ──

  it('updateConclusion posts to /api/update_conclusion with HUMAN_UI_PROVENANCE_HEADERS', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: '01HX0000000000000000000000', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    await updateConclusion({
      entity_id: 'P-01HXPERSON00000000000000A',
      conclusion_id: 'CO-01HXCONCLUSION00000000AA',
      reasoning: 'revised — gravestone confirms',
    });
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers['x-ai-model']).toBe('human-ui');
    expect(headers['x-ai-version']).toBe('1');
    expect(headers['x-ai-prompt-template-id']).toBe('spa-reasoning-edit-v1');
    expect(JSON.parse(init.body as string)).toEqual({
      entity_id: 'P-01HXPERSON00000000000000A',
      conclusion_id: 'CO-01HXCONCLUSION00000000AA',
      reasoning: 'revised — gravestone confirms',
    });
  });

  it('HUMAN_UI_PROVENANCE_HEADERS exposes the constants for callers', () => {
    expect(HUMAN_UI_PROVENANCE_HEADERS['x-ai-model']).toBe('human-ui');
  });

  // Story 12.3 — createNote
  it('createNote posts to /api/create_note with HUMAN_UI_PROVENANCE_HEADERS', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: '01HXNOTE000000000000000000', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    await createNote({
      target_id: 'P-01HXPERSON00000000000000A',
      body: 'A note about this person.',
    });
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toBe('/api/create_note');
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers['x-ai-model']).toBe('human-ui');
    expect(JSON.parse(init.body as string)).toEqual({
      target_id: 'P-01HXPERSON00000000000000A',
      body: 'A note about this person.',
    });
  });

  it('approveStagedWrite posts to /api/approve_staged_write with staged_request_id + human_reasoning', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ status: 'approved' }, { 'x-request-id': newRequestId() }),
    );
    await approveStagedWrite({
      staged_request_id: '01HXSTAGED0000000000000000',
      human_reasoning: 'looks good',
    });
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('POST');
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toBe('/api/approve_staged_write');
    expect(JSON.parse(init.body as string)).toEqual({
      staged_request_id: '01HXSTAGED0000000000000000',
      human_reasoning: 'looks good',
    });
  });

  it('approveStagedWrite forwards approval_request_id when supplied (D2 idempotency)', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ status: 'approved' }, { 'x-request-id': newRequestId() }),
    );
    await approveStagedWrite({
      staged_request_id: '01HXSTAGED0000000000000000',
      human_reasoning: 'looks good',
      approval_request_id: '01HXAPPROVAL0000000000000A',
    });
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(init.body as string);
    expect(body.approval_request_id).toBe('01HXAPPROVAL0000000000000A');
  });

  // ── Story 7.4 — edit_payload + getStagedWrite ──

  it('approveStagedWrite forwards edit_payload when supplied (Story 7.4 AC8)', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ status: 'approved' }, { 'x-request-id': newRequestId() }),
    );
    await approveStagedWrite({
      staged_request_id: '01HXSTAGED0000000000000000',
      human_reasoning: 'edited then approved',
      approval_request_id: '01HXAPPROVAL0000000000000A',
      edit_payload: { title: 'Edited Title', source_type: 'photo' },
    });
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(init.body as string);
    expect(body.edit_payload).toEqual({ title: 'Edited Title', source_type: 'photo' });
    expect(body.approval_request_id).toBe('01HXAPPROVAL0000000000000A');
    expect(body.human_reasoning).toBe('edited then approved');
  });

  it('getStagedWrite GETs /api/get_staged_write?request_id=<ULID> (Story 7.4 AC2)', async () => {
    const stagedRequestId = '01HXSTAGED0000000000000000';
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        {
          request_id: stagedRequestId,
          batch_id: 'batch-test',
          status: 'proposed',
          proposed_by: {
            kind: 'agent',
            model: 'claude-sonnet-4-7',
            version: '2026-04-30',
            prompt_template_id: 'research-v1',
          },
          proposed_at: '2026-05-13T12:00:00.000Z',
          target_entity: null,
          operation: 'create_source',
          payload: { title: 'detail' },
          human_decision: null,
          human_reasoning: null,
          updated: '2026-05-13T12:00:00.000Z',
          updated_by: { kind: 'agent', model: 'x', version: '1', prompt_template_id: 'y' },
          body: '',
          file_path: 'staging/batch-test/01HXSTAGED0000000000000000.md',
        },
        { 'x-request-id': newRequestId() },
      ),
    );
    const result = await getStagedWrite(stagedRequestId);
    expect(result.data.request_id).toBe(stagedRequestId);
    expect(result.data.operation).toBe('create_source');
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toBe(`/api/get_staged_write?request_id=${stagedRequestId}`);
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('GET');
  });

  // ── Story 2.7 ──

  it('getRecentEdits constructs /api/query?limit=20&order_by=updated_desc (no type filter)', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
    );
    await getRecentEdits();
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toContain('/api/query?');
    expect(url).toContain('limit=20');
    expect(url).toContain('order_by=updated_desc');
    expect(url).not.toContain('type='); // no type filter
  });

  it('getRecentEdits accepts a custom limit', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
    );
    await getRecentEdits(50);
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toContain('limit=50');
  });

  // ── Story 3.1 — Sources list + attachment URL builder ──

  it('getSourcesList defaults to type=source + created_desc + uses /api/query', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
    );
    await getSourcesList({ limit: 50, offset: 0 });
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toContain('/api/query?');
    expect(url).toContain('type=source');
    expect(url).toContain('limit=50');
    expect(url).toContain('offset=0');
    expect(url).toContain('order_by=created_desc');
  });

  it('getSourcesList honors caller-provided order_by', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ rows: [], total: 0 }, { 'x-request-id': newRequestId() }),
    );
    await getSourcesList({ order_by: 'updated_desc' });
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toContain('order_by=updated_desc');
    expect(url).not.toContain('order_by=created_desc');
  });

  it('getAttachmentUrl percent-encodes the path argument (P6: spaces as %20, + as %2B)', () => {
    expect(getAttachmentUrl('attachments/img/test.jpg')).toBe(
      '/api/attachment?path=attachments%2Fimg%2Ftest.jpg',
    );
    // Spaces must NOT collapse to `+` (qs would decode that back to space and
    // a filename containing a literal `+` would silently 404 server-side).
    expect(getAttachmentUrl('attachments/2026 trip/p 1.jpg')).toContain('%20');
    expect(getAttachmentUrl('attachments/2026 trip/p 1.jpg')).not.toContain('+');
    // Literal `+` characters in the filename round-trip correctly.
    expect(getAttachmentUrl('attachments/c++_notes.jpg')).toContain('c%2B%2B_notes');
  });

  it('updateSourceRegions posts to /api/update_source_regions with human-ui headers + caller request_id (Story 3.2)', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: '01HXSTAGED0000000000000ABCD', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    const reqId = '01HXREQUEST00000000000000AB' as ReturnType<typeof newRequestId>;
    await updateSourceRegions(
      {
        entity_id: 'S-01HXSOURCE00000000000000AB',
        regions: [],
      },
      reqId,
    );
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers['x-ai-model']).toBe('human-ui');
    expect(headers['x-request-id']).toBe(reqId);
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toBe('/api/update_source_regions');
  });

  it('rejectStagedWrite posts to /api/reject_staged_write', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ status: 'rejected' }, { 'x-request-id': newRequestId() }),
    );
    await rejectStagedWrite({
      staged_request_id: '01HXSTAGED0000000000000000',
      human_reasoning: 'wrong source',
    });
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toBe('/api/reject_staged_write');
  });

  it('rejectStagedWrite forwards rejection_request_id when supplied (D2 idempotency)', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ status: 'rejected' }, { 'x-request-id': newRequestId() }),
    );
    await rejectStagedWrite({
      staged_request_id: '01HXSTAGED0000000000000000',
      human_reasoning: 'wrong source',
      rejection_request_id: '01HXREJECTION00000000000AB',
    });
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(init.body as string);
    expect(body.rejection_request_id).toBe('01HXREJECTION00000000000AB');
  });

  // ── Story 7.5: bulk approve/reject ──
  it('bulkApproveStagedWrites posts to /api/bulk_approve_staged_writes with snake_case body', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(
        jsonResponse(
          {
            bulk_request_id: '01HXBULK000000000000000000',
            total: 2,
            succeeded: 2,
            failed: 0,
            skipped_terminal: 0,
            chunks: 1,
            per_item: [],
          },
          { 'x-request-id': newRequestId() },
        ),
      ),
    );
    const result = await bulkApproveStagedWrites({
      staged_request_ids: ['01HXSTAGED0000000000000001', '01HXSTAGED0000000000000002'],
      human_reasoning: 'verified in spot-check',
      bulk_request_id: '01HXBULK000000000000000000',
    });
    expect(result.data.succeeded).toBe(2);

    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toBe('/api/bulk_approve_staged_writes');

    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(init.body as string);
    expect(body.staged_request_ids).toEqual([
      '01HXSTAGED0000000000000001',
      '01HXSTAGED0000000000000002',
    ]);
    expect(body.human_reasoning).toBe('verified in spot-check');
    expect(body.bulk_request_id).toBe('01HXBULK000000000000000000');
  });

  it('bulkRejectStagedWrites posts to /api/bulk_reject_staged_writes', async () => {
    fetchSpy.mockImplementation(() =>
      Promise.resolve(
        jsonResponse(
          {
            bulk_request_id: '01HXBULK000000000000000001',
            total: 1,
            succeeded: 1,
            failed: 0,
            skipped_terminal: 0,
            chunks: 1,
            per_item: [],
          },
          { 'x-request-id': newRequestId() },
        ),
      ),
    );
    await bulkRejectStagedWrites({
      staged_request_ids: ['01HXSTAGED0000000000000003'],
      human_reasoning: 'duplicates',
    });
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toBe('/api/bulk_reject_staged_writes');
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(init.body as string);
    expect(body.human_reasoning).toBe('duplicates');
  });
});
