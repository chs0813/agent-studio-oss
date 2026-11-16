import { describe, expect, it } from 'vitest'
import { ClaudeAgentSessionSettings } from './claude-agent-session-settings'

function store() {
  const values = new Map<string, string>()
  return {
    get: (key: string) => values.get(key),
    set: (key: string, value: string) => void values.set(key, value),
    values
  }
}

describe('ClaudeAgentSessionSettings', () => {
  const privateChat = { agent: 'claude', sessionId: 'private', managedAgentId: 'agent-a' } as const
  const ticket = { ...privateChat, sessionId: 'ticket' }

  it("shares an Agent's model and thinking level across its sessions only", () => {
    const settings = new ClaudeAgentSessionSettings()
    settings.setModel(privateChat, { model: 'claude-opus-5-5' })
    settings.setModel(ticket, { effort: 'high' })
    expect(settings.model(ticket)).toEqual({ model: 'claude-opus-5-5', effort: 'high' })
    expect(settings.model({ agent: 'claude', sessionId: 'ticket' })).toEqual({})
  })

  it("falls back to a session's earlier mode until the Agent chooses one", () => {
    const sessions = store()
    const agents = store()
    sessions.set('ticket', 'plan')
    const settings = new ClaudeAgentSessionSettings()
    settings.persistTo(sessions, agents)
    expect(settings.permissionMode(ticket)).toBe('plan')
    settings.setPermissionMode(privateChat, 'bypassPermissions')
    expect(settings.permissionMode(ticket)).toBe('bypassPermissions')
    expect(agents.values.get('agent:agent-a')).toBe('bypassPermissions')
  })
})
