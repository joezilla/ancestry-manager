import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { SourceEvidenceList } from './SourceEvidenceList';
import type { Evidence } from '../person/types';

const ev = (id: string, statement: string): Evidence => ({
  id,
  statement,
  surety: 'high',
  created: '2026-01-01T00:00:00Z',
  created_by: { kind: 'human' },
} as Evidence);

const A = 'EV-01HY5K3J9P0E2VKQ8M2NWNZA0A';
const B = 'EV-01HY5K3J9P0E2VKQ8M2NWNZA0B';

function renderAt(hash: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/sources/S-X${hash}`]}>
        <SourceEvidenceList evidence={[ev(A, 'Margaret born 1894'), ev(B, 'Patrick baptised 1896')]} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('SourceEvidenceList', () => {
  it('lists each evidence item with an id anchor', () => {
    renderAt('');
    expect(screen.getByRole('heading', { name: 'Evidence' })).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    // The statement is shown as written: no extra quotation marks.
    expect(document.getElementById(A)?.textContent).not.toMatch(/“/);
    expect(document.getElementById(A)).toHaveTextContent('Margaret born 1894');
    expect(document.getElementById(B)).toHaveTextContent('Patrick baptised 1896');
    expect(screen.getByTestId(`source-evidence-${A}`).dataset.highlighted).toBeUndefined();
  });

  it('a #EV-… link scrolls to and highlights that item', () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    renderAt(`#${B}`);
    expect(screen.getByTestId(`source-evidence-${B}`).dataset.highlighted).toBe('true');
    expect(screen.getByTestId(`source-evidence-${A}`).dataset.highlighted).toBeUndefined();
    expect(scroll).toHaveBeenCalled();
  });

  it('renders nothing without evidence', () => {
    const qc = new QueryClient();
    const { container } = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <SourceEvidenceList evidence={[]} />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
