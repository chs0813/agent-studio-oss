import { cancelRuntimeGeneratePullRequestFields } from '@/runtime/runtime-git-client'
import {
  resolvePullRequestGenerationCancel,
  type PullRequestGenerationRecord,
  type PullRequestGenerationSlice
} from '@/store/slices/pull-request-generation'

export async function cancelPullRequestGenerationRecord(
  generationKey: string,
  record: PullRequestGenerationRecord,
  updateRecord: PullRequestGenerationSlice['updatePullRequestGenerationRecord']
): Promise<void> {
  updateRecord(generationKey, (current) => {
    if (!current || current.context.requestId !== record.context.requestId) {
      return null
    }
    return resolvePullRequestGenerationCancel(current)
  })
  try {
    // Why: cancellation belongs to the captured request owner after a host or worktree switch.
    await cancelRuntimeGeneratePullRequestFields({
      settings: record.context.runtimeTargetSettings,
      worktreeId: record.context.worktreeId,
      worktreePath: record.context.worktreePath,
      connectionId: record.context.connectionId
    })
  } catch (error) {
    updateRecord(generationKey, (current) => {
      if (!current || current.context.requestId !== record.context.requestId) {
        return null
      }
      return {
        ...current,
        status: 'failed',
        error: error instanceof Error ? error.message : 'Failed to stop pull request generation',
        hydrated: false
      }
    })
  }
}
