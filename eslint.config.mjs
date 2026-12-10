import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/',
      '**/node_modules/',
      '**/.svelte-kit/',
      'apps/backend/drizzle/',
      'apps/frontend/src/paraglide/',
      'data/',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  ...svelte.configs['flat/recommended'],
  {
    files: ['**/*.svelte', '**/*.svelte.ts', '**/*.svelte.js'],
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser,
      },
    },
  },
  {
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
        ...globals.worker,
      },
    },
  },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    // Entry points and CLI tools are the only places allowed to write to the console.
    files: [
      'apps/backend/src/index.ts',
      'apps/backend/src/db/*-cli.ts',
      'apps/backend/src/proto/**',
      'scripts/**',
      '**/*.config.*',
    ],
    rules: {
      'no-console': 'off',
    },
  },
  {
    files: ['apps/frontend/src/**/*.svelte'],
    rules: {
      // Telegram Mini Apps are mobile-first and single-column; flex/grid layouts are layout
      // primitives here, not "JSX accessibility" concerns.
      'svelte/no-navigation-without-resolve': 'off',
    },
  },
);
