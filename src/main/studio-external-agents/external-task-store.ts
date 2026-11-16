import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { CollaborationDatabase } from '../collaboration-kernel/collaboration-kernel-database'
import type { StudioRuntimeEventInput } from '../../shared/studio-runtime-events'
import {
  canTransitionExternalTask,
  ExternalParametersSchema,
  ExternalTaskInputSchema,
  ExternalTaskSchema,
  type ExternalTaskInput,
  type ExternalTask,
  type ExternalStatus,
  type ExternalResult
} from './external-agent-contract'

export const externalHash = (bytes: string | Buffer): string =>
  createHash('sha256').update(bytes).digest('hex')
const rowSchema = z.object({ task_json: z.string() })

/** An external attempt belongs to an existing ticket; it is never another work owner. */
export class ExternalTaskStore {
  constructor(
    private readonly db: CollaborationDatabase,
    private readonly record: (event: StudioRuntimeEventInput) => unknown,
    readonly now = Date.now
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS studio_external_tasks (
      request_id TEXT PRIMARY KEY, status TEXT NOT NULL, sent_at TEXT, task_json TEXT NOT NULL
    ); CREATE INDEX IF NOT EXISTS idx_external_sent ON studio_external_tasks(sent_at);`)
  }

  get(id: string): ExternalTask | null {
    const row = this.db
      .prepare('SELECT task_json FROM studio_external_tasks WHERE request_id = ?')
      .get(id)
    return row ? ExternalTaskSchema.parse(JSON.parse(rowSchema.parse(row).task_json)) : null
  }

  create(
    input: ExternalTaskInput,
    parameters: unknown = {},
    retryOf: string | null = null
  ): ExternalTask {
    const parsed = ExternalTaskInputSchema.parse(input)
    const limits = ExternalParametersSchema.parse(parameters)
    const at = new Date(this.now()).toISOString()
    const task: ExternalTask = {
      ...parsed,
      requestId: randomUUID(),
      externalAgentId: 'grokbot',
      taskTextHash: externalHash(parsed.task),
      status: 'queued',
      reason: 'external_queued',
      retryOf,
      tokenHash: null,
      resultHash: null,
      result: null,
      sentAt: null,
      deadlineAt: new Date(this.now() + limits.externalTaskDeadlineMinutes * 60_000).toISOString(),
      createdAt: at,
      updatedAt: at
    }
    this.db
      .prepare('INSERT INTO studio_external_tasks(request_id, status, task_json) VALUES (?, ?, ?)')
      .run(task.requestId, task.status, JSON.stringify(task))
    this.emit(task)
    return task
  }

  retry(id: string, parameters: unknown = {}): ExternalTask {
    const previous = this.get(id)
    if (previous?.status !== 'not_sent') {
      throw new Error('external_retry_requires_not_sent')
    }
    return this.create(
      {
        requestedBy: previous.requestedBy,
        ticketId: previous.ticketId,
        roomId: previous.roomId,
        task: previous.task,
        context: previous.context
      },
      parameters,
      id
    )
  }

  transition(
    id: string,
    from: readonly ExternalStatus[],
    status: ExternalStatus,
    reason: string,
    patch: Partial<Pick<ExternalTask, 'tokenHash' | 'sentAt' | 'resultHash' | 'result'>> = {}
  ): ExternalTask | null {
    const previous = this.get(id)
    if (
      !previous ||
      !from.includes(previous.status) ||
      !canTransitionExternalTask(previous.status, status)
    ) {
      return null
    }
    const next = ExternalTaskSchema.parse({
      ...previous,
      ...patch,
      status,
      reason,
      updatedAt: new Date(this.now()).toISOString()
    })
    const changed = this.db
      .prepare(`UPDATE studio_external_tasks SET status = ?, sent_at = ?, task_json = ?
      WHERE request_id = ? AND status = ?`)
      .run(status, next.sentAt, JSON.stringify(next), id, previous.status)
    if (!Number(changed.changes)) {
      return null
    }
    this.emit(next)
    return next
  }

  claim(id: string, tokenHash: string, perHour: number): ExternalTask | null {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const count = z
        .object({ count: z.number() })
        .parse(
          this.db
            .prepare('SELECT count(*) AS count FROM studio_external_tasks WHERE sent_at >= ?')
            .get(new Date(this.now() - 3_600_000).toISOString())
        ).count
      const limited = count >= Math.min(perHour, 200)
      const next = this.transition(
        id,
        ['queued'],
        limited ? 'not_sent' : 'sending',
        limited ? 'external_rate_limited' : 'external_sending',
        limited
          ? {}
          : {
              tokenHash,
              sentAt: new Date(this.now()).toISOString()
            }
      )
      this.db.exec('COMMIT')
      return next
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  reconcile(): void {
    const rows = this.db
      .prepare(
        "SELECT task_json FROM studio_external_tasks WHERE status IN ('sending', 'accepted')"
      )
      .all()
    for (const row of rows) {
      const task = ExternalTaskSchema.parse(JSON.parse(rowSchema.parse(row).task_json))
      if (task.status === 'sending') {
        this.transition(task.requestId, ['sending'], 'unknown', 'external_restart_uncertain')
      } else if (Date.parse(task.deadlineAt) < this.now()) {
        this.transition(task.requestId, ['accepted'], 'expired', 'external_deadline')
      }
    }
  }

  saveResult(id: string, hash: string, result: ExternalResult): ExternalTask | null {
    return this.transition(
      id,
      ['sending', 'accepted', 'unknown', 'expired'],
      result.status,
      'external_result_received',
      { resultHash: hash, result }
    )
  }

  private emit(task: ExternalTask): void {
    this.record({
      kind: 'delivery',
      objectId: task.requestId,
      agentId: task.externalAgentId,
      ticketId: task.ticketId,
      roomId: task.roomId,
      state: task.status,
      reason: task.reason,
      at: task.updatedAt,
      level: ['unknown', 'expired', 'failed'].includes(task.status) ? 'warn' : 'info'
    })
  }
}
