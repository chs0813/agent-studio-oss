import { describe, expect, it, vi } from 'vitest'
import type { AgentInstanceEntry } from './agent-instance-projection'

const upsertManagedAgentInstance = vi.hoisted(() => vi.fn().mockResolvedValue([]))
vi.mock('./managed-agent-registry', () => ({ upsertManagedAgentInstance }))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

import { openAgentSession } from './agent-session-open-flow'

describe('discovered OpenClaw Agent open flow', () => {
  it('persists and opens the selected provider profile when it has no recoverable conversation', async () => {
    const agent: AgentInstanceEntry = {
      id: 'openclaw:agent:jace',
      system: 'openclaw',
      title: 'OpenClaw · jace',
      status: 'idle',
      running: false,
      canOpen: false,
      focusEntry: null,
      historyEntry: null,
      sessions: [],
      sessionCount: 0,
      messageCount: 0,
      modifiedAt: null,
      cwd: null
    }
    const openManaged = vi.fn().mockResolvedValue(undefined)
    const launchingAgentIds = new Set<string>()

    await openAgentSession(agent, {
      selectAgent: vi.fn(),
      openManaged,
      openNativeHistory: vi.fn(),
      launchingAgentIds
    })

    expect(upsertManagedAgentInstance).toHaveBeenCalledWith(
      expect.objectContaining({
        system: 'openclaw',
        openClawAgentId: 'jace',
        displayName: 'OpenClaw · jace'
      })
    )
    expect(openManaged).toHaveBeenCalledWith(upsertManagedAgentInstance.mock.calls.at(-1)?.[0])
    expect(launchingAgentIds.size).toBe(0)
  })
})
