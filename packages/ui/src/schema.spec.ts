import * as fs from 'fs'
import * as path from 'path'
import {
  button,
  card,
  chip,
  divider,
  icon,
  image,
  input,
  list,
  metric,
  picker,
  pickerGroup,
  progressRing,
  row,
  screen,
  sectionHeader,
  slider,
  spacer,
  stack,
  stepper,
  text,
  toggle,
} from './builders'
import { HandlerRegistry, renderPayload, serializeScreen } from './serialize'
import { defineTheme, resetTheme } from './theme'
import {
  ACTION_SPEC,
  COMMON_NODE_PROPS,
  ICONS,
  ICON_NAMES,
  IMAGE_SRC_PATTERN,
  NODE_SPECS,
  PAYLOAD_SPEC,
  PLATFORM_NAMES,
  renderReference,
  validatePayload,
} from './schema'
import type { NodeSpec, Platform, PropSpec } from './schema'
import { INPUT_MAX_LENGTH } from './input-text'

const fixtureDir = path.join(__dirname, 'fixtures')
const readFixture = (name: string): Record<string, any> =>
  JSON.parse(fs.readFileSync(path.join(fixtureDir, name), 'utf8'))
const fixtureNames = fs.readdirSync(fixtureDir).filter(name => name.endsWith('.json'))

describe('golden fixtures', () => {
  afterEach(() => resetTheme())

  it('the DSL serializes exactly to all-nodes.json', () => {
    defineTheme({ accent: '#33aaff' })
    const registry = new HandlerRegistry()
    const noop = (): void => undefined
    const tree = serializeScreen(
      screen({
        title: 'Everything',
        body: [
          sectionHeader('Summary'),
          text('Hello', { role: 'title', color: 'accent' }),
          metric({
            label: 'Heart rate',
            value: 72,
            unit: 'bpm',
            color: 'positive',
            dimmed: 'placeholder',
          }),
          progressRing({ value: 0.65, label: 'Daily goal', color: 'warning', dimmed: 'hide' }),
          divider(),
          list({
            items: [
              { id: 'run', label: 'Outdoor Run', detail: '5.2 km', icon: 'location' },
              { id: 'swim', label: 'Pool Swim' },
            ],
            onSelect: noop,
          }),
          button({ label: 'Stop', role: 'destructive', onTap: noop, icon: 'close' }),
          toggle({ label: 'Haptics', value: true, onChange: noop }),
          spacer(),
          card({
            key: 'settings',
            body: [
              text('Nested', { role: 'caption', color: 'muted' }),
              button({
                label: 'Inner',
                role: 'primary',
                onTap: noop,
                primaryAction: true,
                key: 'inner',
              }),
              card({
                body: [
                  text('Deep', { role: 'body', color: 'default' }),
                  metric({ label: 'Alert', value: '9', color: 'critical', key: 'alert' }),
                ],
              }),
            ],
          }),
          icon({ name: 'heart', color: 'critical', size: 'large' }),
          image({
            src: 'assets/route.png',
            alt: 'Route map',
            height: 80,
            fit: 'cover',
            radius: 12,
          }),
          slider({
            value: 0.4,
            min: 0,
            max: 1,
            step: 0.1,
            label: 'Volume',
            color: 'accent',
            onChange: noop,
            key: 'volume',
          }),
          stepper({
            value: 3,
            min: 0,
            max: 10,
            step: 1,
            label: 'Sets',
            unit: 'reps',
            onChange: noop,
          }),
          chip({ label: 'Run', selected: true, icon: 'heart', onTap: noop }),
          chip({ label: 'Swim', onTap: noop }),
          stack({
            key: 'summary',
            gap: 'small',
            align: 'start',
            body: [
              text('Grouped', {
                role: 'caption',
                color: 'muted',
                key: 'grouped',
                animate: 'value',
              }),
              metric({ label: 'Pace', value: '5:26', unit: '/km', key: 'pace', animate: 'value' }),
            ],
          }),
          row({
            key: 'controls',
            gap: 'large',
            align: 'top',
            arrange: 'center',
            body: [
              button({ label: 'Pause', icon: 'pause', iconOnly: true, onTap: noop, key: 'pause' }),
              spacer(),
              metric({ label: 'Lap', value: 3 }),
            ],
          }),
          picker({
            key: 'sport',
            label: 'Sport',
            options: [
              { id: 'run', label: 'Run' },
              { id: 'swim', label: 'Swim' },
            ],
            value: 'swim',
            onChange: noop,
          }),
          picker({
            key: 'minutes',
            label: 'Minutes',
            min: 0,
            max: 59,
            step: 1,
            minDigits: 2,
            unit: 'min',
            wrap: true,
            value: 5,
            onChange: noop,
          }),
          pickerGroup({
            key: 'time',
            label: 'Duration',
            separator: ':',
            body: [
              picker({ key: 'h', label: 'Hours', min: 0, max: 23, value: 1, onChange: noop }),
              picker({ key: 'm', label: 'Minutes', min: 0, max: 59, value: 30, onChange: noop }),
            ],
          }),
          input({
            key: 'note',
            label: 'Note',
            placeholder: 'Add a note',
            maxLength: 80,
            value: 'Easy pace',
            onChange: noop,
          }),
        ],
      }),
      registry,
    )
    const payload = renderPayload(tree, true, 4, 1)
    expect(JSON.parse(JSON.stringify(payload))).toEqual(readFixture('all-nodes.json'))
  })

  it('the DSL serializes the layout screens of the guide exactly to layouts.json', () => {
    const noop = (): void => undefined
    const glyph = (key: string, label: string, name: 'pause' | 'stop' | 'play') =>
      button({ key, label, icon: name, iconOnly: true, onTap: noop })
    const tree = serializeScreen(
      screen({
        title: 'Layout',
        body: [
          row({
            body: [
              metric({ label: 'Pace', value: '5:26', unit: '/km', color: 'accent' }),
              metric({ label: 'Heart', value: 148, unit: 'bpm', color: 'critical' }),
            ],
          }),
          progressRing({ value: 0.4, label: '12:30', color: 'accent' }),
          row({
            key: 'controls',
            body: [
              glyph('pause', 'Pause', 'pause'),
              button({
                key: 'end',
                label: 'End',
                icon: 'stop',
                iconOnly: true,
                role: 'destructive',
                onTap: noop,
              }),
            ],
          }),
          stack({
            gap: 'small',
            body: [
              text('Night Drive', { role: 'title' }),
              text('The Lanterns', { role: 'caption', color: 'muted' }),
            ],
          }),
          row({
            key: 'transport',
            body: [
              button({
                key: 'prev',
                label: 'Previous',
                icon: 'chevron-left',
                iconOnly: true,
                onTap: noop,
              }),
              button({
                key: 'play',
                label: 'Play',
                icon: 'play',
                iconOnly: true,
                role: 'primary',
                primaryAction: true,
                onTap: noop,
              }),
              button({
                key: 'next',
                label: 'Next',
                icon: 'chevron-right',
                iconOnly: true,
                onTap: noop,
              }),
            ],
          }),
          row({
            arrange: 'start',
            body: [text('Distance', { color: 'muted' }), spacer(), text('5.2 km')],
          }),
          row({
            arrange: 'start',
            gap: 'large',
            body: [
              progressRing({ value: 0.65, color: 'positive' }),
              stack({
                align: 'start',
                gap: 'none',
                body: [
                  text('Move', { role: 'caption', color: 'muted' }),
                  text('420 / 650', { role: 'title' }),
                  text('kcal', { role: 'caption', color: 'muted' }),
                ],
              }),
            ],
          }),
          card({
            body: [
              row({
                arrange: 'start',
                gap: 'small',
                body: [
                  icon({ name: 'timer', size: 'small', color: 'accent' }),
                  text('Interval 3 of 8'),
                  spacer(),
                  text('1:30', { color: 'muted' }),
                ],
              }),
              progressRing({ value: 0.4 }),
            ],
          }),
        ],
      }),
      new HandlerRegistry(),
    )
    const payload = renderPayload(tree, false, 1, 0)
    expect(JSON.parse(JSON.stringify(payload))).toEqual(readFixture('layouts.json'))
  })

  it.each(fixtureNames)('%s passes validatePayload', name => {
    expect(validatePayload(readFixture(name))).toEqual([])
  })

  it('covers every node type and prop of NODE_SPECS and the envelope', () => {
    const seen = new Set<string>()
    const walk = (node: Record<string, any>): void => {
      const type = node.type as string
      for (const name of Object.keys(node)) seen.add(`${type}.${name}`)
      const spec = NODE_SPECS[type as keyof typeof NODE_SPECS]
      for (const [name, prop] of Object.entries<PropSpec>(spec?.props ?? {})) {
        if (prop.kind === 'nodes') (node[name] ?? []).forEach(walk)
        if (prop.kind === 'items') {
          for (const item of node[name] ?? []) {
            for (const key of Object.keys(item)) seen.add(`${type}.${name}[].${key}`)
          }
        }
      }
    }
    for (const name of fixtureNames) {
      const payload = readFixture(name)
      for (const key of Object.keys(payload)) seen.add(`payload.${key}`)
      walk(payload.screen)
    }

    const expected: string[] = []
    for (const [type, spec] of Object.entries(NODE_SPECS)) {
      expected.push(`${type}.type`)
      for (const [name, prop] of Object.entries<PropSpec>(spec.props)) {
        expected.push(`${type}.${name}`)
        for (const item of Object.keys(prop.itemProps ?? {})) {
          expected.push(`${type}.${name}[].${item}`)
        }
      }
    }
    for (const name of Object.keys(PAYLOAD_SPEC)) expected.push(`payload.${name}`)

    expect(expected.filter(key => !seen.has(key))).toEqual([])
  })

  it('covers the common props on a leaf, a handler node and a card, inside a card too', () => {
    const fixture = readFixture('all-nodes.json')
    const keyed: string[] = []
    const walk = (nodes: Record<string, any>[], depth: number): void => {
      for (const node of nodes) {
        for (const name of Object.keys(COMMON_NODE_PROPS)) {
          if (name in node) keyed.push(`${node.type}@${depth}`)
        }
        if (node.type === 'card') walk(node.body, depth + 1)
      }
    }
    walk(fixture.screen.body, 0)
    expect(keyed).toEqual(expect.arrayContaining(['card@0', 'button@1', 'metric@2', 'slider@0']))
  })
})

describe('validatePayload', () => {
  const valid = (): Record<string, any> => readFixture('workouts-home.json')

  it('accepts a valid payload and ignores unknown extra props', () => {
    const payload = valid()
    payload.future = true
    payload.screen.body[0].sparkle = 1
    expect(validatePayload(payload)).toEqual([])
  })

  it('rejects a non-object payload', () => {
    expect(validatePayload(null)).toEqual(['payload: expected object, got null'])
  })

  it('reports missing envelope fields', () => {
    expect(validatePayload({})).toEqual([
      'version: required',
      'screen: required',
      'canGoBack: required',
      'renderId: required',
      'depth: required',
    ])
  })

  it('reports unknown node types, including a nested screen', () => {
    const payload = valid()
    payload.screen.body.push({ type: 'gauge' }, { type: 'screen', body: [] })
    expect(validatePayload(payload)).toEqual([
      'screen.body[5].type: unknown node type "gauge"',
      'screen.body[6].type: unknown node type "screen"',
    ])
  })

  it('reports missing required props with their path', () => {
    const payload = valid()
    delete payload.screen.body[2].items[1].id
    delete payload.screen.body[4].onTap
    expect(validatePayload(payload)).toEqual([
      'screen.body[2].items[1].id: required',
      'screen.body[4].onTap: required',
    ])
  })

  it('reports wrong kinds', () => {
    const payload = valid()
    payload.screen.body[0].value = 72
    payload.canGoBack = 'no'
    expect(validatePayload(payload)).toEqual([
      'screen.body[0].value: expected string, got number',
      'canGoBack: expected boolean, got string',
    ])
  })

  it('reports enum values outside the list', () => {
    const payload = valid()
    payload.screen.body[0].color = 'pink'
    payload.screen.body[4].role = 'huge'
    expect(validatePayload(payload)).toEqual([
      'screen.body[0].color: expected one of default, accent, positive, warning, critical, muted, got "pink"',
      'screen.body[4].role: expected one of primary, destructive, got "huge"',
    ])
  })

  it('reports numbers outside the range', () => {
    const payload = valid()
    payload.screen.body[1].value = 1.5
    expect(validatePayload(payload)).toEqual(['screen.body[1].value: 1.5 is outside 0..1'])
  })

  it('recurses into card bodies', () => {
    const payload = valid()
    payload.screen.body = [{ type: 'card', body: [{ type: 'card', body: [{ type: 'text' }] }] }]
    expect(validatePayload(payload)).toEqual(['screen.body[0].body[0].body[0].value: required'])
  })

  describe('containment', () => {
    const withBody = (body: unknown[]): Record<string, any> => ({
      ...valid(),
      screen: { type: 'screen', body },
    })

    it('reports a node a stack cannot hold, with the path of its type', () => {
      expect(
        validatePayload(
          withBody([
            { type: 'text', value: 'T' },
            { type: 'stack', body: [{ type: 'text', value: 'ok' }] },
            {
              type: 'stack',
              body: [
                { type: 'card', body: [] },
                { type: 'stack', body: [] },
                { type: 'list', items: [] },
              ],
            },
          ]),
        ),
      ).toEqual([
        'screen.body[2].body[0].type: a stack cannot hold "card"',
        'screen.body[2].body[1].type: a stack cannot hold "stack"',
        'screen.body[2].body[2].type: a stack cannot hold "list"',
      ])
    })

    it('accepts a stack in a card and every other node in a stack', () => {
      expect(
        validatePayload(
          withBody([
            { type: 'card', body: [{ type: 'stack', body: [{ type: 'divider' }] }] },
            {
              type: 'stack',
              gap: 'none',
              align: 'end',
              body: [
                { type: 'toggle', label: 'T', value: true, onChange: 'h1' },
                { type: 'chip', label: 'C', onTap: 'h2' },
                { type: 'image', src: 'assets/a.png' },
              ],
            },
          ]),
        ),
      ).toEqual([])
    })

    it('reports what a row cannot hold, with the path first', () => {
      const button = (label: string, iconOnly?: boolean) => ({
        type: 'button',
        label,
        icon: 'play',
        onTap: 'h1',
        ...(iconOnly === undefined ? {} : { iconOnly }),
      })
      expect(
        validatePayload(
          withBody([
            { type: 'row', body: [{ type: 'toggle', label: 'T', value: true, onChange: 'h1' }] },
            {
              type: 'row',
              body: [
                { type: 'text', value: 'a' },
                { type: 'spacer' },
                { type: 'text', value: 'b' },
                { type: 'text', value: 'c' },
                { type: 'text', value: 'd' },
              ],
            },
            { type: 'row', body: [button('A', true), button('B'), button('C', true)] },
            { type: 'row', body: [{ type: 'image', src: 'assets/a.png' }] },
            {
              type: 'row',
              body: [
                {
                  type: 'stack',
                  body: [
                    { type: 'button', label: 'B', onTap: 'h1' },
                    { type: 'image', src: 'assets/a.png' },
                  ],
                },
              ],
            },
            {
              type: 'row',
              body: [
                { type: 'row', body: [] },
                { type: 'card', body: [] },
              ],
            },
          ]),
        ),
      ).toEqual([
        'screen.body[0].body[0].type: a row cannot hold "toggle"',
        'screen.body[1].body: a row holds at most 3 nodes besides spacers, got 4',
        'screen.body[2].body: a row holds at most 2 buttons when one shows its label, got 3',
        'screen.body[3].body[0].height: required for an image in a row',
        'screen.body[4].body[0].body[0].type: a stack inside a row cannot hold "button"',
        'screen.body[4].body[0].body[1].height: required for an image in a row',
        'screen.body[5].body[0].type: a row cannot hold "row"',
        'screen.body[5].body[1].type: a row cannot hold "card"',
      ])
    })

    it('accepts three glyph buttons, a stack of leaves and a row in a stack or a card', () => {
      expect(
        validatePayload(
          withBody([
            {
              type: 'row',
              gap: 'none',
              align: 'bottom',
              arrange: 'end',
              body: ['A', 'B', 'C'].map(label => ({
                type: 'button',
                label,
                icon: 'play',
                iconOnly: true,
                onTap: 'h1',
              })),
            },
            {
              type: 'row',
              body: [
                { type: 'image', src: 'assets/a.png', height: 24 },
                { type: 'spacer' },
                { type: 'stack', body: [{ type: 'metric', label: 'L', value: '1' }] },
              ],
            },
            { type: 'stack', body: [{ type: 'row', body: [] }] },
            { type: 'card', body: [{ type: 'row', body: [{ type: 'icon', name: 'timer' }] }] },
          ]),
        ),
      ).toEqual([])
    })

    it('needs an icon for a button drawn as its icon alone', () => {
      expect(
        validatePayload(withBody([{ type: 'button', label: 'Go', onTap: 'h1', iconOnly: true }])),
      ).toEqual(['screen.body[0].icon: required with iconOnly'])
    })

    it('takes a dimmed hint on any body node, the placeholder on text and metric only', () => {
      expect(
        validatePayload(
          withBody([
            { type: 'text', value: 'Pace', dimmed: 'placeholder' },
            { type: 'metric', label: 'HR', value: '72', dimmed: 'placeholder' },
            { type: 'button', label: 'Go', onTap: 'h1', dimmed: 'hide' },
            { type: 'card', dimmed: 'hide', body: [{ type: 'divider', dimmed: 'hide' }] },
          ]),
        ),
      ).toEqual([])
      expect(
        validatePayload(
          withBody([
            { type: 'button', label: 'Go', onTap: 'h1', dimmed: 'placeholder' },
            { type: 'text', value: 'Pace', dimmed: 'keep' },
          ]),
        ),
      ).toEqual([
        'screen.body[0].dimmed: placeholder only on text and metric',
        'screen.body[1].dimmed: expected one of hide, placeholder, got "keep"',
      ])
    })

    it('takes the motion hint on a keyed text or metric whose containers are keyed', () => {
      expect(
        validatePayload(
          withBody([
            { type: 'text', key: 'status', value: 'Running', animate: 'value' },
            {
              type: 'card',
              key: 'stats',
              body: [
                {
                  type: 'row',
                  key: 'figures',
                  body: [
                    { type: 'metric', key: 'laps', label: 'Laps', value: '3', animate: 'value' },
                  ],
                },
              ],
            },
          ]),
        ),
      ).toEqual([])
    })

    it('reports a motion hint the renderers draw without motion, or of another value', () => {
      expect(
        validatePayload(
          withBody([
            { type: 'text', value: 'No key', animate: 'value' },
            {
              type: 'card',
              body: [{ type: 'metric', key: 'laps', label: 'L', value: '3', animate: 'value' }],
            },
            { type: 'progressRing', key: 'ring', value: 0.5, animate: 'value' },
            { type: 'text', key: 'status', value: 'S', animate: 'presence' },
          ]),
        ),
      ).toEqual([
        'screen.body[0].animate: needs a key on the node and on every container above it',
        'screen.body[1].body[0].animate: needs a key on the node and on every container above it',
        'screen.body[2].animate: only text and metric take it',
        'screen.body[3].animate: expected one of value, got "presence"',
      ])
    })

    it('reports a child of an unknown type once, as unknown', () => {
      expect(validatePayload(withBody([{ type: 'stack', body: [{ type: 'grid' }] }]))).toEqual([
        'screen.body[0].body[0].type: unknown node type "grid"',
      ])
    })
  })

  describe('icons', () => {
    const withIcons = (): Record<string, any> => {
      const payload = valid()
      payload.screen.body = [
        { type: 'icon', name: 'heart', color: 'critical', size: 'small' },
        { type: 'button', label: 'Go', onTap: 'h1', icon: 'play' },
        { type: 'list', items: [{ id: 'a', label: 'A', icon: 'person' }] },
      ]
      return payload
    }

    it('accepts every name of the table, in every size, on every carrier', () => {
      for (const name of ICON_NAMES) {
        for (const size of ['small', 'medium', 'large']) {
          const payload = valid()
          payload.screen.body = [
            { type: 'icon', name, size },
            { type: 'button', label: 'Go', onTap: 'h1', icon: name },
            { type: 'list', items: [{ id: 'a', label: 'A', icon: name }] },
          ]
          expect(validatePayload(payload)).toEqual([])
        }
      }
    })

    it('requires a name and names the valid ones for an unknown name', () => {
      const payload = withIcons()
      delete payload.screen.body[0].name
      expect(validatePayload(payload)).toEqual(['screen.body[0].name: required'])
      payload.screen.body[0].name = 'hart'
      const [problem] = validatePayload(payload)
      expect(problem).toContain('screen.body[0].name: expected one of heart, heart-outline,')
      expect(problem).toContain('got "hart"')
    })

    it('rejects unknown names on buttons and list items, and unknown sizes', () => {
      const payload = withIcons()
      payload.screen.body[0].size = 'huge'
      payload.screen.body[1].icon = 'rocket'
      payload.screen.body[2].items[0].icon = 7
      const problems = validatePayload(payload)
      expect(problems).toHaveLength(3)
      expect(problems[0]).toBe(
        'screen.body[0].size: expected one of small, medium, large, got "huge"',
      )
      expect(problems[1]).toContain('screen.body[1].icon: expected one of heart,')
      expect(problems[2]).toContain('screen.body[2].items[0].icon: expected one of heart,')
    })
  })

  describe('pickers', () => {
    const withPicker = (props: Record<string, unknown>): Record<string, any> => {
      const payload = valid()
      payload.screen.body = [{ type: 'picker', label: 'P', onChange: 'h1', ...props }]
      return payload
    }
    const sports = [
      { id: 'run', label: 'Run' },
      { id: 'swim', label: 'Swim' },
    ]
    const problems = (props: Record<string, unknown>): string[] =>
      validatePayload(withPicker(props))

    it('accepts each form', () => {
      expect(problems({ options: sports, value: 'swim' })).toEqual([])
      expect(problems({ options: [sports[0]], value: 'run', wrap: true })).toEqual([])
      expect(problems({ min: 0, max: 59, minDigits: 2, unit: 'min', value: '59' })).toEqual([])
      expect(problems({ min: -5, max: 5, step: 0.5, value: '-0.5' })).toEqual([])
      // 1000 values: 0 to 999.
      expect(problems({ min: 0, max: 999, value: '0' })).toEqual([])
    })

    it.each([
      [{ value: 'run' }, 'screen.body[0]: neither options nor min and max are set'],
      [{ min: 0, value: '0' }, 'screen.body[0].max: required with min'],
      [{ max: 9, value: '0' }, 'screen.body[0].min: required with max'],
      [{ options: sports, min: 0, value: 'run' }, 'screen.body[0].min: not allowed beside options'],
      [
        { options: sports, minDigits: 2, value: 'run' },
        'screen.body[0].minDigits: not allowed beside options',
      ],
      [{ options: [], value: 'run' }, 'screen.body[0].options: 0 options; 1 to 100 are allowed'],
      [{ options: sports, value: 'walk' }, 'screen.body[0].value: "walk" matches no option id'],
      [{ min: 5, max: 5, value: '5' }, 'screen.body[0].min: 5 is not below max 5'],
      [{ min: 0, max: 1, step: 0, value: '0' }, 'screen.body[0].step: 0 is not above 0'],
      [
        { min: 0, max: 1, step: 2, value: '0' },
        'screen.body[0].step: 2 is larger than the range 1',
      ],
      [
        { min: 0, max: 1000, value: '0' },
        'screen.body[0].step: 1 makes 1001 values; at most 1000 are allowed',
      ],
      [{ min: 0, max: 9, value: '05' }, 'screen.body[0].value: "05" is not a plain decimal number'],
      [{ min: 0, max: 9, value: '10' }, 'screen.body[0].value: 10 is outside 0..9'],
      [{ min: 0, max: 9, minDigits: 5, value: '1' }, 'screen.body[0].minDigits: 5 is outside 1..4'],
      [
        { min: 0, max: 9, minDigits: 1.5, value: '1' },
        'screen.body[0].minDigits: expected a whole number, got 1.5',
      ],
      [{ min: 0, max: 9, value: 1 }, 'screen.body[0].value: expected string, got number'],
    ])('reports %j', (props, message) => {
      expect(problems(props)).toEqual([message])
    })

    it('reports each range prop beside options, and the bounds of the options', () => {
      expect(problems({ options: sports, min: 0, max: 9, value: 'run' }).sort()).toEqual([
        'screen.body[0].max: not allowed beside options',
        'screen.body[0].min: not allowed beside options',
      ])
      const many = Array.from({ length: 101 }, (_, i) => ({ id: `o${i}`, label: `O${i}` }))
      expect(problems({ options: many, value: 'o0' })).toEqual([
        'screen.body[0].options: 101 options; 1 to 100 are allowed',
      ])
      expect(problems({ options: [sports[0], sports[0]], value: 'run' })).toEqual([
        'screen.body[0].options[1].id: duplicate of screen.body[0].options[0].id',
      ])
    })

    it('reports what a picker group cannot hold, and a group of more than three', () => {
      const payload = valid()
      const p = { type: 'picker', label: 'P', min: 0, max: 9, value: '0', onChange: 'h1' }
      payload.screen.body = [
        { type: 'pickerGroup', label: 'G', separator: ':', body: [p, p, p] },
        { type: 'pickerGroup', label: 'G', body: [p, { type: 'text', value: 'x' }, p, p] },
        { type: 'pickerGroup', label: 'G', separator: '', body: [] },
      ]
      expect(validatePayload(payload)).toEqual([
        'screen.body[1].body[1].type: a picker group cannot hold "text"',
        'screen.body[1].body: a picker group holds at most 3 pickers, got 4',
        'screen.body[2].separator: "" does not match ^[\\s\\S]{1,3}$',
      ])
    })

    it('reports a picker in a row as a node the row cannot hold', () => {
      const payload = valid()
      payload.screen.body = [
        {
          type: 'row',
          body: [{ type: 'picker', label: 'P', min: 0, max: 9, value: '0', onChange: 'h1' }],
        },
      ]
      expect(validatePayload(payload)).toEqual([
        'screen.body[0].body[0].type: a row cannot hold "picker"',
      ])
    })
  })

  describe('inputs', () => {
    const problems = (props: Record<string, unknown>): string[] => {
      const payload = valid()
      payload.screen.body = [{ type: 'input', onChange: 'h1', ...props }]
      return validatePayload(payload)
    }

    it('accepts an empty value, a value inside maxLength, and every optional prop', () => {
      expect(problems({ value: '' })).toEqual([])
      expect(problems({ value: 'abc', maxLength: 3, label: 'L', placeholder: 'P' })).toEqual([])
    })

    it.each([
      [{ value: 'a\nb' }, 'screen.body[0].value: holds a line break; an input holds one line'],
      [{ value: 'a\u2028b' }, 'screen.body[0].value: holds a line break; an input holds one line'],
      [
        { value: 'abcd', maxLength: 3 },
        'screen.body[0].value: 4 characters, more than maxLength 3',
      ],
      [{ value: '', maxLength: 0 }, 'screen.body[0].maxLength: 0 is outside 1..1000'],
      [{ value: '', maxLength: 1001 }, 'screen.body[0].maxLength: 1001 is outside 1..1000'],
      [{ value: '', maxLength: 2.5 }, 'screen.body[0].maxLength: expected a whole number, got 2.5'],
      [{}, 'screen.body[0].value: required'],
      [{ value: '', secure: true, kind: 'number' }, undefined],
    ])('reports %j', (props, message) => {
      expect(problems(props)).toEqual(message === undefined ? [] : [message])
    })

    it('reports an input in a row as a node the row cannot hold', () => {
      const payload = valid()
      payload.screen.body = [{ type: 'row', body: [{ type: 'input', value: '', onChange: 'h1' }] }]
      expect(validatePayload(payload)).toEqual([
        'screen.body[0].body[0].type: a row cannot hold "input"',
      ])
    })

    it('offers no secure or password form', () => {
      expect(Object.keys(NODE_SPECS.input.props).sort()).toEqual(
        ['label', 'maxLength', 'onChange', 'placeholder', 'value'].sort(),
      )
      expect(NODE_SPECS.input.props.maxLength.range).toEqual([1, INPUT_MAX_LENGTH])
    })
  })

  describe('images', () => {
    const withImage = (props: Record<string, unknown>): Record<string, any> => {
      const payload = valid()
      payload.screen.body = [{ type: 'image', ...props }]
      return payload
    }

    it('accepts a source alone and every prop at its bounds', () => {
      expect(validatePayload(withImage({ src: 'assets/a.png' }))).toEqual([])
      for (const [height, radius, fit] of [
        [16, 0, 'contain'],
        [200, 32, 'cover'],
      ]) {
        expect(
          validatePayload(withImage({ src: 'assets/a.jpg', alt: '', height, radius, fit })),
        ).toEqual([])
      }
    })

    it('requires src', () => {
      expect(validatePayload(withImage({ alt: 'x' }))).toEqual(['screen.body[0].src: required'])
    })

    it.each([
      [{ height: 15 }, 'screen.body[0].height: 15 is outside 16..200'],
      [{ height: 201 }, 'screen.body[0].height: 201 is outside 16..200'],
      [{ height: 80.5 }, 'screen.body[0].height: expected a whole number, got 80.5'],
      [{ height: '80' }, 'screen.body[0].height: expected number, got string'],
      [{ radius: -1 }, 'screen.body[0].radius: -1 is outside 0..32'],
      [{ radius: 33 }, 'screen.body[0].radius: 33 is outside 0..32'],
      [{ radius: 2.5 }, 'screen.body[0].radius: expected a whole number, got 2.5'],
      [{ fit: 'fill' }, 'screen.body[0].fit: expected one of contain, cover, got "fill"'],
      [{ alt: 3 }, 'screen.body[0].alt: expected string, got number'],
    ])('rejects %j', (props, problem) => {
      expect(validatePayload(withImage({ src: 'assets/a.png', ...props }))).toEqual([problem])
    })

    it('reports a rejected src with the rule', () => {
      const [problem] = validatePayload(withImage({ src: '../a.png' }))
      expect(problem).toBe(`screen.body[0].src: "../a.png" does not match ${IMAGE_SRC_PATTERN}`)
    })
  })

  it('checks the key of body nodes', () => {
    const payload = valid()
    payload.screen.body[0].key = 'ok'
    payload.screen.body[1].key = 3
    payload.screen.body[2].key = ''
    payload.screen.body[3].key = 'x'.repeat(65)
    payload.screen.body[4].key = 'x'.repeat(64)
    payload.screen.key = 7 // the screen takes no key; an unknown prop there is allowed
    expect(validatePayload(payload)).toEqual([
      'screen.body[1].key: expected string, got number',
      'screen.body[2].key: "" does not match ^[\\s\\S]{1,64}$',
      `screen.body[3].key: "${'x'.repeat(65)}" does not match ^[\\s\\S]{1,64}$`,
    ])
  })

  it('reports a key repeated among siblings, in cards too, but not across bodies', () => {
    const payload = valid()
    const body = payload.screen.body
    body[0].key = 'a'
    body[1].key = 'b'
    body[3].key = 'a'
    body[4].key = 'a'
    body.push({
      type: 'card',
      key: 'c',
      body: [
        { type: 'spacer', key: 'a' },
        { type: 'divider', key: 'a' },
      ],
    })
    expect(validatePayload(payload)).toEqual([
      'screen.body[5].body[1].key: duplicate of screen.body[5].body[0].key',
      'screen.body[3].key: duplicate of screen.body[0].key',
      'screen.body[4].key: duplicate of screen.body[0].key',
    ])
  })

  it('reports a list item id repeated in the same list', () => {
    const payload = valid()
    payload.screen.body[2].items.push({ id: payload.screen.body[2].items[0].id, label: 'Again' })
    expect(validatePayload(payload)).toEqual([
      'screen.body[2].items[2].id: duplicate of screen.body[2].items[0].id',
    ])
  })

  it('validates the theme', () => {
    const payload = valid()
    payload.theme = { accent: 5 }
    expect(validatePayload(payload)).toEqual(['theme.accent: expected string, got number'])
  })
})

describe('image src rule', () => {
  const rule = new RegExp(IMAGE_SRC_PATTERN)
  const accepted = [
    'assets/a.png',
    'assets/route.PNG',
    'assets/photo.jpg',
    'assets/photo.JPEG',
    'assets/photo.JpG',
    'assets/jpeg.jpeg',
    'assets/sub/dir/map_1-small.v2.png',
    'assets/a..b.png',
    'assets/a.b.c.jpg',
    'assets/0.png',
  ]
  const rejected = [
    ['empty', ''],
    ['the folder only', 'assets'],
    ['the folder with a slash', 'assets/'],
    ['no folder', 'a.png'],
    ['wrong folder', 'asset/a.png'],
    ['folder in another case', 'Assets/a.png'],
    ['a parent segment', 'assets/../a.png'],
    ['a parent segment first', '../assets/a.png'],
    ['a parent segment inside', 'assets/sub/../../a.png'],
    ['a parent segment last', 'assets/sub/..'],
    ['a current-directory segment', 'assets/./a.png'],
    ['a long dot segment', 'assets/.../a.png'],
    ['an absolute path', '/assets/a.png'],
    ['an absolute path elsewhere', '/etc/passwd.png'],
    ['a backslash', 'assets\\a.png'],
    ['a backslash parent', 'assets/..\\a.png'],
    ['an encoded dot', 'assets/%2e%2e/a.png'],
    ['an encoded dot upper', 'assets/%2E%2E/a.png'],
    ['an encoded slash', 'assets%2fa.png'],
    ['an encoded name', 'assets/a%2epng'],
    ['an empty segment', 'assets//a.png'],
    ['an empty segment inside', 'assets/sub//a.png'],
    ['a trailing slash', 'assets/a.png/'],
    ['another extension', 'assets/a.gif'],
    ['an svg', 'assets/a.svg'],
    ['no extension', 'assets/a'],
    ['an extension with no name', 'assets/.png'],
    ['an extension in the middle', 'assets/a.png.txt'],
    ['an extension only by a dot-less name', 'assets/apng'],
    ['a space', 'assets/a b.png'],
    ['a newline', 'assets/a\n.png'],
    ['a trailing newline', 'assets/a.png\n'],
    ['a null byte', 'assets/a\0.png'],
    ['non-ASCII letters', 'assets/caf\u00e9.png'],
    ['a URL', 'https://example.com/a.png'],
    ['a file URL', 'file:///assets/a.png'],
    ['a data URL', 'data:image/png;base64,AAAA'],
    ['a protocol-relative URL', '//example.com/assets/a.png'],
    ['a query', 'assets/a.png?x=1'],
    ['a fragment', 'assets/a.png#x'],
    ['a colon', 'assets/a:b.png'],
  ] as const

  it.each(accepted)('accepts %s', src => {
    expect(rule.test(src)).toBe(true)
  })

  it.each(rejected)('rejects %s', (_label, src) => {
    expect(rule.test(src)).toBe(false)
  })
})

describe('icon table', () => {
  it('has unique, lowercase kebab-case names', () => {
    expect(new Set(ICON_NAMES).size).toBe(ICON_NAMES.length)
    for (const name of ICON_NAMES) expect(name).toMatch(/^[a-z]+(-[a-z]+)*$/)
  })

  it('maps every name to an SF Symbol and a Material icon of the core artifact or a path', () => {
    for (const name of ICON_NAMES) {
      const glyph: { sf: string; material?: string; path?: string } = ICONS[name]
      expect(glyph.sf).toMatch(/^[a-z0-9]+(\.[a-z0-9]+)*$/)
      if (glyph.material !== undefined) {
        expect(glyph.path).toBeUndefined()
        expect(glyph.material).toMatch(/^(AutoMirrored\.)?(Filled|Outlined)\.[A-Z][A-Za-z]+$/)
      } else {
        expect(glyph.path).toMatch(/^M[-0-9A-Z .]+Z$/)
      }
    }
  })

  it('maps no two names to the same glyph pair', () => {
    const pairs = ICON_NAMES.map(name => {
      const glyph: { sf: string; material?: string; path?: string } = ICONS[name]
      return `${glyph.sf}|${glyph.material ?? glyph.path}`
    })
    expect(new Set(pairs).size).toBe(pairs.length)
  })

  it('is the value list of every icon prop in the specs', () => {
    const carriers = [
      NODE_SPECS.icon.props.name,
      NODE_SPECS.button.props.icon,
      NODE_SPECS.list.props.items.itemProps.icon,
    ]
    for (const prop of carriers) expect(prop.values).toEqual(ICON_NAMES)
  })
})

describe('specs', () => {
  it('describe the action payload', () => {
    expect(Object.keys(ACTION_SPEC)).toEqual(['handlerId', 'value', 'renderId'])
  })

  it('name a component that the barrel exports, and a builder it keeps internal', () => {
    const components = fs.readFileSync(path.join(__dirname, 'components.ts'), 'utf8')
    const index = fs.readFileSync(path.join(__dirname, 'index.ts'), 'utf8')
    for (const spec of Object.values(NODE_SPECS)) {
      expect(components).toContain(`export const ${spec.component} = ${spec.builder}`)
      expect(index).toContain(`  ${spec.component},`)
      expect(index).not.toContain(`  ${spec.builder},`)
    }
  })
})

describe('differences between the platforms', () => {
  it('name a platform and are printed under the node in the reference', () => {
    const reference = renderReference()
    for (const [type, spec] of Object.entries(NODE_SPECS) as [string, NodeSpec][]) {
      for (const [platform, text] of Object.entries(spec.differences ?? {})) {
        expect(Object.keys(PLATFORM_NAMES)).toContain(platform)
        const section = reference.slice(reference.indexOf(`### \`${type}\``))
        expect(section).toContain(`| ${PLATFORM_NAMES[platform as Platform]} `)
        expect(section).toContain(text)
      }
    }
    expect(NODE_SPECS.stack.differences.watchos).toContain('chips')
  })

  it('name, for a prop some platforms do not honour, a part of the platforms', () => {
    const all = Object.keys(PLATFORM_NAMES)
    for (const spec of Object.values(NODE_SPECS) as NodeSpec[]) {
      const props: PropSpec[] = Object.values(spec.props)
      for (const prop of [...props, ...props.flatMap(p => Object.values(p.itemProps ?? {}))]) {
        if (prop.platforms === undefined) continue
        expect(prop.platforms.length).toBeGreaterThan(0)
        expect(prop.platforms.length).toBeLessThan(all.length)
        for (const platform of prop.platforms) expect(all).toContain(platform)
      }
    }
  })
})

describe('schema bundle isolation', () => {
  it('keeps the specs, validator and reference out of the main barrel', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const barrel = require('./index') as Record<string, unknown>
    for (const name of [
      'NODE_SPECS',
      'IMAGE_SRC_PATTERN',
      'PAYLOAD_SPEC',
      'ACTION_SPEC',
      'validatePayload',
      'renderReference',
    ]) {
      expect(name in barrel).toBe(false)
    }
  })

  it('keeps nodes.ts free of imports of the specs', () => {
    const source = fs.readFileSync(path.join(__dirname, 'schema/nodes.ts'), 'utf8')
    expect(source).not.toMatch(/from\s+['"][^'"]*specs/)
    expect(source).not.toMatch(/from\s+['"][^'"]*(validate|reference)/)
  })

  it('keeps the schema tooling out of every other source file', () => {
    const files = fs
      .readdirSync(__dirname)
      .filter(f => /\.ts$/.test(f) && !/\.(spec|type-test)\.ts$/.test(f))
    for (const file of files) {
      const source = fs.readFileSync(path.join(__dirname, file), 'utf8')
      expect(source).not.toMatch(
        /from\s+['"]\.\/schema(\/index|\/specs|\/validate|\/reference)?['"]/,
      )
    }
  })
})
