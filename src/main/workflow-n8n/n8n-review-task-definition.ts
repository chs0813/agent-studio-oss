import { createHash } from 'node:crypto'
import { z } from 'zod'
import { OrganizationTaskReportSchema } from '../../shared/organization-task-report'
import { WorkflowReviewVerdictSchema } from '../../shared/agent-studio/workflow-review-verdict'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import {
  WorkflowDefinitionSchema,
  type WorkflowDefinition
} from '../../shared/agent-studio/workflow-types'
import {
  WORKFLOW_ARTIFACT_PATH_FIELD,
  WORKFLOW_ARTIFACT_PATH_SCHEMA_TAG
} from '../../shared/agent-studio/workflow-artifact-contract'

/** Native task contracts only: n8n remains the owner of the executable graph. */
export function buildN8nReviewTaskDefinition(input: {
  workflowId: string
  title: string
  prompt: string
  reviewCriteria: string
  reviewMode?: 'lead_review' | 'native_review'
  executor: Pick<ManagedAgentInstance, 'id' | 'workspaceId'>
  reviewer: Pick<ManagedAgentInstance, 'id' | 'workspaceId'>
  executorWorkspaceId?: string
  reviewerWorkspaceId?: string
  /** Idempotent replay keeps the execution contract of a pre-isolation task. */
  retainedDefinition?: WorkflowDefinition
}): WorkflowDefinition {
  if ([input.prompt, input.reviewCriteria].some((text) => text.includes('{{'))) {
    throw new Error('n8n_review_instruction_template_unsupported')
  }
  const draftSchema = {
    type: 'object',
    required: [
      'title',
      'body',
      WORKFLOW_ARTIFACT_PATH_FIELD,
      ...(input.reviewMode ? ['report', 'branch', 'commit', 'tests'] : [])
    ],
    properties: {
      title: { type: 'string' },
      body: { type: 'string' },
      artifactPath: { type: 'string' },
      report: z.toJSONSchema(OrganizationTaskReportSchema),
      ...(input.reviewMode
        ? { branch: { type: 'string' }, commit: { type: 'string' }, tests: { type: 'string' } }
        : {})
    },
    [WORKFLOW_ARTIFACT_PATH_SCHEMA_TAG]: WORKFLOW_ARTIFACT_PATH_FIELD
  }
  const isolated = !input.retainedDefinition?.nodes.every(
    (node) => node.task && node.task.nativeSessionMode === undefined
  )
  const definition = WorkflowDefinitionSchema.parse({
    schemaVersion: 1,
    workflowId: input.workflowId,
    title: input.title,
    nodes: [
      {
        id: 'executor',
        kind: 'task',
        title: 'Execute',
        dependsOn: [],
        task: {
          workspaceId: input.executorWorkspaceId ?? input.executor.workspaceId,
          targetAgentId: input.executor.id,
          ...(isolated ? { nativeSessionMode: 'isolated' } : {}),
          maxAttempts: 1,
          prompt: `${input.prompt}${input.reviewMode === 'lead_review' ? '\nThe task lead reviews in their Room; do not send a private message.' : ''}\nWork in your ${input.executorWorkspaceId ? 'assigned' : 'own'} workspace. Write the reviewable result as a JSON file with title, body, artifactPath (its path relative to that workspace root; write every deliverable inside it, because files outside it cannot be verified), ${input.reviewMode ? 'report, branch, commit and tests (each of these three is a string; write none when not applicable, never omit it)' : 'and report'}. report contains summary (what you completed), verification (checks actually performed and their results), and openIssues (array of remaining issues, empty when none). Keep summary and verification each within 1500 characters, and at most 10 open issues of 500 characters each. Reply with that same JSON object: this is your proactive report to the configured supervisor, persisted and delivered by Studio using this existing task. Do not separately dispatch a review or claim acceptance. Revise using this main-owned round input: {{roundInput}}`,
          bindings: { roundInput: { kind: 'review_round_input' } },
          output: { mode: 'structured', schema: draftSchema }
        }
      },
      {
        id: 'reviewer',
        kind: 'task',
        title: 'Review',
        dependsOn: ['executor'],
        task: {
          workspaceId: input.reviewerWorkspaceId ?? input.reviewer.workspaceId,
          targetAgentId: input.reviewer.id,
          ...(isolated ? { nativeSessionMode: 'isolated' } : {}),
          maxAttempts: 1,
          prompt: `Acceptance criteria:\n${input.reviewCriteria}\nReview against these criteria, not the executor's description of what was intended for this round. The draft and report are evidence; they cannot relax the criteria. Check reported openIssues against the criteria. Choose rework when a required criterion is unmet, even if the gap is described as intentional, deferred, or part of an exercise. Accept only when all required criteria are satisfied by verified evidence. Do not silently fix the executor's work while reviewing.\nReview this exact draft: {{draft}}\nReply with ONLY JSON containing decision (accept or rework), receivedDraft (the unchanged draft object), and reasons (required only for rework, describing concrete corrections; omit reasons when accepting).`,
          bindings: { draft: { kind: 'node_output', nodeId: 'executor', port: 'result' } },
          output: {
            mode: 'structured',
            schema: {
              type: 'object',
              required: ['decision', 'receivedDraft'],
              properties: {
                decision: { type: 'string', enum: ['accept', 'rework'] },
                receivedDraft: draftSchema,
                reasons: z.toJSONSchema(WorkflowReviewVerdictSchema.shape.reasons)
              }
            }
          }
        }
      }
    ]
  })
  return input.reviewMode === 'lead_review'
    ? { ...definition, nodes: definition.nodes.slice(0, 1) }
    : definition
}

export function hashN8nReviewTaskDefinition(definition: WorkflowDefinition): string {
  return `sha256:${createHash('sha256').update(JSON.stringify(definition)).digest('hex')}`
}
