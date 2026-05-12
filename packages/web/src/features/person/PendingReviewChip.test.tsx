import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PendingReviewChip } from './PendingReviewChip';
import { newRequestId } from '../../api/types';

function jsonResponse(body: unknown, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function renderWithProviders(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

describe('PendingReviewChip (Story 2.6)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders a "Pending review" chip', () => {
    renderWithProviders(
      <PendingReviewChip
        requestId="01HXSTAGED0000000000000000"
        scope={{ entityType: 'person', entityId: 'P-01HXPERSN00000000000000AAB' }}
        proposedReasoning="gravestone confirms"
      />,
    );
    expect(screen.getByText('Pending review')).toBeInTheDocument();
  });

  it('expanding the chip reveals the proposed reasoning + Approve/Reject buttons', () => {
    renderWithProviders(
      <PendingReviewChip
        requestId="01HXSTAGED0000000000000000"
        scope={{ entityType: 'person', entityId: 'P-01HXPERSN00000000000000AAB' }}
        proposedReasoning="gravestone confirms"
      />,
    );
    fireEvent.click(screen.getByText('Pending review'));
    expect(screen.getByText('gravestone confirms')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'approve staged write' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'reject staged write' })).toBeInTheDocument();
  });

  it('clicking Approve calls /api/approve_staged_write with the staged_request_id', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ status: 'approved' }, { 'x-request-id': newRequestId() }),
    );
    renderWithProviders(
      <PendingReviewChip
        requestId="01HXSTAGED0000000000000000"
        scope={{ entityType: 'person', entityId: 'P-01HXPERSN00000000000000AAB' }}
        proposedReasoning="x"
      />,
    );
    fireEvent.click(screen.getByText('Pending review'));
    fireEvent.click(screen.getByRole('button', { name: 'approve staged write' }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toBe('/api/approve_staged_write');
    const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
    const body = JSON.parse(init.body as string);
    expect(body.staged_request_id).toBe('01HXSTAGED0000000000000000');
    expect(body.human_reasoning).toBeTruthy();
  });

  it('clicking Reject calls /api/reject_staged_write', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ status: 'rejected' }, { 'x-request-id': newRequestId() }),
    );
    renderWithProviders(
      <PendingReviewChip
        requestId="01HXSTAGED0000000000000000"
        scope={{ entityType: 'person', entityId: 'P-01HXPERSN00000000000000AAB' }}
        proposedReasoning="x"
      />,
    );
    fireEvent.click(screen.getByText('Pending review'));
    fireEvent.click(screen.getByRole('button', { name: 'reject staged write' }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    const url = fetchSpy.mock.calls[0]?.[0] as string;
    expect(url).toBe('/api/reject_staged_write');
  });

  it('Story 2.6 patch P4: onResolved fires after successful Approve', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ status: 'approved' }, { 'x-request-id': newRequestId() }),
    );
    const onResolved = vi.fn();
    renderWithProviders(
      <PendingReviewChip
        requestId="01HXSTAGED0000000000000000"
        scope={{ entityType: 'person', entityId: 'P-01HXPERSN00000000000000AAB' }}
        proposedReasoning="x"
        onResolved={onResolved}
      />,
    );
    fireEvent.click(screen.getByText('Pending review'));
    fireEvent.click(screen.getByRole('button', { name: 'approve staged write' }));
    await waitFor(() => expect(onResolved).toHaveBeenCalledOnce());
  });

  it('Story 2.6 patch P4: onResolved fires after successful Reject', async () => {
    fetchSpy.mockResolvedValueOnce(
      jsonResponse({ status: 'rejected' }, { 'x-request-id': newRequestId() }),
    );
    const onResolved = vi.fn();
    renderWithProviders(
      <PendingReviewChip
        requestId="01HXSTAGED0000000000000000"
        scope={{ entityType: 'person', entityId: 'P-01HXPERSN00000000000000AAB' }}
        proposedReasoning="x"
        onResolved={onResolved}
      />,
    );
    fireEvent.click(screen.getByText('Pending review'));
    fireEvent.click(screen.getByRole('button', { name: 'reject staged write' }));
    await waitFor(() => expect(onResolved).toHaveBeenCalledOnce());
  });

  it('Story 2.6 patch P12: chip click stops propagation (parent ListItemButton not triggered)', () => {
    const parentClick = vi.fn();
    renderWithProviders(
      <div onClick={parentClick}>
        <PendingReviewChip
          requestId="01HXSTAGED0000000000000000"
          scope={{ entityType: 'person', entityId: 'P-01HXPERSN00000000000000AAB' }}
          proposedReasoning="x"
        />
      </div>,
    );
    fireEvent.click(screen.getByText('Pending review'));
    expect(parentClick).not.toHaveBeenCalled();
  });

  it('chip has aria-expanded matching its open state', () => {
    renderWithProviders(
      <PendingReviewChip
        requestId="01HXSTAGED0000000000000000"
        scope={{ entityType: 'person', entityId: 'P-01HXPERSN00000000000000AAB' }}
        proposedReasoning="x"
      />,
    );
    const chip = screen.getByText('Pending review').closest('[role=button]')!;
    expect(chip.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(chip);
    expect(chip.getAttribute('aria-expanded')).toBe('true');
  });

  // Story 3.2 review D2 — approval_request_id idempotency
  it('D2: includes a stable approval_request_id ULID on Approve; retry reuses the same id', async () => {
    fetchSpy
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ type: 'https://ancestry-manager.dev/errors/internal', title: 'transient', status: 502, detail: 'gateway', instance: 'request:01HX' }),
          {
            status: 502,
            headers: { 'content-type': 'application/problem+json', 'x-request-id': newRequestId() },
          },
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse({ status: 'approved' }, { 'x-request-id': newRequestId() }),
      );
    renderWithProviders(
      <PendingReviewChip
        requestId="01HXSTAGED0000000000000000"
        scope={{ entityType: 'person', entityId: 'P-01HXPERSN00000000000000AAB' }}
        proposedReasoning="x"
      />,
    );
    fireEvent.click(screen.getByText('Pending review'));
    fireEvent.click(screen.getByRole('button', { name: 'approve staged write' }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));

    // First call sent an approval_request_id ULID.
    const firstBody = JSON.parse((fetchSpy.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(firstBody.approval_request_id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);

    // Retry: click Approve again.
    fireEvent.click(screen.getByRole('button', { name: 'approve staged write' }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    const secondBody = JSON.parse((fetchSpy.mock.calls[1]?.[1] as RequestInit).body as string);
    // Same ULID reused for retry — server's processed_requests dedupes.
    expect(secondBody.approval_request_id).toBe(firstBody.approval_request_id);
  });

  it('D2: includes a stable rejection_request_id ULID on Reject; retry reuses the same id', async () => {
    fetchSpy
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ type: 'https://ancestry-manager.dev/errors/internal', title: 'transient', status: 502, detail: 'gateway', instance: 'request:01HX' }),
          {
            status: 502,
            headers: { 'content-type': 'application/problem+json', 'x-request-id': newRequestId() },
          },
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse({ status: 'rejected' }, { 'x-request-id': newRequestId() }),
      );
    renderWithProviders(
      <PendingReviewChip
        requestId="01HXSTAGED0000000000000000"
        scope={{ entityType: 'person', entityId: 'P-01HXPERSN00000000000000AAB' }}
        proposedReasoning="x"
      />,
    );
    fireEvent.click(screen.getByText('Pending review'));
    fireEvent.click(screen.getByRole('button', { name: 'reject staged write' }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    const firstBody = JSON.parse((fetchSpy.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(firstBody.rejection_request_id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);

    fireEvent.click(screen.getByRole('button', { name: 'reject staged write' }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    const secondBody = JSON.parse((fetchSpy.mock.calls[1]?.[1] as RequestInit).body as string);
    expect(secondBody.rejection_request_id).toBe(firstBody.rejection_request_id);
  });
});
