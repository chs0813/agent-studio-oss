import { z } from 'zod'
import type {
  ManagedAgentDirectorySnapshot,
  ManagedAgentProfileWrite
} from '../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'

const Request = z
  .object({
    roleId: z.string().min(1).max(160),
    expectedRevision: z.number().int().nonnegative()
  })
  .strict()

/** One synchronous owner operation keeps the reviewed directory revision valid across the batch. */
export function clearStudioPostModelOverrides(
  store: {
    getManagedAgentDirectory: () => ManagedAgentDirectorySnapshot
    getManagedAgentInstances: () => ManagedAgentInstance[]
    saveManagedAgentProfile: (input: ManagedAgentProfileWrite) => ManagedAgentDirectorySnapshot
  },
  raw: unknown
): { cleared: number; failed: boolean } {
  const input = Request.parse(raw)
  const directory = store.getManagedAgentDirectory()
  if (directory.revision !== input.expectedRevision) {
    throw new Error('studio_model_preview_stale')
  }
  if (!directory.roles.some((role) => role.id === input.roleId)) {
    throw new Error('studio_model_post_missing')
  }
  const agents = new Set(store.getManagedAgentInstances().map((agent) => agent.id))
  const targets = directory.profiles.filter(
    (profile) =>
      agents.has(profile.agentId) &&
      profile.modelTier &&
      profile.assignments.some(
        (assignment) => assignment.projectId === null && assignment.roleIds.includes(input.roleId)
      )
  )
  let cleared = 0
  try {
    for (const profile of targets) {
      store.saveManagedAgentProfile({
        agentId: profile.agentId,
        expectedRevision: profile.revision,
        assignments: profile.assignments,
        modelTier: null
      })
      cleared++
    }
    return { cleared, failed: false }
  } catch {
    return { cleared, failed: true }
  }
}
