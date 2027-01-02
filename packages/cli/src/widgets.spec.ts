import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  widgetContent as published,
  type WidgetDeclaration,
} from '../../plugins/widgets/src/content'
import { initProject } from './commands/init'
import { WIDGET_ICONS, parseWidgets, readWidgets, widgetContent, widgetsFile } from './widgets'

const WATER = `{
    name: 'Water',
    template: 'progress',
    values: { cups: 0, goal: 8 },
    show: { value: 'cups', max: 'goal', text: '{cups} of {goal}', icon: 'drop' },
    tile: true,
    open: { route: 'home' },
  }`

const declare = (body: string, before = ''): string =>
  `import { defineWidgets } from '@wearjs/plugin-widgets'\n${before}export const widgets = defineWidgets({\n${body}\n})\n`

const parse = (body: string, before = ''): ReturnType<typeof parseWidgets> =>
  parseWidgets(declare(body, before), 'app/widgets.ts')

/** One widget of the value template with these lines added or replaced. */
const value = (lines: string): string =>
  `a: { name: 'A', template: 'value', values: { n: 1 }, show: { text: '{n}' }, ${lines} }`

describe('parseWidgets', () => {
  it('reads a declaration', () => {
    expect(parse(`water: ${WATER},`)).toEqual([
      {
        id: 'water',
        name: 'Water',
        description: 'Water',
        template: 'progress',
        icon: 'drop',
        tint: '#4DDC8C',
        tile: true,
        sensitive: false,
        open: { route: 'home' },
        placeholder: { text: '0 of 8', label: 'Water', progress: 0 },
      },
    ])
  })

  it('keeps the order, and reads every template', () => {
    const entries = parse(`
      tea: { name: 'Tea', template: 'countdown', values: { endsAt: 0 }, show: { endsAt: 'endsAt', done: 'Ready' } },
      steps: { name: 'Steps', description: 'Steps today', template: 'value', values: { n: '0' },
        show: { text: '{n}', unit: 'steps', label: 'Today' }, tint: '#ff8800', sensitive: true,
        open: { route: 'day', params: { offset: -1, tags: ['a', null, true] } } },`)
    expect(entries.map(entry => entry.id)).toEqual(['tea', 'steps'])
    expect(entries[0].placeholder).toEqual({ endsAt: 0, label: 'Tea', done: 'Ready' })
    expect(entries[1]).toMatchObject({
      description: 'Steps today',
      tint: '#FF8800',
      sensitive: true,
      tile: false,
      open: { route: 'day', params: { offset: -1, tags: ['a', null, true] } },
      placeholder: { text: '0', label: 'Today', unit: 'steps' },
    })
  })

  it('follows constants of the file and drops type annotations', () => {
    const [entry] = parse(
      'water,',
      `const goal = 8\nconst water = { name: \`Water\`, template: 'value' as const, values: { goal }, show: { text: ('{goal}') } } satisfies object\n`,
    )
    expect(entry.placeholder).toEqual({ text: '8', label: 'Water' })
  })

  it.each([
    ['a function call', value(`tint: color()`)],
    ['an unknown name', value(`tint: GREEN`)],
    ['a spread', `a: { ...base }`],
    ['a method', value(`open() {}`)],
    ['a computed key', value(`['tint']: '#000000'`)],
    ['a template with a value', value('tint: `${1}`')],
  ])('refuses %s, and runs nothing', (_, body) => {
    expect(() => parse(body)).toThrow(
      /^app\/widgets\.ts:\d+:\d+: a widget declaration holds data only/,
    )
  })

  it('refuses a constant that leads to itself', () => {
    expect(() => parse(value('tint: a'), 'const a = b\nconst b = a\n')).toThrow('holds data only')
  })

  it('names the line and the column', () => {
    expect(() => parse(value(`tint: 'green'`))).toThrow(
      'app/widgets.ts:3:83: tint of a must be a color such as "#4DDC8C"',
    )
  })

  it.each([
    ['', 'defineWidgets needs at least one widget'],
    [
      Array.from({ length: 9 }, (_, i) => value('').replace('a:', `a${i}:`)).join(','),
      'there are 9 widgets; the limit is 8',
    ],
    [`Water: ${WATER}`, 'the widget id "Water" must be 1 to 32 letters and digits'],
    [`'my-water': ${WATER}`, 'the widget id "my-water" must be'],
    [`waterA: ${WATER}, watera: ${WATER}`, 'two widget ids differ only in case: watera'],
    [`a: ${WATER}, a: ${WATER}`, 'a is given twice'],
    [value(`colour: 'x'`), 'a has no colour; it takes name, description, template'],
    [value(`tile: 1`), 'tile of a must be true or false'],
    [value(`open: { route: '' }`), 'route of open of a must be a text of 1 to 64 characters'],
    [value(`open: { screen: 'x' }`), 'open of a has no screen; it takes route, params'],
    [value(`open: { route: 'x', params: [1] }`), 'params of a must be an object'],
    [value(`open: { route: 'x', params: { t: '${'x'.repeat(4096)}' } }`), 'the limit is 4096'],
    [value('').replace(`'value'`, `'chart'`), 'template of a must be progress, value or countdown'],
    [value('').replace(`name: 'A', `, ''), 'a needs name'],
    [value('').replace('n: 1', 'n: true'), 'the value n of a must be a text or a number'],
    [value('').replace('{n}', '{m}'), 'text of a uses {m}, which is not one of its values'],
    [
      value('').replace(`text: '{n}'`, `text: '{n}', icon: 'settings'`),
      'a widget cannot show the icon settings',
    ],
    [
      value('').replace(`text: '{n}'`, `text: '{n}', max: 'n'`),
      'show of a value widget has no max; it takes text, unit, label, icon',
    ],
    [
      `water: ${WATER}`.replace('cups: 0', `cups: '0'`),
      'value of water must name a number of its values; cups is none',
    ],
  ])('refuses a wrong declaration (%#)', (body, message) => {
    expect(() => parse(body)).toThrow(message)
  })

  it.each([
    'export const widgets = {}',
    'const widgets = defineWidgets({})',
    'export default defineWidgets({})',
    'export const widgets = makeWidgets({})',
  ])('asks for the export: %s', code => {
    expect(() => parseWidgets(code, 'app/widgets.js')).toThrow(
      'app/widgets.js must contain "export const widgets = defineWidgets({ … })".',
    )
  })
})

describe('readWidgets', () => {
  let project: string
  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-widgets-'))
    fs.mkdirSync(path.join(project, 'app'))
  })
  afterEach(() => fs.rmSync(project, { recursive: true, force: true }))

  it('reads the file of the app folder', () => {
    expect(widgetsFile(project, 'app')).toBeUndefined()
    fs.writeFileSync(path.join(project, 'app', 'widgets.js'), declare(`water: ${WATER}`))
    expect(readWidgets(project, 'app').map(entry => entry.id)).toEqual(['water'])
  })

  it('says what to do without a file, and with two', () => {
    expect(() => readWidgets(project, 'app')).toThrow(
      'capabilities.widgets is on and "app/widgets.ts" does not exist. Declare the widgets there with defineWidgets, or turn the capability off.',
    )
    for (const name of ['widgets.ts', 'widgets.js']) {
      fs.writeFileSync(path.join(project, 'app', name), '')
    }
    expect(() => readWidgets(project, 'app')).toThrow('Keep one and remove the other.')
  })
})

describe('widgetContent', () => {
  const cases: WidgetDeclaration[] = [
    {
      name: 'P',
      template: 'progress',
      values: { a: 3, b: 8 },
      show: { value: 'a', max: 'b', text: '{a} of {b}' },
    },
    {
      name: 'P',
      template: 'progress',
      values: { a: 9, b: 8 },
      show: { value: 'a', max: 'b', text: '{a}', label: 'L {b}' },
    },
    {
      name: 'P',
      template: 'progress',
      values: { a: 3, b: 0 },
      show: { value: 'a', max: 'b', text: '{a}' },
    },
    {
      name: 'P',
      template: 'progress',
      values: { a: -3, b: 8 },
      show: { value: 'a', max: 'b', text: '{a}' },
    },
    {
      name: 'V',
      template: 'value',
      values: { a: 'x', b: 1.5 },
      show: { text: '{a} {b} {{a}}', unit: '{b} km' },
    },
    { name: 'V', template: 'value', values: { a: 'x' }, show: { text: '{a}' } },
    {
      name: 'C',
      template: 'countdown',
      values: { e: 12.6, k: 'Green' },
      show: { endsAt: 'e', done: '{k} is ready' },
    },
    { name: 'C', template: 'countdown', values: { e: -1 }, show: { endsAt: 'e', done: 'Ready' } },
  ]

  it.each(cases)('is what the package publishes ($template, %#)', declaration => {
    const { name, template, show, values } = declaration
    expect(widgetContent(name, template, show as never, values)).toEqual(
      published(declaration, values),
    )
  })

  it('offers the icons the package types', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '../../plugins/widgets/src/content.ts'),
      'utf8',
    )
    const union = /export type WidgetIcon =([^/]*)/.exec(source)![1]
    expect([...union.matchAll(/'([a-z-]+)'/g)].map(match => match[1])).toEqual(WIDGET_ICONS)
  })
})

describe('a new project with the widgets plugin', () => {
  const init = (options: { typescript?: boolean; widgets: boolean }) => {
    const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-widgets-init-'))
    const { files } = initProject({
      projectDir,
      appName: 'Water',
      appId: 'com.example.water',
      typescript: options.typescript,
      capabilities: { widgets: options.widgets },
    })
    return { projectDir, files }
  }

  it.each([
    [true, 'app/widgets.ts'],
    [false, 'app/widgets.js'],
  ])('has a widgets file that the sync reads (typescript: %s)', (typescript, file) => {
    const { projectDir, files } = init({ typescript, widgets: true })
    expect(files).toContain(file)
    expect(readWidgets(projectDir, 'app').map(widget => widget.id)).toEqual(['goal'])
  })

  it('has none when the plugin is not chosen', () => {
    expect(init({ widgets: false }).files.join()).not.toContain('widgets')
  })
})
