import type { Argument, Command, Option } from 'commander'
import { buildProgram } from './index'
import { code, markdownTable } from './markdown'

/**
 * Markdown reference for every `wear` command, read from the registered
 * commander commands so it cannot drift from the CLI.
 */

const cell = (text: string): string => text.replace(/\|/g, '\\|')

const argumentToken = (argument: Argument): string => {
  const name = `${argument.name()}${argument.variadic ? '...' : ''}`
  return argument.required ? `<${name}>` : `[${name}]`
}

const optionRow = (option: Option): string[] => [
  code(cell(option.flags)),
  option.defaultValue === undefined ? '' : code(cell(String(option.defaultValue))),
  cell(option.description),
]

const OPTION_HEADER = ['Option', 'Default', 'Description']

function renderCommand(command: Command, program: string): string {
  const usage = [program, command.name(), ...command.registeredArguments.map(argumentToken)]
  const parts = [`### ${code(usage.join(' '))}`, `${command.description()}.`]
  if (command.registeredArguments.length > 0) {
    parts.push(
      markdownTable(
        ['Argument', 'Description'],
        command.registeredArguments.map(argument => [
          code(argumentToken(argument)),
          cell(argument.description),
        ]),
      ),
    )
  }
  if (command.options.length > 0) {
    parts.push(markdownTable(OPTION_HEADER, command.options.map(optionRow)))
  }
  return parts.join('\n\n')
}

export function renderCliReference(): string {
  const program = buildProgram()
  const global = markdownTable(OPTION_HEADER, [
    ...program.options.map(optionRow),
    [code('-h, --help'), '', 'display help for command'],
  ])
  return [
    `${program.description()}.`,
    ...program.commands.map(command => renderCommand(command, program.name())),
    `### Global options\n\n${global}`,
  ].join('\n\n')
}
