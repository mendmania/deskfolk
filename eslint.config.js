import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Besides ordinary hygiene, this file enforces the architectural boundaries:
 * the core cannot reach for Electron or React, shared contracts stay free of
 * Node, the renderer cannot import trusted code, and the office renderer
 * cannot import business logic.
 */
export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/out/**', '**/dist/**', '**/release/**', 'test-results/**', 'playwright-report/**', '.dev/**', 'private/**', 'apps/desktop/office-preview/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' }],
      'no-console': ['error', { allow: ['error', 'info', 'warn'] }],
      eqeqeq: ['error', 'always'],
    },
  },
  {
    files: ['packages/core/src/**/*.ts'],
    languageOptions: { globals: globals.node },
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['electron', 'electron/*', 'react', 'react-dom', 'react-dom/*', 'pixi.js', 'fastify', 'zustand'], message: 'The core must not depend on a host, a UI library or a renderer.' }] }],
    },
  },
  {
    files: ['packages/core/src/contracts/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['node:*', 'fs', 'path', 'crypto', '../services/*', '../infra/*', '../runtime/*', '../documents/*'], message: 'Contracts are shared with the renderer: pure data and schemas only.' }] }],
    },
  },
  {
    files: ['apps/desktop/src/main/**/*.ts', 'apps/desktop/src/preload/**/*.ts', 'apps/desktop/src/claude-addon/**/*.mjs', 'apps/desktop/*.ts', 'tools/**/*.{mjs,mts}', 'e2e/**/*.ts', 'packages/core/test/**/*.ts', '*.ts', '*.js'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['tools/**/*.{mjs,mts}', 'e2e/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    // Measurement and end-to-end scripts also run code inside the app's page.
    files: ['tools/measure/**/*.mjs', 'e2e/**/*.ts'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    files: ['**/*.cjs'],
    languageOptions: { sourceType: 'commonjs', globals: globals.node },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    files: ['apps/desktop/src/renderer/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'no-restricted-imports': [
        'error',
        {
          paths: [{ name: '@deskfolk/core', message: 'The interface may only import from @deskfolk/core/contracts.' }],
          patterns: [{ group: ['electron', 'node:*', '**/main/*', '**/preload/*'], message: 'The interface runs sandboxed: no Electron, Node or trusted-process code.' }],
        },
      ],
    },
  },
  {
    files: ['apps/desktop/src/renderer/office/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [{ name: '@deskfolk/core', message: 'Use @deskfolk/core/contracts.' }],
          patterns: [{ group: ['../lib/*', '../screens/*', '../shell/*', '../../lib/*', 'electron', 'node:*'], message: 'The office renderer is a pure view: no application state, API calls or business logic.' }],
        },
      ],
    },
  },
  {
    files: ['packages/core/test/**/*.ts'],
    rules: { '@typescript-eslint/no-non-null-assertion': 'off' },
  },
);
