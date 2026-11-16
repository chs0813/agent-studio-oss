import { describe, expect, it } from 'vitest'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { mergeManagedAgentInstances } from './agent-instance-managed-merge'
import { nativeNameAgent as original, nativeNameRow } from './native-agent-name-test-fixtures'

describe('explicit original Agent naming', () => {
  it.each(['claude', 'codex', 'grok', 'hermes', 'openclaw', 'workbuddy'] as const)(
    '%s names the original group without duplicating it or taking over another owner',
    (system) => {
      const source = original(`${system}:agent:original`, system)
      const remote = original(`ssh:peer:${source.id}`, system)
      const instance: ManagedAgentInstance = {
        id: 'named-original',
        system,
        displayName: 'Review lead',
        workspaceId: 'original-workspace',
        workspacePath: '/original',
        createdAt: '',
        lastOpenedAt: null,
        tabId: null,
        nativeGroupKey: source.id,
        providerSession: { key: 'session_id', id: 'original-session' }
      }
      const result = mergeManagedAgentInstances([source, remote], [instance])
      expect(result).toHaveLength(2)
      expect(result.find((entry) => entry.managed)?.title).toBe('Review lead')
      expect(result.find((entry) => entry.managed)?.id).toBe('managed:named-original')
      expect(result.find((entry) => entry.id === remote.id)).toEqual(remote)
      expect(instance.providerSession?.id).toBe('original-session')
      expect(source.title).toBe('Original')
      expect(result.find((entry) => entry.managed)?.historyEntry?.model).toBe('original-model')
    }
  )

  it('rejoins a bound conversation with its remaining native group and retains each history', () => {
    const source = original('workbuddy:agent:expert-a', 'workbuddy')
    const bound = original('managed:named-original', 'workbuddy')
    const row = { ...nativeNameRow('workbuddy', 'other-session'), managedAgentId: 'named-original' }
    bound.sessions = [row]
    bound.historyEntry = row
    const instance: ManagedAgentInstance = {
      id: 'named-original',
      system: 'workbuddy',
      displayName: 'Lead',
      workspaceId: 'original-workspace',
      workspacePath: '/original',
      createdAt: '',
      lastOpenedAt: null,
      tabId: null,
      nativeGroupKey: source.id
    }
    const result = mergeManagedAgentInstances([source, bound], [instance])
    expect(result).toHaveLength(1)
    expect(result[0].sessions.map((entry) => entry.sessionId).sort()).toEqual([
      'original-session',
      'other-session'
    ])
    expect(result[0].sessionCount).toBe(2)
  })
})
