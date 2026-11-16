import { describe, expect, it, vi } from 'vitest'
import { emptyDirectoryGovernance } from '../../shared/managed-agent-directory-types'
import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'
import { NATIVE_SESSION_CAPABILITY_PROFILES } from '../../shared/agent-studio/native-session-capability-types'
import { ensureStudioAgentSession } from './studio-agent-session-activation'

describe('shared Studio primary-session activation', () => {
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'workbuddy'] as const)(
    'uses the existing durable creator for a newly hired %s member',
    async (system) => {
      const agent: ManagedAgentInstance = {
        id: 'hire',
        system,
        displayName: 'Hire',
        workspaceId: 'global-floating-terminal',
        workspacePath: '/tmp/new-hire',
        createdAt: '2026-11-07T00:00:00Z',
        tabId: null,
        lastOpenedAt: null
      }
      const createdId = system === 'openclaw' ? 'agent:main:hire' : 'created-primary'
      const createSession = vi.fn(async () => ({ runtimeSessionId: createdId }))
      const adapter: NativeSessionAdapter = {
        capabilities: NATIVE_SESSION_CAPABILITY_PROFILES.grokAcp,
        createSession,
        resume: async () => ({ runtimeSessionId: createdId, messages: [] }),
        send: async () => {},
        abort: async () => {},
        close: async () => {},
        onEvent: () => () => {}
      }
      const flushOrThrow = vi.fn()
      const store = {
        getManagedAgentInstances: () => [agent],
        getManagedAgentDirectory: () => ({
          ...emptyDirectoryGovernance(),
          projects: [],
          modelTiers: { [system]: { standard: 'tier-model' } },
          profiles: [
            { agentId: agent.id, revision: 1, assignments: [], modelTier: 'standard' as const }
          ]
        }),
        updateManagedAgentInstance: (_id: unknown, value: unknown) => {
          if (!value || typeof value !== 'object') {
            throw new Error('invalid_update')
          }
          Object.assign(agent, value)
          return agent
        },
        flushOrThrow
      }
      const binding = await ensureStudioAgentSession(agent.id, store, new Map([[system, adapter]]))
      expect(binding).toMatchObject({
        agent: system,
        sessionId: createdId,
        managedAgentId: agent.id
      })
      expect(createSession).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'tier-model', cwd: agent.workspacePath })
      )
      expect(agent.providerSession?.id).toBe(createdId)
      expect(flushOrThrow).toHaveBeenCalled()
    }
  )
})
