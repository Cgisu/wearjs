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

/** Recursively copy the contents of `srcDir` into `destDir`. */
export function copyDirContents(srcDir: string, destDir: string): number {
  let copied = 0
  ensureDir(destDir)
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, entry.name)
    const dest = path.join(destDir, entry.name)
    if (entry.isDirectory()) {
      copied += copyDirContents(src, dest)
    } else if (entry.isFile()) {
      fs.copyFileSync(src, dest)
      copied += 1
    }
  }
  return copied
}
