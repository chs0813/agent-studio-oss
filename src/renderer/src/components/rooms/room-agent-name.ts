import { translate } from '@/i18n/i18n'

/**
 * A member's name for display. An Agent no longer in the registry (deleted, or imported
 * from an old workspace) keeps a short, stable tail of its id instead of the whole id.
 */
export function roomAgentName(
  agentById: ReadonlyMap<string, { displayName: string }> | undefined,
  agentId: string
): string {
  const name = agentById?.get(agentId)?.displayName
  if (name) {
    return name
  }
  return agentId
    ? `${translate('agentStudio.roomV2.unknownAgent', 'Removed Agent')} ·${agentId.slice(-6)}`
    : ''
}
