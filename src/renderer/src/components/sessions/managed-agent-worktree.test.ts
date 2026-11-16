import { describe, expect, it, vi } from 'vitest'
import { createIndependentManagedAgentWorktree } from './managed-agent-worktree'

const mocks = vi.hoisted(() => ({
  createWorktree: vi.fn()
}))

vi.mock('@/store', () => ({
  useAppStore: {
    getState: () => ({
      allWorktrees: () => [{ id: 'worktree-current', repoId: 'repo-1' }],
      createWorktree: mocks.createWorktree
    })
  }
}))

describe('createIndependentManagedAgentWorktree', () => {
  it('creates the Orca worktree before the Agent identity is registered', async () => {
    mocks.createWorktree.mockResolvedValueOnce({
      worktree: { id: 'worktree-agent', path: '/repo/.worktrees/agent-helper' }
    })

    await expect(
      createIndependentManagedAgentWorktree({
        workspaceId: 'worktree-current',
        system: 'claude',
        displayName: '代码助手'
      })
    ).resolves.toEqual({
      workspaceId: 'worktree-agent',
      workspacePath: '/repo/.worktrees/agent-helper'
    })
    expect(mocks.createWorktree).toHaveBeenCalledWith(
      'repo-1',
      expect.stringMatching(/^agent-代码助手-/u),
      undefined,
      'inherit',
      undefined,
      'unknown',
      '代码助手',
      undefined,
      undefined,
      undefined,
      'claude'
    )
  })

  it('fails before dispatch when the current workspace is not repo-backed', async () => {
    mocks.createWorktree.mockClear()
    await expect(
      createIndependentManagedAgentWorktree({
        workspaceId: 'missing',
        system: 'grok',
        displayName: '研究员'
      })
    ).rejects.toThrow('请先打开一个已登记项目')
    expect(mocks.createWorktree).not.toHaveBeenCalled()
  })
})
