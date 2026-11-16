import { describe, expect, it, vi } from 'vitest'
import { tmpdir } from 'node:os'
import { realpathSync } from 'node:fs'
import { createN8nReviewWorkspaceResolver } from './n8n-review-execution-workspace'
import { N8nReviewTaskCreateSchema } from '../../shared/workflow-n8n-review-task'
import { reviewTaskFixture } from './n8n-review-task.fixture'

describe('original Orca workspace selector boundary', () => {
  it.each([
    ['folder:notes', 'folder:notes', 'folder:notes'],
    ['repo::tree', 'id:repo::tree', 'repo::tree'],
    ['worktree:repo::tree', 'id:repo::tree', 'repo::tree']
  ])('resolves %s using its exact catalog selector', async (workspaceId, selector, returnedId) => {
    const query = vi.fn(async () => ({ id: returnedId, path: tmpdir(), hostId: 'local' }))
    expect(await createN8nReviewWorkspaceResolver(query)(workspaceId)).toEqual({
      workspaceId,
      cwd: realpathSync(tmpdir()),
      executionHostId: 'local'
    })
    expect(query).toHaveBeenCalledWith(selector)
  })
  it('rejects a remote native launch or a different registered identity', async () => {
    await expect(
      createN8nReviewWorkspaceResolver(async () => ({
        id: 'folder:notes',
        path: '/remote',
        hostId: 'ssh:host'
      }))('folder:notes')
    ).rejects.toThrow('remote_unsupported')
    await expect(
      createN8nReviewWorkspaceResolver(async () => ({
        id: 'folder:other',
        path: tmpdir(),
        hostId: 'local'
      }))('folder:notes')
    ).rejects.toThrow('identity_mismatch')
  })
  it('never admits renderer-provided cwd or host authority', () => {
    const f = reviewTaskFixture()
    expect(
      N8nReviewTaskCreateSchema.safeParse({
        ...f.taskRequest,
        cwd: tmpdir(),
        executionHostId: 'local'
      }).success
    ).toBe(false)
  })
  it('fails an explicit choice without an original resolver before granting coordination', async () => {
    const f = reviewTaskFixture()
    await expect(
      f.tasks.create({ ...f.taskRequest, executorWorkspaceId: 'folder:notes' })
    ).rejects.toThrow('workspace_resolver_unavailable')
    expect(f.grants.list(f.room.id)).toHaveLength(0)
  })
})
