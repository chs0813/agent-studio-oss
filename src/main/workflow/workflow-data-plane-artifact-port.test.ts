import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ArtifactRef } from '../../shared/agent-studio/collaboration-kernel-types'
import type {
  WorkflowNodeRun,
  WorkflowRunRecord,
  WorkflowTaskSpec
} from '../../shared/agent-studio/workflow-types'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { nativeLocalFileArtifactRef } from '../native-session/native-local-file-artifacts'
import { WorkflowDataPlane } from './workflow-data-plane'

const NOW = '2026-09-22T19:00:00.000+08:00'
const artifact: ArtifactRef = {
  schemaVersion: 1,
  refId: 'dynamic-artifact-ref',
  kind: 'provider_artifact',
  scope: { kind: 'task', id: 'source-task:source-run' },
  uri: 'file:///tmp/dynamic-report.json',
  mediaType: 'application/json',
  byteLength: 24,
  sha256: `sha256:${'a'.repeat(64)}`
}
const source: WorkflowNodeRun = {
  nodeId: 'source',
  kind: 'task',
  status: 'completed',
  attempts: 1,
  taskId: 'source-task',
  runId: 'source-run',
  resultRefs: [
    {
      schemaVersion: 1,
      refId: 'provider-result',
      kind: 'provider_message',
      scope: { kind: 'task', id: 'source-task:source-run' },
      provider: 'codex',
      sessionId: 'session',
      messageId: 'message',
      ownerAgentId: 'source-agent'
    }
  ],
  artifactRefs: [artifact],
  valueRefs: [],
  updatedAt: NOW
}
const run: WorkflowRunRecord = {
  schemaVersion: 1,
  workflowRunId: 'workflow-run',
  correlationId: 'correlation',
  status: 'running',
  executionAuthority: 'native_orchestration',
  definition: {
    schemaVersion: 1,
    workflowId: 'workflow',
    title: 'Artifact handoff',
    nodes: [
      { id: 'source', kind: 'task', title: 'Source', dependsOn: [] },
      { id: 'consumer', kind: 'task', title: 'Consumer', dependsOn: ['source'] }
    ]
  },
  nodes: [source],
  updatedAt: NOW
}
const consumer: WorkflowNodeRun = {
  nodeId: 'consumer',
  kind: 'task',
  status: 'queued',
  attempts: 0,
  updatedAt: NOW
}

function task(port: string): WorkflowTaskSpec {
  return {
    workspaceId: 'global-floating-terminal',
    targetAgentId: 'consumer-agent',
    prompt: 'Review {{artifact}}',
    maxAttempts: 1,
    bindings: { artifact: { kind: 'node_output', nodeId: 'source', port } },
    output: { mode: 'reply_ref' }
  }
}

describe('workflow dynamic artifact output port', () => {
  it('selects late-bound artifacts even when the producer also has a result reference', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    try {
      const plane = new WorkflowDataPlane({
        repository,
        agents: { getManagedAgentInstances: () => [] }
      })
      plane.materializeArtifacts({
        run,
        record: {
          taskId: 'source-task',
          runId: 'source-run',
          attempts: 1,
          artifactRefs: [artifact],
          updatedAt: NOW
        }
      })
      await expect(
        plane.resolvePrompt({ task: task('artifacts'), run, node: consumer })
      ).resolves.toContain('"artifactId":"dynamic-artifact-ref"')
    } finally {
      repository.close()
    }
  })

  it('fails closed when the selected producer emitted no artifacts', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    try {
      const plane = new WorkflowDataPlane({
        repository,
        agents: { getManagedAgentInstances: () => [] }
      })
      await expect(
        plane.resolvePrompt({
          task: task('artifacts'),
          run: { ...run, nodes: [{ ...source, artifactRefs: [] }] },
          node: consumer
        })
      ).rejects.toThrow('workflow_node_artifacts_empty')
    } finally {
      repository.close()
    }
  })

  it('refuses a local file changed after producer registration and before consumer dispatch', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'studio-artifact-handoff-'))
    const repository = new CollaborationKernelRepository(':memory:')
    try {
      writeFileSync(join(cwd, 'approved.txt'), 'approved\n')
      const reference = nativeLocalFileArtifactRef({
        binding: { agent: 'codex', sessionId: 'producer', cwd },
        rawPath: 'approved.txt',
        sourceId: 'source'
      })!
      const scoped = {
        ...reference,
        scope: { kind: 'task' as const, id: 'source-task:source-run' }
      }
      const localRun = {
        ...run,
        nodes: [{ ...source, artifactRefs: [scoped] }]
      }
      const plane = new WorkflowDataPlane({
        repository,
        agents: { getManagedAgentInstances: () => [] }
      })
      plane.materializeArtifacts({
        run: localRun,
        record: {
          taskId: 'source-task',
          runId: 'source-run',
          attempts: 1,
          artifactRefs: [scoped],
          updatedAt: NOW
        }
      })
      await expect(
        plane.resolvePrompt({ task: task('artifacts'), run: localRun, node: consumer })
      ).resolves.toContain('approved.txt')
      writeFileSync(join(cwd, 'approved.txt'), 'changed!\n')
      await expect(
        plane.resolvePrompt({ task: task('artifacts'), run: localRun, node: consumer })
      ).rejects.toThrow('workflow_artifact_file_changed')
    } finally {
      repository.close()
      rmSync(cwd, { recursive: true, force: true })
    }
  })
})
