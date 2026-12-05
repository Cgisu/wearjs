import * as path from 'path'
import * as ts from 'typescript'

const PACKAGES = path.resolve(__dirname, '..', '..')

const WORKSPACE_PATHS: Record<string, string[]> = {
  '@wearjs/core': [path.join(PACKAGES, 'core/src/index.ts')],
  '@wearjs/core/devtools': [path.join(PACKAGES, 'core/src/devtools/index.ts')],
  '@wearjs/wearx': [path.join(PACKAGES, 'wearx/src/index.ts')],
  '@wearjs/ui': [path.join(PACKAGES, 'ui/src/index.ts')],
  '@wearjs/ui/schema': [path.join(PACKAGES, 'ui/src/schema/index.ts')],
  '@wearjs/testing': [path.join(PACKAGES, 'testing/src/index.ts')],
}

/**
 * Type-check a created project the way its `typecheck` script does (its own
 * tsconfig.json), with the `@wearjs` packages read from the workspace sources
 * so that no build is needed. Returns the diagnostics of the project's own
 * files and of its configuration, one line each.
 */
export function typecheckProject(projectDir: string): string[] {
  const configPath = path.join(projectDir, 'tsconfig.json')
  const read = ts.readConfigFile(configPath, ts.sys.readFile)
  if (read.error) {
    return [ts.flattenDiagnosticMessageText(read.error.messageText, '\n')]
  }
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, projectDir)
  const options: ts.CompilerOptions = {
    ...parsed.options,
    paths: WORKSPACE_PATHS,
    pathsBasePath: projectDir,
    // The workspace sources are not part of the project: only the project's
    // own files are reported.
    types: [],
  }
  const program = ts.createProgram({ rootNames: parsed.fileNames, options })
  const own = new Set(parsed.fileNames.map(file => path.resolve(file)))
  const diagnostics = [
    ...parsed.errors,
    ...program.getOptionsDiagnostics(),
    ...program
      .getSourceFiles()
      .filter(file => own.has(path.resolve(file.fileName)))
      .flatMap(file => [
        ...program.getSyntacticDiagnostics(file),
        ...program.getSemanticDiagnostics(file),
      ]),
  ]
  return diagnostics.map(diagnostic => {
    const text = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')
    if (!diagnostic.file || diagnostic.start === undefined) {
      return text
    }
    const { line } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start)
    return `${path.relative(projectDir, diagnostic.file.fileName)}:${line + 1}: ${text}`
  })
}
