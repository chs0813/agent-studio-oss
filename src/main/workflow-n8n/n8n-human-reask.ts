import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import {
  N8nBusinessApprovalFeedbackSchema,
  N8nBusinessDecisionSchema,
  type N8nBusinessDecision
} from '../../shared/workflow-n8n-execution-controls'
import {
  businessApprovalRefAt,
  businessApprovalRef,
  businessApprovalResumeUrl,
  type N8nExecutionSnapshot
} from './n8n-execution-snapshot'
import { n8nBusinessApprovalReferenceExpression } from './n8n-business-approval-address'

export type N8nHumanReaskPolicy = 'design' | 'preview'
const policyNotes = z.object({ studioHumanApprovalReask: z.enum(['design', 'preview']) }).strict()

export function n8nHumanReaskConditions(policy: N8nHumanReaskPolicy, gate: string, id: string) {
  return {
    options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 },
    conditions: [
      {
        id,
        leftValue: '={{ $json.body.decision }}',
        rightValue: policy === 'design' ? '^(revise|rejected)$' : '^revise$',
        operator: { type: 'string', operation: 'regex' }
      },
      {
        id: `${id}-checkpoint`,
        leftValue: '={{ $json.body.approvalRef ?? "" }}',
        rightValue: n8nBusinessApprovalReferenceExpression(gate),
        operator: { type: 'string', operation: 'equals' }
      }
    ],
    combinator: 'and'
  }
}

/** Only an original generated native reask gate exposes the extra decision. */
export function n8nHumanReviewControls(execution: N8nExecutionSnapshot): {
  decisions: readonly N8nBusinessDecision[]
  previousNotes?: string
} {
  const gate = execution.data?.resultData.lastNodeExecuted
  const defaults = { decisions: ['approved', 'rejected'] as const }
  if (!gate?.endsWith('Human approval')) {
    return defaults
  }
  const node = execution.workflowData.nodes.find(
    (value) => value.name === gate.replace(/Human approval$/, 'Review again?')
  )
  const label = gate === 'Human approval' ? undefined : gate.slice(0, -': Human approval'.length)
  const id = label ? `${label}-review-again` : 'review-again'
  let policy: N8nHumanReaskPolicy
  try {
    const parsed = policyNotes.safeParse(JSON.parse(node?.notes ?? 'null'))
    if (
      !parsed.success ||
      node?.type !== 'n8n-nodes-base.if' ||
      !isDeepStrictEqual(
        node.parameters.conditions,
        n8nHumanReaskConditions(parsed.data.studioHumanApprovalReask, gate, id)
      )
    ) {
      return defaults
    }
    policy = parsed.data.studioHumanApprovalReask
  } catch {
    return defaults
  }
  const decisions =
    policy === 'design'
      ? (['approved', 'revise', 'rejected'] as const)
      : (['approved', 'revise'] as const)
  const frames = execution.data?.resultData.runData?.[gate]
  const index = (frames?.length ?? 0) - 2
  const previous = z
    .object({
      body: N8nBusinessApprovalFeedbackSchema.extend({
        decision: N8nBusinessDecisionSchema
      })
    })
    .safeParse(frames?.[index]?.data?.main?.[0]?.[0]?.json)
  return {
    decisions,
    ...(previous.success &&
    previous.data.body.approvalRef === businessApprovalRefAt(execution, gate, index) &&
    decisions.some((decision) => decision === previous.data.body.decision) &&
    previous.data.body.notes !== undefined
      ? { previousNotes: previous.data.body.notes }
      : {})
  }
}

export function n8nBusinessApprovalControls(
  execution: N8nExecutionSnapshot,
  attemptPaths: readonly { baseReportPath: string; attemptReportPath: string }[]
) {
  let approvalPrompt = businessApprovalResumeUrl(execution)
    ? execution.workflowData.nodes.find(
        (node) => node.name === execution.data?.resultData.lastNodeExecuted
      )?.notes
    : undefined
  for (const attempt of attemptPaths) {
    approvalPrompt = approvalPrompt?.replaceAll(attempt.baseReportPath, attempt.attemptReportPath)
  }
  const approvalReference = businessApprovalRef(execution)
  const review = approvalReference ? n8nHumanReviewControls(execution) : undefined
  return {
    businessApproval: Boolean(businessApprovalResumeUrl(execution)),
    ...(approvalReference ? { businessApprovalRef: approvalReference } : {}),
    ...(approvalPrompt ? { businessApprovalPrompt: approvalPrompt } : {}),
    ...(review ? { businessApprovalDecisions: Array.from(review.decisions) } : {}),
    ...(review?.previousNotes !== undefined
      ? { businessApprovalPreviousNotes: review.previousNotes }
      : {})
  }
}
