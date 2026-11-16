import type {
  ManagedAgentDirectorySnapshot,
  ManagedAgentProfileWrite,
  ManagedAgentRoleWrite,
  ManagedAgentStructureWrite
} from './managed-agent-directory-types'
import type { ManagedAgentOrganizationWrite } from './managed-agent-organization-types'

// Writes remain owned by the desktop directory store, including revision checks and persistence.
export type StudioOrganizationDirectoryOwner = {
  getDirectory: () => ManagedAgentDirectorySnapshot
  saveRole: (value: ManagedAgentRoleWrite) => ManagedAgentDirectorySnapshot
  saveProfile: (value: ManagedAgentProfileWrite) => ManagedAgentDirectorySnapshot
  saveStructure: (value: ManagedAgentStructureWrite) => ManagedAgentDirectorySnapshot
  saveOrganization: (value: ManagedAgentOrganizationWrite) => ManagedAgentDirectorySnapshot
}
