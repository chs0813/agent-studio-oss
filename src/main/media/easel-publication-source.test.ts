import { expect, it } from 'vitest'
import { WorkflowDefinitionV2Schema } from '../../shared/agent-studio/workflow-v2-types'
import { buildEaselPublicationDefinition } from '../../shared/media/easel-publication-definition'
import { easelPublicationPipelineSchema } from '../../shared/media/easel-publication-pipeline'
import { workflowLaunchSource } from '../workflow-n8n/n8n-workflow-launch.fixture'
import { convertStudioNativeLinearFlow } from '../workflow-n8n/n8n-studio-flow-conversion'

function pipeline() {
  return easelPublicationPipelineSchema.parse({
    kind: 'platform-publication',
    sourceSha256: `sha256:${'a'.repeat(64)}`,
    stages: [
      {
        id: 'prepare-publication',
        title: 'Prepare',
        prompt: 'Prepare actual content',
        approvalAfter: { id: 'confirm-publication', prompt: 'Confirm actual account and content' }
      },
      { id: 'publish', title: 'Publish', prompt: 'Submit confirmed content once' },
      { id: 'readback', title: 'Readback', prompt: 'Verify platform results independently' }
    ]
  })
}

it('compiles publication into existing n8n tasks with human approval before one submission attempt', () => {
  const source = buildEaselPublicationDefinition(
    WorkflowDefinitionV2Schema.parse(
      workflowLaunchSource({ agentId: 'existing', prompt: 'Resources', workspaceId: 'workspace' })
    ),
    pipeline()
  )
  expect(source.nodes.map((node) => node.id)).toEqual([
    'start',
    'prepare-publication',
    'confirm-publication',
    'publish',
    'readback',
    'end'
  ])
  expect(source.edges.find((edge) => edge.source.nodeId === 'confirm-publication')).toMatchObject({
    source: { port: 'approved' },
    target: { nodeId: 'publish' }
  })
  for (const task of source.nodes.filter((node) => node.type === 'agent_task')) {
    expect(task.config).toMatchObject({
      target: { mode: 'fixed_agent', agentId: 'existing' },
      retryPolicy: { maxAttempts: 1, backoff: 'none' },
      output: { source: 'artifact_json' }
    })
  }
  const converted = convertStudioNativeLinearFlow(source, {
    url: 'http://127.0.0.1:1234',
    engineConnectionId: 'original-engine',
    credential: { kind: 'credential', id: 'bridge', name: 'Bridge' }
  })
  expect(converted.tasks).toHaveLength(3)
  expect(
    converted.draft.nodes.some(
      (node) => node.type === 'n8n-nodes-base.wait' && node.name.endsWith('Human approval')
    )
  ).toBe(true)
})

it('rejects missing confirmation, reordering, and confirmation after submission', () => {
  const missing = pipeline()
  delete missing.stages[0]!.approvalAfter
  expect(easelPublicationPipelineSchema.safeParse(missing).success).toBe(false)
  const reordered = pipeline()
  reordered.stages.reverse()
  expect(easelPublicationPipelineSchema.safeParse(reordered).success).toBe(false)
  const late = pipeline()
  late.stages[1]!.approvalAfter = late.stages[0]!.approvalAfter
  expect(easelPublicationPipelineSchema.safeParse(late).success).toBe(false)
})
