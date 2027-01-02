import { describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('./client', async (orig) => ({
  ...(await orig<object>()),
  apiGet: vi.fn(() => Promise.resolve({ data: { snapshots: [] }, request_id: 'x' })),
}));

import { comparableIdOfLocation, comparableIdOfPath, snapshotDate, snapshotsKey, useSnapshotsResult } from './snapshots';

/** Story 29.2 review — the snapshot helpers the banner and the History screen use. Invented ids only. */
describe('comparableIdOfPath', () => {
  const P = 'P-01AAAAAAAAAAAAAAAAAAAAAA01';
  const AL = 'AL-01AAAAAAAAAAAAAAAAAAAAAA01';
  const PH = 'PH-01AAAAAAAAAAAAAAAAAAAAAA02';
  it('answers the last record id of the path', () => {
    expect(comparableIdOfPath(`/people/${P}`)).toBe(P);
    expect(comparableIdOfPath(`/albums/${AL}/photos/${PH}`)).toBe(PH);
    expect(comparableIdOfPath(`/albums/${AL}`)).toBe(AL);
  });
  it('only the record types of AC23 (person, source, place, artifact, album, photo, collection)', () => {
    for (const p of ['S', 'PL', 'AR', 'A', 'CL']) expect(comparableIdOfPath(`/x/${p}-01AAAAAAAAAAAAAAAAAAAAAA01`)).toBe(`${p}-01AAAAAAAAAAAAAAAAAAAAAA01`);
    expect(comparableIdOfPath('/x/AT-01AAAAAAAAAAAAAAAAAAAAAA01')).toBeNull();
    expect(comparableIdOfPath('/x/TD-01AAAAAAAAAAAAAAAAAAAAAA01')).toBeNull();
    expect(comparableIdOfPath('/people')).toBeNull();
  });
  it('skips a malformed segment instead of throwing', () => {
    expect(() => comparableIdOfPath('/people/%E0%A4%A')).not.toThrow();
    expect(comparableIdOfPath('/people/%E0%A4%A')).toBeNull();
    expect(comparableIdOfPath(`/people/${P}/%E0%A4%A`)).toBe(P);
  });
});

describe('comparableIdOfLocation', () => {
  const CL = 'CL-01AAAAAAAAAAAAAAAAAAAAAA01';
  const S = 'S-01AAAAAAAAAAAAAAAAAAAAAA02';
  it('the Sources reader source wins over the collection in the path', () => {
    expect(comparableIdOfLocation(`/collections/${CL}`, `?read=${S}`)).toBe(S);
    expect(comparableIdOfLocation('/collections', `?view=sources&read=${S}`)).toBe(S);
  });
  it('falls back to the path without a usable read=', () => {
    expect(comparableIdOfLocation(`/collections/${CL}`, '')).toBe(CL);
    expect(comparableIdOfLocation(`/collections/${CL}`, '?read=kaputt')).toBe(CL);
    expect(comparableIdOfLocation('/collections', '')).toBeNull();
  });
});

describe('snapshotDate', () => {
  it('is empty for a missing or broken date', () => {
    expect(snapshotDate('')).toBe('');
    expect(snapshotDate('kein Datum')).toBe('');
    expect(snapshotDate('2026-12-02T10:00:00Z')).toMatch(/2026/);
  });
});

describe('useSnapshotsResult', () => {
  it('refetches on focus and keeps the list only briefly fresh (snapshots taken elsewhere show up)', async () => {
    const qc = new QueryClient();
    function Probe() {
      useSnapshotsResult();
      return null;
    }
    render(
      <QueryClientProvider client={qc}>
        <Probe />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(qc.getQueryData(snapshotsKey)).toBeDefined());
    const options = qc.getQueryCache().find({ queryKey: snapshotsKey })!.observers[0]!.options;
    expect(options.refetchOnWindowFocus).toBe(true);
    expect(options.staleTime).toBeLessThanOrEqual(10_000);
  });
});
