import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'

/** Rebase only the known native creation, never a concurrent organization/profile edit. */
export function canRebaseStructureAfterCreation(
  before: ManagedAgentDirectorySnapshot,
  after: ManagedAgentDirectorySnapshot,
  newAgentId: string
) {
  if (after.revision < before.revision || after.revision > before.revision + 1) {
    return false
  }
  const ownedData = (value: ManagedAgentDirectorySnapshot) => ({
    roles: value.roles,
    organizationUnits: value.organizationUnits ?? [],
    structurePositions: value.structurePositions ?? [],
    organizationViews: value.organizationViews ?? [],
    profiles: value.profiles.filter((profile) => profile.agentId !== newAgentId)
  })
  return JSON.stringify(ownedData(before)) === JSON.stringify(ownedData(after))
}
