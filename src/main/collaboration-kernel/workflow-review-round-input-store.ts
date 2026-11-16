import { z } from 'zod'
import { isDeepStrictEqual } from 'node:util'
import {
  WorkflowReviewRoundInputSchema,
  type WorkflowReviewRoundInput
} from '../../shared/agent-studio/workflow-review-round-input'
import type { CollaborationDatabase } from './collaboration-kernel-database'
import { withImmediateTransaction } from './collaboration-transaction'

const rowSchema = z.object({ round_input_json: z.string() })

/**
 * Durable per-run round input. Keyed by `workflow_run_id` — the run identity the native
 * authority derives from the intent — so a restart, a retry of the same dispatch key, or a late
 * event for another round can only ever read the row that belongs to *this* run. The value is
 * written by main from already-verified review evidence, never assembled by a caller.
 */
export class WorkflowReviewRoundInputStore {
  constructor(private readonly db: CollaborationDatabase) {}

  put(input: { workflowRunId: string; roundInput: unknown; createdAt: string }): {
    replayed: boolean
    roundInput: WorkflowReviewRoundInput
  } {
    const roundInput = WorkflowReviewRoundInputSchema.parse(input.roundInput)
    return withImmediateTransaction(this.db, () => {
      const existing = this.get(input.workflowRunId)
      if (existing) {
        // A different value for the same run would mean a round's input was rewritten after the
        // run existed; the frozen-hash contract forbids that, so it is a conflict, not an update.
        if (!isDeepStrictEqual(existing, roundInput)) {
          throw new Error('workflow_review_round_input_conflict')
        }
        return { replayed: true, roundInput: existing }
      }
      this.db
        .prepare(
          'INSERT INTO workflow_review_round_inputs (workflow_run_id, round, round_input_json, created_at) VALUES (?, ?, ?, ?)'
        )
        .run(input.workflowRunId, roundInput.round, JSON.stringify(roundInput), input.createdAt)
      return { replayed: false, roundInput }
    })
  }

  get(workflowRunId: string): WorkflowReviewRoundInput | null {
    const row = this.db
      .prepare(
        'SELECT round_input_json FROM workflow_review_round_inputs WHERE workflow_run_id = ?'
      )
      .get(workflowRunId)
    return row
      ? WorkflowReviewRoundInputSchema.parse(JSON.parse(rowSchema.parse(row).round_input_json))
      : null
  }
}
