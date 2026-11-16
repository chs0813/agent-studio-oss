import type { ManagedAgentDirectorySnapshot } from './managed-agent-directory-types'
import type { ManagedAgentInstance } from './managed-agent-types'
import { tierModel, type ModelTier } from './studio-model-tiers'

export type StudioAgentModelDefault = {
  source: 'personal' | 'post' | 'system' | 'conflict'
  tier: ModelTier | null
  model: string | null
  roleIds: string[]
}

/** Agent defaults never pick a project post or overwrite a native session's own model selection. */
export function studioAgentModelDefault(
  directory: Pick<ManagedAgentDirectorySnapshot, 'profiles' | 'roles' | 'modelTiers'>,
  agent: Pick<ManagedAgentInstance, 'id' | 'system'>
): StudioAgentModelDefault {
  const profile = directory.profiles.find((entry) => entry.agentId === agent.id)
  if (profile?.modelTier) {
    return {
      source: 'personal',
      tier: profile.modelTier,
      model: tierModel(directory.modelTiers, agent.system, profile.modelTier),
      roleIds: []
    }
  }
  const appointments = new Set(
    profile?.assignments
      .filter((entry) => entry.projectId === null)
      .flatMap((entry) => entry.roleIds)
  )
  const posts = directory.roles.flatMap((role) =>
    appointments.has(role.id) && role.suggestedModelTier
      ? [{ id: role.id, tier: role.suggestedModelTier }]
      : []
  )
  const first = posts[0]
  if (!first) {
    return { source: 'system', tier: null, model: null, roleIds: [] }
  }
  const roleIds = posts.map((post) => post.id)
  if (new Set(posts.map((post) => post.tier)).size !== 1) {
    return { source: 'conflict', tier: null, model: null, roleIds }
  }
  return {
    source: 'post',
    tier: first.tier,
    model: tierModel(directory.modelTiers, agent.system, first.tier),
    roleIds
  }
}
