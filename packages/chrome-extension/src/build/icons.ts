import * as zlib from 'zlib'
import { crc32 } from '../crc32'

/**
 * Sizes the manifest declares: 16 for the favicon, 32 for Windows, 48 for the
 * extensions page and 128 for the store listing
 * (developer.chrome.com/docs/extensions/reference/manifest/icons).
 */
export const ICON_SIZES = [16, 32, 48, 128] as const

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const BACKGROUND = [0x0d, 0x11, 0x17]
const RING = [0x4d, 0xf0, 0x8c]

const chunk = (type: string, data: Buffer): Buffer => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const out = Buffer.alloc(body.length + 8)
  out.writeUInt32BE(data.length, 0)
  body.copy(out, 4)
  out.writeUInt32BE(crc32(body), body.length + 4)
  return out
}

/** Encode 8-bit RGBA pixels as a PNG; the output depends only on the input. */
export const encodePngRgba = (width: number, height: number, rgba: Buffer): Buffer => {
  if (rgba.length !== width * height * 4) {
    throw new Error('encodePngRgba: pixel buffer does not match the image size')
  }
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y += 1) {
    // Filter type 0 (None) at the start of each scanline.
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = 6 // color type: truecolor with alpha
  return Buffer.concat([
    SIGNATURE,
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value))

/** A dark rounded square with a ring in the brand green, anti-aliased. */
export const renderIcon = (size: number): Buffer => {
  const rgba = Buffer.alloc(size * size * 4)
  const center = size / 2
  const radius = size * 0.22
  const inner = size * 0.24
  const outer = size * 0.36
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const px = x + 0.5 - center
      const py = y + 0.5 - center
      // Signed distance to a rounded square that fills the canvas.
      const qx = Math.abs(px) - (center - radius)
      const qy = Math.abs(py) - (center - radius)
      const square = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0)
      const alpha = clamp01(0.5 - (square - radius))
      const d = Math.hypot(px, py)
      const ring = clamp01(Math.min(d - inner, outer - d) + 0.5)
      const at = (y * size + x) * 4
      for (let channel = 0; channel < 3; channel += 1) {
        const mixed =
          (BACKGROUND[channel] as number) * (1 - ring) + (RING[channel] as number) * ring
        rgba[at + channel] = Math.round(mixed)
      }
      rgba[at + 3] = Math.round(alpha * 255)
    }
  }
  return encodePngRgba(size, size, rgba)
}
