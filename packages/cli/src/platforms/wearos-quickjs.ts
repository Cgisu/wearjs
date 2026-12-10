/**
 * The QuickJS engine of a Wear OS project whose configuration chooses it
 * (`wearos.engine: "quickjs"`): the Kotlin engine with the interface of the
 * Rhino one (`WearScriptEngine`), so the rest of the shell is the same for
 * each engine, and the prebuilt native library under `jniLibs`. The CLI ships
 * the library for each ABI (`assets/wearos-engine/`, built by
 * `scripts/build-wearos-engine.mjs` from the vendored sources, the shim of the
 * watchOS shell and the JNI layer) with a provenance file, so building an app
 * needs no NDK and no CMake.
 */
import { createHash } from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import type { GeneratedFile } from './types'
import { readNativeFile, withKotlinPackage } from './native-files'
import { SHELL_PACKAGE } from './wearos-kotlin'

/** The prebuilt libraries and their provenance file, inside the CLI package. */
export const ENGINE_ASSET_DIR = path.join(__dirname, '..', '..', 'assets', 'wearos-engine')

/** The library file name. */
export const ENGINE_LIBRARY = 'libwearjs.so'

/** The script that builds the libraries; the messages that name it say how to rebuild. */
export const ENGINE_BUILD_SCRIPT = 'packages/cli/scripts/build-wearos-engine.mjs'

/** What `provenance.json` records of one library. */
export interface EngineLibraryRecord {
  /** Path below the assets folder, `<abi>/libwearjs.so`. */
  file: string
  bytes: number
  sha256: string
}

/** The provenance file of the prebuilt libraries. */
export interface EngineProvenance {
  script: string
  scriptVersion: number
  ndk: string
  apiLevel: number
  quickjs: string
  /** The upstream archive of that release and its checksum, as PROVENANCE.md records them. */
  quickjsArchive: { url: string; sha256: string }
  /** One hash over the exact source files that went in (QuickJS, shim, JNI layer). */
  sourceHash: string
  sources: string[]
  /** The compile, link and strip flags of each ABI. */
  flags: Record<string, { compile: string[]; link: string[]; strip: string[] }>
  libraries: Record<string, EngineLibraryRecord>
}

let provenanceCache: { text: string; value: EngineProvenance } | undefined

/** The provenance file as shipped, as text and parsed. */
export const engineProvenance = (): { text: string; value: EngineProvenance } => {
  if (provenanceCache === undefined) {
    const text = fs.readFileSync(path.join(ENGINE_ASSET_DIR, 'provenance.json'), 'utf8')
    provenanceCache = { text, value: JSON.parse(text) as EngineProvenance }
  }
  return provenanceCache
}

/** The ABIs the library is built for: the watches' and the emulators'. */
export const quickjsAbis = (): string[] => Object.keys(engineProvenance().value.libraries)

/** The folder of the libraries in the app module. */
export const QUICKJS_JNI_DIR = 'app/src/main/jniLibs'

/** The folder of the provenance file and the license in the app module. */
export const QUICKJS_ENGINE_DIR = 'app/engine'

/** Where the library of an ABI is in the generated project. */
export const quickjsLibraryPath = (abi: string): string =>
  `${QUICKJS_JNI_DIR}/${abi}/${ENGINE_LIBRARY}`

const sha256 = (content: Buffer): string => createHash('sha256').update(content).digest('hex')

/** The engine: the natives of libwearjs.so and `WearScriptEngine` over them. */
export const wearQuickJsEngineKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/quickjs/WearEngine.kt'), packageName)

/**
 * The files the engine adds to the app module: the prebuilt library of each
 * ABI, the provenance file it was built under, and the license of QuickJS.
 */
export const quickjsNativeFiles = (): GeneratedFile[] => [
  ...quickjsAbis().map(abi => ({
    path: quickjsLibraryPath(abi),
    content: fs.readFileSync(
      path.join(ENGINE_ASSET_DIR, engineProvenance().value.libraries[abi].file),
    ),
  })),
  { path: `${QUICKJS_ENGINE_DIR}/provenance.json`, content: engineProvenance().text },
  {
    path: `${QUICKJS_ENGINE_DIR}/quickjs-LICENSE`,
    content: fs.readFileSync(path.join(__dirname, '..', '..', 'assets', 'quickjs', 'LICENSE')),
  },
]

/**
 * The libraries of a generated project that differ from the provenance file,
 * one line each: a missing library, or one whose SHA-256 checksum is not the
 * recorded one. Empty when the project carries the shipped libraries.
 */
export const engineLibraryProblems = (platformDir: string): string[] => {
  const problems: string[] = []
  for (const [abi, record] of Object.entries(engineProvenance().value.libraries)) {
    const file = path.join(platformDir, quickjsLibraryPath(abi))
    if (!fs.existsSync(file)) {
      problems.push(`${quickjsLibraryPath(abi)} is missing`)
    } else if (sha256(fs.readFileSync(file)) !== record.sha256) {
      problems.push(`${quickjsLibraryPath(abi)} does not match the checksum in provenance.json`)
    }
  }
  return problems
}

/**
 * The lines of the app module's `android` block for the engine: the
 * libraries are packaged uncompressed, which keeps them page-aligned in the
 * APK (developer.android.com/guide/practices/page-sizes), and are kept as
 * built, since they are stripped already.
 */
export const quickjsGradleAndroid = `  // The QuickJS engine is the prebuilt library of src/main/jniLibs (see
  // app/engine/provenance.json); the build compiles no native code.
  packaging {
    jniLibs {
      useLegacyPackaging = false
      keepDebugSymbols.add('**/${ENGINE_LIBRARY}')
    }
  }
`

/** The lines of `defaultConfig` for the engine: the ABIs of the libraries. */
export const quickjsGradleDefaultConfig = (): string => `    ndk {
      abiFilters ${quickjsAbis()
        .map(abi => `'${abi}'`)
        .join(', ')}
    }
`

/**
 * The task that every build of the app module runs first (`preBuild`): the
 * libraries under jniLibs must be the ones `app/engine/provenance.json`
 * records, by SHA-256 checksum. It covers a build that does not start from
 * the CLI (`./gradlew`, Android Studio).
 */
export const quickjsGradleVerify = `
// The prebuilt QuickJS libraries must be the ones recorded in
// engine/provenance.json; "wear sync wearos" writes them again.
tasks.register('verifyWearEngine') {
  def provenance = file('engine/provenance.json')
  def libraries = fileTree('src/main/jniLibs') { include '**/${ENGINE_LIBRARY}' }
  inputs.file(provenance)
  inputs.files(libraries)
  doLast {
    def recorded = new groovy.json.JsonSlurper().parse(provenance).libraries
    recorded.each { abi, record ->
      def library = file("src/main/jniLibs/\${abi}/${ENGINE_LIBRARY}")
      if (!library.exists()) {
        throw new GradleException("src/main/jniLibs/\${abi}/${ENGINE_LIBRARY} is missing. Run: wear sync wearos")
      }
      def digest = java.security.MessageDigest.getInstance('SHA-256').digest(library.bytes).encodeHex().toString()
      if (digest != record.sha256) {
        throw new GradleException("src/main/jniLibs/\${abi}/${ENGINE_LIBRARY} does not match the checksum in engine/provenance.json. Run: wear sync wearos")
      }
    }
  }
}
tasks.named('preBuild') { dependsOn 'verifyWearEngine' }
`

/** The keep rules of the QuickJS engine in `app/proguard-rules.pro`. */
export const quickjsShrinkRules = `# Keep rules of the QuickJS engine. The JNI layer of libwearjs.so finds
# wearjs.shell.WearQuickJs by name, registers its natives by name, and calls
# its host method by name.
-keep class wearjs.shell.WearQuickJs { *; }
`
