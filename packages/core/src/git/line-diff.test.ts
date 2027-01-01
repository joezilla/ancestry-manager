import { describe, expect, it } from 'vitest';
import { LINE_DIFF_MAX_LINES, unifiedLineDiff } from './line-diff.js';

const lines = (n: number, tag = 'l') => Array.from({ length: n }, (_, i) => `${tag}${i + 1}`).join('\n') + '\n';

describe('unifiedLineDiff (Story 29.3)', () => {
  it('is null for equal text', () => {
    expect(unifiedLineDiff('a\nb\n', 'a\nb\n')).toBeNull();
  });

  it('empty to text is one added hunk', () => {
    expect(unifiedLineDiff('', 'one\ntwo\n')).toEqual({ hunks: ['@@ -0,0 +1,2 @@\n+one\n+two'] });
  });

  it('text to empty is one removed hunk', () => {
    expect(unifiedLineDiff('one\ntwo\n', '')).toEqual({ hunks: ['@@ -1,2 +0,0 @@\n-one\n-two'] });
  });

  it('a change in the middle keeps 3 lines of context', () => {
    const before = lines(10);
    const after = before.replace('l5\n', 'Brandt, Karl\n');
    expect(unifiedLineDiff(before, after)).toEqual({
      hunks: ['@@ -2,7 +2,7 @@\n l2\n l3\n l4\n-l5\n+Brandt, Karl\n l6\n l7\n l8'],
    });
  });

  it('an insert and a delete', () => {
    const d = unifiedLineDiff('a\nb\nc\n', 'a\nx\nc\nd\n');
    expect(d).toEqual({ hunks: ['@@ -1,3 +1,4 @@\n a\n-b\n+x\n c\n+d'] });
  });

  it('far-apart changes make separate hunks; near ones merge', () => {
    const before = lines(30);
    const far = before.replace('l2\n', 'X\n').replace('l28\n', 'Y\n');
    expect((unifiedLineDiff(before, far) as { hunks: string[] }).hunks).toHaveLength(2);
    const near = before.replace('l10\n', 'X\n').replace('l15\n', 'Y\n');
    expect((unifiedLineDiff(before, near) as { hunks: string[] }).hunks).toHaveLength(1);
  });

  it('keeps CRLF as part of the line', () => {
    const d = unifiedLineDiff('a\r\nb\r\n', 'a\nb\r\n') as { hunks: string[] };
    expect(d.hunks[0]).toContain('-a\r');
    expect(d.hunks[0]).toContain('+a');
  });

  it('caps large bodies', () => {
    expect(unifiedLineDiff(lines(LINE_DIFF_MAX_LINES + 1), 'x\n')).toEqual({ too_large: true });
  });

  it('reports a final newline change, alone or with other changes', () => {
    expect(unifiedLineDiff('a\nb', 'a\nb\n')).toEqual({ hunks: ['\\ No newline at end of file (before)'] });
    const d = unifiedLineDiff('a\nb', 'x\nb\n') as { hunks: string[] };
    expect(d.hunks).toHaveLength(2);
    expect(d.hunks[1]).toBe('\\ No newline at end of file (before)');
    expect(unifiedLineDiff('a\n', 'a')).toEqual({ hunks: ['\\ No newline at end of file (after)'] });
  });

  it('caps the work for long bodies that share nothing (memory stays bounded)', () => {
    const before = lines(3000, 'a');
    const after = lines(3000, 'b');
    const t0 = performance.now();
    expect(unifiedLineDiff(before, after)).toEqual({ too_large: true });
    expect(performance.now() - t0).toBeLessThan(2000);
    // Long bodies with a small change still diff.
    expect(unifiedLineDiff(lines(4000), lines(4000).replace('l2000\n', 'X\n'))).toMatchObject({ hunks: [expect.stringContaining('+X')] });
  });
});
