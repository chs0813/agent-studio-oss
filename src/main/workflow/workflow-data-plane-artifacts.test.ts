import { describe, expect, it } from 'vitest'
import type { ArtifactRef } from '../../shared/agent-studio/collaboration-kernel-types'
import type { WorkflowRunRecord } from '../../shared/agent-studio/workflow-types'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import {
  taskBusAttemptScopeId,
  taskScopedArtifactRefs
} from '../task-bus/task-bus-native-event-refs'
import { WorkflowDataPlane } from './workflow-data-plane'
import {
  agentTask,
  downstreamNode,
  NOW,
  runWith,
  sourceNode
} from './workflow-data-plane-test-fixtures'

describe('WorkflowDataPlane artifact integrity', () => {
  it('resolves workflow-scoped artifact metadata without copying an artifact body', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    const sha256 = 'a'.repeat(64)
    try {
      repository.putArtifactMetadata({
        schemaVersion: 1,
        artifactId: 'artifact-1',
        scope: { kind: 'workflow', id: 'workflow-run-1' },
        uri: '/tmp/report.json',
        mediaType: 'application/json',
        byteLength: 42,
        sha256,
        createdAt: NOW
      })
      const plane = new WorkflowDataPlane({
        repository,
        agents: { getManagedAgentInstances: () => [] }
      })
      const task = agentTask({
        answer: { kind: 'artifact', artifactId: 'artifact-1', sha256 }
      })
      await expect(
        plane.resolvePrompt({
          task,
          run: runWith([]),
          node: {
            nodeId: 'consumer',
            kind: 'task',
            status: 'queued',
            attempts: 0,
            updatedAt: NOW
          }
        })
      ).resolves.toBe(
        `Summarize {"artifactId":"artifact-1","uri":"/tmp/report.json","mediaType":"application/json","byteLength":42,"sha256":"${sha256}"}`
      )

      await expect(
        plane.resolvePrompt({
          task: agentTask({
            answer: { kind: 'artifact', artifactId: 'artifact-1', sha256: 'b'.repeat(64) }
          }),
          run: runWith([]),
          node: {
            nodeId: 'consumer',
            kind: 'task',
            status: 'queued',
            attempts: 0,
            updatedAt: NOW
          }
        })
      ).rejects.toThrow('workflow_artifact_hash_conflict')
    } finally {
      repository.close()
    }
  })

  it('requires native artifact outputs to belong to the source task and workflow', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    const sha256 = 'd'.repeat(64)
    const artifact: ArtifactRef = {
      schemaVersion: 1,
      refId: 'native-artifact-1',
      kind: 'provider_artifact',
      scope: { kind: 'task', id: 'source-task:source-run' },
      uri: 'file:///tmp/native-report.json',
      mediaType: 'application/json',
      byteLength: 64,
      sha256: `sha256:${sha256}`
    }
    const run: WorkflowRunRecord = {
      ...runWith([{ ...sourceNode(), resultRefs: [], artifactRefs: [artifact] }]),
      executionAuthority: 'native_orchestration'
    }
    const plane = new WorkflowDataPlane({
      repository,
      agents: { getManagedAgentInstances: () => [] }
    })
    const task = agentTask({ answer: { kind: 'node_output', nodeId: 'source', port: 'result' } })

    try {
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
      await expect(plane.resolvePrompt({ task, run, node: downstreamNode() })).resolves.toContain(
        '"artifactId":"native-artifact-1"'
      )

      const foreignArtifact: ArtifactRef = {
        ...artifact,
        scope: { kind: 'task', id: 'another-task:another-run' }
      }
      const foreignRun: WorkflowRunRecord = {
        ...runWith([{ ...sourceNode(), resultRefs: [], artifactRefs: [foreignArtifact] }]),
        executionAuthority: 'native_orchestration'
      }
      await expect(
        plane.resolvePrompt({ task, run: foreignRun, node: downstreamNode() })
      ).rejects.toThrow('workflow_artifact_scope_mismatch')
    } finally {
      repository.close()
    }
  })

  it('rejects an artifact from a previous dispatch attempt', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    const priorArtifact: ArtifactRef = {
      schemaVersion: 1,
      refId: 'prior-attempt-artifact',
      kind: 'provider_artifact',
      scope: {
        kind: 'task',
        id: taskBusAttemptScopeId('source-task', 'source-run', 'dispatch-1')
      },
      uri: 'file:///tmp/native-report.json',
      mediaType: 'application/json',
      byteLength: 64,
      sha256: `sha256:${'d'.repeat(64)}`
    }
    const run: WorkflowRunRecord = {
      ...runWith([
        {
          ...sourceNode(),
          attempts: 2,
          dispatchId: 'dispatch-2',
          resultRefs: [],
          artifactRefs: [priorArtifact]
        }
      ]),
      executionAuthority: 'native_orchestration'
    }
    const plane = new WorkflowDataPlane({
      repository,
      agents: { getManagedAgentInstances: () => [] }
    })

    try {
      await expect(
        plane.resolvePrompt({
          task: agentTask({ answer: { kind: 'node_output', nodeId: 'source', port: 'result' } }),
          run,
          node: downstreamNode()
        })
      ).rejects.toThrow('workflow_artifact_scope_mismatch')
    } finally {
      repository.close()
    }
  })

  it('materializes a terminal task artifact event into workflow-scoped metadata', () => {
    const repository = new CollaborationKernelRepository(':memory:')
    const sha256 = 'c'.repeat(64)
    const artifact: ArtifactRef = {
      schemaVersion: 1,
      refId: 'provider-artifact-1',
      kind: 'provider_artifact',
      scope: { kind: 'task', id: 'source-task:source-run' },
      uri: 'file:///tmp/provider-report.json',
      mediaType: 'application/json',
      byteLength: 64,
      sha256: `sha256:${sha256}`
    }
    try {
      const plane = new WorkflowDataPlane({
        repository,
        agents: { getManagedAgentInstances: () => [] }
      })

      expect(
        plane.materializeArtifacts({
          run: runWith([]),
          record: {
            taskId: 'source-task',
            runId: 'source-run',
            attempts: 1,
            artifactRefs: [artifact],
            updatedAt: NOW
          }
        })
      ).toEqual([artifact])
      expect(repository.getReference(artifact.refId)).toEqual(artifact)
      expect(repository.getArtifactMetadata(artifact.refId)).toEqual({
        schemaVersion: 1,
        artifactId: artifact.refId,
        scope: { kind: 'workflow', id: 'workflow-run-1' },
        uri: artifact.uri,
        mediaType: artifact.mediaType,
        byteLength: artifact.byteLength,
        sha256,
        createdAt: NOW
      })
    } finally {
      repository.close()
    }
  })

  it('materializes artifacts under their current dispatch attempt identity', () => {
    const repository = new CollaborationKernelRepository(':memory:')
    const providerArtifact: ArtifactRef = {
      schemaVersion: 1,
      refId: 'provider-artifact-reused-across-attempts',
      kind: 'provider_artifact',
      scope: { kind: 'system', id: 'codex-session:thread-1' },
      uri: 'file:///tmp/provider-report.json',
      mediaType: 'application/json',
      byteLength: 64,
      sha256: `sha256:${'e'.repeat(64)}`
    }
    const currentArtifact = taskScopedArtifactRefs(
      { taskId: 'source-task', runId: 'source-run', dispatchId: 'dispatch-2' },
      [providerArtifact]
    )[0]!
    const priorArtifact = taskScopedArtifactRefs(
      { taskId: 'source-task', runId: 'source-run', dispatchId: 'dispatch-1' },
      [providerArtifact]
    )[0]!
    const plane = new WorkflowDataPlane({
      repository,
      agents: { getManagedAgentInstances: () => [] }
    })

    try {
      expect(
        plane.materializeArtifacts({
          run: runWith([]),
          record: {
            taskId: 'source-task',
            runId: 'source-run',
            dispatchId: 'dispatch-2',
            attempts: 2,
            artifactRefs: [currentArtifact],
            updatedAt: NOW
          }
        })
      ).toEqual([currentArtifact])
      expect(repository.getReference(currentArtifact.refId)).toEqual(currentArtifact)

      expect(() =>
        plane.materializeArtifacts({
          run: runWith([]),
          record: {
            taskId: 'source-task',
            runId: 'source-run',
            dispatchId: 'dispatch-2',
            attempts: 2,
            artifactRefs: [priorArtifact],
            updatedAt: NOW
          }
        })
      ).toThrow('workflow_artifact_scope_mismatch')
    } finally {
      repository.close()
    }
  })

  it('rejects an artifact event without a verified hash or with a foreign task scope', () => {
    const repository = new CollaborationKernelRepository(':memory:')
    try {
      const plane = new WorkflowDataPlane({
        repository,
        agents: { getManagedAgentInstances: () => [] }
      })
      const base: ArtifactRef = {
        schemaVersion: 1,
        refId: 'provider-artifact-2',
        kind: 'provider_artifact',
        scope: { kind: 'task', id: 'source-task:source-run' },
        uri: 'file:///tmp/provider-report.json',
        mediaType: 'application/json'
      }

      expect(() =>
        plane.materializeArtifacts({
          run: runWith([]),
          record: {
            taskId: 'source-task',
            runId: 'source-run',
            attempts: 1,
            artifactRefs: [base],
            updatedAt: NOW
          }
        })
      ).toThrow('workflow_artifact_hash_required')

      expect(() =>
        plane.materializeArtifacts({
          run: runWith([]),
          record: {
            taskId: 'source-task',
            runId: 'source-run',
            attempts: 1,
            artifactRefs: [
              {
                ...base,
                refId: 'provider-artifact-3',
                scope: { kind: 'task', id: 'other:run' },
                sha256: `sha256:${'d'.repeat(64)}`
              }
            ],
            updatedAt: NOW
          }
        })
      ).toThrow('workflow_artifact_scope_mismatch')
      expect(repository.getArtifactMetadata('provider-artifact-2')).toBeNull()
      expect(repository.getArtifactMetadata('provider-artifact-3')).toBeNull()
    } finally {
      repository.close()
    }
  })
})
