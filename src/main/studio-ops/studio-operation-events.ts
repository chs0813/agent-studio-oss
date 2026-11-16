import { createHash } from 'node:crypto'
import type { StudioDashboardOperations } from '../../shared/studio-dashboard-operations'
import type { StudioRuntimeEventStore } from './studio-runtime-event-store'
const objectId = (...ids: string[]) =>
  `operation:${createHash('sha256').update(JSON.stringify(ids)).digest('hex')}`

export function recordStudioOperations(
  events: Pick<StudioRuntimeEventStore, 'append'>,
  operations?: StudioDashboardOperations
): void {
  if (!operations) {
    return
  }
  for (const run of operations.automationRuns) {
    events.append({
      kind: 'automation',
      objectId: objectId('automation', run.automationId, run.runId),
      state: run.status,
      reason: `automation_${run.status}`,
      level: run.status === 'dispatch_failed' ? 'warn' : 'info',
      operation: {
        kind: 'automation',
        automationId: run.automationId,
        runId: run.runId,
        hostId: 'local'
      }
    })
  }
  for (const run of operations.workflows) {
    const operation = run.ticketId
      ? {
          kind: 'workflow_run' as const,
          ticketId: run.ticketId,
          roomId: run.roomId,
          runId: run.runId
        }
      : undefined
    events.append({
      kind: 'workflow',
      objectId: objectId('workflow', run.runId),
      ticketId: run.ticketId,
      roomId: run.roomId,
      state: run.status,
      reason: `workflow_${run.status}`,
      at: run.updatedAt,
      level: run.status === 'failed' || run.status === 'blocked' ? 'warn' : 'info',
      operation
    })
    for (const node of run.nodes) {
      events.append({
        kind: 'workflow',
        objectId: objectId('node', run.runId, node.nodeId),
        ticketId: run.ticketId,
        roomId: run.roomId,
        state: node.status,
        reason: `workflow_node_${node.status}`,
        count: node.attempts,
        level: node.status === 'failed' || node.status === 'blocked' ? 'warn' : 'info',
        operation: operation ? { ...operation, nodeId: node.nodeId } : undefined
      })
    }
  }
  for (const attempt of operations.externalWritebacks) {
    events.append({
      kind: 'external_sync',
      objectId: objectId('external', attempt.attemptId),
      ticketId: attempt.ticketId,
      roomId: attempt.roomId,
      state: attempt.status,
      reason:
        attempt.status === 'confirmed' && !attempt.receiptId
          ? 'external_writeback_receipt_unverified'
          : `external_writeback_${attempt.status}`,
      at: attempt.updatedAt,
      level:
        attempt.status === 'unverifiable' ||
        attempt.status === 'blocked' ||
        (attempt.status === 'confirmed' && !attempt.receiptId)
          ? 'warn'
          : 'info',
      operation: {
        kind: 'external_writeback',
        ticketId: attempt.ticketId,
        roomId: attempt.roomId,
        attemptId: attempt.attemptId
      }
    })
  }
}
