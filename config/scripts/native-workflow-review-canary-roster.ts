import { readFileSync } from 'node:fs'
import { z } from 'zod'

const agentSchema = z.object({
  id: z.string().min(1),
  system: z.string(),
  displayName: z.string(),
  createdAt: z.string(),
  codexSandboxMode: z.literal('read-only').optional()
})
export type ReviewCanaryExistingAgent = z.infer<typeof agentSchema>

export function reviewCanaryRoster(input: {
  profile: unknown
  coordinatorId: string
  executorId: string
  reviewerId: string
  workspaceWrite: boolean
}): Map<string, ReviewCanaryExistingAgent> {
  const profile = z.object({ managedAgentInstances: z.array(agentSchema) }).parse(input.profile)
  const ids = [input.coordinatorId, input.executorId, input.reviewerId]
  if (new Set(ids).size !== 3) {
    throw new Error('Require three distinct existing test Agent identities')
  }
  const selected = new Map<string, ReviewCanaryExistingAgent>()
  for (const [index, id] of ids.entries()) {
    const agent = profile.managedAgentInstances.find((row) => row.id === id)
    if (!agent || agent.system !== (index === 2 ? 'grok' : 'codex')) {
      throw new Error('Existing review test Agent is missing or has the wrong system')
    }
    if (
      agent.system === 'codex' &&
      agent.codexSandboxMode === 'read-only' &&
      input.workspaceWrite
    ) {
      throw new Error('Cannot loosen the existing test Agent sandbox for a review canary')
    }
    selected.set(id, agent)
  }
  return selected
}

export function readReviewCanaryRoster(
  path: string,
  input: Omit<Parameters<typeof reviewCanaryRoster>[0], 'profile'>
) {
  return reviewCanaryRoster({ ...input, profile: JSON.parse(readFileSync(path, 'utf8')) })
}
