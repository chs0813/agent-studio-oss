import { vi } from 'vitest'
import { WorkflowDefinitionV2Schema } from '../../shared/agent-studio/workflow-v2-types'
import { buildEaselSourceVideoDefinition } from '../../shared/media/easel-source-video-definition'
import { easelVideoStages } from '../../shared/media/easel-source-video-pipeline'
import type { NativeChatQueueItem } from '../../shared/native-chat-message-queue'
import { workflowLaunchSource } from './n8n-workflow-launch.fixture'
import { convertStudioNativeLinearFlow } from './n8n-studio-flow-conversion'
import { freezeN8nWorkflowTasks } from './n8n-workflow-task-bindings'
import { N8nWorkflowLaunchSchema } from './n8n-workflow-launch-types'
import { N8nExecutionSnapshotSchema } from './n8n-execution-snapshot'
import { addN8nWorkflowTrigger } from './n8n-workflow-trigger'
import type { N8nNativeOutputReceipt } from '../../shared/workflow-n8n-execution-outputs'

export async function easelPrefixFixture(agent = 'codex') {
  const source = buildEaselSourceVideoDefinition(
    WorkflowDefinitionV2Schema.parse(workflowLaunchSource()),
    {
      sourceSha256: `sha256:${'a'.repeat(64)}`,
      stages: easelVideoStages.map((id) => ({
        id,
        title: id,
        prompt: `Read ${id}`,
        ...(id === 'design-table' || id === 'preview'
          ? {
              approvalAfter: {
                id: id === 'design-table' ? ('checkpoint-1' as const) : ('checkpoint-2' as const),
                prompt: 'Review actual materials'
              }
            }
          : {})
      }))
    }
  )
  const binding = {
    agent,
    managedAgentId: 'existing',
    sessionId: 'session',
    cwd: '/original',
    model: 'Auto'
  }
  const bridge = {
    connectionId: 'original-bridge',
    url: 'http://127.0.0.1:1234',
    credential: { id: 'credential', name: 'Bridge' }
  }
  const converted = convertStudioNativeLinearFlow(source, {
    url: bridge.url,
    engineConnectionId: 'engine',
    credential: { kind: 'credential', ...bridge.credential }
  })
  const tasks = await freezeN8nWorkflowTasks(converted.tasks, {
    workflowBinding: async () => binding
  })
  const sourceLaunch = N8nWorkflowLaunchSchema.parse({
    workflowRunId: 'original-run',
    intentId: 'original-run',
    correlationId: 'correlation',
    createdAt: '2026-10-14T00:00:00.000Z',
    connectionId: '00000000-0000-4000-8000-000000000001',
    engineConnectionId: 'engine',
    sourceHash: `sha256:${'b'.repeat(64)}`,
    sourcePlanHash: converted.sourcePlanHash,
    bridge,
    webhookPath: 'studio-automation-workflow-original',
    nodeId: tasks[0]!.nodeId,
    prompt: tasks[0]!.prompt,
    binding,
    tasks,
    creationRequestedAt: '2026-10-14T00:00:01.000Z',
    engineWorkflow: { workflowId: 'flow', versionId: 'version' },
    triggerRequestedAt: '2026-10-14T00:00:02.000Z',
    executionId: '14'
  })
  addN8nWorkflowTrigger(
    converted.draft,
    { kind: 'credential', ...bridge.credential },
    sourceLaunch.webhookPath
  )
  const identity = {
    executionId: '14',
    nodeId: 'ingest',
    requestId: 'first',
    managedAgentId: 'existing',
    engineConnectionId: 'engine'
  }
  const receipt: N8nNativeOutputReceipt = {
    executionId: '14',
    nodeId: 'ingest',
    queueItemId: 'queue',
    nativeTurnId: 'turn',
    resultRef: {
      schemaVersion: 1,
      refId: 'result',
      scope: { kind: 'task', id: 'queue' },
      kind: 'provider_message',
      provider: agent,
      ownerAgentId: 'existing',
      sessionId: 'session',
      messageId: 'message'
    },
    valueRefs: [],
    artifactRefs: []
  }
  const execution = N8nExecutionSnapshotSchema.parse({
    id: '14',
    workflowId: 'flow',
    workflowVersionId: 'version',
    status: 'error',
    mode: 'webhook',
    startedAt: null,
    stoppedAt: null,
    workflowData: { nodes: converted.draft.nodes },
    data: {
      resultData: {
        runData: {
          Start: [
            {
              data: {
                main: [
                  [
                    {
                      json: {
                        body: {
                          studioWorkflow: {
                            workflowRunId: 'original-run',
                            intentId: 'original-run'
                          }
                        }
                      }
                    }
                  ]
                ]
              }
            }
          ],
          'Native task identity': [{ data: { main: [[{ json: identity }]] } }],
          'Read native output': [{ data: { main: [[{ json: { output: receipt } }]] } }]
        }
      }
    }
  })
  const item: NativeChatQueueItem = {
    hostKey: 'local',
    binding,
    id: 'queue',
    idempotencyKey: 'original',
    text: tasks[0]!.prompt,
    status: 'completed',
    turnId: 'turn',
    createdAt: sourceLaunch.createdAt,
    updatedAt: sourceLaunch.createdAt
  }
  const readTask = vi.fn(async () => item)
  return {
    source,
    converted,
    tasks,
    sourceLaunch,
    execution,
    receipt,
    item,
    readTask,
    client: { getExecutionSnapshot: vi.fn(async () => execution) },
    resume: { sourceWorkflowRunId: 'original-run', resumeAtStage: 'transcribe' as const },
    engineConnectionId: 'engine',
    bridgeConnectionId: bridge.connectionId
  }
}
