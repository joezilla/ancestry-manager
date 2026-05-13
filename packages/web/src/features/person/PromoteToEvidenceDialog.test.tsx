import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PromoteToEvidenceDialog } from './PromoteToEvidenceDialog';

/**
 * Story 6.4 — PromoteToEvidenceDialog tests.
 *
 * The dialog wraps a TanStack mutation that POSTs `/api/create_evidence`.
 * We stub `globalThis.fetch` to assert call shape and to drive the
 * happy/error paths.
 */

function jsonResponse(body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json',
      'x-request-id': '01HXPROMOTEOK00000000000000',
      ...headers,
    },
  });
}

function renderDialog(props: Partial<React.ComponentProps<typeof PromoteToEvidenceDialog>> = {}) {
  const onClose = props.onClose ?? vi.fn();
  const onStaged = props.onStaged ?? vi.fn();
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const utils = render(
    <MemoryRouter>
      <QueryClientProvider client={qc}>
        <PromoteToEvidenceDialog
          open
          sourceId={props.sourceId ?? 'S-01HXPROMOTESRC0000000000A'}
          sourceDisplayName={props.sourceDisplayName ?? 'Family Bible'}
          sourceTags={props.sourceTags ?? ['place:cologne', 'event:1900-census']}
          matchedTags={props.matchedTags ?? ['place:cologne']}
          personId={props.personId ?? 'P-01HXPROMOTEPER0000000000A'}
          personDisplayName={props.personDisplayName ?? 'Otto'}
          onClose={onClose}
          onStaged={onStaged}
        />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return { ...utils, onClose, onStaged };
}

describe('PromoteToEvidenceDialog (Story 6.4)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the source + person links and matched-tags chips', () => {
    renderDialog();
    expect(screen.getByText('Promote to Evidence claim')).toBeInTheDocument();
    // Source row + Person row.
    expect(screen.getByText('Source:')).toBeInTheDocument();
    expect(screen.getByText('Person:')).toBeInTheDocument();
    expect(screen.getByText('Matched on:')).toBeInTheDocument();
    // Matched tag chip.
    expect(screen.getByText('place:cologne')).toBeInTheDocument();
  });

  it('Stage Evidence button is disabled when statement is empty', () => {
    renderDialog();
    const button = screen.getByRole('button', { name: /Stage Evidence/i });
    expect(button).toBeDisabled();
  });

  it('typing into the statement enables Stage Evidence and POSTs the right shape', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({
        request_id: '01HXPROMOTESTAGED0000000000',
        status: 'staged',
      }),
    );
    const { onStaged } = renderDialog();
    const textarea = screen.getByLabelText(/Evidence statement/i);
    fireEvent.change(textarea, {
      target: { value: 'This photograph depicts Otto Reppot ca. 1900 in Cologne.' },
    });
    const button = screen.getByRole('button', { name: /Stage Evidence/i });
    expect(button).not.toBeDisabled();
    fireEvent.click(button);

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toContain('/api/create_evidence');
    const body = JSON.parse(String((init as RequestInit).body));
    expect(body).toMatchObject({
      target_source_id: 'S-01HXPROMOTESRC0000000000A',
      subject_refs: ['P-01HXPROMOTEPER0000000000A'],
      statement: 'This photograph depicts Otto Reppot ca. 1900 in Cologne.',
      surety: 'medium',
    });
    await waitFor(() =>
      expect(onStaged).toHaveBeenCalledWith(
        '01HXPROMOTESTAGED0000000000',
        'S-01HXPROMOTESRC0000000000A',
      ),
    );
  });

  it('Cancel calls onClose without firing fetch', () => {
    const { onClose } = renderDialog();
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));
    expect(onClose).toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('4xx Problem-Details renders inline error and keeps the dialog open', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: 'https://ancestry-manager.dev/errors/validation',
          title: 'Invalid Evidence',
          status: 400,
          detail: 'statement is too short',
          instance: 'request:01HXFAIL0000000000000000AB',
        }),
        {
          status: 400,
          headers: {
            'content-type': 'application/problem+json',
            'x-request-id': '01HXFAIL0000000000000000AB',
          },
        },
      ),
    );
    const { onStaged, onClose } = renderDialog();
    const textarea = screen.getByLabelText(/Evidence statement/i);
    fireEvent.change(textarea, { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: /Stage Evidence/i }));

    // Wait for the error to render. ProblemDetailsDisplay surfaces the
    // problem's `title`.
    await waitFor(() => expect(screen.getByText(/Invalid Evidence/i)).toBeInTheDocument());
    // Dialog stays open, onStaged + onClose not called.
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(onStaged).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    // Draft preserved — the user can edit and retry.
    expect((textarea as HTMLTextAreaElement).value).toBe('x');
  });

  it('changing the surety dropdown forwards the new value to create_evidence', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ request_id: '01HXPROMOTESTAGED0000000001', status: 'staged' }),
    );
    renderDialog();
    fireEvent.change(screen.getByLabelText(/Evidence statement/i), {
      target: { value: 'A reasonable claim.' },
    });
    // Open the Select; MUI Select renders an interactive combobox.
    fireEvent.mouseDown(screen.getByLabelText(/Surety/i, { selector: '[role="combobox"]' }));
    // Click the "high" option.
    fireEvent.click(await screen.findByRole('option', { name: 'high' }));
    fireEvent.click(screen.getByRole('button', { name: /Stage Evidence/i }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    const body = JSON.parse(String((fetchSpy.mock.calls[0][1] as RequestInit).body));
    expect(body.surety).toBe('high');
  });
});
