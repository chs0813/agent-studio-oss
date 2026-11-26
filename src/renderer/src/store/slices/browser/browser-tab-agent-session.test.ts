import { describe, expect, it, vi } from 'vitest'
import { createTestStore, makeWorktree } from '../store-test-helpers'

vi.mock('sonner', () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }))

const WORKTREE_ID = 'wt-agent-browser'

describe('agent browser tab placement', () => {
  it('opens the first page beside the chat without taking focus, then keeps later pages in that pane', () => {
    const store = createTestStore()
    store.setState({
      repos: [
        { id: 'repo1', path: '/repo1', displayName: 'Repo 1', badgeColor: '#000', addedAt: 0 }
      ],
      worktreesByRepo: {
        repo1: [makeWorktree({ id: WORKTREE_ID, repoId: 'repo1', path: '/path/wt1' })]
      },
      activeWorktreeId: WORKTREE_ID
    })
    const chat = store.getState().createUnifiedTab(WORKTREE_ID, 'terminal', { id: 'chat-tab' })
    const first = store.getState().createBrowserTab(WORKTREE_ID, 'https://example.com', {
      agentSessionId: 'sess-1',
      split: { sourceGroupId: chat.groupId, splitDirection: 'right' },
      activate: true
    })
    expect(first.agentSessionId).toBe('sess-1')
    const firstTab = store
      .getState()
      .unifiedTabsByWorktree[WORKTREE_ID]?.find((tab) => tab.entityId === first.id)
    expect(firstTab?.groupId).not.toBe(chat.groupId)
    expect(store.getState().getActiveTab(WORKTREE_ID)?.id).toBe(chat.id)

    const second = store.getState().createBrowserTab(WORKTREE_ID, 'https://example.com/next', {
      agentSessionId: 'sess-1',
      ...(firstTab ? { targetGroupId: firstTab.groupId } : {}),
      activate: false
    })
    const secondTab = store
      .getState()
      .unifiedTabsByWorktree[WORKTREE_ID]?.find((tab) => tab.entityId === second.id)
    expect(secondTab?.groupId).toBe(firstTab?.groupId)
    expect(store.getState().getActiveTab(WORKTREE_ID)?.id).toBe(chat.id)
  })
})
