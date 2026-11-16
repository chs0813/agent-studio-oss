import type { CommandSpec } from '../args'
import { GLOBAL_FLAGS } from '../args'

export const STUDIO_ORGANIZATION_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['studio', 'organization', 'show'],
    summary: 'Read the current Studio organization and appointments from its desktop owner',
    usage: 'orca studio organization show [--json]',
    allowedFlags: [...GLOBAL_FLAGS]
  },
  {
    path: ['studio', 'role', 'resolve'],
    summary: 'Resolve a Studio role to its current appointee without granting execution permission',
    usage: 'orca studio role resolve --role-id <id> [--project-id <id>] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'role-id', 'project-id']
  }
]
