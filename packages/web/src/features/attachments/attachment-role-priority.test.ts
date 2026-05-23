import { describe, expect, it } from 'vitest';
import { ROLE_PRIORITY, sortByRolePriority } from './attachment-role-priority';

/** Story 14.2 AC #7 — sort attachments[] by role priority, stably. */

describe('ROLE_PRIORITY', () => {
  it('orders all 8 known roles low → high', () => {
    expect(ROLE_PRIORITY.primary_scan).toBeLessThan(ROLE_PRIORITY.supporting_scan);
    expect(ROLE_PRIORITY.supporting_scan).toBeLessThan(ROLE_PRIORITY.transcript);
    expect(ROLE_PRIORITY.transcript).toBeLessThan(ROLE_PRIORITY.audio_clip);
    expect(ROLE_PRIORITY.audio_clip).toBeLessThan(ROLE_PRIORITY.video_clip);
    expect(ROLE_PRIORITY.video_clip).toBeLessThan(ROLE_PRIORITY.gedcom_export);
    expect(ROLE_PRIORITY.gedcom_export).toBeLessThan(ROLE_PRIORITY.portrait);
    expect(ROLE_PRIORITY.portrait).toBeLessThan(ROLE_PRIORITY.other);
  });
});

describe('sortByRolePriority', () => {
  it('returns a new array (does not mutate input)', () => {
    const input = [{ role: 'other' as const }, { role: 'primary_scan' as const }];
    const out = sortByRolePriority(input);
    expect(out).not.toBe(input);
    // Input untouched.
    expect(input[0]?.role).toBe('other');
    expect(input[1]?.role).toBe('primary_scan');
  });

  it('sorts canonical roles into priority order', () => {
    const input = [
      { role: 'portrait' as const, marker: 'p' },
      { role: 'primary_scan' as const, marker: 'ps' },
      { role: 'transcript' as const, marker: 't' },
      { role: 'audio_clip' as const, marker: 'a' },
      { role: 'gedcom_export' as const, marker: 'g' },
      { role: 'supporting_scan' as const, marker: 'ss' },
      { role: 'other' as const, marker: 'o' },
      { role: 'video_clip' as const, marker: 'v' },
    ];
    const out = sortByRolePriority(input);
    expect(out.map((x) => x.marker)).toEqual(['ps', 'ss', 't', 'a', 'v', 'g', 'p', 'o']);
  });

  it('is stable: same-priority entries keep their input order', () => {
    const input = [
      { role: 'primary_scan' as const, marker: 'A' },
      { role: 'primary_scan' as const, marker: 'B' },
      { role: 'primary_scan' as const, marker: 'C' },
    ];
    const out = sortByRolePriority(input);
    expect(out.map((x) => x.marker)).toEqual(['A', 'B', 'C']);
  });

  it('sorts entries with undefined role to the end (stably)', () => {
    const input = [
      { role: undefined, marker: 'u1' },
      { role: 'primary_scan' as const, marker: 'ps' },
      { role: undefined, marker: 'u2' },
    ];
    const out = sortByRolePriority(input);
    expect(out.map((x) => x.marker)).toEqual(['ps', 'u1', 'u2']);
  });

  it('sorts entries with unknown role string to the end (alongside undefined)', () => {
    const input = [
      { role: 'mystery-role', marker: 'm1' },
      { role: 'primary_scan' as const, marker: 'ps' },
      { role: undefined, marker: 'u1' },
    ];
    const out = sortByRolePriority(input);
    expect(out.map((x) => x.marker)).toEqual(['ps', 'm1', 'u1']);
  });

  it('handles the empty array', () => {
    expect(sortByRolePriority([])).toEqual([]);
  });
});
