import type { CommandSpec } from '../args'
import { GLOBAL_FLAGS } from '../args'

export const FACTORY_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['factory', 'runtime', 'status'],
    summary: 'Show the managed Python environment that runs factory modules',
    usage: 'orca factory runtime status [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['factory', 'runtime', 'install'],
    summary: 'Install the managed Python environment for factory modules on this host',
    usage: 'orca factory runtime install [--json]',
    allowedFlags: [...GLOBAL_FLAGS],
    notes: ['Uses uv when available, otherwise Python 3.10+ venv; can take several minutes.']
  },
  {
    path: ['factory', 'operations'],
    summary: 'List the super-factory capability operations any Agent can call',
    usage: 'orca factory operations [--access read|write] [--prefix <namespace.>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'access', 'prefix'],
    examples: ['orca factory operations --prefix video. --json']
  },
  {
    path: ['factory', 'call'],
    summary: 'Run one super-factory capability operation in a workspace',
    usage:
      'orca factory call [--operation <name>] [--input <file.json|->] [--workspace <path>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'operation', 'input', 'workspace'],
    notes: [
      'The input file holds one JSON object with the operation fields; - reads it from stdin.',
      'The operation comes from --operation or the input object; when both are given they must match.',
      'The workspace defaults to the current directory. Paths inside the input are workspace-relative.',
      'Prints the module result on success; a failed outcome is printed and exits non-zero.'
    ],
    examples: [
      'orca factory call --operation charts.render --input chart-request.json',
      'orca factory call --operation profiles.list',
      'orca factory call --input request.json'
    ]
  }
]
