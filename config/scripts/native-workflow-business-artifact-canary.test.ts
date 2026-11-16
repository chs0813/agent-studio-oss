import { createHash } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'
import { WorkflowDataPlane } from '../../src/main/workflow/workflow-data-plane'
import { resolveNodeOutputValues } from '../../src/main/workflow/workflow-data-plane-resolvers'
import { WorkflowV2Compiler } from '../../src/main/workflow-v2/workflow-v2-compiler'
import { createBuiltinWorkflowNodeRegistry } from '../../src/main/workflow-v2/workflow-node-registry'
import type {
  ArtifactRef,
  ValueRef
} from '../../src/shared/agent-studio/collaboration-kernel-types'
import type { WorkflowRunRecord } from '../../src/shared/agent-studio/workflow-types'
import {
  ARTIFACT_PORT_REGISTRY_BLOCKER,
  BusinessArtifactReceiptSchema,
  businessArtifactCanaryReadiness,
  dynamicArtifactBusinessDefinition
} from './native-workflow-business-artifact-canary-support'

const NOW = '2026-09-22T12:00:00.000Z'
const ARTIFACT_TEXT = 'artifact-ok\n'
const SHA256 = createHash('sha256').update(ARTIFACT_TEXT).digest('hex')
let artifactDirectory: string

beforeEach(() => {
  artifactDirectory = realpathSync(mkdtempSync(join(tmpdir(), 'workflow-business-artifact-')))
  writeFileSync(join(artifactDirectory, 'artifact.txt'), ARTIFACT_TEXT)
})

afterEach(() => {
  rmSync(artifactDirectory, { recursive: true, force: true })
})

function artifactReference(): ArtifactRef {
  return {
    schemaVersion: 1,
    refId: 'artifact-runtime-id',
    kind: 'studio_file',
    scope: { kind: 'task', id: 'task-produce:run-produce' },
    uri: pathToFileURL(join(artifactDirectory, 'artifact.txt')).href,
    mediaType: 'text/plain',
    byteLength: Buffer.byteLength(ARTIFACT_TEXT),
    sha256: `sha256:${SHA256}`
  }
}

function runRecord(artifact: ArtifactRef, valueRefs?: ValueRef[]): WorkflowRunRecord {
  return {
    schemaVersion: 1,
    workflowRunId: 'workflow-business-run',
    correlationId: 'workflow-business-correlation',
    definitionVersion: 1,
    executionPlanHash: `sha256:${'b'.repeat(64)}`,
    executionAuthority: 'native_orchestration',
    status: 'running',
    definition: {
      schemaVersion: 1,
      workflowId: 'workflow-business',
      title: 'Workflow business artifact',
      nodes: [
        {
          id: 'produce',
          kind: 'task',
          title: 'Produce',
          dependsOn: [],
          task: {
            workspaceId: 'global-floating-terminal',
            targetAgentId: 'agent-1',
            prompt: 'Create artifact',
            maxAttempts: 1
          }
        },
        {
          id: 'consume',
          kind: 'task',
          title: 'Consume',
          dependsOn: ['produce'],
          task: {
            workspaceId: 'global-floating-terminal',
            targetAgentId: 'agent-1',
            prompt: 'Consume {{artifact}}',
            bindings: {
              artifact: { kind: 'node_output', nodeId: 'produce', port: 'artifact' }
            },
            maxAttempts: 1
          }
        }
      ]
    },
    nodes: [
      {
        nodeId: 'produce',
        kind: 'task',
        status: 'completed',
        attempts: 1,
        taskId: 'task-produce',
        runId: 'run-produce',
        artifactRefs: [artifact],
        ...(valueRefs ? { valueRefs } : {}),
        updatedAt: NOW
      },
      {
        nodeId: 'consume',
        kind: 'task',
        status: 'pending',
        attempts: 0,
        updatedAt: NOW
      }
    ],
    updatedAt: NOW
  }
}

describe('native workflow business artifact canary', () => {
  it('compiles the agent task -> approval -> consumer graph without predicting artifact identity', () => {
    const definition = dynamicArtifactBusinessDefinition({
      agentId: 'codex-agent',
      token: 'R5_TOKEN',
      now: NOW
    })

    const plan = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry()).compile(definition)

    expect(plan.nodes.map((node) => [node.id, node.type])).toEqual([
      ['start', 'start'],
      ['produce', 'agent_task'],
      ['approve', 'approval'],
      ['consume', 'agent_task'],
      ['end', 'end']
    ])
    expect(plan.edges).toHaveLength(4)
  })

  it('resolves the producer artifacts port from the durable registry', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    const plane = new WorkflowDataPlane({
      repository,
      agents: { getManagedAgentInstances: () => [] },
      now: () => NOW
    })
    const artifact = artifactReference()
    try {
      plane.materializeArtifacts({
        run: { workflowRunId: 'workflow-business-run' },
        record: {
          taskId: 'task-produce',
          runId: 'run-produce',
          attempts: 1,
          artifactRefs: [artifact],
          updatedAt: NOW
        }
      })
      const run = runRecord(artifact)
      const prompt = await plane.resolvePrompt({
        run,
        task: {
          workspaceId: 'global-floating-terminal',
          targetAgentId: 'agent-1',
          prompt: 'Consume {{artifact}}',
          bindings: {
            artifact: { kind: 'node_output', nodeId: 'produce', port: 'artifacts' }
          },
          maxAttempts: 1
        }
      })

      expect(prompt).toContain(`"artifactId":"${artifact.refId}"`)
      expect(prompt).toContain(`"sha256":"${SHA256}"`)
      expect(prompt).toContain(artifact.uri)
    } finally {
      repository.close()
    }
  })

  it('rejects an undeclared node output selector', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    const plane = new WorkflowDataPlane({
      repository,
      agents: { getManagedAgentInstances: () => [] },
      now: () => NOW
    })
    const artifact = artifactReference()
    try {
      await expect(
        plane.resolvePrompt({
          run: runRecord(artifact),
          task: {
            workspaceId: 'global-floating-terminal',
            targetAgentId: 'agent-1',
            prompt: 'Consume {{artifact}}',
            bindings: {
              artifact: { kind: 'node_output', nodeId: 'produce', port: 'not-an-output' }
            },
            maxAttempts: 1
          }
        })
      ).rejects.toThrow('workflow_node_output_port_unsupported')
    } finally {
      repository.close()
    }
  })

  it('keeps result and artifacts selectors distinct when both values exist', async () => {
    const repository = new CollaborationKernelRepository(':memory:')
    const artifact = artifactReference()
    const value: ValueRef = {
      schemaVersion: 1,
      refId: 'workflow-output-value',
      kind: 'inline_json',
      scope: { kind: 'task', id: 'task-produce:run-produce' },
      value: { created: true }
    }
    try {
      const run = runRecord(artifact, [value])
      await expect(
        resolveNodeOutputValues(run.nodes[0]!, run, {
          repository,
          agents: { getManagedAgentInstances: () => [] },
          now: () => NOW
        })
      ).resolves.toEqual({ created: true })
      await expect(
        resolveNodeOutputValues(
          run.nodes[0]!,
          run,
          {
            repository,
            agents: { getManagedAgentInstances: () => [] },
            now: () => NOW
          },
          'artifacts'
        )
      ).rejects.toThrow('workflow_artifact_not_found')
    } finally {
      repository.close()
    }
  })

  it('remains fail-closed without starting a provider', () => {
    const report = businessArtifactCanaryReadiness()
    expect(report.providerRequests).toBe(0)
    expect(report.executionMode).toBe('live-explicit')
    const descriptor = createBuiltinWorkflowNodeRegistry().get('agent_task', 1)
    const portRegistered =
      descriptor?.outputPorts.some(
        (port) => port.id === 'artifacts' && port.dataType === 'reference' && port.multiple === true
      ) ?? false
    expect(report.ready).toBe(portRegistered)
    expect(report.blockers).toEqual(portRegistered ? [] : [ARTIFACT_PORT_REGISTRY_BLOCKER])
    expect(report.missingContract?.type ?? null).toBe(
      portRegistered ? null : 'WorkflowNodeDescriptor.outputPorts'
    )
  })

  it('requires cleanup, zero legacy dispatch, matching token and durable metadata in receipts', () => {
    const artifact = artifactReference()
    const valid = {
      status: 'passed',
      token: 'R5_TOKEN',
      workflowRunId: 'workflow-run-r5',
      nativeRunId: 'run-r5',
      providerSessionId: 'session-r5',
      firstDrive: { dispatched: ['produce'], passes: 2 },
      secondDrive: { dispatched: ['consume'], passes: 2 },
      approval: { nodeId: 'approve', actorId: 'studio:canary-operator' },
      artifact,
      durableMetadata: {
        schemaVersion: 1,
        artifactId: artifact.refId,
        scope: { kind: 'workflow', id: 'workflow-business-run' },
        uri: artifact.uri,
        mediaType: artifact.mediaType,
        byteLength: artifact.byteLength,
        sha256: SHA256,
        createdAt: NOW
      },
      consumerValue: { consumed: true, token: 'R5_TOKEN' },
      legacyDispatcher: { workerDispatches: 0, messages: 0 },
      providerExitVerified: true,
      receiptFile: '/tmp/native-workflow-business-artifact-receipt.json'
    } as const

    expect(BusinessArtifactReceiptSchema.parse(valid).token).toBe('R5_TOKEN')
    expect(() =>
      BusinessArtifactReceiptSchema.parse({ ...valid, providerExitVerified: false })
    ).toThrow()
    expect(() =>
      BusinessArtifactReceiptSchema.parse({
        ...valid,
        legacyDispatcher: { workerDispatches: 1, messages: 0 }
      })
    ).toThrow()
    expect(() =>
      BusinessArtifactReceiptSchema.parse({
        ...valid,
        consumerValue: { consumed: true, token: 'WRONG' }
      })
    ).toThrow('business_artifact_receipt_token_mismatch')
  })
})
