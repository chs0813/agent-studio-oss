import { createHash } from 'node:crypto'
import {
  allocateStudioTaskWorktree,
  StudioTaskWorktreeRowSchema as worktreeRow
} from '../studio-workspaces/studio-task-worktree-allocation'
import { parseWorkspaceKey } from '../../shared/workspace-scope'
import type { RuntimeManagedWorktreeCreateArgs } from '../runtime/runtime-managed-worktree-create-types'
import type { PrepareN8nReviewTaskWorkspaces } from './n8n-review-task-workspaces'
import {
  createN8nReviewWorkspaceResolver,
  n8nReviewWorkspaceSelector,
  type N8nReviewExecutionWorkspace
} from './n8n-review-execution-workspace'

export type N8nReviewTaskWorkspaceRuntime = {
  showManagedTerminalWorkspace(selector: string): Promise<unknown>
  createManagedWorktree(request: RuntimeManagedWorktreeCreateArgs): Promise<unknown>
  waitForManagedWorktreeSetup(selector: string): Promise<void>
  listDetectedManagedWorktrees(
    selector: string,
    connectionId?: string | null,
    defaults?: boolean
  ): Promise<unknown>
}

export function n8nReviewTaskWorkspaceServices(runtime: Partial<N8nReviewTaskWorkspaceRuntime>) {
  const query = runtime.showManagedTerminalWorkspace
  const create = runtime.createManagedWorktree
  const list = runtime.listDetectedManagedWorktrees
  const wait = runtime.waitForManagedWorktreeSetup
  const resolveExecutionWorkspace = query
    ? createN8nReviewWorkspaceResolver((selector) => query.call(runtime, selector))
    : undefined
  return {
    resolveExecutionWorkspace,
    waitForExecutionWorkspaceSetup:
      wait && resolveExecutionWorkspace
        ? async (workspace: N8nReviewExecutionWorkspace) => {
            await wait.call(runtime, n8nReviewWorkspaceSelector(workspace.workspaceId))
            const current = await resolveExecutionWorkspace(workspace.workspaceId)
            if (
              current.cwd !== workspace.cwd ||
              current.executionHostId !== workspace.executionHostId
            ) {
              throw new Error('n8n_review_workspace_binding_changed')
            }
          }
        : undefined,
    prepareTaskWorkspaces:
      query && create && list && wait
        ? createN8nReviewTaskWorktreeOwner({
            showManagedTerminalWorkspace: (selector) => query.call(runtime, selector),
            createManagedWorktree: (args) => create.call(runtime, args),
            waitForManagedWorktreeSetup: (selector) => wait.call(runtime, selector),
            listDetectedManagedWorktrees: (selector, limit, defaults) =>
              list.call(runtime, selector, limit, defaults)
          })
        : undefined
  }
}

/** Orca creates and tracks the worktree; this owner only binds one stable task to it. */
export function createN8nReviewTaskWorktreeOwner(
  runtime: N8nReviewTaskWorkspaceRuntime
): PrepareN8nReviewTaskWorkspaces {
  const pending = new Map<
    string,
    { signature: string; promise: ReturnType<PrepareN8nReviewTaskWorkspaces> }
  >()
  const resolve = createN8nReviewWorkspaceResolver((selector) =>
    runtime.showManagedTerminalWorkspace(selector)
  )
  const allocate: PrepareN8nReviewTaskWorkspaces = async (input) => {
    const workspaceId = input.selection.executorWorkspaceId
    if (
      !workspaceId ||
      parseWorkspaceKey(workspaceId)?.type === 'folder' ||
      workspaceId === 'global-floating-terminal'
    ) {
      throw new Error('n8n_review_worktree_git_workspace_required')
    }
    await resolve(workspaceId)
    const scoped = parseWorkspaceKey(workspaceId)
    const baseId = scoped?.type === 'worktree' ? scoped.worktreeId : workspaceId
    const base = worktreeRow.parse(await runtime.showManagedTerminalWorkspace(`id:${baseId}`))
    if (base.isArchived) {
      throw new Error('n8n_review_workspace_archived')
    }
    const branchName = `codex/studio-task-${createHash('sha256').update(input.taskId).digest('hex').slice(0, 24)}`
    const baseBranch = input.selection.baseBranch ?? base.branch
    const marker = JSON.stringify({
      studioReviewTask: input.taskId,
      planHash: input.planHash,
      baseWorkspaceId: base.id,
      baseBranch
    })
    const target = await allocateStudioTaskWorktree(
      runtime,
      {
        repoSelector: base.repoId,
        name: `studio-task-${branchName.split('-').at(-1)}`,
        branchNameOverride: branchName,
        branchNameConflictPolicy: 'error',
        baseBranch,
        comment: marker,
        displayName: input.title,
        displayNameKind: 'user',
        runHooks: false,
        setupDecision: 'inherit',
        awaitTerminalProvisioning: true,
        observeSetupCompletion: true,
        activate: false,
        lineage: { parentWorktree: base.id, comment: input.taskId }
      },
      base.repoId,
      {
        conflict: 'n8n_review_task_worktree_conflict',
        catalog: 'n8n_review_workspace_catalog_incomplete'
      }
    )
    await resolve(target.id)
    return {
      executorWorkspaceId: target.id,
      reviewerWorkspaceId: input.shareReviewWorkspace
        ? target.id
        : input.selection.reviewerWorkspaceId!
    }
  }
  return async (input) => {
    const signature = JSON.stringify(input)
    const running = pending.get(input.taskId)
    if (running) {
      if (running.signature !== signature) {
        throw new Error('n8n_review_task_worktree_conflict')
      }
      return running.promise
    }
    const promise = allocate(input)
    pending.set(input.taskId, { signature, promise })
    try {
      return await promise
    } finally {
      pending.delete(input.taskId)
    }
  }
}
