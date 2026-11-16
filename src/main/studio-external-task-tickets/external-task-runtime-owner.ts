import type { StudioExternalTaskRuntimeOwner } from '../../shared/studio-external-task-runtime'
import type { Store } from '../persistence'
import type { RuntimeLinearCommentCommands } from '../runtime/runtime-linear-comment-commands'
import { readExternalTask } from './external-task-provider'
import { mutateExternalTaskComment } from './external-task-comment-mutation'
import { mutateExternalTaskState } from './external-task-state-mutation'
import { externalTaskHash } from './external-task-hash'

/** Installed by the authenticated runtime host; a renderer cannot supply this owner. */
export function createExternalTaskRuntimeOwner(
  readStore: () => Store | null,
  linear: Pick<RuntimeLinearCommentCommands, 'linearIssueAddComment'>
): StudioExternalTaskRuntimeOwner {
  const store = () => {
    const value = readStore()
    if (!value) {
      throw new Error('studio_external_task_runtime_owner_required')
    }
    return value
  }
  return {
    read: (input) => {
      if (input.context.hostId !== 'local') {
        throw new Error('studio_external_task_runtime_owner_required')
      }
      return readExternalTask(store(), input)
    },
    mutate: async ({ attempt }) => {
      if (
        attempt.source.context.hostId !== 'local' ||
        attempt.status !== 'sending' ||
        !attempt.approvalDecisionId ||
        externalTaskHash([attempt.intent, attempt.body, attempt.expectedState ?? null]) !==
          attempt.action.actionHash
      ) {
        throw new Error('studio_external_writeback_unreserved_attempt')
      }
      const snapshot = await readExternalTask(store(), attempt.source)
      if (snapshot.source.providerItemId !== attempt.source.providerItemId) {
        throw new Error('studio_external_task_source_changed')
      }
      if (attempt.intent.kind === 'comment') {
        if (snapshot.comments.slice(-100).some((c) => c.body.trim() === attempt.body.trim())) {
          return { accepted: true }
        }
        return mutateExternalTaskComment(store(), attempt, linear)
      }
      const stateId = attempt.intent.stateId
      if (
        !snapshot.stateId ||
        !snapshot.stateOptions?.some(
          (s) => s.id === stateId && s.resultStateId === attempt.expectedState?.id
        )
      ) {
        throw new Error('studio_external_writeback_state_changed')
      }
      return mutateExternalTaskState(store(), attempt)
    }
  }
}
