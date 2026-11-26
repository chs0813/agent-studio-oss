import { describe, expect, it } from 'vitest'
import { readStudioUnmanagedRunning } from './studio-unmanaged-activity'

type Input = Parameters<typeof readStudioUnmanagedRunning>[0]

function queueItem(
  status: Input['queueItems'][number]['status'],
  managedAgentId?: string
): Input['queueItems'][number] {
  return {
    status,
    binding: {
      agent: 'codex',
      sessionId: 'thread-1',
      ...(managedAgentId ? { managedAgentId } : {})
    }
  }
}

function hook(state: Input['hooks'][number]['state'], tabId: string): Input['hooks'][number] {
  return { state, agentType: 'grok', paneKey: `pane-${tabId}`, tabId, worktreeId: 'wt' }
}

describe('readStudioUnmanagedRunning', () => {
  const agents: Input['agents'] = [
    { id: 'g1', system: 'grok', tabId: 'managed-tab', workspaceId: 'wt' }
  ]

  it('counts working conversations that have no managed Agent', () => {
    expect(
      readStudioUnmanagedRunning({
        agents,
        queueItems: [queueItem('working'), queueItem('working', 'a1'), queueItem('queued')],
        hooks: [hook('working', 'plain-tab'), hook('working', 'managed-tab'), hook('done', 'x')]
      })
    ).toEqual([
      { system: 'codex', key: 'session:codex:thread-1', sessionId: 'thread-1' },
      { system: 'grok', key: 'terminal:pane-plain-tab' }
    ])
  })

  it('leaves out a conversation that has since been turned into an Agent', () => {
    expect(
      readStudioUnmanagedRunning({
        agents: [
          {
            id: 'c1',
            system: 'codex',
            tabId: null,
            workspaceId: 'wt',
            providerSession: { key: 'session_id', id: 'thread-1' }
          }
        ],
        queueItems: [queueItem('working')],
        hooks: []
      })
    ).toEqual([])
  })
})
