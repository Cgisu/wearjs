// vue-tsc writes declaration files as .d.ts, which a package without "type"
// treats as CommonJS. The "import" condition of an entry that has an ES module
// build needs a declaration file in ES module format, so each one gets a
// .d.mts file that re-exports the .d.ts file next to it.
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const types = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'types')

for (const entry of ['ui/index', 'model/index', 'host']) {
  const name = entry.split('/').pop()
  writeFileSync(join(types, `${entry}.d.mts`), `export * from './${name}.js'\n`)
}
