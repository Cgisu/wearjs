/**
 * The plugin descriptor, `wear-plugin.json` in a plugin package: what the
 * plugin adds to a generated project, as data. The CLI renders the project
 * files (manifest, Gradle scripts, `project.yml`, entitlements, privacy
 * manifest) and the file lists of each shell from it, and derives the
 * capability tables from it. Every field is data; there is no expression
 * language and no verbatim project-file text.
 *
 * A package names its descriptor in its package.json (`"wearjs": { "plugin":
 * "./wear-plugin.json" }`); the native paths the descriptor names (`from`)
 * are relative to the package. `validate.ts` checks a descriptor against these
 * types and the rules they cannot carry. Any object other than a condition
 * may also carry `$comment`, a note for the reader that the CLI ignores.
 */

/** Format of a descriptor. */
export type DescriptorFormat = 1

export interface WearPluginDescriptor {
  /** Location of the JSON Schema, for editors; the CLI ignores it. */
  readonly $schema?: string
  readonly descriptor: DescriptorFormat
  /**
   * The plugin's name on the bridge (`registerPlugin('Health', …)`),
   * /^[A-Z][A-Za-z0-9]{1,39}$/. `Ui` is reserved.
   */
  readonly name: string
  /** At least one; the first is the plugin's own and turns the plugin on. */
  readonly capabilities: readonly CapabilitySpec[]
  readonly config?: readonly ConfigKeySpec[]
  readonly js: JsLinkage
  readonly watchos: WatchosContribution
  readonly wearos: WearosContribution
  /** Values of the configuration the plugin's native sources read, in the generated constants file. */
  readonly constants?: readonly ConstantSpec[]
  /** Findings of `wear doctor`. */
  readonly doctor?: readonly DoctorRule[]
}

/** One value in the generated constants file: `WearGenerated.<Name>.<name>`. */
export interface ConstantSpec {
  /** /^[a-z][A-Za-z0-9]{0,39}$/, unique in the descriptor. */
  readonly name: string
  readonly type: 'boolean' | 'integer' | 'string'
  /** A config key this descriptor declares. */
  readonly from: { readonly config: string }
  /** The value when the key is absent. */
  readonly default?: boolean | number | string
}

export interface DoctorRule {
  /** `<plugin name in kebab case>-<slug>`. */
  readonly id: string
  readonly level: 'problem' | 'warning' | 'note'
  readonly when: When
  readonly message: string
  readonly fix: string
  /** The configuration key the finding points at. */
  readonly path?: string
}

export interface CapabilitySpec {
  /** The reserved key under `capabilities` in `wear.config.json`. */
  readonly key: string
  /** One sentence for the configuration reference. */
  readonly description: string
  /** Value when the configuration does not say. Absent means false. */
  readonly default?: boolean
  /** Other capability keys of this descriptor that this one turns on (push turns notifications on). */
  readonly enables?: readonly string[]
}

export interface ConfigKeySpec {
  /** Dotted path, under `watchos.` or `wearos.`. */
  readonly path: string
  readonly type: 'string' | 'integer' | 'boolean' | 'string[]'
  readonly description: string
  /** ECMAScript, for strings. */
  readonly pattern?: string
  readonly enum?: readonly string[]
  readonly minimum?: number
  readonly default?: string | number | boolean | readonly string[]
  readonly example?: string | number | boolean | readonly string[]
  /**
   * The key must hold a non-blank value when this holds; generating the
   * project of the key's platform stops with `requiredMessage` otherwise.
   * Without `requiredMessage` the check is the CLI's own (health's texts).
   */
  readonly requiredWhen?: When
  readonly requiredMessage?: string
}

/** A condition. Every form is data. */
export type When =
  /** A capability of this descriptor is on. */
  | { readonly capability: string }
  /** A config key of this descriptor is set (to a value other than false), or equals the value. */
  | { readonly config: string; readonly equals?: string | number | boolean }
  /** Wear OS: the target API level is at least this. */
  | { readonly targetSdkAtLeast: number }
  /** A capability of another built-in plugin is on. */
  | { readonly platformCapability: string }
  | { readonly not: When }
  | { readonly all: readonly When[] }
  | { readonly any: readonly When[] }

export interface JsLinkage {
  /** Export of the package entry that is the plugin API (`Health`). */
  readonly api: string
  /** Export that is the development fallback class (`DevHealth`), when the package has one. */
  readonly dev?: string
  /** Export that is the failure table (`HEALTH_FAILURES`). */
  readonly failures?: string
}

export interface NativeFile {
  /** Path inside the plugin, e.g. `native/wearos/WearHealth.kt`. */
  readonly from: string
  readonly when?: When
}

/** A value of the configuration, by dotted path. */
export interface ConfigRef {
  readonly config: string
}

export type PlistValue = boolean | string | readonly string[] | ConfigRef

/** The shell features of watchOS: the companion iPhone app, and the widget extension. */
export const WATCHOS_HOST_FEATURES = ['companionApp', 'widgetExtension'] as const
export type WatchosHostFeature = (typeof WATCHOS_HOST_FEATURES)[number]

/** The shell features of Wear OS. */
export const WEAROS_HOST_FEATURES = [
  'phoneModule',
  'googleServices',
  'backupExclusion',
  'widgetServices',
] as const
export type WearosHostFeature = (typeof WEAROS_HOST_FEATURES)[number]

/** A shell feature the CLI implements, which only a built-in plugin may ask for. */
export type HostFeatureRequest<F extends string> = F | { readonly feature: F; readonly when: When }

export interface WatchosContribution {
  /** Swift type with `static func register(_ runtime: WearRuntime)`. */
  readonly plugin: string
  /** The type also has `static func launch()`, called when the app process starts. */
  readonly launch?: boolean
  /** Copied to `Sources/<basename>`. */
  readonly sources: readonly NativeFile[]
  /** Foundation-only sources that the unit-test target also compiles. */
  readonly testable?: readonly NativeFile[]
  /** Copied to `UnitTests/<basename>`. */
  readonly tests?: readonly NativeFile[]
  readonly infoPlist?: readonly {
    readonly key: string
    readonly value: PlistValue
    readonly when?: When
  }[]
  readonly backgroundModes?: readonly { readonly mode: string | ConfigRef; readonly when?: When }[]
  readonly entitlements?: readonly {
    readonly key: string
    readonly value: boolean | string | readonly string[]
    readonly when?: When
  }[]
  /** Required-reason API use of the plugin's sources. */
  readonly privacy?: readonly {
    readonly category: string
    readonly reasons: readonly string[]
    readonly when?: When
  }[]
  /** Shell features implemented in the CLI. */
  readonly hostFeatures?: readonly HostFeatureRequest<WatchosHostFeature>[]
  /** Lowest deployment target the sources compile for. */
  readonly minimumDeploymentTarget?: string
}

export interface WearosContribution {
  /** Kotlin object with `fun register(runtime: WearRuntime)`, fully qualified. */
  readonly plugin: string
  /** Copied to `app/src/main/java/wearjs/shell/<basename>`. */
  readonly sources: readonly NativeFile[]
  /** Copied to `app/src/test/java/wearjs/shell/<basename>`. */
  readonly tests?: readonly NativeFile[]
  /** `to` is under `app/src/main/res/`. */
  readonly resources?: readonly {
    readonly from: string
    readonly to: string
    readonly when?: When
  }[]
  readonly permissions?: readonly {
    readonly name: string
    readonly maxSdkVersion?: number
    readonly when?: When
    readonly comment?: string
  }[]
  /** `required: true` is the platform default and writes no attribute. */
  readonly features?: readonly {
    readonly name: string
    readonly required: boolean
    readonly when?: When
  }[]
  readonly queries?: readonly { readonly intentAction: string; readonly comment?: string }[]
  readonly components?: readonly ComponentSpec[]
  readonly dependencies?: readonly GradleDependency[]
  /** Maven repositories beyond google() and mavenCentral(); https only. */
  readonly repositories?: readonly { readonly url: string }[]
  /** Prefix of every resource name of a third-party plugin, /^[a-z][a-z0-9]{2,15}_$/. */
  readonly resourcePrefix?: string
  /** Shell features implemented in the CLI. */
  readonly hostFeatures?: readonly HostFeatureRequest<WearosHostFeature>[]
}

export interface ComponentSpec {
  readonly kind: 'service' | 'receiver'
  /** Fully qualified class, declared in one of the plugin's sources. */
  readonly name: string
  readonly exported: boolean
  readonly foregroundServiceType?: string
  readonly intentFilters?: readonly {
    readonly actions: readonly string[]
    readonly data?: {
      readonly scheme: string
      readonly host?: string
      readonly pathPrefix?: string
    }
  }[]
  readonly properties?: readonly { readonly name: string; readonly value: string | ConfigRef }[]
  readonly when?: When
  readonly comment?: string
}

export interface GradleDependency {
  /** `group:artifact:version` with an exact version; a BoM-managed artifact may omit it. */
  readonly notation: string
  /** A bill of materials: rendered as `implementation platform('…')`. */
  readonly platform?: boolean
  readonly when?: When
  readonly comment?: string
}

/**
 * The shell's own entries of the lists that plugins add to, written before
 * any plugin's: the network permission, the watch feature, the boot-time
 * reason of the snapshot's scroll tracker.
 */
export interface ShellDescriptor {
  readonly watchos: Pick<WatchosContribution, 'privacy'>
  readonly wearos: Pick<WearosContribution, 'permissions' | 'features'>
}
