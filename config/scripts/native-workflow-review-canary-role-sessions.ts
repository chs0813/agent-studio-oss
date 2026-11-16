import {
  createReviewCanarySessions,
  reviewCanaryManagedAgent
} from './native-workflow-review-canary-support'
import type { ReviewCanaryExistingAgent } from './native-workflow-review-canary-roster'

export async function createReviewCanaryRoleSessions(
  input: Parameters<typeof createReviewCanarySessions>[0] & {
    coordinatorModel: string | null
    reviewerModel: string
    existingAgents: ReadonlyMap<string, ReviewCanaryExistingAgent>
  }
) {
  const sessions = await createReviewCanarySessions(input)
  return {
    ...sessions,
    agents: [
      reviewCanaryManagedAgent({
        id: input.coordinatorId,
        system: 'codex',
        sessionId: sessions.coordinatorSessionId,
        directory: input.directory
      }),
      reviewCanaryManagedAgent({
        id: input.executorId,
        system: 'codex',
        sessionId: sessions.executorSessionId,
        directory: input.directory
      }),
      reviewCanaryManagedAgent({
        id: input.reviewerId,
        system: 'grok',
        sessionId: sessions.reviewerSessionId,
        directory: input.directory
      })
    ].map((agent) => {
      const original = input.existingAgents.get(agent.id)
      if (!original) {
        throw new Error('Existing review test Agent missing')
      }
      return { ...agent, displayName: original.displayName, createdAt: original.createdAt }
    })
  }
}
