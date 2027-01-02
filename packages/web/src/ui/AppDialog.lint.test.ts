import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

/** Review 35.13 — the AppDialog lint rule can't be slipped past by a deep path, Modal or a namespace import. */
describe('ESLint keeps dialogs on AppDialog', () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
  const eslint = new ESLint({ cwd: root });
  const refused = async (source: string) => {
    const [result] = await eslint.lintText(`${source}\nexport const x = 1;\n`, { filePath: path.join(root, 'packages/web/src/features/example/Example.tsx') });
    return result!.messages.some((m) => m.ruleId === 'no-restricted-syntax');
  };

  it('refuses Dialog and Modal by name, by path (deep too) and namespace imports', async () => {
    expect(await refused("import { Dialog } from '@mui/material';")).toBe(true);
    expect(await refused("import { Modal } from '@mui/material';")).toBe(true);
    expect(await refused("import Dialog from '@mui/material/Dialog';")).toBe(true);
    expect(await refused("import Dialog from '@mui/material/Dialog/Dialog';")).toBe(true);
    expect(await refused("import * as M from '@mui/material';")).toBe(true);
  }, 30_000);

  it('allows type-only imports and the dialog parts', async () => {
    expect(await refused("import type { DialogProps } from '@mui/material/Dialog';")).toBe(false);
    expect(await refused("import { type DialogProps, DialogTitle } from '@mui/material';")).toBe(false);
  }, 30_000);
});
