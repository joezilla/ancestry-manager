import { describe, expect, it } from 'vitest';
import { pageRequestsFor } from './scenarios.js';

/** Story 25.4 — the follower refreshes what the web client would for an open person page. */
describe('pageRequestsFor (Story 25.4)', () => {
  const OPEN = 'P-01KS00000000000000000000AA';
  it('an event on another person refreshes only the broad prefixes', () => {
    expect([...pageRequestsFor({ entities: [{ type: 'person', id: 'P-OTHER' }] }, OPEN)].sort()).toEqual(['backlinks', 'quality', 'search']);
  });
  it('an event on the open person also refreshes its detail and gallery', () => {
    expect([...pageRequestsFor({ entities: [{ type: 'person', id: OPEN }] }, OPEN)].sort()).toEqual(['backlinks', 'entity', 'gallery', 'quality', 'search']);
  });
  it('a source or attachment refreshes every gallery', () => {
    expect(pageRequestsFor({ entities: [{ type: 'attachment', id: 'AT-1' }] }, OPEN).has('gallery')).toBe(true);
  });
  it('a staged-only event (no entities) refreshes none of the page requests', () => {
    expect(pageRequestsFor({ entities: [] }, OPEN).size).toBe(0);
  });
});
