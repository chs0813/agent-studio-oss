import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { StudioOrganizationReader } from '../../shared/studio-organization-read'
import { displayedAgentModel } from '../../shared/studio-thinking-level'
import { tierModel } from '../../shared/studio-model-tiers'
import { readSavedAgentModel } from '../native-session/saved-agent-model-source'

/** Headless hosts may have Agent identities without a directory authority. */
export function optionalStudioOrganizationReader(source: {
  getManagedAgentDirectory?(): ManagedAgentDirectorySnapshot
  getManagedAgentInstances(): readonly ManagedAgentInstance[]
}): StudioOrganizationReader | null {
  const read = source.getManagedAgentDirectory?.bind(source)
  return read
    ? createStudioOrganizationReader({
        getManagedAgentDirectory: read,
        getManagedAgentInstances: () => source.getManagedAgentInstances()
      })
    : null
}

/** Pure projection of the existing persistence owner, with no identity or configuration store. */
export function createStudioOrganizationReader(source: {
  getManagedAgentDirectory(): ManagedAgentDirectorySnapshot
  getManagedAgentInstances(): readonly ManagedAgentInstance[]
}): StudioOrganizationReader {
  return () => {
    const directory = source.getManagedAgentDirectory()
    const profiles = new Map(directory.profiles.map((profile) => [profile.agentId, profile]))
    const agents = source.getManagedAgentInstances().map((instance) => {
      const modelTier = profiles.get(instance.id)?.modelTier ?? null
      return {
        agentId: instance.id,
        displayName: instance.displayName,
        ...(instance.disabled !== undefined ? { disabled: instance.disabled } : {}),
        system: instance.system,
        modelTier,
        model: displayedAgentModel({
          system: instance.system,
          savedModel: readSavedAgentModel(instance.id),
          tierModel: modelTier ? tierModel(directory.modelTiers, instance.system, modelTier) : null,
          systemDefaultModel: tierModel(directory.modelTiers, instance.system, 'standard')
        }),
        workspaceId: instance.workspaceId,
        assignments: (profiles.get(instance.id)?.assignments ?? []).map((assignment) => ({
          projectId: assignment.projectId,
          roleIds: [...assignment.roleIds]
        }))
      }
    })
    return {
      schemaVersion: 1,
      directoryRevision: directory.revision,
      ...(directory.approvalPolicy ? { approvalPolicy: directory.approvalPolicy } : {}),
      organizationUnits: (directory.organizationUnits ?? []).map((unit) => ({ ...unit })),
      roles: directory.roles.map((role) => ({
        ...role,
        holders: agents
          .filter((agent) => agent.assignments.some((entry) => entry.roleIds.includes(role.id)))
          .map(({ agentId, displayName, system, modelTier, model }) => ({
            agentId,
            displayName,
            system,
            modelTier,
            model
          }))
      })),
      agents
    }
  }
}
