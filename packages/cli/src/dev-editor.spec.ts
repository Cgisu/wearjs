import type { ChildProcess, SpawnOptions } from 'child_process'
import { EventEmitter } from 'events'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  MIN_LAUNCH_GAP_MS,
  NO_EDITOR_MESSAGE,
  chooseEditor,
  createEditorLauncher,
  editorCommand,
  editorName,
  isOnPath,
  resolveProjectFile,
  splitCommand,
} from './commands/dev-editor'

describe('splitCommand', () => {
  it('splits on whitespace and keeps quoted parts together', () => {
    expect(splitCommand('code')).toEqual(['code'])
    expect(splitCommand('  code   -r  ')).toEqual(['code', '-r'])
    expect(splitCommand('"/Applications/My Editor/bin/ed" --wait')).toEqual([
      '/Applications/My Editor/bin/ed',
      '--wait',
    ])
    expect(splitCommand('ed \'a b\' "c d"')).toEqual(['ed', 'a b', 'c d'])
    expect(splitCommand('my\\ editor -x')).toEqual(['my editor', '-x'])
    expect(splitCommand('ed ""')).toEqual(['ed', ''])
    expect(splitCommand('')).toEqual([])
  })

  it('does not expand anything a shell would', () => {
    expect(splitCommand('code $HOME `id` ; rm -rf x')).toEqual([
      'code',
      '$HOME',
      '`id`',
      ';',
      'rm',
      '-rf',
      'x',
    ])
  })
})

describe('editorCommand', () => {
  const file = '/proj/app/app.js'
  it('passes the position in the form of each known editor', () => {
    for (const name of ['code', 'code-insiders', 'cursor', 'windsurf']) {
      expect(editorCommand([name], file, 12, 5)).toEqual({
        executable: name,
        args: ['--goto', `${file}:12:5`],
      })
    }
    for (const name of ['zed', 'subl']) {
      expect(editorCommand([name], file, 12, 5)).toEqual({
        executable: name,
        args: [`${file}:12:5`],
      })
    }
    for (const name of ['webstorm', 'idea']) {
      expect(editorCommand([name], file, 12, 5)).toEqual({
        executable: name,
        args: ['--line', '12', '--column', '5', file],
      })
    }
  })

  it('keeps the arguments of the command in front', () => {
    expect(editorCommand(['code', '-r'], file, 1, 1)).toEqual({
      executable: 'code',
      args: ['-r', '--goto', `${file}:1:1`],
    })
  })

  it('gives an unknown editor the plain file', () => {
    expect(editorCommand(['/opt/ed/my-editor', '--new'], file, 12, 5)).toEqual({
      executable: '/opt/ed/my-editor',
      args: ['--new', file],
    })
  })

  it('knows an editor by its name, not its directory or suffix', () => {
    expect(editorName('/usr/local/bin/Code')).toBe('code')
    expect(editorName('C:\\Tools\\code.CMD')).toBe('code')
    expect(editorCommand(['/usr/local/bin/code'], file, 2, 3)).toMatchObject({
      args: ['--goto', `${file}:2:3`],
    })
  })

  it('does not launch an editor that needs a terminal', () => {
    for (const name of ['vim', 'nvim', 'emacs', 'vi', 'nano']) {
      expect(editorCommand([name], file, 1, 1)).toEqual({ terminal: name })
    }
  })
})

describe('chooseEditor', () => {
  const none = (): boolean => false

  it('prefers the flag, then WEAR_EDITOR, VISUAL, EDITOR and code on PATH', () => {
    const env = { WEAR_EDITOR: 'w', VISUAL: 'v', EDITOR: 'e' }
    expect(chooseEditor({ flag: 'f', env, onPath: () => true })).toEqual({
      command: ['f'],
      origin: '--editor',
    })
    expect(chooseEditor({ env, onPath: () => true })).toEqual({
      command: ['w'],
      origin: 'WEAR_EDITOR',
    })
    expect(chooseEditor({ env: { VISUAL: 'v', EDITOR: 'e' }, onPath: () => true })).toEqual({
      command: ['v'],
      origin: 'VISUAL',
    })
    expect(chooseEditor({ env: { EDITOR: 'e' }, onPath: () => true })).toEqual({
      command: ['e'],
      origin: 'EDITOR',
    })
    expect(chooseEditor({ env: {}, onPath: name => name === 'code' })).toEqual({
      command: ['code'],
      origin: 'PATH',
    })
  })

  it('answers with how to set one when there is none', () => {
    expect(chooseEditor({ env: {}, onPath: none })).toEqual({ message: NO_EDITOR_MESSAGE })
    expect(chooseEditor({ flag: '  ', env: { WEAR_EDITOR: '' }, onPath: none })).toEqual({
      message: NO_EDITOR_MESSAGE,
    })
  })

  it('skips a terminal editor of VISUAL and EDITOR, and refuses one that was asked for', () => {
    expect(chooseEditor({ env: { EDITOR: 'vim' }, onPath: name => name === 'code' })).toEqual({
      command: ['code'],
      origin: 'PATH',
    })
    expect(chooseEditor({ env: { VISUAL: 'nvim', EDITOR: 'zed' }, onPath: none })).toEqual({
      command: ['zed'],
      origin: 'EDITOR',
    })
    const skipped = chooseEditor({ env: { EDITOR: 'vim' }, onPath: none })
    expect(skipped).toMatchObject({ message: expect.stringContaining('"vim" runs in a terminal') })
    const asked = chooseEditor({ flag: 'emacs', env: {}, onPath: () => true })
    expect(asked).toMatchObject({ message: expect.stringContaining('"emacs" runs in a terminal') })
  })
})

describe('isOnPath', () => {
  it('finds an executable file in a directory of PATH', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wear-path-'))
    try {
      const file = path.join(dir, 'my-editor')
      fs.writeFileSync(file, '#!/bin/sh\n', { mode: 0o755 })
      fs.writeFileSync(path.join(dir, 'plain'), 'x', { mode: 0o644 })
      fs.mkdirSync(path.join(dir, 'folder'))
      const env = { PATH: `/nonexistent${path.delimiter}${dir}` }
      expect(isOnPath('my-editor', env, 'linux')).toBe(true)
      expect(isOnPath('plain', env, 'linux')).toBe(false)
      expect(isOnPath('folder', env, 'linux')).toBe(false)
      expect(isOnPath('missing', env, 'linux')).toBe(false)
      expect(isOnPath('x', {}, 'linux')).toBe(false)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('resolveProjectFile', () => {
  let root: string
  let outside: string
  beforeAll(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wear-open-')))
    outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wear-outside-')))
    fs.mkdirSync(path.join(root, 'app'))
    fs.writeFileSync(path.join(root, 'app/app.js'), 'x')
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'x')
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'app/link.js'))
    fs.symlinkSync(outside, path.join(root, 'linked-dir'), 'dir')
  })
  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true })
    fs.rmSync(outside, { recursive: true, force: true })
  })

  it('accepts a project-relative regular file', () => {
    expect(resolveProjectFile(root, 'app/app.js')).toBe(path.join(root, 'app/app.js'))
  })

  it('rejects traversal, absolute paths and odd values', () => {
    expect(resolveProjectFile(root, '../x')).toBeUndefined()
    expect(resolveProjectFile(root, 'app/../app/app.js')).toBeUndefined()
    expect(resolveProjectFile(root, path.join(root, 'app/app.js'))).toBeUndefined()
    expect(resolveProjectFile(root, path.join(outside, 'secret.txt'))).toBeUndefined()
    expect(resolveProjectFile(root, 'C:\\x')).toBeUndefined()
    expect(resolveProjectFile(root, 'app\\..\\..\\x')).toBeUndefined()
    expect(resolveProjectFile(root, 'app/app.js\0')).toBeUndefined()
    expect(resolveProjectFile(root, '')).toBeUndefined()
    expect(resolveProjectFile(root, 42)).toBeUndefined()
    expect(resolveProjectFile(root, undefined)).toBeUndefined()
  })

  it('rejects links out of the project, directories and files that are not there', () => {
    expect(resolveProjectFile(root, 'app/link.js')).toBeUndefined()
    expect(resolveProjectFile(root, 'linked-dir/secret.txt')).toBeUndefined()
    expect(resolveProjectFile(root, 'app')).toBeUndefined()
    expect(resolveProjectFile(root, 'app/missing.js')).toBeUndefined()
  })
})

describe('createEditorLauncher', () => {
  interface Call {
    command: string
    args: string[]
    options: SpawnOptions
  }
  const fake = () => {
    const calls: Call[] = []
    const children: (EventEmitter & { unref: () => void })[] = []
    const spawn = (command: string, args: string[], options: SpawnOptions): ChildProcess => {
      calls.push({ command, args, options })
      const child = Object.assign(new EventEmitter(), { unref: jest.fn() })
      children.push(child)
      return child as unknown as ChildProcess
    }
    return { calls, children, spawn }
  }

  it('starts the editor detached, with no shell and nothing to wait for', () => {
    const { calls, children, spawn } = fake()
    const launcher = createEditorLauncher({
      projectDir: '/proj',
      editor: 'code -r',
      env: {},
      spawn,
      log: () => undefined,
    })
    expect(launcher.open('/proj/app/app.js', 12, 5)).toEqual({ status: 204 })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      command: 'code',
      args: ['-r', '--goto', '/proj/app/app.js:12:5'],
      options: { stdio: 'ignore', detached: true, shell: false, cwd: '/proj' },
    })
    expect(children[0].unref).toHaveBeenCalled()
  })

  it('answers 501 with a message when no editor is set, and starts nothing', () => {
    const { calls, spawn } = fake()
    const launcher = createEditorLauncher({
      projectDir: '/proj',
      env: {},
      onPath: () => false,
      spawn,
      log: () => undefined,
    })
    expect(launcher.open('/proj/a.js', 1, 1)).toEqual({ status: 501, message: NO_EDITOR_MESSAGE })
    expect(calls).toHaveLength(0)
  })

  it('answers 501 for a terminal editor', () => {
    const { calls, spawn } = fake()
    const launcher = createEditorLauncher({
      projectDir: '/proj',
      editor: 'vim',
      env: {},
      spawn,
      log: () => undefined,
    })
    const result = launcher.open('/proj/a.js', 1, 1)
    expect(result.status).toBe(501)
    expect(result.message).toContain('runs in a terminal')
    expect(calls).toHaveLength(0)
  })

  it('launches at most once in 500 ms', () => {
    const { calls, spawn } = fake()
    let now = 10_000
    const launcher = createEditorLauncher({
      projectDir: '/proj',
      editor: 'code',
      env: {},
      spawn,
      now: () => now,
      log: () => undefined,
    })
    expect(launcher.open('/proj/a.js', 1, 1).status).toBe(204)
    now += MIN_LAUNCH_GAP_MS - 1
    expect(launcher.open('/proj/a.js', 1, 1).status).toBe(429)
    now += 1
    expect(launcher.open('/proj/a.js', 1, 1).status).toBe(204)
    expect(calls).toHaveLength(2)
  })

  it('reports a launch that fails to start once in the terminal', () => {
    const { children, spawn } = fake()
    let now = 0
    const lines: string[] = []
    const launcher = createEditorLauncher({
      projectDir: '/proj',
      editor: 'no-such-editor',
      env: {},
      spawn,
      now: () => now,
      log: line => lines.push(line),
    })
    launcher.open('/proj/a.js', 1, 1)
    children[0].emit(
      'error',
      Object.assign(new Error('spawn no-such-editor ENOENT'), { code: 'ENOENT' }),
    )
    now += 1000
    launcher.open('/proj/a.js', 1, 1)
    children[1].emit('error', Object.assign(new Error('x'), { code: 'ENOENT' }))
    expect(lines).toEqual([
      'could not start the editor "no-such-editor" (ENOENT). Check --editor or WEAR_EDITOR.',
    ])
  })

  it('reports a spawn that throws', () => {
    const lines: string[] = []
    const launcher = createEditorLauncher({
      projectDir: '/proj',
      editor: 'x',
      env: {},
      spawn: () => {
        throw Object.assign(new Error('bad'), { code: 'EINVAL' })
      },
      log: line => lines.push(line),
    })
    expect(launcher.open('/proj/a.js', 1, 1)).toEqual({ status: 204 })
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('EINVAL')
  })
})
