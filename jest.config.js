// Tests compile to CommonJS so jest's VM can execute dynamic import() calls
// (the packages themselves build with module node16).
const transform = {
  '^.+\\.ts$': [
    'ts-jest',
    { tsconfig: { module: 'commonjs', moduleResolution: 'node', isolatedModules: true } },
  ],
}

const moduleNameMapper = {
  '^@wearjs/core$': '<rootDir>/packages/core/src',
  '^@wearjs/core/devtools$': '<rootDir>/packages/core/src/devtools',
  '^@wearjs/wearx$': '<rootDir>/packages/wearx/src',
  '^@wearjs/ui$': '<rootDir>/packages/ui/src',
  '^@wearjs/preview$': '<rootDir>/packages/preview/src',
  '^@wearjs/ui/schema$': '<rootDir>/packages/ui/src/schema',
  '^@wearjs/devtools$': '<rootDir>/packages/devtools/src/ui',
  '^@wearjs/devtools/model$': '<rootDir>/packages/devtools/src/model',
  '^@wearjs/devtools/host$': '<rootDir>/packages/devtools/src/host',
  '^@wearjs/testing$': '<rootDir>/packages/testing/src',
  '^@wearjs/testing/node$': '<rootDir>/packages/testing/src/node',
  // The editor provides `vscode` at run time; tests use a hand-written stub.
  '^vscode$': '<rootDir>/packages/vscode-extension/test/vscode.ts',
  // node16 builds use explicit .js extensions; map them back to .ts sources.
  '^(\\.{1,2}/.*)\\.js$': '$1',
}

const project = (displayName, roots) => ({
  displayName,
  testEnvironment: 'node',
  testMatch: roots.map(root => `<rootDir>/packages/${root}/**/*.spec.ts`),
  transform,
  moduleNameMapper,
})

// A plugin package and its failure table (`@wearjs/plugin-health/failures`).
const pluginMapper = {
  '^@wearjs/plugin-([^/]*)/failures$': '<rootDir>/packages/plugins/$1/src/failures',
  '^@wearjs/plugin-([^/]*)$': '<rootDir>/packages/plugins/$1/src',
}

// The guide runs its examples against the workspace sources and checks its
// links, commands and configuration against the CLI.
const docsProject = {
  displayName: 'docs',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/docs/**/*.spec.ts'],
  transform,
  moduleNameMapper: {
    ...moduleNameMapper,
    '^@wearjs/cli$': '<rootDir>/packages/cli/src',
    ...pluginMapper,
  },
}

// The examples' own logic, tested beside its sources the way a project
// outside the repository would test it.
const examplesProject = {
  displayName: 'examples',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/examples/**/*.spec.ts'],
  transform,
  moduleNameMapper: {
    ...moduleNameMapper,
    '^@wearjs/cli$': '<rootDir>/packages/cli/src',
    ...pluginMapper,
  },
}

/** @type {import('jest').Config} */
module.exports = {
  // One temporary directory per run, removed when the run ends.
  globalSetup: '<rootDir>/jest.global-setup.js',
  globalTeardown: '<rootDir>/jest.global-teardown.js',
  projects: [
    project('core', ['core']),
    project('wearx', ['wearx']),
    project('ui', ['ui']),
    project('preview', ['preview']),
    {
      ...project('devtools', ['devtools']),
      // The sensor presets are checked against the plugins' development fallbacks.
      moduleNameMapper: { ...moduleNameMapper, ...pluginMapper },
    },
    project('chrome-extension', ['chrome-extension']),
    project('vscode-extension', ['vscode-extension']),
    project('cli', ['cli']),
    {
      ...project('create-wear', ['create-wear']),
      moduleNameMapper: { ...moduleNameMapper, '^@wearjs/cli$': '<rootDir>/packages/cli/src' },
    },
    project('plugins', ['plugins']),
    {
      ...project('testing', ['testing']),
      moduleNameMapper: {
        ...moduleNameMapper,
        '^@wearjs/cli$': '<rootDir>/packages/cli/src',
        ...pluginMapper,
      },
    },
    docsProject,
    examplesProject,
  ],
}
