import { defineConfig } from 'vitest/config'
import { at, sources as workspace, type Alias } from './scripts/workspace-sources.mts'

// The packages resolve to their sources, so the tests need no build.
const sources: Alias[] = [
  ...workspace,
  // The editor provides `vscode` at run time; tests use a hand-written stub.
  { find: /^vscode$/, replacement: at('packages/vscode-extension/test/vscode.ts') },
]

const cli: Alias[] = [{ find: /^@wearjs\/cli$/, replacement: at('packages/cli/src') }]

// A plugin package and its failure table (`@wearjs/plugin-health/failures`).
const plugins: Alias[] = [
  {
    find: /^@wearjs\/plugin-([^/]*)\/failures$/,
    replacement: at('packages/plugins/$1/src/failures'),
  },
  { find: /^@wearjs\/plugin-([^/]*)$/, replacement: at('packages/plugins/$1/src') },
]

/**
 * One project per folder of specs. A project collects only below its own
 * folders, so copies of the repository elsewhere in the checkout are not
 * collected.
 */
const project = (name: string, folders: string[], aliases: Alias[] = []) => ({
  extends: true as const,
  resolve: { alias: [...sources, ...aliases] },
  test: {
    name,
    include: folders.map(folder => `${folder}/**/*.spec.ts`),
    // A Swift package's build folder holds the checkouts of its dependencies.
    exclude: ['**/node_modules/**', '**/.build/**'],
  },
})

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // Each spec file runs in a child process of its own. In a worker thread
    // a change of TZ does not move the time zone and process.chdir() throws;
    // the scenario runner sets TZ for a scenario's `timeZone`.
    pool: 'forks',
    // One temporary directory per run, removed when the run ends.
    globalSetup: [at('test-support/global-setup.ts')],
    projects: [
      project('core', ['packages/core']),
      project('wearx', ['packages/wearx']),
      project('ui', ['packages/ui']),
      project('preview', ['packages/preview']),
      // The sensor presets are checked against the plugins' development fallbacks.
      project('devtools', ['packages/devtools'], plugins),
      project('chrome-extension', ['packages/chrome-extension']),
      project('vscode-extension', ['packages/vscode-extension']),
      project('cli', ['packages/cli']),
      project('create-wear', ['packages/create-wear'], cli),
      project('plugins', ['packages/plugins']),
      project('testing', ['packages/testing'], [...cli, ...plugins]),
      // The guide runs its examples against the workspace sources and checks
      // its links, commands and configuration against the CLI.
      project('docs', ['docs'], [...cli, ...plugins]),
      // The examples' own logic, tested beside its sources the way a project
      // outside the repository would test it.
      project('examples', ['examples'], [...cli, ...plugins]),
    ],
  },
})
