import { afterEach, describe, expect, it } from 'vitest'
import { _resetTracerForTests, setActiveSink } from '../observability/tracer'
import { recordNativeWorkflowNodeDiagnostic } from './native-workflow-node-diagnostics'

afterEach(() => _resetTracerForTests())

describe('Workflow node diagnostics', () => {
  it('records a terminal status and duration without IDs, prompts or provider errors', () => {
    const records: unknown[] = []
    setActiveSink({ push: (record) => records.push(record), flush: () => {}, close: () => {} })
    recordNativeWorkflowNodeDiagnostic({
      getStatus: () => 'failed',
      workflowRunId: 'private-run',
      nodeId: 'private-node',
      targetAgentId: 'private-agent',
      providerBinding: { agent: 'claude', sessionId: 'private-session' },
      durationMs: 24.6
    })

    const serialized = JSON.stringify(records)
    expect(serialized).toContain('workflow.native_node_turn')
    expect(serialized).toContain('duration_ms')
    expect(serialized).toContain('25')
    expect(serialized).toContain('workflow_native_node_not_completed')
    expect(serialized).not.toContain('private-run')
    expect(serialized).not.toContain('private-node')
    expect(serialized).not.toContain('private-agent')
    expect(serialized).not.toContain('private-session')
  })

  it('never replaces a business result when diagnostic status lookup fails', () => {
    expect(() =>
      recordNativeWorkflowNodeDiagnostic({
        getStatus: () => {
          throw new Error('private provider text')
        },
        workflowRunId: 'private-run',
        nodeId: 'private-node',
        targetAgentId: 'private-agent',
        providerBinding: { agent: 'claude', sessionId: 'private-session' },
        durationMs: 1
      })
    ).not.toThrow()
  })
})
