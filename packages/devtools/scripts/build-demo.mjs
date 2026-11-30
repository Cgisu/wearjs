// Assemble dist/demo: the static page, its script, and the recorded session as
// a script so the page also works from a file:// address.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'dist', 'demo')
mkdirSync(out, { recursive: true })

const events = JSON.parse(readFileSync(join(root, 'fixtures', 'demo-session.json'), 'utf8'))
writeFileSync(join(out, 'session.js'), `window.__WEAR_DEMO_EVENTS__ = ${JSON.stringify(events)}\n`)
for (const file of ['index.html', 'demo.js']) {
  copyFileSync(join(root, 'demo', file), join(out, file))
}
