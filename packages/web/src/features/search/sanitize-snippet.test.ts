import { describe, expect, it } from 'vitest';
import { sanitizeSnippet } from './sanitize-snippet';

describe('sanitizeSnippet', () => {
  it('escapes plain text with no markup', () => {
    expect(sanitizeSnippet('hello world')).toBe('hello world');
  });

  it('preserves FTS5-generated <mark>…</mark> pair', () => {
    expect(sanitizeSnippet('Otto <mark>Reppot</mark> was born')).toBe(
      'Otto <mark>Reppot</mark> was born',
    );
  });

  it('escapes <script> tags inside the snippet body', () => {
    const dirty = '<script>alert(1)</script> matched <mark>foo</mark>';
    const clean = sanitizeSnippet(dirty);
    expect(clean).not.toMatch(/<script>/);
    expect(clean).toContain('&lt;script&gt;');
    expect(clean).toContain('<mark>foo</mark>');
  });

  it('escapes ampersands, quotes, and apostrophes', () => {
    expect(sanitizeSnippet('A & B "C" D\'E')).toBe('A &amp; B &quot;C&quot; D&#39;E');
  });

  it('does not double-decode literal `&lt;mark&gt;` from the source', () => {
    // The FTS5 snippet always produces literal `<mark>` `</mark>`, never the
    // already-escaped form. If a user typed the literal text `&lt;mark&gt;`
    // into a note, it should stay escaped.
    const out = sanitizeSnippet('source had &lt;mark&gt; in it');
    expect(out).toBe('source had &amp;lt;mark&amp;gt; in it');
  });

  it('handles snippet with both mark and escapable chars', () => {
    const out = sanitizeSnippet('Köln & <mark>Reppot</mark> "1900"');
    expect(out).toBe('Köln &amp; <mark>Reppot</mark> &quot;1900&quot;');
  });
});
