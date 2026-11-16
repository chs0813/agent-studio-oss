import type { WorkflowDefinitionV2 } from '../../shared/agent-studio/workflow-v2-types'
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { buildEaselSourceVideoDefinition } from '../../shared/media/easel-source-video-definition'
import { easelVideoStages } from '../../shared/media/easel-source-video-pipeline'
import { createWorkflowLaunchFixtureProvider } from './n8n-workflow-launch-provider.fixture'
import { expect } from 'vitest'

export function easelSequenceFixture(directory: string) {
  const source = buildEaselSourceVideoDefinition(studioSequenceSource(), {
    sourceSha256: `sha256:${'a'.repeat(64)}`,
    stages: easelVideoStages.map((id) => ({
      id,
      title: id,
      prompt: `Read ${id}`,
      ...(id === 'design-table' || id === 'preview'
        ? {
            approvalAfter: {
              id: id === 'design-table' ? ('checkpoint-1' as const) : ('checkpoint-2' as const),
              prompt: id === 'design-table' ? 'approve-design' : 'approve-preview'
            }
          }
        : {})
    }))
  })
  let stageIndex = 0
  const provider = createWorkflowLaunchFixtureProvider(directory, async (prompt) => {
    const stage = easelVideoStages[stageIndex]!
    expect(prompt).toContain(`Read ${stage}\n`)
    if (stageIndex > 0) {
      const receipts = JSON.parse(prompt.split('\n').find((line) => line.startsWith('[{'))!)
      expect(receipts.map((receipt: { nodeId: string }) => receipt.nodeId)).toEqual(
        easelVideoStages.slice(0, stageIndex)
      )
      expect(prompt).toContain(`outputs/${source.workflowId}/ingest/stage-report.json`)
    }
    const artifactPath = `outputs/${source.workflowId}/${stage}/stage-report.json`
    const bytes = JSON.stringify({
      stage,
      status: 'completed',
      title: stage,
      body: 'Synthetic engineering fixture; no media or model acceptance.',
      artifactPath,
      artifactPaths: [artifactPath]
    })
    await mkdir(dirname(join(directory, artifactPath)), { recursive: true })
    await writeFile(join(directory, artifactPath), bytes)
    stageIndex++
    return JSON.stringify({
      schemaVersion: 1,
      artifactPath,
      sha256: `sha256:${createHash('sha256').update(bytes).digest('hex')}`
    })
  })
  return { source, provider }
}

export function studioSequenceSource(): WorkflowDefinitionV2 {
  const task = (id: string): WorkflowDefinitionV2['nodes'][number] => ({
    id,
    type: 'agent_task',
    typeVersion: 1,
    title: id,
    config: {
      target: { mode: 'fixed_agent', agentId: 'existing' },
      legacyWorkspaceId: 'workspace',
      promptTemplate: `Read the saved ${id} stage materials.`,
      bindings: {},
      output: { mode: 'reply_ref' },
      retryPolicy: { maxAttempts: 1, backoff: 'none' }
    }
  })
  const approval = (id: string): WorkflowDefinitionV2['nodes'][number] => ({
    id,
    type: 'approval',
    typeVersion: 1,
    title: id,
    config: { prompt: `Human confirmation required: ${id}` }
  })
  const nodes: WorkflowDefinitionV2['nodes'] = [
    { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
    task('design-table'),
    approval('approve-design'),
    task('preview'),
    approval('approve-preview'),
    task('deliver'),
    { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
  ]
  return {
    schemaVersion: 2,
    workflowId: 'source-sequence',
    version: 1,
    lifecycle: 'draft',
    title: 'Source sequence',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    createdAt: '2026-10-13T00:00:00.000Z',
    updatedAt: '2026-10-13T00:00:00.000Z',
    nodes,
    edges: nodes.slice(0, -1).map((node, index) => ({
      id: `edge-${index}`,
      source: {
        nodeId: node.id,
        port: node.type === 'start' ? 'output' : node.type === 'approval' ? 'approved' : 'result'
      },
      target: { nodeId: nodes[index + 1]!.id, port: 'input' }
    }))
  }
}
