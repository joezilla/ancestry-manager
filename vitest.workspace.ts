import { defineWorkspace } from 'vitest/config';

export default defineWorkspace([
  './packages/schema',
  './packages/core',
  './packages/server',
  './packages/web',
  './scripts',
]);
