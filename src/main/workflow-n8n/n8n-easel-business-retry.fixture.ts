import { z } from 'zod'
import type { WorkflowTaskSpec } from '../../shared/agent-studio/workflow-types'
import { dirname } from 'node:path'
import { buildN8nNativeAgentWorkflow } from './n8n-native-task-workflow'
import { addN8nHumanApproval } from './n8n-human-approval'
import { addN8nWorkflowTrigger } from './n8n-workflow-trigger'

export const credential = {
  kind: 'credential' as const,
  id: 'easel-retry-fixture',
  name: 'Isolated Easel bridge'
}
export const reportPath = 'outputs/easel-task-real/preview/stage-report.json'
export const output: WorkflowTaskSpec['output'] = {
  mode: 'structured',
  source: 'artifact_json',
  schema: {
    type: 'object',
    required: ['stage', 'status', 'title', 'body', 'artifactPath', 'artifactPaths'],
    'x-agent-studio-artifact-path-field': 'artifactPath',
    'x-agent-studio-artifact-paths-field': 'artifactPaths',
    properties: {
      stage: { enum: ['preview'] },
      status: { enum: ['completed'] },
      title: { type: 'string' },
      body: { type: 'string' },
      artifactPath: { type: 'string', enum: [reportPath] },
      artifactPaths: { type: 'array', minItems: 1, items: { type: 'string' } }
    }
  }
}
const sourceBytes = Buffer.from('{ "input": "frozen real-engine fixture" }\n')
export const prompt = `Write ${dirname(reportPath)}\nsource_request_base64=${sourceBytes.toString('base64')}`

export function easelBusinessRetryDraft(bridge: string, managedAgentId: string) {
  const draft = buildN8nNativeAgentWorkflow({
    url: bridge,
    auth: credential,
    workflowId: 'pending',
    title: 'Easel business retry fixture',
    prompt,
    managedAgentId: managedAgentId,
    sourceNodeId: 'preview',
    nodeLabel: 'preview',
    output,
    engineConnectionId: 'fixture-engine'
  })
  const start = draft.nodes.find((entry) => entry.name === 'preview: Start')
  if (!start) {
    throw new Error('fixture_start_missing')
  }
  start.name = 'Start'
  draft.connections.Start = draft.connections['preview: Start']
  delete draft.connections['preview: Start']
  const wait = draft.nodes.find((entry) => entry.name === 'preview: Await native receipt')
  if (!wait) {
    throw new Error('fixture_wait_missing')
  }
  wait.parameters = { amount: 1, unit: 'seconds' }
  addN8nHumanApproval(draft, 'preview', `Review ${reportPath}`, 'preview')
  addN8nWorkflowTrigger(draft, credential, 'studio-automation-easel-retry-fixture')
  draft.connections['Workflow acknowledgement'] = {
    main: [[{ node: 'preview: Native task identity', type: 'main', index: 0 }]]
  }
  return draft
}

const failure = z.object({
  resultData: z.object({
    error: z
      .object({ message: z.string().optional(), description: z.string().optional() })
      .optional()
  })
})
export function easelRetryFailure(data: unknown) {
  return failure.parse(data).resultData.error
}
