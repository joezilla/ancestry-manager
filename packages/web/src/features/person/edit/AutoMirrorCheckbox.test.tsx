import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ThemeProvider } from '@mui/material/styles';
import { rootlineTheme } from '../../../theme/rootlineTheme';
import { AutoMirrorCheckbox } from './AutoMirrorCheckbox';

function renderWith(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ThemeProvider theme={rootlineTheme}>{ui}</ThemeProvider>
    </QueryClientProvider>,
  );
}

function entityResponse(id: string, displayName: string) {
  return new Response(
    JSON.stringify({
      frontmatter: {
        id,
        type: 'person',
        schema_version: 1,
        display_name: displayName,
        visibility: 'private',
        created: '2026-05-17T00:00:00Z',
        updated: '2026-05-17T00:00:00Z',
        conclusions: [],
      },
      body: '',
    }),
    {
      status: 200,
      headers: {
        'content-type': 'application/json',
        'x-request-id': '01HXENTITY00000000000000000',
      },
    },
  );
}

describe('AutoMirrorCheckbox (Story 12.6 AC7)', () => {
  it('renders the bold "Auto-create reverse link" header', () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response('{}', { status: 200 }),
    ) as unknown as typeof fetch;
    renderWith(
      <AutoMirrorCheckbox
        checked
        onChange={() => {}}
        otherPersonId={null}
        kind="parent"
      />,
    );
    expect(screen.getByText('Auto-create reverse link')).toBeInTheDocument();
  });

  it('falls back to generic copy when otherPersonId is null', () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response('{}', { status: 200 }),
    ) as unknown as typeof fetch;
    renderWith(
      <AutoMirrorCheckbox
        checked
        onChange={() => {}}
        otherPersonId={null}
        kind="parent"
      />,
    );
    expect(
      screen.getByText(/Also create the reverse link/),
    ).toBeInTheDocument();
  });

  it('resolves the other person name + reverse kind in the dynamic copy', async () => {
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/get_entity')) {
        return Promise.resolve(entityResponse('P-01HX5K3J9P0E2VKQ8M2NWNZA0X', 'Otto Reppot'));
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    }) as unknown as typeof fetch;
    renderWith(
      <AutoMirrorCheckbox
        checked
        onChange={() => {}}
        otherPersonId="P-01HX5K3J9P0E2VKQ8M2NWNZA0X"
        kind="parent"
      />,
    );
    // RECIPROCAL_KIND['parent'] === 'child'
    expect(screen.getByText('child')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('Otto Reppot')).toBeInTheDocument();
    });
  });

  it('fires onChange when checkbox is toggled', () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response('{}', { status: 200 }),
    ) as unknown as typeof fetch;
    const handleChange = vi.fn();
    renderWith(
      <AutoMirrorCheckbox
        checked
        onChange={handleChange}
        otherPersonId={null}
        kind="parent"
      />,
    );
    // FormControlLabel wraps the Checkbox — click the input.
    const input = screen
      .getByTestId('auto-mirror-input')
      .querySelector('input[type="checkbox"]') as HTMLInputElement;
    fireEvent.click(input);
    expect(handleChange).toHaveBeenCalledWith(false);
  });
});
