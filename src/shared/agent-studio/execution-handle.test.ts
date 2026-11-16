import { describe, expect, it } from 'vitest'
import {
  AGENT_STUDIO_EXECUTION_OWNERS,
  AgentStudioExecutionHandleSchema,
  isAgentStudioExecutionHandle,
  parseAgentStudioExecutionHandle
} from './execution-handle'

function validHandle(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    authority: 'agent-studio',
    studioTaskId: 'task-1',
    correlationId: 'corr-1',
    attemptId: 'attempt-1',
    runtimeId: 'runtime-1',
    workspaceId: 'workspace-1',
    worktreeId: 'worktree-1',
    terminalHandle: 'terminal-1',
    dispatchId: 'dispatch-1',
    outputCursor: 12,
    state: 'running',
    updatedAt: '2026-07-19T04:20:00.000Z'
  }
}

describe('AgentStudioExecutionHandle', () => {
  it('accepts a bounded Studio task to Orca execution reference', () => {
    expect(parseAgentStudioExecutionHandle(validHandle())).toMatchObject({
      authority: 'agent-studio',
      studioTaskId: 'task-1',
      terminalHandle: 'terminal-1',
      outputCursor: 12
    })
  })

  it('keeps Studio as task authority and Orca as execution authority', () => {
    expect(AGENT_STUDIO_EXECUTION_OWNERS.task).toBe('agent-studio')
    expect(AGENT_STUDIO_EXECUTION_OWNERS.workflow).toBe('agent-studio')
    expect(AGENT_STUDIO_EXECUTION_OWNERS.runtime).toBe('orca')
    expect(AGENT_STUDIO_EXECUTION_OWNERS.terminal).toBe('orca')
    expect(AGENT_STUDIO_EXECUTION_OWNERS.modelRouting).toBe('agent-gateway')
  })

  it('rejects a non-Studio task authority', () => {
    expect(
      AgentStudioExecutionHandleSchema.safeParse({ ...validHandle(), authority: 'orca' }).success
    ).toBe(false)
  })

  it('rejects transcript, environment and credential payloads', () => {
    for (const forbidden of ['rawTranscript', 'environment', 'credential']) {
      expect(
        AgentStudioExecutionHandleSchema.safeParse({
          ...validHandle(),
          [forbidden]: 'must-not-cross-the-bridge'
        }).success
      ).toBe(false)
    }
  })

  it('rejects invalid cursors and overlong identifiers', () => {
    expect(isAgentStudioExecutionHandle({ ...validHandle(), outputCursor: -1 })).toBe(false)
    expect(isAgentStudioExecutionHandle({ ...validHandle(), studioTaskId: 'x'.repeat(201) })).toBe(
      false
    )
  })
})
