import { execFileSync } from 'child_process'
import { createHash } from 'crypto'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { getPlatformDefinition } from './platforms'
import { readNativeFile } from './platforms/native-files'
import {
  ENGINE_ASSET_DIR,
  ENGINE_BUILD_SCRIPT,
  ENGINE_LIBRARY,
  engineLibraryProblems,
  engineProvenance,
  quickjsAbis,
  quickjsLibraryPath,
} from './platforms/wearos-quickjs'
import type { EngineProvenance } from './platforms/wearos-quickjs'
import { gradleSteps } from './platforms/wearos'

/**
 * The prebuilt Wear OS engine: libwearjs.so for each ABI, built by
 * scripts/build-wearos-engine.mjs with the pinned NDK and shipped in
 * assets/wearos-engine with provenance.json. None of this needs the NDK; the
 * rebuild itself is checked by `build-wearos-engine.mjs --check` (CI).
 */

const CLI = path.join(__dirname, '..')
const SCRIPT = path.join(CLI, 'scripts', 'build-wearos-engine.mjs')
const sha256 = (content: Buffer | string): string =>
  createHash('sha256').update(content).digest('hex')
const provenance = (): EngineProvenance => engineProvenance().value
const library = (abi: string): Buffer =>
  fs.readFileSync(path.join(ENGINE_ASSET_DIR, abi, ENGINE_LIBRARY))

/** The plan the script computes from the current sources, without an NDK. */
const currentPlan = (): Omit<EngineProvenance, 'libraries'> =>
  JSON.parse(execFileSync(process.execPath, [SCRIPT, '--print-plan'], { encoding: 'utf8' }))

const ABIS = ['arm64-v8a', 'armeabi-v7a', 'x86_64']
const MACHINES: Record<string, number> = { 'arm64-v8a': 183, 'armeabi-v7a': 40, x86_64: 62 }

interface Segment {
  type: number
  offset: number
  vaddr: number
  align: number
}

/** The program headers of an ELF file, read from its bytes. */
const programHeaders = (
  file: Buffer,
): { bits: 32 | 64; machine: number; segments: Segment[]; sections: string[] } => {
  expect(file.subarray(0, 4).toString('latin1')).toBe('\u007fELF')
  const bits = file[4] === 2 ? 64 : 32
  expect(file[5]).toBe(1) // little endian
  const machine = file.readUInt16LE(18)
  const read = (at: number, size: 4 | 8): number =>
    size === 4 ? file.readUInt32LE(at) : Number(file.readBigUInt64LE(at))
  const word = bits === 64 ? 8 : 4
  const phoff = read(bits === 64 ? 32 : 28, word)
  const phentsize = file.readUInt16LE(bits === 64 ? 54 : 42)
  const phnum = file.readUInt16LE(bits === 64 ? 56 : 44)
  const segments: Segment[] = []
  for (let index = 0; index < phnum; index++) {
    const at = phoff + index * phentsize
    segments.push(
      bits === 64
        ? {
            type: file.readUInt32LE(at),
            offset: read(at + 8, 8),
            vaddr: read(at + 16, 8),
            align: read(at + 48, 8),
          }
        : {
            type: file.readUInt32LE(at),
            offset: read(at + 4, 4),
            vaddr: read(at + 8, 4),
            align: read(at + 28, 4),
          },
    )
  }
  // Section names, to see what the strip left.
  const shoff = read(bits === 64 ? 40 : 32, word)
  const shentsize = file.readUInt16LE(bits === 64 ? 58 : 46)
  const shnum = file.readUInt16LE(bits === 64 ? 60 : 48)
  const shstrndx = file.readUInt16LE(bits === 64 ? 62 : 50)
  const header = (index: number): { name: number; offset: number } => {
    const at = shoff + index * shentsize
    return {
      name: file.readUInt32LE(at),
      offset: read(at + (bits === 64 ? 24 : 16), word),
    }
  }
  const strings = header(shstrndx).offset
  const sections: string[] = []
  for (let index = 0; index < shnum; index++) {
    const start = strings + header(index).name
    sections.push(file.toString('latin1', start, file.indexOf(0, start)))
  }
  return { bits, machine, segments, sections }
}

describe('the prebuilt Wear OS engine', () => {
  it('is shipped for each ABI, and the npm package carries the folder', () => {
    expect(quickjsAbis().sort()).toEqual([...ABIS].sort())
    for (const abi of ABIS) {
      expect(fs.statSync(path.join(ENGINE_ASSET_DIR, abi, ENGINE_LIBRARY)).size).toBeGreaterThan(
        100_000,
      )
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(CLI, 'package.json'), 'utf8'))
    expect(manifest.files).toContain('assets')
  })

  it('has a provenance file that matches the shipped libraries', () => {
    const recorded = provenance()
    expect(recorded.ndk).toBe('30.0.16248370')
    expect(recorded.apiLevel).toBe(30)
    for (const abi of ABIS) {
      const record = recorded.libraries[abi]
      const bytes = library(abi)
      expect(record.file).toBe(`${abi}/${ENGINE_LIBRARY}`)
      expect([abi, record.bytes]).toEqual([abi, bytes.length])
      expect([abi, record.sha256]).toEqual([abi, sha256(bytes)])
      expect(recorded.flags[abi].compile.join(' ')).toContain(`${30}`)
    }
  })

  it('has a source hash that matches the sources it was built from', () => {
    const recorded = provenance()
    const current = currentPlan()
    const stale = (what: string): Error =>
      new Error(
        `${what} changed since libwearjs.so was built. Rebuild the libraries with ` +
          `"node ${ENGINE_BUILD_SCRIPT}" and commit assets/wearos-engine.`,
      )
    if (current.sourceHash !== recorded.sourceHash) {
      throw stale('The QuickJS sources, the shim or wear_jni.c')
    }
    if (JSON.stringify(current.sources) !== JSON.stringify(recorded.sources)) {
      throw stale('The list of source files')
    }
    if (JSON.stringify(current.quickjsArchive) !== JSON.stringify(recorded.quickjsArchive)) {
      throw stale('The QuickJS archive or its checksum in PROVENANCE.md')
    }
    if (current.scriptVersion !== recorded.scriptVersion) throw stale('The version of the script')
    if (current.ndk !== recorded.ndk || current.apiLevel !== recorded.apiLevel) {
      throw stale('The NDK version or the API level')
    }
    if (JSON.stringify(current.flags) !== JSON.stringify(recorded.flags)) {
      throw stale('The compiler or linker flags')
    }
  })

  it('records the source files by path, without a path of the machine', () => {
    const recorded = provenance()
    expect(recorded.sources).toContain('native/wearos/quickjs/wear_jni.c')
    expect(recorded.sources).toContain('native/watchos/Sources/WearShim.c')
    expect(recorded.sources).toContain('assets/quickjs/quickjs.c')
    expect(recorded.sources.some(file => path.isAbsolute(file))).toBe(false)
    expect(engineProvenance().text).not.toMatch(/\/Users\/|\/private\/|\/tmp\//)
  })

  it('has LOAD segments aligned to 16 KB, in a stripped file that names no build path', () => {
    for (const abi of ABIS) {
      const file = library(abi)
      const { bits, machine, segments, sections } = programHeaders(file)
      expect([abi, machine]).toEqual([abi, MACHINES[abi]])
      expect([abi, bits]).toEqual([abi, abi === 'armeabi-v7a' ? 32 : 64])
      const loads = segments.filter(segment => segment.type === 1)
      expect(loads.length).toBeGreaterThan(0)
      for (const load of loads) {
        expect([abi, load.align % 16384]).toEqual([abi, 0])
        expect([abi, load.align]).not.toEqual([abi, 0])
        expect([abi, (load.vaddr - load.offset) % load.align]).toEqual([abi, 0])
      }
      // Stripped: the symbol table and the debug sections are gone.
      expect(sections).not.toContain('.symtab')
      expect(sections).not.toContain('.comment')
      expect(sections.filter(name => name.startsWith('.debug'))).toEqual([])
      // The build ran in this checkout or another one; no path of it is in the binary.
      const text = file.toString('latin1')
      for (const needle of ['/Users/', '/private/', '/home/', CLI, os.tmpdir()]) {
        expect([abi, text.includes(needle)]).toEqual([abi, false])
      }
    }
  })

  it('carries a build id that is the SHA-1 of the stripped file, so the build host does not change it', () => {
    // name size 4, id size 20, NT_GNU_BUILD_ID, "GNU"
    const note = Buffer.from('04000000140000000300000047' + '4e5500', 'hex')
    for (const abi of ABIS) {
      const file = library(abi)
      const at = file.indexOf(note)
      expect([abi, at]).not.toEqual([abi, -1])
      expect([abi, file.indexOf(note, at + 1)]).toEqual([abi, -1])
      const id = file.subarray(at + note.length, at + note.length + 20)
      const empty = Buffer.from(file)
      empty.fill(0, at + note.length, at + note.length + 20)
      expect([abi, id.toString('hex')]).toEqual([
        abi,
        createHash('sha1').update(empty).digest('hex'),
      ])
    }
    // The linker writes an empty id; the script writes the hash after the strip.
    for (const abi of ABIS) {
      expect(provenance().flags[abi].link).toContain(`-Wl,--build-id=0x${'00'.repeat(20)}`)
    }
  })

  it('reads the engine memory in the one library for every variant, and only a measure build calls it', () => {
    // The reading is compiled in (WEAR_MEASURE is a flag of every ABI) ...
    for (const abi of ABIS) {
      expect(provenance().flags[abi].compile).toContain('-DWEAR_MEASURE')
    }
    // ... the JNI layer has no condition of its own ...
    const jni = readNativeFile('wearos/quickjs/wear_jni.c')
    expect(jni).not.toMatch(/#\s*if(n?def)?\s+WEAR_MEASURE/)
    // ... the shim and the engine have one block of their own for it ...
    const guarded = ['WearShim.c', 'WearShim.h', 'WearQuickJS.c']
      .map(file => readNativeFile(`watchos/Sources/${file}`))
      .join('\n')
      .split('\n')
      .filter(line => /^\s*#\s*(if|ifdef|ifndef|elif)\b.*WEAR_MEASURE/.test(line))
    expect(guarded).toEqual(['#ifdef WEAR_MEASURE'])
    // ... which holds the one function, and that function reads the engine's memory statistics and nothing else ...
    const shim = readNativeFile('watchos/Sources/WearShim.c')
    const reading = shim.slice(shim.indexOf('size_t wear_engine_memory_used'))
    const body = reading.slice(0, reading.indexOf('\n}\n'))
    expect(body).toContain('JS_ComputeMemoryUsage(engine->rt, &usage);')
    expect(body).toContain('return (size_t)usage.memory_used_size;')
    expect(body.split('\n')).toHaveLength(5)
    // ... and the recorder that calls it is the measure variant's: the other
    // variants have a stand-in that keeps nothing.
    const stub = readNativeFile('wearos/release/WearMeasure.kt')
    expect(stub).toMatch(/fun engineMemory\(read: \(\(\) -> Long\)\?\) \{\n {2}\}/)
    const recorder = readNativeFile('wearos/measure/WearMeasure.kt')
    expect(recorder).toContain('fun engineMemory(')
  })
})

describe('the engine libraries of a generated project', () => {
  const generated = (): {
    dir: string
    files: { path: string; content: string | Buffer }[]
    ctx: Parameters<typeof gradleSteps>[0]
  } => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-engine-'))
    const ctx = {
      projectDir: dir,
      platformDir: path.join(dir, 'platforms', 'wearos'),
      config: {
        appId: 'com.example.mywatch',
        appName: 'My Watch App',
        appDir: 'app',
        wearos: { engine: 'quickjs' as const },
      },
      plugins: [],
    }
    return { dir, files: getPlatformDefinition('wearos').generate(ctx), ctx }
  }
  const write = (
    platformDir: string,
    files: { path: string; content: string | Buffer }[],
  ): void => {
    for (const file of files) {
      fs.mkdirSync(path.dirname(path.join(platformDir, file.path)), { recursive: true })
      fs.writeFileSync(path.join(platformDir, file.path), file.content)
    }
  }

  it('carries the shipped libraries under jniLibs, the provenance file, and no CMake', () => {
    const { dir, files } = generated()
    try {
      for (const abi of ABIS) {
        const file = files.find(f => f.path === quickjsLibraryPath(abi))
        expect(file?.path).toBe(`app/src/main/jniLibs/${abi}/libwearjs.so`)
        expect(Buffer.compare(file!.content as Buffer, library(abi))).toBe(0)
        expect(file?.scaffold).toBeUndefined()
      }
      const record = files.find(f => f.path === 'app/engine/provenance.json')
      expect(record?.content).toBe(engineProvenance().text)
      const gradle = files.find(f => f.path === 'app/build.gradle')!.content as string
      expect(gradle).not.toMatch(/cmake|externalNativeBuild|ndkVersion|\bcFlags\b/i)
      expect(gradle).toContain('useLegacyPackaging = false')
      expect(files.map(f => f.path).filter(p => /cmake|\/cpp\//i.test(p))).toEqual([])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('stops a build whose library is missing or is not the recorded one', () => {
    const { dir, files, ctx } = generated()
    try {
      write(ctx.platformDir, files)
      expect(engineLibraryProblems(ctx.platformDir)).toEqual([])
      expect(gradleSteps(ctx, ['assembleDebug']).at(-1)?.args).toEqual(['assembleDebug'])

      const changed = path.join(ctx.platformDir, quickjsLibraryPath('x86_64'))
      fs.appendFileSync(changed, 'x')
      fs.rmSync(path.join(ctx.platformDir, quickjsLibraryPath('arm64-v8a')))
      expect(engineLibraryProblems(ctx.platformDir)).toEqual([
        `${quickjsLibraryPath('arm64-v8a')} is missing`,
        `${quickjsLibraryPath('x86_64')} does not match the checksum in provenance.json`,
      ])
      expect(() => gradleSteps(ctx, ['assembleDebug'])).toThrow(
        /not the one that ships with the CLI[\s\S]*arm64-v8a[\s\S]*wear sync wearos/,
      )
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('does not check a Rhino project', () => {
    const { dir, ctx } = generated()
    try {
      const rhino = { ...ctx, config: { ...ctx.config, wearos: { engine: 'rhino' as const } } }
      expect(() => gradleSteps(rhino, ['assembleDebug'])).not.toThrow()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
