import { z } from 'zod'
import type { N8nEngineApi } from '../../../../shared/workflow-n8n-engine-types'
import { WorkflowDefinitionV2Schema } from '../../../../shared/agent-studio/workflow-v2-types'
import type { EaselWorkflowSourcePipeline } from '../../../../shared/media/easel-publication-pipeline'
import { buildEaselPublicationDefinition } from '../../../../shared/media/easel-publication-definition'
import { buildEaselSourceVideoDefinition } from '../../../../shared/media/easel-source-video-definition'

export type WorkshopN8nApi = Pick<
  N8nEngineApi,
  'getStatus' | 'runs' | 'studioImports' | 'executions'
>

export const workshopN8nPointerSchema = z
  .object({
    connectionId: z.string().uuid(),
    engineConnectionId: z.string().min(1).max(256),
    workflowRunId: z.string().min(1).max(200),
    executionId: z.string().min(1).max(200).optional()
  })
  .strict()
export type WorkshopN8nPointer = z.infer<typeof workshopN8nPointerSchema>
type WorkshopTaskAgent = {
  id: string
  workspaceId: string
  displayName: string
  system?: string
}

/** Build a fixed-Agent source for the existing read-only compiler and n8n launch owner. */
export function workshopTaskDefinition(
  agent: WorkshopTaskAgent,
  prompt: string,
  sourcePipeline?: EaselWorkflowSourcePipeline
) {
  const now = new Date().toISOString()
  const workflowId = `easel-task-${crypto.randomUUID()}`
  const definition = WorkflowDefinitionV2Schema.parse({
    schemaVersion: 2,
    workflowId,
    version: 1,
    lifecycle: 'draft',
    title: `Easel · ${agent.displayName}`.slice(0, 200),
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    createdAt: now,
    updatedAt: now,
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      {
        id: 'production',
        type: 'agent_task',
        typeVersion: 1,
        title: 'Easel',
        config: {
          target: { mode: 'fixed_agent', agentId: agent.id },
          legacyWorkspaceId: agent.workspaceId,
          promptTemplate: prompt,
          bindings: {},
          output: { mode: 'reply_ref' },
          retryPolicy: { maxAttempts: 1, backoff: 'none' }
        }
      },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      {
        id: 'a',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'production', port: 'input' }
      },
      {
        id: 'b',
        source: { nodeId: 'production', port: 'result' },
        target: { nodeId: 'end', port: 'input' }
      }
    ]
  })
  if (!sourcePipeline) {
    return definition
  }
  return 'kind' in sourcePipeline
    ? buildEaselPublicationDefinition(definition, sourcePipeline)
    : buildEaselSourceVideoDefinition(definition, sourcePipeline)
}

export async function startWorkshopN8nTask(
  api: WorkshopN8nApi,
  agent: WorkshopTaskAgent,
  prompt: string,
  savePointer: (pointer: WorkshopN8nPointer) => void,
  sourcePipeline?: EaselWorkflowSourcePipeline
) {
  if (!api.runs || !api.studioImports || !api.executions) {
    throw new Error('scoped_n8n_consumer_unavailable')
  }
  const status = await api.getStatus()
  const connectionId = status.settings?.connectionId
  if (!connectionId) {
    throw new Error('easel_n8n_connection_required')
  }
  const definition = workshopTaskDefinition(agent, prompt, sourcePipeline)
  const text = JSON.stringify(definition)
  const preview = await api.studioImports.preview({ connectionId, text })
  const bytes = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  )
  const sourceHash = `sha256:${Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('')}`
  if (
    preview.connectionId !== connectionId ||
    preview.sourceHash !== sourceHash ||
    !preview.ready ||
    preview.agent?.id !== agent.id
  ) {
    throw new Error('easel_n8n_admission_unavailable')
  }
  const pointer = workshopN8nPointerSchema.parse({
    connectionId,
    engineConnectionId: preview.engineConnectionId,
    workflowRunId: `${definition.workflowId}-run`
  })
  // Save only a UI reference before dispatch. Native launch/journal remains the execution owner.
  savePointer(pointer)
  const launch = await api.runs.start({
    ...pointer,
    text,
    sourceHash,
    correlationId: `${definition.workflowId}-correlation`
  })
  assertLaunchScope(pointer, launch)
  return launch
}

function assertLaunchScope(pointer: WorkshopN8nPointer, launch: WorkshopN8nPointer) {
  if (
    launch.connectionId !== pointer.connectionId ||
    launch.engineConnectionId !== pointer.engineConnectionId ||
    launch.workflowRunId !== pointer.workflowRunId
  ) {
    throw new Error('saved_n8n_launch_scope_mismatch')
  }
}

/** Read/resume never starts or replays a task, including after an acknowledgement was lost. */
export async function readWorkshopN8nTask(api: WorkshopN8nApi, pointer: WorkshopN8nPointer) {
  if (!api.runs || !api.executions) {
    throw new Error('scoped_n8n_consumer_unavailable')
  }
  const launch = await api.runs.get({
    connectionId: pointer.connectionId,
    workflowRunId: pointer.workflowRunId
  })
  if (!launch) {
    return null
  }
  assertLaunchScope(pointer, launch)
  if (!launch.executionId) {
    return null
  }
  const executionId = pointer.executionId ?? launch.executionId
  const scope = { connectionId: pointer.connectionId, executionId }
  const controls = await api.executions.getControls(scope)
  if (
    controls.execution.id !== executionId ||
    (launch.engineWorkflow && controls.execution.workflowId !== launch.engineWorkflow.workflowId)
  ) {
    throw new Error('saved_n8n_control_scope_mismatch')
  }
  const outputs =
    controls.execution.status === 'success' || controls.businessApproval
      ? await api.executions.getOutputs(scope)
      : null
  // The main owner verifies retry lineage; cached stage receipts retain their original execution IDs.
  if (outputs && outputs.execution.id !== executionId) {
    throw new Error('saved_n8n_output_scope_mismatch')
  }
  return { launch, controls, outputs }
}

export type WorkshopN8nReadResult = Awaited<ReturnType<typeof readWorkshopN8nTask>>
