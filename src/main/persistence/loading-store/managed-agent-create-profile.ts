import { z } from 'zod'
import {
  ManagedAgentProfileWriteSchema,
  type ManagedAgentProfile,
  type StudioDirectoryGovernance
} from '../../../shared/managed-agent-directory-types'
import type { ManagedAgentPersistence } from './managed-agent-persistence'
import { validateAssignments } from './managed-agent-assignment-validation'
import { validateManagedAgentTemplate } from './managed-agent-role-template-validation'

const createArgs = ManagedAgentProfileWriteSchema.omit({ agentId: true }).extend({
  instance: z.unknown()
})

/** The first profile of a new Agent: revision 1 with whatever the creation request set. */
export function newManagedAgentProfile(
  agentId: string,
  data: z.infer<typeof createArgs>
): ManagedAgentProfile {
  return {
    agentId,
    revision: 1,
    assignments: data.assignments,
    ...(data.roleTemplate !== undefined ? { roleTemplate: data.roleTemplate } : {}),
    ...(data.templateCustomization !== undefined
      ? { templateCustomization: data.templateCustomization }
      : {}),
    ...(data.modelTier ? { modelTier: data.modelTier } : {})
  }
}

export function prepareManagedAgentCreation(
  value: unknown,
  current: StudioDirectoryGovernance,
  agents: ManagedAgentPersistence,
  projects: { id: string; displayName: string }[]
) {
  const parsed = createArgs.safeParse(value)
  if (!parsed.success) {
    throw new Error('invalid_managed_agent_profile_creation')
  }
  if (current.revision !== parsed.data.expectedRevision) {
    throw new Error('managed_agent_directory_revision_conflict')
  }
  const prepared = agents.prepareUpsert(parsed.data.instance)
  if (
    agents.getInstances().some((agent) => agent.id === prepared.instance.id) ||
    current.profiles.some((profile) => profile.agentId === prepared.instance.id)
  ) {
    throw new Error('managed_agent_creation_identity_exists')
  }
  validateAssignments(projects, parsed.data.assignments, current)
  validateManagedAgentTemplate(
    prepared.instance.system,
    parsed.data.roleTemplate,
    current.roleTemplates
  )
  return { parsed, current, prepared }
}
