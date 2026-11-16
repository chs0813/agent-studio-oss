import { isDeepStrictEqual } from 'node:util'
import type { z } from 'zod'
import type { CollaborationDatabase } from './collaboration-kernel-database'
import { N8nReviewLaunchSchema } from '../workflow-n8n/n8n-review-launch-types'
import { N8nLaunchJournal } from './n8n-launch-journal'
import {
  reviewSessionSourceTargets,
  reviewSessionTargetsUnchanged
} from '../workflow-n8n/n8n-review-session-transitions'

function frozen(input: z.infer<typeof N8nReviewLaunchSchema>) {
  const {
    engineWorkflow: _workflow,
    triggerRequestedAt: _trigger,
    execution: _execution,
    engineEvidence: _evidence,
    observedAt: _observed,
    engineCreationRequestedAt: _creation,
    interruptedBeforeStartAt: _interrupted,
    ...snapshot
  } = input
  return { ...snapshot, targets: reviewSessionSourceTargets(input) }
}

/** Side-effect journal and verified original evidence. It never schedules native tasks or owns their state. */
export class N8nReviewLaunchStore {
  private readonly journal: N8nLaunchJournal<z.infer<typeof N8nReviewLaunchSchema>>
  constructor(db: CollaborationDatabase) {
    this.journal = new N8nLaunchJournal(db, 'review', (value) => N8nReviewLaunchSchema.parse(value))
  }
  get(workflowRunId: string) {
    return this.journal.get(workflowRunId)
  }
  list() {
    return this.journal.list()
  }
  put(input: unknown) {
    const incoming = N8nReviewLaunchSchema.parse(input)
    return this.journal.update(incoming.workflowRunId, (existing) => {
      if (
        !existing &&
        incoming.targets.some(
          (target) => target.sessionCreation && target.sessionCreation.state !== 'pending'
        )
      ) {
        throw new Error('n8n_review_launch_conflict')
      }
      if (
        existing &&
        (!isDeepStrictEqual(frozen(existing), frozen(incoming)) ||
          !reviewSessionTargetsUnchanged(existing, incoming) ||
          (existing.engineCreationRequestedAt &&
            incoming.engineCreationRequestedAt &&
            existing.engineCreationRequestedAt !== incoming.engineCreationRequestedAt) ||
          (existing.engineWorkflow &&
            incoming.engineWorkflow &&
            !isDeepStrictEqual(existing.engineWorkflow, incoming.engineWorkflow)) ||
          (existing.execution &&
            incoming.execution &&
            !isDeepStrictEqual(existing.execution, incoming.execution)) ||
          (existing.interruptedBeforeStartAt &&
            (incoming.engineCreationRequestedAt || incoming.triggerRequestedAt)) ||
          (incoming.interruptedBeforeStartAt &&
            (existing?.engineCreationRequestedAt || existing?.triggerRequestedAt)) ||
          (existing.triggerRequestedAt &&
            incoming.triggerRequestedAt &&
            existing.triggerRequestedAt !== incoming.triggerRequestedAt))
      ) {
        throw new Error('n8n_review_launch_conflict')
      }
      const defined = Object.fromEntries(
        Object.entries(incoming).filter(([, value]) => value !== undefined)
      )
      const previous = existing?.engineEvidence
      // n8n startup recovery can report crashed before its original durable Wait resumes.
      // Frozen execution identity still applies; only final outcomes stay monotonic.
      const terminal = (status: string) => ['success', 'error', 'canceled'].includes(status)
      if (
        previous &&
        terminal(previous.status) &&
        incoming.engineEvidence &&
        incoming.engineEvidence.status !== previous.status &&
        terminal(incoming.engineEvidence.status)
      ) {
        throw new Error('n8n_review_engine_terminal_conflict')
      }
      const lateProbe =
        previous &&
        terminal(previous.status) &&
        incoming.engineEvidence &&
        !terminal(incoming.engineEvidence.status)
      const launch = N8nReviewLaunchSchema.parse({
        ...existing,
        ...defined,
        ...(lateProbe ? { engineEvidence: previous, observedAt: existing?.observedAt } : {})
      })
      return launch
    })
  }
}
