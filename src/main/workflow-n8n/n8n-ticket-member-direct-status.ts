import { isDeepStrictEqual } from 'node:util'
import type { StudioDirectMessage } from '../../shared/studio-direct-message'
import type { N8nReviewTaskDependencies } from './n8n-review-task-service'

/** Link statuses to the original task by its frozen native session, never by caller text. */
export function recordTicketDirectStatus(
  deps: N8nReviewTaskDependencies,
  message: StudioDirectMessage
): boolean {
  const launch = deps.kernel
    .listN8nReviewLaunches()
    .find((entry) =>
      entry.targets.some((target) => isDeepStrictEqual(target.binding, message.callerBinding))
    )
  const intent = launch ? deps.kernel.getWorkflowReviewIntent(launch.intentId) : null
  if (!intent?.ticketTask || !intent.ticketState) {
    return false
  }
  const status = { dmId: message.dmId, status: message.status, errorCode: message.errorCode }
  if (intent.ticketState.directMessages?.some((entry) => isDeepStrictEqual(entry, status))) {
    return true
  }
  deps.kernel.updateTicketMemberTaskState(
    intent.intentId,
    (current) => ({
      ...current.ticketState!,
      directMessages: [
        ...(current.ticketState?.directMessages ?? []).filter(
          (entry) => entry.dmId !== message.dmId
        ),
        status
      ]
    }),
    (deps.now?.() ?? new Date()).toISOString()
  )
  return true
}
