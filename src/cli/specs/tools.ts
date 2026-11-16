import type { CommandSpec } from '../args'
import { GLOBAL_FLAGS } from '../args'

export const TOOL_CENTER_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['tools', 'serve'],
    summary: 'Run the Studio tool center as a stdio MCP server',
    usage: 'orca tools serve [--caller <system>]',
    allowedFlags: [...GLOBAL_FLAGS, 'caller'],
    notes: [
      'Register this command as the `studio-tools` MCP server in any agent system.',
      'Works with Studio closed; data lives in ~/.agent-studio/tool-center.',
      'Exposes find_tools, describe_tool, read_skill_file and call_tool.'
    ]
  },
  {
    path: ['tools', 'refresh'],
    summary: 'List every tool center MCP server again and save the tool cache',
    usage: 'orca tools refresh [--server <name,name>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'server']
  },
  {
    path: ['tools', 'find'],
    summary: 'Search tool center skills and MCP tools',
    usage: 'orca tools find [--query <words>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'query']
  }
]
