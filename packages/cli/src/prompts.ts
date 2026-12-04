import * as readline from 'readline'
import type { Output } from './banner'
import { painter, symbolsFor } from './banner'

/**
 * The questions of `npm create wear`: a line of text, one of a list, several
 * of a list, yes or no. They are asked only in a terminal (see `outputFor`);
 * every question has a flag, so a script never sees one. Keys are read from
 * one reader for all the questions, so keys typed ahead are kept.
 */

/** Thrown when the questions stop: Ctrl+C, or the input ended. */
export class PromptCancelled extends Error {
  constructor() {
    super('Stopped.')
    this.name = 'PromptCancelled'
  }
}

/** The input the keys come from: standard input, or a stream in a test. */
export interface KeyInput extends NodeJS.EventEmitter {
  isTTY?: boolean
  setRawMode?(mode: boolean): unknown
  resume(): unknown
  pause(): unknown
}

export interface Key {
  name?: string
  ctrl?: boolean
  meta?: boolean
  sequence?: string
}

/** The keys of a terminal, in order, with the ones typed before a question is asked. */
export class KeyReader {
  private readonly queue: { text: string | undefined; key: Key }[] = []
  private waiting: ((entry: { text: string | undefined; key: Key }) => void) | undefined
  private ended = false
  private readonly onKey = (text: string | undefined, key: Key | undefined): void => {
    this.push({ text, key: key ?? { sequence: text } })
  }
  private readonly onEnd = (): void => {
    this.ended = true
    this.push({ text: undefined, key: { name: 'end' } })
  }

  private readonly input: KeyInput

  constructor(input: KeyInput) {
    this.input = input
    readline.emitKeypressEvents(input as unknown as NodeJS.ReadableStream)
    input.setRawMode?.(true)
    input.on('keypress', this.onKey)
    input.on('end', this.onEnd)
    input.resume()
  }

  private push(entry: { text: string | undefined; key: Key }): void {
    const waiting = this.waiting
    if (waiting) {
      this.waiting = undefined
      waiting(entry)
    } else {
      this.queue.push(entry)
    }
  }

  next(): Promise<{ text: string | undefined; key: Key }> {
    const entry = this.queue.shift()
    if (entry) return Promise.resolve(entry)
    if (this.ended) return Promise.resolve({ text: undefined, key: { name: 'end' } })
    return new Promise(resolve => {
      this.waiting = resolve
    })
  }

  /** Gives the terminal back: raw mode off, no more reading. */
  close(): void {
    this.input.removeListener('keypress', this.onKey)
    this.input.removeListener('end', this.onEnd)
    this.input.setRawMode?.(false)
    this.input.pause()
  }
}

export interface PromptIo {
  keys: KeyReader
  /** Raw output: the frames are redrawn in place. */
  write(text: string): void
  output: Output
}

export interface Choice<T> {
  value: T
  label: string
  hint?: string
}

type Status = 'active' | 'done' | 'cancelled'

const ESC = String.fromCharCode(27)
const HIDE_CURSOR = `${ESC}[?25l`
const SHOW_CURSOR = `${ESC}[?25h`
const erase = (lines: number): string => (lines > 0 ? `${ESC}[${lines}A\r${ESC}[J` : '')

const isCancel = (key: Key): boolean =>
  (key.ctrl === true && (key.name === 'c' || key.name === 'd')) || key.name === 'end'
const isSubmit = (key: Key): boolean => key.name === 'return' || key.name === 'enter'
const isPrintable = (text: string): boolean =>
  text !== '' && [...text].every(char => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127)

/**
 * One question: draws `render` for the state, hands every key to `onKey`,
 * and redraws until a key submits it. The answered question stays on the
 * screen as two lines, its title and its answer.
 */
async function ask<S, R>(
  io: PromptIo,
  initial: S,
  render: (state: S, status: Status) => string[],
  onKey: (state: S, text: string | undefined, key: Key) => { state: S; submit?: R },
): Promise<R> {
  let state = initial
  let drawn = 0
  const draw = (status: Status): void => {
    const lines = render(state, status)
    io.write(`${erase(drawn)}${lines.join('\n')}\n`)
    drawn = lines.length
  }
  io.write(HIDE_CURSOR)
  try {
    draw('active')
    for (;;) {
      const { text, key } = await io.keys.next()
      if (isCancel(key)) {
        draw('cancelled')
        throw new PromptCancelled()
      }
      const next = onKey(state, text, key)
      state = next.state
      if (next.submit !== undefined) {
        draw('done')
        return next.submit
      }
      draw('active')
    }
  } finally {
    io.write(SHOW_CURSOR)
  }
}

/** The look of the questions, from the output's paint and characters. */
const look = (io: PromptIo) => {
  const colors = painter(io.output.paint)
  const symbols = symbolsFor(io.output)
  const bar = colors.dim(symbols.bar)
  const title = (message: string, status: Status): string =>
    status === 'active'
      ? `${colors.green(symbols.active)}  ${colors.bold(message)}`
      : status === 'done'
        ? `${colors.green(symbols.done)}  ${message}`
        : `${colors.yellow(symbols.done)}  ${colors.dim(message)}`
  const answer = (text: string): string => `${bar}  ${text}`
  return { colors, symbols, bar, title, answer }
}

export interface TextQuestion {
  message: string
  /** The answer when Enter is pressed on an empty line, shown dimmed. */
  initial: string
  /** A message that says what is wrong with the answer, or undefined. */
  validate?(value: string): string | undefined
}

/** A line of text. An empty answer is the initial one. */
export function askText(io: PromptIo, question: TextQuestion): Promise<string> {
  const { colors, symbols, title, answer } = look(io)
  const cursor = io.output.paint === 'plain' ? '_' : colors.tile(' ')
  return ask<{ value: string; error?: string }, string>(
    io,
    { value: '' },
    (state, status) => {
      const value = state.value === '' ? question.initial : state.value
      if (status === 'done') return [title(question.message, status), answer(value)]
      if (status === 'cancelled') return [title(question.message, status)]
      const shown =
        state.value === '' ? `${cursor}${colors.dim(question.initial)}` : `${state.value}${cursor}`
      return [
        title(question.message, status),
        answer(shown),
        ...(state.error ? [answer(colors.yellow(`${symbols.warn} ${state.error}`))] : []),
      ]
    },
    (state, text, key) => {
      if (isSubmit(key)) {
        const value = (state.value === '' ? question.initial : state.value).trim()
        const error = question.validate?.(value)
        return error === undefined ? { state, submit: value } : { state: { ...state, error } }
      }
      if (key.name === 'backspace') {
        return { state: { value: [...state.value].slice(0, -1).join('') } }
      }
      if (text !== undefined && !key.ctrl && !key.meta && isPrintable(text)) {
        return { state: { value: state.value + text } }
      }
      return { state }
    },
  )
}

export interface SelectQuestion<T> {
  message: string
  choices: readonly Choice<T>[]
  initial: T
}

const moveKeys = (key: Key): number =>
  key.name === 'up' || key.name === 'k' ? -1 : key.name === 'down' || key.name === 'j' ? 1 : 0

/** One of a list: the arrow keys move, Enter chooses. */
export function askSelect<T>(io: PromptIo, question: SelectQuestion<T>): Promise<T> {
  const { colors, symbols, title, answer } = look(io)
  const start = Math.max(
    0,
    question.choices.findIndex(choice => choice.value === question.initial),
  )
  return ask<number, { value: T }>(
    io,
    start,
    (index, status) => {
      const chosen = question.choices[index]
      if (status === 'done') return [title(question.message, status), answer(chosen.label)]
      if (status === 'cancelled') return [title(question.message, status)]
      return [
        title(question.message, status),
        ...question.choices.map((choice, at) => {
          const hint = choice.hint ? `  ${colors.dim(choice.hint)}` : ''
          return at === index
            ? answer(`${colors.green(symbols.radioOn)} ${choice.label}${hint}`)
            : answer(colors.dim(`${symbols.radioOff} ${choice.label}`))
        }),
      ]
    },
    (index, _text, key) => {
      if (isSubmit(key)) return { state: index, submit: { value: question.choices[index].value } }
      const step = moveKeys(key)
      const count = question.choices.length
      return { state: (index + step + count) % count }
    },
  ).then(result => result.value)
}

export interface MultiselectQuestion<T> {
  message: string
  choices: readonly Choice<T>[]
  initial: readonly T[]
}

/** Several of a list, or none: the arrow keys move, Space marks, Enter goes on. */
export function askMultiselect<T>(io: PromptIo, question: MultiselectQuestion<T>): Promise<T[]> {
  const { colors, symbols, title, answer } = look(io)
  const marked = new Set(
    question.choices.flatMap((choice, at) => (question.initial.includes(choice.value) ? [at] : [])),
  )
  return ask<{ index: number; marked: Set<number> }, { values: T[] }>(
    io,
    { index: 0, marked },
    (state, status) => {
      const values = question.choices.filter((_, at) => state.marked.has(at))
      if (status === 'done') {
        return [
          title(question.message, status),
          answer(values.length > 0 ? values.map(choice => choice.label).join(', ') : 'none'),
        ]
      }
      if (status === 'cancelled') return [title(question.message, status)]
      return [
        `${title(question.message, status)}  ${colors.dim('Space marks, Enter goes on')}`,
        ...question.choices.map((choice, at) => {
          const pointer = at === state.index ? symbols.pointer : ' '
          const on = state.marked.has(at)
          const box = on ? colors.green(symbols.checkOn) : symbols.checkOff
          const label = on ? choice.label : colors.dim(choice.label)
          const hint = choice.hint && at === state.index ? `  ${colors.dim(choice.hint)}` : ''
          return answer(`${pointer} ${box} ${label}${hint}`)
        }),
      ]
    },
    (state, text, key) => {
      if (isSubmit(key)) {
        return {
          state,
          submit: {
            values: question.choices.filter((_, at) => state.marked.has(at)).map(c => c.value),
          },
        }
      }
      if (key.name === 'space' || text === ' ') {
        const next = new Set(state.marked)
        if (next.has(state.index)) next.delete(state.index)
        else next.add(state.index)
        return { state: { ...state, marked: next } }
      }
      const count = question.choices.length
      return { state: { ...state, index: (state.index + moveKeys(key) + count) % count } }
    },
  ).then(result => result.values)
}

export interface ConfirmQuestion {
  message: string
  initial: boolean
}

/** Yes or no: `y` and `n`, or the arrow keys, then Enter. */
export function askConfirm(io: PromptIo, question: ConfirmQuestion): Promise<boolean> {
  const { colors, symbols, title, answer } = look(io)
  return ask<boolean, { value: boolean }>(
    io,
    question.initial,
    (yes, status) => {
      if (status === 'done') return [title(question.message, status), answer(yes ? 'Yes' : 'No')]
      if (status === 'cancelled') return [title(question.message, status)]
      const option = (on: boolean, label: string): string =>
        on
          ? `${colors.green(symbols.radioOn)} ${label}`
          : colors.dim(`${symbols.radioOff} ${label}`)
      return [
        title(question.message, status),
        answer(`${option(yes, 'Yes')} ${colors.dim('/')} ${option(!yes, 'No')}`),
      ]
    },
    (yes, text, key) => {
      if (isSubmit(key)) return { state: yes, submit: { value: yes } }
      if (text === 'y' || text === 'Y') return { state: true, submit: { value: true } }
      if (text === 'n' || text === 'N') return { state: false, submit: { value: false } }
      if (['left', 'right', 'up', 'down', 'tab'].includes(key.name ?? '')) return { state: !yes }
      return { state: yes }
    },
  ).then(result => result.value)
}
