/* global process, console, Buffer */
// Builds libwearjs.so, the QuickJS engine of a Wear OS shell, for each ABI
// from the vendored QuickJS, the shim of the watchOS shell and the JNI layer,
// with the pinned NDK and fixed flags. The CLI ships the result in
// packages/cli/assets/wearos-engine/ with provenance.json, so building an app
// needs no NDK.
//
// Usage: node packages/cli/scripts/build-wearos-engine.mjs [options]
//   (none)           build into assets/wearos-engine and write provenance.json
//   --check          build into a scratch folder and fail when a checksum
//                    differs from provenance.json (rebuild reproducibility);
//                    with --out, build into that folder and keep it
//   --print-plan     print the plan (versions, flags, source hash) as JSON;
//                    needs no NDK
//   --out <dir>      the output folder (default assets/wearos-engine)
//   --ndk <dir>      the NDK (default: ndk/<pinned version> under
//                    ANDROID_SDK_ROOT, ANDROID_HOME or ~/Library/Android/sdk
//                    and ~/Android/Sdk)
//
// One library serves every variant. It is compiled with WEAR_MEASURE so the
// engine's memory reading exists; only the measure variant of the shell calls
// it (WearMeasure.kt), and it reads memory statistics only.
//
// Bump SCRIPT_VERSION with any change of this script that can change the
// output. The build is deterministic: sources are read by relative path (the
// working directory is packages/cli), -ffile-prefix-map removes the checkout's
// path, and the library is stripped. Its build id is the SHA-1 of the stripped
// file with the id's 20 bytes at zero, written after the strip: an id that the
// linker computes covers the .comment section, which names the build of the
// compiler for each host and which the strip removes.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import { createRequire } from 'node:module'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

export const SCRIPT_VERSION = 2
export const NDK_VERSION = '30.0.16248370'
export const API_LEVEL = 30
export const LIBRARY = 'libwearjs.so'

const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { parseProvenanceMd } = createRequire(import.meta.url)('./engine-currency-checks.cjs')

/** The ABIs and what each needs beyond the shared flags. */
export const ABIS = {
  'arm64-v8a': { target: 'aarch64-linux-android', extra: [] },
  'armeabi-v7a': { target: 'armv7-none-linux-androideabi', extra: ['-march=armv7-a', '-mthumb'] },
  x86_64: { target: 'x86_64-linux-android', extra: [] },
}

/** The files compiled into the library, relative to packages/cli. */
const COMPILED = [
  'assets/quickjs/cutils.c',
  'assets/quickjs/dtoa.c',
  'assets/quickjs/libregexp.c',
  'assets/quickjs/libunicode.c',
  'native/watchos/Sources/WearQuickJS.c',
  'native/watchos/Sources/WearShim.c',
  'native/wearos/quickjs/wear_jni.c',
]

/**
 * The files whose content decides the library: the vendored QuickJS (sources,
 * headers, VERSION), the shim and the JNI layer. Sorted by path.
 */
export const sourceFiles = () => {
  const quickjs = fs
    .readdirSync(path.join(cli, 'assets/quickjs'))
    .filter(name => /\.(c|h)$/.test(name) || name === 'VERSION')
    .map(name => `assets/quickjs/${name}`)
  return [
    ...quickjs,
    'native/watchos/Sources/WearShim.c',
    'native/watchos/Sources/WearShim.h',
    'native/watchos/Sources/WearQuickJS.c',
    'native/wearos/quickjs/wear_jni.c',
  ].sort()
}

const sha256 = content => createHash('sha256').update(content).digest('hex')

/** The GNU build id note of a little-endian ELF file: name size 4, id size 20, NT_GNU_BUILD_ID, "GNU". */
const BUILD_ID_NOTE = Buffer.from('04000000' + '14000000' + '03000000' + '474e5500', 'hex')
const EMPTY_ID = Buffer.alloc(20)

/**
 * Writes the build id into a library linked with an id of 20 zero bytes: the
 * SHA-1 of the file as it is, id at zero. Returns the file with the id.
 */
export const stampBuildId = bytes => {
  const empty = Buffer.concat([BUILD_ID_NOTE, EMPTY_ID])
  const at = bytes.indexOf(empty)
  if (at < 0 || bytes.indexOf(empty, at + 1) >= 0) {
    throw new Error('The library has no single empty GNU build id note.')
  }
  const stamped = Buffer.from(bytes)
  createHash('sha1')
    .update(bytes)
    .digest()
    .copy(stamped, at + BUILD_ID_NOTE.length)
  return stamped
}

/** One hash over the exact files that go in: each path with the hash of its bytes. */
export const sourceHash = () =>
  sha256(
    sourceFiles()
      .map(file => `${file} ${sha256(fs.readFileSync(path.join(cli, file)))}\n`)
      .join(''),
  )

const quickjsVersion = () =>
  fs.readFileSync(path.join(cli, 'assets/quickjs/VERSION'), 'utf8').trim()

/** The upstream archive of the vendored QuickJS, as PROVENANCE.md records it. */
const quickjsArchive = () => {
  const { archive, sha256 } = parseProvenanceMd(
    fs.readFileSync(path.join(cli, 'assets/quickjs/PROVENANCE.md'), 'utf8'),
  )
  return { url: archive, sha256 }
}

const SYSROOT = '$NDK/toolchains/llvm/prebuilt/$HOST/sysroot'

/** The flags of one ABI, with $NDK and $HOST left as placeholders. */
export const flagsFor = abi => {
  const { target, extra } = ABIS[abi]
  const base = [`--target=${target}${API_LEVEL}`, `--sysroot=${SYSROOT}`]
  return {
    compile: [
      ...base,
      `-DCONFIG_VERSION="${quickjsVersion()}"`,
      '-D_GNU_SOURCE',
      '-DANDROID',
      '-DNDEBUG',
      '-DWEAR_MEASURE',
      '-D_FORTIFY_SOURCE=2',
      '-Os',
      '-fPIC',
      '-ffunction-sections',
      '-fdata-sections',
      '-funwind-tables',
      '-fstack-protector-strong',
      '-fvisibility=hidden',
      '-no-canonical-prefixes',
      '-ffile-prefix-map=$SRC=.',
      '-ffile-prefix-map=$NDK=/ndk',
      '-Wformat',
      '-Werror=format-security',
      '-Wno-sign-compare',
      '-Wno-unused-parameter',
      '-Wno-implicit-fallthrough',
      ...extra,
      '-Iassets/quickjs',
      '-Inative/watchos/Sources',
    ],
    link: [
      '-shared',
      '-nostdlib++',
      `-Wl,-soname,${LIBRARY}`,
      `-Wl,--build-id=0x${EMPTY_ID.toString('hex')}`,
      '-Wl,--gc-sections',
      '-Wl,--exclude-libs,ALL',
      '-Wl,--no-undefined',
      '-Wl,--no-undefined-version',
      '-Wl,--fatal-warnings',
      '-Wl,-z,max-page-size=16384',
      '-Qunused-arguments',
      '-latomic',
      '-lm',
    ],
    strip: ['--strip-unneeded', '--remove-section=.comment'],
  }
}

/** The plan without the libraries: what provenance.json records besides checksums. */
export const plan = () => ({
  script: 'packages/cli/scripts/build-wearos-engine.mjs',
  scriptVersion: SCRIPT_VERSION,
  ndk: NDK_VERSION,
  apiLevel: API_LEVEL,
  quickjs: quickjsVersion(),
  quickjsArchive: quickjsArchive(),
  sourceHash: sourceHash(),
  sources: sourceFiles(),
  flags: Object.fromEntries(Object.keys(ABIS).map(abi => [abi, flagsFor(abi)])),
})

const findNdk = explicit => {
  const roots = [
    process.env.ANDROID_SDK_ROOT,
    process.env.ANDROID_HOME,
    path.join(os.homedir(), 'Library/Android/sdk'),
    path.join(os.homedir(), 'Android/Sdk'),
  ].filter(Boolean)
  const candidates = explicit ? [explicit] : roots.map(root => path.join(root, 'ndk', NDK_VERSION))
  for (const dir of candidates) {
    const properties = path.join(dir, 'source.properties')
    if (!fs.existsSync(properties)) continue
    const revision = /^Pkg\.Revision\s*=\s*(\S+)/m.exec(fs.readFileSync(properties, 'utf8'))?.[1]
    if (revision !== NDK_VERSION) {
      throw new Error(`${dir} is NDK ${revision}; this script is pinned to ${NDK_VERSION}.`)
    }
    return dir
  }
  throw new Error(
    `NDK ${NDK_VERSION} not found. Install it with: sdkmanager "ndk;${NDK_VERSION}" (or pass --ndk <dir>).`,
  )
}

const hostTag = () => {
  if (process.platform === 'darwin') return 'darwin-x86_64'
  if (process.platform === 'linux') return 'linux-x86_64'
  throw new Error(`The NDK has no build for ${process.platform}.`)
}

const resolveFlags = (flags, ndk, host) =>
  flags.map(flag => flag.replaceAll('$NDK', ndk).replaceAll('$HOST', host).replaceAll('$SRC', cli))

/** Builds one ABI into `outDir/<abi>/libwearjs.so`; returns its checksum and size. */
const buildAbi = (abi, ndk, outDir) => {
  const host = hostTag()
  const bin = path.join(ndk, 'toolchains/llvm/prebuilt', host, 'bin')
  const flags = flagsFor(abi)
  const folder = path.join(outDir, abi)
  fs.mkdirSync(folder, { recursive: true })
  const library = path.join(folder, LIBRARY)
  const objects = fs.mkdtempSync(path.join(os.tmpdir(), 'wearjs-engine-'))
  try {
    // One invocation compiles and links; the temporary objects are not named in the output.
    execFileSync(
      path.join(bin, 'clang'),
      [
        ...resolveFlags(flags.compile, ndk, host),
        ...COMPILED,
        ...resolveFlags(flags.link, ndk, host),
        '-o',
        library,
      ],
      { cwd: cli, stdio: 'inherit', env: { ...process.env, TMPDIR: objects, ZERO_AR_DATE: '1' } },
    )
    execFileSync(path.join(bin, 'llvm-strip'), [...flags.strip, library], { stdio: 'inherit' })
    fs.writeFileSync(library, stampBuildId(fs.readFileSync(library)))
  } finally {
    fs.rmSync(objects, { recursive: true, force: true })
  }
  const bytes = fs.readFileSync(library)
  return { file: `${abi}/${LIBRARY}`, bytes: bytes.length, sha256: sha256(bytes) }
}

const args = process.argv.slice(2)
const flag = name => {
  const at = args.indexOf(`--${name}`)
  return at >= 0 ? args[at + 1] : undefined
}
const has = name => args.includes(`--${name}`)

const main = () => {
  if (has('print-plan')) {
    console.log(JSON.stringify(plan(), null, 2))
    return
  }
  const check = has('check')
  const provenanceFile = path.join(cli, 'assets/wearos-engine/provenance.json')
  const ndk = findNdk(flag('ndk'))
  const keep = flag('out') !== undefined
  const outDir =
    check && !keep
      ? fs.mkdtempSync(path.join(os.tmpdir(), 'wearjs-engine-out-'))
      : path.resolve(flag('out') ?? path.join(cli, 'assets/wearos-engine'))
  try {
    const libraries = {}
    for (const abi of Object.keys(ABIS)) libraries[abi] = buildAbi(abi, ndk, outDir)
    if (check) {
      const recorded = JSON.parse(fs.readFileSync(provenanceFile, 'utf8'))
      const failures = []
      for (const [abi, built] of Object.entries(libraries)) {
        const expected = recorded.libraries?.[abi]?.sha256
        if (expected !== built.sha256) {
          failures.push(`${abi}: built ${built.sha256}, provenance.json has ${expected}`)
        }
      }
      if (failures.length > 0) {
        console.error(
          `The rebuilt libraries differ from provenance.json:\n  ${failures.join('\n  ')}`,
        )
        process.exitCode = 1
        return
      }
      console.log('The rebuilt libraries match provenance.json:')
      for (const [abi, built] of Object.entries(libraries)) console.log(`  ${abi} ${built.sha256}`)
      return
    }
    const provenance = { ...plan(), libraries }
    fs.writeFileSync(
      path.join(outDir, 'provenance.json'),
      `${JSON.stringify(provenance, null, 2)}\n`,
    )
    for (const [abi, built] of Object.entries(libraries)) {
      console.log(`${abi} ${built.bytes} bytes ${built.sha256}`)
    }
  } finally {
    if (check && !keep) fs.rmSync(outDir, { recursive: true, force: true })
  }
}

// Import this file for the plan; run it for a build.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  }
}
