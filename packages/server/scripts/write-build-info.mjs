// Writes dist/build-info.json (version, commit, build time) after the server
// build; the server reports it in /api/health and the About dialog.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeBuildInfo } from '../../../tools/build-info.mjs';

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
mkdirSync(dist, { recursive: true });
const info = computeBuildInfo();
writeFileSync(path.join(dist, 'build-info.json'), `${JSON.stringify(info, null, 2)}\n`);
console.log(`build-info: ${info.version} (${info.revision ?? 'no commit'}) built ${info.built_at}`);
