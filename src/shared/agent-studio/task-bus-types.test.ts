import { describe, expect, it } from 'vitest'

import {
  buildTaskBusReadModel,
  createTaskBusListResult,
  executionRefFromHandle,
  isTaskBusDispatchEnabled,
  isTaskBusReadModelEnabled,
  taskBusScopeId,
  taskBusTaskKey,
  type TaskBusRecord
} from './task-bus-types'

const record = (overrides: Partial<TaskBusRecord> = {}): TaskBusRecord => ({
  schemaVersion: 1,
  taskId: 'task-1',
  runId: 'run-1',
  correlationId: 'correlation-1',
  idempotencyKey: 'idempotency-1',
  workspaceId: 'workspace-1',
  targetAgentId: 'agent-1',
  title: 'Review the change',
  status: 'running',
  updatedAt: '2026-07-23T10:00:00.000Z',
  ...overrides
})

describe('Task Bus read projection contract', () => {
  it('uses a stable task/run key and keeps the newest duplicate delivery', () => {
    const result = buildTaskBusReadModel([
      record({ status: 'queued' }),
      record({ status: 'completed', updatedAt: '2026-07-23T10:01:00.000Z' }),
      record({
        taskId: 'task-2',
        runId: 'run-2',
        title: 'Second task',
        updatedAt: '2026-07-23T10:02:00.000Z'
      })
    ])

    expect(taskBusTaskKey('task-1', 'run-1')).toBe('v2:6:task-1:5:run-1')
    expect(result).toHaveLength(2)
    expect(result[0]).toMatchObject({ taskKey: 'v2:6:task-2:5:run-2', status: 'running' })
    expect(result[1]).toMatchObject({ taskKey: 'v2:6:task-1:5:run-1', status: 'completed' })
    expect(taskBusScopeId('task-1', 'run-1')).toBe('task-1:run-1')
  })

  it('keeps task/run tuple identities distinct when either id contains a colon', () => {
    expect(taskBusTaskKey('a:b', 'c')).not.toBe(taskBusTaskKey('a', 'b:c'))
  })

  it('does not expose the task body or output in the projection', () => {
    const [projected] = buildTaskBusReadModel([record()])

    expect(projected).toMatchObject({ readOnly: true, taskId: 'task-1' })
    expect(projected).not.toHaveProperty('prompt')
    expect(projected).not.toHaveProperty('output')
  })

  it('defaults the feature flag off and keeps disabled results empty', () => {
    expect(isTaskBusReadModelEnabled({})).toBe(false)
    expect(isTaskBusReadModelEnabled({ ORCA_TASK_BUS_READ_MODEL: 'true' })).toBe(false)
    expect(isTaskBusReadModelEnabled({ ORCA_TASK_BUS_READ_MODEL: '1' })).toBe(true)
    expect(isTaskBusDispatchEnabled({})).toBe(false)
    expect(isTaskBusDispatchEnabled({ ORCA_TASK_BUS_DISPATCH: 'true' })).toBe(false)
    expect(isTaskBusDispatchEnabled({ ORCA_TASK_BUS_DISPATCH: '1' })).toBe(true)
    expect(createTaskBusListResult([record()], false)).toMatchObject({
      enabled: false,
      dispatchEnabled: false,
      source: 'studio-task-ledger',
      tasks: []
    })
  })

  it('reduces an execution handle to bounded runtime coordinates', () => {
    expect(
      executionRefFromHandle({
        schemaVersion: 1,
        authority: 'agent-studio',
        studioTaskId: 'task-1',
        correlationId: 'correlation-1',
        attemptId: 'attempt-1',
        runtimeId: 'runtime-1',
        workspaceId: 'workspace-1',
        worktreeId: 'worktree-1',
        terminalHandle: 'terminal-1',
        state: 'running',
        updatedAt: '2026-07-23T10:00:00.000Z'
      })
    ).toEqual({
      attemptId: 'attempt-1',
      runtimeId: 'runtime-1',
      transport: 'pty',
      terminalHandle: 'terminal-1',
      state: 'running'
    })
  })
})
