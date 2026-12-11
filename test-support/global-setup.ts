/**
 * Tests create temporary directories under os.tmpdir() and not every one of
 * them removes its own. Each run therefore gets a directory of its own as the
 * temporary directory, and the teardown removes it whole. The test processes
 * start after this and inherit the variable.
 */
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'

const PREFIX = 'wear-specs-'
const STALE_MS = 24 * 60 * 60 * 1000

export default function setup(): () => void {
  const base = fs.realpathSync(os.tmpdir())
  // A run that was interrupted never reached its teardown: remove what such
  // runs left, once it is a day old.
  for (const name of fs.readdirSync(base)) {
    if (!name.startsWith(PREFIX)) {
      continue
    }
    const dir = path.join(base, name)
    try {
      if (Date.now() - fs.statSync(dir).mtimeMs > STALE_MS) {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    } catch {
      // Another run removed it, or it is not ours to remove.
    }
  }
  const dir = fs.mkdtempSync(path.join(base, PREFIX))
  process.env.TMPDIR = dir
  return () => {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
