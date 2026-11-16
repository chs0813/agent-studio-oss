import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { ArtifactRef } from '../../shared/agent-studio/collaboration-kernel-types'
import {
  WORKFLOW_ARTIFACT_PATH_FIELD,
  WORKFLOW_ARTIFACT_PATH_SCHEMA_TAG
} from '../../shared/agent-studio/workflow-artifact-contract'
import type { JsonValue, WorkflowDefinitionV2 } from '../../shared/agent-studio/workflow-v2-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type {
  NativeSessionAdapter,
  NativeSessionBinding,
  NativeSessionEvent
} from '../../shared/native-session-adapter-types'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { OrchestrationDb } from '../runtime/orchestration/db'
import { WorkflowDataPlane } from '../workflow/workflow-data-plane'
import { LegacyNativeWorkflowFixture } from './legacy-native-workflow.fixture'
import { nativeWorkflowOutputPersistence } from '../workflow/native-workflow-output-persistence'
import { createBuiltinWorkflowNodeRegistry } from './workflow-node-registry'
import { WorkflowV2Compiler } from './workflow-v2-compiler'

const NOW = '2026-09-16T05:00:00.000Z'

describe('native workflow output materialization', () => {
  it('carries the explicit file source through compilation and native execution', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'studio-native-json-source-'))
    const value = { summary: 'Exact file output', artifactPath: 'report.json' }
    const bytes = JSON.stringify(value)
    writeFileSync(join(cwd, 'report.json'), bytes)
    const envelope = JSON.stringify({
      schemaVersion: 1,
      artifactPath: 'report.json',
      sha256: `sha256:${createHash('sha256').update(bytes).digest('hex')}`
    })
    const nativeFinal = `\`\`\`json\n${envelope}\n\`\`\``
    const resources = createResources({ text: nativeFinal, workspacePath: cwd })
    try {
      const run = await resources.authority.run(
        nativeRunInput({
          mode: 'structured',
          source: 'artifact_json',
          schema: {
            type: 'object',
            required: ['summary', 'artifactPath'],
            'x-agent-studio-artifact-path-field': 'artifactPath'
          }
        })
      )
      expect(run.status).toBe('completed')
      expect(run.nodes[0]?.valueRefs?.[0]?.value).toEqual(value)
      expect(run.nodes[0]?.artifactRefs?.[0]?.sha256).toBe(JSON.parse(envelope).sha256)
      expect(
        resources.dataPlane.readProviderResultMaterialization(run.nodes[0]!.resultRefs![0]!)
      ).toBe(nativeFinal)
    } finally {
      resources.close()
      rmSync(cwd, { recursive: true, force: true })
    }
  })
  it('preserves both declared content files through the existing authority and shared materializer', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'studio-workflow-content-files-'))
    writeFileSync(join(cwd, 'draft.md'), 'Draft')
    writeFileSync(join(cwd, 'metadata.json'), '{}')
    const resources = createResources({
      text: '{"artifactPaths":["draft.md","metadata.json"]}',
      workspacePath: cwd
    })
    try {
      const run = await resources.authority.run(
        nativeRunInput({
          mode: 'structured',
          schema: { type: 'object', 'x-agent-studio-artifact-paths-field': 'artifactPaths' }
        })
      )
      expect(run.status).toBe('completed')
      expect(run.nodes[0]?.artifactRefs?.map((reference) => reference.byteLength)).toEqual([5, 2])
    } finally {
      resources.close()
      rmSync(cwd, { recursive: true, force: true })
    }
  })

  it('stores one schema-checked structured value in the native terminal record', async () => {
    const resources = createResources({ text: '{"summary":"done","count":2}' })

    try {
      const run = await resources.authority.run(
        nativeRunInput({
          mode: 'structured',
          schema: {
            type: 'object',
            required: ['summary', 'count'],
            properties: {
              summary: { type: 'string' },
              count: { type: 'number' }
            }
          }
        })
      )

      expect(run).toMatchObject({
        status: 'completed',
        nodes: [
          {
            status: 'completed',
            valueRefs: [
              {
                kind: 'inline_json',
                scope: { kind: 'workflow', id: 'workflow-native-output-run' },
                schemaId: 'workflow.output.task',
                value: { summary: 'done', count: 2 }
              }
            ]
          }
        ]
      })
      const resultRef = run.nodes[0]!.resultRefs![0]!
      expect(resources.repository.getReference(resultRef.refId)).toEqual(resultRef)
      expect(resources.dataPlane.readProviderResultMaterialization(resultRef)).toBe(
        '{"summary":"done","count":2}'
      )
    } finally {
      resources.close()
    }
  })

  it('keeps artifact bodies provider-owned and persists verified reference metadata', async () => {
    const artifact = providerArtifact()
    const resources = createResources({ text: 'artifact ready', artifactRefs: [artifact] })

    try {
      const run = await resources.authority.run(nativeRunInput({ mode: 'reply_ref' }))
      const projected = run.nodes[0]!.artifactRefs![0]!

      expect(run.status).toBe('completed')
      expect(projected).toMatchObject({
        kind: 'provider_artifact',
        scope: { kind: 'task' },
        uri: artifact.uri,
        sha256: artifact.sha256
      })
      expect(projected.refId).toMatch(/^provider-artifact:[a-f0-9]{24}$/)
      expect(resources.repository.getReference(projected.refId)).toEqual(projected)
      expect(resources.repository.getArtifactMetadata(projected.refId)).toMatchObject({
        artifactId: projected.refId,
        scope: { kind: 'workflow', id: run.workflowRunId },
        uri: artifact.uri,
        sha256: artifact.sha256!.slice('sha256:'.length)
      })
    } finally {
      resources.close()
    }
  })

  it('materializes a shell-created file only when the structured output declares its path', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'studio-workflow-artifact-'))
    writeFileSync(join(cwd, 'result.txt'), 'handoff proof\n')
    const resources = createResources({ text: '{"artifactPath":"result.txt"}', workspacePath: cwd })

    try {
      const run = await resources.authority.run(nativeRunInput(declaredArtifactOutput()))
      const artifact = run.nodes[0]!.artifactRefs?.[0]
      expect(run.status).toBe('completed')
      expect(artifact).toMatchObject({
        kind: 'studio_file',
        scope: { kind: 'task' },
        byteLength: 14
      })
      expect(artifact?.uri).toMatch(/\/result\.txt$/)
      expect(resources.repository.getArtifactMetadata(artifact!.refId)).toMatchObject({
        uri: artifact!.uri
      })
    } finally {
      resources.close()
      rmSync(cwd, { recursive: true, force: true })
    }
  })

  it('fails the producer before approval when the declared file is absent', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'studio-workflow-artifact-'))
    const resources = createResources({
      text: '{"artifactPath":"missing.txt"}',
      workspacePath: cwd
    })

    try {
      const run = await resources.authority.run(nativeRunInput(declaredArtifactOutput()))
      expect(run).toMatchObject({
        status: 'failed',
        nodes: [{ status: 'failed', failureReason: 'workflow_declared_artifact_unavailable' }]
      })
    } finally {
      resources.close()
      rmSync(cwd, { recursive: true, force: true })
    }
  })

  it('fails after provider send when structured output violates its schema', async () => {
    const resources = createResources({ text: '{"summary":"missing count"}' })

    try {
      const run = await resources.authority.run(
        nativeRunInput({
          mode: 'structured',
          schema: { type: 'object', required: ['count'] }
        })
      )

      expect(run).toMatchObject({
        status: 'failed',
        nodes: [{ status: 'failed', failureReason: 'workflow_structured_output_schema_required' }]
      })
      expect(resources.sendWithReceipt).toHaveBeenCalledTimes(1)
    } finally {
      resources.close()
    }
  })

  it('projects terminal rows written before valueRefs existed', async () => {
    const resources = createResources({ text: 'legacy reply' })

    try {
      const run = await resources.authority.run(nativeRunInput({ mode: 'reply_ref' }))
      const taskId = run.nodes[0]!.taskId!
      const stored = JSON.parse(resources.db.getTask(taskId)!.result!) as Record<string, unknown>
      delete stored.valueRefs
      resources.db.db
        .prepare('UPDATE tasks SET result = ? WHERE id = ?')
        .run(JSON.stringify(stored), taskId)

      expect(resources.authority.get(run.workflowRunId)).toMatchObject({
        status: 'completed',
        nodes: [{ status: 'completed', resultRefs: run.nodes[0]!.resultRefs }]
      })
    } finally {
      resources.close()
    }
  })
})

function createResources(input: {
  text: string
  artifactRefs?: ArtifactRef[]
  workspacePath?: string
}) {
  const db = new OrchestrationDb(':memory:')
  const repository = new CollaborationKernelRepository(':memory:')
  const agents = agentRegistry(input.workspacePath)
  const dataPlane = new WorkflowDataPlane({ repository, agents, now: () => NOW })
  const harness = providerHarness(input)
  const authority = new LegacyNativeWorkflowFixture({
    orchestrationDb: db,
    agents,
    nativeSessionAdapters: new Map([['grok', harness.adapter]]),
    ...nativeWorkflowOutputPersistence({ repository, dataPlane }),
    now: () => new Date(NOW)
  })
  return {
    authority,
    db,
    dataPlane,
    repository,
    sendWithReceipt: harness.sendWithReceipt,
    close: () => {
      repository.close()
      db.close()
    }
  }
}

function providerHarness(input: { text: string; artifactRefs?: ArtifactRef[] }): {
  adapter: NativeSessionAdapter
  sendWithReceipt: ReturnType<typeof vi.fn>
} {
  const listeners = new Set<(event: NativeSessionEvent) => void>()
  const sendWithReceipt = vi.fn(async (binding: NativeSessionBinding) => {
    const message = {
      id: 'provider-output-message',
      role: 'assistant',
      blocks: [{ type: 'text', text: input.text }],
      timestamp: Date.parse(NOW),
      source: 'transcript',
      turnId: 'provider-output-turn'
    } as NativeChatMessage
    for (const listener of listeners) {
      listener({ binding, message, artifactRefs: input.artifactRefs })
    }
    return { turnId: 'provider-output-turn' }
  })
  const adapter = {
    capabilities: {},
    exactSessionTurn: true,
    sendWithReceipt,
    onEvent(listener: (event: NativeSessionEvent) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  } as unknown as NativeSessionAdapter
  return { adapter, sendWithReceipt }
}

function agentRegistry(workspacePath = '/tmp/workspace'): {
  getManagedAgentInstances(): ManagedAgentInstance[]
} {
  return {
    getManagedAgentInstances: () => [
      {
        id: 'agent-1',
        system: 'grok',
        displayName: 'Grok Agent',
        workspaceId: 'global-floating-terminal',
        workspacePath,
        createdAt: NOW,
        lastOpenedAt: NOW,
        tabId: 'tab-1',
        launchModel: 'agent-gateway-auto',
        providerSession: { key: 'conversation_id', id: 'provider-session-1' }
      }
    ]
  }
}

function declaredArtifactOutput() {
  return {
    mode: 'structured' as const,
    schema: {
      type: 'object',
      required: [WORKFLOW_ARTIFACT_PATH_FIELD],
      properties: { [WORKFLOW_ARTIFACT_PATH_FIELD]: { type: 'string' } },
      [WORKFLOW_ARTIFACT_PATH_SCHEMA_TAG]: WORKFLOW_ARTIFACT_PATH_FIELD
    }
  }
}

function nativeRunInput(output: {
  mode: 'reply_ref' | 'structured'
  source?: 'reply' | 'artifact_json'
  schema?: Record<string, JsonValue>
}) {
  const published = definition(output)
  const compiler = new WorkflowV2Compiler(createBuiltinWorkflowNodeRegistry())
  const plan = compiler.compile(published)
  return {
    request: {
      workflowId: published.workflowId,
      version: published.version,
      workflowRunId: 'workflow-native-output-run',
      correlationId: 'workflow-native-output-correlation',
      executionAuthority: 'native_orchestration' as const
    },
    published: { definition: published, planHash: plan.planHash, publishedAt: NOW },
    plan
  }
}

function definition(output: {
  mode: 'reply_ref' | 'structured'
  source?: 'reply' | 'artifact_json'
  schema?: Record<string, JsonValue>
}): WorkflowDefinitionV2 {
  return {
    schemaVersion: 2,
    workflowId: 'workflow-native-output',
    version: 1,
    lifecycle: 'published',
    title: 'Native output workflow',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      {
        id: 'task',
        type: 'agent_task',
        typeVersion: 1,
        title: 'Produce output',
        config: {
          target: { mode: 'fixed_agent', agentId: 'agent-1' },
          promptTemplate: 'Produce the requested output',
          bindings: {},
          output,
          retryPolicy: { maxAttempts: 1, backoff: 'none' },
          legacyWorkspaceId: 'global-floating-terminal'
        }
      },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      {
        id: 'start-task',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'task', port: 'input' }
      },
      {
        id: 'task-end',
        source: { nodeId: 'task', port: 'result' },
        target: { nodeId: 'end', port: 'input' }
      }
    ],
    createdAt: NOW,
    updatedAt: NOW
  }
}

function providerArtifact(): ArtifactRef {
  return {
    schemaVersion: 1,
    refId: 'provider-artifact:report',
    kind: 'provider_artifact',
    scope: { kind: 'system', id: 'provider-session-1' },
    uri: 'provider://grok/provider-session-1/report.json',
    mediaType: 'application/json',
    byteLength: 42,
    sha256: `sha256:${'a'.repeat(64)}`
  }
}
