import type { ResultRef } from '../../shared/agent-studio/collaboration-kernel-types'
import type {
  WorkflowNodeRun,
  WorkflowRunRecord,
  WorkflowTaskSpec
} from '../../shared/agent-studio/workflow-types'

export const NOW = '2026-08-29T10:00:00.000+08:00'

export function resultRef(): ResultRef {
  return {
    schemaVersion: 1,
    refId: 'provider-result-1',
    kind: 'provider_message',
    scope: { kind: 'task', id: 'source-task:source-run' },
    provider: 'codex',
    sessionId: 'session-1',
    messageId: 'message-1',
    ownerAgentId: 'source-agent'
  }
}

export function sourceNode(): WorkflowNodeRun {
  return {
    nodeId: 'source',
    kind: 'task',
    status: 'completed',
    attempts: 1,
    taskId: 'source-task',
    runId: 'source-run',
    resultRefs: [resultRef()],
    artifactRefs: [],
    valueRefs: [],
    updatedAt: NOW
  }
}

export function downstreamNode(): WorkflowNodeRun {
  return {
    nodeId: 'downstream',
    kind: 'task',
    status: 'queued',
    attempts: 0,
    updatedAt: NOW
  }
}

export function runWith(nodes: WorkflowNodeRun[]): WorkflowRunRecord {
  return {
    schemaVersion: 1,
    workflowRunId: 'workflow-run-1',
    correlationId: 'workflow-correlation-1',
    status: 'running',
    definition: {
      schemaVersion: 1,
      workflowId: 'workflow-1',
      title: 'Workflow',
      nodes: nodes.map((node) => ({
        id: node.nodeId,
        kind: node.kind,
        title: node.nodeId,
        dependsOn: []
      }))
    },
    nodes,
    updatedAt: NOW
  }
}

export function agentTask(bindings: Record<string, unknown>): WorkflowTaskSpec {
  return {
    workspaceId: 'global-floating-terminal',
    targetAgentId: 'downstream-agent',
    prompt: 'Summarize {{answer}}',
    maxAttempts: 1,
    bindings,
    output: { mode: 'reply_ref' }
  }
}
