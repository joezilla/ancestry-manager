import { describe, expect, it } from 'vitest';
import { BRANCH_HEADER, PRE_OTLET_BRANCH_HEADER, branchHeader, requestedBranch } from './acting-branch.js';

describe('the branch header', () => {
  it('is X-Otlet-Branch, percent-encoded', () => {
    expect(BRANCH_HEADER).toBe('x-otlet-branch');
    expect(requestedBranch({ [BRANCH_HEADER]: encodeURIComponent('feature/x-1') }, {})).toBe('feature/x-1');
  });

  it('is still read under its name from before the rename (X-Rootline-Branch)', () => {
    expect(requestedBranch({ [PRE_OTLET_BRANCH_HEADER]: 'dev' }, {})).toBe('dev');
  });

  it('prefers the current name when a client sends both', () => {
    expect(branchHeader({ [BRANCH_HEADER]: 'dev', [PRE_OTLET_BRANCH_HEADER]: 'other' })).toBe('dev');
    expect(branchHeader({ [BRANCH_HEADER]: '', [PRE_OTLET_BRANCH_HEADER]: 'other' })).toBe('other');
  });

  it('falls back to ?branch=, then main', () => {
    expect(requestedBranch({}, { branch: 'dev' })).toBe('dev');
    expect(requestedBranch({}, {})).toBeNull();
    expect(branchHeader(undefined)).toBeUndefined();
  });
});
