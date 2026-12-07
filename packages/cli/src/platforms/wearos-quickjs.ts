/**
 * The QuickJS engine of a Wear OS project whose configuration chooses it
 * (`wearos.engine: "quickjs"`): the vendored sources and the shim the watchOS
 * shell compiles, a JNI layer, and the Kotlin engine with the interface of
 * the Rhino one (`WearScriptEngine`), so the rest of the shell is the same
 * for each engine. The app module builds the library with CMake and the
 * Android NDK, at the versions pinned here.
 */
import type { GeneratedFile } from './types'
import { readNativeFile, withKotlinPackage } from './native-files'
import { quickjsFiles, wearQuickJsC, wearShimC, wearShimH } from './watchos-shim'
import { SHELL_PACKAGE } from './wearos-kotlin'

/** The NDK the project builds the engine with (`ndkVersion` of the app module). */
export const QUICKJS_NDK_VERSION = '30.0.16248370'

/** The CMake of the Android SDK that builds the engine. */
export const QUICKJS_CMAKE_VERSION = '3.22.1'

/** The ABIs the engine is built for: the watches' and the emulators'. */
export const QUICKJS_ABIS = ['arm64-v8a', 'armeabi-v7a', 'x86_64'] as const

/** The SDK packages a build of a QuickJS project needs, as `sdkmanager` names them. */
export const QUICKJS_SDK_PACKAGES = [
  `ndk;${QUICKJS_NDK_VERSION}`,
  `cmake;${QUICKJS_CMAKE_VERSION}`,
] as const

/** The command that installs them. */
export const QUICKJS_SDK_INSTALL = `sdkmanager ${QUICKJS_SDK_PACKAGES.map(name => `"${name}"`).join(' ')}`

/** The folder of the native sources in the app module. */
export const QUICKJS_CPP_DIR = 'app/src/main/cpp'

/** The engine: the natives of libwearjs.so and `WearScriptEngine` over them. */
export const wearQuickJsEngineKt = (packageName: string = SHELL_PACKAGE): string =>
  withKotlinPackage(readNativeFile('wearos/quickjs/WearEngine.kt'), packageName)

/** The JNI layer between `WearQuickJs` and the shim. */
export const wearJniC = readNativeFile('wearos/quickjs/wear_jni.c')

/** The CMake build of libwearjs.so. */
export const quickjsCMakeLists = readNativeFile('wearos/quickjs/CMakeLists.txt')

/**
 * The native sources of the app module: the CMake build, the JNI layer, the
 * shim as the watchOS shell has it, and the vendored engine as released.
 */
export const quickjsNativeFiles = (): GeneratedFile[] => [
  { path: `${QUICKJS_CPP_DIR}/CMakeLists.txt`, content: quickjsCMakeLists },
  { path: `${QUICKJS_CPP_DIR}/wear_jni.c`, content: wearJniC },
  { path: `${QUICKJS_CPP_DIR}/shim/WearShim.h`, content: wearShimH },
  { path: `${QUICKJS_CPP_DIR}/shim/WearShim.c`, content: wearShimC },
  { path: `${QUICKJS_CPP_DIR}/shim/WearQuickJS.c`, content: wearQuickJsC },
  ...quickjsFiles(`${QUICKJS_CPP_DIR}/quickjs`),
]

/**
 * The lines of the app module's `android` block that build the engine: the
 * pinned NDK, the ABIs, the CMake script, and WEAR_MEASURE for the measure
 * variant, whose recorder reads the engine's heap. At minSdk 30 the
 * libraries are packaged uncompressed and page-aligned
 * (developer.android.com/guide/practices/page-sizes).
 */
export const quickjsGradleAndroid = `  // The QuickJS engine (src/main/cpp), built with the NDK and CMake of the
  // Android SDK: ${QUICKJS_SDK_INSTALL}
  ndkVersion '${QUICKJS_NDK_VERSION}'
  externalNativeBuild {
    cmake {
      path 'src/main/cpp/CMakeLists.txt'
      version '${QUICKJS_CMAKE_VERSION}'
    }
  }
`

/** The lines of `defaultConfig` that build the engine. */
export const quickjsGradleDefaultConfig = `    ndk {
      abiFilters ${QUICKJS_ABIS.map(abi => `'${abi}'`).join(', ')}
    }
    externalNativeBuild {
      cmake {
        // The engine is C and uses no C++ library.
        arguments '-DANDROID_STL=none'
      }
    }
`

/** The lines of the measure build type that build the engine. */
export const quickjsGradleMeasure = `      externalNativeBuild {
        cmake {
          cFlags '-DWEAR_MEASURE'
        }
      }
`

/** The keep rules of the QuickJS engine in `app/proguard-rules.pro`. */
export const quickjsShrinkRules = `# Keep rules of the QuickJS engine. The JNI layer (src/main/cpp/wear_jni.c)
# finds wearjs.shell.WearQuickJs by name, registers its natives by name, and
# calls its host method by name.
-keep class wearjs.shell.WearQuickJs { *; }
`
