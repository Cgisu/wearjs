/**
 * The cross-platform icon set, as data. Each semantic name maps to the glyph
 * each platform draws it with:
 *
 * - `sf`: an SF Symbol name, drawn by `Image(systemName:)` on watchOS
 *   (developer.apple.com/design/human-interface-guidelines/sf-symbols). Only
 *   names introduced with the first SF Symbols releases (2019 and 2020) are
 *   listed, so they exist on the shell's watchOS 9 deployment target.
 * - `material`: a Material icon from `androidx.compose.material:material-icons-core`,
 *   written as `<Group>.<Name>` relative to `androidx.compose.material.icons`
 *   (`Filled.Favorite`, `AutoMirrored.Filled.List`). Only icons of the core
 *   artifact are listed: the generated Wear OS project declares that artifact
 *   and never the extended set (developer.android.com/jetpack/androidx/releases/compose-material).
 *
 * A glyph that has no match on both platforms is not in the set; there are no
 * approximations. The set grows by adding a row here, then a drawing to the
 * preview and the mappings to the native shell tables (tests fail until both exist).
 *
 * Nothing here may be imported from `index.ts`: apps bundle the main barrel
 * without tree shaking, and only the type `IconName` is needed there.
 */

export interface IconMapping {
  /** SF Symbol name for watchOS. */
  readonly sf: string
  /** Material icon of `material-icons-core`, relative to `androidx.compose.material.icons`. */
  readonly material: string
}

export const ICONS = {
  heart: { sf: 'heart.fill', material: 'Filled.Favorite' },
  'heart-outline': { sf: 'heart', material: 'Filled.FavoriteBorder' },
  play: { sf: 'play.fill', material: 'Filled.PlayArrow' },
  check: { sf: 'checkmark', material: 'Filled.Check' },
  'check-circle': { sf: 'checkmark.circle.fill', material: 'Filled.CheckCircle' },
  close: { sf: 'xmark', material: 'Filled.Close' },
  plus: { sf: 'plus', material: 'Filled.Add' },
  settings: { sf: 'gearshape.fill', material: 'Filled.Settings' },
  bell: { sf: 'bell.fill', material: 'Filled.Notifications' },
  location: { sf: 'location.fill', material: 'Filled.LocationOn' },
  star: { sf: 'star.fill', material: 'Filled.Star' },
  'star-outline': { sf: 'star', material: 'Outlined.Star' },
  phone: { sf: 'phone.fill', material: 'Filled.Phone' },
  mail: { sf: 'envelope.fill', material: 'Filled.Email' },
  'chevron-right': { sf: 'chevron.right', material: 'AutoMirrored.Filled.KeyboardArrowRight' },
  'chevron-left': { sf: 'chevron.left', material: 'AutoMirrored.Filled.KeyboardArrowLeft' },
  'chevron-up': { sf: 'chevron.up', material: 'Filled.KeyboardArrowUp' },
  'chevron-down': { sf: 'chevron.down', material: 'Filled.KeyboardArrowDown' },
  info: { sf: 'info.circle.fill', material: 'Filled.Info' },
  warning: { sf: 'exclamationmark.triangle.fill', material: 'Filled.Warning' },
  refresh: { sf: 'arrow.clockwise', material: 'Filled.Refresh' },
  share: { sf: 'square.and.arrow.up', material: 'Filled.Share' },
  search: { sf: 'magnifyingglass', material: 'Filled.Search' },
  person: { sf: 'person.fill', material: 'Filled.Person' },
  home: { sf: 'house.fill', material: 'Filled.Home' },
  calendar: { sf: 'calendar', material: 'Filled.DateRange' },
  lock: { sf: 'lock.fill', material: 'Filled.Lock' },
  send: { sf: 'paperplane.fill', material: 'AutoMirrored.Filled.Send' },
  delete: { sf: 'trash.fill', material: 'Filled.Delete' },
  edit: { sf: 'pencil', material: 'Filled.Edit' },
  list: { sf: 'list.bullet', material: 'AutoMirrored.Filled.List' },
  menu: { sf: 'line.horizontal.3', material: 'Filled.Menu' },
  cart: { sf: 'cart.fill', material: 'Filled.ShoppingCart' },
  'thumb-up': { sf: 'hand.thumbsup.fill', material: 'Filled.ThumbUp' },
} as const satisfies Record<string, IconMapping>

export type IconName = keyof typeof ICONS

/** The semantic names, in table order. */
export const ICON_NAMES = Object.keys(ICONS) as IconName[]
