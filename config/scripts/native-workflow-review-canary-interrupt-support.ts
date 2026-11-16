/**
 * The two reads the A08 interruption waits on: a provider turn that is durably in flight, and the
 * bytes an interrupted turn may already have written. Kept out of the CLI so both can be checked
 * against real SQLite files instead of only through a live provider run.
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { REVIEW_CANARY_DRAFT_FILE } from './native-workflow-review-canary-support'

export type InFlight = {
  nodeId: string
  nativeTaskId: string
  provider: string | null
  providerSessionId: string | null
  taskStatus: string
}

export type InterruptedArtifact = { path: string; bytes: number; sha256: string }

/**
 * Why the aliases are load-bearing: the columns are snake_case, the caller consumes camelCase, and
 * an unaliased `t.status` silently yields `undefined` for `taskStatus` — a poll that can never fire.
 */
export function readInFlightExecutor(directory: string): InFlight | null {
  try {
    // Why both opens are guarded: a read-only open of a file the run has not created yet throws,
    // and the first polls always race the run's own schema creation.
    const db = new DatabaseSync(join(directory, 'orchestration.sqlite'), { readOnly: true })
    try {
      const rows = db
        .prepare(
          `SELECT b.node_id AS nodeId, b.native_task_id AS nativeTaskId, b.provider AS provider,
                  b.provider_session_id AS providerSessionId, t.status AS taskStatus
           FROM studio_workflow_execution_bindings b
           JOIN tasks t ON t.id = b.native_task_id
          WHERE b.node_id = 'executor'`
        )
        .all()
      const row = rows.find((entry) => entry.taskStatus === 'dispatched')
      if (
        !row ||
        typeof row.nodeId !== 'string' ||
        typeof row.nativeTaskId !== 'string' ||
        (row.provider !== null && typeof row.provider !== 'string') ||
        (row.providerSessionId !== null && typeof row.providerSessionId !== 'string') ||
        typeof row.taskStatus !== 'string'
      ) {
        return null
      }
      return {
        nodeId: row.nodeId,
        nativeTaskId: row.nativeTaskId,
        provider: row.provider,
        providerSessionId: row.providerSessionId,
        taskStatus: row.taskStatus
      }
    } finally {
      db.close()
    }
  } catch {
    // The run has not written its bindings yet, or the schema is mid-migration; keep polling.
    return null
  }
}

/**
 * The artifact half of the interrupted-artifact scenario: a turn can write real bytes and still die
 * before any receipt exists, which is exactly the state a restart must not claim to know.
 */
export function readArtifact(directory: string): InterruptedArtifact | null {
  const path = join(directory, REVIEW_CANARY_DRAFT_FILE)
  try {
    const content = readFileSync(path)
    return {
      path,
      bytes: content.byteLength,
      sha256: createHash('sha256').update(content).digest('hex')
    }
  } catch {
    return null
  }
}
