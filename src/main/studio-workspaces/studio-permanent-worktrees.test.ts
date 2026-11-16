import { join, resolve } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { WorktreeMeta } from '../../shared/worktree/meta-types'
import type { RuntimeManagedWorktreeCreateArgs } from '../runtime/runtime-managed-worktree-create-types'
import type { StudioWorktreeLocation } from './studio-worktree-location'
import { StudioPermanentWorktrees } from './studio-permanent-worktrees'
import type { StudioDirectoryFilesystem } from './studio-folder-workspaces'
import { mergeWorktreeMetaForWrite } from '../persistence/loading-store/worktree-meta-write-normalization'

function fixture() {
  const filesystem: Pick<StudioDirectoryFilesystem, 'inspect'> = {
    inspect: vi.fn(async () => 'missing' as const)
  }
  const rows: {
    id: string
    repoId: string
    branch: string
    comment: string
    isArchived: boolean
  }[] = []
  const metadata: Record<string, WorktreeMeta> = {}
  const request = {
    agentId: 'managed-agent-12345678-abcd-4321-abcd-123456789abc',
    displayName: '开发者',
    repoId: 'repo',
    baseRef: 'main',
    membersRoot: resolve('scratch-members')
  }
  const runtime = {
    createManagedWorktree: vi.fn(
      async (args: RuntimeManagedWorktreeCreateArgs, location?: StudioWorktreeLocation) => {
        if (!location) {
          throw new Error('location missing')
        }
        const row = {
          id: `repo::${join(location.workspaceRoot, args.name)}`,
          repoId: 'repo',
          branch: args.branchNameOverride ?? '',
          comment: args.comment ?? '',
          isArchived: false
        }
        rows.push(row)
        return { worktree: row }
      }
    ),
    listDetectedManagedWorktrees: vi.fn(async () => ({
      repoId: 'repo',
      authoritative: true,
      worktrees: rows
    })),
    waitForManagedWorktreeSetup: vi.fn(async (_id: string) => {})
  }
  const store = {
    getFolderWorkspaces: () => [],
    getAllWorktreeMetaForHost: () => metadata,
    getWorktreeMeta: (id: string) => metadata[id],
    setWorktreeMeta: (id: string, update: Partial<WorktreeMeta>) =>
      (metadata[id] = mergeWorktreeMetaForWrite(metadata[id], update))
  }
  return {
    request,
    rows,
    metadata,
    runtime,
    filesystem,
    service: new StudioPermanentWorktrees({ runtime, store, filesystem })
  }
}

it('previews the original permanent worktree allocation without creating a branch', async () => {
  const f = fixture()
  const proposed = await f.service.preview(f.request)
  expect(f.runtime.createManagedWorktree).not.toHaveBeenCalled()
  expect(f.metadata).toEqual({})
  const created = await f.service.ensure(f.request)
  expect(proposed.workspacePath).toBe(created.workspacePath)
  expect(await f.service.preview({ ...f.request, displayName: '改名' })).toEqual(created)
})

it.each(['directory', 'registration'])(
  'extends the short code for an existing %s',
  async (kind) => {
    const f = fixture()
    const occupied = join(f.request.membersRoot, '开发者-12345678')
    if (kind === 'directory') {
      vi.mocked(f.filesystem.inspect).mockImplementation(async (path) =>
        path === occupied ? 'directory' : 'missing'
      )
    } else {
      f.metadata[`repo::${occupied}`] = mergeWorktreeMetaForWrite(undefined, {
        studioOwner: { kind: 'agent', id: 'foreign' }
      })
    }
    const created = await f.service.ensure(f.request)
    expect(created.workspacePath).toBe(join(f.request.membersRoot, '开发者-12345678abcd'))
  }
)

it('coalesces creation and preserves the original registered path when the Agent is renamed', async () => {
  const f = fixture()
  const [first, second] = await Promise.all([
    f.service.ensure(f.request),
    f.service.ensure(f.request)
  ])
  expect(first).toEqual(second)
  expect(f.runtime.createManagedWorktree).toHaveBeenCalledTimes(1)
  const renamed = await f.service.ensure({ ...f.request, displayName: '新名称' })
  expect(renamed).toEqual(first)
  expect(f.runtime.createManagedWorktree).toHaveBeenCalledTimes(1)
  expect(f.metadata[first.workspaceId]?.studioOwner?.id).toBe(f.request.agentId)
})

it('does not finish allocation before the original setup owner confirms readiness', async () => {
  const f = fixture()
  let release = () => {}
  f.runtime.waitForManagedWorktreeSetup.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        release = resolve
      })
  )
  let finished = false
  const result = f.service.ensure(f.request).then((value) => {
    finished = true
    return value
  })
  await vi.waitFor(() => expect(f.runtime.waitForManagedWorktreeSetup).toHaveBeenCalledOnce())
  expect(finished).toBe(false)
  release()
  await result
  expect(finished).toBe(true)
})

it('recovers a lost create response using the original branch and marker instead of creating again', async () => {
  const f = fixture()
  const create = f.runtime.createManagedWorktree.getMockImplementation()!
  f.runtime.createManagedWorktree.mockImplementationOnce(async (...args) => {
    await create(...args)
    throw new Error('response lost')
  })
  await expect(f.service.ensure(f.request)).resolves.toHaveProperty('workspaceId')
  expect(f.rows).toHaveLength(1)
  expect(f.runtime.createManagedWorktree).toHaveBeenCalledTimes(1)
})

it('does not replace a worktree after setup fails or bypass an unverifiable catalog', async () => {
  const f = fixture()
  f.runtime.waitForManagedWorktreeSetup.mockRejectedValueOnce(new Error('setup failed'))
  await expect(f.service.ensure(f.request)).rejects.toThrow('setup failed')
  await expect(f.service.ensure(f.request)).resolves.toHaveProperty('workspaceId')
  expect(f.runtime.createManagedWorktree).toHaveBeenCalledTimes(1)
  const unavailable = fixture()
  unavailable.runtime.listDetectedManagedWorktrees.mockResolvedValueOnce({
    repoId: 'repo',
    authoritative: false,
    worktrees: []
  })
  await expect(unavailable.service.ensure(unavailable.request)).rejects.toThrow(
    'studio_worktree_catalog_unverifiable'
  )
  expect(unavailable.runtime.createManagedWorktree).not.toHaveBeenCalled()
})

it('does not allocate a second repository while the same Agent registration is in flight', async () => {
  const f = fixture()
  let release: (() => void) | undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  f.runtime.listDetectedManagedWorktrees.mockImplementation(async (selector?: string) => ({
    repoId: selector ?? 'repo',
    authoritative: true,
    worktrees: f.rows.filter((row) => row.repoId === selector)
  }))
  f.runtime.createManagedWorktree.mockImplementation(async (args, location) => {
    await gate
    if (!location) {
      throw new Error('location missing')
    }
    const row = {
      id: `${args.repoSelector}::${join(location.workspaceRoot, args.name)}`,
      repoId: args.repoSelector,
      branch: args.branchNameOverride ?? '',
      comment: args.comment ?? '',
      isArchived: false
    }
    f.rows.push(row)
    return { worktree: row }
  })
  const first = f.service.ensure(f.request)
  const competing = f.service.ensure({ ...f.request, repoId: 'other-repo' })
  const rejected = expect(competing).rejects.toThrow()
  await vi.waitFor(() =>
    expect(f.runtime.createManagedWorktree.mock.calls.length).toBeGreaterThan(0)
  )
  release?.()
  await first
  await rejected
  expect(f.runtime.createManagedWorktree).toHaveBeenCalledTimes(1)
  expect(Object.keys(f.metadata)).toHaveLength(1)
})
