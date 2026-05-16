import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme as theme } from '../../theme/rootlineTheme';
import { ReviewQueueTab } from './ReviewQueueTab';

vi.mock('../../api/entities', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/entities')>();
  return {
    ...actual,
    listStagedWrites: vi.fn(),
    getStagedWrite: vi.fn(),
    approveStagedWrite: vi.fn(),
    rejectStagedWrite: vi.fn(),
  };
});

import {
  approveStagedWrite,
  getStagedWrite,
  listStagedWrites,
  rejectStagedWrite,
} from '../../api/entities';

function freshClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
  });
}

function renderWith(ui: React.ReactElement) {
  return render(
    <ThemeProvider theme={theme}>
      <QueryClientProvider client={freshClient()}>{ui}</QueryClientProvider>
    </ThemeProvider>,
  );
}

const PERSON_ID = 'P-01HXFOCAL000000000000000A';
const REQUEST_ID = '01HXSTAGED0000000000000000';

beforeEach(() => {
  (listStagedWrites as unknown as ReturnType<typeof vi.fn>).mockReset();
  (getStagedWrite as unknown as ReturnType<typeof vi.fn>).mockReset();
  (approveStagedWrite as unknown as ReturnType<typeof vi.fn>).mockReset();
  (rejectStagedWrite as unknown as ReturnType<typeof vi.fn>).mockReset();
});

describe('ReviewQueueTab', () => {
  it('renders empty state when total === 0', async () => {
    (listStagedWrites as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { rows: [], total: 0 },
      requestId: 'r',
    });
    renderWith(<ReviewQueueTab personId={PERSON_ID} isLoading={false} />);
    await waitFor(() => {
      expect(screen.getByText(/No AI-staged proposals for this person/)).toBeInTheDocument();
    });
  });

  it('renders a StagedWriteCard with diff table for update_conclusion', async () => {
    (listStagedWrites as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        rows: [
          {
            request_id: REQUEST_ID,
            batch_id: 'b',
            status: 'proposed',
            proposed_by_agent: 'claude-haiku@1/template-x',
            proposed_at: '2026-05-01T00:00:00.000Z',
            target_entity: PERSON_ID,
            operation: 'update_conclusion',
            file_path: 'people/P.md',
            surety: 'medium',
          },
        ],
        total: 1,
      },
      requestId: 'r',
    });
    (getStagedWrite as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        request_id: REQUEST_ID,
        batch_id: 'b',
        status: 'proposed',
        proposed_by: { kind: 'agent', model: 'claude-haiku', version: '1', prompt_template_id: 'template-x' },
        proposed_at: '2026-05-01T00:00:00.000Z',
        target_entity: PERSON_ID,
        operation: 'update_conclusion',
        payload: { entity_id: PERSON_ID, conclusion_id: 'CO-1', reasoning: 'Revised per parish entry.' },
        human_decision: null,
        human_reasoning: null,
        updated: '2026-05-01T00:00:00.000Z',
        updated_by: { kind: 'agent', model: 'claude-haiku', version: '1', prompt_template_id: 'template-x' },
        body: '',
        file_path: 'people/P.md',
      },
      requestId: 'r',
    });
    renderWith(<ReviewQueueTab personId={PERSON_ID} isLoading={false} />);
    await waitFor(() => {
      expect(screen.getByTestId(`staged-write-card-${REQUEST_ID}`)).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByTestId('staged-write-diff')).toBeInTheDocument();
    });
    expect(screen.getByText('reasoning')).toBeInTheDocument();
    // The reasoning appears in BOTH the diff table cell AND the italic
    // footer — assert at least one occurrence.
    expect(screen.getAllByText('Revised per parish entry.').length).toBeGreaterThanOrEqual(1);
  });

  it('calls rejectStagedWrite on Reject flow', async () => {
    (listStagedWrites as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        rows: [
          {
            request_id: REQUEST_ID,
            batch_id: 'b',
            status: 'proposed',
            proposed_by_agent: 'claude@1/t',
            proposed_at: '2026-05-01T00:00:00.000Z',
            target_entity: PERSON_ID,
            operation: 'update_conclusion',
            file_path: 'p.md',
            surety: 'medium',
          },
        ],
        total: 1,
      },
      requestId: 'r',
    });
    (getStagedWrite as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        request_id: REQUEST_ID,
        batch_id: 'b',
        status: 'proposed',
        proposed_by: { kind: 'agent', model: 'claude', version: '1', prompt_template_id: 't' },
        proposed_at: '2026-05-01T00:00:00.000Z',
        target_entity: PERSON_ID,
        operation: 'update_conclusion',
        payload: { entity_id: PERSON_ID, conclusion_id: 'CO-1', reasoning: 'r' },
        human_decision: null,
        human_reasoning: null,
        updated: '2026-05-01T00:00:00.000Z',
        updated_by: { kind: 'agent', model: 'claude', version: '1', prompt_template_id: 't' },
        body: '',
        file_path: 'p.md',
      },
      requestId: 'r',
    });
    (rejectStagedWrite as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { request_id: 'r-id', status: 'rejected' },
      requestId: 'r',
    });
    renderWith(<ReviewQueueTab personId={PERSON_ID} isLoading={false} />);
    await waitFor(() => screen.getByTestId(`staged-write-${REQUEST_ID}-reject`));
    fireEvent.click(screen.getByTestId(`staged-write-${REQUEST_ID}-reject`));
    fireEvent.change(screen.getByLabelText('reject reasoning'), { target: { value: 'wrong source' } });
    fireEvent.click(screen.getByTestId(`staged-write-${REQUEST_ID}-submit`));
    await waitFor(() => {
      expect(rejectStagedWrite).toHaveBeenCalled();
    });
    const args = (rejectStagedWrite as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(args.staged_request_id).toBe(REQUEST_ID);
    expect(args.human_reasoning).toBe('wrong source');
  });

  it('calls approveStagedWrite on Accept flow', async () => {
    (listStagedWrites as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        rows: [
          {
            request_id: REQUEST_ID,
            batch_id: 'b',
            status: 'proposed',
            proposed_by_agent: 'claude@1/t',
            proposed_at: '2026-05-01T00:00:00.000Z',
            target_entity: PERSON_ID,
            operation: 'update_conclusion',
            file_path: 'p.md',
            surety: 'medium',
          },
        ],
        total: 1,
      },
      requestId: 'r',
    });
    (getStagedWrite as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        request_id: REQUEST_ID,
        batch_id: 'b',
        status: 'proposed',
        proposed_by: { kind: 'agent', model: 'claude', version: '1', prompt_template_id: 't' },
        proposed_at: '2026-05-01T00:00:00.000Z',
        target_entity: PERSON_ID,
        operation: 'update_conclusion',
        payload: { entity_id: PERSON_ID, conclusion_id: 'CO-1', reasoning: 'r' },
        human_decision: null,
        human_reasoning: null,
        updated: '2026-05-01T00:00:00.000Z',
        updated_by: { kind: 'agent', model: 'claude', version: '1', prompt_template_id: 't' },
        body: '',
        file_path: 'p.md',
      },
      requestId: 'r',
    });
    (approveStagedWrite as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { request_id: 'a-id', status: 'approved' },
      requestId: 'r',
    });
    renderWith(<ReviewQueueTab personId={PERSON_ID} isLoading={false} />);
    await waitFor(() => screen.getByTestId(`staged-write-${REQUEST_ID}-accept`));
    fireEvent.click(screen.getByTestId(`staged-write-${REQUEST_ID}-accept`));
    fireEvent.click(screen.getByTestId(`staged-write-${REQUEST_ID}-submit`));
    await waitFor(() => {
      expect(approveStagedWrite).toHaveBeenCalled();
    });
    const args = (approveStagedWrite as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(args.staged_request_id).toBe(REQUEST_ID);
    expect(args.human_reasoning).toBe('Approved from person profile review queue');
  });

  it('renders the "Detailed diff not available" caption for unsupported operations', async () => {
    (listStagedWrites as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        rows: [
          {
            request_id: REQUEST_ID,
            batch_id: 'b',
            status: 'proposed',
            proposed_by_agent: 'a',
            proposed_at: '2026-05-01T00:00:00Z',
            target_entity: PERSON_ID,
            operation: 'mark_disambiguation_relation',
            file_path: 'p.md',
            surety: null,
          },
        ],
        total: 1,
      },
      requestId: 'r',
    });
    (getStagedWrite as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        request_id: REQUEST_ID,
        batch_id: 'b',
        status: 'proposed',
        proposed_by: { kind: 'agent', model: 'c', version: '1', prompt_template_id: 't' },
        proposed_at: '2026-05-01T00:00:00Z',
        target_entity: PERSON_ID,
        operation: 'mark_disambiguation_relation',
        payload: { entity_id_a: PERSON_ID, entity_id_b: 'P-Y', relation: 'different' },
        human_decision: null,
        human_reasoning: null,
        updated: '2026-05-01T00:00:00Z',
        updated_by: { kind: 'agent', model: 'c', version: '1', prompt_template_id: 't' },
        body: '',
        file_path: 'p.md',
      },
      requestId: 'r',
    });
    renderWith(<ReviewQueueTab personId={PERSON_ID} isLoading={false} />);
    await waitFor(() => {
      expect(screen.getByText(/Detailed diff not available/)).toBeInTheDocument();
    });
  });
});
