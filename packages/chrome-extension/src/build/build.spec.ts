import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { buildExtension, ZIP_NAME } from './build'
import { ICON_SIZES, STORE_ICON_PADDING, drawMark, iconPadding, renderIcon } from './icons'
import { MANIFEST_DESCRIPTION, createManifest, mapVersion } from './manifest'
import { createZip } from './zip'
import { crc32 } from '../crc32'
import * as zlib from 'zlib'

const packageDir = path.resolve(__dirname, '..', '..')

describe('manifest', () => {
  it('has exactly the expected keys and none of the powerful ones', () => {
    const manifest = createManifest('0.1.0-alpha.1')
    expect(Object.keys(manifest).sort()).toEqual(
      [
        'description',
        'devtools_page',
        'icons',
        'manifest_version',
        'minimum_chrome_version',
        'name',
        'version',
        'version_name',
      ].sort(),
    )
    expect(manifest.manifest_version).toBe(3)
    for (const key of ['permissions', 'host_permissions', 'content_scripts', 'background']) {
      expect(manifest).not.toHaveProperty(key)
    }
    expect(manifest.description.length).toBeLessThanOrEqual(132)
    expect(manifest.description).toBe(MANIFEST_DESCRIPTION)
  })

  it.each([
    ['0.1.0', '0.1.0.4000'],
    ['1.2.3', '1.2.3.4000'],
    ['0.1.0-alpha.1', '0.1.0.1001'],
    ['0.1.0-alpha.12', '0.1.0.1012'],
    ['0.2.0-beta.3', '0.2.0.2003'],
    ['1.0.0-rc.2', '1.0.0.3002'],
  ])('maps %s to %s and keeps the full string', (input, expected) => {
    expect(mapVersion(input)).toEqual({ version: expected, versionName: input })
    expect(expected).toMatch(/^(0|[1-9]\d*)(\.(0|[1-9]\d*)){3}$/)
  })

  it('orders alpha < beta < rc < release and rejects what it cannot map', () => {
    const order = ['1.0.0-alpha.9', '1.0.0-beta.1', '1.0.0-rc.1', '1.0.0'].map(
      v => mapVersion(v).version.split('.').map(Number)[3] as number,
    )
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(() => mapVersion('1.0.0-next.1')).toThrow(/Cannot map/)
    expect(() => mapVersion('1.0.0-alpha.1000')).toThrow(/below 1000/)
    expect(() => mapVersion('70000.0.0')).toThrow(/above 65535/)
  })
})

describe('zip writer', () => {
  const parse = (zip: Buffer) => {
    const end = zip.length - 22
    expect(zip.readUInt32LE(end)).toBe(0x06054b50)
    const count = zip.readUInt16LE(end + 10)
    let at = zip.readUInt32LE(end + 16)
    const out: { name: string; crc: number; size: number; data: Buffer }[] = []
    for (let i = 0; i < count; i++) {
      expect(zip.readUInt32LE(at)).toBe(0x02014b50)
      const method = zip.readUInt16LE(at + 10)
      const crc = zip.readUInt32LE(at + 16)
      const csize = zip.readUInt32LE(at + 20)
      const size = zip.readUInt32LE(at + 24)
      const nameLength = zip.readUInt16LE(at + 28)
      const offset = zip.readUInt32LE(at + 42)
      const name = zip.toString('utf8', at + 46, at + 46 + nameLength)
      const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28)
      const raw = zip.subarray(start, start + csize)
      out.push({ name, crc, size, data: method === 8 ? zlib.inflateRawSync(raw) : raw })
      at += 46 + nameLength
    }
    return out
  }

  it('lists sorted entries with correct sizes and checksums', () => {
    const entries = [
      { name: 'b/two.txt', data: Buffer.from('two two two two two two two two') },
      { name: 'a.txt', data: Buffer.from('x') },
      { name: 'empty.txt', data: Buffer.alloc(0) },
    ]
    const parsed = parse(createZip(entries))
    expect(parsed.map(e => e.name)).toEqual(['a.txt', 'b/two.txt', 'empty.txt'])
    for (const entry of parsed) {
      const source = entries.find(e => e.name === entry.name)!
      expect(entry.size).toBe(source.data.length)
      expect(entry.crc).toBe(crc32(source.data))
      expect(entry.data.equals(source.data)).toBe(true)
    }
  })

  it('is deterministic', () => {
    const entries = [{ name: 'a', data: Buffer.from('same') }]
    expect(createZip(entries).equals(createZip([...entries]))).toBe(true)
  })
})

describe('icons', () => {
  it.each(ICON_SIZES)('renders a valid %i px PNG', size => {
    const png = renderIcon(size)
    expect(
      png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    ).toBe(true)
    expect(png.toString('latin1', 12, 16)).toBe('IHDR')
    expect(png.readUInt32BE(16)).toBe(size)
    expect(png.readUInt32BE(20)).toBe(size)
    expect(png[25]).toBe(6)
    const idat = png.indexOf('IDAT')
    const length = png.readUInt32BE(idat - 4)
    const raw = zlib.inflateSync(png.subarray(idat + 4, idat + 4 + length))
    expect(raw.length).toBe((size * 4 + 1) * size)
    // Rounded corner is transparent, the center is the dark fill.
    expect(raw[1 + 3]).toBe(0)
    expect(png.subarray(png.length - 12).toString('latin1', 4, 8)).toBe('IEND')
  })

  /** Alpha of each pixel, row by row. */
  const alphas = (size: number): number[][] => {
    const rgba = drawMark(size, iconPadding(size))
    return Array.from({ length: size }, (_, y) =>
      Array.from({ length: size }, (_, x) => rgba[(y * size + x) * 4 + 3] as number),
    )
  }

  it('gives the 128 px store icon 96 px of artwork inside 16 px of transparent padding', () => {
    expect(iconPadding(128)).toBe(STORE_ICON_PADDING)
    expect(STORE_ICON_PADDING).toBe(16)
    const alpha = alphas(128)
    const inBorder = (x: number, y: number) => x < 16 || y < 16 || x >= 112 || y >= 112
    for (let y = 0; y < 128; y += 1) {
      for (let x = 0; x < 128; x += 1) {
        if (inBorder(x, y)) {
          expect(alpha[y]?.[x]).toBe(0)
        }
      }
    }
    // The artwork reaches the edges of its 96 px box: the tile's straight
    // sides are opaque on the box's first and last rows and columns.
    for (const [x, y] of [
      [64, 16],
      [64, 111],
      [16, 64],
      [111, 64],
    ] as const) {
      expect(alpha[y]?.[x]).toBe(255)
    }
  })

  it.each([16, 32, 48])('fills the whole %i px canvas, with transparent rounded corners', size => {
    expect(iconPadding(size)).toBe(0)
    const alpha = alphas(size)
    const mid = Math.floor(size / 2)
    expect([
      alpha[0]?.[mid],
      alpha[size - 1]?.[mid],
      alpha[mid]?.[0],
      alpha[mid]?.[size - 1],
    ]).toEqual([255, 255, 255, 255])
    expect([alpha[0]?.[0], alpha[0]?.[size - 1], alpha[size - 1]?.[0]]).toEqual([0, 0, 0])
  })

  it('draws the green glyph on the dark tile', () => {
    const size = 128
    const rgba = drawMark(size)
    const pixel = (u: number, v: number) => {
      const at = (Math.floor(v * size) * size + Math.floor(u * size)) * 4
      return [rgba[at], rgba[at + 1], rgba[at + 2], rgba[at + 3]]
    }
    // The dot of "w." and a bare part of the tile.
    expect(pixel(0.8, 0.61)).toEqual([0x4d, 0xdc, 0x8c, 255])
    expect(pixel(0.5, 0.2)).toEqual([0x10, 0x18, 0x14, 255])
  })

  it('rejects padding that leaves no artwork', () => {
    expect(() => drawMark(16, 8)).toThrow(/no room/)
  })
})

describe('build', () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-ext-'))
  afterAll(() => fs.rmSync(work, { recursive: true, force: true }))
  const script = path.join(work, 'inspector-stub.js')
  const style = path.join(work, 'inspector-stub.css')
  fs.writeFileSync(script, 'var WearDevtools = { mountDevtools: function () {} }\n')
  fs.writeFileSync(style, '.stub {}\n')

  it('writes a loadable directory whose references all exist, and a deterministic zip', async () => {
    const outDir = path.join(work, 'out')
    const first = await buildExtension({
      packageDir,
      outDir,
      inspectorScript: script,
      inspectorStyle: style,
    })
    const zipBytes = fs.readFileSync(path.join(outDir, ZIP_NAME))
    const manifest = JSON.parse(fs.readFileSync(path.join(outDir, 'manifest.json'), 'utf8'))
    const referenced = [manifest.devtools_page, ...Object.values<string>(manifest.icons)]
    for (const html of ['devtools.html', 'panel.html']) {
      const text = fs.readFileSync(path.join(outDir, html), 'utf8')
      expect(text).not.toMatch(/<script(?![^>]*\bsrc=)/)
      for (const match of text.matchAll(/(?:src|href)="([^"]+)"/g)) {
        // The guide link is the only address outside the extension.
        if (!/^https:/.test(match[1] as string)) {
          referenced.push(match[1] as string)
        }
      }
    }
    const panel = fs.readFileSync(path.join(outDir, 'panel.html'), 'utf8')
    expect([...panel.matchAll(/href="(https:[^"]+)"/g)].map(m => m[1])).toEqual([
      'https://github.com/Cgisu/wearjs/blob/main/docs/guide/developer-tools.md#chrome-extension',
    ])
    for (const file of referenced) {
      expect(fs.existsSync(path.join(outDir, file))).toBe(true)
    }
    expect(fs.readFileSync(path.join(outDir, 'inspector.js'), 'utf8')).toContain('WearDevtools')
    expect(first.files).toContain('icons/icon-128.png')
    const notices = fs.readFileSync(
      path.join(packageDir, '..', 'devtools', 'THIRD_PARTY_NOTICES.txt'),
    )
    expect(fs.readFileSync(path.join(outDir, 'THIRD_PARTY_NOTICES.txt')).equals(notices)).toBe(true)
    expect(zipBytes.includes('THIRD_PARTY_NOTICES.txt')).toBe(true)
    const entryNames = first.files
    expect(entryNames).not.toContain(ZIP_NAME)

    await buildExtension({ packageDir, outDir, inspectorScript: script, inspectorStyle: style })
    expect(fs.readFileSync(path.join(outDir, ZIP_NAME)).equals(zipBytes)).toBe(true)
  })

  it('fails with a clear message when the inspector build is missing', async () => {
    await expect(
      buildExtension({
        packageDir,
        outDir: path.join(work, 'missing'),
        inspectorScript: path.join(work, 'none.js'),
        inspectorStyle: style,
      }),
    ).rejects.toThrow(/Build the inspector first/)
  })
})
