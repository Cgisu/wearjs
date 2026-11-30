import * as fs from 'fs'
import * as path from 'path'
import { inspectPng } from './platforms/icon'
import type { GeneratedFile, PlatformContext } from './platforms/types'

/**
 * Images bundled with an app: the files under `<appDir>/assets/` that `image`
 * nodes name. `wear sync` copies them into each platform project, the dev
 * server serves them to the preview, and both shells open them by the same
 * relative path, so one rule decides what a path may look like.
 */

/**
 * The rule for an `image` `src`. A copy of `IMAGE_SRC_PATTERN` from
 * `@wearjs/ui/schema` (the CLI does not depend on @wearjs/ui); `assets.spec.ts`
 * fails when the two differ. Flag-free so the same text works in JavaScript,
 * Java and ICU.
 */
export const IMAGE_SRC_PATTERN =
  '^assets(?:/[A-Za-z0-9][A-Za-z0-9._-]*)+\\.(?:[pP][nN][gG]|[jJ][pP][eE]?[gG])$'

const IMAGE_SRC = new RegExp(IMAGE_SRC_PATTERN)

/** Folder of the app directory that holds the images. */
export const ASSETS_DIR = 'assets'

/** Largest image file, in bytes (1 MB = 1,048,576). */
export const MAX_IMAGE_BYTES = 1024 * 1024
/** Largest total of all image files, in bytes (8 MB = 8,388,608). */
export const MAX_TOTAL_BYTES = 8 * 1024 * 1024
/** Longest side of a PNG, in pixels. */
export const MAX_PNG_SIDE = 1024

/** True when `src` is a path an `image` node may name. */
export const isImageSrc = (src: string): boolean => IMAGE_SRC.test(src)

export type ImageKind = 'png' | 'jpeg'

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

/** The kind of image the first bytes announce: the PNG signature or a JPEG start-of-image marker. */
export const sniffImage = (data: Uint8Array): ImageKind | undefined => {
  if (data.length >= 8 && PNG_SIGNATURE.every((byte, index) => data[index] === byte)) {
    return 'png'
  }
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return 'jpeg'
  }
  return undefined
}

/** The kind a file name promises, from its extension. */
export const kindOfName = (name: string): ImageKind => (/\.png$/i.test(name) ? 'png' : 'jpeg')

/** Content type of a served image, by the kind of its extension. */
export const contentTypeOf = (name: string): string =>
  kindOfName(name) === 'png' ? 'image/png' : 'image/jpeg'

/** A limit was exceeded; the message names the file and the limit. */
export class AssetLimitError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AssetLimitError'
  }
}

export interface AssetFile {
  /** The `src` an image node uses: `assets/<path>`, with forward slashes. */
  src: string
  data: Buffer
}

export interface AssetScan {
  files: AssetFile[]
  /** Entries left out, as `<path> (<reason>)`, in path order. */
  skipped: string[]
  /** Total size of `files`, in bytes. */
  bytes: number
}

const IGNORED = new Set(['.DS_Store'])

const walk = (dir: string, prefix: string, out: { src: string; file: string }[], odd: string[]) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const src = `${prefix}/${entry.name}`
    const file = path.join(dir, entry.name)
    if (IGNORED.has(entry.name)) {
      continue
    }
    if (entry.isDirectory()) {
      walk(file, src, out, odd)
    } else if (entry.isFile()) {
      out.push({ src, file })
    } else if (entry.isSymbolicLink()) {
      // A link could name a file outside the project; nothing is followed.
      odd.push(`${src} (symbolic link)`)
    } else {
      odd.push(`${src} (not a regular file)`)
    }
  }
}

const mb = (bytes: number): string => `${bytes / (1024 * 1024)} MB`

/**
 * Read the images of `<appDir>/assets/`. Files whose name does not follow the
 * `src` rule, or whose first bytes do not match their extension, are listed in
 * `skipped`. A file or a total over the limits throws an {@link AssetLimitError}
 * naming the file and the limit. A missing folder is an empty result.
 */
export const scanAssets = (appDir: string): AssetScan => {
  const root = path.join(appDir, ASSETS_DIR)
  let rootStat: fs.Stats
  try {
    rootStat = fs.lstatSync(root)
  } catch {
    return { files: [], skipped: [], bytes: 0 }
  }
  if (!rootStat.isDirectory()) {
    return {
      files: [],
      skipped: [`${ASSETS_DIR} (not a directory)`],
      bytes: 0,
    }
  }

  const found: { src: string; file: string }[] = []
  const skipped: string[] = []
  walk(root, ASSETS_DIR, found, skipped)
  found.sort((a, b) => (a.src < b.src ? -1 : a.src > b.src ? 1 : 0))

  const files: AssetFile[] = []
  let bytes = 0
  for (const { src, file } of found) {
    if (!isImageSrc(src)) {
      skipped.push(
        `${src} (each name must start with a letter or digit, use letters, digits, ".", "_" or "-", and end in .png, .jpg or .jpeg)`,
      )
      continue
    }
    const size = fs.statSync(file).size
    if (size > MAX_IMAGE_BYTES) {
      throw new AssetLimitError(
        `${src} is ${size} bytes; the limit is ${mb(MAX_IMAGE_BYTES)} (${MAX_IMAGE_BYTES} bytes) per image`,
      )
    }
    const data = fs.readFileSync(file)
    const kind = sniffImage(data)
    if (kind === undefined) {
      skipped.push(`${src} (not a PNG or JPEG file)`)
      continue
    }
    if (kind !== kindOfName(src)) {
      skipped.push(
        `${src} (the content is ${kind === 'png' ? 'a PNG' : 'a JPEG'}, not what the extension says)`,
      )
      continue
    }
    if (kind === 'png') {
      const info = inspectPng(data)
      if (info === undefined) {
        skipped.push(`${src} (the PNG header is damaged)`)
        continue
      }
      if (Math.max(info.width, info.height) > MAX_PNG_SIDE) {
        throw new AssetLimitError(
          `${src} is ${info.width}x${info.height} pixels; the limit is ${MAX_PNG_SIDE} pixels on the longer side`,
        )
      }
    }
    files.push({ src, data })
    bytes += data.length
  }
  if (bytes > MAX_TOTAL_BYTES) {
    throw new AssetLimitError(
      `the images in ${ASSETS_DIR}/ total ${bytes} bytes; the limit is ${mb(MAX_TOTAL_BYTES)} (${MAX_TOTAL_BYTES} bytes) for all images`,
    )
  }
  return { files, skipped: skipped.sort(), bytes }
}

/**
 * The images as managed files of a platform project, `assetDir` being the
 * folder that holds the bundle (`app.js`). Being part of the generated list,
 * they are rewritten only when their bytes change and removed with their
 * source.
 */
export const assetFiles = (ctx: PlatformContext, assetDir: string): GeneratedFile[] =>
  scanAssets(path.join(ctx.projectDir, ctx.config.appDir)).files.map(file => ({
    path: `${assetDir}/${file.src}`,
    content: file.data,
  }))

/**
 * Paths the rule must accept and reject. The unit tests run them through the
 * pattern here, and the generated JVM tests run them through the Wear OS
 * validator, so the layers cannot drift apart.
 */
export const IMAGE_SRC_CASES = {
  accepted: [
    'assets/a.png',
    'assets/route.PNG',
    'assets/photo.jpg',
    'assets/photo.JPEG',
    'assets/photo.JpG',
    'assets/sub/dir/map_1-small.v2.png',
    'assets/a..b.png',
  ],
  rejected: [
    '',
    'assets/.hidden.png',
    'assets/_private/a.png',
    'assets/-a.png',
    'assets',
    'assets/',
    'a.png',
    'asset/a.png',
    'Assets/a.png',
    'assets/../a.png',
    '../assets/a.png',
    'assets/sub/../../a.png',
    'assets/./a.png',
    'assets/.../a.png',
    '/assets/a.png',
    '/etc/passwd.png',
    'assets\\a.png',
    'assets/..\\a.png',
    'assets/%2e%2e/a.png',
    'assets/%2E%2E/a.png',
    'assets%2fa.png',
    'assets/a%2epng',
    'assets//a.png',
    'assets/sub//a.png',
    'assets/a.png/',
    'assets/a.gif',
    'assets/a.svg',
    'assets/a',
    'assets/.png',
    'assets/a.png.txt',
    'assets/a b.png',
    'assets/a\n.png',
    'assets/a.png\n',
    'assets/a\0.png',
    'assets/café.png',
    'https://example.com/a.png',
    'file:///assets/a.png',
    'data:image/png;base64,AAAA',
    '//example.com/assets/a.png',
    'assets/a.png?x=1',
    'assets/a.png#x',
    'assets/a:b.png',
  ],
} as const
