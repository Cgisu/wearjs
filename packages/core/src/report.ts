import { devtoolsEnabled, emitDevtools } from './devtools/hook'

export type ErrorReporter = (error: unknown, context: string) => void

const describe = (error: unknown): { line: string; stack?: string } => {
  if (error instanceof Error) {
    return {
      line: `${error.name}: ${error.message}`,
      stack: typeof error.stack === 'string' ? error.stack : undefined,
    }
  }
  return { line: String(error) }
}

const defaultReporter: ErrorReporter = (error, context) => {
  const { line, stack } = describe(error)
  // The runtime has no logger of its own; the shell routes console.error to the
  // native log, which is where a developer looks for a swallowed failure.
  // eslint-disable-next-line no-console
  console.error(`[wear] ${context}: ${line}${stack ? `\n${stack}` : ''}`)
}

let reporter: ErrorReporter = defaultReporter

/** Replace the error reporter; pass `undefined` to restore the default. */
export function setErrorReporter(fn?: ErrorReporter): void {
  reporter = fn ?? defaultReporter
}

/**
 * Report an error the runtime caught on the app's behalf (a listener or
 * handler that threw). Never throws itself.
 */
export function reportError(error: unknown, context: string): void {
  if (devtoolsEnabled()) {
    const { line, stack } = describe(error)
    emitDevtools({
      type: 'error',
      context,
      name: error instanceof Error ? error.name : 'Error',
      message: error instanceof Error ? error.message : line,
      stack,
    })
  }
  try {
    reporter(error, context)
  } catch {
    // A failing reporter must not turn a reported error into a crash.
  }
}
