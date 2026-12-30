import js from '@eslint/js';
import tseslint from 'typescript-eslint';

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
  {
    // Plain Node scripts run inside the container (Story 28.4).
    files: ['docker/**/*.mjs', 'tools/**/*.mjs', 'packages/server/scripts/**/*.mjs'],
    languageOptions: {
      globals: { process: 'readonly', console: 'readonly', fetch: 'readonly', AbortSignal: 'readonly', URL: 'readonly' },
    },
  },
);
