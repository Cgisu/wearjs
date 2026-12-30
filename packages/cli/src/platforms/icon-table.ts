/**
 * The icon set as the native shells draw it: semantic name, SF Symbol (watchOS)
 * and either a Material icon or path data (Wear OS). The CLI does not depend on
 * @wearjs/ui, so this is a copy of `ICONS` from `@wearjs/ui/schema`;
 * `icons.spec.ts` fails when the two differ, and when a generated shell lacks a
 * branch for a name.
 *
 * - SF Symbols: plain names from the 2019 and 2020 releases, plus `figure.run`
 *   (2022, watchOS 9.0; the shell's deployment target is 10.0)
 *   (developer.apple.com/design/human-interface-guidelines/sf-symbols).
 * - Material: only icons of `androidx.compose.material:material-icons-core`,
 *   written relative to `androidx.compose.material.icons`
 *   (developer.android.com/jetpack/androidx/releases/compose-material).
 * - Path: SVG path data on a 24 x 24 view box, drawn for this project from plain
 *   geometric constructions (not taken from any icon set), restricted to the
 *   absolute commands `M L H V C Q A Z`. The shell builds an `ImageVector` from
 *   each with `addPathNodes`
 *   (developer.android.com/reference/kotlin/androidx/compose/ui/graphics/vector/package-summary#addPathNodes(kotlin.String)).
 */
export interface NativeIcon {
  readonly name: string
  readonly sf: string
  /** Material icon of the core artifact; absent when `path` is set. */
  readonly material?: string
  /** SVG path data; absent when `material` is set. */
  readonly path?: string
  readonly fillRule?: 'evenodd'
}

export const NATIVE_ICONS: readonly NativeIcon[] = [
  { name: 'heart', sf: 'heart.fill', material: 'Filled.Favorite' },
  { name: 'heart-outline', sf: 'heart', material: 'Filled.FavoriteBorder' },
  { name: 'play', sf: 'play.fill', material: 'Filled.PlayArrow' },
  { name: 'check', sf: 'checkmark', material: 'Filled.Check' },
  { name: 'check-circle', sf: 'checkmark.circle.fill', material: 'Filled.CheckCircle' },
  { name: 'close', sf: 'xmark', material: 'Filled.Close' },
  { name: 'plus', sf: 'plus', material: 'Filled.Add' },
  { name: 'settings', sf: 'gearshape.fill', material: 'Filled.Settings' },
  { name: 'bell', sf: 'bell.fill', material: 'Filled.Notifications' },
  { name: 'location', sf: 'location.fill', material: 'Filled.LocationOn' },
  { name: 'star', sf: 'star.fill', material: 'Filled.Star' },
  { name: 'star-outline', sf: 'star', material: 'Outlined.Star' },
  { name: 'phone', sf: 'phone.fill', material: 'Filled.Phone' },
  { name: 'mail', sf: 'envelope.fill', material: 'Filled.Email' },
  {
    name: 'chevron-right',
    sf: 'chevron.forward',
    material: 'AutoMirrored.Filled.KeyboardArrowRight',
  },
  {
    name: 'chevron-left',
    sf: 'chevron.backward',
    material: 'AutoMirrored.Filled.KeyboardArrowLeft',
  },
  { name: 'chevron-up', sf: 'chevron.up', material: 'Filled.KeyboardArrowUp' },
  { name: 'chevron-down', sf: 'chevron.down', material: 'Filled.KeyboardArrowDown' },
  { name: 'info', sf: 'info.circle.fill', material: 'Filled.Info' },
  { name: 'warning', sf: 'exclamationmark.triangle.fill', material: 'Filled.Warning' },
  { name: 'refresh', sf: 'arrow.clockwise', material: 'Filled.Refresh' },
  { name: 'share', sf: 'square.and.arrow.up', material: 'Filled.Share' },
  { name: 'search', sf: 'magnifyingglass', material: 'Filled.Search' },
  { name: 'person', sf: 'person.fill', material: 'Filled.Person' },
  { name: 'home', sf: 'house.fill', material: 'Filled.Home' },
  { name: 'calendar', sf: 'calendar', material: 'Filled.DateRange' },
  { name: 'lock', sf: 'lock.fill', material: 'Filled.Lock' },
  { name: 'send', sf: 'paperplane.fill', material: 'AutoMirrored.Filled.Send' },
  { name: 'delete', sf: 'trash.fill', material: 'Filled.Delete' },
  { name: 'edit', sf: 'pencil', material: 'Filled.Edit' },
  { name: 'list', sf: 'list.bullet', material: 'AutoMirrored.Filled.List' },
  { name: 'menu', sf: 'line.horizontal.3', material: 'Filled.Menu' },
  { name: 'cart', sf: 'cart.fill', material: 'Filled.ShoppingCart' },
  { name: 'thumb-up', sf: 'hand.thumbsup.fill', material: 'Filled.ThumbUp' },
  {
    name: 'pause',
    sf: 'pause.fill',
    path: 'M7.5 5H9.5A1 1 0 0 1 10.5 6V18A1 1 0 0 1 9.5 19H7.5A1 1 0 0 1 6.5 18V6A1 1 0 0 1 7.5 5ZM14.5 5H16.5A1 1 0 0 1 17.5 6V18A1 1 0 0 1 16.5 19H14.5A1 1 0 0 1 13.5 18V6A1 1 0 0 1 14.5 5Z',
  },
  {
    name: 'stop',
    sf: 'stop.fill',
    path: 'M8 6H16A2 2 0 0 1 18 8V16A2 2 0 0 1 16 18H8A2 2 0 0 1 6 16V8A2 2 0 0 1 8 6Z',
  },
  {
    name: 'minus',
    sf: 'minus',
    path: 'M6 11H18A1 1 0 0 1 19 12V12A1 1 0 0 1 18 13H6A1 1 0 0 1 5 12V12A1 1 0 0 1 6 11Z',
  },
  {
    name: 'timer',
    sf: 'timer',
    path: 'M4.5 14A7.5 7.5 0 1 1 19.5 14A7.5 7.5 0 1 1 4.5 14ZM6.3 14A5.7 5.7 0 1 1 17.7 14A5.7 5.7 0 1 1 6.3 14ZM9.5 2H14.5V4H9.5ZM11 4H13V6.5H11ZM11.28 13.3L14.58 9.9A1 1 0 0 1 16.02 11.3L12.72 14.7A1 1 0 0 1 11.28 13.3Z',
    fillRule: 'evenodd',
  },
  {
    name: 'flame',
    sf: 'flame.fill',
    path: 'M12 2.5C13 6.5 18 9 18 14.5A6 6 0 0 1 6 14.5C6 11.5 7.5 9.5 8.5 7.5C9 9 9.5 10 10.5 10C10.5 7 11 4.5 12 2.5ZM12 19A2.5 2.5 0 0 1 9.5 16.5C9.5 15 11 14 12 12.5C13 14 14.5 15 14.5 16.5A2.5 2.5 0 0 1 12 19Z',
    fillRule: 'evenodd',
  },
  { name: 'bolt', sf: 'bolt.fill', path: 'M13.5 2.5L5.5 13.5H11L10 21.5L18.5 10H13Z' },
  {
    name: 'walk',
    sf: 'figure.walk',
    path: 'M11.5 4.2A2 2 0 1 1 15.5 4.2A2 2 0 1 1 11.5 4.2ZM14.22 8.49L12.82 14.29A1.25 1.25 0 0 1 10.38 13.71L11.78 7.91A1.25 1.25 0 0 1 14.22 8.49ZM13.68 8.27L16.68 11.07A1 1 0 0 1 15.32 12.53L12.32 9.73A1 1 0 0 1 13.68 8.27ZM15.27 11.12L16.77 9.52A1 1 0 0 1 18.23 10.88L16.73 12.48A1 1 0 0 1 15.27 11.12ZM13.55 9.86L10.75 13.06A1 1 0 0 1 9.25 11.74L12.05 8.54A1 1 0 0 1 13.55 9.86ZM12.58 13.14L15.38 16.34A1.3 1.3 0 0 1 13.42 18.06L10.62 14.86A1.3 1.3 0 0 1 12.58 13.14ZM15.68 17.4L15.08 21.2A1.3 1.3 0 0 1 12.52 20.8L13.12 17A1.3 1.3 0 0 1 15.68 17.4ZM12.82 14.45L11.42 18.25A1.3 1.3 0 0 1 8.98 17.35L10.38 13.55A1.3 1.3 0 0 1 12.82 14.45ZM11.08 18.76L8.48 21.16A1.3 1.3 0 0 1 6.72 19.24L9.32 16.84A1.3 1.3 0 0 1 11.08 18.76Z',
  },
  {
    name: 'run',
    sf: 'figure.run',
    path: 'M13.5 4A2 2 0 1 1 17.5 4A2 2 0 1 1 13.5 4ZM15.13 8.65L12.13 13.85A1.3 1.3 0 0 1 9.87 12.55L12.87 7.35A1.3 1.3 0 0 1 15.13 8.65ZM13.98 7.67L17.88 9.27A1 1 0 0 1 17.12 11.13L13.22 9.53A1 1 0 0 1 13.98 7.67ZM16.79 9.49L18.79 7.49A1 1 0 0 1 20.21 8.91L18.21 10.91A1 1 0 0 1 16.79 9.49ZM13.12 10.19L9.72 10.59A1 1 0 0 1 9.48 8.61L12.88 8.21A1 1 0 0 1 13.12 10.19ZM10.47 10.1L8.87 12.9A1 1 0 0 1 7.13 11.9L8.73 9.1A1 1 0 0 1 10.47 10.1ZM11.61 12.05L15.41 14.05A1.3 1.3 0 0 1 14.19 16.35L10.39 14.35A1.3 1.3 0 0 1 11.61 12.05ZM16.09 15.36L15.49 20.16A1.3 1.3 0 0 1 12.91 19.84L13.51 15.04A1.3 1.3 0 0 1 16.09 15.36ZM11.98 14.06L9.18 17.26A1.3 1.3 0 0 1 7.22 15.54L10.02 12.34A1.3 1.3 0 0 1 11.98 14.06ZM7.85 17.65L4.25 16.65A1.3 1.3 0 0 1 4.95 14.15L8.55 15.15A1.3 1.3 0 0 1 7.85 17.65Z',
  },
  {
    name: 'bike',
    sf: 'bicycle',
    path: 'M1.5 16.5A4.5 4.5 0 1 1 10.5 16.5A4.5 4.5 0 1 1 1.5 16.5ZM3 16.5A3 3 0 1 0 9 16.5A3 3 0 1 0 3 16.5ZM13.5 16.5A4.5 4.5 0 1 1 22.5 16.5A4.5 4.5 0 1 1 13.5 16.5ZM15 16.5A3 3 0 1 0 21 16.5A3 3 0 1 0 15 16.5ZM5.22 16.05L9.22 9.05A0.9 0.9 0 0 1 10.78 9.95L6.78 16.95A0.9 0.9 0 0 1 5.22 16.05ZM10 8.6L16 8.6A0.9 0.9 0 0 1 16 10.4L10 10.4A0.9 0.9 0 0 1 10 8.6ZM16.87 9.25L18.87 16.25A0.9 0.9 0 0 1 17.13 16.75L15.13 9.75A0.9 0.9 0 0 1 16.87 9.25ZM10.87 9.25L12.87 16.25A0.9 0.9 0 0 1 11.13 16.75L9.13 9.75A0.9 0.9 0 0 1 10.87 9.25ZM12 17.4L6 17.4A0.9 0.9 0 0 1 6 15.6L12 15.6A0.9 0.9 0 0 1 12 17.4ZM15.13 9.75L14.13 6.25A0.9 0.9 0 0 1 15.87 5.75L16.87 9.25A0.9 0.9 0 0 1 15.13 9.75ZM15 5.1L18 5.1A0.9 0.9 0 0 1 18 6.9L15 6.9A0.9 0.9 0 0 1 15 5.1ZM8.2 7.3L11.8 7.3A0.9 0.9 0 0 1 11.8 9.1L8.2 9.1A0.9 0.9 0 0 1 8.2 7.3Z',
  },
  {
    name: 'moon',
    sf: 'moon.fill',
    path: 'M9.94 3.64A9 9 0 1 0 19.96 15.58A7.2 7.2 0 0 1 9.94 3.64Z',
  },
  {
    name: 'sun',
    sf: 'sun.max.fill',
    path: 'M7.8 12A4.2 4.2 0 1 1 16.2 12A4.2 4.2 0 1 1 7.8 12ZM19 11L21.2 11A1 1 0 0 1 21.2 13L19 13A1 1 0 0 1 19 11ZM17.66 16.24L19.21 17.8A1 1 0 0 1 17.8 19.21L16.24 17.66A1 1 0 0 1 17.66 16.24ZM13 19L13 21.2A1 1 0 0 1 11 21.2L11 19A1 1 0 0 1 13 19ZM7.76 17.66L6.2 19.21A1 1 0 0 1 4.79 17.8L6.34 16.24A1 1 0 0 1 7.76 17.66ZM5 13L2.8 13A1 1 0 0 1 2.8 11L5 11A1 1 0 0 1 5 13ZM6.34 7.76L4.79 6.2A1 1 0 0 1 6.2 4.79L7.76 6.34A1 1 0 0 1 6.34 7.76ZM11 5L11 2.8A1 1 0 0 1 13 2.8L13 5A1 1 0 0 1 11 5ZM16.24 6.34L17.8 4.79A1 1 0 0 1 19.21 6.2L17.66 7.76A1 1 0 0 1 16.24 6.34Z',
  },
  {
    name: 'cloud',
    sf: 'cloud.fill',
    path: 'M4.5 13.5A4 4 0 1 1 12.5 13.5A4 4 0 1 1 4.5 13.5ZM8.5 10.5A5 5 0 1 1 18.5 10.5A5 5 0 1 1 8.5 10.5ZM14 14.5A3.5 3.5 0 1 1 21 14.5A3.5 3.5 0 1 1 14 14.5ZM8 13L17 13A3.5 3.5 0 0 1 17 20L8 20A3.5 3.5 0 0 1 8 13Z',
  },
  {
    name: 'drop',
    sf: 'drop.fill',
    path: 'M12 3C14 6.5 18.5 10.5 18.5 14.5A6.5 6.5 0 0 1 5.5 14.5C5.5 10.5 10 6.5 12 3Z',
  },
  {
    name: 'music',
    sf: 'music.note',
    path: 'M4 18A3 3 0 1 1 10 18A3 3 0 1 1 4 18ZM13.5 16A3 3 0 1 1 19.5 16A3 3 0 1 1 13.5 16ZM9.4 5H10.4A0.5 0.5 0 0 1 10.9 5.5V17.5A0.5 0.5 0 0 1 10.4 18H9.4A0.5 0.5 0 0 1 8.9 17.5V5.5A0.5 0.5 0 0 1 9.4 5ZM18.9 3H19.9A0.5 0.5 0 0 1 20.4 3.5V15.5A0.5 0.5 0 0 1 19.9 16H18.9A0.5 0.5 0 0 1 18.4 15.5V3.5A0.5 0.5 0 0 1 18.9 3ZM8.9 6L20.4 3.5V7L8.9 9.5Z',
  },
  {
    name: 'battery',
    sf: 'battery.100',
    path: 'M4.5 6.5H17.5A2 2 0 0 1 19.5 8.5V15.5A2 2 0 0 1 17.5 17.5H4.5A2 2 0 0 1 2.5 15.5V8.5A2 2 0 0 1 4.5 6.5ZM4.5 8.3H17.5V15.7H4.5ZM6.2 10H13V14H6.2ZM19.5 10H21.5V14H19.5Z',
    fillRule: 'evenodd',
  },
  {
    name: 'clock',
    sf: 'clock.fill',
    path: 'M2.5 12A9.5 9.5 0 1 1 21.5 12A9.5 9.5 0 1 1 2.5 12ZM4.2 12A7.8 7.8 0 1 1 19.8 12A7.8 7.8 0 1 1 4.2 12ZM11 6.5H13V11H16.5V13H11Z',
    fillRule: 'evenodd',
  },
  {
    name: 'message',
    sf: 'message.fill',
    path: 'M6 4H18A3 3 0 0 1 21 7V14A3 3 0 0 1 18 17H11L6.5 21V17H6A3 3 0 0 1 3 14V7A3 3 0 0 1 6 4ZM7.5 8H16.5V10H7.5ZM7.5 11.5H13.5V13.5H7.5Z',
    fillRule: 'evenodd',
  },
]

/** `case "<name>": return "<symbol>"` lines of the Swift lookup. */
export const swiftSymbolCases = NATIVE_ICONS.map(
  ({ name, sf }) => `    case "${name}": return "${sf}"`,
).join('\n')

/**
 * Names whose Material icon is `AutoMirrored.*`: the glyph follows the layout
 * direction on Wear OS, so it must on watchOS as well.
 */
export const mirroredIconNames = NATIVE_ICONS.filter(({ material }) =>
  material?.startsWith('AutoMirrored.'),
).map(({ name }) => name)

/**
 * Of those, the names whose SF Symbol does not flip by itself: a `.forward` or
 * `.backward` symbol does (developer.apple.com/videos/play/wwdc2022/10107/), the
 * others are flipped with `flipsForRightToLeftLayoutDirection`.
 */
export const flippedByModifierNames = NATIVE_ICONS.filter(
  ({ name, sf }) => mirroredIconNames.includes(name) && !/\.(forward|backward)(\.|$)/.test(sf),
).map(({ name }) => name)

/** Icons drawn from a Material icon of the core artifact. */
const materialIcons = NATIVE_ICONS.filter(
  (icon): icon is NativeIcon & { material: string } => icon.material !== undefined,
)

/** Icons drawn from path data of their own. */
export const pathIcons = NATIVE_ICONS.filter(
  (icon): icon is NativeIcon & { path: string } => icon.path !== undefined,
)

const simpleName = (material: string): string => material.slice(material.lastIndexOf('.') + 1)

/** Simple names shared by more than one icon (`Filled.Star`, `Outlined.Star`). */
const sharedNames = new Set(
  materialIcons
    .map(({ material }) => simpleName(material))
    .filter((name, index, all) => all.indexOf(name) !== index),
)

/**
 * The property a Kotlin file reads an icon through. Two icons of the same name
 * but different groups are imported under distinct aliases, so no two imports
 * compete for one name (`Icons.Outlined.OutlinedStar`).
 */
export const materialAccessor = (material: string): string => {
  const name = simpleName(material)
  if (!sharedNames.has(name)) return material
  const group = material.slice(0, material.length - name.length - 1)
  return `${group}.${group.replace(/\./g, '')}${name}`
}

/** The Kotlin import of a Material icon reference (`Filled.Favorite`), aliased when its name is shared. */
export const materialImport = (material: string): string => {
  const parts = material.split('.')
  const icon = parts.pop() as string
  const path = `androidx.compose.material.icons.${parts.map(part => part.toLowerCase()).join('.')}.${icon}`
  return sharedNames.has(icon) ? `${path} as ${parts.join('')}${icon}` : path
}

/** Sorted, de-duplicated `import` lines for every icon of the table. */
export const kotlinIconImports = [
  'androidx.compose.material.icons.Icons',
  ...materialIcons.map(({ material }) => materialImport(material)),
]
  .filter((line, index, all) => all.indexOf(line) === index)
  .sort()
  .map(path => `import ${path}`)
  .join('\n')

/** The Kotlin property of the generated `WearIcons` object that holds a path icon (`pause` -> `Pause`). */
export const pathIconProperty = (name: string): string =>
  name.replace(/(^|-)([a-z])/g, (_, __, letter: string) => letter.toUpperCase())

/** `"<name>" -> Icons.<Group>.<Icon>` or `"<name>" -> WearIcons.<Property>` lines of the Kotlin lookup. */
export const kotlinIconCases = NATIVE_ICONS.map(({ name, material }) =>
  material === undefined
    ? `    "${name}" -> WearIcons.${pathIconProperty(name)}`
    : `    "${name}" -> Icons.${materialAccessor(material)}`,
).join('\n')

/**
 * `Sources/WearIconTable.swift`: the SF Symbol of each icon name of the table,
 * which the renderer (RenderTreeView.swift) draws.
 */
export const wearIconTableSwift =
  (): string => `/// SF Symbol for a semantic icon name; nil for a name this shell does not know
/// (a newer app on an older shell), which the caller shows as unsupported.
/// Every symbol dates from SF Symbols 4 or earlier, so it exists on watchOS 10
/// (developer.apple.com/design/human-interface-guidelines/sf-symbols).
func symbolName(for icon: String) -> String? {
  switch icon {
${swiftSymbolCases}
  default: return nil
  }
}

/// Whether the symbol of a semantic icon name has a direction and does not flip
/// by itself in a right-to-left layout (the .forward and .backward symbols
/// do), so that the view flips it.
func mirrorsInRightToLeft(_ icon: String) -> Bool {
  switch icon {
  case ${flippedByModifierNames.map(name => `"${name}"`).join(', ')}: return true
  default: return false
  }
}
`

/**
 * `wearjs/shell/WearIconTable.kt`: the vector of each icon name of the table,
 * which the renderer (RenderTreeScreen.kt) draws.
 */
export const wearIconTableKt = (packageName: string): string => `package ${packageName}

${kotlinIconImports}
import androidx.compose.ui.graphics.vector.ImageVector

/**
 * Vector for a semantic icon name (a Material icon, or a path drawn for this project in WearIcons); null for a name this shell does not
 * know (a newer app on an older shell), which the caller shows as unsupported.
 * Every icon comes from androidx.compose.material:material-icons-core, which the
 * project declares itself: compose-material3 publishes it as a runtime-only
 * dependency (developer.android.com/jetpack/androidx/releases/wear-compose).
 */
internal fun iconVector(name: String?): ImageVector? = when (name) {
${kotlinIconCases}
  else -> null
}
`
