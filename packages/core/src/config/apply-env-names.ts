// Imported first by the package entry (index.ts): ES modules evaluate their
// imports in order before any module body runs, so this copy happens before
// any other module of the package reads the environment.
import { applyPreOtletEnvNames } from './env-names.js';

if (typeof process !== 'undefined' && process.env) applyPreOtletEnvNames();
