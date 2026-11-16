import { describe, expect, it } from 'vitest'
import type { TaskBusReadModel } from '../../../../shared/agent-studio/task-bus-types'
import type { WorkflowNodeRun } from '../../../../shared/agent-studio/workflow-types'
import type { ManagedAgentInstance } from '../sessions/managed-agent-registry'
import { resolveWorkflowRunEvidence } from './workflow-run-evidence'

const taskKey = 'task-1:run-1'
const resultRef = {
  schemaVersion: 1 as const,
  refId: 'result-1',
  scope: { kind: 'task' as const, id: taskKey },
  kind: 'provider_message' as const,
  provider: 'codex',
  sessionId: 'session-1',
  messageId: 'message-1',
  ownerAgentId: 'agent-1'
}
const artifactRef = {
  schemaVersion: 1 as const,
  refId: 'artifact-1',
  scope: { kind: 'task' as const, id: taskKey },
  kind: 'studio_file' as const,
  uri: 'file:///workspace/out/report.txt',
  mediaType: 'text/plain',
  sha256: `sha256:${'a'.repeat(64)}` as const
}
const agent: ManagedAgentInstance = {
  id: 'agent-1',
  system: 'codex',
  displayName: 'Codex Reviewer',
  workspaceId: 'workspace-1',
  workspacePath: '/workspace',
  createdAt: '2026-09-06T00:00:00.000Z',
  lastOpenedAt: null,
  tabId: 'tab-1',
  providerSession: { key: 'session_id', id: 'session-1' }
}
const node: WorkflowNodeRun = {
  nodeId: 'node-1',
  kind: 'task',
  status: 'completed',
  attempts: 1,
  taskId: 'task-1',
  runId: 'run-1',
  resultRefs: [resultRef],
  artifactRefs: [artifactRef],
  updatedAt: '2026-09-06T00:00:00.000Z'
}
const receipt: TaskBusReadModel = {
  taskKey,
  taskId: 'task-1',
  runId: 'run-1',
  correlationId: 'correlation-1',
  causationId: undefined,
  idempotencyKey: 'idempotency-1',
  workspaceId: 'workspace-1',
  targetAgentId: 'agent-1',
  title: 'Task',
  status: 'completed',
  lease: undefined,
  execution: {
    attemptId: 'attempt-1',
    runtimeId: 'runtime-1',
    transport: 'native_session',
    nativeSessionRef: 'native-session-1',
    nativeTurnRef: 'native-turn-1',
    state: 'terminal'
  },
  resultRefs: [resultRef],
  artifactRefs: [artifactRef],
  valueRefs: undefined,
  blockedReason: undefined,
  blockedDiagnostic: undefined,
  updatedAt: '2026-09-06T00:00:00.000Z',
  readOnly: true
}

describe('resolveWorkflowRunEvidence', () => {
  it('exposes only refs consumed by the exact Agent, task scope, session, and workspace', () => {
    const evidence = resolveWorkflowRunEvidence({ node, receipt, agents: [agent] })

    expect(evidence.agentAvailability).toBe('available')
    expect(evidence.executionSession).toEqual({
      provider: 'codex',
      sessionId: 'session-1',
      nativeSessionRef: 'native-session-1'
    })
    expect(evidence.results[0]?.availability).toBe('available')
    expect(evidence.artifacts[0]).toMatchObject({
      availability: 'available',
      localPath: '/workspace/out/report.txt'
    })
  })

  it('uses the main-derived external scope instead of the internal Task Bus key', () => {
    const evidence = resolveWorkflowRunEvidence({
      node,
      receipt: {
        ...receipt,
        taskKey: 'v2:6:task-1:5:run-1',
        referenceScopeId: taskKey
      },
      agents: [agent]
    })

    expect(evidence.results[0]?.availability).toBe('available')
    expect(evidence.artifacts[0]?.availability).toBe('available')
  })

  it('fails closed when the Workflow node did not consume the terminal ref', () => {
    const evidence = resolveWorkflowRunEvidence({
      node: { ...node, resultRefs: [], artifactRefs: [] },
      receipt,
      agents: [agent]
    })

    expect(evidence.results[0]?.availability).toBe('not_consumed')
    expect(evidence.artifacts[0]?.availability).toBe('not_consumed')
  })

  it('rejects a provider identity mismatch and a file outside the Agent workspace', () => {
    const mismatchedResult = { ...resultRef, sessionId: 'other-session' }
    const outsideArtifact = { ...artifactRef, uri: 'file:///other/report.txt' }
    const evidence = resolveWorkflowRunEvidence({
      node: { ...node, resultRefs: [mismatchedResult], artifactRefs: [outsideArtifact] },
      receipt: {
        ...receipt,
        resultRefs: [mismatchedResult],
        artifactRefs: [outsideArtifact]
      },
      agents: [agent]
    })

    expect(evidence.results[0]?.availability).toBe('identity_mismatch')
    expect(evidence.executionSession).toBeNull()
    expect(evidence.artifacts[0]?.availability).toBe('outside_workspace')
  })

  it('rejects refs whose declared task scope does not match the receipt', () => {
    const wrongScopeResult = { ...resultRef, scope: { kind: 'task' as const, id: 'other-task' } }
    const wrongScopeArtifact = {
      ...artifactRef,
      scope: { kind: 'task' as const, id: 'other-task' }
    }
    const evidence = resolveWorkflowRunEvidence({
      node: {
        ...node,
        resultRefs: [wrongScopeResult],
        artifactRefs: [wrongScopeArtifact]
      },
      receipt: {
        ...receipt,
        resultRefs: [wrongScopeResult],
        artifactRefs: [wrongScopeArtifact]
      },
      agents: [agent]
    })

    expect(evidence.results[0]?.availability).toBe('scope_mismatch')
    expect(evidence.artifacts[0]?.availability).toBe('scope_mismatch')
  })

  it('does not retarget evidence when the responsible Agent was deleted', () => {
    const evidence = resolveWorkflowRunEvidence({ node, receipt, agents: [] })

    expect(evidence.agentAvailability).toBe('missing_agent')
    expect(evidence.executionSession).toBeNull()
    expect(evidence.results[0]?.availability).toBe('missing_agent')
    expect(evidence.artifacts[0]?.availability).toBe('missing_agent')
  })
})
