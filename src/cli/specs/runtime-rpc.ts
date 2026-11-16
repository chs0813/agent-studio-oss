import type { CommandSpec } from '../args'
import { GLOBAL_FLAGS } from '../args'

export const RUNTIME_RPC_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['rpc', 'call'],
    summary: 'Invoke a registered runtime RPC with explicit JSON parameters',
    usage: 'orca rpc call --method <method> --params <json> [--retry-request <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'method', 'params', 'retry-request'],
    notes: [
      'Returns the original RPC response envelope, including the runtime owner metadata.',
      'Uses the current authenticated runtime and its parameter schemas and permission checks.',
      'Only registered RPC methods are callable. Desktop IPC-only APIs require their own integration.',
      'Mutations retain the existing runtime request identity and recovery rules.'
    ],
    examples: [
      "orca rpc call --method studio.organization.read --params '{}' --json",
      'orca rpc call --method studio.health --params null --json'
    ]
  }
]
