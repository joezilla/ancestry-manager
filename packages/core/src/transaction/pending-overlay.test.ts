import { describe, expect, it } from 'vitest';
import {
  pendingEntity,
  recordPendingDelete,
  recordPendingWrite,
  runWithPendingOverlay,
} from './pending-overlay.js';
import type { EntityFile } from '../types/frontmatter.js';

const file = (id: string, body: string) => ({ frontmatter: { id }, body }) as unknown as EntityFile;

describe('Story 20.3 — pending write overlay', () => {
  it('sees writes queued in the same transaction, as copies', async () => {
    await runWithPendingOverlay('/repo', async () => {
      const f = file('P-1', 'one');
      recordPendingWrite('person', f);
      f.body = 'mutated after write';
      expect(pendingEntity('/repo', 'person', 'P-1')?.body).toBe('one');
      recordPendingWrite('person', file('P-1', 'two'));
      expect(pendingEntity('/repo', 'person', 'P-1')?.body).toBe('two');
    });
  });

  it('reports deletes as null and untouched entities as undefined', async () => {
    await runWithPendingOverlay('/repo', async () => {
      recordPendingDelete('person', 'P-2');
      expect(pendingEntity('/repo', 'person', 'P-2')).toBeNull();
      expect(pendingEntity('/repo', 'person', 'P-3')).toBeUndefined();
    });
  });

  it('is invisible outside the transaction and to other repos', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const tx = runWithPendingOverlay('/repo', async () => {
      recordPendingWrite('person', file('P-1', 'pending'));
      expect(pendingEntity('/other', 'person', 'P-1')).toBeUndefined();
      await gate;
    });
    // A concurrent reader (another request) does not see the pending write.
    expect(pendingEntity('/repo', 'person', 'P-1')).toBeUndefined();
    release();
    await tx;
    expect(pendingEntity('/repo', 'person', 'P-1')).toBeUndefined();
  });
});
