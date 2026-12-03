import * as zlib from 'zlib'
import { crc32 } from '../crc32'

/**
 * Sizes the manifest declares: 16 for the favicon, 32 for Windows, 48 for the
 * extensions page and 128 for the store listing
 * (developer.chrome.com/docs/extensions/reference/manifest/icons).
 */
export const ICON_SIZES = [16, 32, 48, 128] as const

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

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

// The wear.js mark, in units of the artwork box (0..1): a dark rounded tile
// with a thin lighter edge, so it stays visible on dark backgrounds, and a
// "w." in the brand green. The same drawing is in the other extension package;
// a spec compares the two.
const TILE = [0x10, 0x18, 0x14]
const EDGE = [0x2c, 0x3d, 0x33]
const GREEN = [0x4d, 0xdc, 0x8c]
const CORNER = 0.22
const EDGE_WIDTH = 0.035
const STROKE = 0.1
const W_POINTS: readonly (readonly [number, number])[] = [
  [0.16, 0.34],
  [0.28, 0.66],
  [0.42, 0.4],
  [0.56, 0.66],
  [0.68, 0.34],
]
const DOT = { x: 0.8, y: 0.61, r: 0.07 }

/** Distance from (px, py) to the segment a-b. */
const segmentDistance = (
  px: number,
  py: number,
  [ax, ay]: readonly [number, number],
  [bx, by]: readonly [number, number],
): number => {
  const dx = bx - ax
  const dy = by - ay
  const t = clamp01(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))
  return Math.hypot(px - ax - t * dx, py - ay - t * dy)
}

/**
 * The mark as 8-bit RGBA pixels on a `size` square canvas, the artwork
 * inset by `padding` pixels of full transparency on every side. Edges are
 * anti-aliased from signed distances measured in pixels.
 */
export const drawMark = (size: number, padding = 0): Buffer => {
  const art = size - 2 * padding
  if (art <= 0) {
    throw new Error(`drawMark: padding ${padding} leaves no room in ${size} px`)
  }
  const rgba = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      // Pixel center in artwork units.
      const u = (x + 0.5 - padding) / art
      const v = (y + 0.5 - padding) / art
      // Signed distance to the rounded tile, in pixels (negative inside).
      const qx = Math.abs(u - 0.5) - (0.5 - CORNER)
      const qy = Math.abs(v - 0.5) - (0.5 - CORNER)
      const tile =
        (Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - CORNER) *
        art
      const coverage = clamp01(0.5 - tile)
      if (coverage === 0) {
        continue
      }
      const edge = clamp01(0.5 - (-tile - EDGE_WIDTH * art))
      let stroke = Infinity
      for (let i = 1; i < W_POINTS.length; i += 1) {
        stroke = Math.min(
          stroke,
          segmentDistance(
            u,
            v,
            W_POINTS[i - 1] as [number, number],
            W_POINTS[i] as [number, number],
          ),
        )
      }
      const glyphDistance = Math.min(stroke - STROKE / 2, Math.hypot(u - DOT.x, v - DOT.y) - DOT.r)
      const glyph = clamp01(0.5 - glyphDistance * art)
      const at = (y * size + x) * 4
      for (let channel = 0; channel < 3; channel += 1) {
        const base = (TILE[channel] as number) * (1 - edge) + (EDGE[channel] as number) * edge
        rgba[at + channel] = Math.round(base * (1 - glyph) + (GREEN[channel] as number) * glyph)
      }
      rgba[at + 3] = Math.round(coverage * 255)
    }
  }
  return rgba
}

/**
 * The 128 px icon is the store icon: 96 x 96 artwork with 16 px of
 * transparent padding on each side
 * (developer.chrome.com/docs/webstore/images#icons). The smaller sizes use
 * the whole canvas so the mark stays legible.
 */
export const STORE_ICON_PADDING = 16

export const iconPadding = (size: number): number => (size === 128 ? STORE_ICON_PADDING : 0)

/** The manifest icon of `size` pixels, as a PNG. */
export const renderIcon = (size: number): Buffer =>
  encodePngRgba(size, size, drawMark(size, iconPadding(size)))
