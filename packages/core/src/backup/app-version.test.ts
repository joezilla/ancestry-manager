import { afterEach, describe, expect, it } from 'vitest';
import { appVersion } from './export.js';

/** Story 28.4 — the Docker image's build version wins over the package version. */
describe('appVersion', () => {
  const saved = process.env.OTLET_APP_VERSION;
  afterEach(() => {
    if (saved === undefined) delete process.env.OTLET_APP_VERSION;
    else process.env.OTLET_APP_VERSION = saved;
  });
  it('uses OTLET_APP_VERSION when set, the package version otherwise', () => {
    delete process.env.OTLET_APP_VERSION;
    expect(appVersion()).toMatch(/^\d+\.\d+\.\d+/);
    process.env.OTLET_APP_VERSION = 'v1.5.0-3-gabc1234';
    expect(appVersion()).toBe('v1.5.0-3-gabc1234');
    process.env.OTLET_APP_VERSION = '  ';
    expect(appVersion()).toMatch(/^\d+\.\d+\.\d+/);
  });
});
