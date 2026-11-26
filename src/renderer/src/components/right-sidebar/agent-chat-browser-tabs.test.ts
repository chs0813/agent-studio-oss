import { describe, expect, it } from 'vitest'
import {
  browserTabsForAgentSession,
  browserTabsForAgentSessionAnywhere
} from './agent-chat-browser-tabs'

const tabs = [
  { id: 'own', agentSessionId: 'chat-1' },
  { id: 'other', agentSessionId: 'chat-2' },
  { id: 'legacy' }
]

describe('browserTabsForAgentSession', () => {
  it('lists only the pages this chat opened', () => {
    expect(browserTabsForAgentSession(tabs, 'chat-1').map((tab) => tab.id)).toEqual(['own'])
    expect(browserTabsForAgentSession(tabs, 'missing')).toEqual([])
    expect(browserTabsForAgentSession(tabs, null)).toEqual([])
    expect(browserTabsForAgentSession(tabs, undefined)).toEqual([])
  })

  it("finds the chat's pages in whichever workspace its agent opened them", () => {
    const byWorktree = {
      'global-floating-terminal': [],
      'repo::/work/dev-practice': tabs,
      'repo::/work/other': [{ id: 'elsewhere', agentSessionId: 'chat-1' }]
    }
    expect(browserTabsForAgentSessionAnywhere(byWorktree, 'chat-1').map((tab) => tab.id)).toEqual([
      'own',
      'elsewhere'
    ])
    expect(browserTabsForAgentSessionAnywhere(byWorktree, null)).toEqual([])
  })
})
