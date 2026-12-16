import js from '@eslint/js'
import tsParser from '@typescript-eslint/parser'
import tseslint from '@typescript-eslint/eslint-plugin'
import prettier from 'eslint-config-prettier'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

// The Vue lint tooling is a dependency of the inspector package only.
const requireFromDevtools = createRequire(
  new URL('./packages/devtools/package.json', import.meta.url),
)
const vuePlugin = requireFromDevtools('eslint-plugin-vue')
const vueParser = requireFromDevtools('vue-eslint-parser')

/**
 * ENGINE_FACTS of packages/cli/src/engine-facts.ts: what the watch engines
 * lack. The array is a plain literal, read from the file's text so that lint
 * needs no build of the CLI.
 */
const engineFacts = () => {
  const file = new URL('./packages/cli/src/engine-facts.ts', import.meta.url)
  const source = ts.createSourceFile(
    'engine-facts.ts',
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
  )
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (declaration.name.getText(source) === 'ENGINE_FACTS' && declaration.initializer) {
        return runInNewContext(ts.transpile(`(${declaration.initializer.getText(source)})`))
      }
    }
  }
  throw new Error('ENGINE_FACTS not found in packages/cli/src/engine-facts.ts')
}

/** Rules that keep the code bundled into every watch app off what the engines lack. */
const engineRules = () => {
  const facts = engineFacts()
  const of = kind => facts.filter(fact => fact.kind === kind)
  const label = { quickjs: 'QuickJS (watchOS)', rhino: 'Rhino (Wear OS)' }
  const lacking = fact =>
    `${fact.missing.map(engine => label[engine]).join(' and ')} lack${fact.missing.length === 1 ? 's' : ''} it`
  const syntaxPattern = {
    'named-group': String.raw`\(\?<[^=!]`,
    lookbehind: String.raw`\(\?<[=!]`,
  }
  return {
    'no-restricted-globals': [
      'error',
      ...of('global').map(fact => ({ name: fact.name, message: `${lacking(fact)}.` })),
    ],
    'no-restricted-properties': [
      'error',
      ...of('static').map(fact => {
        const [object, property] = fact.name.split('.')
        return { object, property, message: `${lacking(fact)}.` }
      }),
    ],
    'no-restricted-syntax': [
      'error',
      ...of('method').map(fact => ({
        selector: `CallExpression > MemberExpression.callee[property.name='${fact.name}']`,
        message: `${lacking(fact)}: the built-in ${fact.name} method.`,
      })),
      ...of('regexp-flag').map(fact => ({
        selector: `Literal[regex.flags=/${fact.name}/]`,
        message: `${lacking(fact)}: the "${fact.name}" flag of regular expressions.`,
      })),
      ...of('regexp-syntax').map(fact => ({
        selector: `Literal[regex.pattern=/${syntaxPattern[fact.name]}/]`,
        message: `${lacking(fact)}: ${fact.name.replace('-', ' ')}s in regular expressions.`,
      })),
    ],
  }
}

export default [
  {
    ignores: ['**/dist/', '**/node_modules/', 'coverage/', 'docs/', '**/*.d.ts'],
  },
  // The shells' sources, read as text by the CLI and hashed by its golden
  // spec: their JavaScript runs in the watch engines, not in Node.
  {
    ignores: ['packages/cli/native/'],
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
      globals: {
        console: 'readonly',
        process: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
      },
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
        AbortController: 'readonly',
        WebSocket: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
      },
    },
  },
  {
    // The apps of the emulator and the simulator check: each is bundled by `wear sync`.
    files: [
      'e2e/emulator/probe-app/**/*.js',
      'e2e/simulator/probe-app/**/*.js',
      'e2e/emulator/mismatch-app/**/*.js',
      'e2e/emulator/dim-app/**/*.js',
      'e2e/emulator/heart-rate-app/**/*.js',
    ],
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
    // The runtime packages are bundled into every watch app; what the watch
    // engines lack (packages/cli/src/engine-facts.ts) is off limits there.
    // The main entry of @wearjs/testing runs in the engines too, inside a
    // scenario file; its Node entry does not.
    files: [
      'packages/core/src/**/*.ts',
      'packages/wearx/src/**/*.ts',
      'packages/ui/src/**/*.ts',
      'packages/plugins/*/src/**/*.ts',
      'packages/testing/src/**/*.ts',
    ],
    ignores: ['**/*.spec.ts', '**/*.type-test.ts', 'packages/testing/src/node.ts'],
    rules: engineRules(),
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
