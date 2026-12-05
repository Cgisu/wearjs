import { execFileSync } from 'child_process'
import * as path from 'path'

/** The repository root. */
const ROOT = path.join(__dirname, '..', '..', '..')

/**
 * `text` formatted with the repository's prettier configuration for the file
 * it will be written to, so a generated file passes `prettier --check`.
 * Prettier is an ES module with an asynchronous API, so it runs in a child
 * process.
 */
export const formatWithPrettier = (file: string, text: string): string =>
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import * as prettier from 'prettier'
      let input = ''
      for await (const chunk of process.stdin) input += chunk
      const options = (await prettier.resolveConfig(${JSON.stringify(file)})) ?? {}
      process.stdout.write(await prettier.format(input, { ...options, filepath: ${JSON.stringify(file)} }))`,
    ],
    { cwd: ROOT, input: text, encoding: 'utf8' },
  )
