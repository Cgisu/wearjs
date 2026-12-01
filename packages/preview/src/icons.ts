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
 * Names that Wear OS draws with a Material icon have a drawing of their own
 * here. Names that Wear OS draws from path data carry the same path as the
 * schema row (`path`, `fillRule`); a test compares the two, so the preview and
 * the Wear OS shell cannot drift. The copy keeps this package free of a
 * run-time import of `@wearjs/ui`, which would add the whole schema module
 * to every page that bundles the preview.
 */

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

/** Copies of the schema's path rows; pinned by a test. */
const PATH_DRAWINGS: Record<string, IconDrawing> = {
  pause: {
    d: 'M7.5 5H9.5A1 1 0 0 1 10.5 6V18A1 1 0 0 1 9.5 19H7.5A1 1 0 0 1 6.5 18V6A1 1 0 0 1 7.5 5ZM14.5 5H16.5A1 1 0 0 1 17.5 6V18A1 1 0 0 1 16.5 19H14.5A1 1 0 0 1 13.5 18V6A1 1 0 0 1 14.5 5Z',
    fill: true,
  },
  stop: {
    d: 'M8 6H16A2 2 0 0 1 18 8V16A2 2 0 0 1 16 18H8A2 2 0 0 1 6 16V8A2 2 0 0 1 8 6Z',
    fill: true,
  },
  minus: {
    d: 'M6 11H18A1 1 0 0 1 19 12V12A1 1 0 0 1 18 13H6A1 1 0 0 1 5 12V12A1 1 0 0 1 6 11Z',
    fill: true,
  },
  timer: {
    d: 'M4.5 14A7.5 7.5 0 1 1 19.5 14A7.5 7.5 0 1 1 4.5 14ZM6.3 14A5.7 5.7 0 1 1 17.7 14A5.7 5.7 0 1 1 6.3 14ZM9.5 2H14.5V4H9.5ZM11 4H13V6.5H11ZM11.28 13.3L14.58 9.9A1 1 0 0 1 16.02 11.3L12.72 14.7A1 1 0 0 1 11.28 13.3Z',
    fill: true,
    fillRule: 'evenodd',
  },
  flame: {
    d: 'M12 2.5C13 6.5 18 9 18 14.5A6 6 0 0 1 6 14.5C6 11.5 7.5 9.5 8.5 7.5C9 9 9.5 10 10.5 10C10.5 7 11 4.5 12 2.5ZM12 19A2.5 2.5 0 0 1 9.5 16.5C9.5 15 11 14 12 12.5C13 14 14.5 15 14.5 16.5A2.5 2.5 0 0 1 12 19Z',
    fill: true,
    fillRule: 'evenodd',
  },
  bolt: {
    d: 'M13.5 2.5L5.5 13.5H11L10 21.5L18.5 10H13Z',
    fill: true,
  },
  walk: {
    d: 'M11.5 4.2A2 2 0 1 1 15.5 4.2A2 2 0 1 1 11.5 4.2ZM14.22 8.49L12.82 14.29A1.25 1.25 0 0 1 10.38 13.71L11.78 7.91A1.25 1.25 0 0 1 14.22 8.49ZM13.68 8.27L16.68 11.07A1 1 0 0 1 15.32 12.53L12.32 9.73A1 1 0 0 1 13.68 8.27ZM15.27 11.12L16.77 9.52A1 1 0 0 1 18.23 10.88L16.73 12.48A1 1 0 0 1 15.27 11.12ZM13.55 9.86L10.75 13.06A1 1 0 0 1 9.25 11.74L12.05 8.54A1 1 0 0 1 13.55 9.86ZM12.58 13.14L15.38 16.34A1.3 1.3 0 0 1 13.42 18.06L10.62 14.86A1.3 1.3 0 0 1 12.58 13.14ZM15.68 17.4L15.08 21.2A1.3 1.3 0 0 1 12.52 20.8L13.12 17A1.3 1.3 0 0 1 15.68 17.4ZM12.82 14.45L11.42 18.25A1.3 1.3 0 0 1 8.98 17.35L10.38 13.55A1.3 1.3 0 0 1 12.82 14.45ZM11.08 18.76L8.48 21.16A1.3 1.3 0 0 1 6.72 19.24L9.32 16.84A1.3 1.3 0 0 1 11.08 18.76Z',
    fill: true,
  },
  run: {
    d: 'M13.5 4A2 2 0 1 1 17.5 4A2 2 0 1 1 13.5 4ZM15.13 8.65L12.13 13.85A1.3 1.3 0 0 1 9.87 12.55L12.87 7.35A1.3 1.3 0 0 1 15.13 8.65ZM13.98 7.67L17.88 9.27A1 1 0 0 1 17.12 11.13L13.22 9.53A1 1 0 0 1 13.98 7.67ZM16.79 9.49L18.79 7.49A1 1 0 0 1 20.21 8.91L18.21 10.91A1 1 0 0 1 16.79 9.49ZM13.12 10.19L9.72 10.59A1 1 0 0 1 9.48 8.61L12.88 8.21A1 1 0 0 1 13.12 10.19ZM10.47 10.1L8.87 12.9A1 1 0 0 1 7.13 11.9L8.73 9.1A1 1 0 0 1 10.47 10.1ZM11.61 12.05L15.41 14.05A1.3 1.3 0 0 1 14.19 16.35L10.39 14.35A1.3 1.3 0 0 1 11.61 12.05ZM16.09 15.36L15.49 20.16A1.3 1.3 0 0 1 12.91 19.84L13.51 15.04A1.3 1.3 0 0 1 16.09 15.36ZM11.98 14.06L9.18 17.26A1.3 1.3 0 0 1 7.22 15.54L10.02 12.34A1.3 1.3 0 0 1 11.98 14.06ZM7.85 17.65L4.25 16.65A1.3 1.3 0 0 1 4.95 14.15L8.55 15.15A1.3 1.3 0 0 1 7.85 17.65Z',
    fill: true,
  },
  bike: {
    d: 'M1.5 16.5A4.5 4.5 0 1 1 10.5 16.5A4.5 4.5 0 1 1 1.5 16.5ZM3 16.5A3 3 0 1 0 9 16.5A3 3 0 1 0 3 16.5ZM13.5 16.5A4.5 4.5 0 1 1 22.5 16.5A4.5 4.5 0 1 1 13.5 16.5ZM15 16.5A3 3 0 1 0 21 16.5A3 3 0 1 0 15 16.5ZM5.22 16.05L9.22 9.05A0.9 0.9 0 0 1 10.78 9.95L6.78 16.95A0.9 0.9 0 0 1 5.22 16.05ZM10 8.6L16 8.6A0.9 0.9 0 0 1 16 10.4L10 10.4A0.9 0.9 0 0 1 10 8.6ZM16.87 9.25L18.87 16.25A0.9 0.9 0 0 1 17.13 16.75L15.13 9.75A0.9 0.9 0 0 1 16.87 9.25ZM10.87 9.25L12.87 16.25A0.9 0.9 0 0 1 11.13 16.75L9.13 9.75A0.9 0.9 0 0 1 10.87 9.25ZM12 17.4L6 17.4A0.9 0.9 0 0 1 6 15.6L12 15.6A0.9 0.9 0 0 1 12 17.4ZM15.13 9.75L14.13 6.25A0.9 0.9 0 0 1 15.87 5.75L16.87 9.25A0.9 0.9 0 0 1 15.13 9.75ZM15 5.1L18 5.1A0.9 0.9 0 0 1 18 6.9L15 6.9A0.9 0.9 0 0 1 15 5.1ZM8.2 7.3L11.8 7.3A0.9 0.9 0 0 1 11.8 9.1L8.2 9.1A0.9 0.9 0 0 1 8.2 7.3Z',
    fill: true,
  },
  moon: {
    d: 'M9.94 3.64A9 9 0 1 0 19.96 15.58A7.2 7.2 0 0 1 9.94 3.64Z',
    fill: true,
  },
  sun: {
    d: 'M7.8 12A4.2 4.2 0 1 1 16.2 12A4.2 4.2 0 1 1 7.8 12ZM19 11L21.2 11A1 1 0 0 1 21.2 13L19 13A1 1 0 0 1 19 11ZM17.66 16.24L19.21 17.8A1 1 0 0 1 17.8 19.21L16.24 17.66A1 1 0 0 1 17.66 16.24ZM13 19L13 21.2A1 1 0 0 1 11 21.2L11 19A1 1 0 0 1 13 19ZM7.76 17.66L6.2 19.21A1 1 0 0 1 4.79 17.8L6.34 16.24A1 1 0 0 1 7.76 17.66ZM5 13L2.8 13A1 1 0 0 1 2.8 11L5 11A1 1 0 0 1 5 13ZM6.34 7.76L4.79 6.2A1 1 0 0 1 6.2 4.79L7.76 6.34A1 1 0 0 1 6.34 7.76ZM11 5L11 2.8A1 1 0 0 1 13 2.8L13 5A1 1 0 0 1 11 5ZM16.24 6.34L17.8 4.79A1 1 0 0 1 19.21 6.2L17.66 7.76A1 1 0 0 1 16.24 6.34Z',
    fill: true,
  },
  cloud: {
    d: 'M4.5 13.5A4 4 0 1 1 12.5 13.5A4 4 0 1 1 4.5 13.5ZM8.5 10.5A5 5 0 1 1 18.5 10.5A5 5 0 1 1 8.5 10.5ZM14 14.5A3.5 3.5 0 1 1 21 14.5A3.5 3.5 0 1 1 14 14.5ZM8 13L17 13A3.5 3.5 0 0 1 17 20L8 20A3.5 3.5 0 0 1 8 13Z',
    fill: true,
  },
  drop: {
    d: 'M12 3C14 6.5 18.5 10.5 18.5 14.5A6.5 6.5 0 0 1 5.5 14.5C5.5 10.5 10 6.5 12 3Z',
    fill: true,
  },
  music: {
    d: 'M4 18A3 3 0 1 1 10 18A3 3 0 1 1 4 18ZM13.5 16A3 3 0 1 1 19.5 16A3 3 0 1 1 13.5 16ZM9.4 5H10.4A0.5 0.5 0 0 1 10.9 5.5V17.5A0.5 0.5 0 0 1 10.4 18H9.4A0.5 0.5 0 0 1 8.9 17.5V5.5A0.5 0.5 0 0 1 9.4 5ZM18.9 3H19.9A0.5 0.5 0 0 1 20.4 3.5V15.5A0.5 0.5 0 0 1 19.9 16H18.9A0.5 0.5 0 0 1 18.4 15.5V3.5A0.5 0.5 0 0 1 18.9 3ZM8.9 6L20.4 3.5V7L8.9 9.5Z',
    fill: true,
  },
  battery: {
    d: 'M4.5 6.5H17.5A2 2 0 0 1 19.5 8.5V15.5A2 2 0 0 1 17.5 17.5H4.5A2 2 0 0 1 2.5 15.5V8.5A2 2 0 0 1 4.5 6.5ZM4.5 8.3H17.5V15.7H4.5ZM6.2 10H13V14H6.2ZM19.5 10H21.5V14H19.5Z',
    fill: true,
    fillRule: 'evenodd',
  },
  clock: {
    d: 'M2.5 12A9.5 9.5 0 1 1 21.5 12A9.5 9.5 0 1 1 2.5 12ZM4.2 12A7.8 7.8 0 1 1 19.8 12A7.8 7.8 0 1 1 4.2 12ZM11 6.5H13V11H16.5V13H11Z',
    fill: true,
    fillRule: 'evenodd',
  },
  message: {
    d: 'M6 4H18A3 3 0 0 1 21 7V14A3 3 0 0 1 18 17H11L6.5 21V17H6A3 3 0 0 1 3 14V7A3 3 0 0 1 6 4ZM7.5 8H16.5V10H7.5ZM7.5 11.5H13.5V13.5H7.5Z',
    fill: true,
    fillRule: 'evenodd',
  },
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
  ...PATH_DRAWINGS,
}
