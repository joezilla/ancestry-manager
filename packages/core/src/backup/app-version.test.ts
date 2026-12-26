import { afterEach, describe, expect, it } from 'vitest';
import { appVersion } from './export.js';

/** Story 28.4 — the Docker image's build version wins over the package version. */
describe('appVersion', () => {
  const saved = process.env.ANCESTRY_APP_VERSION;
  afterEach(() => {
    if (saved === undefined) delete process.env.ANCESTRY_APP_VERSION;
    else process.env.ANCESTRY_APP_VERSION = saved;
  });
  it('uses ANCESTRY_APP_VERSION when set, the package version otherwise', () => {
    delete process.env.ANCESTRY_APP_VERSION;
    expect(appVersion()).toMatch(/^\d+\.\d+\.\d+/);
    process.env.ANCESTRY_APP_VERSION = 'v1.5.0-3-gabc1234';
    expect(appVersion()).toBe('v1.5.0-3-gabc1234');
    process.env.ANCESTRY_APP_VERSION = '  ';
    expect(appVersion()).toMatch(/^\d+\.\d+\.\d+/);
  });
});
