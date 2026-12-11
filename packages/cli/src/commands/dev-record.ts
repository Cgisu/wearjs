/**
 * `wear dev --record`: the recording form of a device build, and the folder
 * a device session's recording is written to.
 *
 * The recording form is the id line, the recorder (`testing/trace.js` and
 * `testing/recorder.js`) and the lowered text of a development build. Its
 * content id covers the recorder too, so it never equals the id of the plain
 * build of the same sources. The recorder posts `record` events; the session
 * registry keeps them out of the session's events and hands them here, where
 * they are joined from their parts, checked for gaps and written to
 * `<project>/.wear/recordings/<name>/`:
 *
 *   header.json     the header the script posted, with what the server knows
 *                   of the session (device, versions, shell, capabilities, CLI)
 *   records.jsonl   one record per line; a gap is a line {"gap":[from,to]}
 *                   that names the entries that did not arrive
 *   events.jsonl    the session's other events, only with app data included
 *   bootstrap.js    the bootstrap this CLI generates for the platform
 *   app.js          the id line, an empty line for each line of the recorder,
 *                   and the lowered text the watch ran
 *   app.js.map      one map of app.js to the sources, with their content
 *   app.stage1.js   the bundler's output before the lowering, its map inline;
 *                   not written for a script that is not lowered (QuickJS on
 *                   Wear OS), where app.js is that script
 *
 * The folder `.wear/recordings/` holds a `.gitignore` that ignores it.
 */

import { createHash } from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import { REDACTED } from '@wearjs/core'
import { isRecordEvent } from '@wearjs/core/devtools'
import type { BundleForm } from '../engine-facts'
import { makeBootstrapJs } from '../platforms/shell-bootstrap'
import { realProjectDir } from '../project-root'
import { composeBuildMaps, inlineSourceMapComment } from '../source-map'
import type { SessionSummary } from './dev-sessions'
import { BUNDLE_ID_LINES, bundleIdLine, type DeviceBundleBuild } from './sync'

const TESTING = path.resolve(__dirname, '..', '..', 'testing')

/**
 * The text the recording form carries in front of the lowered text: trace.js,
 * then recorder.js. With `redact`, a line between them hands the recorder
 * the names of the plugins and hosts whose data it withholds
 * (`wear dev --record --redact`); without names the text is the same as ever.
 * For the `stage1` form a line tells the recorder the script is not lowered,
 * so the header names QuickJS whatever the platform.
 */
export const recorderScript = (
  redact: readonly string[] = [],
  form: BundleForm = 'es5',
): string => {
  const read = (name: string): string => fs.readFileSync(path.join(TESTING, name), 'utf8')
  return [
    read('trace.js'),
    ...(redact.length === 0 ? [] : [`globalThis.__wearRecordRedact = ${JSON.stringify(redact)}`]),
    ...(form === 'stage1' ? ['globalThis.__wearRecordForm = "stage1"'] : []),
    read('recorder.js'),
    // The script that follows begins with esbuild's `(() => {`, which would
    // read as a call of what the recorder ends with.
    ...(form === 'stage1' ? [';'] : []),
  ]
    .map(text => (text.endsWith('\n') ? text : `${text}\n`))
    .join('')
}

/** A name `--redact` accepts: a plugin (`Health`) or a host (`api.example.com`). */
const REDACT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

/**
 * The names of a `--redact` list, checked: each is a plugin's or a host's
 * name, none is `Ui` (the plugin that carries the screens and the actions,
 * whose answers the app cannot take as stand-ins), and each is named once.
 */
export function parseRedactNames(names: readonly string[]): string[] {
  const out: string[] = []
  for (const name of names) {
    if (!REDACT_NAME.test(name)) {
      throw new Error(`--redact takes the name of a plugin or a host, not "${name}".`)
    }
    if (name === 'Ui') {
      throw new Error(
        '--redact cannot withhold Ui: its answers and events carry the screens and the actions the replay needs.',
      )
    }
    if (!out.includes(name)) out.push(name)
  }
  return out
}

/** The folder of a project's recordings, relative to the project. */
export const RECORDINGS_DIR = path.join('.wear', 'recordings')

/**
 * The modes of what a recording writes: the folders only for their owner,
 * the files readable and writable by their owner only. A recording holds
 * what the watch sent into the script, which can be personal data.
 */
export const RECORDING_DIR_MODE = 0o700
export const RECORDING_FILE_MODE = 0o600

/** A recording ends once its files hold this many bytes. */
export const MAX_RECORDING_BYTES = 64 * 1024 * 1024

/** The recording forms whose files the server keeps, as it keeps the maps of builds. */
const KEPT_FORMS = 8

const countLines = (text: string): number => text.split('\n').length - 1

/** The recording form of a development build, and the files a recording of it stores. */
export interface RecordingForm {
  /** The script the reload delivers. */
  code: string
  /** The content id its first line declares. */
  contentId: string
  /** The lines in front of the lowered text: the id line and the recorder. */
  leadingLines: number
  /** The files of a recording of this script, by name. */
  files: { 'app.js': string; 'app.js.map': string; 'app.stage1.js'?: string }
}

/** The text of a file the map names, read as it is now; null when it cannot be read. */
const readSource = (projectDir: string, source: string): string | null => {
  try {
    return fs.readFileSync(path.resolve(realProjectDir(projectDir), source), 'utf8')
  } catch {
    return null
  }
}

/** esbuild's map of a build with each source's content, read from the project. */
const withContent = (bundleMap: string, projectDir: string): Record<string, unknown> => {
  const map = JSON.parse(bundleMap) as { sources?: string[] } & Record<string, unknown>
  const sources = Array.isArray(map.sources) ? map.sources : []
  return { ...map, sourcesContent: sources.map(source => readSource(projectDir, source)) }
}

/**
 * The recording form of `build`, a development build of the project in
 * `projectDir`: the id line, the recorder and the lowered text, and the
 * files of its recordings. The map of `app.js` composes the build's two maps
 * and carries the sources' content as the files read now. The names in
 * `redact` are plugins and hosts whose data the recorder withholds.
 */
export function recordingForm(
  build: DeviceBundleBuild,
  projectDir: string,
  options: { redact?: readonly string[] } = {},
): RecordingForm {
  if (build.contentId === undefined || build.maps === undefined || build.stage1 === undefined) {
    throw new Error('a recording needs a development build')
  }
  const recorder = recorderScript(options.redact, build.form)
  const lowered = build.code.split('\n').slice(BUNDLE_ID_LINES).join('\n')
  const contentId = createHash('sha256')
    .update('record\0')
    .update(recorder)
    .update('\0')
    .update(build.contentId)
    .digest('hex')
    .slice(0, 16)
  const idLine = bundleIdLine(contentId)
  const leadingLines = BUNDLE_ID_LINES + countLines(recorder)
  const bundleMap = withContent(build.maps.bundle, projectDir)
  const composed = composeBuildMaps(
    { bundle: bundleMap, lowering: build.maps.lowering },
    { lineOffset: leadingLines },
  )
  return {
    code: idLine + recorder + lowered,
    contentId,
    leadingLines,
    files: {
      'app.js': idLine + '\n'.repeat(countLines(recorder)) + lowered,
      'app.js.map': `${JSON.stringify(composed ?? {})}\n`,
      // The stage 1 form has no lowering: app.js is the script before it.
      ...(build.form === 'stage1'
        ? {}
        : { 'app.stage1.js': `${build.stage1}\n${inlineSourceMapComment(bundleMap)}\n` }),
    },
  }
}

/** The statement `wear dev --record` prints when it starts. */
export const recordingStatement = (appData: boolean, redact: readonly string[] = []): string => {
  const withheld =
    redact.length === 0
      ? ''
      : ` Plugin answers and events and response bodies of ${redact.join(', ')} are withheld too (--redact).`
  return appData
    ? `recording each script start of a device session to ${RECORDINGS_DIR}/: plugin answers and events, request results, tool commands and the session's events, with the app's state and screens, are written there, and a reload offers the app's saved snapshot. Answers of calls marked redact are withheld from the records.${withheld}`
    : `recording each script start of a device session to ${RECORDINGS_DIR}/: plugin answers and events, request results and tool commands are written there. Answers of calls marked redact are withheld; the app's state and screens are left out (--include-app-data includes them).${withheld}`
}

export interface RecordingsOptions {
  projectDir: string
  /** Also write the session's events (`events.jsonl`), which hold the app's state and screens. */
  appData: boolean
  /**
   * Plugins and hosts whose data is withheld (`--redact`): the recorder holds
   * back their answers, events and response bodies, and the bridge events
   * of the plugins are written to `events.jsonl` without their data.
   */
  redact?: readonly string[]
  /** The CLI's version, for the header. */
  cliVersion: string
  out: (line: string) => void
  /** The clock of the folder names; tests set it. */
  now?: () => Date
  /** Default MAX_RECORDING_BYTES. */
  maxBytes?: number
}

/** What the dev server knows of a session when its recording starts. */
export interface RecordedSession extends SessionSummary {
  /** The shell fingerprint of the session's latest hello. */
  shell?: string
}

export interface Recordings {
  /** Keep the files of a recording form the server delivers; the newest few are kept. */
  keep(form: RecordingForm): void
  /** A `record` event of a session. Anything else of type `record` is dropped. */
  record(session: RecordedSession, event: unknown): void
  /** Any other event a session reported. */
  event(session: SessionSummary, event: Record<string, unknown>): void
  /** End the recording of a session (the session ended, the server closes). */
  end(sessionId: string, reason: string): void
  /** End every recording. */
  close(): void
  /** The folder of each running recording, by session id. */
  active(): ReadonlyMap<string, string>
  /** Called when a recording starts or ends. Returns the unsubscribe function. */
  onChange(listener: () => void): () => void
}

interface Active {
  name: string
  dir: string
  header: Record<string, unknown>
  /** The seq the next record should have. */
  next: number
  bytes: number
  entries: number
  gaps: number
}

/** A part of a folder name from a device name: lower case, letters and digits, hyphens between. */
const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)

const two = (value: number): string => String(value).padStart(2, '0')

/** Writes the recordings of the dev server's device sessions. */
export function createRecordings(options: RecordingsOptions): Recordings {
  const root = path.join(options.projectDir, RECORDINGS_DIR)
  const maxBytes = options.maxBytes ?? MAX_RECORDING_BYTES
  const now = options.now ?? (() => new Date())
  const redact = new Set(options.redact ?? [])
  // A bridge event of a redacted plugin without its arguments and its data: the
  // hook withholds those of a call made with `redact`, and not of a plugin
  // that `--redact` names.
  const withheld = (event: Record<string, unknown>): Record<string, unknown> =>
    event.type === 'bridge' && typeof event.plugin === 'string' && redact.has(event.plugin)
      ? {
          ...event,
          ...('args' in event ? { args: REDACTED } : {}),
          ...('data' in event ? { data: REDACTED } : {}),
          redacted: true,
        }
      : event
  const forms = new Map<string, RecordingForm>()
  const active = new Map<string, Active>()
  // Sessions whose script posts records that are not written: their header
  // named no form of this server, or their recording ended at its size.
  const skipped = new Set<string>()
  // The record of each session whose parts are still arriving.
  const partial = new Map<string, { seq: number; of: number; texts: string[] }>()

  const folderName = (session: SessionSummary): string => {
    const at = now()
    const stamp = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}`
    const base = `${stamp}-${slug(session.name ?? '') || session.platform}`
    let name = base
    for (let n = 2; fs.existsSync(path.join(root, name)); n++) {
      name = `${base}-${n}`
    }
    return name
  }

  // The mode applies when a file is created; the folder of a recording is new.
  const writePrivate = (file: string, content: string): void => {
    fs.writeFileSync(file, content, { mode: RECORDING_FILE_MODE })
  }

  const writeHeader = (recording: Active): void => {
    writePrivate(
      path.join(recording.dir, 'header.json'),
      `${JSON.stringify(recording.header, null, 2)}\n`,
    )
  }

  const append = (recording: Active, file: string, line: string): void => {
    fs.appendFileSync(path.join(recording.dir, file), `${line}\n`, { mode: RECORDING_FILE_MODE })
    recording.bytes += Buffer.byteLength(line) + 1
  }

  const listeners = new Set<() => void>()
  const changed = (): void => {
    for (const listener of Array.from(listeners)) {
      listener()
    }
  }

  const finish = (sessionId: string, reason: string): void => {
    const recording = active.get(sessionId)
    if (!recording) {
      return
    }
    active.delete(sessionId)
    const gaps =
      recording.gaps === 0 ? '' : `, ${recording.gaps} gap${recording.gaps === 1 ? '' : 's'}`
    options.out(
      `recording ${RECORDINGS_DIR}/${recording.name} ended (${reason}): ${recording.entries} entr${recording.entries === 1 ? 'y' : 'ies'}${gaps}`,
    )
    changed()
  }

  const start = (session: RecordedSession, text: string): void => {
    finish(session.id, 'the script started again')
    skipped.delete(session.id)
    let posted: Record<string, unknown>
    try {
      posted = JSON.parse(text) as Record<string, unknown>
    } catch {
      skipped.add(session.id)
      return
    }
    const form = typeof posted.bundleId === 'string' ? forms.get(posted.bundleId) : undefined
    if (form === undefined) {
      skipped.add(session.id)
      options.out(
        `${session.name ?? session.id} runs a recorded script that this server did not build; it is not written`,
      )
      return
    }
    const platform = posted.platform === 'wearos' ? 'wearos' : 'watchos'
    // The folders above keep the default mode; the recordings folder is the
    // owner's only, also when an earlier run made it with a wider one.
    fs.mkdirSync(path.dirname(root), { recursive: true })
    fs.mkdirSync(root, { recursive: true, mode: RECORDING_DIR_MODE })
    fs.chmodSync(root, RECORDING_DIR_MODE)
    const ignore = path.join(root, '.gitignore')
    if (!fs.existsSync(ignore)) {
      writePrivate(ignore, '*\n')
    }
    const name = folderName(session)
    const dir = path.join(root, name)
    fs.mkdirSync(dir, { mode: RECORDING_DIR_MODE })
    const recording: Active = {
      name,
      dir,
      header: {
        ...posted,
        device: session.name ?? null,
        appId: session.appId ?? null,
        versions: { protocol: session.protocolVersion },
        shell: session.shell ?? null,
        cli: options.cliVersion,
        appData: options.appData,
        ...(redact.size === 0 ? {} : { redact: Array.from(redact) }),
      },
      next: 1,
      bytes: 0,
      entries: 0,
      gaps: 0,
    }
    writeHeader(recording)
    writePrivate(path.join(dir, 'records.jsonl'), '')
    if (options.appData) {
      writePrivate(path.join(dir, 'events.jsonl'), '')
    }
    writePrivate(path.join(dir, 'bootstrap.js'), makeBootstrapJs(platform))
    for (const [file, content] of Object.entries(form.files)) {
      writePrivate(path.join(dir, file), content)
    }
    active.set(session.id, recording)
    options.out(`recording ${session.name ?? session.id} to ${RECORDINGS_DIR}/${name}`)
    changed()
  }

  // A whole record of a running recording: written after a gap line when
  // records are missing before it.
  const write = (sessionId: string, recording: Active, seq: number, text: string): void => {
    if (seq < recording.next) {
      return
    }
    if (seq > recording.next) {
      append(recording, 'records.jsonl', JSON.stringify({ gap: [recording.next - 1, seq - 2] }))
      recording.gaps++
    }
    recording.next = seq + 1
    append(recording, 'records.jsonl', text)
    recording.entries++
    if (recording.bytes > maxBytes) {
      finish(sessionId, `it reached ${Math.round(maxBytes / 1048576)} MB`)
      skipped.add(sessionId)
    }
  }

  return {
    keep(form) {
      forms.delete(form.contentId)
      forms.set(form.contentId, form)
      for (const oldest of Array.from(forms.keys())) {
        if (forms.size <= KEPT_FORMS) {
          break
        }
        forms.delete(oldest)
      }
    },
    record(session, event) {
      if (!isRecordEvent(event)) {
        return
      }
      let text: string
      if (event.of === undefined) {
        partial.delete(session.id)
        text = event.text
      } else {
        // The parts of one record arrive in order. A part out of order, or
        // another record before the last part, leaves the record out, which
        // the next record shows as a gap.
        const known = partial.get(session.id)
        const pending =
          known !== undefined && known.seq === event.seq
            ? known
            : { seq: event.seq, of: event.of, texts: [] as string[] }
        if (event.part !== pending.texts.length || event.of !== pending.of) {
          partial.delete(session.id)
          return
        }
        pending.texts.push(event.text)
        if (pending.texts.length < pending.of) {
          partial.set(session.id, pending)
          return
        }
        partial.delete(session.id)
        text = pending.texts.join('')
      }
      if (event.seq === 0) {
        start(session, text)
        return
      }
      const recording = active.get(session.id)
      if (recording && !skipped.has(session.id)) {
        write(session.id, recording, event.seq, text)
      }
    },
    event(session, event) {
      const recording = active.get(session.id)
      if (!recording) {
        return
      }
      // The session says hello for a script that is not the recorded one: a
      // reload replaced it, and the recording ends there.
      if (event.type === 'hello' && event.bundleId !== recording.header.bundleId) {
        finish(session.id, 'the script was replaced')
        return
      }
      if (event.type === 'hello' && event.bundleId === recording.header.bundleId) {
        recording.header = {
          ...recording.header,
          versions: {
            protocol: event.protocolVersion ?? session.protocolVersion,
            schema: event.schemaVersion,
          },
          ...(event.capabilities === undefined ? {} : { capabilities: event.capabilities }),
        }
        writeHeader(recording)
      }
      if (options.appData) {
        append(recording, 'events.jsonl', JSON.stringify(withheld(event)))
        if (recording.bytes > maxBytes) {
          finish(session.id, `it reached ${Math.round(maxBytes / 1048576)} MB`)
          skipped.add(session.id)
        }
      }
    },
    end: finish,
    close() {
      for (const id of Array.from(active.keys())) {
        finish(id, 'the dev server stopped')
      }
    },
    active: () => new Map(Array.from(active, ([id, recording]) => [id, recording.dir])),
    onChange(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
