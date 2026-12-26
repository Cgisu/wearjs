/**
 * The editor check, run inside Visual Studio Code by scripts/test-editor.mjs:
 * the extension active in a project made by `wear init`, its commands
 * executed through `vscode.commands`, and what they do read back through the
 * editor API (tasks, debug sessions, tabs, diagnostics, code lenses) and the
 * output the CLI printed (kept by scripts/editor-cli.mjs).
 *
 * The prompts the extension shows (quick picks and notifications) are
 * answered here: this module is loaded from inside the extension's folder, so
 * it gets the same `vscode` API object as the extension, and the first step
 * checks that a replaced `window` function is the one the extension calls.
 *
 * The dev page inside the preview panel's frame is driven over the debugging
 * port of this editor instance (`./frame`), with the extension's save dialog
 * answered here as well.
 *
 * Each step prints `ok - <step>` or `not ok - <step>: <reason>`; the first
 * failure ends the run with an error, which ends the editor with a failure.
 * Device names are never printed.
 */
import { execFileSync } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'
import * as vscode from 'vscode'
import { isReplayDebugSession } from '../../src/recording'
import { connectEditor } from './frame'
import type { EditorProtocol, Frame } from './frame'

interface Fixture {
  projectDir: string
  recording: string
  sessionFile: string
  oldSessionFile: string
  logDir: string
  node: string
  cliBin: string
  /** The loopback debugging port of this editor instance, for the preview's frame. */
  debugPort: number
  /** Where the stubbed save dialog puts session files. */
  saveDir: string
  /** A folder with `gradlew` and `gradle/wrapper/` for the Wear OS project, when given. */
  gradleWrapper?: string
  /** With `--packaged`: the folder the editor installed the packaged file into. */
  installedExtension?: string
}

/** One run of the CLI, as scripts/editor-cli.mjs kept it. */
interface CliRun {
  args: string[]
  pid: number
  child: number
  text: string
  ended: boolean
}

type Answer = (items: readonly vscode.QuickPickItem[]) => vscode.QuickPickItem | undefined

const fixture = JSON.parse(
  fs.readFileSync(process.env.WEAR_EDITOR_FIXTURE ?? '', 'utf8'),
) as Fixture
const configUri = vscode.Uri.file(path.join(fixture.projectDir, 'wear.config.json'))
const appUri = vscode.Uri.file(path.join(fixture.projectDir, 'app', 'app.js'))

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

/** Poll `fn` until it returns a truthy value, for at most `timeout` ms. */
async function waitFor<T>(
  fn: () => T | undefined | false | Promise<T | undefined | false>,
  what: string,
  timeout = 30_000,
): Promise<T> {
  const deadline = Date.now() + timeout
  let last: unknown
  for (;;) {
    try {
      const value = await fn()
      if (value) {
        return value
      }
      last = value
    } catch (error) {
      last = error instanceof Error ? error.message : error
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `timed out after ${timeout} ms waiting for ${what}; last value: ${String(last).slice(0, 200)}`,
      )
    }
    await sleep(200)
  }
}

/** A promise with a time limit. */
const within = <T>(promise: Thenable<T>, what: string, timeout = 30_000): Promise<T> =>
  Promise.race([
    Promise.resolve(promise),
    sleep(timeout).then(() => {
      throw new Error(`${what} did not end within ${timeout} ms`)
    }),
  ])

const cliRuns = (): CliRun[] =>
  fs
    .readdirSync(fixture.logDir)
    .sort()
    .map(name => {
      const text = fs.readFileSync(path.join(fixture.logDir, name), 'utf8')
      const newline = text.indexOf('\n')
      const head = JSON.parse(text.slice(0, newline)) as Omit<CliRun, 'text' | 'ended'>
      const body = text.slice(newline + 1)
      return { ...head, text: body, ended: /\n\[(exit|error) [^\]]*\]\n$/.test(body) }
    })

const runsOf = (...args: string[]): CliRun[] =>
  cliRuns().filter(run => args.every((arg, index) => run.args[index] === arg))

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const allTabs = (): vscode.Tab[] => vscode.window.tabGroups.all.flatMap(group => group.tabs)
const webviewTab = (label: string): vscode.Tab | undefined =>
  allTabs().find(tab => tab.label === label && tab.input instanceof vscode.TabInputWebview)

const codeOf = (diagnostic: vscode.Diagnostic): string | undefined => {
  const code = diagnostic.code
  if (typeof code === 'object' && code !== null) {
    return String(code.value)
  }
  return code === undefined ? undefined : String(code)
}
const wearDiagnostics = (uri: vscode.Uri): vscode.Diagnostic[] =>
  vscode.languages.getDiagnostics(uri).filter(diagnostic => diagnostic.source === 'wear')

/** Replace the whole text of a document through the editor and save it. */
async function setText(uri: vscode.Uri, text: string): Promise<void> {
  const document = await vscode.workspace.openTextDocument(uri)
  await vscode.window.showTextDocument(document)
  const edit = new vscode.WorkspaceEdit()
  edit.replace(
    uri,
    new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)),
    text,
  )
  if (!(await vscode.workspace.applyEdit(edit))) {
    throw new Error(`the edit of ${path.basename(uri.fsPath)} was not applied`)
  }
  if (!(await document.save())) {
    throw new Error(`${path.basename(uri.fsPath)} was not saved`)
  }
}

// What the extension showed, and the answers it gets.
const messages: { kind: string; text: string }[] = []
const statusMessages: string[] = []
const offered: { title?: string; placeHolder?: string; labels: string[] }[] = []
const answers: Answer[] = []
const answer = (...queued: Answer[]): void => {
  answers.push(...queued)
}
const dismiss: Answer = () => undefined
const pickLabel =
  (label: string): Answer =>
  items =>
    items.find(item => item.label === label)

function answerPrompts(): void {
  const window = vscode.window as unknown as Record<string, unknown>
  for (const kind of ['showInformationMessage', 'showWarningMessage', 'showErrorMessage']) {
    window[kind] = (text: string) => {
      messages.push({ kind, text })
      return Promise.resolve(undefined)
    }
  }
  // Some outcomes are said only in the status bar, for example a screen the lens could not show.
  window.setStatusBarMessage = (text: string) => {
    statusMessages.push(text)
    return new vscode.Disposable(() => undefined)
  }
  window.showQuickPick = async (
    items: readonly vscode.QuickPickItem[] | Thenable<readonly vscode.QuickPickItem[]>,
    options?: vscode.QuickPickOptions,
  ) => {
    const list = (await items).map(item => (typeof item === 'string' ? { label: item } : item))
    offered.push({
      title: options?.title,
      placeHolder: options?.placeHolder,
      labels: list.map(item => item.label),
    })
    const next = answers.shift()
    if (!next) {
      throw new Error(
        `a quick pick that the check did not expect: ${options?.title ?? options?.placeHolder ?? ''}`,
      )
    }
    const chosen = next(list)
    // A string item is answered with the string.
    return chosen && typeof (await items)[0] === 'string' ? chosen.label : chosen
  }
}

// Tasks and debug sessions, from the start.
const taskStarts: string[] = []
const taskEnds: { name: string; exitCode: number | undefined }[] = []
const debugStarts: vscode.DebugSession[] = []
const debugEnds: vscode.DebugSession[] = []
const debugEvents: { session: string; event: string }[] = []
const tabsOpened: string[] = []
const tabsClosed: string[] = []

function follow(): vscode.Disposable[] {
  return [
    vscode.tasks.onDidStartTask(event => taskStarts.push(event.execution.task.name)),
    vscode.tasks.onDidEndTaskProcess(event =>
      taskEnds.push({ name: event.execution.task.name, exitCode: event.exitCode }),
    ),
    vscode.debug.onDidStartDebugSession(session => debugStarts.push(session)),
    vscode.debug.onDidTerminateDebugSession(session => debugEnds.push(session)),
    vscode.debug.registerDebugAdapterTrackerFactory('*', {
      createDebugAdapterTracker: session => ({
        onDidSendMessage: (message: { type?: string; event?: string }) => {
          if (message.type === 'event' && typeof message.event === 'string') {
            debugEvents.push({ session: session.id, event: message.event })
          }
        },
      }),
    }),
    vscode.window.tabGroups.onDidChangeTabs(event => {
      tabsOpened.push(...event.opened.map(tab => tab.label))
      tabsOpened.push(...event.changed.map(tab => tab.label))
      tabsClosed.push(...event.closed.map(tab => tab.label))
    }),
  ]
}

// The dev page in the preview panel's frame, over the editor's debugging port.
let protocol: EditorProtocol | undefined
/** The frame of the preview that `wear dev` of `run` serves (its embed address). */
async function previewFrame(run: CliRun): Promise<Frame> {
  const embed = /embed: (http\S+)/.exec(run.text)?.[1]
  if (!embed) {
    throw new Error('wear dev printed no embed address')
  }
  const origin = new URL(embed).origin
  protocol ??= await connectEditor(fixture.debugPort)
  const frame = await protocol.frame(url => url.startsWith(`${origin}/?embed=`))
  await waitFor(
    () => frame.evaluate<boolean>("!!document.querySelector('.wd-bar button')"),
    "the inspector's bar in the frame",
  )
  return frame
}
/** Click the first element of the frame that matches, as a user would. */
const clickIn = async (frame: Frame, selector: string, text: string): Promise<void> => {
  const clicked = await frame.evaluate<boolean>(
    `(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.textContent.trim() === ${JSON.stringify(text)}); if (!el) return false; el.click(); return true })()`,
    true,
  )
  if (!clicked) {
    throw new Error(`no "${text}" in ${selector} of the frame`)
  }
}
const barText = (frame: Frame): Promise<string> =>
  frame.evaluate<string>(
    "(document.querySelector('.wd-root')?.innerText ?? '').replace(/\\s+/g, ' ')",
  )
/** Wait for the inspector's bar to show `line`; a timeout reports what it shows. */
const barSays = (frame: Frame, line: string): Promise<boolean> =>
  waitFor(async () => {
    const text = await barText(frame)
    if (!` ${text} `.includes(` ${line} `)) {
      throw new Error(`the bar shows: ${text.slice(0, 300)}`)
    }
    return true
  }, `the line "${line}"`)
/** Save from the inspector in the frame: the bar's Save, then the form's. */
async function saveInFrame(frame: Frame): Promise<void> {
  await clickIn(frame, '.wd-bar button', 'Save')
  await waitFor(
    () => frame.evaluate<boolean>("!!document.querySelector('.wd-save')"),
    'the save form in the frame',
  )
  await clickIn(frame, '.wd-save button[type=submit]', 'Save')
}
const downloadsBegun = (frame: Frame): string[] =>
  frame.events
    .filter(event => event.method === 'Page.downloadWillBegin')
    .map(event => String(event.params?.suggestedFilename))

// The save dialog of the extension, answered by the check.
const saveDialogs: vscode.SaveDialogOptions[] = []
let saveDialogAnswer: vscode.Uri | undefined
function answerSaveDialog(): void {
  const window = vscode.window as unknown as Record<string, unknown>
  window.showSaveDialog = async (options: vscode.SaveDialogOptions) => {
    saveDialogs.push(options)
    return saveDialogAnswer
  }
}

const taskEnd = (name: string, timeout = 60_000): Promise<{ exitCode: number | undefined }> =>
  waitFor(() => taskEnds.find(end => end.name === name), `the end of the task "${name}"`, timeout)

/** Runs a command that asks for a platform or a target, dismissed: it ends and starts nothing. */
async function dismissed(command: string): Promise<{ labels: string[] } | undefined> {
  const tasks = taskStarts.length
  const picks = offered.length
  answer(dismiss)
  await within(vscode.commands.executeCommand(command), command, 120_000)
  if (taskStarts.length !== tasks) {
    throw new Error(`${command} started a task: ${taskStarts.slice(tasks).join(', ')}`)
  }
  if (offered.length === picks) {
    // Nothing was asked: the queued answer is left over.
    answers.length = 0
    return undefined
  }
  return offered[offered.length - 1]
}

/** The result lines go to a file that the launcher prints after the editor has ended. */
const resultsFile = path.join(path.dirname(fixture.logDir), 'results.txt')
const report = (line: string): void => fs.appendFileSync(resultsFile, `${line}\n`)

async function step(name: string, body: () => Promise<void>): Promise<void> {
  const started = Date.now()
  try {
    await body()
  } catch (error) {
    report(`not ok - ${name}: ${error instanceof Error ? error.message : String(error)}`)
    throw error
  }
  report(`ok - ${name} (${Date.now() - started} ms)`)
}
const note = (text: string): void => report(`# ${text}`)

export async function run(): Promise<void> {
  const disposables = follow()
  try {
    await steps()
  } finally {
    protocol?.close()
    for (const disposable of disposables) {
      disposable.dispose()
    }
  }
}

async function steps(): Promise<void> {
  const recording = fixture.recording

  await step('the extension is active in the project and registers its commands', async () => {
    const extension = await waitFor(
      () => vscode.extensions.all.find(item => item.packageJSON?.name === 'wearjs-vscode'),
      'the extension',
    )
    if (fixture.installedExtension && extension.extensionPath !== fixture.installedExtension) {
      throw new Error(
        `the extension runs from ${extension.extensionPath}, not from the folder installed from the packaged file`,
      )
    }
    if (fixture.installedExtension) {
      note(
        `the extension runs from the folder installed from the packaged file, version ${extension.packageJSON.version}`,
      )
    }
    await waitFor(() => extension.isActive, 'the activation on wear.config.json')
    const contributed = (
      extension.packageJSON as { contributes: { commands: { command: string }[] } }
    ).contributes.commands.map(item => item.command)
    const registered = new Set(await vscode.commands.getCommands(true))
    const missing = contributed.filter(command => !registered.has(command))
    if (missing.length > 0) {
      throw new Error(`commands not registered: ${missing.join(', ')}`)
    }
  })

  await step('the prompts of the extension reach the check', async () => {
    answerPrompts()
    await vscode.commands.executeCommand('wear.stopPreview')
    if (!messages.some(message => message.text === 'wear.js: no preview is running.')) {
      throw new Error(`the extension's message was not seen: ${JSON.stringify(messages)}`)
    }
  })

  await step('a configuration finding of wear doctor shows on wear.config.json', async () => {
    const original = fs.readFileSync(configUri.fsPath, 'utf8')
    const config = JSON.parse(original) as { capabilities?: Record<string, boolean> }
    // Valid against the schema, refused across keys: health needs its usage descriptions.
    config.capabilities = { ...config.capabilities, health: true }
    await setText(configUri, `${JSON.stringify(config, null, 2)}\n`)
    const found = await waitFor(
      () => wearDiagnostics(configUri).find(item => codeOf(item) === 'config-invalid'),
      'a config-invalid diagnostic on wear.config.json',
      60_000,
    )
    if (found.severity !== vscode.DiagnosticSeverity.Error) {
      throw new Error(`config-invalid has severity ${found.severity}`)
    }
    await setText(configUri, original)
    await waitFor(
      () => !wearDiagnostics(configUri).some(item => codeOf(item) === 'config-invalid'),
      'the diagnostic to go after the fix',
      60_000,
    )
  })

  await step('a syntax error in the app shows at its file and line after a save', async () => {
    const original = fs.readFileSync(appUri.fsPath, 'utf8')
    const brokenLine = original.split('\n').length
    await setText(appUri, `${original}const broken = (\n`)
    const found = await waitFor(
      () => wearDiagnostics(appUri).find(item => item.severity === vscode.DiagnosticSeverity.Error),
      'an error diagnostic on app/app.js from wear sync --check',
      60_000,
    )
    if (Math.abs(found.range.start.line + 1 - brokenLine) > 1) {
      throw new Error(
        `the error is on line ${found.range.start.line + 1}, the edit on ${brokenLine}`,
      )
    }
    await setText(appUri, original)
    await waitFor(() => wearDiagnostics(appUri).length === 0, 'the diagnostic to go', 60_000)
    await vscode.commands.executeCommand('workbench.action.closeAllEditors')
  })

  await step(
    'List Recordings runs wear replay --list in a task, which lists the recording',
    async () => {
      await vscode.commands.executeCommand('wear.listRecordings')
      const end = await taskEnd('wear: replay --list')
      if (end.exitCode !== 0) {
        throw new Error(`the task ended with ${end.exitCode}`)
      }
      const [listed] = runsOf('replay', '--list')
      if (!listed?.text.includes(recording)) {
        throw new Error(`wear replay --list did not list ${recording}:\n${listed?.text ?? ''}`)
      }
    },
  )

  await step(
    'Replay Recording offers the recording and replays it with no difference',
    async () => {
      answer(pickLabel(recording))
      await vscode.commands.executeCommand('wear.replayRecording')
      const pick = offered[offered.length - 1]
      if (pick?.title !== 'Recording to replay' || pick.labels[0] !== recording) {
        throw new Error(`the quick pick offered ${JSON.stringify(pick)}`)
      }
      const end = await taskEnd(`wear: replay ${recording}`)
      const replay = runsOf('replay', recording).find(item => item.args.length === 2)
      if (end.exitCode !== 0 || !/no difference in \d+ entries/.test(replay?.text ?? '')) {
        throw new Error(`the replay ended with ${end.exitCode}:\n${replay?.text ?? ''}`)
      }
    },
  )

  await step('Write as Scenario writes the recording as a scenario file', async () => {
    answer(pickLabel(recording))
    await vscode.commands.executeCommand('wear.writeScenario')
    const end = await taskEnd(`wear: replay ${recording} --to-scenario`)
    const file = path.join(fixture.projectDir, '.wear', 'recordings', `${recording}.scenario.js`)
    if (end.exitCode !== 0 || !fs.existsSync(file)) {
      throw new Error(
        `the task ended with ${end.exitCode}; ${path.basename(file)} ${fs.existsSync(file) ? 'exists' : 'is missing'}`,
      )
    }
  })

  await step(
    "Replay with Debugger attaches the editor's debugger, which stops in the replay; ending the session ends the replay",
    async () => {
      answer(pickLabel(recording), pickLabel('error'))
      await vscode.commands.executeCommand('wear.replayWithDebugger')
      const session = await waitFor(
        () => debugStarts.find(item => item.name === `wear.js replay ${recording}`),
        'the debug session of the replay',
        60_000,
      )
      note(`debug session type: ${session.type}`)
      // The extension stops the replay when this session ends: it must know it.
      if (!isReplayDebugSession(session)) {
        throw new Error(`the extension does not take a ${session.type} session for the replay's`)
      }
      const replay = await waitFor(
        () => runsOf('replay', recording).find(item => item.args.includes('--inspect=0')),
        'the replay process',
      )
      if (!/Waiting for a debugger on ws:\/\/127\.0\.0\.1:\d+\//.test(replay.text)) {
        throw new Error(`the replay did not print its address:\n${replay.text}`)
      }
      if (!replay.args.includes('--break') || !replay.args.includes('error')) {
        throw new Error(`the replay ran with ${JSON.stringify(replay.args)}`)
      }
      await waitFor(
        () => debugEvents.some(item => item.event === 'stopped'),
        'the debugger to stop in the replay',
        60_000,
      )
      if (!alive(replay.child)) {
        throw new Error('the replay ended before the debug session')
      }
      await within(vscode.debug.stopDebugging(session), 'stopDebugging')
      await waitFor(() => debugEnds.includes(session), 'the end of the debug session')
      await waitFor(() => !alive(replay.child) && !alive(replay.pid), 'the replay process to end')
      const ended = runsOf('replay', recording).find(item => item.pid === replay.pid)
      note(
        `the replay ended with ${/\[exit ([^\]]*)\]\n$/.exec(ended?.text ?? '')?.[1] ?? 'no status'}`,
      )
    },
  )

  await step('Open Session File shows a session file in the inspector, in a panel', async () => {
    await vscode.commands.executeCommand(
      'wear.openSessionFile',
      vscode.Uri.file(fixture.sessionFile),
    )
    // The panel takes the name inside the file once the inspector has read it.
    const tab = await waitFor(
      () => webviewTab('wear.js Session: Editor check'),
      'the panel titled with the name inside the file',
    )
    const errors = messages.filter(message => message.kind === 'showErrorMessage')
    if (errors.length > 0) {
      throw new Error(`errors were shown: ${JSON.stringify(errors)}`)
    }
    await vscode.window.tabGroups.close(tab)
  })

  await step('a session file of another version is refused and its panel closed', async () => {
    const title = `wear.js Session: ${path.basename(fixture.oldSessionFile)}`
    await vscode.commands.executeCommand(
      'wear.openSessionFile',
      vscode.Uri.file(fixture.oldSessionFile),
    )
    await waitFor(
      () =>
        messages.find(
          message =>
            message.kind === 'showErrorMessage' &&
            message.text.startsWith('wear.js: This session file has version 2;'),
        ),
      'the reason of the refusal',
    )
    await waitFor(
      () => tabsClosed.includes(title) && webviewTab(title) === undefined,
      'the panel to close',
    )
  })

  await step('Open Preview starts wear dev --embed and shows it in a panel', async () => {
    const seen = messages.length
    await vscode.commands.executeCommand('wear.openPreview')
    await waitFor(() => webviewTab('wear.js Preview'), 'the preview panel')
    const dev = await waitFor(
      () => runsOf('dev', '--port', '0', '--embed').find(item => /embed: http/.test(item.text)),
      'wear dev to print its embed address',
      60_000,
    )
    // A server that fails soon after its start is reported by the extension.
    await sleep(2000)
    if (!alive(dev.child) || messages.length !== seen) {
      throw new Error(
        `wear dev ended or the extension reported a problem: ${JSON.stringify(messages.slice(seen))}\n${dev.text}`,
      )
    }
  })

  await step(
    "Save in the framed inspector writes the session file through the editor's save dialog, with no download",
    async () => {
      answerSaveDialog()
      const [dev] = runsOf('dev', '--port', '0', '--embed')
      const frame = await previewFrame(dev)
      const target = path.join(fixture.saveDir, 'check.wear-session.json')
      saveDialogAnswer = vscode.Uri.file(target)
      await saveInFrame(frame)
      await waitFor(() => fs.existsSync(target), 'the session file to be written')
      const written = JSON.parse(fs.readFileSync(target, 'utf8')) as {
        format?: string
        events?: unknown[]
      }
      if (written.format !== 'wearjs-session' || !Array.isArray(written.events)) {
        throw new Error(`the file is not a session file: ${JSON.stringify(written).slice(0, 120)}`)
      }
      const dialog = saveDialogs[0]
      if (
        !dialog?.defaultUri ||
        path.dirname(dialog.defaultUri.fsPath) !== fixture.projectDir ||
        !/\.wear-session\.json$/.test(dialog.defaultUri.fsPath)
      ) {
        throw new Error(`the dialog suggested ${dialog?.defaultUri?.fsPath}`)
      }
      const line = `Saved as ${vscode.workspace.asRelativePath(saveDialogAnswer, false)}.`
      await barSays(frame, line)
      const begun = downloadsBegun(frame)
      if (begun.length > 0) {
        throw new Error(`a download began in the frame: ${begun.join(', ')}`)
      }
    },
  )

  await step('a cancelled save dialog says Not saved. and writes nothing', async () => {
    const [dev] = runsOf('dev', '--port', '0', '--embed')
    const frame = await previewFrame(dev)
    const before = fs.readdirSync(fixture.saveDir)
    const dialogs = saveDialogs.length
    saveDialogAnswer = undefined
    await saveInFrame(frame)
    await waitFor(() => saveDialogs.length > dialogs, 'the save dialog')
    await barSays(frame, 'Not saved.')
    const after = fs.readdirSync(fixture.saveDir)
    if (after.length !== before.length) {
      throw new Error(`files were written: ${after.filter(name => !before.includes(name))}`)
    }
  })

  await step(
    'a save request whose name carries a directory part reaches the dialog with its base name only',
    async () => {
      const [dev] = runsOf('dev', '--port', '0', '--embed')
      const frame = await previewFrame(dev)
      const dialogs = saveDialogs.length
      saveDialogAnswer = undefined
      // Posted by the page to its parent, at the parent's origin, as the inspector's Save does.
      await frame.evaluate(
        `window.parent.postMessage({ type: 'wear-save-file', id: 'check-dir', name: '../../outside/evil.wear-session.json', text: '{}' }, location.ancestorOrigins[0])`,
      )
      await waitFor(() => saveDialogs.length > dialogs, 'the save dialog')
      const suggested = saveDialogs[dialogs].defaultUri?.fsPath
      if (suggested !== path.join(fixture.projectDir, 'evil.wear-session.json')) {
        throw new Error(`the dialog suggested ${suggested}`)
      }
    },
  )

  await step(
    "the Simulate panel's answer form in the framed inspector answers the next plugin call of the app",
    async () => {
      const [dev] = runsOf('dev', '--port', '0', '--embed')
      const frame = await previewFrame(dev)
      const greet = (): Promise<string> => frame.evaluate<string>('globalThis.__wearCheckGreet()')
      if ((await greet()) !== 'ok') {
        throw new Error(`the call before an answer settled with ${await greet()}`)
      }
      // The tab's label may carry a count after the name.
      const tab = await frame.evaluate<boolean>(
        `(() => { const el = [...document.querySelectorAll('[role=tab]')].find(e => e.textContent.trim().startsWith('Simulate')); if (!el) return false; el.click(); return true })()`,
        true,
      )
      if (!tab) {
        throw new Error('no Simulate tab in the framed inspector')
      }
      const form = '.wd-panel .answer-form'
      await waitFor(
        () =>
          frame.evaluate<boolean>(
            `[...(document.querySelector('${form} select[aria-label="Plugin to answer"]')?.options ?? [])].some(o => o.value === 'Greeter')`,
          ),
        'the answer form to offer the Greeter plugin of the app',
      )
      const set = (selector: string, value: string, event: string): Promise<boolean> =>
        frame.evaluate<boolean>(
          `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('${event}', { bubbles: true })); return true })()`,
        )
      if (!(await set(`${form} select[aria-label="Plugin to answer"]`, 'Greeter', 'change'))) {
        throw new Error('no plugin field')
      }
      // The method the app called last is the first choice.
      await waitFor(
        () =>
          frame.evaluate<boolean>(
            `document.querySelector('${form} select[aria-label="Method to answer"]')?.value === 'greet'`,
          ),
        'the form to choose the method the app called',
      )
      const answer = 'NOT_IMPLEMENTED (not built for this watch)'
      await waitFor(
        () =>
          frame.evaluate<boolean>(
            `(() => { const s = document.querySelector('${form} select[aria-label="Answer of the call"]'); const i = s ? [...s.options].findIndex(o => o.textContent.trim() === ${JSON.stringify(answer)}) : -1; if (i < 0) return false; s.selectedIndex = i; s.dispatchEvent(new Event('change', { bubbles: true })); return true })()`,
          ),
        `the answer list to offer "${answer}"`,
      )
      await set(`${form} input[aria-label="Value for platform"]`, 'wearos', 'input')
      await clickIn(frame, `${form} button`, 'Set answer')
      const held = 'The next call of Greeter.greet gets NOT_IMPLEMENTED.'
      await waitFor(
        () =>
          frame.evaluate<boolean>(
            `[...document.querySelectorAll('.wd-panel .answer-list li .answer-text')].some(e => e.textContent.trim() === ${JSON.stringify(held)})`,
          ),
        `the panel to list "${held}"`,
      )
      const answered = await greet()
      if (answered !== 'NOT_IMPLEMENTED') {
        throw new Error(`the answered call settled with ${answered}`)
      }
      const next = await greet()
      if (next !== 'ok') {
        throw new Error(`the call after the answer was used settled with ${next}`)
      }
    },
  )

  await step('the Preview lens shows above each screen and opens one in the preview', async () => {
    const document = await vscode.workspace.openTextDocument(appUri)
    await vscode.window.showTextDocument(document)
    const lenses = await waitFor(
      async () =>
        (
          (await vscode.commands.executeCommand<vscode.CodeLens[]>(
            'vscode.executeCodeLensProvider',
            appUri,
          )) ?? []
        ).filter(lens => lens.command?.command === 'wear.previewScreen'),
      'the Preview lenses',
    )
    const titles = lenses.map(lens => lens.command?.title)
    if (lenses.length !== 2 || !titles.includes('Preview')) {
      throw new Error(`the lenses are ${JSON.stringify(titles)}`)
    }
    const home = lenses.find(lens => lens.command?.title === 'Preview')
    const seen = messages.length
    const seenStatus = statusMessages.length
    await within(
      vscode.commands.executeCommand('wear.previewScreen', ...(home?.command?.arguments ?? [])),
      'wear.previewScreen',
      90_000,
    )
    // The command says a screen it could not show (no tools line, a refused
    // navigate) only in the status bar.
    const said = [
      ...messages.slice(seen).map(message => message.text),
      ...statusMessages
        .slice(seenStatus)
        .filter(text => text.startsWith('wear.js: could not show')),
    ]
    if (said.length > 0) {
      throw new Error(`the lens said ${JSON.stringify(said)}`)
    }
  })

  await step('Stop Preview stops wear dev and closes the panel', async () => {
    const [dev] = runsOf('dev', '--port', '0', '--embed')
    await vscode.commands.executeCommand('wear.stopPreview')
    await waitFor(() => webviewTab('wear.js Preview') === undefined, 'the panel to close')
    await waitFor(() => !alive(dev.child) && !alive(dev.pid), 'wear dev to end')
  })

  await step(
    'Start Recording and Stop Recording without a preview on a target say what they need',
    async () => {
      for (const command of ['wear.startRecording', 'wear.stopRecording']) {
        const seen = messages.length
        await within(vscode.commands.executeCommand(command), command)
        const said = messages.slice(seen).map(message => message.text)
        if (
          !said.some(text =>
            text.startsWith('wear.js: no preview is running. Open Preview on Target'),
          )
        ) {
          throw new Error(`${command} showed ${JSON.stringify(said)}`)
        }
      }
    },
  )

  await step(
    'Run, Build and Add Platform ask for the platform and start nothing when dismissed',
    async () => {
      for (const command of [
        'wear.runSimulator',
        'wear.runWatch',
        'wear.build',
        'wear.buildRelease',
        'wear.addPlatform',
      ]) {
        const pick = await dismissed(command)
        if (JSON.stringify(pick?.labels) !== JSON.stringify(['watchos', 'wearos'])) {
          throw new Error(`${command} offered ${JSON.stringify(pick?.labels)}`)
        }
      }
    },
  )

  await step(
    'Refresh Devices ends, and Select Target, Run and Open Preview on Target offer one target per device that wear devices lists',
    async () => {
      // The items of the Wear Devices view are not readable through the API:
      // the view is shown and refreshed, and the pickers are compared, by
      // platform, with what the CLI lists.
      const listed = JSON.parse(
        execFileSync(fixture.node, [fixture.cliBin, 'devices', '--json'], {
          cwd: fixture.projectDir,
          encoding: 'utf8',
          timeout: 120_000,
        }),
      ) as { platform: string; kind: string }[]
      const devices = listed.filter(
        item => item.platform === 'watchos' || item.platform === 'wearos',
      )
      note(
        `wear devices lists ${devices.length} (${devices.filter(item => item.kind === 'physical').length} physical)`,
      )
      await vscode.commands.executeCommand('wear.devices.focus')
      await within(
        vscode.commands.executeCommand('wear.refreshDevices'),
        'wear.refreshDevices',
        120_000,
      )
      for (const command of ['wear.selectTarget', 'wear.run', 'wear.openPreviewOnTarget']) {
        const seen = messages.length
        const pick = await dismissed(command)
        if (devices.length === 0) {
          const said = messages.slice(seen).map(message => message.text)
          if (pick || !said.includes('wear.js: no watches, simulators or emulators found.')) {
            throw new Error(`${command} with no devices showed ${JSON.stringify(said)}`)
          }
          continue
        }
        const platforms = devices.map(item => item.platform).sort()
        const offeredPlatforms = (pick?.labels ?? []).map(label => label.split(' · ')[0]).sort()
        if (JSON.stringify(offeredPlatforms) !== JSON.stringify(platforms)) {
          throw new Error(
            `${command} offered ${offeredPlatforms.length} targets for ${devices.length} devices`,
          )
        }
      }
      if (webviewTab('wear.js Preview') !== undefined) {
        throw new Error('a preview opened')
      }
    },
  )

  // Last: choosing a target in Open Preview on Target keeps it selected.
  await recordOnEmulator()

  await vscode.commands.executeCommand('workbench.action.closeAllEditors')
}

const RECORD_ON_EMULATOR =
  'Start Recording and Stop Recording record a device session of the Wear OS emulator, which List Recordings lists'

/**
 * Open Preview on Target with a running Wear OS emulator: the development
 * build runs there as a device session of the preview. Start Recording, one
 * tap in the framed page's mirror of the device, Stop Recording, and the
 * recording among the project's recordings. Without a ready emulator the
 * step is skipped and says so.
 */
async function recordOnEmulator(): Promise<void> {
  const listed = JSON.parse(
    execFileSync(fixture.node, [fixture.cliBin, 'devices', '--json'], {
      cwd: fixture.projectDir,
      encoding: 'utf8',
      timeout: 120_000,
    }),
  ) as { platform: string; kind: string; state: string; name: string }[]
  const emulator = listed.find(
    item => item.platform === 'wearos' && item.kind === 'simulator' && item.state === 'ready',
  )
  if (!emulator) {
    report(`ok - ${RECORD_ON_EMULATOR} # SKIP no Wear OS emulator is running`)
    return
  }
  await step(RECORD_ON_EMULATOR, async () => {
    execFileSync(fixture.node, [fixture.cliBin, 'add', 'wearos'], {
      cwd: fixture.projectDir,
      stdio: 'ignore',
      timeout: 300_000,
    })
    if (fixture.gradleWrapper) {
      // The given wrapper scripts: the build then runs no system Gradle to make them.
      const shell = path.join(fixture.projectDir, 'platforms', 'wearos')
      fs.copyFileSync(path.join(fixture.gradleWrapper, 'gradlew'), path.join(shell, 'gradlew'))
      fs.chmodSync(path.join(shell, 'gradlew'), 0o755)
      fs.mkdirSync(path.join(shell, 'gradle', 'wrapper'), { recursive: true })
      fs.copyFileSync(
        path.join(fixture.gradleWrapper, 'gradle', 'wrapper', 'gradle-wrapper.jar'),
        path.join(shell, 'gradle', 'wrapper', 'gradle-wrapper.jar'),
      )
    }
    const runs = runsOf('dev').length
    answer(pickLabel(`wearos · ${emulator.name}`))
    await vscode.commands.executeCommand('wear.openPreviewOnTarget')
    const dev = await waitFor(
      () => runsOf('dev').slice(runs)[0],
      'wear dev --target wearos to start',
    )
    if (!dev.args.includes('--target') || !dev.args.includes('wearos')) {
      throw new Error(`Open Preview on Target ran wear ${dev.args.join(' ')}`)
    }
    const current = (): CliRun => runsOf('dev').find(item => item.pid === dev.pid) ?? dev
    const output = (): string => current().text
    try {
      const building = Date.now()
      await waitFor(
        () => /wearos app started on the emulator/.test(output()) || (ended(dev) && 'ended'),
        'the development build to start on the emulator',
        900_000,
      )
      if (ended(dev)) {
        throw new Error(`wear dev ended:\n${output().slice(-1500)}`)
      }
      note(
        `the build and launch on the emulator took ${Math.round((Date.now() - building) / 1000)} s`,
      )
      const frame = await previewFrame(current())
      // The page lists the emulator's session as a target; choosing it draws its mirror.
      const mirror = '.wear-stage .wear-watch:not([hidden])'
      const mirrorTitle = (): Promise<string> =>
        frame.evaluate<string>(`document.querySelector('${mirror} .wear-title')?.textContent ?? ''`)
      const chooseDevice = (): Promise<boolean> =>
        frame.evaluate<boolean>(
          `(() => { const s = document.querySelector('select[aria-label=Target]'); const o = s ? [...s.options].find(o => o.value !== '' && o.value !== 'web') : undefined; if (!o) return false; if (s.value !== o.value) { s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })) } return true })()`,
        )
      await waitFor(chooseDevice, 'the emulator among the targets of the page', 120_000)

      const recorded = (): string | undefined =>
        /recording [^\n]* to \.wear\/recordings\/(\d{4}-\S+)/.exec(output())?.[1]
      const said = statusMessages.length
      await vscode.commands.executeCommand('wear.startRecording')
      if (!statusMessages.slice(said).includes('wear.js: recording started')) {
        throw new Error(
          `Start Recording said ${JSON.stringify([...statusMessages.slice(said), ...messages.map(m => m.text)])}`,
        )
      }
      const name = await waitFor(recorded, 'the recording to start', 180_000)
      // The app restarts in its recording form; the page draws it again.
      await waitFor(
        async () => (await chooseDevice()) && (await mirrorTitle()) === 'Workouts',
        'the mirror to draw the first screen of the recorded app',
        120_000,
      )
      const tapped = await frame.evaluate<boolean>(
        `(() => { const b = [...document.querySelectorAll('${mirror} button[data-wear-path]')].find(e => e.textContent.trim().startsWith('Outdoor Run')); if (!b) return false; b.click(); return true })()`,
        true,
      )
      if (!tapped) {
        throw new Error('no "Outdoor Run" row in the mirror')
      }
      await waitFor(
        async () => (await mirrorTitle()) === 'Workout',
        'the emulator to show the detail screen',
        60_000,
      )

      const stopped = statusMessages.length
      await vscode.commands.executeCommand('wear.stopRecording')
      if (!statusMessages.slice(stopped).includes('wear.js: recording stopped')) {
        throw new Error(`Stop Recording said ${JSON.stringify(statusMessages.slice(stopped))}`)
      }
      const folder = path.join(fixture.projectDir, '.wear', 'recordings', name)
      const entries = (): number => {
        try {
          return fs
            .readFileSync(path.join(folder, 'records.jsonl'), 'utf8')
            .split('\n')
            .filter(line => line.startsWith('{"n":')).length
        } catch {
          return 0
        }
      }
      await waitFor(
        () => entries() > 0,
        'the recording to hold the records of the session',
        120_000,
      )
      const header = JSON.parse(fs.readFileSync(path.join(folder, 'header.json'), 'utf8')) as {
        platform?: string
      }
      if (header.platform !== 'wearos') {
        throw new Error(`the recording is of ${header.platform}`)
      }
      note(`the recording holds ${entries()} entries`)

      const lists = runsOf('replay', '--list').length
      await vscode.commands.executeCommand('wear.listRecordings')
      const listing = await waitFor(
        () =>
          runsOf('replay', '--list')
            .slice(lists)
            .find(item => item.ended),
        'wear replay --list to end',
        60_000,
      )
      if (!listing.text.includes(name)) {
        throw new Error('wear replay --list did not list the recording made on the emulator')
      }

      await vscode.commands.executeCommand('wear.stopPreview')
      await waitFor(() => !alive(dev.child) && !alive(dev.pid), 'wear dev to end', 60_000)
    } catch (error) {
      // What wear dev printed says where the session stopped.
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`${message}\n# wear dev printed:\n${output().slice(-2500)}`)
    }
  })
}

/** Whether a run of the CLI has ended. */
const ended = (run: CliRun): boolean =>
  runsOf(...run.args).find(item => item.pid === run.pid)?.ended ?? false
