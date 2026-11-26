import { describe, expect, it } from 'vitest'
import {
  agentBrowserTabCreateOptions,
  type AgentBrowserTabCreateState
} from './agent-browser-tab-create-options'

function state(overrides: Partial<AgentBrowserTabCreateState> = {}): AgentBrowserTabCreateState {
  return {
    browserTabsByWorktree: {},
    unifiedTabsByWorktree: {
      wt: [{ id: 'chat-tab', entityId: 'chat-tab', contentType: 'terminal', groupId: 'chat-group' }]
    },
    tabsByWorktree: {
      wt: [{ id: 'chat-tab', initialProviderSession: { id: 'sess-1' } }]
    },
    activeGroupIdByWorktree: { wt: 'chat-group' },
    groupsByWorktree: { wt: [{ id: 'chat-group' }] },
    ...overrides
  }
}

describe('agentBrowserTabCreateOptions', () => {
  it('does nothing until the create names a chat', () => {
    expect(agentBrowserTabCreateOptions(state(), 'wt', undefined)).toBeNull()
  })

  it('opens the first page in the chat group without splitting or activating it', () => {
    expect(agentBrowserTabCreateOptions(state(), 'wt', 'sess-1')).toEqual({
      activate: false,
      agentSessionId: 'sess-1',
      targetGroupId: 'chat-group'
    })
  })

  it('reuses this chat pane and leaves another chat pane alone', () => {
    const withPane = state({
      browserTabsByWorktree: {
        wt: [
          { id: 'ws-other', agentSessionId: 'sess-2' },
          { id: 'ws-own', agentSessionId: 'sess-1' }
        ]
      },
      unifiedTabsByWorktree: {
        wt: [
          { id: 'chat-tab', entityId: 'chat-tab', contentType: 'terminal', groupId: 'chat-group' },
          {
            id: 'other-pane',
            entityId: 'ws-other',
            contentType: 'browser',
            groupId: 'other-group'
          },
          { id: 'own-pane', entityId: 'ws-own', contentType: 'browser', groupId: 'own-group' }
        ]
      }
    })
    expect(agentBrowserTabCreateOptions(withPane, 'wt', 'sess-1')).toEqual({
      activate: false,
      agentSessionId: 'sess-1',
      targetGroupId: 'own-group'
    })
  })
})
