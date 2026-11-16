import { describe, expect, it, vi } from 'vitest'
import { tmpdir } from 'node:os'
import {
  createN8nReviewTaskWorktreeOwner,
  n8nReviewTaskWorkspaceServices,
  type N8nReviewTaskWorkspaceRuntime
} from './n8n-review-task-worktree-owner'

function fixture(branchPrefix = '') {
  const base = {
    id: 'repo::base',
    repoId: 'repo',
    branch: `${branchPrefix}main`,
    path: tmpdir(),
    comment: '',
    hostId: 'local'
  }
  let child: typeof base | undefined
  const query = vi.fn<N8nReviewTaskWorkspaceRuntime['showManagedTerminalWorkspace']>(
    async (selector) => {
      if (selector === 'id:repo::base') {
        return base
      }
      if (child && selector === `id:${child.id}`) {
        return child
      }
      throw new Error('selector_not_found')
    }
  )
  const list = vi.fn<N8nReviewTaskWorkspaceRuntime['listDetectedManagedWorktrees']>(async () => ({
    worktrees: child ? [child] : [],
    repoId: 'repo',
    authoritative: true
  }))
  const create = vi.fn<N8nReviewTaskWorkspaceRuntime['createManagedWorktree']>(async (request) => {
    child = {
      ...base,
      id: 'repo::child',
      branch: `${branchPrefix}${request.branchNameOverride!}`,
      comment: request.comment!
    }
    return { worktree: child }
  })
  const input = {
    taskId: 'task-one',
    title: 'Task one',
    planHash: 'sha256:plan',
    shareReviewWorkspace: true,
    selection: {
      executorWorkspaceId: base.id,
      reviewerWorkspaceId: 'folder:review',
      mode: 'isolated_worktree' as const,
      baseBranch: 'main'
    }
  }
  const wait = vi
    .fn<N8nReviewTaskWorkspaceRuntime['waitForManagedWorktreeSetup']>()
    .mockResolvedValue(undefined)
  const owner = createN8nReviewTaskWorktreeOwner({
    showManagedTerminalWorkspace: query,
    listDetectedManagedWorktrees: list,
    createManagedWorktree: create,
    waitForManagedWorktreeSetup: wait
  })
  return { owner, query, list, create, wait, input }
}

describe('native task worktrees reuse the original Orca owner', () => {
  it.each(['', 'refs/heads/'])('reuses local branch references with prefix %j', async (prefix) => {
    const f = fixture(prefix)
    const input = { ...f.input, selection: { ...f.input.selection, baseBranch: undefined } }
    const first = await f.owner(input)
    const replacement = createN8nReviewTaskWorktreeOwner({
      showManagedTerminalWorkspace: f.query,
      listDetectedManagedWorktrees: f.list,
      createManagedWorktree: f.create,
      waitForManagedWorktreeSetup: f.wait
    })
    expect(await replacement(input)).toEqual(first)
    expect(f.create).toHaveBeenCalledTimes(1)
    expect(f.create).toHaveBeenCalledWith(expect.objectContaining({ baseBranch: `${prefix}main` }))
  })
  it('recovers a full local reference after the create response is lost', async () => {
    const f = fixture('refs/heads/')
    const original = f.create.getMockImplementation()!
    f.create.mockImplementation(async (...args) => {
      await original(...args)
      throw new Error('response lost')
    })
    await expect(f.owner(f.input)).resolves.toMatchObject({ executorWorkspaceId: 'repo::child' })
    await f.owner(f.input)
    expect(f.create).toHaveBeenCalledTimes(1)
  })
  it('does not adopt a remote reference with the same branch name', async () => {
    const f = fixture('refs/remotes/origin/')
    await expect(f.owner(f.input)).rejects.toThrow('n8n_review_task_worktree_conflict')
  })
  it('uses the original setup owner and rejects a changed frozen workspace after waiting', async () => {
    const query = vi.fn().mockResolvedValue({ id: 'repo::base', path: tmpdir(), hostId: 'local' })
    const wait = vi.fn().mockResolvedValue(undefined)
    const services = n8nReviewTaskWorkspaceServices({
      showManagedTerminalWorkspace: query,
      waitForManagedWorktreeSetup: wait
    })
    const workspace = await services.resolveExecutionWorkspace!('repo::base')
    await services.waitForExecutionWorkspaceSetup!(workspace)
    expect(wait).toHaveBeenCalledWith('id:repo::base')
    query.mockResolvedValue({ id: 'repo::base', path: process.cwd(), hostId: 'local' })
    await expect(services.waitForExecutionWorkspaceSetup!(workspace)).rejects.toThrow(
      'n8n_review_workspace_binding_changed'
    )
  })
  it('registers the worktree without making task intake wait for setup', async () => {
    const f = fixture()
    f.wait.mockRejectedValue(new Error('worktree_setup_pending'))
    await expect(f.owner(f.input)).resolves.toMatchObject({ executorWorkspaceId: 'repo::child' })
    expect(f.wait).not.toHaveBeenCalled()
  })

  it('uses one original create call for parallel requests and reuses the registered task on recovery', async () => {
    const f = fixture()
    const [one, two] = await Promise.all([f.owner(f.input), f.owner(f.input)])
    expect(one).toEqual({ executorWorkspaceId: 'repo::child', reviewerWorkspaceId: 'repo::child' })
    expect(two).toEqual(one)
    expect(f.create).toHaveBeenCalledTimes(1)
    expect(f.create).toHaveBeenCalledWith(
      expect.objectContaining({
        repoSelector: 'repo',
        baseBranch: 'main',
        branchNameConflictPolicy: 'error',
        activate: false,
        runHooks: false,
        setupDecision: 'inherit',
        awaitTerminalProvisioning: true,
        observeSetupCompletion: true,
        lineage: { parentWorktree: 'repo::base', comment: 'task-one' }
      })
    )
    expect(await f.owner(f.input)).toEqual(one)
    expect(f.create).toHaveBeenCalledTimes(1)
  })
  it('recovers a lost create response from original metadata without creating another worktree', async () => {
    const f = fixture()
    const original = f.create.getMockImplementation()!
    f.create.mockImplementation(async (...args) => {
      await original(...args)
      throw new Error('response lost')
    })
    await expect(f.owner(f.input)).resolves.toMatchObject({ executorWorkspaceId: 'repo::child' })
    await f.owner(f.input)
    expect(f.create).toHaveBeenCalledTimes(1)
  })
  it('honors a separately selected review workspace and refuses an existing task branch with a different plan', async () => {
    const f = fixture()
    expect(await f.owner({ ...f.input, shareReviewWorkspace: false })).toMatchObject({
      reviewerWorkspaceId: 'folder:review'
    })
    await expect(f.owner({ ...f.input, planHash: 'sha256:changed' })).rejects.toThrow(
      'task_worktree_conflict'
    )
    expect(f.create).toHaveBeenCalledTimes(1)
  })
  it('rejects folder isolation and incomplete catalogs before creating a branch', async () => {
    const f = fixture()
    await expect(
      f.owner({
        ...f.input,
        selection: { ...f.input.selection, executorWorkspaceId: 'folder:notes' }
      })
    ).rejects.toThrow('git_workspace_required')
    f.list.mockResolvedValue({ worktrees: [], repoId: 'repo', authoritative: false })
    await expect(f.owner(f.input)).rejects.toThrow('catalog_incomplete')
    expect(f.create).not.toHaveBeenCalled()
  })
})
