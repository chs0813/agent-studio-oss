import { z } from 'zod'

import type { AgentStudioExecutionHandle } from './execution-handle'
import { ArtifactRefSchema, ResultRefSchema, ValueRefSchema } from './collaboration-kernel-types'

const boundedId = z.string().trim().min(1).max(200)
const boundedTitle = z.string().trim().min(1).max(240)
const boundedPrompt = z.string().trim().min(1).max(100_000)

export const TASK_BUS_READ_MODEL_ENV = 'ORCA_TASK_BUS_READ_MODEL'
export const TASK_BUS_DISPATCH_ENV = 'ORCA_TASK_BUS_DISPATCH'

export const TaskBusStatusSchema = z.enum([
  'queued',
  'leased',
  'running',
  'blocked',
  'completed',
  'failed',
  'cancelled'
])

export type TaskBusStatus = z.infer<typeof TaskBusStatusSchema>

const TaskBusLeaseSchema = z
  .object({
    owner: boundedId,
    expiresAt: z.iso.datetime({ offset: true })
  })
  .strict()

const TaskBusExecutionRefSchema = z
  .object({
    attemptId: boundedId,
    runtimeId: boundedId,
    /** Execution transport is persisted so lifecycle recovery never guesses
     * whether a receipt belongs to a PTY or a provider-native session. */
    transport: z.enum(['pty', 'native_session']).optional(),
    // Runtime coordinates are bounded routing evidence, not a provider
    // session identity. Keeping the terminal handle here lets the main
    // process match a later hook/PTY lifecycle event after an app restart.
    terminalHandle: boundedId.optional(),
    /** One-way references only. Provider session/turn identifiers remain in
     * their native stores and are never copied into the Task Bus ledger. */
    nativeSessionRef: boundedId.optional(),
    nativeTurnRef: boundedId.optional(),
    wakeId: boundedId.optional(),
    state: z.enum(['allocated', 'attached', 'running', 'terminal', 'blocked'])
  })
  .strict()

/**
 * Redacted dispatch-failure classification. Keep provider error text outside
 * the Task Bus ledger: it can contain prompts, paths, or provider details.
 */
const TaskBusBlockedDiagnosticSchema = z
  .object({
    stage: z.literal('native_session_send'),
    code: z.enum([
      'active_writer',
      'session_mismatch',
      'archived_session',
      'unavailable',
      'wake_rejected',
      'unknown'
    ])
  })
  .strict()

export const TaskBusDurableAuthoritySchema = z
  .object({
    schemaVersion: z.literal(1),
    recordVersion: z.number().int().positive(),
    contentDigest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    commitId: boundedId,
    committedAt: z.iso.datetime({ offset: true })
  })
  .strict()
export type TaskBusDurableAuthority = z.infer<typeof TaskBusDurableAuthoritySchema>

/**
 * The first Task Bus slice is deliberately a projection contract. It carries
 * routing and lifecycle identity only; prompts, outputs, credentials and
 * provider transcript data remain outside the control-plane record.
 */
export const TaskBusRecordSchema = z
  .object({
    schemaVersion: z.literal(1),
    taskId: boundedId,
    runId: boundedId,
    correlationId: boundedId,
    causationId: boundedId.optional(),
    idempotencyKey: boundedId,
    workspaceId: boundedId,
    targetAgentId: boundedId,
    title: boundedTitle,
    status: TaskBusStatusSchema,
    lease: TaskBusLeaseSchema.optional(),
    execution: TaskBusExecutionRefSchema.optional(),
    resultRefs: z.array(ResultRefSchema).max(100).optional(),
    artifactRefs: z.array(ArtifactRefSchema).max(100).optional(),
    valueRefs: z.array(ValueRefSchema).max(100).optional(),
    blockedReason: boundedTitle.optional(),
    blockedDiagnostic: TaskBusBlockedDiagnosticSchema.optional(),
    durableAuthority: TaskBusDurableAuthoritySchema.optional(),
    updatedAt: z.iso.datetime({ offset: true })
  })
  .strict()

export type TaskBusRecord = z.infer<typeof TaskBusRecordSchema>

export type TaskBusDurableCommit = Readonly<{
  record: TaskBusRecord
  durability: 'committed'
  recordVersion: number
  contentDigest: `sha256:${string}`
  commitId: string
  committedAt: string
}>

export type TaskBusReadModel = Readonly<{
  taskKey: string
  /** Main-derived external scope identity used by ResultRef and ArtifactRef. */
  referenceScopeId?: string
  taskId: string
  runId: string
  correlationId: string
  causationId: TaskBusRecord['causationId']
  idempotencyKey: string
  workspaceId: string
  targetAgentId: string
  title: string
  status: TaskBusStatus
  lease: TaskBusRecord['lease']
  execution: TaskBusRecord['execution']
  resultRefs: TaskBusRecord['resultRefs']
  artifactRefs: TaskBusRecord['artifactRefs']
  valueRefs: TaskBusRecord['valueRefs']
  blockedReason: TaskBusRecord['blockedReason']
  blockedDiagnostic: TaskBusRecord['blockedDiagnostic']
  updatedAt: string
  readOnly: true
}>

/**
 * Prompt data is accepted only at the dispatch boundary and is never written
 * into TaskBusRecord. This keeps provider content out of the control-plane
 * ledger while still allowing a future Room/Workflow UI to submit a task.
 */
export const TaskBusDispatchRequestSchema = z
  .object({
    schemaVersion: z.literal(1),
    taskId: boundedId,
    runId: boundedId,
    correlationId: boundedId,
    causationId: boundedId.optional(),
    idempotencyKey: boundedId,
    workspaceId: boundedId,
    targetAgentId: boundedId,
    title: boundedTitle,
    prompt: boundedPrompt,
    /** A reference to an existing host-approved Gateway enrollment, not approval itself. */
    outcomeEnrollmentDigest: z
      .string()
      .regex(/^sha256:[a-f0-9]{64}$/)
      .optional()
  })
  .strict()

export type TaskBusDispatchRequest = z.infer<typeof TaskBusDispatchRequestSchema>

export type TaskBusPrepareResult = Readonly<{
  prepared: boolean
  replayed: boolean
  featureEnabled: boolean
  reason?: string
  record: TaskBusRecord | null
}>

export type TaskBusDispatchResult = Readonly<{
  accepted: boolean
  replayed: boolean
  featureEnabled: boolean
  reason?: string
  record: TaskBusRecord | null
}>

export type TaskBusListResult = Readonly<{
  enabled: boolean
  /** Exposes only the write capability, never an environment value or credential. */
  dispatchEnabled: boolean
  generatedAt: string
  source: 'studio-task-ledger'
  deliveryModel: 'at-least-once-with-idempotent-consumer'
  tasks: readonly TaskBusReadModel[]
}>

export function isTaskBusReadModelEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[TASK_BUS_READ_MODEL_ENV] === '1'
}

export function isTaskBusDispatchEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[TASK_BUS_DISPATCH_ENV] === '1'
}

export function taskBusTaskKey(taskId: string, runId: string): string {
  return `v2:${taskId.length}:${taskId}:${runId.length}:${runId}`
}

export function taskBusScopeId(taskId: string, runId: string): string {
  // Why: W3 persisted this external scope shape before internal tuple identity became collision-free.
  return `${taskId}:${runId}`
}

function compareUpdatedAtDescending(a: string, b: string): number {
  const timeDifference = Date.parse(b) - Date.parse(a)
  return timeDifference || b.localeCompare(a)
}

/**
 * Build a stable read projection from a ledger snapshot. Repeated delivery is
 * expected: the newest record for a task/run key wins and the result is sorted
 * newest-first for an incremental consumer.
 */
export function buildTaskBusReadModel(records: readonly TaskBusRecord[]): TaskBusReadModel[] {
  const latestByTask = new Map<string, TaskBusRecord>()
  for (const record of records) {
    const parsed = TaskBusRecordSchema.parse(record)
    const key = taskBusTaskKey(parsed.taskId, parsed.runId)
    const current = latestByTask.get(key)
    if (!current || compareUpdatedAtDescending(current.updatedAt, parsed.updatedAt) > 0) {
      latestByTask.set(key, parsed)
    }
  }

  return [...latestByTask.values()]
    .sort((a, b) => compareUpdatedAtDescending(a.updatedAt, b.updatedAt))
    .map((record) => ({
      taskKey: taskBusTaskKey(record.taskId, record.runId),
      taskId: record.taskId,
      runId: record.runId,
      correlationId: record.correlationId,
      causationId: record.causationId,
      idempotencyKey: record.idempotencyKey,
      workspaceId: record.workspaceId,
      targetAgentId: record.targetAgentId,
      title: record.title,
      status: record.status,
      lease: record.lease,
      execution: record.execution,
      resultRefs: record.resultRefs,
      artifactRefs: record.artifactRefs,
      valueRefs: record.valueRefs,
      blockedReason: record.blockedReason,
      blockedDiagnostic: record.blockedDiagnostic,
      updatedAt: record.updatedAt,
      readOnly: true
    }))
}

export function createTaskBusListResult(
  records: readonly TaskBusRecord[],
  enabled: boolean,
  dispatchEnabled = isTaskBusDispatchEnabled()
): TaskBusListResult {
  return {
    enabled,
    dispatchEnabled,
    generatedAt: new Date().toISOString(),
    source: 'studio-task-ledger',
    deliveryModel: 'at-least-once-with-idempotent-consumer',
    tasks: enabled ? buildTaskBusReadModel(records) : []
  }
}

export function executionRefFromHandle(
  handle: AgentStudioExecutionHandle
): NonNullable<TaskBusRecord['execution']> {
  return {
    attemptId: handle.attemptId,
    runtimeId: handle.runtimeId,
    transport: 'pty',
    terminalHandle: handle.terminalHandle,
    state: handle.state
  }
}
