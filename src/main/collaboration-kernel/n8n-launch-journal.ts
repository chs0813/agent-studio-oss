import { z } from 'zod'
import { N8N_TERMINAL_EXECUTION_STATUSES } from '../../shared/workflow-n8n-execution-controls'
import type { CollaborationDatabase } from './collaboration-kernel-database'
import { withImmediateTransaction } from './collaboration-transaction'

type LaunchIdentity = { workflowRunId: string; intentId: string; createdAt: string }
const row = z.object({ launch_json: z.string() })

/** Records trigger side effects; original n8n and native hosts retain execution state. */
export class N8nLaunchJournal<T extends LaunchIdentity> {
  constructor(
    private readonly db: CollaborationDatabase,
    private readonly owner: 'review' | 'workflow',
    private readonly parse: (value: unknown) => T
  ) {}

  get(workflowRunId: string): T | null {
    const found = this.db
      .prepare('SELECT launch_json FROM n8n_launches WHERE owner_kind = ? AND workflow_run_id = ?')
      .get(this.owner, workflowRunId)
    return found ? this.parse(JSON.parse(row.parse(found).launch_json)) : null
  }

  list(): T[] {
    return this.db
      .prepare('SELECT launch_json FROM n8n_launches WHERE owner_kind = ? ORDER BY created_at DESC')
      .all(this.owner)
      .map((found) => this.parse(JSON.parse(row.parse(found).launch_json)))
  }

  /** Existing launch facts only; cold recovery never deserializes all completed history. */
  listForRecovery(limit: number): T[] {
    const count = z.number().int().positive().parse(limit)
    const statuses = N8N_TERMINAL_EXECUTION_STATUSES.map(() => '?').join(', ')
    return this.db
      .prepare(`SELECT launch_json FROM n8n_launches
      WHERE owner_kind = ? AND json_extract(launch_json, '$.triggerRequestedAt') IS NOT NULL
      AND COALESCE(json_extract(launch_json, '$.terminalExecution.id') = json_extract(launch_json, '$.executionId')
        AND json_extract(launch_json, '$.terminalExecution.status') IN (${statuses}), 0) = 0
      ORDER BY created_at DESC LIMIT ?`)
      .all(this.owner, ...N8N_TERMINAL_EXECUTION_STATUSES, count)
      .map((found) => this.parse(JSON.parse(row.parse(found).launch_json)))
  }

  update(workflowRunId: string, mutate: (previous: T | null) => T): T {
    return withImmediateTransaction(this.db, () => {
      const previous = this.get(workflowRunId)
      const identity = previous && { intentId: previous.intentId, createdAt: previous.createdAt }
      const launch = this.parse(mutate(previous))
      if (
        launch.workflowRunId !== workflowRunId ||
        (identity &&
          (launch.intentId !== identity.intentId || launch.createdAt !== identity.createdAt))
      ) {
        throw new Error('n8n_launch_journal_identity_changed')
      }
      this.db
        .prepare(
          'INSERT INTO n8n_launches (owner_kind, workflow_run_id, intent_id, launch_json, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(owner_kind, workflow_run_id) DO UPDATE SET launch_json = excluded.launch_json'
        )
        .run(
          this.owner,
          launch.workflowRunId,
          launch.intentId,
          JSON.stringify(launch),
          launch.createdAt
        )
      return launch
    })
  }
}
