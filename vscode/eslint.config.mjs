import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

const vscodeModule = ['vs', 'code'].join('');

export default defineConfig(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/out/**',
      '**/coverage/**',
      '**/.vscode-test/**',
      'artifacts/**',
      'packages/extension/media/webview/**',
      'packages/test-fixtures/fixtures/**',
      // The vendored TikZ engine is kept as upstream wrote it, and its declarations are generated.
      'packages/tikz-engine/vendor/**',
      'packages/tikz-engine/types/**',
      'docs/**',
      // Runs inside VS Code next to the extension; typed against the test suite's helpers, not part of the build.
      'scripts/capture-current/driver.ts',
    ],
  },
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    extends: [...tseslint.configs.recommendedTypeChecked, ...tseslint.configs.stylistic],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-definitions': ['error', 'interface'],
      eqeqeq: ['error', 'always'],
      // Interface implementations and test doubles return promises without awaiting, and no-op
      // methods are intentional (NULL_LOGGER, NO_PROGRESS).
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/no-empty-function': 'off',
    },
  },
  {
    files: ['**/*.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        URL: 'readonly',
      },
    },
  },
  {
    // The vitest and extension unit tests are not type-checked against the editor API.
    files: ['**/*.test.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
  {
    // packages/core runs under plain Node. Everything that touches the editor goes through the
    // interfaces in packages/core/src/contracts/. The guard test in packages/core/test/guards repeats
    // this check without ESLint.
    files: ['packages/core/**/*.{ts,mjs}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: vscodeModule,
              message:
                'packages/core must not import the editor API. Use an interface from contracts/.',
            },
            {
              name: '@acadus/extension',
              message: 'packages/core must not depend on the extension.',
            },
          ],
          patterns: [
            {
              group: [`${vscodeModule}/*`, `@types/${vscodeModule}`],
              message: 'packages/core must not import the editor API.',
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: `CallExpression[callee.name='require'][arguments.0.value='${vscodeModule}']`,
          message: 'packages/core must not require the editor API.',
        },
        {
          selector: `ImportExpression[source.value='${vscodeModule}']`,
          message: 'packages/core must not import the editor API.',
        },
      ],
    },
  },
  {
    // No synchronous file system or process calls in the extension: providers and event handlers
    // run on the editor's threads.
    files: ['packages/extension/src/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'CallExpression[callee.property.name=/Sync$/]',
          message:
            'No synchronous file system or process calls in the extension. Use the async API.',
        },
        {
          selector: 'CallExpression[callee.name=/Sync$/]',
          message:
            'No synchronous file system or process calls in the extension. Use the async API.',
        },
      ],
    },
  },
);
