import * as fs from 'fs'
import * as path from 'path'

/** Version of this CLI package, read from its package.json. */
export const cliVersion = (): string => {
  try {
    const pkg = fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')
    return (JSON.parse(pkg) as { version: string }).version
  } catch {
    return '0.0.0'
  }
}
