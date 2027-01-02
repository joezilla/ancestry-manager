import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// docs/ui/ui-rules.md §3.4: a record's name is its label; the ID sits behind IdCopy.
const UI_RULE_ENTITY_LINK = {
  selector: "JSXOpeningElement[name.name='EntityLink']:not(:has(JSXAttribute[name.name='displayName']))",
  message: 'EntityLink needs displayName: names first, never a bare ID (docs/ui/ui-rules.md §3.4).',
};
// docs/ui/ui-rules.md §2.6: URL state only through useUrlState (push vs replace in one place).
const UI_RULE_SEARCH_PARAMS = {
  selector: "ImportDeclaration[source.value='react-router'] > ImportSpecifier[imported.name='useSearchParams']",
  message: 'Read and write URL state through useUrlState (packages/web/src/ui/useUrlState.ts), not useSearchParams (docs/ui/ui-rules.md §2.6).',
};
// docs/ui/ui-rules.md §4.4: dialogs go full screen below sm, through the one frame (Story 35.13).
// Review 35.13: deep paths (`@mui/material/Dialog/Dialog`), `Modal` and namespace imports are refused too; type-only imports are fine.
const UI_RULE_DIALOG_MESSAGE = 'Use AppDialog from src/ui/AppDialog: it goes full screen on phones (docs/ui/ui-rules.md §4.4).';
const UI_RULE_DIALOG = [
  {
    selector:
      "ImportDeclaration[source.value='@mui/material'][importKind!='type'] > ImportSpecifier[importKind!='type'][imported.name=/^(Dialog|Modal)$/]",
    message: UI_RULE_DIALOG_MESSAGE,
  },
  {
    selector: "ImportDeclaration[source.value=/^@mui\\/material\\/(Dialog|Modal)(\\/|$)/][importKind!='type']",
    message: UI_RULE_DIALOG_MESSAGE,
  },
  {
    selector: "ImportDeclaration[source.value='@mui/material'] > ImportNamespaceSpecifier",
    message: 'Import MUI components by name (a namespace import hides Dialog from the AppDialog rule, docs/ui/ui-rules.md §4.4).',
  },
];
// docs/ui/ui-rules.md §5 / voice-and-iconography.md: Material Symbols through <Icon> only.
const UI_RULE_ICONS = {
  patterns: [
    {
      group: ['@mui/icons-material', '@mui/icons-material/*'],
      message: 'Use <Icon name="…" /> (Material Symbols Rounded), not @mui/icons-material (docs/ui/ui-rules.md §5, docs/ui/voice-and-iconography.md).',
    },
  ],
};

// Story 29.4: links and navigation keep the viewed branch (?branch=): use the wrappers in src/ui/.
const UI_RULE_ROUTER_LINKS = {
  name: 'react-router',
  importNames: ['Link', 'NavLink', 'Navigate', 'useNavigate'],
  message: 'Import Link, NavLink and Navigate from src/ui/Link and useNavigate from src/ui/useAppNavigate: they keep the viewed branch (Story 29.4).',
};

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/coverage/**',
      '_bmad/**',
      '_bmad-output/**',
      '.claude/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
    },
    rules: {
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      // `typeof import('x')` stays allowed: vi.importActual<typeof import('x')>() and lazy types need it.
      '@typescript-eslint/consistent-type-imports': ['error', { disallowTypeAnnotations: false }],
    },
  },
  {
    // Input validation deliberately rejects control characters (\x00–\x1f) with a regex.
    files: ['packages/server/src/operations/**', 'packages/server/src/routes/**'],
    rules: { 'no-control-regex': 'off' },
  },
  {
    // Test doubles for async iterables are often generators that throw before yielding.
    files: ['**/*.test.ts', '**/*.test.tsx'],
    rules: { 'require-yield': 'off' },
  },
  // Otlet 2.0, Story 32.1: the machine-checkable UI rules (docs/ui/ui-rules.md).
  // Errors since Story 32.6, once all existing code passed.
  {
    files: ['packages/web/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': ['error', UI_RULE_ENTITY_LINK, UI_RULE_SEARCH_PARAMS, ...UI_RULE_DIALOG],
      'no-restricted-imports': ['error', { ...UI_RULE_ICONS, paths: [UI_RULE_ROUTER_LINKS] }],
    },
  },
  {
    // The wrappers themselves, and tests (fixtures render router links directly).
    files: ['packages/web/src/ui/Link.tsx', 'packages/web/src/ui/useAppNavigate.ts', 'packages/web/src/**/*.test.{ts,tsx}'],
    rules: { 'no-restricted-imports': ['error', UI_RULE_ICONS] },
  },
  {
    // The one place that reads and writes URL state.
    files: ['packages/web/src/ui/useUrlState.ts'],
    rules: { 'no-restricted-syntax': ['error', UI_RULE_ENTITY_LINK, ...UI_RULE_DIALOG] },
  },
  {
    // The one dialog frame.
    files: ['packages/web/src/ui/AppDialog.tsx'],
    rules: { 'no-restricted-syntax': ['error', UI_RULE_ENTITY_LINK, UI_RULE_SEARCH_PARAMS] },
  },
  {
    // Fixtures render bare links and set URLs on purpose.
    files: ['packages/web/src/**/*.test.{ts,tsx}'],
    rules: { 'no-restricted-syntax': 'off' },
  },
  {
    // Plain Node scripts run inside the container (Story 28.4), and the README screenshot script.
    files: ['docker/**/*.mjs', 'tools/**/*.mjs', 'packages/server/scripts/**/*.mjs', 'packages/web/e2e/**/*.mjs', 'packages/web/scripts/**/*.mjs'],
    languageOptions: {
      globals: { process: 'readonly', console: 'readonly', fetch: 'readonly', AbortSignal: 'readonly', URL: 'readonly', FormData: 'readonly', Blob: 'readonly' },
    },
  },
);
