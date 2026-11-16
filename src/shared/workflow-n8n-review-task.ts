import { z } from 'zod'
import type { WorkflowRunStatus } from './agent-studio/workflow-types'
import type { WorkflowReviewContract } from './agent-studio/workflow-review-contract'
import type { WorkflowReviewIntentStatus } from './agent-studio/workflow-review-intent'
import type { StudioTaskWorkspacePolicy } from './studio-task-workspace-policy'
import type { TicketMemberTaskState } from './studio-ticket-member-task'

const id = z.string().trim().min(1).max(200)
export const N8nReviewTaskCreateSchema = z
  .object({
    projectId: id,
    roomId: id,
    title: z.string().trim().min(1).max(200),
    prompt: z.string().trim().min(1).max(10_000),
    reviewCriteria: z.string().trim().min(1).max(10_000),
    coordinatorAgentId: id,
    executorAgentId: id,
    reviewerAgentId: id,
    executorWorkspaceId: id.optional(),
    reviewerWorkspaceId: id.optional(),
    workspaceMode: z.enum(['reuse', 'isolated_worktree']).optional(),
    baseBranch: z.string().trim().min(1).max(240).optional(),
    maxRework: z.number().int().min(0).max(2).default(2),
    authorizeCoordinator: z.literal(true),
    idempotencyKey: id
  })
  .strict()
  .refine(
    (request) =>
      new Set([request.coordinatorAgentId, request.executorAgentId, request.reviewerAgentId])
        .size === 3,
    'n8n_review_roles_must_be_distinct'
  )
export type N8nReviewTaskCreate = z.input<typeof N8nReviewTaskCreateSchema>
export type N8nReviewTaskDraft = Pick<
  N8nReviewTaskCreate,
  'title' | 'prompt' | 'reviewCriteria'
> & {
  executorAgentId?: string
  sourceInput?: string
}
export const N8nReviewTaskIdSchema = z.object({ contractId: id }).strict()
export type N8nReviewTaskView = {
  contractId: string
  projectId: string | null
  roomId: string
  title: string
  coordinatorAgentId: string
  executorAgentId: string
  reviewerAgentId: string
  round: number
  maxRework: number
  intentStatus: WorkflowReviewIntentStatus
  workflowRunId: string | null
  runStatus: WorkflowRunStatus | null
  contractStatus: WorkflowReviewContract['status'] | null
  workflowId: string | null
  executionId: string | null
  engineConnectionId: string | null
  error: string | null
  ticketId?: string
  ticketState?: TicketMemberTaskState
  ticketHistory?: {
    round: number
    state: TicketMemberTaskState | null
    workflowRunId: string | null
  }[]
}
export type N8nReviewTaskOptions = {
  projects: { id: string; name: string; taskWorkspacePolicy?: StudioTaskWorkspacePolicy }[]
  rooms: {
    id: string
    title: string
    members: {
      id: string
      name: string
      system: string
      available: boolean
      coordinatorAvailable: boolean
    }[]
  }[]
}
export type N8nReviewTaskApi = {
  options(): Promise<N8nReviewTaskOptions>
  list(): Promise<N8nReviewTaskView[]>
  create(input: N8nReviewTaskCreate): Promise<N8nReviewTaskView>
  resume(input: { contractId: string }): Promise<N8nReviewTaskView>
}
