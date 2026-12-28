/**
 * The colors of code, one theme for each look of the site. The ground of each
 * is the panel color of `theme/style.css`; `docs/site.spec.ts` checks that and
 * the contrast.
 */
export interface Palette {
  ground: string
  text: string
  muted: string
  keyword: string
  string: string
  name: string
  number: string
}

export const LIGHT: Palette = {
  ground: '#f7f9f8',
  text: '#111614',
  muted: '#55605b',
  keyword: '#15803f',
  string: '#7a5a00',
  name: '#0f5b52',
  number: '#9a4a12',
}

export const DARK: Palette = {
  ground: '#121514',
  text: '#f3f7f5',
  muted: '#a1aca7',
  keyword: '#4ddc8c',
  string: '#ead79c',
  name: '#c3f3da',
  number: '#f6b98c',
}

const color = (scope: string[], foreground: string) => ({ scope, settings: { foreground } })

export const codeTheme = (type: 'light' | 'dark', palette: Palette) => ({
  name: `wearjs-${type}`,
  type,
  colors: { 'editor.background': palette.ground, 'editor.foreground': palette.text },
  settings: [
    { settings: { background: palette.ground, foreground: palette.text } },
    color(['comment', 'punctuation.definition.comment'], palette.muted),
    color(
      ['keyword', 'storage', 'constant.language', 'variable.language', 'entity.name.tag'],
      palette.keyword,
    ),
    color(['keyword.operator', 'storage.type.function.arrow'], palette.text),
    color(['keyword.operator.expression', 'keyword.operator.new'], palette.keyword),
    color(['string', 'punctuation.definition.string'], palette.string),
    // The words and the options of a shell command.
    color(['string.unquoted'], palette.text),
    color(['constant.other.option'], palette.name),
    color(['constant.numeric', 'constant.character.escape'], palette.number),
    color(
      [
        'entity.name.function',
        'entity.name.type',
        'entity.name.class',
        'support.function',
        'support.type',
        'support.type.property-name',
        'entity.other.attribute-name',
      ],
      palette.name,
    ),
  ],
})
