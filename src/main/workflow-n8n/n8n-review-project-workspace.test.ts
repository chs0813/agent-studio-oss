import { describe, expect, it, vi } from 'vitest'
import { reviewTaskFixture } from './n8n-review-task.fixture'

describe('project task workspace policy through review task creation', () => {
  it('uses the configured project workspace and lets explicit choices override it', async () => {
    const resolveExecutionWorkspace = vi.fn(async (workspaceId: string) => ({
      workspaceId,
      cwd: '/project',
      executionHostId: 'local'
    }))
    const f = reviewTaskFixture({
      taskWorkspacePolicy: {
        mode: 'reuse',
        executorWorkspaceId: 'folder:project',
        reviewerWorkspaceId: 'folder:project'
      },
      resolveExecutionWorkspace
    })
    const first = await f.tasks.create(f.taskRequest)
    const intent = f.kernel.getWorkflowReviewIntentByContractRound(first.contractId, 0)!
    expect(intent.n8nTask?.definition.nodes[0]?.task?.workspaceId).toBe('folder:project')
    const second = await f.tasks.create({
      ...f.taskRequest,
      idempotencyKey: 'explicit',
      executorWorkspaceId: 'folder:explicit'
    })
    expect(
      f.kernel.getWorkflowReviewIntentByContractRound(second.contractId, 0)?.n8nTask?.definition
        .nodes[0]?.task?.workspaceId
    ).toBe('folder:explicit')
  })
  it('prepares one independent task worktree and shares it with review without changing Agent defaults', async () => {
    const prepareTaskWorkspaces = vi.fn(async () => ({
      executorWorkspaceId: 'repo::child',
      reviewerWorkspaceId: 'repo::child'
    }))
    const f = reviewTaskFixture({
      taskWorkspacePolicy: {
        mode: 'isolated_worktree',
        executorWorkspaceId: 'repo::base',
        baseBranch: 'main'
      },
      resolveExecutionWorkspace: async (workspaceId) => ({
        workspaceId,
        cwd: '/project',
        executionHostId: 'local'
      }),
      prepareTaskWorkspaces
    })
    const original = structuredClone(f.agents)
    const task = await f.tasks.create(f.taskRequest)
    expect(
      f.kernel
        .getWorkflowReviewIntentByContractRound(task.contractId, 0)
        ?.n8nTask?.definition.nodes.every((node) => node.task?.workspaceId === 'repo::child')
    ).toBe(true)
    expect(prepareTaskWorkspaces).toHaveBeenCalledTimes(1)
    await f.tasks.create(f.taskRequest)
    expect(prepareTaskWorkspaces).toHaveBeenCalledTimes(1)
    expect(f.agents).toEqual(original)
  })
})
