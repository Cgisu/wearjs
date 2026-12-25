import * as vm from 'vm'
import { bundleLine } from './engine-facts'
import type { EngineFinding } from './engine-facts'
import { parseSourceMap } from './source-map'

/** A place in the bundle where it stops being JavaScript. */
interface Unparsed {
  message: string
  /** 1-based line of the bundle. */
  line: number
  /** 1-based column of the bundle. */
  column: number
}

const FILE = 'app.js'

/** Compiles `code` as the engines do, as a script, without running it. */
function unparsed(code: string): Unparsed | undefined {
  try {
    new vm.Script(code, { filename: FILE })
    return undefined
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    // The stack starts with `app.js:<line>`, the line's text and a row of
    // carets under the place.
    const [head = '', , carets = ''] = (error.stack ?? '').split('\n')
    return {
      message: error.message,
      line: Number(/:(\d+)$/.exec(head)?.[1] ?? 1),
      column: Math.max(carets.indexOf('^'), 0) + 1,
    }
  }
}

/** The bundled script does not parse; `problem` places it as `wear sync --check` lists it. */
export class BundleSyntaxError extends Error {
  constructor(readonly problem: EngineFinding) {
    super(
      problem.file === undefined
        ? problem.message
        : `${problem.file}:${problem.line}:${problem.column}: ${problem.message}`,
    )
    this.name = 'BundleSyntaxError'
  }
}

/**
 * Refuses a bundle that does not parse, which otherwise fails on the watch:
 * the bundler accepts its input, and rewrites a logical assignment to a
 * `super` property into a form that is not JavaScript. `map` is the map of a
 * development bundle; without it, the module is read from the bundler's
 * comments.
 */
export function requireParses(code: string, map?: string): void {
  const found = unparsed(code)
  if (found === undefined) return
  const hint = /\bsuper\b/.test(found.message)
    ? '. A logical assignment to a super property (super.x ||= y) becomes this: write super.x = super.x || y'
    : ''
  const text = `The bundled script does not parse: ${found.message}${hint}.`
  const original =
    map === undefined ? undefined : parseSourceMap(map)?.lookup(found.line, found.column)
  if (original) {
    throw new BundleSyntaxError({
      message: text,
      file: original.source.replace(/\\/g, '/'),
      line: original.line,
      column: original.column,
    })
  }
  throw new BundleSyntaxError({
    message: `${text} (${bundleLine(code.split('\n'), found.line)})`,
  })
}
