import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'

export function guardN8nReviewPreparation(isClosed: () => boolean, assertCurrent?: () => void) {
  return () => {
    if (isClosed()) {
      throw new Error('n8n_review_authority_closed')
    }
    assertCurrent?.()
  }
}

/** Reuse launch preparation only for a recorded setup wait; never retry uncertain creation. */
export async function resumeN8nReviewSetupPreparations(
  kernel: CollaborationKernelRepository,
  resume: (runId: string, assertCurrent: () => void) => Promise<void>
): Promise<boolean> {
  let active = false
  for (const launch of kernel.listN8nReviewLaunches()) {
    if (
      launch.engineCreationRequestedAt ||
      launch.interruptedBeforeStartAt ||
      !launch.targets.some((target) => target.sessionCreation?.setupPending)
    ) {
      continue
    }
    const isCurrent = () => {
      const intent = kernel.getWorkflowReviewIntent(launch.intentId)
      return (
        intent?.workflowRunId === launch.workflowRunId &&
        ['claimed', 'dispatched', 'uncertain'].includes(intent.status)
      )
    }
    if (!isCurrent()) {
      continue
    }
    try {
      await resume(launch.workflowRunId, () => {
        if (!isCurrent()) {
          throw new Error('n8n_review_preparation_not_current')
        }
      })
    } catch {
      // Preparation records whether setup is still live. Other failures must not be resent.
    }
    active ||=
      kernel
        .getN8nReviewLaunch(launch.workflowRunId)
        ?.targets.some((target) => target.sessionCreation?.setupPending) === true
  }
  return active
}

/**
 * A launch left before any session, engine workflow or native turn existed cannot have run.
 * Mark it so the run reads failed and the lead is told to re-dispatch, instead of a silent
 * "queued". Anything that may have started stays unverifiable and is never resent.
 */
export function markN8nReviewLaunchesInterruptedBeforeStart(
  kernel: Pick<
    CollaborationKernelRepository,
    'listN8nReviewLaunches' | 'getWorkflowReviewIntent' | 'putN8nReviewLaunch'
  >,
  processStartedAt: string,
  now = processStartedAt
): boolean {
  let marked = false
  for (const launch of kernel.listN8nReviewLaunches()) {
    const intent = kernel.getWorkflowReviewIntent(launch.intentId)
    if (
      launch.createdAt >= processStartedAt ||
      launch.engineCreationRequestedAt ||
      launch.triggerRequestedAt ||
      launch.execution ||
      launch.interruptedBeforeStartAt ||
      launch.targets.some(
        (target) =>
          target.sessionCreation &&
          (target.sessionCreation.state !== 'pending' || target.sessionCreation.setupPending)
      ) ||
      intent?.workflowRunId !== launch.workflowRunId ||
      !['claimed', 'dispatched', 'uncertain'].includes(intent.status)
    ) {
      continue
    }
    kernel.putN8nReviewLaunch({ ...launch, interruptedBeforeStartAt: now })
    marked = true
  }
  return marked
}
