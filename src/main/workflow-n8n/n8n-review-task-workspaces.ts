import { isDeepStrictEqual } from 'node:util'
import type { N8nReviewTaskCreate } from '../../shared/workflow-n8n-review-task'
import {
  resolveStudioTaskWorkspacePolicy,
  type StudioTaskWorkspacePolicy
} from '../../shared/studio-task-workspace-policy'
import type { WorkflowReviewDispatchIntent } from '../../shared/agent-studio/workflow-review-intent'
import type { WorkflowDefinition } from '../../shared/agent-studio/workflow-types'
import type { ResolveN8nReviewWorkspace } from './n8n-review-execution-workspace'
import { hashN8nReviewTaskDefinition } from './n8n-review-task-definition'

export type PrepareN8nReviewTaskWorkspaces = (input: {
  taskId: string
  title: string
  planHash: string
  selection: StudioTaskWorkspacePolicy
  shareReviewWorkspace: boolean
}) => Promise<{ executorWorkspaceId: string; reviewerWorkspaceId: string }>

export async function prepareN8nReviewTaskWorkspaces(input: {
  request: Pick<
    N8nReviewTaskCreate,
    'executorWorkspaceId' | 'reviewerWorkspaceId' | 'workspaceMode' | 'baseBranch'
  >
  reviewMode?: 'lead_review'
  projectPolicy?: StudioTaskWorkspacePolicy
  existing?: WorkflowReviewDispatchIntent | null
  definition: WorkflowDefinition
  resolve?: ResolveN8nReviewWorkspace
  allocate?: PrepareN8nReviewTaskWorkspaces
}) {
  const executor = input.definition.nodes[0]?.task
  const reviewer = input.definition.nodes[1]?.task
  if (
    !executor ||
    (!reviewer && input.reviewMode !== 'lead_review') ||
    (input.reviewMode === 'lead_review' && input.definition.nodes.length !== 1)
  ) {
    throw new Error('n8n_review_graph_unsupported')
  }
  const saved = input.existing?.n8nTask?.workspaceSelection
  if (input.existing && !saved && (input.request.workspaceMode || input.request.baseBranch)) {
    throw new Error('n8n_review_task_conflict')
  }
  const projectPolicy = input.existing && !saved ? undefined : input.projectPolicy
  const selection = resolveStudioTaskWorkspacePolicy(input.request, saved ?? projectPolicy, {
    executorWorkspaceId: executor.workspaceId,
    reviewerWorkspaceId: reviewer?.workspaceId ?? executor.workspaceId
  })
  if (saved && !isDeepStrictEqual(saved, selection)) {
    throw new Error('n8n_review_task_conflict')
  }
  const selected = input.definition.nodes.map((node, i) => ({
    ...node,
    task: node.task && {
      ...node.task,
      workspaceId: i === 0 ? selection.executorWorkspaceId! : selection.reviewerWorkspaceId!
    }
  }))
  let definition = { ...input.definition, nodes: selected }
  const requiresOwner =
    selection.mode === 'isolated_worktree' ||
    !!input.request.executorWorkspaceId ||
    !!input.request.reviewerWorkspaceId ||
    !!projectPolicy?.executorWorkspaceId ||
    !!projectPolicy?.reviewerWorkspaceId
  if (requiresOwner && !input.resolve) {
    throw new Error('n8n_review_workspace_resolver_unavailable')
  }
  if (input.resolve && requiresOwner) {
    if (saved && input.existing?.n8nTask && selection.mode === 'isolated_worktree') {
      for (const node of input.existing.n8nTask.definition.nodes) {
        if (node.task) {
          await input.resolve(node.task.workspaceId)
        }
      }
    } else {
      await input.resolve(selection.executorWorkspaceId!)
      if (
        input.reviewMode !== 'lead_review' &&
        (input.request.reviewerWorkspaceId || projectPolicy?.reviewerWorkspaceId)
      ) {
        await input.resolve(selection.reviewerWorkspaceId!)
      }
    }
  }
  if (selection.mode === 'isolated_worktree') {
    if (saved && input.existing?.n8nTask) {
      definition = {
        ...definition,
        nodes: definition.nodes.map((node, i) => ({
          ...node,
          task: node.task && {
            ...node.task,
            workspaceId: input.existing!.n8nTask!.definition.nodes[i]!.task!.workspaceId
          }
        }))
      }
    } else {
      if (!input.allocate) {
        throw new Error('n8n_review_worktree_creation_unavailable')
      }
      const workspaces = await input.allocate({
        taskId: definition.workflowId,
        title: definition.title,
        planHash: hashN8nReviewTaskDefinition(definition),
        selection,
        shareReviewWorkspace:
          input.reviewMode === 'lead_review' ||
          (!input.request.reviewerWorkspaceId &&
            (!projectPolicy?.reviewerWorkspaceId ||
              projectPolicy.reviewerWorkspaceId === selection.executorWorkspaceId))
      })
      definition = {
        ...definition,
        nodes: definition.nodes.map((node, i) => ({
          ...node,
          task: node.task && {
            ...node.task,
            workspaceId: i === 0 ? workspaces.executorWorkspaceId : workspaces.reviewerWorkspaceId
          }
        }))
      }
    }
  }
  return { definition, selection }
}
