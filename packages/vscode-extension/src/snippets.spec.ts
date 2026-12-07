import * as fs from 'fs'
import * as path from 'path'
import * as ts from 'typescript'
import * as ui from '@wearjs/ui'
import { ICON_NAMES, NODE_SPECS } from '@wearjs/ui/schema'
import { expandSnippet, generateSnippets, readBuilderShapes } from './build/snippets'

const BUILDERS = path.resolve(__dirname, '../../ui/src/builders.ts')
const source = fs.readFileSync(BUILDERS, 'utf8')
const specs = Object.entries(NODE_SPECS)

describe('builder shapes', () => {
  const shapes = readBuilderShapes(source)

  it('reads positional parameters and props objects from the real builders', () => {
    expect(shapes.get('text')).toEqual({ positional: ['value'], hasProps: true })
    expect(shapes.get('sectionHeader')).toEqual({ positional: ['label'], hasProps: true })
    expect(shapes.get('metric')).toEqual({ positional: [], hasProps: true })
    expect(shapes.get('spacer')).toEqual({ positional: [], hasProps: true })
    expect(shapes.get('divider')).toEqual({ positional: [], hasProps: true })
    // A props object named by its type, such as the picker's union of forms.
    expect(shapes.get('picker')).toEqual({ positional: [], hasProps: true })
  })

  it('reads a declaration file the same way', () => {
    const declared = `export declare const text: (value: string, props?: { role?: string }) => unknown
export declare const spacer: () => unknown`
    const result = readBuilderShapes(declared, 'builders.d.ts')
    expect(result.get('text')).toEqual({ positional: ['value'], hasProps: true })
    expect(result.get('spacer')).toEqual({ positional: [], hasProps: false })
  })
})

describe('generated snippets', () => {
  const snippets = generateSnippets(source)

  it('has one snippet per node type, in the order of the specs', () => {
    expect(Object.keys(snippets)).toEqual(specs.map(([, spec]) => `wear.js ${spec.component}`))
    for (const [type, spec] of specs) {
      expect(snippets[`wear.js ${spec.component}`]?.prefix).toEqual([spec.component])
      expect(type).toBeTruthy()
    }
  })

  it('is stable between runs', () => {
    expect(JSON.stringify(generateSnippets(source))).toBe(JSON.stringify(snippets))
  })

  it('gives each prop a tab stop in the documented order', () => {
    const metric = snippets['wear.js WMetric']?.body.join('\n') ?? ''
    const order = ['label', 'value', 'unit', 'color'].map(name => metric.indexOf(`${name}:`))
    expect(order.every(index => index >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(metric).toContain("label: '${1:label}'")
    expect(metric).toContain("color: '${4|")
    expect(metric.endsWith('$0')).toBe(true)
  })

  it('starts the bounds and the step of the number controls at values that validate', () => {
    for (const component of ['WSlider', 'WStepper']) {
      const body = snippets[`wear.js ${component}`]?.body.join('\n') ?? ''
      expect(body).toContain('value: ${1:0}')
      expect(body).toContain('max: ${3:1}')
      expect(body).toContain('step: ${4:0.1}')
    }
    const chip = snippets['wear.js WChip']?.body.join('\n') ?? ''
    expect(chip).toContain("label: '${1:label}'")
    expect(chip).toContain('onTap: ${4:() => {\\}}')
  })

  it('writes the options form of WPicker, without the props of the range', () => {
    const picker = snippets['wear.js WPicker']?.body.join('\n') ?? ''
    expect(picker).toContain("options: [{ id: '")
    expect(picker).toContain('onChange: ')
    for (const name of ['min', 'max', 'step', 'minDigits', 'unit']) {
      expect(picker).not.toContain(`${name}:`)
    }
  })

  it('offers every icon name as a choice for WIcon and for the icon prop of WButton', () => {
    const choices = `|${ICON_NAMES.join(',')}|`
    const icon = snippets['wear.js WIcon']?.body.join('\n') ?? ''
    expect(icon).toMatch(/^WIcon\(\{/)
    expect(icon).toContain(`name: '\${1${choices}}'`)
    expect(icon).toContain('size: ')
    expect(expandSnippet(snippets['wear.js WIcon']?.body ?? [])).toContain("name: 'heart'")
    expect(snippets['wear.js WButton']?.body.join('\n')).toContain(choices)
  })

  it('passes positional arguments by position', () => {
    expect(snippets['wear.js WText']?.body.join('\n')).toMatch(/^WText\('\$\{1:value\}', \{/)
    expect(snippets['wear.js WSectionHeader']?.body).toEqual(["WSectionHeader('${1:label}')$0"])
    expect(snippets['wear.js WSpacer']?.body).toEqual(['WSpacer()$0'])
  })

  it.each(specs)(
    'the %s snippet expands to a call that parses and builds that node',
    (type, spec) => {
      const code = expandSnippet(snippets[`wear.js ${spec.component}`]?.body ?? [])
      const file = ts.createSourceFile('snippet.ts', code, ts.ScriptTarget.ES2022, true)
      const diagnostics = (file as unknown as { parseDiagnostics: unknown[] }).parseDiagnostics
      expect(diagnostics).toEqual([])
      const statement = file.statements[0]
      expect(file.statements).toHaveLength(1)
      expect(ts.isExpressionStatement(statement)).toBe(true)
      const call = (statement as ts.ExpressionStatement).expression
      expect(ts.isCallExpression(call)).toBe(true)
      expect((call as ts.CallExpression).expression.getText(file)).toBe(spec.component)
      // Run it against the real components.
      const run = new Function(...Object.keys(ui), `return ${code}`) as (...values: unknown[]) => {
        type: string
      }
      expect(run(...Object.values(ui)).type).toBe(type)
    },
  )

  it('escapes characters that are special in the snippet format', () => {
    const handler = snippets['wear.js WButton']?.body.join('\n') ?? ''
    expect(handler).toContain('() => {\\}')
  })

  it('fails loudly when a builder is missing or its shape disagrees with the specs', () => {
    expect(() => generateSnippets('export const text = (value: string) => value')).toThrow(
      /No builder named/,
    )
    const wrong = source.replace(
      'export const sectionHeader = (\n  label: string,',
      'export const sectionHeader = (\n  title: string,',
    )
    expect(() => generateSnippets(wrong)).toThrow(/positional parameter "title"/)
  })
})
