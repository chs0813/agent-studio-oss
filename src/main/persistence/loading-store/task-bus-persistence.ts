import type { PersistedState } from '../../../shared/persisted-state-types'
import {
  TaskBusRecordSchema,
  taskBusTaskKey,
  type TaskBusDurableCommit,
  type TaskBusRecord
} from '../../../shared/agent-studio/task-bus-types'
import {
  taskBusCommitId,
  taskBusRecordContentDigest,
  taskBusRecordWithoutAuthority,
  verifyTaskBusDurableRecord
} from '../../task-bus/task-bus-durable-authority'
import type { StoreRuntimeState } from './store-runtime-state'

const MAX_TASK_BUS_RECORDS = 1000

type TaskBusPersistenceCallbacks = {
  scheduleSave: () => void
  writeToDiskSync: () => void
}

/** Durable Task Bus state kept separate from the Store composition root. */
export class TaskBusPersistence {
  constructor(
    private readonly state: PersistedState,
    private readonly runtime: StoreRuntimeState,
    private readonly callbacks: TaskBusPersistenceCallbacks
  ) {}

  getRecords(): TaskBusRecord[] {
    const current = this.state.taskBusRecords ?? []
    const normalized = current
      .map((entry) => TaskBusRecordSchema.safeParse(entry))
      .filter((result): result is { success: true; data: TaskBusRecord } => result.success)
      .map((result) => result.data)
      .slice(-MAX_TASK_BUS_RECORDS)
    if (normalized.length !== current.length) {
      this.state.taskBusRecords = normalized
      this.callbacks.scheduleSave()
    }
    return structuredClone(normalized)
  }

  upsert(value: unknown): TaskBusRecord {
    const record = taskBusRecordWithoutAuthority(TaskBusRecordSchema.parse(value))
    const written = this.replace(record)
    this.callbacks.scheduleSave()
    return written
  }

  async commit(value: unknown): Promise<TaskBusDurableCommit> {
    const record = taskBusRecordWithoutAuthority(TaskBusRecordSchema.parse(value))
    const current = this.getRecords()
    const existing = current.find(
      (entry) => entry.taskId === record.taskId && entry.runId === record.runId
    )
    const taskKey = taskBusTaskKey(record.taskId, record.runId)
    const previousHighWater = this.state.taskBusRecordVersionHighWater?.[taskKey]
    const persistedHighWater =
      typeof previousHighWater === 'number' &&
      Number.isSafeInteger(previousHighWater) &&
      previousHighWater > 0
        ? previousHighWater
        : 0
    const recordVersion =
      Math.max(existing?.durableAuthority?.recordVersion ?? 0, persistedHighWater) + 1
    const contentDigest = taskBusRecordContentDigest(record)
    const committedAt = new Date().toISOString()
    const commitId = taskBusCommitId({
      taskId: record.taskId,
      runId: record.runId,
      recordVersion,
      contentDigest
    })
    const candidate = TaskBusRecordSchema.parse({
      ...record,
      durableAuthority: { schemaVersion: 1, recordVersion, contentDigest, commitId, committedAt }
    })
    const written = this.replace(candidate)
    this.state.taskBusRecordVersionHighWater = {
      ...this.state.taskBusRecordVersionHighWater,
      [taskKey]: recordVersion
    }
    const generationBeforeFlush = this.runtime.writeGeneration
    try {
      // Why: the generation fence prevents an older async snapshot from
      // replacing this commit, while the callback preserves Store's writer.
      this.runtime.writeGeneration++
      this.callbacks.writeToDiskSync()
    } catch (error) {
      const latest = this.state.taskBusRecords?.find(
        (entry) => entry.taskId === record.taskId && entry.runId === record.runId
      )
      if (
        latest?.durableAuthority?.commitId === commitId &&
        this.runtime.writeGeneration === generationBeforeFlush + 1
      ) {
        this.state.taskBusRecords = current
        const restoredHighWater = { ...this.state.taskBusRecordVersionHighWater }
        if (previousHighWater === undefined) {
          delete restoredHighWater[taskKey]
        } else {
          restoredHighWater[taskKey] = previousHighWater
        }
        this.state.taskBusRecordVersionHighWater = restoredHighWater
        this.callbacks.scheduleSave()
      }
      throw error
    }
    return {
      record: written,
      durability: 'committed',
      recordVersion,
      contentDigest,
      commitId,
      committedAt
    }
  }

  verify(input: {
    taskId: string
    runId: string
    expectedVersion?: number
    expectedDigest?: string
  }) {
    const record = this.getRecords().find(
      (candidate) => candidate.taskId === input.taskId && candidate.runId === input.runId
    )
    return verifyTaskBusDurableRecord({ record: record ?? null, ...input })
  }

  migrateHighWater(): boolean {
    let changed = false
    const highWater = { ...this.state.taskBusRecordVersionHighWater }
    for (const record of this.getRecords()) {
      const version = record.durableAuthority?.recordVersion
      if (version === undefined) {
        continue
      }
      const key = taskBusTaskKey(record.taskId, record.runId)
      if (!(highWater[key] >= version)) {
        highWater[key] = version
        changed = true
      }
    }
    if (changed) {
      this.state.taskBusRecordVersionHighWater = highWater
    }
    return changed
  }

  private replace(record: TaskBusRecord): TaskBusRecord {
    const current = this.getRecords()
    const taskKey = taskBusTaskKey(record.taskId, record.runId)
    const sameIdempotencyKey = current.find(
      (entry) => entry.idempotencyKey === record.idempotencyKey
    )
    if (
      sameIdempotencyKey &&
      taskBusTaskKey(sameIdempotencyKey.taskId, sameIdempotencyKey.runId) !== taskKey
    ) {
      throw new Error('task_bus_idempotency_conflict')
    }
    const existing = current.find((entry) => taskBusTaskKey(entry.taskId, entry.runId) === taskKey)
    if (existing && existing.idempotencyKey !== record.idempotencyKey) {
      throw new Error('task_bus_identity_conflict')
    }
    this.state.taskBusRecords = [
      ...current.filter((entry) => taskBusTaskKey(entry.taskId, entry.runId) !== taskKey),
      record
    ].slice(-MAX_TASK_BUS_RECORDS)
    return structuredClone(record)
  }
}
