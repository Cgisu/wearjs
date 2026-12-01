/**
 * Drawings for the icon set, one 24 x 24 path per semantic name. They are
 * simple geometric shapes drawn for this package, not copies of SF Symbols or
 * Material artwork, so the preview resembles each glyph without reproducing a
 * platform's. `fill` shapes are solid; the rest are 2 unit strokes with round
 * caps (see `.wear-icon-fill` and `.wear-icon-stroke` in the stylesheet).
 *
 * The names are the schema's `ICONS` table; a test fails when the schema has a
 * name this table cannot draw, and when this table draws a name the schema lacks.
 *
 * Two sources feed the table. Names that Wear OS draws with a Material icon
 * have a drawing here. Names that Wear OS draws from path data of its own take
 * that same path from the schema row (`path`, `fillRule`), so the preview and
 * the Wear OS shell draw one string and cannot drift; those rows are always
 * solid shapes.
 */
import { ICONS, type IconMapping } from '@wearjs/ui/schema'

export interface IconDrawing {
  /** SVG path data on a 24 x 24 view box. */
  readonly d: string
  /** True for a solid shape, false for an outline stroke. */
  readonly fill: boolean
  /** Fill rule of a solid shape; `nonzero` when absent. */
  readonly fillRule?: 'evenodd'
}

const HEART =
  'M12 20.5C5 15.5 3 12 3 8.8C3 6.2 5 4.5 7.3 4.5C9.3 4.5 11 5.6 12 7.4C13 5.6 14.7 4.5 16.7 4.5C19 4.5 21 6.2 21 8.8C21 12 19 15.5 12 20.5Z'
const STAR =
  'M12 3.5L14.7 9.1L20.8 9.9L16.3 14.1L17.4 20.2L12 17.2L6.6 20.2L7.7 14.1L3.2 9.9L9.3 9.1Z'

const SCHEMA_PATHS: Record<string, IconDrawing> = {}
for (const [name, mapping] of Object.entries<IconMapping>(ICONS)) {
  if ('path' in mapping) {
    SCHEMA_PATHS[name] = {
      d: mapping.path,
      fill: true,
      ...(mapping.fillRule ? { fillRule: mapping.fillRule } : {}),
    }
  }
}

export const ICON_DRAWINGS: Readonly<Record<string, IconDrawing>> = {
  heart: { d: HEART, fill: true },
  'heart-outline': { d: HEART, fill: false },
  play: { d: 'M8 5.5L19 12L8 18.5Z', fill: true },
  check: { d: 'M5 12.5L10 17.5L19 7', fill: false },
  'check-circle': {
    d: 'M12 3A9 9 0 1 0 12 21A9 9 0 1 0 12 3Z M7.8 12.4L10.8 15.4L16.4 9.4',
    fill: false,
  },
  close: { d: 'M6 6L18 18M18 6L6 18', fill: false },
  plus: { d: 'M12 5V19M5 12H19', fill: false },
  settings: {
    d: 'M10.3 3.5H13.7L14.3 5.9L15.9 6.8L18.2 6L19.9 8.9L18.1 10.6V12.4L19.9 14.1L18.2 17L15.9 16.2L14.3 17.1L13.7 19.5H10.3L9.7 17.1L8.1 16.2L5.8 17L4.1 14.1L5.9 12.4V10.6L4.1 8.9L5.8 6L8.1 6.8L9.7 5.9Z M12 9A3 3 0 1 0 12 15A3 3 0 1 0 12 9Z',
    fill: false,
  },
  bell: {
    d: 'M12 3.5A5.5 5.5 0 0 0 6.5 9V13L4.5 16.5H19.5L17.5 13V9A5.5 5.5 0 0 0 12 3.5Z M10 19A2 2 0 0 0 14 19',
    fill: false,
  },
  location: {
    d: 'M12 21C12 21 5.5 15 5.5 10A6.5 6.5 0 0 1 18.5 10C18.5 15 12 21 12 21Z M12 7.8A2.2 2.2 0 1 0 12 12.2A2.2 2.2 0 1 0 12 7.8Z',
    fill: false,
  },
  star: { d: STAR, fill: true },
  'star-outline': { d: STAR, fill: false },
  phone: {
    d: 'M6.5 3.5H9.5L11 7.5L9 9A11 11 0 0 0 15 15L16.5 13L20.5 14.5V17.5A2 2 0 0 1 18.5 19.5A15.5 15.5 0 0 1 4.5 5.5A2 2 0 0 1 6.5 3.5Z',
    fill: false,
  },
  mail: { d: 'M4 6H20V18H4Z M4 7L12 13L20 7', fill: false },
  'chevron-right': { d: 'M9 5L16 12L9 19', fill: false },
  'chevron-left': { d: 'M15 5L8 12L15 19', fill: false },
  'chevron-up': { d: 'M5 15L12 8L19 15', fill: false },
  'chevron-down': { d: 'M5 9L12 16L19 9', fill: false },
  info: { d: 'M12 3A9 9 0 1 0 12 21A9 9 0 1 0 12 3Z M12 11V17 M12 7.5V7.6', fill: false },
  warning: { d: 'M12 4L21 19.5H3Z M12 10V14.5 M12 17V17.1', fill: false },
  refresh: { d: 'M18.5 12A6.5 6.5 0 1 1 16.6 7.4 M18.5 4.5V8H15', fill: false },
  share: { d: 'M12 15V4 M8 8L12 4L16 8 M6 11H5V20H19V11H18', fill: false },
  search: {
    d: 'M10.5 4A6.5 6.5 0 1 0 10.5 17A6.5 6.5 0 1 0 10.5 4Z M15.5 15.5L20 20',
    fill: false,
  },
  person: {
    d: 'M12 4A3.5 3.5 0 1 0 12 11A3.5 3.5 0 1 0 12 4Z M5 20C5 16 8 14 12 14C16 14 19 16 19 20',
    fill: false,
  },
  home: { d: 'M4 11L12 4L20 11 M6 10V20H10.5V14H13.5V20H18V10', fill: false },
  calendar: { d: 'M4 6H20V20H4Z M4 10H20 M8 3.5V7 M16 3.5V7', fill: false },
  lock: { d: 'M6 11H18V20H6Z M8.5 11V8A3.5 3.5 0 0 1 15.5 8V11', fill: false },
  send: { d: 'M3.5 11L20.5 3.5L13 20.5L11 13Z M11 13L20.5 3.5', fill: false },
  delete: {
    d: 'M4.5 6.5H19.5 M9.5 6.5V4H14.5V6.5 M6.5 6.5L7.5 20.5H16.5L17.5 6.5 M10 10.5V16.5 M14 10.5V16.5',
    fill: false,
  },
  edit: { d: 'M4 20L5 15.5L16.5 4A2 2 0 0 1 20 7.5L8.5 19Z M14.5 6L18 9.5', fill: false },
  list: { d: 'M9 7H20 M9 12H20 M9 17H20 M4.5 7V7.1 M4.5 12V12.1 M4.5 17V17.1', fill: false },
  menu: { d: 'M4 7H20 M4 12H20 M4 17H20', fill: false },
  cart: { d: 'M3 4H6L8.5 15H18L20 7H7 M10 19.5V19.6 M17 19.5V19.6', fill: false },
  'thumb-up': {
    d: 'M3.5 11H7.5V20H3.5Z M7.5 11L11.5 4A2 2 0 0 1 14 6.5L13 10H19A2 2 0 0 1 21 12.4L19.8 18.4A2 2 0 0 1 17.8 20H7.5',
    fill: false,
  },
  ...SCHEMA_PATHS,
}
