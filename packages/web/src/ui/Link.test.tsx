import { describe, expect, it } from 'vitest';
import { toWithBranch } from './Link';
import { hrefWithBranch, withBranchParam } from '../branch/branch-store';

/** Story 29.4 — links keep the viewed branch. */
describe('toWithBranch', () => {
  it('leaves everything alone on main', () => {
    expect(toWithBranch('/people', 'main')).toBe('/people');
  });
  it('adds the branch to absolute and relative paths, keeping query and hash', () => {
    expect(toWithBranch('/people?q=a#top', 'dev')).toBe('/people?q=a&branch=dev#top');
    expect(toWithBranch('edit', 'ai/x')).toBe('edit?branch=ai%2Fx');
    expect(toWithBranch({ pathname: '/p', search: '?tab=2' }, 'dev')).toEqual({ pathname: '/p', search: '?tab=2&branch=dev' });
  });
  it('keeps an explicit branch, hashes and external links', () => {
    expect(toWithBranch('/people?branch=other', 'dev')).toBe('/people?branch=other');
    expect(toWithBranch('#x', 'dev')).toBe('#x');
    expect(toWithBranch('https://example.invalid/a', 'dev')).toBe('https://example.invalid/a');
  });
  it('hrefWithBranch only touches in-app paths', () => {
    expect(hrefWithBranch('/api/x', 'dev')).toBe('/api/x?branch=dev');
    expect(hrefWithBranch('//cdn/x', 'dev')).toBe('//cdn/x');
    expect(withBranchParam('/a?b=1', 'main')).toBe('/a?b=1');
  });
});
