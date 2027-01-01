/**
 * Story 29.3 — a small line diff (Myers, O((N+M)·D)) producing unified hunks
 * for record bodies. No dependency: bodies are short Markdown texts.
 *
 * Lines are split on `\n` only, so a `\r` stays part of its line (CRLF files
 * are compared as stored, never normalised).
 */

export const LINE_DIFF_MAX_LINES = 5000;
/**
 * Review of 29.3: the Myers trace keeps one array of 2(N+M)+2 ints per edit
 * step, so memory grows with D·(N+M). Past this many stored ints (~16 MB)
 * the bodies are reported as too different to compare line by line.
 */
export const LINE_DIFF_MAX_TRACE = 4_000_000;

type Op = { kind: ' ' | '-' | '+'; line: string; a: number; b: number };

function splitLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  // A trailing newline ends the last line; it does not start an empty one.
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** The edit script from `a` to `b` (Myers' greedy algorithm with a trace); null past the work cap. */
function editScript(a: string[], b: string[]): Op[] | null {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const offset = max;
  let v: Int32Array = new Int32Array(2 * max + 2);
  const trace: Int32Array[] = [];
  let found = false;
  const maxD = Math.floor(LINE_DIFF_MAX_TRACE / (2 * max + 2));
  for (let d = 0; d <= max && !found; d++) {
    if (d > maxD) return null;
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!)) x = v[offset + k + 1]!;
      else x = v[offset + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
  }
  // Walk the trace back from the end.
  const ops: Op[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; d--) {
    v = trace[d]!;
    const k = x - y;
    let prevK: number;
    if (k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!)) prevK = k + 1;
    else prevK = k - 1;
    const prevX = d === 0 ? 0 : v[offset + prevK]!;
    const prevY = d === 0 ? 0 : prevX - prevK;
    while (x > prevX && y > prevY) {
      x--;
      y--;
      ops.push({ kind: ' ', line: a[x]!, a: x, b: y });
    }
    if (d > 0) {
      if (x === prevX) {
        y--;
        ops.push({ kind: '+', line: b[y]!, a: x, b: y });
      } else {
        x--;
        ops.push({ kind: '-', line: a[x]!, a: x, b: y });
      }
    }
  }
  return ops.reverse();
}

export type LineDiff = { hunks: string[] } | { too_large: true } | null;

/**
 * Unified hunks (`@@ -a,b +c,d @@` and ` `/`-`/`+` lines) from `before` to
 * `after`, with `context` lines around each change. Null when equal;
 * `{ too_large: true }` past {@link LINE_DIFF_MAX_LINES} lines on either side.
 */
export function unifiedLineDiff(before: string, after: string, context = 3): LineDiff {
  if (before === after) return null;
  const a = splitLines(before);
  const b = splitLines(after);
  if (a.length > LINE_DIFF_MAX_LINES || b.length > LINE_DIFF_MAX_LINES) return { too_large: true };
  const ops = editScript(a, b);
  if (!ops) return { too_large: true };
  const hunks: string[] = [];
  let i = 0;
  while (i < ops.length) {
    while (i < ops.length && ops[i]!.kind === ' ') i++;
    if (i >= ops.length) break;
    const start = Math.max(0, i - context);
    let end = i;
    // Extend while the next change is within 2*context unchanged lines.
    for (;;) {
      while (end < ops.length && ops[end]!.kind !== ' ') end++;
      let gap = end;
      while (gap < ops.length && ops[gap]!.kind === ' ') gap++;
      if (gap < ops.length && gap - end <= 2 * context) end = gap;
      else break;
    }
    const stop = Math.min(ops.length, end + context);
    const slice = ops.slice(start, stop);
    const first = slice[0]!;
    const aCount = slice.filter((o) => o.kind !== '+').length;
    const bCount = slice.filter((o) => o.kind !== '-').length;
    const aStart = aCount === 0 ? first.a : first.a + 1;
    const bStart = bCount === 0 ? first.b : first.b + 1;
    hunks.push([`@@ -${aStart},${aCount} +${bStart},${bCount} @@`, ...slice.map((o) => o.kind + o.line)].join('\n'));
    i = stop;
  }
  // The final newline changed (alone or with other lines): one note, as git marks it.
  if (before.endsWith('\n') !== after.endsWith('\n') && before !== '' && after !== '') {
    hunks.push(`\\ No newline at end of file (${before.endsWith('\n') ? 'after' : 'before'})`);
  }
  return { hunks };
}
