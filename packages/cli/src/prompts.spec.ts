import { PassThrough } from 'stream'
import { Screen } from '../test/screen'
import { outputFor } from './banner'
import {
  KeyReader,
  PromptCancelled,
  askConfirm,
  askMultiselect,
  askSelect,
  askText,
} from './prompts'
import type { PromptIo } from './prompts'

const UP = '\x1b[A'
const DOWN = '\x1b[B'
const ENTER = '\r'
const BACKSPACE = '\x7f'
const CTRL_C = '\x03'

/** A terminal for one spec: the keys go in through `type`, the frames land on `screen`. */
function terminal(env: Record<string, string> = {}) {
  const input = Object.assign(new PassThrough(), {
    isTTY: true,
    raw: [] as boolean[],
    setRawMode(mode: boolean) {
      input.raw.push(mode)
    },
  })
  const screen = new Screen()
  const keys = new KeyReader(input)
  const io: PromptIo = {
    keys,
    write: screen.write,
    output: outputFor({ isTTY: true, columns: 80, env: { LANG: 'en_US.UTF-8', ...env } }),
  }
  const type = (text: string): void => {
    input.write(text)
  }
  return { input, screen, keys, io, type }
}

const tick = (): Promise<void> => new Promise(resolve => setImmediate(resolve))

const LANGUAGES = [
  { value: 'ts', label: 'TypeScript', hint: 'recommended' },
  { value: 'js', label: 'JavaScript' },
]

describe('a line of text', () => {
  it('shows the initial answer and takes it on Enter', async () => {
    const t = terminal()
    const answer = askText(t.io, { message: 'App name', initial: 'Tempo' })
    await tick()
    expect(t.screen.text()).toEqual(['◆  App name', '│   Tempo'])
    t.type(ENTER)
    await expect(answer).resolves.toBe('Tempo')
    expect(t.screen.text()).toEqual(['◇  App name', '│  Tempo'])
    t.keys.close()
  })

  it('takes typed text, with Backspace, and trims it', async () => {
    const t = terminal()
    const answer = askText(t.io, { message: 'App name', initial: 'Tempo' })
    t.type(' Run Log')
    t.type(BACKSPACE)
    t.type('g ')
    await tick()
    expect(t.screen.text()).toEqual(['◆  App name', '│   Run Log'])
    t.type(ENTER)
    await expect(answer).resolves.toBe('Run Log')
    t.keys.close()
  })

  it('says what is wrong and asks again', async () => {
    const t = terminal()
    const answer = askText(t.io, {
      message: 'App id',
      initial: 'nope',
      validate: value => (value.includes('.') ? undefined : 'Use a reverse-DNS id.'),
    })
    t.type(ENTER)
    await tick()
    expect(t.screen.text()).toEqual(['◆  App id', '│   nope', '│  ▲ Use a reverse-DNS id.'])
    t.type('com.example.run')
    await tick()
    // A key clears the message.
    expect(t.screen.text()).toEqual(['◆  App id', '│  com.example.run'])
    t.type(ENTER)
    await expect(answer).resolves.toBe('com.example.run')
    expect(t.screen.text()).toEqual(['◇  App id', '│  com.example.run'])
    t.keys.close()
  })
})

describe('one of a list', () => {
  it('starts on the initial choice, moves with the arrows and wraps', async () => {
    const t = terminal()
    const answer = askSelect(t.io, { message: 'Language', choices: LANGUAGES, initial: 'ts' })
    await tick()
    expect(t.screen.text()).toEqual([
      '◆  Language',
      '│  ● TypeScript  recommended',
      '│  ○ JavaScript',
    ])
    t.type(DOWN)
    t.type(DOWN)
    t.type(UP)
    t.type(ENTER)
    await expect(answer).resolves.toBe('js')
    expect(t.screen.text()).toEqual(['◇  Language', '│  JavaScript'])
    t.keys.close()
  })
})

describe('several of a list', () => {
  const PLUGINS = ['haptics', 'storage', 'health', 'speech'].map(value => ({
    value,
    label: value,
  }))

  it('marks with Space and goes on with Enter', async () => {
    const t = terminal()
    const answer = askMultiselect(t.io, {
      message: 'Plugins',
      choices: PLUGINS,
      initial: ['haptics', 'storage'],
    })
    await tick()
    expect(t.screen.text()).toEqual([
      '◆  Plugins  Space marks, Enter goes on',
      '│  › ■ haptics',
      '│    ■ storage',
      '│    □ health',
      '│    □ speech',
    ])
    t.type(DOWN)
    t.type(' ')
    t.type(DOWN)
    t.type(' ')
    t.type(UP)
    t.type(UP)
    t.type(UP)
    t.type(' ')
    await tick()
    expect(t.screen.text()).toEqual([
      '◆  Plugins  Space marks, Enter goes on',
      '│    ■ haptics',
      '│    □ storage',
      '│    ■ health',
      '│  › ■ speech',
    ])
    t.type(ENTER)
    await expect(answer).resolves.toEqual(['haptics', 'health', 'speech'])
    expect(t.screen.text()).toEqual(['◇  Plugins', '│  haptics, health, speech'])
    t.keys.close()
  })

  it('accepts none', async () => {
    const t = terminal()
    const answer = askMultiselect(t.io, { message: 'Plugins', choices: PLUGINS, initial: [] })
    t.type(ENTER)
    await expect(answer).resolves.toEqual([])
    expect(t.screen.text()).toEqual(['◇  Plugins', '│  none'])
    t.keys.close()
  })
})

describe('yes or no', () => {
  it('takes the initial answer on Enter, and y or n at once', async () => {
    const t = terminal()
    const first = askConfirm(t.io, { message: 'Install dependencies with npm?', initial: true })
    await tick()
    expect(t.screen.text()).toEqual(['◆  Install dependencies with npm?', '│  ● Yes / ○ No'])
    t.type(ENTER)
    await expect(first).resolves.toBe(true)
    const second = askConfirm(t.io, { message: 'Again?', initial: true })
    t.type('n')
    await expect(second).resolves.toBe(false)
    const third = askConfirm(t.io, { message: 'Once more?', initial: true })
    t.type('\x1b[C')
    t.type(ENTER)
    await expect(third).resolves.toBe(false)
    expect(t.screen.text()).toEqual([
      '◇  Install dependencies with npm?',
      '│  Yes',
      '◇  Again?',
      '│  No',
      '◇  Once more?',
      '│  No',
    ])
    t.keys.close()
  })
})

describe('the keys', () => {
  it('keeps keys typed before a question is asked', async () => {
    const t = terminal()
    t.type(`Run${ENTER}${DOWN}${ENTER}y`)
    expect(await askText(t.io, { message: 'App name', initial: 'Tempo' })).toBe('Run')
    expect(await askSelect(t.io, { message: 'Language', choices: LANGUAGES, initial: 'ts' })).toBe(
      'js',
    )
    expect(await askConfirm(t.io, { message: 'Install?', initial: false })).toBe(true)
    t.keys.close()
  })

  it('stops on Ctrl+C, leaves the question on the screen and shows the cursor again', async () => {
    const t = terminal()
    const answer = askText(t.io, { message: 'App name', initial: 'Tempo' })
    t.type('Ru')
    t.type(CTRL_C)
    await expect(answer).rejects.toBeInstanceOf(PromptCancelled)
    expect(t.screen.text()).toEqual(['◇  App name'])
    expect(t.screen.raw.endsWith('\x1b[?25h')).toBe(true)
    t.keys.close()
    expect(t.input.raw).toEqual([true, false])
  })

  it('stops when the input ends', async () => {
    const t = terminal()
    const answer = askSelect(t.io, { message: 'Language', choices: LANGUAGES, initial: 'ts' })
    t.input.end()
    await expect(answer).rejects.toBeInstanceOf(PromptCancelled)
    t.keys.close()
  })
})

describe('without colour and without UTF-8', () => {
  it('draws the same questions with ASCII symbols and no colour', async () => {
    const t = terminal({ LANG: 'C', NO_COLOR: '1' })
    const answer = askSelect(t.io, { message: 'Language', choices: LANGUAGES, initial: 'ts' })
    await tick()
    expect(t.screen.text()).toEqual([
      '*  Language',
      '|  (*) TypeScript  recommended',
      '|  ( ) JavaScript',
    ])
    expect(t.screen.raw).not.toContain('\x1b[3')
    t.type(ENTER)
    await answer
    expect(t.screen.text()).toEqual(['o  Language', '|  TypeScript'])
    t.keys.close()
  })
})
