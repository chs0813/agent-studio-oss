import { z } from 'zod'
import { N8nExecutionSummarySchema } from '../../shared/workflow-n8n-engine-types'
import { isTerminalN8nExecution } from '../../shared/workflow-n8n-execution-controls'
import { isDeepStrictEqual } from 'node:util'
import { N8nFrozenNativeBindingSchema } from './n8n-frozen-native-binding'
import { N8nAutomationWebhookPathSchema } from './n8n-automation-trigger'
import {
  N8nEaselResumeSchema,
  type N8nWorkflowStartSchema,
  type N8nWorkflowLaunchRef
} from '../../shared/workflow-n8n-launch'
import { easelVideoStages } from '../../shared/media/easel-source-video-pipeline'
import { N8nNativeOutputReceiptSchema } from '../../shared/workflow-n8n-execution-outputs'
import { N8nReviewedStageContextSchema } from './n8n-reviewed-stage-context'
const id = z.string().trim().min(1).max(200)
const time = z.iso.datetime({ offset: true })
export const N8nWorkflowLaunchSchema = z
  .object({
    workflowRunId: id,
    intentId: id,
    correlationId: id,
    createdAt: time,
    connectionId: z.string().uuid(),
    engineConnectionId: id,
    sourceHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    sourcePlanHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    bridge: z
      .object({ connectionId: id, url: z.url(), credential: z.object({ id, name: id }).strict() })
      .strict(),
    webhookPath: N8nAutomationWebhookPathSchema,
    nodeId: id,
    binding: N8nFrozenNativeBindingSchema,
    prompt: z.string().min(1).max(256_000),
    inputReceipts: z.literal(1).optional(),
    easelResume: N8nEaselResumeSchema.optional(),
    reusedOutputs: z.array(N8nNativeOutputReceiptSchema).min(1).max(4).optional(),
    reusedApprovals: z.array(N8nReviewedStageContextSchema).length(1).optional(),
    tasks: z
      .array(
        z
          .object({
            nodeId: id,
            binding: N8nFrozenNativeBindingSchema,
            prompt: z.string().min(1).max(256_000)
          })
          .strict()
      )
      .min(2)
      .max(500)
      .optional(),
    creationRequestedAt: time.optional(),
    engineWorkflow: z.object({ workflowId: id, versionId: id }).strict().optional(),
    triggerRequestedAt: time.optional(),
    executionId: id.optional(),
    terminalExecution: N8nExecutionSummarySchema.refine(isTerminalN8nExecution).optional()
  })
  .strict()
  .refine(
    (launch) =>
      (!launch.engineWorkflow || !!launch.creationRequestedAt) &&
      (!launch.triggerRequestedAt || !!launch.engineWorkflow) &&
      (!launch.executionId || !!launch.triggerRequestedAt) &&
      !!launch.easelResume === !!launch.reusedOutputs &&
      (!launch.easelResume ||
        (launch.reusedOutputs?.length ===
          easelVideoStages.indexOf(launch.easelResume.resumeAtStage) &&
          launch.reusedOutputs?.every(
            (receipt, index) => receipt.nodeId === launch.tasks?.[index]?.nodeId
          ))) &&
      (launch.easelResume?.resumeAtStage === 'scaffold'
        ? launch.reusedApprovals?.length === 1 &&
          launch.reusedApprovals.every(
            (approval) =>
              approval.decision === 'approved' &&
              approval.receipt.nodeId === 'design-table' &&
              launch.reusedOutputs?.some((receipt) => isDeepStrictEqual(receipt, approval.receipt))
          )
        : !launch.reusedApprovals) &&
      (!launch.tasks ||
        (new Set(launch.tasks.map((task) => task.nodeId)).size === launch.tasks.length &&
          launch.tasks[0]?.nodeId === launch.nodeId &&
          launch.tasks[0]?.prompt === launch.prompt &&
          isDeepStrictEqual(launch.tasks[0]?.binding, launch.binding))),
    { message: 'n8n_workflow_launch_receipt_incomplete' }
  )
export type N8nWorkflowLaunch = z.infer<typeof N8nWorkflowLaunchSchema>

export function requiredN8nWorkflowLaunchRef(value: N8nWorkflowLaunchRef | null) {
  if (!value) {
    throw new Error('n8n_workflow_launch_missing')
  }
  return value
}

export function assertN8nWorkflowLaunchRequest(
  launch: N8nWorkflowLaunch,
  request: z.infer<typeof N8nWorkflowStartSchema>
) {
  if (
    launch.sourceHash !== request.sourceHash ||
    launch.correlationId !== request.correlationId ||
    launch.engineConnectionId !== request.engineConnectionId ||
    !isDeepStrictEqual(launch.easelResume, request.easelResume)
  ) {
    throw new Error('n8n_workflow_launch_request_conflict')
  }
}
