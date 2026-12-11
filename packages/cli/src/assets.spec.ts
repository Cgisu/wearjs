import * as fs from 'fs'
import * as http from 'http'
import * as os from 'os'
import * as path from 'path'
import { IMAGE_SRC_PATTERN as SCHEMA_PATTERN, NODE_SPECS } from '@wearjs/ui/schema'
import {
  AssetLimitError,
  IMAGE_SRC_CASES,
  IMAGE_SRC_PATTERN,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_SIDE,
  MAX_PNG_SIDE,
  MAX_TOTAL_BYTES,
  contentTypeOf,
  inspectJpeg,
  isImageSrc,
  scanAssets,
  sniffImage,
} from './assets'
import { stagePreviewEntry } from '../../../test-support/stage-project'
import { addPlatform } from './commands/add'
import { startDevServer } from './commands/dev'
import type { DevServer } from './commands/dev'
import { initProject } from './commands/init'
import { syncProject } from './commands/sync'
import { encodePng } from './platforms/icon'
import { SHELL_FINGERPRINT_PATH } from './platforms/shell-fingerprint'
import { renderTreeSwift, renderTreeViewSwift } from './platforms/watchos-swift'
import { renderModelKt, renderTreeScreenKt } from './platforms/wearos-kotlin'
import { renderTreeCasesKt, renderTreeParseTestKt } from './platforms/wearos-kotlin-tests'

const PREVIEW_ENTRY = stagePreviewEntry()
const WAIT = 15000

/** A decodable PNG: solid color, `width` x `height`. */
const png = (width = 4, height = 4, shade = 0x80): Buffer =>
  encodePng(width, height, Buffer.alloc(width * height * 3, shade))

/**
 * The start of a JPEG: SOI, an APP0 segment and a baseline start-of-frame
 * segment declaring `width` x `height`, then filler. Enough for the signature
 * check and the size check.
 */
const jpeg = (size = 32, width = 2, height = 2): Buffer =>
  Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
    Buffer.from('JFIF\0'),
    Buffer.alloc(9),
    Buffer.from([
      0xff,
      0xc0,
      0x00,
      0x11,
      0x08,
      height >> 8,
      height & 0xff,
      width >> 8,
      width & 0xff,
      3,
    ]),
    Buffer.alloc(9),
    Buffer.alloc(size),
  ])

const makeProject = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-assets-'))
  initProject({ projectDir: dir, appName: 'Assets', appId: 'com.example.assets' })
  fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("x")\n')
  return dir
}

const put = (dir: string, file: string, data: Buffer | string): void => {
  const target = path.join(dir, 'app/assets', file)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, data)
}

const listFiles = (dir: string, base = dir): string[] =>
  fs.existsSync(dir)
    ? fs
        .readdirSync(dir, { withFileTypes: true })
        .flatMap(entry =>
          entry.isDirectory()
            ? listFiles(path.join(dir, entry.name), base)
            : [path.relative(base, path.join(dir, entry.name))],
        )
        .sort()
    : []

const WATCHOS_ASSETS = 'platforms/watchos/app/assets'
const WEAROS_ASSETS = 'platforms/wearos/app/src/main/assets/app/assets'

describe('the image source rule', () => {
  it('is the schema rule', () => {
    expect(IMAGE_SRC_PATTERN).toBe(SCHEMA_PATTERN)
    expect(NODE_SPECS.image.props.src.pattern).toBe(IMAGE_SRC_PATTERN)
  })

  it.each(IMAGE_SRC_CASES.accepted)('accepts %j', src => {
    expect(isImageSrc(src)).toBe(true)
  })

  it.each(IMAGE_SRC_CASES.rejected)('rejects %j', src => {
    expect(isImageSrc(src)).toBe(false)
  })

  it('serves PNG and JPEG content types by extension, in any letter case', () => {
    expect(contentTypeOf('assets/a.png')).toBe('image/png')
    expect(contentTypeOf('assets/a.PNG')).toBe('image/png')
    for (const name of ['a.jpg', 'a.jpeg', 'a.JPG', 'a.JpEg']) {
      expect(contentTypeOf(`assets/${name}`)).toBe('image/jpeg')
    }
  })

  it('tells a PNG from a JPEG by the first bytes', () => {
    expect(sniffImage(png())).toBe('png')
    expect(sniffImage(jpeg())).toBe('jpeg')
    expect(sniffImage(Buffer.from('GIF89a'))).toBeUndefined()
    expect(sniffImage(Buffer.from([0xff, 0xd8]))).toBeUndefined()
    expect(sniffImage(Buffer.alloc(0))).toBeUndefined()
  })
})

describe('scanAssets', () => {
  let dir: string
  beforeEach(() => {
    dir = makeProject()
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))
  const scan = () => scanAssets(path.join(dir, 'app'))

  it('is empty when the folder does not exist', () => {
    expect(scan()).toEqual({ files: [], skipped: [], bytes: 0 })
  })

  it('reads PNG and JPEG files, in nested folders, sorted by path', () => {
    put(dir, 'b.jpg', jpeg())
    put(dir, 'a/route.PNG', png())
    put(dir, 'a/photo.jpeg', jpeg(100))
    const result = scan()
    expect(result.files.map(file => file.src)).toEqual([
      'assets/a/photo.jpeg',
      'assets/a/route.PNG',
      'assets/b.jpg',
    ])
    expect(result.skipped).toEqual([])
    expect(result.bytes).toBe(result.files.reduce((sum, file) => sum + file.data.length, 0))
  })

  it('skips and names what is not a usable image, and ignores .DS_Store', () => {
    put(dir, 'good.png', png())
    put(dir, 'notes.txt', 'text')
    put(dir, 'anim.gif', Buffer.from('GIF89a'))
    put(dir, 'fake.png', 'not an image')
    put(dir, 'jpeg-named-png.png', jpeg())
    put(dir, 'png-named-jpg.jpg', png())
    put(dir, 'with space.png', png())
    put(dir, 'dir/.DS_Store', 'junk')
    put(dir, 'cut.png', png().subarray(0, 20))
    const result = scan()
    expect(result.files.map(file => file.src)).toEqual(['assets/good.png'])
    expect(result.skipped).toEqual([
      'assets/anim.gif (each name must start with a letter or digit, use letters, digits, ".", "_" or "-", and end in .png, .jpg or .jpeg)',
      'assets/cut.png (the PNG header is damaged)',
      'assets/fake.png (not a PNG or JPEG file)',
      'assets/jpeg-named-png.png (the content is a JPEG, not what the extension says)',
      'assets/notes.txt (each name must start with a letter or digit, use letters, digits, ".", "_" or "-", and end in .png, .jpg or .jpeg)',
      'assets/png-named-jpg.jpg (the content is a PNG, not what the extension says)',
      'assets/with space.png (each name must start with a letter or digit, use letters, digits, ".", "_" or "-", and end in .png, .jpg or .jpeg)',
    ])
  })

  it('skips a symbolic link instead of following it', () => {
    const outside = path.join(dir, 'outside.png')
    fs.writeFileSync(outside, png())
    fs.mkdirSync(path.join(dir, 'app/assets'), { recursive: true })
    fs.symlinkSync(outside, path.join(dir, 'app/assets/link.png'))
    fs.symlinkSync(dir, path.join(dir, 'app/assets/folder'))
    const result = scan()
    expect(result.files).toEqual([])
    expect(result.skipped).toEqual([
      'assets/folder (symbolic link)',
      'assets/link.png (symbolic link)',
    ])
  })

  it('accepts a file of exactly the size limit and refuses one byte more, naming it', () => {
    put(dir, 'edge.jpg', Buffer.concat([jpeg(), Buffer.alloc(MAX_IMAGE_BYTES - jpeg().length)]))
    expect(scan().files.map(file => file.src)).toEqual(['assets/edge.jpg'])
    put(dir, 'big.jpg', Buffer.concat([jpeg(), Buffer.alloc(MAX_IMAGE_BYTES - jpeg().length + 1)]))
    expect(scan).toThrow(AssetLimitError)
    expect(scan).toThrow(
      `assets/big.jpg is ${MAX_IMAGE_BYTES + 1} bytes; the limit is 1 MB (1048576 bytes) per image`,
    )
  })

  it('refuses a PNG longer than the pixel limit on either side, naming it', () => {
    put(dir, 'ok.png', png(MAX_PNG_SIDE, 2))
    expect(scan().files).toHaveLength(1)
    put(dir, 'wide.png', png(MAX_PNG_SIDE + 1, 1))
    expect(scan).toThrow(
      `assets/wide.png is ${MAX_PNG_SIDE + 1}x1 pixels; the limit is ${MAX_PNG_SIDE} pixels on the longer side`,
    )
    fs.rmSync(path.join(dir, 'app/assets/wide.png'))
    put(dir, 'tall.png', png(1, MAX_PNG_SIDE + 1))
    expect(scan).toThrow(`assets/tall.png is 1x${MAX_PNG_SIDE + 1} pixels`)
  })

  it('refuses a JPEG longer than the pixel limit, reading its start-of-frame segment', () => {
    put(dir, 'ok.jpg', jpeg(32, MAX_IMAGE_SIDE, 3))
    expect(scan().files).toHaveLength(1)
    put(dir, 'wide.jpg', jpeg(32, MAX_IMAGE_SIDE + 1, 3))
    expect(scan).toThrow(
      `assets/wide.jpg is ${MAX_IMAGE_SIDE + 1}x3 pixels; the limit is ${MAX_IMAGE_SIDE} pixels on the longer side`,
    )
    fs.rmSync(path.join(dir, 'app/assets/wide.jpg'))
    put(dir, 'tall.jpeg', jpeg(32, 5, 4000))
    expect(scan).toThrow('assets/tall.jpeg is 5x4000 pixels')
  })

  it('reads the frame size past other segments and fill bytes, and skips a JPEG without one', () => {
    const progressive = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xff, 0xdb, 0x00, 0x04, 0x00, 0x00]),
      Buffer.from([0xff, 0xc2, 0x00, 0x0b, 0x08, 0x01, 0x00, 0x02, 0x00, 0x01, 0x01, 0x11, 0x00]),
    ])
    expect(inspectJpeg(progressive)).toEqual({ width: 512, height: 256 })
    expect(inspectJpeg(jpeg(0, 640, 480))).toEqual({ width: 640, height: 480 })
    const noFrame = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xda])
    expect(inspectJpeg(noFrame)).toBeUndefined()
    expect(inspectJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x40]))).toBeUndefined()
    put(dir, 'broken.jpg', noFrame)
    expect(scan().skipped).toEqual(['assets/broken.jpg (the JPEG has no readable frame size)'])
  })

  it('refuses a total over the limit, counting only the images that are used', () => {
    const chunk = Buffer.concat([jpeg(), Buffer.alloc(MAX_IMAGE_BYTES - jpeg().length)])
    for (let i = 0; i < MAX_TOTAL_BYTES / MAX_IMAGE_BYTES; i += 1) {
      put(dir, `part${i}.jpg`, chunk)
    }
    // Skipped files do not count toward the total.
    put(dir, 'skipped.txt', Buffer.alloc(MAX_IMAGE_BYTES))
    expect(scan().bytes).toBe(MAX_TOTAL_BYTES)
    put(dir, 'one-more.jpg', jpeg())
    expect(scan).toThrow(
      `the images in assets/ total ${MAX_TOTAL_BYTES + jpeg().length} bytes; the limit is 8 MB (8388608 bytes) for all images`,
    )
  })
})

describe('wear sync copies the images as managed files', () => {
  let dir: string
  beforeEach(() => {
    dir = makeProject()
    addPlatform(dir, 'watchos')
    addPlatform(dir, 'wearos')
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  const generatedList = (platform: string): string[] =>
    JSON.parse(
      fs.readFileSync(path.join(dir, `platforms/${platform}/.wear/generated.json`), 'utf8'),
    ).files as string[]
  const copied = (root: string): string[] => listFiles(path.join(dir, root))

  it('reports no images for a project without a folder', () => {
    const results = syncProject(dir)
    expect(results.map(result => result.assets)).toEqual([
      { count: 0, bytes: 0, skipped: [] },
      { count: 0, bytes: 0, skipped: [] },
    ])
    expect(copied(WATCHOS_ASSETS)).toEqual([])
  })

  it('copies each image next to the bundle of each platform, byte for byte', () => {
    const route = png(8, 6)
    const photo = jpeg(64)
    put(dir, 'route.png', route)
    put(dir, 'deep/photo.jpg', photo)
    const results = syncProject(dir)
    const bytes = route.length + photo.length
    expect(results.map(result => result.assets)).toEqual([
      { count: 2, bytes, skipped: [] },
      { count: 2, bytes, skipped: [] },
    ])
    for (const root of [WATCHOS_ASSETS, WEAROS_ASSETS]) {
      expect(copied(root)).toEqual(['deep/photo.jpg', 'route.png'])
      expect(fs.readFileSync(path.join(dir, root, 'route.png')).equals(route)).toBe(true)
      expect(fs.readFileSync(path.join(dir, root, 'deep/photo.jpg')).equals(photo)).toBe(true)
    }
    // Next to app.js: the folder the shell opens `app/<src>` from.
    expect(fs.existsSync(path.join(dir, 'platforms/watchos/app/app.js'))).toBe(true)
    expect(fs.existsSync(path.join(dir, 'platforms/wearos/app/src/main/assets/app/app.js'))).toBe(
      true,
    )
  })

  it('lists the copies in generated.json', () => {
    put(dir, 'route.png', png())
    syncProject(dir)
    expect(generatedList('watchos')).toContain('app/assets/route.png')
    expect(generatedList('wearos')).toContain('app/src/main/assets/app/assets/route.png')
  })

  it('rewrites nothing on a second sync', () => {
    put(dir, 'route.png', png())
    put(dir, 'photo.jpg', jpeg())
    syncProject(dir)
    const target = path.join(dir, WATCHOS_ASSETS, 'route.png')
    const before = fs.statSync(target).mtimeMs
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30)
    const results = syncProject(dir)
    expect(results.map(result => result.refreshed)).toEqual([[], []])
    expect(fs.statSync(target).mtimeMs).toBe(before)
  })

  it('follows adds, changes and removals of the source files', () => {
    put(dir, 'a.png', png(4, 4, 0x10))
    syncProject(dir)
    expect(copied(WEAROS_ASSETS)).toEqual(['a.png'])

    // Added. The shell fingerprint covers every managed file, so it follows.
    put(dir, 'sub/b.jpg', jpeg())
    let results = syncProject(dir)
    expect(results[1].refreshed).toEqual([
      'app/src/main/assets/app/assets/sub/b.jpg',
      SHELL_FINGERPRINT_PATH.wearos,
    ])
    expect(copied(WATCHOS_ASSETS)).toEqual(['a.png', 'sub/b.jpg'])

    // Changed bytes: only that file is rewritten, and the fingerprint that covers it.
    const changed = png(4, 4, 0x90)
    put(dir, 'a.png', changed)
    results = syncProject(dir)
    expect(results[0].refreshed).toEqual(['app/assets/a.png', SHELL_FINGERPRINT_PATH.watchos])
    expect(fs.readFileSync(path.join(dir, WATCHOS_ASSETS, 'a.png')).equals(changed)).toBe(true)

    // Removed: the copy goes, and so does the folder that held only it.
    fs.rmSync(path.join(dir, 'app/assets/sub'), { recursive: true })
    results = syncProject(dir)
    // Written files come first, then removed ones.
    expect(results[0].refreshed).toEqual([SHELL_FINGERPRINT_PATH.watchos, 'app/assets/sub/b.jpg'])
    expect(copied(WATCHOS_ASSETS)).toEqual(['a.png'])
    expect(fs.existsSync(path.join(dir, WATCHOS_ASSETS, 'sub'))).toBe(false)
    expect(generatedList('watchos')).not.toContain('app/assets/sub/b.jpg')

    // Every source removed.
    fs.rmSync(path.join(dir, 'app/assets'), { recursive: true })
    syncProject(dir)
    expect(copied(WATCHOS_ASSETS)).toEqual([])
    expect(copied(WEAROS_ASSETS)).toEqual([])
  })

  it('deletes only what the list names: a file the user put there stays', () => {
    put(dir, 'a.png', png())
    syncProject(dir)
    const own = path.join(dir, WATCHOS_ASSETS, 'own.txt')
    fs.writeFileSync(own, 'mine')
    fs.rmSync(path.join(dir, 'app/assets'), { recursive: true })
    syncProject(dir)
    expect(fs.readFileSync(own, 'utf8')).toBe('mine')
  })

  it('reports skipped files once per platform result, and copies the rest', () => {
    put(dir, 'ok.png', png())
    put(dir, 'readme.txt', 'x')
    const results = syncProject(dir)
    for (const result of results) {
      expect(result.assets.count).toBe(1)
      expect(result.assets.skipped).toHaveLength(1)
      expect(result.assets.skipped[0]).toContain('assets/readme.txt')
    }
    expect(copied(WATCHOS_ASSETS)).toEqual(['ok.png'])
  })

  it('stops before writing anything when an image is over a limit', () => {
    put(dir, 'ok.png', png())
    syncProject(dir)
    put(dir, 'huge.png', png(MAX_PNG_SIDE + 1, 1))
    fs.writeFileSync(path.join(dir, 'app/app.js'), 'console.log("changed")\n')
    expect(() => syncProject(dir)).toThrow(/assets\/huge\.png is 1025x1 pixels/)
    expect(fs.readFileSync(path.join(dir, 'platforms/watchos/app/app.js'), 'utf8')).not.toContain(
      'changed',
    )
  })

  it('syncs one platform with its own copies', () => {
    put(dir, 'ok.png', png())
    syncProject(dir, 'wearos')
    expect(copied(WEAROS_ASSETS)).toEqual(['ok.png'])
    expect(copied(WATCHOS_ASSETS)).toEqual([])
  })
})

describe('the generated shells check the source before touching files', () => {
  it('Swift validates with the schema rule before building a path', () => {
    const rule = JSON.stringify(IMAGE_SRC_PATTERN)
    expect(renderTreeSwift).toContain(`NSRegularExpression(pattern: ${rule})`)
    expect(renderTreeSwift).toContain('return match.range == whole')
    const validation = renderTreeViewSwift.indexOf('if !isBundledImageSource(src)')
    const fileAccess = renderTreeViewSwift.indexOf('Self.decode(file)')
    expect(validation).toBeGreaterThan(-1)
    expect(fileAccess).toBeGreaterThan(validation)
    // The only path built from a source is the one after the rule.
    expect(renderTreeViewSwift.match(/appendingPathComponent\("app\/" \+ src\)/g)).toHaveLength(1)
    expect(renderTreeViewSwift.match(/CGImageSourceCreateWithURL\(/g)).toHaveLength(1)
    expect(renderTreeViewSwift).not.toContain('contentsOfFile:')
    // Decoded at most as wide as the screen, and only the most recent ones kept.
    expect(renderTreeViewSwift).toContain('kCGImageSourceThumbnailMaxPixelSize')
    expect(renderTreeViewSwift).toContain('private let images = WearLruCache<String, UIImage>()')
    expect(renderTreeViewSwift).not.toContain('NSData(contentsOf')
  })

  it('Swift draws the placeholder with the file name and reports a failure once', () => {
    expect(renderTreeViewSwift).toContain('Text("unsupported: image \\(')
    expect(renderTreeViewSwift).toContain('(src as NSString).lastPathComponent')
    expect(renderTreeViewSwift).toContain('if failures.contains(src) { return nil }')
    expect(renderTreeViewSwift).toContain('print("[wear] image')
    expect(renderTreeViewSwift).toContain('.accessibilityHidden(true)')
    expect(renderTreeViewSwift).toContain('.accessibilityLabel(alt)')
  })

  it('Kotlin validates with the schema rule, as a whole-string match, before opening an asset', () => {
    const model = renderModelKt('com.example.app')
    const rule = JSON.stringify(IMAGE_SRC_PATTERN).replace(/\$/g, '\\$')
    expect(model).toContain(`Regex(${rule})`)
    expect(model).toContain('fun isValid(src: String): Boolean = rule.matches(src)')

    const screen = renderTreeScreenKt('com.example.app')
    const validation = screen.indexOf('if (!ImageSource.isValid(src))')
    const open = screen.indexOf('assets.open(path)')
    expect(validation).toBeGreaterThan(-1)
    expect(open).toBeGreaterThan(validation)
    expect(screen.match(/assets\.open\(/g)).toHaveLength(2)
  })

  it('Kotlin downsamples, caches by source, clips, and draws the placeholder once logged', () => {
    const screen = renderTreeScreenKt('com.example.app')
    expect(screen).toContain('inSampleSize = sample')
    expect(screen).toContain('if (src in failed) return null')
    expect(screen).toContain('decoded[src] = bitmap.asImageBitmap()')
    expect(screen).toContain(
      'WearLogPolicy.image(debuggable, src, problem)?.let { android.util.Log.e("wear", it) }',
    )
    expect(screen).toContain('"unsupported: image " + node.src.substringAfterLast(\'/\')')
    expect(screen).toContain('contentDescription = node.alt')
    expect(screen).toContain('.clip(RoundedCornerShape(')
    expect(screen).toContain('ContentScale.Crop')
    expect(screen).toContain('ContentScale.FillWidth')
    expect(screen).not.toMatch(/import (coil|com\.bumptech|com\.squareup\.picasso)/)
  })

  it('the generated JVM tests run the same accepted and rejected table', () => {
    const tests = renderTreeParseTestKt('com.example.app') + renderTreeCasesKt('com.example.app')
    expect(tests).toContain('fun imageSourceRuleAcceptsOnlyBundledPaths()')
    expect(tests).toContain('ImageSource.isValid(src)')
    expect(tests).toContain('"assets/a.png",')
    expect(tests).toContain('"assets/../a.png",')
    expect(tests).toContain('"assets/%2e%2e/a.png",')
    expect(tests).toContain('"assets/a.png\\n",')
    expect(tests).toContain('"assets/caf\\u00e9.png",')
    expect(tests).toContain('fun imagePropsAreOptionalAndItsSourceIsNotCheckedByTheParser()')
    expect(tests).toContain('"type": "image"')
  })

  it('each shell decodes the image node and needs no image-loading library', () => {
    expect(renderModelKt('x')).toContain('"image" -> BodyNode.Image(')
  })
})

interface Reply {
  status: number
  headers: http.IncomingHttpHeaders
  body: Buffer
}

/** The path is sent exactly as written: Node does not fold dot segments. */
const fetchRaw = (
  server: DevServer,
  rawPath: string,
  init: { method?: string; headers?: Record<string, string> } = {},
): Promise<Reply> =>
  new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: server.port,
        path: rawPath,
        method: init.method ?? 'GET',
        headers: init.headers,
        agent: false,
      },
      res => {
        const chunks: Buffer[] = []
        res.on('data', chunk => chunks.push(chunk))
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        )
      },
    )
    req.on('error', reject)
    req.end()
  })

describe('the dev server image route', () => {
  let dir: string
  let server: DevServer
  const route = '/__wear/assets/'
  const routePng = png(6, 5, 0x44)
  const photoJpg = jpeg(48)

  beforeEach(async () => {
    dir = makeProject()
    put(dir, 'route.png', routePng)
    put(dir, 'deep/er/photo.JPEG', photoJpg)
    put(dir, 'fake.png', 'not a png')
    put(dir, 'mismatch.jpg', routePng)
    put(dir, 'big.jpg', Buffer.concat([jpeg(), Buffer.alloc(MAX_IMAGE_BYTES)]))
    fs.writeFileSync(path.join(dir, 'secret.png'), png(2, 2, 0x01))
    fs.mkdirSync(path.join(dir, 'outside'))
    fs.writeFileSync(path.join(dir, 'outside/other.png'), png(3, 3, 0x02))
    fs.symlinkSync(path.join(dir, 'secret.png'), path.join(dir, 'app/assets/link.png'))
    fs.symlinkSync(path.join(dir, 'outside'), path.join(dir, 'app/assets/linked'))
    fs.symlinkSync(
      path.join(dir, 'app/assets/route.png'),
      path.join(dir, 'app/assets/inside-link.png'),
    )
    server = await startDevServer(dir, {
      port: 0,
      previewEntry: PREVIEW_ENTRY,
      devtoolsDir: path.join(os.tmpdir(), 'wear-assets-no-devtools'),
      log: () => undefined,
    })
  }, WAIT)

  afterEach(async () => {
    await server.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('serves a PNG and a JPEG with their bytes, content type and security headers', async () => {
    const first = await fetchRaw(server, `${route}route.png`)
    expect(first.status).toBe(200)
    expect(first.headers['content-type']).toBe('image/png')
    expect(first.headers['content-length']).toBe(String(routePng.length))
    expect(first.headers['x-content-type-options']).toBe('nosniff')
    expect(first.headers['cache-control']).toBe('no-store')
    expect(first.body.equals(routePng)).toBe(true)

    const jpg = await fetchRaw(server, `${route}deep/er/photo.JPEG`)
    expect(jpg.status).toBe(200)
    expect(jpg.headers['content-type']).toBe('image/jpeg')
    expect(jpg.body.equals(photoJpg)).toBe(true)
  })

  it('ignores a query string and serves a link that stays inside the folder', async () => {
    expect((await fetchRaw(server, `${route}route.png?v=2`)).status).toBe(200)
    expect((await fetchRaw(server, `${route}inside-link.png`)).status).toBe(200)
  })

  it.each([
    ['a parent segment', `${route}../app.js`],
    ['a parent segment between names', `${route}deep/../route.png`],
    ['a parent segment out of the folder', `${route}../../secret.png`],
    ['an encoded parent segment', `${route}%2e%2e/secret.png`],
    ['an upper-case encoded parent', `${route}%2E%2E/secret.png`],
    ['an encoded slash', `${route}deep%2fer%2fphoto.JPEG`],
    ['an encoded name', `${route}route%2epng`],
    ['a backslash', `${route}deep\\er\\photo.JPEG`],
    ['an encoded backslash', `${route}deep%5Cer%5Cphoto.JPEG`],
    ['an empty segment', `${route}deep//er/photo.JPEG`],
    ['an absolute path', `${route}/etc/passwd.png`],
    ['a current-directory segment', `${route}./route.png`],
    ['another extension', `${route}route.gif`],
    ['no extension', `${route}route`],
    ['the folder itself', route],
    ['a folder', `${route}deep/`],
    ['a folder named like a file', `${route}deep/er`],
    ['a null byte', `${route}route.png%00.png`],
    ['a missing file', `${route}missing.png`],
  ])('answers 404 for %s', async (_label, rawPath) => {
    const res = await fetchRaw(server, rawPath)
    expect(res.status).toBe(404)
    expect(res.headers['content-type']).toBe('text/plain; charset=utf-8')
    expect(res.body.toString()).toBe('Not found\n')
  })

  it('does not serve the app bundle for a traversal that ends at another route', async () => {
    const res = await fetchRaw(server, `${route}../app.js`)
    expect(res.status).toBe(404)
    expect(res.body.toString()).not.toContain('sourceMappingURL')
  })

  it('answers 404 for a file that is not what its extension says, or is too large', async () => {
    expect((await fetchRaw(server, `${route}fake.png`)).status).toBe(404)
    expect((await fetchRaw(server, `${route}mismatch.jpg`)).status).toBe(404)
    expect((await fetchRaw(server, `${route}big.jpg`)).status).toBe(404)
  })

  it('does not serve a file outside the folder reached through a symbolic link', async () => {
    const file = await fetchRaw(server, `${route}link.png`)
    expect(file.status).toBe(404)
    const folder = await fetchRaw(server, `${route}linked/other.png`)
    expect(folder.status).toBe(404)
  })

  it('does not list a directory', async () => {
    for (const target of [`${route}deep`, `${route}deep/`, `${route}deep/er/`, `${route}.`]) {
      const res = await fetchRaw(server, target)
      expect(res.status).toBe(404)
      expect(res.body.toString()).not.toContain('photo')
    }
  })

  it('runs the same request checks as the other routes', async () => {
    const target = `${route}route.png`
    const host = await fetchRaw(server, target, { headers: { Host: 'evil.example' } })
    expect(host.status).toBe(403)
    const wrongPort = await fetchRaw(server, target, { headers: { Host: 'localhost:1' } })
    expect(wrongPort.status).toBe(403)
    const named = await fetchRaw(server, target, { headers: { Host: `localhost:${server.port}` } })
    expect(named.status).toBe(200)
    for (const site of ['cross-site', 'same-site']) {
      const res = await fetchRaw(server, target, { headers: { 'Sec-Fetch-Site': site } })
      expect(res.status).toBe(403)
    }
    for (const site of ['same-origin', 'none']) {
      const res = await fetchRaw(server, target, { headers: { 'Sec-Fetch-Site': site } })
      expect(res.status).toBe(200)
    }
    for (const method of ['PUT', 'DELETE', 'HEAD', 'OPTIONS']) {
      expect((await fetchRaw(server, target, { method })).status).toBe(405)
    }
    // POST has no image route.
    expect((await fetchRaw(server, target, { method: 'POST' })).status).toBe(404)
  })

  it('gives the page the base the preview prepends to a source', async () => {
    const page = await fetchRaw(server, '/')
    expect(page.body.toString()).toContain('"assetBase":"/__wear/"')
  })

  it(
    'serves the files of a project whose app directory is not "app"',
    async () => {
      await server.close()
      const other = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-assets-dir-'))
      initProject({ projectDir: other, appName: 'Other', appId: 'com.example.other' })
      const config = JSON.parse(fs.readFileSync(path.join(other, 'wear.config.json'), 'utf8'))
      config.appDir = 'src'
      fs.writeFileSync(path.join(other, 'wear.config.json'), JSON.stringify(config))
      fs.mkdirSync(path.join(other, 'src/assets'), { recursive: true })
      fs.writeFileSync(path.join(other, 'src/app.js'), 'console.log(1)\n')
      fs.writeFileSync(path.join(other, 'src/assets/x.png'), png(2, 2))
      server = await startDevServer(other, {
        port: 0,
        previewEntry: PREVIEW_ENTRY,
        devtoolsDir: path.join(os.tmpdir(), 'wear-assets-no-devtools'),
        log: () => undefined,
      })
      expect((await fetchRaw(server, `${route}x.png`)).status).toBe(200)
      await server.close()
      fs.rmSync(other, { recursive: true, force: true })
      server = await startDevServer(dir, {
        port: 0,
        previewEntry: PREVIEW_ENTRY,
        devtoolsDir: path.join(os.tmpdir(), 'wear-assets-no-devtools'),
        log: () => undefined,
      })
    },
    WAIT * 2,
  )
})
