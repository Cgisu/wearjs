import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { deflateRawSync } from 'zlib'
import { crc32 } from './build/crc32'
import { ICON_SIZE, renderIcon } from './build/icon'
import {
  packageExtension,
  readmeBaseUrls,
  resolveVsce,
  stagePackage,
  vsceArguments,
} from './build/package'
import {
  PACKAGED_FILES,
  PLACEHOLDER_PUBLISHER,
  VSIX_SIZE_LIMIT,
  checkVsix,
  marketplaceVersion,
  packagedFiles,
  publisherNote,
  vsixEntryNames,
  zipEntries,
  zipEntry,
} from './build/vsix'

const packageDir = path.resolve(__dirname, '..')
const trackedManifest = fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8')
const manifest = JSON.parse(trackedManifest)

/** A zip file of the given entries, the first one stored and the rest deflated. */
const makeZip = (entries: [string, string][]): Buffer => {
  const locals: Buffer[] = []
  const centrals: Buffer[] = []
  let offset = 0
  entries.forEach(([name, text], index) => {
    const data = Buffer.from(text)
    const method = index === 0 ? 0 : 8
    const body = method === 0 ? data : deflateRawSync(data)
    const nameBytes = Buffer.from(name)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc32(data), 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(method, 10)
    central.writeUInt32LE(crc32(data), 16)
    central.writeUInt32LE(body.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBytes.length, 28)
    central.writeUInt32LE(offset, 42)
    locals.push(local, nameBytes, body)
    centrals.push(central, nameBytes)
    offset += local.length + nameBytes.length + body.length
  })
  const directory = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(directory.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, directory, end])
}

/**
 * A copy of the package with stand-in build output and files that must not be
 * packaged: sources, specs, scripts, the listing kit, tests, a source map, an
 * earlier packaged file and node_modules.
 */
const makePackage = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-vsix-'))
  const write = (file: string, contents: string | Buffer): void => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), contents)
  }
  for (const file of ['package.json', 'README.md', 'LICENSE', '.vscodeignore']) {
    write(file, fs.readFileSync(path.join(packageDir, file)))
  }
  for (const file of fs.readdirSync(path.join(packageDir, 'media', 'walkthrough'))) {
    write(
      `media/walkthrough/${file}`,
      fs.readFileSync(path.join(packageDir, 'media', 'walkthrough', file)),
    )
  }
  write('dist/THIRD_PARTY_NOTICES.txt', 'Third-party notices\n')
  write('dist/extension.js', 'exports.activate = () => {}\n')
  write('dist/extension.js.map', '{}')
  write('dist/icon.png', renderIcon(ICON_SIZE))
  write('dist/inspector/devtools.js', 'void 0\n')
  write('dist/inspector/devtools.css', 'body {}\n')
  write('dist/schemas/wear.config.schema.json', '{}\n')
  write('dist/snippets/wear.json', '{}\n')
  write('dist/wearjs-vscode-0.1.0.vsix', 'an earlier file')
  write('src/extension.ts', 'export {}\n')
  write('src/extension.spec.ts', 'export {}\n')
  write('scripts/build.mjs', '\n')
  write('store/listing.md', '# Listing\n')
  write('test/vscode.ts', 'export {}\n')
  write('tsconfig.json', '{}\n')
  write('.vscode/launch.json', '{}\n')
  write('node_modules/left-pad/index.js', 'module.exports = 1\n')
  return dir
}

describe('the Marketplace version', () => {
  it('writes a pre-release into the minor before its release', () => {
    expect(marketplaceVersion('0.2.0-alpha.2')).toEqual({ version: '0.1.1002', preRelease: true })
    expect(marketplaceVersion('1.2.0-beta.12')).toEqual({ version: '1.1.2012', preRelease: true })
    expect(marketplaceVersion('1.0.0-rc.1')).toEqual({ version: '0.99.3001', preRelease: true })
  })

  it('keeps the order of the versions', () => {
    const versions = [
      '0.1.0',
      '0.2.0-alpha.1',
      '0.2.0-alpha.2',
      '0.2.0',
      '1.0.0-alpha.1',
      '1.0.0-beta.1',
      '1.0.0-rc.1',
      '1.0.0-rc.10',
      '1.0.0',
      '1.0.12',
      '1.1.0-alpha.3',
      '1.1.0-rc.1',
      '1.1.0',
    ].map(version => marketplaceVersion(version).version)
    const sorted = [...versions].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    expect(new Set(versions).size).toBe(versions.length)
    expect(versions).toEqual(sorted)
  })

  it('takes a version without a pre-release tag as it is', () => {
    expect(marketplaceVersion('0.2.0')).toEqual({ version: '0.2.0', preRelease: false })
    expect(marketplaceVersion('1.4.7')).toEqual({ version: '1.4.7', preRelease: false })
  })

  it('refuses a version it has no mapping for', () => {
    for (const version of [
      '0.1.2-alpha.1',
      '0.1.0-alpha',
      '1.0.0-next.1',
      '1.0.0-rc.1000',
      '0.0.0-rc.1',
      '1.0',
      'next',
    ]) {
      expect(() => marketplaceVersion(version)).toThrow(/has no Marketplace version/)
    }
  })

  it('maps the version of package.json', () => {
    expect(marketplaceVersion(manifest.version).version).toMatch(/^\d+\.\d+\.\d+$/)
  })
})

describe('the publisher', () => {
  it('says the file cannot be published while the publisher is the placeholder', () => {
    expect(publisherNote(PLACEHOLDER_PUBLISHER)).toBe(
      'The file cannot be published until package.json has a publisher id in place of publisher-id-not-chosen.',
    )
    expect(publisherNote('chosen-id')).toBeUndefined()
  })
})

describe('the packaged files', () => {
  it('are the manifest, README, LICENSE, the build output and the walkthrough images', () => {
    const all = [
      '.vscode/launch.json',
      '.vscodeignore',
      'LICENSE',
      'README.md',
      'dist/THIRD_PARTY_NOTICES.txt',
      'dist/extension.js',
      'dist/extension.js.map',
      'dist/icon.png',
      'dist/inspector/devtools.css',
      'dist/inspector/devtools.js',
      'dist/schemas/wear.config.schema.json',
      'dist/snippets/wear.json',
      'dist/wearjs-vscode-0.1.1.vsix',
      'media/walkthrough/capability.svg',
      'media/walkthrough/create.svg',
      'media/walkthrough/inspect.svg',
      'media/walkthrough/preview.svg',
      'media/walkthrough/run.svg',
      'package.json',
      'scripts/build.mjs',
      'scripts/package.mjs',
      'src/build/build.ts',
      'src/extension.ts',
      'src/package.spec.ts',
      'store/listing.md',
      'store/listing.spec.ts',
      'test/editor/suite.ts',
      'tsconfig.json',
    ]
    expect(packagedFiles(all)).toEqual(PACKAGED_FILES)
  })

  it('hold every file the manifest points at and every walkthrough image', () => {
    const referenced = [
      manifest.main,
      manifest.icon,
      ...manifest.contributes.jsonValidation.map((item: { url: string }) => item.url),
      ...manifest.contributes.snippets.map((item: { path: string }) => item.path),
      ...manifest.contributes.walkthroughs.flatMap(
        (walkthrough: { steps: { media: { svg: string } }[] }) =>
          walkthrough.steps.map(step => step.media.svg),
      ),
    ].map((file: string) => file.replace(/^\.\//, ''))
    for (const file of referenced) {
      expect(PACKAGED_FILES).toContain(file)
    }
    const media = fs
      .readdirSync(path.join(packageDir, 'media', 'walkthrough'))
      .map(file => `media/walkthrough/${file}`)
    expect(PACKAGED_FILES.filter(file => file.startsWith('media/'))).toEqual(media.sort())
  })

  it('agree with .vscodeignore, which keeps the rest out of a package made in place', () => {
    const ignore = fs.readFileSync(path.join(packageDir, '.vscodeignore'), 'utf8').split('\n')
    for (const pattern of [
      'src/**',
      'test/**',
      'scripts/**',
      'store/**',
      '**/*.map',
      'DEVELOPMENT.md',
    ]) {
      expect(ignore).toContain(pattern)
    }
  })
})

describe('vsce package', () => {
  it('reads the README links of the package folder, not of the repository root', () => {
    expect(readmeBaseUrls(manifest.repository)).toEqual({
      content: 'https://github.com/Cgisu/wearjs/blob/HEAD/packages/vscode-extension',
      images: 'https://github.com/Cgisu/wearjs/raw/HEAD/packages/vscode-extension',
    })
    expect(readmeBaseUrls('https://github.com/owner/repo')).toEqual({
      content: 'https://github.com/owner/repo/blob/HEAD',
      images: 'https://github.com/owner/repo/raw/HEAD',
    })
    expect(
      readmeBaseUrls({ url: 'git@github.com:owner/repo.git', directory: 'a/b/' })?.content,
    ).toBe('https://github.com/owner/repo/blob/HEAD/a/b')
    expect(readmeBaseUrls({ url: 'https://example.com/repo.git' })).toBeUndefined()
  })

  it('packages without dependencies, into the given file, marked when it is a pre-release', () => {
    const args = vsceArguments({
      file: '/out/x.vsix',
      preRelease: true,
      repository: manifest.repository,
    })
    expect(args.slice(0, 4)).toEqual(['package', '--no-dependencies', '--out', '/out/x.vsix'])
    expect(args).toContain('--pre-release')
    expect(vsceArguments({ file: 'x.vsix', preRelease: false, repository: undefined })).toEqual([
      'package',
      '--no-dependencies',
      '--out',
      'x.vsix',
    ])
  })
})

describe('staging', () => {
  it('copies the packaged files with the Marketplace version and leaves package.json as it is', () => {
    const dir = makePackage()
    const stageDir = path.join(dir, 'node_modules', '.cache', 'stage')
    const staged = stagePackage({ packageDir: dir, stageDir })
    expect(staged.files).toEqual(PACKAGED_FILES)
    expect(staged.preRelease).toBe(marketplaceVersion(manifest.version).preRelease)
    const copy = JSON.parse(fs.readFileSync(path.join(stageDir, 'package.json'), 'utf8'))
    expect(copy).toEqual({ ...manifest, version: marketplaceVersion(manifest.version).version })
    expect(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).toBe(trackedManifest)
    expect(fs.existsSync(path.join(stageDir, 'src'))).toBe(false)
    expect(fs.existsSync(path.join(stageDir, 'dist', 'extension.js.map'))).toBe(false)
  })

  it('refuses a package that is not built', () => {
    const dir = makePackage()
    fs.rmSync(path.join(dir, 'dist', 'extension.js'))
    expect(() => stagePackage({ packageDir: dir, stageDir: path.join(dir, 'stage') })).toThrow(
      'dist/extension.js missing. Build the extension first: pnpm --filter wearjs-vscode build',
    )
  })

  it('refuses a build output file that is not in the list', () => {
    const dir = makePackage()
    fs.writeFileSync(path.join(dir, 'dist', 'extra.js'), '\n')
    expect(() => stagePackage({ packageDir: dir, stageDir: path.join(dir, 'stage') })).toThrow(
      /dist\/extra\.js would be packaged but are not in the list/,
    )
  })
})

describe('reading a packaged file', () => {
  it('reads the entries of a zip file, stored and deflated', () => {
    const zip = makeZip([
      ['a.txt', 'stored'],
      ['b/c.json', '{"deflated":true}'],
    ])
    expect(zipEntries(zip)).toEqual([
      { name: 'a.txt', size: 6 },
      { name: 'b/c.json', size: 17 },
    ])
    expect(zipEntry(zip, 'a.txt').toString()).toBe('stored')
    expect(zipEntry(zip, 'b/c.json').toString()).toBe('{"deflated":true}')
    expect(() => zipEntry(zip, 'd')).toThrow('the zip file has no entry d')
    expect(() => zipEntries(Buffer.from('not a zip'))).toThrow(/not a zip file/)
  })

  it('refuses a file over the size limit and a file with an entry not in the list', () => {
    expect(() => checkVsix(Buffer.alloc(VSIX_SIZE_LIMIT + 1))).toThrow(/over the limit/)
    const entries = vsixEntryNames(PACKAGED_FILES).map((name): [string, string] => [name, '{}'])
    expect(() => checkVsix(makeZip([...entries, ['extension/src/extension.ts', '']]))).toThrow(
      'the packaged file differs from the expected list: extra extension/src/extension.ts; missing none',
    )
  })
})

describe('packaging with vsce', () => {
  it('writes a .vsix that holds the packaged files and nothing else', async () => {
    const dir = makePackage()
    const result = await packageExtension({
      packageDir: dir,
      stageDir: path.join(dir, 'node_modules', '.cache', 'package'),
      outDir: path.join(dir, 'dist'),
      // The copy has no node_modules of its own.
      vsce: resolveVsce(packageDir),
    })
    const { version, preRelease } = marketplaceVersion(manifest.version)
    expect(result.file).toBe(path.join(dir, 'dist', `wearjs-vscode-${version}.vsix`))
    const summary = checkVsix(fs.readFileSync(result.file))
    expect(summary).toEqual({
      id: `${PLACEHOLDER_PUBLISHER}.wearjs-vscode`,
      version,
      preRelease,
      entries: [
        '[Content_Types].xml',
        'extension.vsixmanifest',
        'extension/LICENSE.txt',
        'extension/dist/THIRD_PARTY_NOTICES.txt',
        'extension/dist/extension.js',
        'extension/dist/icon.png',
        'extension/dist/inspector/devtools.css',
        'extension/dist/inspector/devtools.js',
        'extension/dist/schemas/wear.config.schema.json',
        'extension/dist/snippets/wear.json',
        'extension/media/walkthrough/capability.svg',
        'extension/media/walkthrough/create.svg',
        'extension/media/walkthrough/inspect.svg',
        'extension/media/walkthrough/preview.svg',
        'extension/media/walkthrough/run.svg',
        'extension/package.json',
        'extension/readme.md',
      ],
    })
    // The README's relative links point into the package's folder.
    const readme = zipEntry(fs.readFileSync(result.file), 'extension/readme.md').toString()
    expect(readme).toContain(
      '](https://github.com/Cgisu/wearjs/blob/HEAD/packages/vscode-extension/LICENSE)',
    )
    expect(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).toBe(trackedManifest)
  }, 120_000)
})
