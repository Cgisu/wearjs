import js from '@eslint/js'
import tsParser from '@typescript-eslint/parser'
import tseslint from '@typescript-eslint/eslint-plugin'
import prettier from 'eslint-config-prettier'
import { createRequire } from 'node:module'

// The Vue lint tooling is a dependency of the inspector package only.
const requireFromDevtools = createRequire(
  new URL('./packages/devtools/package.json', import.meta.url),
)
const vuePlugin = requireFromDevtools('eslint-plugin-vue')
const vueParser = requireFromDevtools('vue-eslint-parser')

export default [
  {
    ignores: ['**/dist/', '**/node_modules/', 'coverage/', 'docs/', '**/*.d.ts'],
  },
  // The guide's test file and the API reference generator with its test live
  // in docs/; everything else there is Markdown.
  {
    ignores: [
      '!docs/',
      'docs/*',
      '!docs/guide.spec.ts',
      '!docs/api-reference.ts',
      '!docs/api-reference.spec.ts',
    ],
  },
  js.configs.recommended,
  {
    files: ['packages/cli/bin/**/*.js', 'packages/create-wear/bin/**/*.js'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: { require: 'readonly', process: 'readonly', console: 'readonly' },
    },
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    languageOptions: {
      parser: tsParser,
      sourceType: 'module',
    },
    plugins: {
      '@typescript-eslint': tseslint,
    },
    rules: {
      ...tseslint.configs.recommended.rules,
      // TypeScript already checks undefined symbols and unused vars.
      'no-undef': 'off',
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'no-console': 'warn',
    },
  },
  ...vuePlugin.configs['flat/recommended'].map(config => ({
    ...config,
    files: ['packages/devtools/**/*.vue'],
  })),
  {
    files: ['packages/devtools/**/*.vue'],
    languageOptions: {
      parser: vueParser,
      parserOptions: { parser: tsParser, sourceType: 'module' },
    },
    rules: {
      'no-undef': 'off',
      // Formatting is prettier's job.
      'vue/html-self-closing': 'off',
      'vue/max-attributes-per-line': 'off',
      'vue/singleline-html-element-content-newline': 'off',
      'vue/multiline-html-element-content-newline': 'off',
      'vue/html-indent': 'off',
      'vue/html-closing-bracket-newline': 'off',
    },
  },
  {
    files: ['packages/devtools/demo/**/*.js', 'packages/devtools/scripts/**/*.mjs'],
    languageOptions: {
      sourceType: 'script',
      globals: {
        window: 'readonly',
        document: 'readonly',
        console: 'readonly',
        URLSearchParams: 'readonly',
        Date: 'readonly',
        WearDevtools: 'readonly',
        process: 'readonly',
      },
    },
  },
  {
    files: ['packages/devtools/scripts/**/*.mjs'],
    languageOptions: { sourceType: 'module' },
  },
  {
    files: ['packages/chrome-extension/scripts/**/*.mjs'],
    languageOptions: {
      sourceType: 'module',
      globals: { console: 'readonly', process: 'readonly' },
    },
  },
  {
    files: ['packages/vscode-extension/scripts/**/*.mjs'],
    languageOptions: {
      sourceType: 'module',
      globals: { console: 'readonly', process: 'readonly' },
    },
  },
  {
    // Browser end-to-end checks: plain Node 22 scripts. Lint them with `npx eslint e2e`.
    files: ['e2e/**/*.mjs'],
    languageOptions: {
      sourceType: 'module',
      globals: {
        process: 'readonly',
        console: 'readonly',
        Buffer: 'readonly',
        URL: 'readonly',
        URLSearchParams: 'readonly',
        fetch: 'readonly',
        WebSocket: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
      },
    },
  },
  {
    // The probe app of the Wear OS emulator check: an app, bundled by `wear sync`.
    files: ['e2e/emulator/probe-app/**/*.js'],
    languageOptions: {
      sourceType: 'module',
      globals: {
        console: 'readonly',
        fetch: 'readonly',
        setTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        globalThis: 'readonly',
      },
    },
  },
  {
    files: ['examples/**/*.js'],
    languageOptions: {
      sourceType: 'module',
      globals: { console: 'readonly' },
    },
  },
  {
    // An app reports what it cannot do through the watch's console.
    files: ['examples/**/*.ts'],
    rules: {
      'no-console': 'off',
    },
  },
  {
    files: ['**/*.spec.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
  {
    files: ['packages/cli/**/*.ts'],
    rules: {
      // The CLI talks to the user through stdout.
      'no-console': 'off',
    },
  },
  prettier,
]
