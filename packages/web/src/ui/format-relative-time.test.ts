import { describe, expect, it } from 'vitest';
import { formatRelativeTime } from './format-relative-time';

const NOW = new Date('2026-05-11T12:00:00.000Z');

function isoMinusSeconds(seconds: number): string {
  return new Date(NOW.getTime() - seconds * 1000).toISOString();
}

describe('formatRelativeTime', () => {
  it('< 60 seconds → "just now"', () => {
    expect(formatRelativeTime(isoMinusSeconds(0), NOW)).toBe('just now');
    expect(formatRelativeTime(isoMinusSeconds(59), NOW)).toBe('just now');
  });

  it('60 seconds → 1 minute ago', () => {
    expect(formatRelativeTime(isoMinusSeconds(60), NOW)).toMatch(/1 minute/);
  });

  it('5 minutes → "5 minutes ago"', () => {
    expect(formatRelativeTime(isoMinusSeconds(5 * 60), NOW)).toMatch(/5 minutes/);
  });

  it('59 minutes → "59 minutes ago" (not "an hour")', () => {
    expect(formatRelativeTime(isoMinusSeconds(59 * 60), NOW)).toMatch(/59 minutes/);
  });

  it('60 minutes → hour bucket', () => {
    expect(formatRelativeTime(isoMinusSeconds(60 * 60), NOW)).toMatch(/hour/);
  });

  it('23h59m → still hours; 24h → day bucket', () => {
    expect(formatRelativeTime(isoMinusSeconds(23 * 3600 + 59 * 60), NOW)).toMatch(/hour/);
    expect(formatRelativeTime(isoMinusSeconds(24 * 3600), NOW)).toMatch(/yesterday|day/);
  });

  it('1 day ago (24h) → "yesterday" or "1 day ago" (Intl auto picks "yesterday")', () => {
    const result = formatRelativeTime(isoMinusSeconds(24 * 3600), NOW);
    expect(result).toMatch(/yesterday|1 day/);
  });

  it('6 days → days bucket', () => {
    expect(formatRelativeTime(isoMinusSeconds(6 * 24 * 3600), NOW)).toMatch(/days/);
  });

  it('7 days → weeks bucket', () => {
    expect(formatRelativeTime(isoMinusSeconds(7 * 24 * 3600), NOW)).toMatch(/week/);
  });

  it('30 days → months bucket', () => {
    expect(formatRelativeTime(isoMinusSeconds(30 * 24 * 3600), NOW)).toMatch(/month/);
  });

  it('365 days → years bucket', () => {
    expect(formatRelativeTime(isoMinusSeconds(365 * 24 * 3600), NOW)).toMatch(/year/);
  });

  it('future timestamp → "just now" (AC6 — avoids "in N minutes")', () => {
    const future = new Date(NOW.getTime() + 5 * 60 * 1000).toISOString();
    expect(formatRelativeTime(future, NOW)).toBe('just now');
  });

  it('invalid ISO input → empty string (defensive)', () => {
    expect(formatRelativeTime('not-a-date', NOW)).toBe('');
    expect(formatRelativeTime('', NOW)).toBe('');
  });
});
