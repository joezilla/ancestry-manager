import { describe, expect, it } from 'vitest';
import { etagMatches, isClientAbort, isMediaType, parseRange, servedType } from './serving-policy.js';

/** Story 26.5 — the serving policy's pure parts. */

describe('parseRange', () => {
  const size = 1000;
  it('a-b, a-, -n', () => {
    expect(parseRange('bytes=0-99', size)).toEqual({ kind: 'range', start: 0, end: 99 });
    expect(parseRange('bytes=900-', size)).toEqual({ kind: 'range', start: 900, end: 999 });
    expect(parseRange('bytes=-100', size)).toEqual({ kind: 'range', start: 900, end: 999 });
  });
  it('clamps the end and a suffix longer than the file', () => {
    expect(parseRange('bytes=990-5000', size)).toEqual({ kind: 'range', start: 990, end: 999 });
    expect(parseRange('bytes=-5000', size)).toEqual({ kind: 'range', start: 0, end: 999 });
  });
  it('unsatisfiable: start past the end, a zero suffix, an empty file', () => {
    expect(parseRange('bytes=1000-', size)).toEqual({ kind: 'unsatisfiable' });
    expect(parseRange('bytes=-0', size)).toEqual({ kind: 'unsatisfiable' });
    expect(parseRange('bytes=0-0', 0)).toEqual({ kind: 'unsatisfiable' });
    expect(parseRange('bytes=-1', 0)).toEqual({ kind: 'unsatisfiable' });
  });
  it('malformed, reversed or multi-range: the whole file', () => {
    for (const h of [undefined, '', 'bytes=', 'bytes=-', 'items=0-1', 'bytes=5-1', 'bytes=0-1,5-9', 'bytes=a-b', 'bytes= 0-1']) {
      expect(parseRange(h, size)).toEqual({ kind: 'none' });
    }
  });
});

describe('etagMatches', () => {
  it('exact, a list, weak, and *', () => {
    expect(etagMatches('"abc"', '"abc"')).toBe(true);
    expect(etagMatches('"x", "abc"', '"abc"')).toBe(true);
    expect(etagMatches('W/"abc"', '"abc"')).toBe(true);
    expect(etagMatches('*', '"abc"')).toBe(true);
    expect(etagMatches('"abd"', '"abc"')).toBe(false);
    expect(etagMatches(undefined, '"abc"')).toBe(false);
  });
});

describe('servedType', () => {
  it('allowed record MIME inline; text gets a charset', () => {
    expect(servedType({ mime: 'image/png', kind: 'img' })).toEqual({ contentType: 'image/png', disposition: 'inline' });
    expect(servedType({ mime: 'text/plain', kind: 'text' })).toEqual({ contentType: 'text/plain; charset=utf-8', disposition: 'inline' });
  });
  it('a MIME outside the kind allowlist: the extension type (git), or octet-stream as an attachment (blob)', () => {
    expect(servedType({ mime: 'text/html', kind: 'img' }, 'image/jpeg')).toEqual({ contentType: 'image/jpeg', disposition: 'inline' });
    expect(servedType({ mime: 'text/html', kind: 'img' })).toEqual({ contentType: 'application/octet-stream', disposition: 'attachment' });
  });
  it('HTML, SVG or XML is never inline, even as a fallback', () => {
    expect(servedType({}, 'text/html')).toEqual({ contentType: 'application/octet-stream', disposition: 'attachment' });
    expect(servedType({}, 'image/svg+xml')).toEqual({ contentType: 'application/octet-stream', disposition: 'attachment' });
  });
});

describe('Story 26.5 review — policy', () => {
  it('inline only for the allow-list; record parameters never pass through', () => {
    for (const t of ['application/rss+xml', 'application/atom+xml', 'text/xsl', 'application/ecmascript', 'multipart/related', 'application/x-msdownload']) {
      expect(servedType({}, t)).toEqual({ contentType: 'application/octet-stream', disposition: 'attachment' });
    }
    expect(servedType({ mime: 'image/png; x=1\r\nSet-Cookie: a', kind: 'img' })).toEqual({ contentType: 'image/png', disposition: 'inline' });
    expect(servedType({}, 'video/mp4')).toEqual({ contentType: 'video/mp4', disposition: 'inline' });
  });
  it('media types get the long link lifetime', () => {
    expect(isMediaType('video/mp4')).toBe(true);
    expect(isMediaType('audio/mpeg')).toBe(true);
    expect(isMediaType('application/pdf')).toBe(true);
    expect(isMediaType('image/png')).toBe(false);
  });
  it('a client leaving is not a fault', () => {
    expect(isClientAbort(Object.assign(new Error('x'), { code: 'ERR_STREAM_PREMATURE_CLOSE' }))).toBe(true);
    expect(isClientAbort(Object.assign(new Error('x'), { code: 'ENOENT' }))).toBe(false);
  });
});
