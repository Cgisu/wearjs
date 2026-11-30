/**
 * The icon set as the native shells draw it: semantic name, SF Symbol (watchOS)
 * and Material icon (Wear OS). The CLI does not depend on @wearjs/ui, so this
 * is a copy of `ICONS` from `@wearjs/ui/schema`; `icons.spec.ts` fails when the
 * two differ, and when a generated shell lacks a branch for a name.
 *
 * - SF Symbols: only names from the 2019 and 2020 releases, which exist on the
 *   shell's watchOS 9 deployment target
 *   (developer.apple.com/design/human-interface-guidelines/sf-symbols).
 * - Material: only icons of `androidx.compose.material:material-icons-core`,
 *   written relative to `androidx.compose.material.icons`
 *   (developer.android.com/jetpack/androidx/releases/compose-material).
 */
export const NATIVE_ICONS: ReadonlyArray<readonly [name: string, sf: string, material: string]> = [
  ['heart', 'heart.fill', 'Filled.Favorite'],
  ['heart-outline', 'heart', 'Filled.FavoriteBorder'],
  ['play', 'play.fill', 'Filled.PlayArrow'],
  ['check', 'checkmark', 'Filled.Check'],
  ['check-circle', 'checkmark.circle.fill', 'Filled.CheckCircle'],
  ['close', 'xmark', 'Filled.Close'],
  ['plus', 'plus', 'Filled.Add'],
  ['settings', 'gearshape.fill', 'Filled.Settings'],
  ['bell', 'bell.fill', 'Filled.Notifications'],
  ['location', 'location.fill', 'Filled.LocationOn'],
  ['star', 'star.fill', 'Filled.Star'],
  ['star-outline', 'star', 'Outlined.Star'],
  ['phone', 'phone.fill', 'Filled.Phone'],
  ['mail', 'envelope.fill', 'Filled.Email'],
  ['chevron-right', 'chevron.right', 'AutoMirrored.Filled.KeyboardArrowRight'],
  ['chevron-left', 'chevron.left', 'AutoMirrored.Filled.KeyboardArrowLeft'],
  ['chevron-up', 'chevron.up', 'Filled.KeyboardArrowUp'],
  ['chevron-down', 'chevron.down', 'Filled.KeyboardArrowDown'],
  ['info', 'info.circle.fill', 'Filled.Info'],
  ['warning', 'exclamationmark.triangle.fill', 'Filled.Warning'],
  ['refresh', 'arrow.clockwise', 'Filled.Refresh'],
  ['share', 'square.and.arrow.up', 'Filled.Share'],
  ['search', 'magnifyingglass', 'Filled.Search'],
  ['person', 'person.fill', 'Filled.Person'],
  ['home', 'house.fill', 'Filled.Home'],
  ['calendar', 'calendar', 'Filled.DateRange'],
  ['lock', 'lock.fill', 'Filled.Lock'],
  ['send', 'paperplane.fill', 'AutoMirrored.Filled.Send'],
  ['delete', 'trash.fill', 'Filled.Delete'],
  ['edit', 'pencil', 'Filled.Edit'],
  ['list', 'list.bullet', 'AutoMirrored.Filled.List'],
  ['menu', 'line.horizontal.3', 'Filled.Menu'],
  ['cart', 'cart.fill', 'Filled.ShoppingCart'],
  ['thumb-up', 'hand.thumbsup.fill', 'Filled.ThumbUp'],
]

/** `case "<name>": return "<symbol>"` lines of the Swift lookup. */
export const swiftSymbolCases = NATIVE_ICONS.map(
  ([name, sf]) => `    case "${name}": return "${sf}"`,
).join('\n')

const simpleName = (material: string): string => material.slice(material.lastIndexOf('.') + 1)

/** Simple names shared by more than one icon (`Filled.Star`, `Outlined.Star`). */
const sharedNames = new Set(
  NATIVE_ICONS.map(([, , material]) => simpleName(material)).filter(
    (name, index, all) => all.indexOf(name) !== index,
  ),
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
  ...NATIVE_ICONS.map(([, , material]) => materialImport(material)),
]
  .filter((line, index, all) => all.indexOf(line) === index)
  .sort()
  .map(path => `import ${path}`)
  .join('\n')

/** `"<name>" -> Icons.<Group>.<Icon>` lines of the Kotlin lookup. */
export const kotlinIconCases = NATIVE_ICONS.map(
  ([name, , material]) => `    "${name}" -> Icons.${materialAccessor(material)}`,
).join('\n')
