import { createHash } from 'node:crypto'

import {
  TaskBusRecordSchema,
  type TaskBusDurableAuthority,
  type TaskBusRecord
} from '../../shared/agent-studio/task-bus-types'

export type TaskBusDurabilityVerification =
  | { verified: true; record: TaskBusRecord; authority: TaskBusDurableAuthority }
  | {
      verified: false
      reason:
        | 'record_missing'
        | 'authority_missing'
        | 'identity_mismatch'
        | 'version_mismatch'
        | 'digest_mismatch'
    }

export function taskBusRecordWithoutAuthority(record: TaskBusRecord): TaskBusRecord {
  const { durableAuthority: _authority, ...content } = record
  return TaskBusRecordSchema.parse(content)
}

export function taskBusRecordContentDigest(record: TaskBusRecord): `sha256:${string}` {
  return `sha256:${createHash('sha256')
    .update(canonicalJson(taskBusRecordWithoutAuthority(record)))
    .digest('hex')}`
}

export function taskBusCommitId(input: {
  taskId: string
  runId: string
  recordVersion: number
  contentDigest: string
}): string {
  return `task-bus-commit-${createHash('sha256').update(canonicalJson(input)).digest('hex')}`
}

export function verifyTaskBusDurableRecord(input: {
  record: TaskBusRecord | null
  taskId: string
  runId: string
  expectedVersion?: number
  expectedDigest?: string
}): TaskBusDurabilityVerification {
  const { record } = input
  if (!record) {
    return { verified: false, reason: 'record_missing' }
  }
  if (record.taskId !== input.taskId || record.runId !== input.runId) {
    return { verified: false, reason: 'identity_mismatch' }
  }
  const authority = record.durableAuthority
  if (!authority) {
    return { verified: false, reason: 'authority_missing' }
  }
  if (input.expectedVersion !== undefined && authority.recordVersion !== input.expectedVersion) {
    return { verified: false, reason: 'version_mismatch' }
  }
  const digest = taskBusRecordContentDigest(record)
  if (
    digest !== authority.contentDigest ||
    (input.expectedDigest !== undefined && digest !== input.expectedDigest) ||
    taskBusCommitId({
      taskId: record.taskId,
      runId: record.runId,
      recordVersion: authority.recordVersion,
      contentDigest: digest
    }) !== authority.commitId
  ) {
    return { verified: false, reason: 'digest_mismatch' }
  }
  return { verified: true, record, authority }
}

export function isTaskBusDeliveryAuthority(record: TaskBusRecord): boolean {
  return ['running', 'completed', 'failed', 'blocked', 'cancelled'].includes(record.status)
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`
  }
  const object = value as Record<string, unknown>
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`)
    .join(',')}}`
}
