import * as fs from 'fs'
import * as path from 'path'

export function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true })
}

/** Write a file, creating parent directories as needed. */
export function writeFileEnsuring(file: string, content: string | Buffer): void {
  ensureDir(path.dirname(file))
  fs.writeFileSync(file, content)
}
