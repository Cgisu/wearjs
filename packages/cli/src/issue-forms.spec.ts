import * as fs from 'fs'
import * as path from 'path'
import { parse } from 'yaml'

/** The bug form's package list against the packages of the workspace. */
const REPO = path.resolve(__dirname, '../../..')

/** What the form calls a package that is not on npm. */
const EXTENSIONS: Record<string, string> = {
  '@wearjs/chrome-extension': 'Chrome extension',
  'wearjs-vscode': 'VS Code extension',
}

const form = parse(
  fs.readFileSync(path.join(REPO, '.github/ISSUE_TEMPLATE/bug_report.yml'), 'utf8'),
) as { body: { id?: string; attributes: { options?: string[] } }[] }

const names = ['packages', 'packages/plugins'].flatMap(group =>
  fs
    .readdirSync(path.join(REPO, group))
    .map(entry => path.join(REPO, group, entry, 'package.json'))
    .filter(file => fs.existsSync(file))
    .map(file => (JSON.parse(fs.readFileSync(file, 'utf8')) as { name: string }).name),
)

describe('the bug form', () => {
  it('lists every package of the workspace, and no other', () => {
    const options = form.body.find(({ id }) => id === 'package')?.attributes.options ?? []
    expect(options[options.length - 1]).toBe('other / unsure')
    expect(options.slice(0, -1).sort()).toEqual(names.map(name => EXTENSIONS[name] ?? name).sort())
  })
})
