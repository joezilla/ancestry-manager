import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  approveStagedWrite,
  attachPortraitToPerson,
  bulkApproveStagedWrites,
  bulkRejectStagedWrites,
  createConclusion,
  createNote,
  createPerson,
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
  updatePersonMetadata,
  updatePersonRelations,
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

// Story 12.4 AC10 — wrapper tests for the 5 new Person-editing operations.
describe('Story 12.4 — Person editing wrappers', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('createPerson posts to /api/create_person with HUMAN_UI provenance headers', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: 'R-1', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    await createPerson({ display_name: 'Otto Reppot', sex: 'male' });
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/create_person');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers['x-ai-model']).toBe(HUMAN_UI_PROVENANCE_HEADERS['x-ai-model']);
    const body = JSON.parse(init.body as string);
    expect(body.display_name).toBe('Otto Reppot');
    expect(body.sex).toBe('male');
  });

  it('createPerson with direct_execute: true sends the flag through', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { person_id: 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X', status: 'created' },
        { 'x-request-id': newRequestId() },
      ),
    );
    await createPerson({ display_name: 'New Person', direct_execute: true });
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(init.body as string);
    expect(body.direct_execute).toBe(true);
  });

  it('updatePersonMetadata posts to /api/update_person_metadata', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: 'R-1', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    await updatePersonMetadata({
      entity_id: 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X',
      frontmatter: { display_name: 'Otto R.', living: false },
    });
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/update_person_metadata');
    const body = JSON.parse(init.body as string);
    expect(body.frontmatter.living).toBe(false);
  });

  it('createConclusion posts to /api/create_conclusion with the full args', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: 'R-1', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    await createConclusion({
      target_entity: 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X',
      fact: 'born',
      value: { precision: 'exact', value: '1857-03-15' },
      surety: 'high',
      preferred: true,
    });
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/create_conclusion');
    const body = JSON.parse(init.body as string);
    expect(body.fact).toBe('born');
    expect(body.preferred).toBe(true);
  });

  it('updatePersonRelations posts the discriminated action shape', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: 'R-1', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    await updatePersonRelations({
      entity_id: 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X',
      action: 'add',
      kind: 'spouse',
      other_id: 'P-01HX5K3J9P0E2VKQ8M2NWNZA0Y',
      surety: 'high',
      auto_mirror: true,
    });
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/update_person_relations');
    const body = JSON.parse(init.body as string);
    expect(body.action).toBe('add');
    expect(body.kind).toBe('spouse');
    expect(body.auto_mirror).toBe(true);
  });

  it('attachPortraitToPerson posts to /api/attach_portrait_to_person', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: 'R-1', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    await attachPortraitToPerson({
      person_id: 'P-01HX5K3J9P0E2VKQ8M2NWNZA0X',
      attachment_id: '01HX2YZ3AB04-otto.jpg',
    });
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/attach_portrait_to_person');
    const body = JSON.parse(init.body as string);
    expect(body.attachment_id).toBe('01HX2YZ3AB04-otto.jpg');
  });
});

// Story 12.4 AC11 — drift-detection assertion: the web-side RECIPROCAL_KIND
// map must stay structurally equal to the spec-defined 9-entry mapping.
// Two copies exist (core + web) because the package topology forbids web
// from importing core at runtime; this test is the canary that catches
// divergence in the web copy. The core copy is asserted in
// `packages/core/src/relations/reciprocal.test.ts`.
//
// Review patch (MED) — use Vitest's structural `toEqual` rather than
// `JSON.stringify` so key-reordering doesn't false-positive.
describe('Story 12.4 — RECIPROCAL_KIND drift detection', () => {
  it('web mirror equals the spec-defined 9-entry map (structural)', async () => {
    const { RECIPROCAL_KIND: webMap } = await import('../features/person/reciprocal');
    const EXPECTED = {
      parent: 'child',
      child: 'parent',
      spouse: 'spouse',
      partner: 'partner',
      sibling: 'sibling',
      guardian: 'ward',
      ward: 'guardian',
      godparent: 'godchild',
      godchild: 'godparent',
    };
    // toEqual ignores key order and compares deep structural equality.
    expect({ ...webMap }).toEqual(EXPECTED);
    // Also assert the set of keys matches exactly (no missing / extra).
    expect(Object.keys(webMap).sort()).toEqual(Object.keys(EXPECTED).sort());
  });
});
