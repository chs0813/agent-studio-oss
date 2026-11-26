import { describe, expect, it } from 'vitest'
import { namedOrcaBrowserPageId, newestAgentSessionBrowserPage } from './native-chat-browser-page'

describe('browser run page', () => {
  it('keeps the last page a run named', () => {
    expect(
      namedOrcaBrowserPageId([
        { input: { command: 'orca snapshot --page first' } },
        { input: { command: 'orca click #go --page second' } }
      ])
    ).toBe('second')
    expect(
      namedOrcaBrowserPageId([{ input: { command: 'orca goto https://example.com' } }])
    ).toBeNull()
  })

  it('picks the newest page of this chat from fake workspaces', () => {
    const workspaces = [
      { id: 'old', agentSessionId: 'chat-1', activePageId: 'page-old', createdAt: 1 },
      { id: 'other', agentSessionId: 'chat-2', activePageId: 'page-other', createdAt: 9 },
      { id: 'new', agentSessionId: 'chat-1', activePageId: 'page-new', createdAt: 3 }
    ]
    expect(newestAgentSessionBrowserPage(workspaces, 'chat-1')?.id).toBe('new')
    expect(newestAgentSessionBrowserPage(workspaces, null)).toBeNull()
  })
})
