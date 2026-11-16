import { describe, expect, it, vi } from 'vitest'

import { taskBusTaskKey, type TaskBusRecord } from '../../shared/agent-studio/task-bus-types'
import { TaskBusReadModel } from './task-bus-read-model'

const record: TaskBusRecord = {
  schemaVersion: 1,
  taskId: 'task-1',
  runId: 'run-1',
  correlationId: 'correlation-1',
  idempotencyKey: 'idempotency-1',
  workspaceId: 'workspace-1',
  targetAgentId: 'agent-1',
  title: 'Review the change',
  status: 'queued',
  updatedAt: '2026-07-23T10:00:00.000Z'
}

describe('TaskBusReadModel', () => {
  it('does not read or expose the ledger while disabled', () => {
    const getTaskBusRecords = vi.fn(() => [record])
    const model = new TaskBusReadModel({ getTaskBusRecords }, () => false)

    expect(model.listTasks()).toMatchObject({ enabled: false, dispatchEnabled: false, tasks: [] })
    expect(getTaskBusRecords).not.toHaveBeenCalled()
  })

  it('reads only the Studio ledger when explicitly enabled', () => {
    const getTaskBusRecords = vi.fn(() => [record])
    const model = new TaskBusReadModel({ getTaskBusRecords }, () => true)

    expect(model.listTasks()).toMatchObject({
      enabled: true,
      dispatchEnabled: false,
      source: 'studio-task-ledger',
      deliveryModel: 'at-least-once-with-idempotent-consumer',
      tasks: [
        expect.objectContaining({ taskKey: taskBusTaskKey('task-1', 'run-1'), readOnly: true })
      ]
    })
    expect(getTaskBusRecords).toHaveBeenCalledOnce()
  })
})
