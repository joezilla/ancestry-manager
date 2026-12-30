import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appVersion } from '@ancestry-manager/core';

/**
 * What build this server is: version (git describe), commit and build time,
 * written to dist/build-info.json by `pnpm build` (tools/build-info.mjs).
 * ANCESTRY_APP_VERSION (the Docker image's version) wins for the version.
 * Without a build file (tests, a server started without building), the
 * package version stands in and the commit and build time are unknown.
 */
export interface BuildInfo {
  version: string;
  revision: string | null;
  built_at: string | null;
  started_at: string;
}

const STARTED_AT = new Date().toISOString();
let cached: Omit<BuildInfo, 'started_at'> | null = null;

function readBuildFile(): Partial<Record<'version' | 'revision' | 'built_at', string>> {
  try {
    // src/build-info.ts (tsx) and dist/build-info.js both find ../dist/build-info.json.
    const here = path.dirname(fileURLToPath(import.meta.url));
    return JSON.parse(readFileSync(path.resolve(here, '..', 'dist', 'build-info.json'), 'utf8')) as Record<string, string>;
  } catch {
    return {};
  }
}

export function buildInfo(): BuildInfo {
  if (!cached) {
    const f = readBuildFile();
    const fromImage = process.env.ANCESTRY_APP_VERSION?.trim();
    cached = {
      version: fromImage && fromImage !== 'local' ? fromImage : (f.version ?? appVersion()),
      revision: f.revision ?? null,
      built_at: f.built_at ?? null,
    };
  }
  return { ...cached, started_at: STARTED_AT };
}
