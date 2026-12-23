import { describe, expect, it } from 'vitest';
import { resolveGitPerformance } from './index.js';

/** Story 25.3 — git speed settings: off by default (measured), opt-in with ANCESTRY_GIT_FSMONITOR=1. */
describe('resolveGitPerformance (Story 25.3)', () => {
  it('is off by default', () => {
    expect(resolveGitPerformance(undefined, 'darwin')).toEqual({ fsmonitor: false, untrackedCache: false });
  });
  it('turns both on with ANCESTRY_GIT_FSMONITOR=1 where fsmonitor exists', () => {
    expect(resolveGitPerformance('1', 'darwin')).toEqual({ fsmonitor: true, untrackedCache: true });
    expect(resolveGitPerformance('1', 'win32')).toEqual({ fsmonitor: true, untrackedCache: true });
  });
  it('never enables the fsmonitor daemon on Linux', () => {
    expect(resolveGitPerformance('1', 'linux')).toEqual({ fsmonitor: false, untrackedCache: true });
  });
  it('ANCESTRY_GIT_FSMONITOR=0 turns everything off', () => {
    expect(resolveGitPerformance('0', 'darwin')).toEqual({ fsmonitor: false, untrackedCache: false });
  });
});
