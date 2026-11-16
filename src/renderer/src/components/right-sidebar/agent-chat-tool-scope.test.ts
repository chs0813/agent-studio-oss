import { describe, expect, it } from 'vitest'
import {
  hasCurrentBusinessToolContext,
  resolveAgentChatToolWorkspace
} from './agent-chat-tool-scope'

const bound = {
  selectedTabId: 'chat',
  activeTabId: 'chat',
  activeWorktreeId: 'workspace',
  tabsByWorktree: { workspace: [{ id: 'chat', worktreeId: 'workspace' }] }
}

describe('Agent chat tool context', () => {
  it.each(['agent-chats', 'studio-easel'] as const)(
    'does not borrow a previous workspace for an unbound %s conversation',
    (activeProjectExtension) => {
      expect(
        hasCurrentBusinessToolContext({
          activeView: 'terminal',
          activeProjectExtension,
          agentChatTabId: 'missing-chat',
          agentChatSession: null,
          activeTabId: 'previous-tab',
          activeWorktreeId: 'previous-workspace',
          tabsByWorktree: {},
          getKnownWorktreeById: () => undefined
        })
      ).toBe(false)
    }
  )
  it('uses only the selected tab owner', () => {
    expect(resolveAgentChatToolWorkspace(bound)).toBe('workspace')
  })
  it.each<Partial<Parameters<typeof resolveAgentChatToolWorkspace>[0]>>([
    { selectedTabId: null },
    { activeTabId: 'previous-tab' },
    { activeWorktreeId: 'previous-project' },
    { activeWorktreeId: 'global-floating-terminal' },
    { tabsByWorktree: {} },
    { tabsByWorktree: { workspace: [{ id: 'chat', worktreeId: 'other' }] } },
    {
      tabsByWorktree: {
        workspace: [{ id: 'chat', worktreeId: 'workspace', forceHostRuntime: true }]
      }
    }
  ])('refuses missing or conflicting ownership %j', (patch) => {
    expect(resolveAgentChatToolWorkspace({ ...bound, ...patch })).toBeNull()
  })
})
