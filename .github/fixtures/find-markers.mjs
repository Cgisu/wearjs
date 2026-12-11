// node find-markers.mjs <folder> <marker>...
// Reads every file under <folder> and prints each marker that one of them
// holds, as UTF-8 or as UTF-16 (little endian, the form of the strings in
// Android's binary XML), one per line. Exits with 2 when the folder holds no
// file, so an empty search cannot pass.
import { Buffer } from 'node:buffer'
import console from 'node:console'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'

const [folder, ...markers] = process.argv.slice(2)
const forms = markers.map(marker => [
  marker,
  [Buffer.from(marker, 'utf8'), Buffer.from(marker, 'utf16le')],
])
const found = new Set()
let files = 0
for (const entry of fs.readdirSync(folder, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue
  files++
  const bytes = fs.readFileSync(path.join(entry.parentPath, entry.name))
  for (const [marker, encoded] of forms) {
    if (!found.has(marker) && encoded.some(form => bytes.includes(form))) found.add(marker)
  }
}
if (files === 0) {
  console.error(`${folder} holds no file.`)
  process.exit(2)
}
for (const marker of markers) if (found.has(marker)) console.log(marker)
