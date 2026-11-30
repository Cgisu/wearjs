import * as fs from 'fs'
import * as path from 'path'
import * as zlib from 'zlib'
import { ConfigError } from '../config'
import type { PlatformContext } from './types'

/**
 * App icon source shared by both shells. watchOS takes a single 1024x1024
 * opaque image (developer.apple.com/documentation/xcode/configuring-your-app-icon);
 * Wear OS wraps the same image in an adaptive icon
 * (developer.android.com/develop/ui/views/launch/icon_design_adaptive).
 */
export const ICON_SIZE = 1024

/** Brand green of the default icon. */
const BRAND_RGB: [number, number, number] = [0x4d, 0xf0, 0x8c]

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

/** CRC-32 as used by PNG chunks (ISO 3309). */
export const crc32 = (data: Buffer): number => {
  let c = 0xffffffff
  for (const byte of data) {
    c = (CRC_TABLE[(c ^ byte) & 0xff] as number) ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

const chunk = (type: string, data: Buffer): Buffer => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}

/**
 * Encode 8-bit truecolor RGB (no alpha) pixels as a PNG. The output is a
 * pure function of the input, so regenerating a shell yields identical bytes.
 */
export const encodePng = (width: number, height: number, rgb: Buffer): Buffer => {
  if (rgb.length !== width * height * 3) {
    throw new Error('encodePng: pixel buffer does not match the image size')
  }
  const stride = width * 3
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y += 1) {
    // Filter type 0 (None) at the start of each scanline.
    rgb.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = 2 // color type: truecolor
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

export interface PngInfo {
  width: number
  height: number
  /** True for an alpha color type or a transparency chunk. */
  hasAlpha: boolean
}

/** Read the signature and IHDR; undefined when the bytes are not a PNG. */
export const inspectPng = (data: Buffer): PngInfo | undefined => {
  if (data.length < 33 || !data.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return undefined
  }
  if (data.toString('latin1', 12, 16) !== 'IHDR') {
    return undefined
  }
  const colorType = data[25]
  let hasAlpha = colorType === 4 || colorType === 6
  // Palette and truecolor images can also carry transparency in a tRNS chunk.
  for (let offset = 8; !hasAlpha && offset + 8 <= data.length;) {
    const type = data.toString('latin1', offset + 4, offset + 8)
    if (type === 'tRNS') {
      hasAlpha = true
    }
    if (type === 'IDAT' || type === 'IEND') {
      break
    }
    offset += 12 + data.readUInt32BE(offset)
  }
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20), hasAlpha }
}

let defaultIcon: Buffer | undefined

/** Black square with a centered ring in the brand green, anti-aliased. */
export const defaultIconPng = (): Buffer => {
  if (defaultIcon === undefined) {
    const size = ICON_SIZE
    const center = size / 2
    const inner = size * 0.28
    const outer = size * 0.35
    const rgb = Buffer.alloc(size * size * 3)
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const d = Math.hypot(x + 0.5 - center, y + 0.5 - center)
        const coverage = Math.min(1, Math.max(0, Math.min(d - inner, outer - d) + 0.5))
        const at = (y * size + x) * 3
        rgb[at] = Math.round((BRAND_RGB[0] as number) * coverage)
        rgb[at + 1] = Math.round((BRAND_RGB[1] as number) * coverage)
        rgb[at + 2] = Math.round((BRAND_RGB[2] as number) * coverage)
      }
    }
    defaultIcon = encodePng(size, size, rgb)
  }
  return defaultIcon
}

/**
 * The PNG both shells use: the configured `icon` (validated) or the default.
 * `configured` tells the Wear OS shell whether to wrap a bitmap or use the
 * default vector foreground.
 */
export const resolveIcon = (ctx: PlatformContext): { png: Buffer; configured: boolean } => {
  const configured = ctx.config.icon
  if (configured === undefined) {
    return { png: defaultIconPng(), configured: false }
  }
  const file = path.resolve(ctx.projectDir, configured)
  let data: Buffer
  try {
    data = fs.readFileSync(file)
  } catch {
    throw new ConfigError(`icon "${configured}" cannot be read (resolved to ${file})`)
  }
  const info = inspectPng(data)
  if (info === undefined) {
    throw new ConfigError(`icon "${configured}" is not a PNG image`)
  }
  if (info.width !== ICON_SIZE || info.height !== ICON_SIZE) {
    throw new ConfigError(
      `icon "${configured}" is ${info.width}x${info.height}; it must be ${ICON_SIZE}x${ICON_SIZE} pixels`,
    )
  }
  if (info.hasAlpha) {
    throw new ConfigError(
      `icon "${configured}" has an alpha channel; the App Store rejects transparent icons, so export it as an opaque PNG`,
    )
  }
  return { png: data, configured: true }
}

/** Vector version of the default ring for the Wear OS adaptive foreground (108dp canvas). */
export const defaultForegroundVector = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
  <!-- Ring inside the 66dp adaptive-icon safe zone. -->
  <path
      android:strokeColor="#4DF08C"
      android:strokeWidth="6"
      android:pathData="M54,54m-24,0a24,24 0 1,1 48,0a24,24 0 1,1 -48,0" />
</vector>
`

/** Foreground wrapping a configured bitmap so its content sits inside the visible area. */
export const bitmapForegroundInset = `<?xml version="1.0" encoding="utf-8"?>
<inset xmlns:android="http://schemas.android.com/apk/res/android"
    android:drawable="@drawable/ic_launcher_art"
    android:inset="16.67%" />
`
