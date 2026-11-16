import type { N8nWorkflowLaunch } from './n8n-workflow-launch-types'
import type { N8nExecutionSnapshot } from './n8n-execution-snapshot'
import { z } from 'zod'
import { businessApprovalRefAt, nativeIdentitiesFromExecution } from './n8n-execution-snapshot'
import { assertN8nWorkflowOrigin } from './n8n-workflow-trigger'
import { frozenN8nWorkflowTask } from './n8n-workflow-task-bindings'
import { N8nNativeOutputReceiptSchema } from '../../shared/workflow-n8n-execution-outputs'
import { N8nBusinessApprovalFeedbackSchema } from '../../shared/workflow-n8n-execution-controls'
import type { N8nEngineClient } from './n8n-engine-client'
import { assertN8nWorkflowRetryOrigin } from './n8n-workflow-retry-origin'
import { assertN8nExecutionLineage } from './n8n-workflow-execution-lineage'
import { isDeepStrictEqual } from 'node:util'

const inputReceipt = z.object({ output: N8nNativeOutputReceiptSchema })
const answer = z.object({
  body: N8nBusinessApprovalFeedbackSchema.extend({
    decision: z.enum(['approved', 'rejected', 'revise'])
  })
})

export const N8nReviewedStageContextSchema = z
  .object({
    gate: z.string().min(1),
    occurrence: z.number().int().positive(),
    approvalRef: z.string().min(1),
    decision: z.enum(['approved', 'rejected', 'revise']),
    notes: z.string().nullable(),
    receipt: N8nNativeOutputReceiptSchema
  })
  .strict()
export type N8nReviewedStageContext = z.infer<typeof N8nReviewedStageContextSchema>

/** Read the original Wait input, not a later HTTP read or a mutable file recertification. */
export function readN8nReviewedStageContext(
  launch: N8nWorkflowLaunch,
  execution: N8nExecutionSnapshot,
  nodeId: string,
  gate: string,
  index: number
) {
  assertN8nWorkflowOrigin(launch, execution)
  return reviewedContext(launch, execution, nodeId, gate, index)
}

export async function readN8nRetryReviewedStageContext(
  client: Pick<N8nEngineClient, 'getExecutionSnapshot'>,
  launch: N8nWorkflowLaunch,
  execution: N8nExecutionSnapshot,
  nodeId: string,
  gate: string,
  index: number
) {
  if (launch.executionId !== execution.id) {
    throw new Error('n8n_workflow_execution_mismatch')
  }
  await assertN8nWorkflowRetryOrigin(client, launch, execution)
  const frames = reviewedFrames(launch, execution, gate, index)
  const input = inputReceipt.safeParse(frames.previous?.data?.main?.[0]?.[0]?.json)
  if (!input.success) {
    throw new Error('n8n_reviewed_stage_unverifiable')
  }
  const ownerId = input.data.output.executionId
  if (ownerId === execution.id) {
    return reviewedContext(launch, execution, nodeId, gate, index)
  }
  await assertN8nExecutionLineage(
    { getExecution: (id) => client.getExecutionSnapshot(id) },
    execution,
    ownerId
  )
  const original = await client.getExecutionSnapshot(ownerId)
  await assertN8nWorkflowRetryOrigin(client, launch, original)
  if (!isDeepStrictEqual(frames, reviewedFrames(launch, original, gate, index))) {
    throw new Error('n8n_reviewed_stage_binding_mismatch')
  }
  return reviewedContext(launch, original, nodeId, gate, index)
}

function reviewedFrames(
  launch: N8nWorkflowLaunch,
  execution: N8nExecutionSnapshot,
  gate: string,
  index: number
) {
  const frame = execution.data?.resultData.runData?.[gate]?.[index]
  const source = frame?.source?.[0]
  const readName = gate.replace(/Human approval$/, 'Read native output')
  const read = execution.workflowData.nodes.find((node) => node.name === readName)
  if (
    frame?.source?.length !== 1 ||
    !source ||
    source.previousNode !== readName ||
    source.previousNodeOutput !== 0 ||
    !Number.isSafeInteger(source.previousNodeRun) ||
    source.previousNodeRun === undefined ||
    source.previousNodeRun < 0 ||
    read?.type !== 'n8n-nodes-base.httpRequest' ||
    read.parameters.method !== 'POST' ||
    read.parameters.url !== `${launch.bridge.url}/tasks/output` ||
    read.credentials?.httpHeaderAuth?.id !== launch.bridge.credential.id
  ) {
    throw new Error('n8n_reviewed_stage_source_unverifiable')
  }
  const previous = execution.data?.resultData.runData?.[readName]?.[source.previousNodeRun]
  return { frame, previous }
}

function reviewedContext(
  launch: N8nWorkflowLaunch,
  execution: N8nExecutionSnapshot,
  nodeId: string,
  gate: string,
  index: number
) {
  const task = frozenN8nWorkflowTask(launch, nodeId)
  const reference = businessApprovalRefAt(execution, gate, index)
  const { frame, previous } = reviewedFrames(launch, execution, gate, index)
  const parsedReceipt = inputReceipt.safeParse(previous?.data?.main?.[0]?.[0]?.json)
  const parsedAnswer = answer.safeParse(frame?.data?.main?.[0]?.[0]?.json)
  if (!task || !reference || !parsedReceipt.success || !parsedAnswer.success) {
    throw new Error('n8n_reviewed_stage_unverifiable')
  }
  const receipt = parsedReceipt.data.output
  const feedback = parsedAnswer.data.body
  const result = receipt.resultRef
  if (
    feedback.approvalRef !== reference ||
    receipt.executionId !== execution.id ||
    receipt.nodeId !== nodeId ||
    result.kind !== 'provider_message' ||
    result.ownerAgentId !== task.binding.managedAgentId ||
    result.provider !== task.binding.agent ||
    result.sessionId !== task.binding.sessionId ||
    !nativeIdentitiesFromExecution(execution).some(
      (identity) =>
        identity.executionId === execution.id &&
        identity.engineConnectionId === launch.engineConnectionId &&
        identity.nodeId === nodeId &&
        identity.managedAgentId === task.binding.managedAgentId
    )
  ) {
    throw new Error('n8n_reviewed_stage_binding_mismatch')
  }
  return structuredClone({
    gate,
    occurrence: index + 1,
    approvalRef: reference,
    decision: feedback.decision,
    notes: feedback.notes ?? null,
    receipt
  })
}
