import { expect, it, vi } from 'vitest'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import { studioReportedModels } from './studio-reported-models'
const agent: ManagedAgentInstance = {
  id: 'a',
  system: 'claude',
  displayName: 'A',
  workspaceId: 'w',
  workspacePath: '/w',
  createdAt: '2026-10-31T00:00:00Z',
  lastOpenedAt: null,
  tabId: null
}

it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw'] as const)(
  'only reads Claude cache for an exact Claude owner (%s)',
  (system) => {
    const read = vi.fn(() => ({ model: 'actual', reportedAt: '2026-10-31T00:00:00Z' }))
    const result = studioReportedModels(
      [
        {
          agentId: 'a',
          state: 'working',
          since: '2026-10-31T00:00:00Z',
          where: {
            kind: 'session',
            title: '',
            sessionId: 's',
            binding: { agent: 'claude', sessionId: 's' }
          }
        }
      ],
      [{ ...agent, system }],
      null,
      read
    )
    if (system === 'claude') {
      expect(result[0]).toMatchObject({ model: 'actual', modelReportedAt: '2026-10-31T00:00:00Z' })
    } else {
      expect(read).not.toHaveBeenCalled()
    }
  }
)
