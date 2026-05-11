import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReasoningEditor } from './ReasoningEditor';
import { newRequestId } from '../../api/types';
import type { Conclusion } from './types';

function jsonResponse(body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function renderWithProviders(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

const FIXTURE_PERSON_ID = 'P-01HXPERSON00000000000000A';
const FIXTURE_CONCLUSION: Conclusion = {
  id: 'CO-01HXCONCLUSION00000000AAB',
  fact: 'born',
  value: '1857-03-15',
  surety: 'medium',
  reasoning: 'initial guess',
};

describe('ReasoningEditor (Story 2.6)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders a textfield prepopulated with the current reasoning', () => {
    renderWithProviders(
      <ReasoningEditor
        conclusion={FIXTURE_CONCLUSION}
        personId={FIXTURE_PERSON_ID}
        onClose={() => {}}
      />,
    );
    const input = screen.getByLabelText('reasoning note') as HTMLTextAreaElement;
    expect(input.value).toBe('initial guess');
  });

  it('renders an empty textfield when conclusion has no reasoning', () => {
    renderWithProviders(
      <ReasoningEditor
        conclusion={{ ...FIXTURE_CONCLUSION, reasoning: undefined }}
        personId={FIXTURE_PERSON_ID}
        onClose={() => {}}
      />,
    );
    const input = screen.getByLabelText('reasoning note') as HTMLTextAreaElement;
    expect(input.value).toBe('');
  });

  it('Save button is disabled when value is empty (whitespace only)', () => {
    renderWithProviders(
      <ReasoningEditor
        conclusion={{ ...FIXTURE_CONCLUSION, reasoning: '   ' }}
        personId={FIXTURE_PERSON_ID}
        onClose={() => {}}
      />,
    );
    const saveButton = screen.getByRole('button', { name: 'save reasoning' });
    expect(saveButton).toBeDisabled();
  });

  it('clicking Save calls the mutation with the trimmed value and invokes onClose on success', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: '01HXSTAGED0000000000000000', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    const onClose = vi.fn();
    renderWithProviders(
      <ReasoningEditor
        conclusion={FIXTURE_CONCLUSION}
        personId={FIXTURE_PERSON_ID}
        onClose={onClose}
      />,
    );
    const input = screen.getByLabelText('reasoning note');
    fireEvent.change(input, { target: { value: '  gravestone confirms  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'save reasoning' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(init.body as string)).toEqual({
      entity_id: FIXTURE_PERSON_ID,
      conclusion_id: FIXTURE_CONCLUSION.id,
      reasoning: 'gravestone confirms', // trimmed
    });
  });

  it('clicking Cancel calls onClose without firing fetch', () => {
    const onClose = vi.fn();
    renderWithProviders(
      <ReasoningEditor
        conclusion={FIXTURE_CONCLUSION}
        personId={FIXTURE_PERSON_ID}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'cancel reasoning edit' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('Esc key cancels the edit', () => {
    const onClose = vi.fn();
    renderWithProviders(
      <ReasoningEditor
        conclusion={FIXTURE_CONCLUSION}
        personId={FIXTURE_PERSON_ID}
        onClose={onClose}
      />,
    );
    fireEvent.keyDown(screen.getByLabelText('reasoning note'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('Story 2.6 patch P6: Cmd/Ctrl+Enter during IME composition does NOT save (isComposing guard)', () => {
    const onClose = vi.fn();
    renderWithProviders(
      <ReasoningEditor
        conclusion={FIXTURE_CONCLUSION}
        personId={FIXTURE_PERSON_ID}
        onClose={onClose}
      />,
    );
    const input = screen.getByLabelText('reasoning note');
    fireEvent.keyDown(input, {
      key: 'Enter',
      ctrlKey: true,
      isComposing: true,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('Cmd/Ctrl+Enter saves the edit', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(
        { request_id: '01HXSTAGED0000000000000000', status: 'staged' },
        { 'x-request-id': newRequestId() },
      ),
    );
    const onClose = vi.fn();
    renderWithProviders(
      <ReasoningEditor
        conclusion={FIXTURE_CONCLUSION}
        personId={FIXTURE_PERSON_ID}
        onClose={onClose}
      />,
    );
    fireEvent.keyDown(screen.getByLabelText('reasoning note'), { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it('surfaces ProblemDetailsDisplay on server validation error', async () => {
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: 'https://ancestry-manager.dev/errors/validation',
          title: 'Validation failed',
          status: 400,
          detail: 'reasoning too long',
          instance: 'request:01HXFAILED000000000000000',
        }),
        {
          status: 400,
          headers: {
            'content-type': 'application/problem+json',
            'x-request-id': newRequestId(),
          },
        },
      ),
    );
    const onClose = vi.fn();
    renderWithProviders(
      <ReasoningEditor
        conclusion={FIXTURE_CONCLUSION}
        personId={FIXTURE_PERSON_ID}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'save reasoning' }));
    expect(await screen.findByText('Validation failed')).toBeInTheDocument();
    // onClose NOT called on error.
    expect(onClose).not.toHaveBeenCalled();
  });
});
