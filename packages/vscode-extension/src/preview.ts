import type { Invocation } from './cli'
import { DevOutputParser } from './devserver'
import type { DevUrls } from './devserver'
import { failureHtml, previewHtml, startingHtml } from './webview'

/** The part of a child process the preview uses. */
export interface ChildLike {
  stdout: { on(event: 'data', listener: (chunk: string | Buffer) => void): unknown } | null
  stderr: { on(event: 'data', listener: (chunk: string | Buffer) => void): unknown } | null
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'close', listener: (code: number | null, signal: string | null) => void): unknown
}

/** The part of a webview panel the preview uses. */
export interface PanelLike {
  webview: { html: string }
  onDidDispose(listener: () => void): unknown
  reveal(): void
  dispose(): void
}

export interface PreviewDeps {
  /** Start the dev server in the project directory. */
  spawn(cwd: string, invocation: Invocation): ChildLike
  /** Stop the child and anything it started (see `stopProcessTree`). */
  stop(child: ChildLike): void
  createPanel(): PanelLike
  /** `vscode.env.asExternalUri`: forwards the port in a remote workspace. */
  externalUri(url: string): Promise<string>
  output: { append(text: string): void; appendLine(line: string): void }
}

export type StartResult = 'started' | 'already-running'

const TAIL_LINES = 20

interface Session {
  panel: PanelLike
  child?: ChildLike
  /** Bumped on each launch so events of an earlier child are ignored. */
  generation: number
  tail: string[]
  partial: { out: string; err: string }
}

/** One preview per project directory: a panel and the dev server behind it. */
export class PreviewManager {
  private readonly sessions = new Map<string, Session>()

  constructor(private readonly deps: PreviewDeps) {}

  isRunning(dir: string): boolean {
    return this.sessions.get(dir)?.child !== undefined
  }

  start(dir: string, projectName: string, invocation: Invocation): StartResult {
    const existing = this.sessions.get(dir)
    if (existing?.child) {
      existing.panel.reveal()
      return 'already-running'
    }
    const session: Session = existing ?? {
      panel: this.deps.createPanel(),
      generation: 0,
      tail: [],
      partial: { out: '', err: '' },
    }
    if (!existing) {
      this.sessions.set(dir, session)
      session.panel.onDidDispose(() => {
        // Closing the panel stops the server it shows.
        if (this.sessions.get(dir) === session) {
          this.sessions.delete(dir)
        }
        this.halt(session)
      })
    } else {
      session.panel.reveal()
    }
    this.launch(dir, projectName, invocation, session)
    return 'started'
  }

  /** Stop the preview of a project; true when there was one. */
  stop(dir: string): boolean {
    const session = this.sessions.get(dir)
    if (!session) {
      return false
    }
    this.sessions.delete(dir)
    this.halt(session)
    session.panel.dispose()
    return true
  }

  stopAll(): void {
    for (const dir of [...this.sessions.keys()]) {
      this.stop(dir)
    }
  }

  /** Detach from the current child and stop it. */
  private halt(session: Session): void {
    session.generation += 1
    const child = session.child
    session.child = undefined
    if (child) {
      this.deps.stop(child)
    }
  }

  private launch(dir: string, projectName: string, invocation: Invocation, session: Session): void {
    const { deps } = this
    session.generation += 1
    const generation = session.generation
    const current = (): boolean => session.generation === generation
    session.tail = []
    session.partial = { out: '', err: '' }
    session.panel.webview.html = startingHtml(projectName)
    const parser = new DevOutputParser()
    let printed = false
    const fail = (detail: string): void => {
      session.child = undefined
      session.panel.webview.html = failureHtml(detail, session.tail)
    }

    let child: ChildLike
    try {
      child = deps.spawn(dir, invocation)
    } catch (error) {
      fail(`Could not start the wear CLI: ${(error as Error).message}`)
      return
    }
    session.child = child

    const onData = (stream: 'out' | 'err') => (chunk: string | Buffer) => {
      if (!current()) {
        return
      }
      const text = String(chunk)
      deps.output.append(text)
      const lines = (session.partial[stream] + text).split(/\r?\n/)
      session.partial[stream] = lines.pop() ?? ''
      session.tail.push(...lines.filter(line => line !== ''))
      session.tail = session.tail.slice(-TAIL_LINES)
      if (stream === 'out') {
        const urls = parser.feed(text)
        if (urls) {
          printed = true
          void this.show(session, generation, urls)
        }
      }
    }
    child.stdout?.on('data', onData('out'))
    child.stderr?.on('data', onData('err'))
    child.on('error', error => {
      if (current()) {
        fail(
          `Could not start the wear CLI: ${error.message}. Install @wearjs/cli in the project or set wearjs.cliCommand.`,
        )
      }
    })
    child.on('close', (code, signal) => {
      if (!current()) {
        return
      }
      deps.output.appendLine(
        `[wear.js] the dev server ended (${signal ?? `exit code ${String(code)}`})`,
      )
      fail(
        signal
          ? `The dev server was stopped by ${signal}.`
          : `The dev server exited with code ${String(code)}${
              printed ? '' : ' before it printed its address'
            }.`,
      )
    })
  }

  private async show(session: Session, generation: number, urls: DevUrls): Promise<void> {
    try {
      const frameUrl = await this.deps.externalUri(urls.embedUrl)
      if (session.generation === generation) {
        session.panel.webview.html = previewHtml(frameUrl)
      }
    } catch (error) {
      if (session.generation === generation) {
        session.panel.webview.html = failureHtml(
          `The preview address could not be opened: ${(error as Error).message}`,
          session.tail,
        )
      }
    }
  }
}
